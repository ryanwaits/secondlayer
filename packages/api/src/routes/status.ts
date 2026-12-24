import {
	DECODER_EVENT_TYPES,
	type DecodersHealth,
	getDecodersHealth,
	getEnabledDecoderNames,
} from "@secondlayer/indexer/decode/health";
import { stacksNetwork } from "@secondlayer/shared";
import {
	getDb,
	getDbSplitStatus,
	getSourceReadDb,
} from "@secondlayer/shared/db";
import { checkChainDataIntegrity } from "@secondlayer/shared/db/queries/integrity";
import { getGapSummaryBySubgraph } from "@secondlayer/shared/db/queries/subgraph-gaps";
import { logger } from "@secondlayer/shared/logger";
import { getInstanceMode } from "@secondlayer/shared/mode";
import { Hono } from "hono";
import { sql } from "kysely";
import {
	type BitcoinIndexTip,
	getBitcoinTip,
	isBitcoinConfigured,
} from "../bitcoin/db.ts";
import {
	type ContractStateCoverage,
	contractStateCoverage,
} from "../lib/contract-state-coverage.ts";
import { eventsTotal } from "../lib/events-total.ts";
import { createMemoizedReader } from "../lib/memoized-reader.ts";
import { readNodeTip } from "../lib/node-tip.ts";
import {
	type StreamsDumpsFreshness,
	getStreamsBulkManifest,
	streamsDumpsFreshness,
} from "../streams/dumps.ts";
import { getStreamsSigner } from "../streams/signing.ts";
import { type StreamsTip, getStreamsTip } from "../streams/tip.ts";
import { getApiTelemetrySnapshot } from "../telemetry/api.ts";

const app = new Hono();

type PublicIndexDecoderStatus = "ok" | "degraded" | "unavailable";

type PublicIndexDecoder = {
	decoder: string;
	eventType: string;
	status: PublicIndexDecoderStatus;
	lagSeconds: number | null;
	checkpointBlockHeight: number | null;
	/** Highest height this decoder has fully committed (sentinel cursor = H
	 *  done, mid-block = H-1) — the bound a consumer should read at, not the
	 *  raw checkpoint height. Additive: consumers on an older SDK that only
	 *  know `checkpointBlockHeight` are unaffected. */
	committedBlockHeight: number | null;
	tipBlockHeight: number | null;
	lastDecodedAt: string | null;
};

type PublicIndexStatus = {
	status: PublicIndexDecoderStatus;
	decoders: PublicIndexDecoder[];
};

type PublicStatusIndex = PublicIndexStatus & {
	events_total: number | null;
	contract_state: ContractStateCoverage | null;
};

type SemanticHealthStatus = "ok" | "degraded" | "unavailable";

type PublicServiceHealth = {
	name:
		| "api"
		| "database"
		| "indexer"
		| "decoder"
		| "subgraph_processor"
		| "bitcoin";
	status: SemanticHealthStatus;
};

const SUBGRAPH_PROCESSOR_STALE_MS = 90_000;
/**
 * How far the furthest-behind active subgraph may trail the chain tip before
 * the processor counts as degraded.
 *
 * Heartbeat freshness alone says the process is ALIVE, not that it is making
 * progress. On 2026-07-30 a three-block canonical gap wedged every subgraph
 * for hours while this endpoint reported `subgraph_processor: ok` the whole
 * time — the loop was ticking, deferring the same missing block each tick, and
 * heartbeating happily. Liveness and progress are different questions and this
 * endpoint now asks both.
 *
 * Sized well above normal catch-up churn (a redeploy/reindex legitimately runs
 * behind) so it flags a stall, not a busy backfill.
 */
const SUBGRAPH_PROCESSOR_LAG_BLOCKS = 500;

export function subgraphProcessorVerdict(input: {
	ageSeconds: number;
	blocksBehind: number | null;
}): { status: SemanticHealthStatus; reason: string } {
	if (input.ageSeconds * 1000 > SUBGRAPH_PROCESSOR_STALE_MS) {
		return { status: "degraded", reason: "stale" };
	}
	if (
		input.blocksBehind !== null &&
		input.blocksBehind > SUBGRAPH_PROCESSOR_LAG_BLOCKS
	) {
		return { status: "degraded", reason: "stalled" };
	}
	return { status: "ok", reason: "fresh" };
}

const DECODER_EVENT_TYPE: Record<string, string> = {
	...DECODER_EVENT_TYPES,
	"decode.sbtc.v1": "sbtc",
	"decode.pox5.v1": "pox5_event",
	"decode.bns.v1": "bns_print",
};

function indexDecoders(): Array<{ decoder: string; eventType: string }> {
	return getEnabledDecoderNames().map((decoder) => ({
		decoder,
		eventType: DECODER_EVENT_TYPE[decoder] ?? decoder,
	}));
}

export function publicIndexStatusFromDecoderHealth(
	health: DecodersHealth | null,
): PublicIndexStatus {
	if (!health) {
		return {
			status: "unavailable",
			decoders: indexDecoders().map((decoder) => ({
				...decoder,
				status: "unavailable",
				lagSeconds: null,
				checkpointBlockHeight: null,
				committedBlockHeight: null,
				tipBlockHeight: null,
				lastDecodedAt: null,
			})),
		};
	}

	const byName = new Map(
		health.decoders.map((decoder) => [decoder.decoder, decoder]),
	);
	const decoders: PublicIndexDecoder[] = indexDecoders().map((decoder) => {
		const source = byName.get(decoder.decoder);
		if (!source) {
			return {
				...decoder,
				status: "unavailable" as const,
				lagSeconds: null,
				checkpointBlockHeight: null,
				committedBlockHeight: null,
				tipBlockHeight: null,
				lastDecodedAt: null,
			};
		}

		return {
			...decoder,
			status: source.status === "healthy" ? "ok" : "degraded",
			lagSeconds: source.lag_seconds,
			checkpointBlockHeight: source.checkpoint_block_height,
			committedBlockHeight: source.checkpoint_committed_height,
			tipBlockHeight: source.tip_block_height,
			lastDecodedAt: source.last_decoded_at,
		};
	});

	const status = decoders.every((decoder) => decoder.status === "ok")
		? "ok"
		: decoders.every((decoder) => decoder.status === "unavailable")
			? "unavailable"
			: "degraded";

	return { status, decoders };
}

function serviceStatusFromPublicIndex(
	index: PublicIndexStatus,
): SemanticHealthStatus {
	if (index.status === "ok") return "ok";
	if (index.status === "degraded") return "degraded";
	return "unavailable";
}

/**
 * Tip lag (seconds) at which the node counts as degraded.
 *
 * Keep in sync with `LAG_DEGRADED_SECONDS` in apps/web/src/lib/status-page.ts —
 * every other surface is judged against that same 180s bar.
 *
 * This was 60s, which is inside normal block-spacing variance: sampled against
 * prod, real tip lag sawtooths between ~15s and ~130s as it climbs waiting for
 * the next block and resets when one lands. That put `node` over the line about
 * 18% of the time, and because the status page takes the WORST surface, roughly
 * one in five loads rendered "Some systems degraded" while every other surface
 * was ok and the API's own top-level status said `healthy`. The web side had
 * already moved its threshold to 180s to stop exactly this flapping, but could
 * not fix it here: `node.status` crosses the wire pre-computed as a string, so
 * the raw lag needed to apply a threshold never reaches the browser.
 */
export const NODE_LAG_DEGRADED_SECONDS = 180;

export function nodeStatusFromStreamsTip(
	streamsTip: StreamsTip | null,
): SemanticHealthStatus {
	if (!streamsTip) return "unavailable";
	if (streamsTip.lag_seconds >= NODE_LAG_DEGRADED_SECONDS) return "degraded";
	return "ok";
}

function overallPublicStatus(
	services: PublicServiceHealth[],
): "healthy" | "degraded" {
	return services.every((service) => service.status === "ok")
		? "healthy"
		: "degraded";
}

/**
 * The Bitcoin (Runes) plane: is its database answering. Only reported when
 * `BITCOIN_DATABASE_URL` is set — unset means Runes isn't provisioned here,
 * which is a normal state, not an outage.
 *
 * From 2026-10-22 to 10-28 hosted Runes answered 500 on every read (the API
 * lost its route to the bitcoin Postgres in a network recreate) while this
 * endpoint said `healthy`, so the health alert never fired. A tip read that
 * fails or times out is `unavailable` and degrades the top-level status.
 */
export type PublicBitcoinStatus = {
	status: SemanticHealthStatus;
	tip: BitcoinIndexTip | null;
};

export function publicBitcoinStatus(
	tip: PromiseSettledResult<BitcoinIndexTip | null>,
): PublicBitcoinStatus {
	return tip.status === "fulfilled" && tip.value
		? { status: "ok", tip: tip.value }
		: { status: "unavailable", tip: null };
}

// Bounded like `getIndexerHealth`: an unreachable host would otherwise hold
// the response for the Postgres client's 30s connect timeout.
const BITCOIN_TIP_TIMEOUT_MS = 2000;
const STATUS_DB_TIMEOUT_MS = 5_000;
const STATUS_HTTP_TIMEOUT_MS = 3_000;
const STATUS_NODE_TIP_TIMEOUT_MS = 4_500;

async function withTimeout<T>(
	promise: Promise<T>,
	ms: number,
	label: string,
): Promise<T> {
	promise.catch(() => {});
	let timer: ReturnType<typeof setTimeout> | undefined;
	try {
		return await Promise.race([
			promise,
			new Promise<never>((_, reject) => {
				timer = setTimeout(() => reject(new Error(`${label} timeout`)), ms);
				timer.unref?.();
			}),
		]);
	} finally {
		clearTimeout(timer);
	}
}

function readBitcoinTipBounded(): Promise<BitcoinIndexTip> {
	return withTimeout(getBitcoinTip(), BITCOIN_TIP_TIMEOUT_MS, "bitcoin tip");
}

async function getIndexerHealth(): Promise<{
	blocksReceivedOutOfOrder?: number;
} | null> {
	return fetch(`${process.env.INDEXER_URL || "http://localhost:3700"}/health`, {
		signal: AbortSignal.timeout(1000),
	}).then((r) =>
		r.ok ? (r.json() as Promise<{ blocksReceivedOutOfOrder?: number }>) : null,
	);
}

app.get("/health", async (c) => {
	// `image_sha` lets operators detect deploy drift without shelling in —
	// `curl /health` shows which commit the running API was built from.
	// Sourced from `DEPLOY_IMAGE_TAG` env (the git SHA the Deploy workflow
	// pinned when starting this container).
	// `deploy_sequence` rises with every deploy and rollback (set by
	// deploy.sh / rollback.sh), so the workload host can tell a newer deploy
	// from a replica still on an older one.
	const sequence = Number(process.env.DEPLOY_SEQUENCE);
	return c.json({
		status: "ok",
		image_sha: process.env.DEPLOY_IMAGE_TAG ?? null,
		deploy_sequence:
			process.env.DEPLOY_SEQUENCE && Number.isSafeInteger(sequence)
				? sequence
				: null,
	});
});

async function buildPublicStatus() {
	const db = getDb();
	const mode = getInstanceMode();
	// Chain + decoded tables (blocks, decoder_checkpoints) live on SOURCE; read
	// them from there. Under the active DB split getDb() is TARGET (control plane),
	// where those tables exist but are empty — reading them via getDb() falsely
	// reports the decoders/chain as degraded.
	const sourceDb = getSourceReadDb();
	const [
		dbResult,
		indexerResult,
		streamsTipResult,
		decodersResult,
		dumpsManifestResult,
		subgraphProcessorHeartbeat,
		chainIntegrityResult,
		subgraphProgressResult,
		nodeTipResult,
		bitcoinTipResult,
	] = await Promise.allSettled([
		withTimeout(sql`SELECT 1`.execute(db), STATUS_DB_TIMEOUT_MS, "db ping"),
		withTimeout(getIndexerHealth(), STATUS_HTTP_TIMEOUT_MS, "indexer health"),
		withTimeout(
			Promise.resolve(getStreamsTip()),
			STATUS_DB_TIMEOUT_MS,
			"streams tip",
		),
		withTimeout(
			getDecodersHealth({ db: sourceDb }),
			STATUS_DB_TIMEOUT_MS,
			"decoders health",
		),
		withTimeout(
			getStreamsBulkManifest(),
			STATUS_HTTP_TIMEOUT_MS,
			"dumps manifest",
		),
		withTimeout(
			db
				.selectFrom("service_heartbeats")
				.select("updated_at")
				.where("name", "=", "subgraph-processor")
				.executeTakeFirst(),
			STATUS_DB_TIMEOUT_MS,
			"subgraph heartbeat",
		),
		withTimeout(
			checkChainDataIntegrity(sourceDb),
			STATUS_DB_TIMEOUT_MS,
			"chain integrity",
		),
		withTimeout(
			db
				.selectFrom("subgraphs")
				.select(({ fn }) => fn.min("last_processed_block").as("min_block"))
				.where("status", "in", ["active", "reindexing"])
				.executeTakeFirst(),
			STATUS_DB_TIMEOUT_MS,
			"subgraph progress",
		),
		withTimeout(readNodeTip(), STATUS_NODE_TIP_TIMEOUT_MS, "node tip"),
		isBitcoinConfigured() ? readBitcoinTipBounded() : Promise.resolve(null),
	]);
	// Read before the block below — the processor's verdict depends on it.
	const streamsTipForProgress: StreamsTip | null =
		streamsTipResult.status === "fulfilled" ? streamsTipResult.value : null;
	const subgraphProcessorDetail: {
		status: SemanticHealthStatus;
		lastSeen: string | null;
		ageSeconds: number | null;
		blocksBehind: number | null;
		reason: string;
	} = (() => {
		if (subgraphProcessorHeartbeat.status !== "fulfilled") {
			const reason =
				subgraphProcessorHeartbeat.reason instanceof Error
					? subgraphProcessorHeartbeat.reason.message
					: String(subgraphProcessorHeartbeat.reason ?? "query_failed");
			return {
				status: "unavailable",
				lastSeen: null,
				ageSeconds: null,
				blocksBehind: null,
				reason: `query_error: ${reason.slice(0, 200)}`,
			};
		}
		const row = subgraphProcessorHeartbeat.value;
		if (!row) {
			return {
				status: "unavailable",
				lastSeen: null,
				ageSeconds: null,
				blocksBehind: null,
				reason: "no_heartbeat_row",
			};
		}
		const lastSeen = new Date(row.updated_at);
		const ageSeconds = Math.floor((Date.now() - lastSeen.getTime()) / 1000);
		const minBlock =
			subgraphProgressResult.status === "fulfilled"
				? Number(subgraphProgressResult.value?.min_block ?? 0)
				: 0;
		const tipHeight = streamsTipForProgress?.block_height ?? 0;
		const blocksBehind =
			minBlock > 0 && tipHeight > 0 ? Math.max(0, tipHeight - minBlock) : null;
		const verdict = subgraphProcessorVerdict({ ageSeconds, blocksBehind });
		return {
			...verdict,
			lastSeen: lastSeen.toISOString(),
			ageSeconds,
			blocksBehind,
		};
	})();
	const subgraphProcessorStatus = subgraphProcessorDetail.status;
	const streamsTip: StreamsTip | null = streamsTipForProgress;
	const chainTip = streamsTip?.block_height ?? null;
	const decodersHealth: DecodersHealth | null =
		decodersResult.status === "fulfilled" ? decodersResult.value : null;
	const index: PublicStatusIndex = {
		...publicIndexStatusFromDecoderHealth(decodersHealth),
		events_total: eventsTotal.read(),
		contract_state: contractStateCoverage.read(),
	};
	const dumps: StreamsDumpsFreshness = streamsDumpsFreshness({
		manifest:
			dumpsManifestResult.status === "fulfilled"
				? dumpsManifestResult.value.manifest
				: null,
		chainTip,
	});
	const bitcoin: PublicBitcoinStatus | null = isBitcoinConfigured()
		? publicBitcoinStatus(bitcoinTipResult)
		: null;
	const services: PublicServiceHealth[] = [
		{ name: "api", status: "ok" },
		{
			name: "database",
			status: dbResult.status === "fulfilled" ? "ok" : "unavailable",
		},
		{
			name: "indexer",
			status:
				indexerResult.status === "fulfilled" && indexerResult.value
					? "ok"
					: "unavailable",
		},
		{ name: "decoder", status: serviceStatusFromPublicIndex(index) },
		...(mode !== "platform"
			? [
					{
						name: "subgraph_processor" as const,
						status: subgraphProcessorStatus,
					},
				]
			: []),
		...(bitcoin ? [{ name: "bitcoin" as const, status: bitcoin.status }] : []),
	];

	// Chain-data integrity: catches a wrong/empty Postgres volume being served
	// (the tip looks current but the history its tip implies is missing). On
	// failure we degrade the top-level status so monitoring alarms — but we do
	// NOT mark a core service down, so the deploy smoke gate isn't tripped by a
	// transient false positive. `unavailable` here = the check itself errored.
	const chainIntegrity =
		chainIntegrityResult.status === "fulfilled"
			? chainIntegrityResult.value
			: {
					ok: true,
					maxHeight: 0,
					sampleHeight: null,
					sampleBlocks: 0,
					reason: "check_failed",
				};

	return {
		status: chainIntegrity.ok ? overallPublicStatus(services) : "degraded",
		chainTip,
		chainIntegrity,
		streams: {
			status: streamsTip ? "ok" : "unavailable",
			tip: streamsTip,
			dumps,
		},
		index,
		api: getApiTelemetrySnapshot(),
		node: {
			status: nodeStatusFromStreamsTip(streamsTip),
			// The node's own view, so a reader can tell a Stacks stall (node level
			// with `chainTip`, Bitcoin moving) from us falling behind (node ahead).
			// Null when the node can't be read.
			...(nodeTipResult.status === "fulfilled" && nodeTipResult.value
				? nodeTipResult.value
				: { stacksTip: null, bitcoinTip: null }),
		},
		...(mode !== "platform"
			? { subgraphProcessor: subgraphProcessorDetail }
			: {}),
		...(bitcoin ? { bitcoin } : {}),
		services,
		timestamp: new Date().toISOString(),
	};
}

const newPublicStatusReader = () =>
	createMemoizedReader(buildPublicStatus, {
		ttlMs: 5_000,
		staleMs: 60_000,
		waitMs: 10_000,
		maxRefreshMs: 15_000,
		onError: (error) =>
			logger.warn("public_status.build_failed", { error: String(error) }),
	});
let readPublicStatus = newPublicStatusReader();

export function _resetPublicStatusMemoForTests(): void {
	readPublicStatus = newPublicStatusReader();
}

app.get("/public/status", async (c) => {
	const body = await readPublicStatus();
	if (!body) {
		c.header("Cache-Control", "no-store");
		return c.json({ status: "unavailable" }, 503);
	}
	// Keyless and polled by every open marketing tab: a short shared-cache TTL
	// lets a CDN absorb the load (events_total itself refreshes every ~10s). The
	// body is also built at most once per 5s per process, so the header is no
	// longer the only bound.
	c.header("Cache-Control", "public, max-age=5, s-maxage=5");
	return c.json(body);
});

app.get("/public/streams/dumps/manifest", async (c) => {
	const snapshot = await getStreamsBulkManifest();
	if (!snapshot.manifest) {
		return c.json(
			{ status: "unavailable", message: "manifest not available" },
			503,
		);
	}
	c.header("Cache-Control", "public, max-age=30, s-maxage=30");
	c.header("Content-Type", "application/json; charset=utf-8");
	return c.json(snapshot.manifest);
});

app.get("/public/streams/signing-key", (c) => {
	const signer = getStreamsSigner();
	if (!signer) {
		return c.json(
			{ status: "unavailable", message: "response signing not enabled" },
			503,
		);
	}
	c.header("Cache-Control", "public, max-age=300, s-maxage=300");
	return c.json({
		algorithm: "ed25519",
		key_id: signer.keyId,
		public_key_pem: signer.publicKeyPem,
	});
});

app.get("/status", async (c) => {
	const db = getDb();
	const mode = getInstanceMode();
	const sourceDb = getSourceReadDb();

	const [
		dbResult,
		progressResult,
		indexerResult,
		subgraphResult,
		gapSummaryResult,
		streamsTipResult,
		decodersResult,
		subgraphProcessorHeartbeat,
	] = await Promise.allSettled([
		sql`SELECT 1`.execute(db),
		sourceDb.selectFrom("index_progress").selectAll().execute(),
		getIndexerHealth(),
		db.selectFrom("subgraphs").selectAll().execute(),
		getGapSummaryBySubgraph(db),
		getStreamsTip(),
		getDecodersHealth({ db: sourceDb }),
		db
			.selectFrom("service_heartbeats")
			.select("updated_at")
			.where("name", "=", "subgraph-processor")
			.executeTakeFirst(),
	]);

	const dbStatus = dbResult.status === "fulfilled" ? "ok" : "error";
	const subgraphProcessorStatus: SemanticHealthStatus = (() => {
		if (subgraphProcessorHeartbeat.status !== "fulfilled") return "unavailable";
		const row = subgraphProcessorHeartbeat.value;
		if (!row) return "unavailable";
		const ageMs = Date.now() - new Date(row.updated_at).getTime();
		return ageMs <= SUBGRAPH_PROCESSOR_STALE_MS ? "ok" : "degraded";
	})();

	let progress: Array<{
		network: string;
		lastIndexedBlock: number;
		lastContiguousBlock: number;
		highestSeenBlock: number;
		updatedAt: string;
	}> = [];
	let chainTip: number | null = null;
	if (progressResult.status === "fulfilled") {
		progress = progressResult.value.map((p) => ({
			network: p.network,
			lastIndexedBlock: p.last_indexed_block,
			lastContiguousBlock: p.last_contiguous_block,
			highestSeenBlock: p.highest_seen_block,
			updatedAt: p.updated_at.toISOString(),
		}));
		if (progressResult.value.length > 0) {
			chainTip = Math.max(
				...progressResult.value.map((p) => p.highest_seen_block),
			);
		}
	}

	const blocksReceivedOutOfOrder =
		indexerResult.status === "fulfilled" && indexerResult.value
			? (indexerResult.value.blocksReceivedOutOfOrder ?? 0)
			: 0;

	const gapMap = new Map<
		string,
		{ gapCount: number; totalMissingBlocks: number }
	>();
	if (gapSummaryResult.status === "fulfilled") {
		for (const g of gapSummaryResult.value) {
			gapMap.set(g.subgraphName, g);
		}
	}

	let subgraphHealth: Array<{
		name: string;
		status: string;
		lastProcessedBlock: number;
		totalProcessed: number;
		totalErrors: number;
		errorRate: number;
		lastError: string | null;
		gapCount: number;
		totalMissingBlocks: number;
		integrity: string;
	}> = [];
	if (subgraphResult.status === "fulfilled") {
		subgraphHealth = subgraphResult.value.map((v) => {
			const gaps = gapMap.get(v.name);
			return {
				name: v.name,
				status: v.status,
				lastProcessedBlock: v.last_processed_block,
				totalProcessed: v.total_processed,
				totalErrors: v.total_errors,
				errorRate:
					v.total_processed > 0
						? Number.parseFloat((v.total_errors / v.total_processed).toFixed(4))
						: 0,
				lastError: v.last_error ?? null,
				gapCount: gaps?.gapCount ?? 0,
				totalMissingBlocks: gaps?.totalMissingBlocks ?? 0,
				integrity: (gaps?.gapCount ?? 0) > 0 ? "gaps_detected" : "complete",
			};
		});
	}

	const integrity =
		progress.length > 0 &&
		progress.every((p) => p.lastContiguousBlock >= p.lastIndexedBlock)
			? "complete"
			: "gaps_detected";
	const streamsTip: StreamsTip | null =
		streamsTipResult.status === "fulfilled" ? streamsTipResult.value : null;
	const decodersHealth: DecodersHealth | null =
		decodersResult.status === "fulfilled" ? decodersResult.value : null;
	const index = publicIndexStatusFromDecoderHealth(decodersHealth);
	const services: PublicServiceHealth[] = [
		{ name: "api", status: "ok" },
		{
			name: "database",
			status: dbStatus === "ok" ? "ok" : "unavailable",
		},
		{
			name: "indexer",
			status:
				indexerResult.status === "fulfilled" && indexerResult.value
					? "ok"
					: "unavailable",
		},
		{ name: "decoder", status: serviceStatusFromPublicIndex(index) },
		...(mode !== "platform"
			? [
					{
						name: "subgraph_processor" as const,
						status: subgraphProcessorStatus,
					},
				]
			: []),
	];

	return c.json({
		status: overallPublicStatus(services),
		network: stacksNetwork(),
		database: { status: dbStatus, split: getDbSplitStatus() },
		api: getApiTelemetrySnapshot(),
		node: {
			status: nodeStatusFromStreamsTip(streamsTip),
		},
		services,
		indexProgress: progress,
		integrity,
		gaps: [],
		totalMissingBlocks: 0,
		blocksReceivedOutOfOrder,
		chainTip: streamsTip?.block_height ?? chainTip,
		streams: {
			status: streamsTip ? "ok" : "unavailable",
			tip: streamsTip,
		},
		index,
		activeSubgraphs: subgraphHealth.filter((v) => v.status === "active").length,
		subgraphs: subgraphHealth,
		timestamp: new Date().toISOString(),
	});
});

export default app;
