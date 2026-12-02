import { rm } from "node:fs/promises";
import { join } from "node:path";
import { stacksNetwork } from "@secondlayer/shared";
import { getSourceDb } from "@secondlayer/shared/db";
import type { Database } from "@secondlayer/shared/db/schema";
import { logger } from "@secondlayer/shared/logger";
import type { Kysely } from "kysely";
import {
	type ColdS3,
	type ColdStep,
	JOURNAL_HOT_WINDOW_DEFAULT,
	JOURNAL_RANGE_SIZE,
	type JournalColdKind,
	coldLocalManifestPath,
	coldLocalPath,
	coldS3FromEnv,
	deleteColdRange,
	exportJournalRange,
	nextColdStep,
	resolvePublicKeyPem,
	verifyJournalRange,
	withColdKindLock,
} from "./journal-cold.ts";

const TICK_MS = 3_600_000;
const KINDS: readonly JournalColdKind[] = ["new_block", "new_burn_block"];

export type JournalColdLoopState = {
	enabled: boolean;
	lastTickAt: number;
	lastStep: ColdStep | null;
	lastError: string | null;
};

export const journalColdLoopState: JournalColdLoopState = {
	enabled: false,
	lastTickAt: 0,
	lastStep: null,
	lastError: null,
};

export type JournalColdDeps = {
	db: Kysely<Database>;
	network: string;
	s3: ColdS3;
	signingPrivateKeyPem: string;
	publicKeyPem: string;
	workDir: string;
	hotWindowHeights: number;
};

export async function runJournalColdStep(
	deps: JournalColdDeps,
	kind: JournalColdKind,
): Promise<ColdStep | null> {
	const locked = await withColdKindLock(deps.db, deps.network, kind, () =>
		runLockedJournalColdStep(deps, kind),
	);
	if (!locked.acquired) {
		logger.info("journal-cold.lock_busy", { kind });
		return null;
	}
	return locked.value;
}

async function runLockedJournalColdStep(
	deps: JournalColdDeps,
	kind: JournalColdKind,
): Promise<ColdStep | null> {
	const { db, network } = deps;
	const step = await nextColdStep(db, network, kind, deps.hotWindowHeights);
	if (!step) return null;
	const started = performance.now();
	const seconds = () =>
		Number(((performance.now() - started) / 1000).toFixed(1));

	if (step.action === "export") {
		const outDir = join(deps.workDir, "journal-cold");
		const result = await exportJournalRange({
			db,
			network,
			kind,
			from: step.from,
			to: step.from + JOURNAL_RANGE_SIZE - 1,
			outDir,
			hotWindowHeights: deps.hotWindowHeights,
			signingPrivateKeyPem: deps.signingPrivateKeyPem,
			s3: deps.s3,
			apply: true,
		});
		const filePath = coldLocalPath(outDir, network, kind, step.from);
		await rm(filePath, { force: true });
		await rm(coldLocalManifestPath(filePath), { force: true });
		logger.info("journal-cold.export", {
			kind,
			from: step.from,
			status: result.status,
			rows: result.rows,
			seconds: seconds(),
		});
		return step;
	}

	if (step.action === "verify") {
		const result = await verifyJournalRange({
			db,
			network,
			kind,
			from: step.from,
			publicKeyPem: deps.publicKeyPem,
			s3: deps.s3,
			workDir: deps.workDir,
		});
		if (!result.ok) {
			throw new Error(
				`journal-cold: verify ${kind} ${step.from} failed: ${result.reason}`,
			);
		}
		logger.info("journal-cold.verify", {
			kind,
			from: step.from,
			rows: result.rows,
			seconds: seconds(),
		});
		return step;
	}

	const result = await deleteColdRange({ db, network, kind, from: step.from });
	logger.info("journal-cold.delete", {
		kind,
		from: step.from,
		status: result.status,
		rows: result.status === "deleted" ? result.rows : 0,
		seconds: seconds(),
	});
	return step;
}

function signingPrivateKeyFromEnv(): string {
	return (process.env.STREAMS_SIGNING_PRIVATE_KEY ?? "").replace(/\\n/g, "\n");
}

export function startJournalColdLoop(): () => void {
	const signingPrivateKeyPem = signingPrivateKeyFromEnv();
	if (
		process.env.STREAMS_BULK_PUBLISHER_ENABLED !== "true" ||
		!signingPrivateKeyPem
	) {
		logger.info("Journal cold loop disabled");
		return () => {};
	}

	const deps: JournalColdDeps = {
		db: getSourceDb(),
		network: stacksNetwork(),
		s3: coldS3FromEnv(),
		signingPrivateKeyPem,
		publicKeyPem: resolvePublicKeyPem(),
		workDir: process.env.TMPDIR ?? "/tmp",
		hotWindowHeights: JOURNAL_HOT_WINDOW_DEFAULT,
	};
	journalColdLoopState.enabled = true;
	logger.info("Starting journal cold loop", { intervalMs: TICK_MS });

	let running = false;
	let stopped = false;

	async function tick() {
		if (running || stopped) return;
		running = true;
		journalColdLoopState.lastTickAt = Date.now();
		try {
			for (const kind of KINDS) {
				if (stopped) break;
				const step = await runJournalColdStep(deps, kind);
				if (step) journalColdLoopState.lastStep = step;
			}
			journalColdLoopState.lastError = null;
		} catch (err) {
			const message = err instanceof Error ? err.message : String(err);
			journalColdLoopState.lastError = message;
			logger.error("Journal cold loop tick failed", { error: message });
		} finally {
			running = false;
		}
	}

	const timer = setInterval(() => {
		void tick();
	}, TICK_MS);
	void tick();

	return () => {
		stopped = true;
		clearInterval(timer);
		journalColdLoopState.enabled = false;
		logger.info("Journal cold loop stopped");
	};
}
