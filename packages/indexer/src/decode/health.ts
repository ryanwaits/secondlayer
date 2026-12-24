import { committedHeight } from "@secondlayer/shared";
import { getSourceDb } from "@secondlayer/shared/db";
import type { Database } from "@secondlayer/shared/db/schema";
import type { Kysely } from "kysely";
import {
	DECODER_EVENT_TYPES,
	type DecoderName,
	FT_TRANSFER_DECODER_NAME,
	getEnabledDecoderNames,
} from "./storage.ts";

export { getEnabledDecoderNames, DECODER_EVENT_TYPES };
export type { DecoderName };

export type DecoderHealth = {
	status: "healthy" | "unhealthy";
	decoder: string;
	checkpoint: string | null;
	checkpoint_block_height: number | null;
	checkpoint_committed_height: number | null;
	tip_block_height: number | null;
	lag_seconds: number | null;
	last_decoded_at: string | null;
	writes_recent: boolean;
	checkpoint_recent: boolean;
};

export type DecodersHealth = {
	status: "healthy" | "unhealthy";
	decoders: DecoderHealth[];
};

type CheckpointHealthRow = {
	last_cursor: string | null;
	updated_at: Date;
	last_output_at: Date | null;
};

type BlockTimestampRow = {
	height: number;
	timestamp: number;
};

function cursorBlockHeight(cursor: string | null): number | null {
	if (!cursor) return null;
	const [height] = cursor.split(":");
	if (!height || !/^(0|[1-9]\d*)$/.test(height)) return null;
	return Number(height);
}

function buildDecoderHealth(opts: {
	decoderName: string;
	checkpoint: CheckpointHealthRow | undefined;
	tip: BlockTimestampRow | undefined;
	checkpointBlock: BlockTimestampRow | null | undefined;
	now: Date;
}): DecoderHealth {
	const { decoderName, checkpoint, tip, checkpointBlock, now } = opts;
	const checkpointBlockHeight = cursorBlockHeight(
		checkpoint?.last_cursor ?? null,
	);
	const checkpointCommittedHeight = committedHeight(
		checkpoint?.last_cursor ?? null,
	);

	// Guard against block rows with timestamp = 0 (historical bulk imports
	// occasionally produce these). Without the guard, lag_seconds = now - 0 ≈
	// 1.78B seconds (~56 years), poisoning every operational dashboard. Returning
	// `null` is the same shape used for "no checkpoint yet" — already a value
	// dashboards know how to handle.
	const checkpointLagSeconds =
		tip && checkpointBlock && Number(checkpointBlock.timestamp) > 0
			? Math.max(0, Number(tip.timestamp) - Number(checkpointBlock.timestamp))
			: null;
	const lastDecodedAt = checkpoint?.last_output_at ?? null;
	const writesRecent = lastDecodedAt
		? now.getTime() - lastDecodedAt.getTime() <= 5 * 60_000
		: false;
	const checkpointRecent = checkpoint?.updated_at
		? now.getTime() - checkpoint.updated_at.getTime() <= 5 * 60_000
		: false;
	// 5-min `nearTip` window (was 60s): under the stricter AND-logic added in
	// the same patch as this constant, a 60s threshold flags any sparse decoder
	// that drifts more than a few blocks behind tip as unhealthy. 300s tolerates
	// normal block-time variance + sparse event arrival without masking truly
	// stuck decoders, which sit hours behind.
	const nearTip =
		checkpointLagSeconds !== null ? checkpointLagSeconds <= 300 : false;

	// `checkpointRecent` is a per-iteration heartbeat (`bumpDecoderCheckpoint`
	// in `service.ts` finally-block) — it only proves the process is alive, not
	// that it's making forward progress. A decoder stuck in an error-retry loop
	// keeps the heartbeat fresh while writing zero rows. Treat it as NECESSARY
	// (process must be alive), not sufficient — require a real-work signal too:
	// either we're close to tip (no work to do) or we wrote rows recently.
	// `last_output_at` is that signal: the commit transaction stamps it on the
	// checkpoint row whenever a commit wrote output rows.
	return {
		status:
			checkpointRecent && (nearTip || writesRecent) ? "healthy" : "unhealthy",
		decoder: decoderName,
		checkpoint: checkpoint?.last_cursor ?? null,
		checkpoint_block_height: checkpointBlockHeight,
		checkpoint_committed_height: checkpointCommittedHeight,
		tip_block_height: tip ? Number(tip.height) : null,
		lag_seconds: checkpointLagSeconds,
		last_decoded_at: lastDecodedAt?.toISOString() ?? null,
		writes_recent: writesRecent,
		checkpoint_recent: checkpointRecent,
	};
}

export async function getDecoderHealth(opts?: {
	db?: Kysely<Database>;
	decoderName?: string;
	now?: Date;
}): Promise<DecoderHealth> {
	const decoderName = opts?.decoderName ?? FT_TRANSFER_DECODER_NAME;
	const { decoders } = await getDecodersHealth({
		db: opts?.db,
		decoderNames: [decoderName],
		now: opts?.now,
	});
	return decoders[0] as DecoderHealth;
}

export async function getDecodersHealth(opts?: {
	db?: Kysely<Database>;
	decoderNames?: readonly string[];
	now?: Date;
}): Promise<DecodersHealth> {
	const decoderNames = opts?.decoderNames ?? getEnabledDecoderNames();
	if (decoderNames.length === 0) {
		return { status: "healthy", decoders: [] };
	}

	const db = opts?.db ?? getSourceDb();
	const now = opts?.now ?? new Date();

	const [checkpointRows, tip] = await Promise.all([
		db
			.selectFrom("decoder_checkpoints")
			.select(["decoder_name", "last_cursor", "updated_at", "last_output_at"])
			.where("decoder_name", "in", [...decoderNames])
			.execute(),
		db
			.selectFrom("blocks")
			.select(["height", "timestamp"])
			.where("canonical", "=", true)
			.orderBy("height", "desc")
			.limit(1)
			.executeTakeFirst(),
	]);

	const checkpointsByName = new Map(
		checkpointRows.map((row) => [row.decoder_name, row]),
	);

	const blocksByHeight = new Map<number, BlockTimestampRow>();
	if (tip) {
		blocksByHeight.set(Number(tip.height), tip);
	}

	const missingHeights = new Set<number>();
	for (const decoderName of decoderNames) {
		const height = cursorBlockHeight(
			checkpointsByName.get(decoderName)?.last_cursor ?? null,
		);
		if (height !== null && !blocksByHeight.has(height)) {
			missingHeights.add(height);
		}
	}

	if (missingHeights.size > 0) {
		const checkpointBlocks = await db
			.selectFrom("blocks")
			.select(["height", "timestamp"])
			.where("canonical", "=", true)
			.where("height", "in", [...missingHeights])
			.execute();
		for (const block of checkpointBlocks) {
			blocksByHeight.set(Number(block.height), block);
		}
	}

	const decoders = decoderNames.map((decoderName) => {
		const checkpoint = checkpointsByName.get(decoderName);
		const checkpointBlockHeight = cursorBlockHeight(
			checkpoint?.last_cursor ?? null,
		);
		return buildDecoderHealth({
			decoderName,
			checkpoint,
			tip,
			checkpointBlock:
				checkpointBlockHeight === null
					? null
					: blocksByHeight.get(checkpointBlockHeight),
			now,
		});
	});

	return {
		status: decoders.every((decoder) => decoder.status === "healthy")
			? "healthy"
			: "unhealthy",
		decoders,
	};
}
