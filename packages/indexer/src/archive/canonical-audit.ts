import {
	DEFAULT_BTC_CONFIRMATIONS,
	finalizedBurnHeight,
} from "@secondlayer/shared";
import {
	ARCHIVE_DATASETS,
	type ArchiveDataset,
	archiveHeightColumn,
	isOptionalDataset,
} from "@secondlayer/shared/archive/datasets";
import { closeDbOrTimeout, getSourceDb, sql } from "@secondlayer/shared/db";
import {
	findBurnHeightRegressions,
	findDuplicateTxIndexes,
	findShortBlocks,
} from "@secondlayer/shared/db/queries/integrity";
import type { Database } from "@secondlayer/shared/db/schema";
import type { Kysely } from "kysely";
import { getFinalizedStacksHeight } from "../streams-tip.ts";

export const CANONICAL_AUDIT_SCHEMA_VERSION = 1;

export type CanonicalCoverageAudit = {
	schema_version: typeof CANONICAL_AUDIT_SCHEMA_VERSION;
	generated_at: string;
	network: string;
	assurance: "db-reconstructive";
	source: "postgres-canonical-snapshot";
	coverage: {
		from_block: number | null;
		to_block: number | null;
	};
	counts: {
		blocks: number;
		transactions: number;
		events: number;
		state_writes?: number;
	};
	continuity: CanonicalContinuity;
	tx_event_height_desync: TxEventHeightDesync;
	block_field_gaps: BlockFieldGaps;
	row_invariants: RowInvariants;
	observer_journal: {
		available: boolean;
		sequence_from: string | null;
		sequence_to: string | null;
		processed: number;
		received: number;
		failed: number;
		paths: string[];
		cold_ranges: number;
		cold_rows: number;
		cold_verified_ranges: number;
		cold_from_height: number | null;
		cold_to_height: number | null;
	};
};

export type CanonicalContinuity = {
	healthy: boolean;
	complete: boolean;
	start_mismatch: boolean;
	prefix_gap: { from_block: number; to_block: number } | null;
	suffix_gap: { from_block: number; to_block: number } | null;
	suffix_checked: boolean;
	gap_count: number;
	missing_blocks: number;
	first_gap: { from_block: number; to_block: number } | null;
	broken_link_count: number;
	first_broken_link_height: number | null;
	duplicate_height_count: number;
	first_duplicate_height: number | null;
	short_block_count: number;
	first_short_block_height: number | null;
};

export type RowInvariants = {
	healthy: boolean;
	duplicate_tx_index_count: number;
	first_duplicate_tx_index: { height: number; tx_index: number } | null;
	tx_index_floor_height: number;
	burn_height_regression_count: number;
	first_burn_height_regression_height: number | null;
};

export type TxEventHeightDesync = {
	healthy: boolean;
	count: number;
	floor_height: number;
};

/**
 * Canonical blocks in the trailing window with a field the node always sends
 * but we stored empty: `timestamp = 0`, or NULL `burn_block_hash` /
 * `index_block_hash`. Ingest still writes these rows (blocking the chain over
 * metadata is worse), so this is the standing check that surfaces it — the
 * 2026-04→06 gap went 7 months unseen because nothing looked. Every field here
 * can be backfilled from the node (`repair-block-fields.ts`). Not part of
 * `continuity`: genesis→7,440,673 still lacks hashes until the v2 cutover, and
 * export must not refuse over that.
 */
export type BlockFieldGaps = {
	healthy: boolean;
	empty_field_blocks: number;
	first_empty_field_height: number | null;
	floor_height: number;
};

/**
 * Trailing window (in blocks) the desync check is bounded to. Desync — an
 * event's block_height disagreeing with its own transaction's block_height —
 * only ever arises near the tip during forks; the unbounded join was
 * measured to time out (>120s) on the 207M-row events table, so this checks
 * a bounded trailing window instead of the whole chain.
 */
export const TX_EVENT_HEIGHT_DESYNC_WINDOW_BLOCKS = 200_000;

export function computeDesyncFloorHeight(
	tipHeight: number,
	windowBlocks: number = TX_EVENT_HEIGHT_DESYNC_WINDOW_BLOCKS,
): number {
	return Math.max(0, tipHeight - windowBlocks);
}

export function summarizeCanonicalContinuity(input: {
	fromBlock: number | null;
	toBlock: number | null;
	expectedFromBlock: number;
	expectedToBlock?: number;
	gapCount: number;
	missingBlocks: number;
	firstGap: { from_block: number; to_block: number } | null;
	brokenLinkCount: number;
	firstBrokenLinkHeight: number | null;
	duplicateHeightCount: number;
	firstDuplicateHeight: number | null;
	shortBlockCount: number;
	firstShortBlockHeight: number | null;
}): CanonicalContinuity {
	const prefixGap =
		input.fromBlock !== null && input.fromBlock > input.expectedFromBlock
			? {
					from_block: input.expectedFromBlock,
					to_block: input.fromBlock - 1,
				}
			: null;
	const prefixMissing = prefixGap
		? prefixGap.to_block - prefixGap.from_block + 1
		: 0;
	const suffixGap =
		input.expectedToBlock !== undefined &&
		input.toBlock !== null &&
		input.toBlock < input.expectedToBlock
			? {
					from_block: input.toBlock + 1,
					to_block: input.expectedToBlock,
				}
			: null;
	const suffixMissing = suffixGap
		? suffixGap.to_block - suffixGap.from_block + 1
		: 0;

	const healthy =
		input.fromBlock !== null &&
		input.fromBlock === input.expectedFromBlock &&
		prefixGap === null &&
		suffixGap === null &&
		input.gapCount === 0 &&
		input.brokenLinkCount === 0 &&
		input.duplicateHeightCount === 0 &&
		input.shortBlockCount === 0;

	return {
		healthy,
		complete: healthy && input.expectedToBlock !== undefined,
		start_mismatch:
			input.fromBlock !== null && input.fromBlock !== input.expectedFromBlock,
		prefix_gap: prefixGap,
		suffix_gap: suffixGap,
		suffix_checked: input.expectedToBlock !== undefined,
		gap_count: input.gapCount,
		missing_blocks: input.missingBlocks + prefixMissing + suffixMissing,
		first_gap: input.firstGap,
		broken_link_count: input.brokenLinkCount,
		first_broken_link_height: input.firstBrokenLinkHeight,
		duplicate_height_count: input.duplicateHeightCount,
		first_duplicate_height: input.firstDuplicateHeight,
		short_block_count: input.shortBlockCount,
		first_short_block_height: input.firstShortBlockHeight,
	};
}

export type CanonicalCoverageAuditOptions = {
	network: string;
	expectedFromBlock?: number;
	expectedToBlock?: number;
	generatedAt?: string;
	db?: Kysely<Database>;
};

type CountRow = { count: string | number };

/**
 * The datasets an export of `[fromBlock, …]` publishes. Core datasets always;
 * an optional one (`state_writes`) only when the instance holds it from the
 * start of the range, measured as its lowest stored height being at or below
 * `max(fromBlock, 1)` — the node never reports writes for the boot block, so
 * a genesis export is covered from block 1.
 *
 * A dataset that fails this is omitted entirely: no partitions, no
 * zero-record ranges, no count. Publishing zero-row ranges for heights that
 * were never collected would tell every consumer the chain wrote nothing
 * there, which is false.
 */
export async function exportableDatasets(
	db: Kysely<Database>,
	fromBlock: number,
): Promise<ArchiveDataset[]> {
	const datasets: ArchiveDataset[] = [];
	for (const dataset of ARCHIVE_DATASETS) {
		if (
			!isOptionalDataset(dataset) ||
			(await holdsFromStart(db, dataset, fromBlock))
		) {
			datasets.push(dataset);
		}
	}
	return datasets;
}

async function holdsFromStart(
	db: Kysely<Database>,
	dataset: ArchiveDataset,
	fromBlock: number,
): Promise<boolean> {
	const { rows } = await sql<{ min: string | number | null }>`
		SELECT min(${sql.ref(archiveHeightColumn(dataset))}) AS min
		FROM ${sql.table(dataset)}
	`.execute(db);
	const min = rows[0]?.min;
	return (
		min !== null && min !== undefined && Number(min) <= Math.max(fromBlock, 1)
	);
}

/**
 * Audit the canonical product database in one repeatable-read snapshot.
 *
 * This intentionally reports `db-reconstructive`: it proves the exported
 * canonical tables are internally complete, not that an observer callback was
 * never omitted before the durable journal existed. Without `expectedToBlock`,
 * the result is a contiguous-prefix diagnostic and `continuity.complete` is
 * false.
 */
export async function auditCanonicalCoverage(
	options: CanonicalCoverageAuditOptions,
): Promise<CanonicalCoverageAudit> {
	const db = options.db ?? getSourceDb();

	return db.transaction().execute(async (tx) => {
		await sql`SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY`.execute(
			tx,
		);
		return auditCanonicalCoverageInSnapshot(tx, options);
	});
}

/**
 * The audit body, for callers that already hold a repeatable-read snapshot —
 * the archive exporter runs this inside the SAME snapshot it exports from, so
 * the audit verdict and the exported bytes describe one database state.
 */
export async function auditCanonicalCoverageInSnapshot(
	tx: Kysely<Database>,
	options: Omit<CanonicalCoverageAuditOptions, "db">,
): Promise<CanonicalCoverageAudit> {
	const expectedFromBlock = options.expectedFromBlock ?? 0;
	const expectedToBlock = options.expectedToBlock;
	const generatedAt = options.generatedAt ?? new Date().toISOString();

	{
		const coverage = await sql<{
			from_block: string | null;
			to_block: string | null;
			block_count: string | number;
		}>`
			SELECT
				MIN(height) AS from_block,
				MAX(height) AS to_block,
				COUNT(*) AS block_count
			FROM blocks
			WHERE canonical = true
		`.execute(tx);
		const coverageRow = coverage.rows[0];
		const fromBlock = nullableNumber(coverageRow?.from_block);
		const toBlock = nullableNumber(coverageRow?.to_block);

		const transactionCount = await countCanonicalRows(
			tx,
			"transactions",
			"block_height",
		);
		const eventCount = await countCanonicalRows(tx, "events", "block_height");
		const stateWritesCount = (
			await exportableDatasets(tx, expectedFromBlock)
		).includes("state_writes")
			? await countCanonicalRows(tx, "state_writes", "block_height")
			: undefined;
		const gaps = await summarizeGaps(tx);
		const brokenLinks = await summarizeBrokenLinks(tx);
		const duplicateHeights = await summarizeDuplicateHeights(tx);
		const shortBlocks = await summarizeShortBlocks(tx);
		const desyncFloorHeight = computeDesyncFloorHeight(toBlock ?? 0);
		const desync = await summarizeTxEventHeightDesync(tx, desyncFloorHeight);
		const blockFieldGaps = await summarizeBlockFieldGaps(tx, desyncFloorHeight);

		const rowInvariants = await summarizeRowInvariants(tx, desyncFloorHeight);

		const journal = await readObserverJournal(tx, options.network);
		const continuity = summarizeCanonicalContinuity({
			fromBlock,
			toBlock,
			expectedFromBlock,
			expectedToBlock,
			gapCount: gaps.gap_count,
			missingBlocks: gaps.missing_blocks,
			firstGap: gaps.first_gap,
			brokenLinkCount: brokenLinks.broken_link_count,
			firstBrokenLinkHeight: brokenLinks.first_broken_link_height,
			duplicateHeightCount: duplicateHeights.duplicate_height_count,
			firstDuplicateHeight: duplicateHeights.first_duplicate_height,
			shortBlockCount: shortBlocks.short_block_count,
			firstShortBlockHeight: shortBlocks.first_short_block_height,
		});

		return {
			schema_version: CANONICAL_AUDIT_SCHEMA_VERSION,
			generated_at: generatedAt,
			network: options.network,
			assurance: "db-reconstructive",
			source: "postgres-canonical-snapshot",
			coverage: { from_block: fromBlock, to_block: toBlock },
			counts: {
				blocks: Number(coverageRow?.block_count ?? 0),
				transactions: transactionCount,
				events: eventCount,
				...(stateWritesCount === undefined
					? {}
					: { state_writes: stateWritesCount }),
			},
			continuity,
			tx_event_height_desync: {
				healthy: desync.count === 0,
				count: desync.count,
				floor_height: desyncFloorHeight,
			},
			block_field_gaps: blockFieldGaps,
			row_invariants: rowInvariants,
			observer_journal: journal,
		};
	}
}

async function countCanonicalRows(
	db: Kysely<Database>,
	table: Exclude<ArchiveDataset, "blocks">,
	blockColumn: "block_height",
): Promise<number> {
	const { rows } = await sql<CountRow>`
		SELECT COUNT(*) AS count
		FROM ${sql.table(table)} AS child
		INNER JOIN blocks AS block
			ON block.height = child.${sql.ref(blockColumn)}
			AND block.canonical = true
		`.execute(db);
	return Number(rows[0]?.count ?? 0);
}

async function summarizeGaps(db: Kysely<Database>): Promise<{
	gap_count: number;
	missing_blocks: number;
	first_gap: { from_block: number; to_block: number } | null;
}> {
	const { rows } = await sql<{
		gap_count: string | number;
		missing_blocks: string | number;
		first_gap_from: string | null;
		first_gap_to: string | null;
	}>`
		WITH ordered AS (
			SELECT
				height,
				LEAD(height) OVER (ORDER BY height) AS next_height
			FROM blocks
			WHERE canonical = true
		), gaps AS (
			SELECT height + 1 AS gap_from, next_height - 1 AS gap_to
			FROM ordered
			WHERE next_height - height > 1
		)
		SELECT
			COUNT(*) AS gap_count,
			COALESCE(SUM(gap_to - gap_from + 1), 0) AS missing_blocks,
			MIN(gap_from) AS first_gap_from,
			MIN(gap_to) FILTER (WHERE gap_from = (SELECT MIN(gap_from) FROM gaps)) AS first_gap_to
		FROM gaps
		`.execute(db);
	const row = rows[0];
	return {
		gap_count: Number(row?.gap_count ?? 0),
		missing_blocks: Number(row?.missing_blocks ?? 0),
		first_gap:
			row?.first_gap_from !== null && row?.first_gap_from !== undefined
				? {
						from_block: Number(row.first_gap_from),
						to_block: Number(row.first_gap_to),
					}
				: null,
	};
}

async function summarizeBrokenLinks(db: Kysely<Database>): Promise<{
	broken_link_count: number;
	first_broken_link_height: number | null;
}> {
	const { rows } = await sql<{
		broken_link_count: string | number;
		first_broken_link_height: string | null;
	}>`
		SELECT
			COUNT(*) AS broken_link_count,
			MIN(child.height) AS first_broken_link_height
		FROM blocks AS child
		INNER JOIN blocks AS parent ON parent.height = child.height - 1
		WHERE child.canonical = true
			AND parent.canonical = true
			AND child.parent_hash <> parent.hash
		`.execute(db);
	const row = rows[0];
	return {
		broken_link_count: Number(row?.broken_link_count ?? 0),
		first_broken_link_height: nullableNumber(row?.first_broken_link_height),
	};
}

async function summarizeDuplicateHeights(db: Kysely<Database>): Promise<{
	duplicate_height_count: number;
	first_duplicate_height: number | null;
}> {
	const { rows } = await sql<{
		duplicate_height_count: string | number;
		first_duplicate_height: string | null;
	}>`
		SELECT
			COUNT(*) AS duplicate_height_count,
			MIN(height) AS first_duplicate_height
		FROM (
			SELECT height
			FROM blocks
			WHERE canonical = true
			GROUP BY height
			HAVING COUNT(*) > 1
		) AS duplicate_heights
	`.execute(db);
	const row = rows[0];
	return {
		duplicate_height_count: Number(row?.duplicate_height_count ?? 0),
		first_duplicate_height: nullableNumber(row?.first_duplicate_height),
	};
}

/**
 * Canonical heights whose `transactions` row count disagrees with the
 * `blocks.tx_count` recorded at ingest — the exact shape of the 2026-09-27
 * incident (a tx re-mined onto the winning fork at a lower height was
 * skipped, then deleted with its losing-fork height). Unbounded (`window:
 * null`): the export covers full history, and a short block anywhere in that
 * history must refuse the export, not just one near the tip.
 */
async function summarizeShortBlocks(db: Kysely<Database>): Promise<{
	short_block_count: number;
	first_short_block_height: number | null;
}> {
	const shortBlocks = await findShortBlocks(db, { window: null });
	return {
		short_block_count: shortBlocks.length,
		first_short_block_height: shortBlocks[0]?.height ?? null,
	};
}

async function summarizeTxEventHeightDesync(
	db: Kysely<Database>,
	floorHeight: number,
): Promise<{ count: number }> {
	const { rows } = await sql<CountRow>`
		SELECT COUNT(*) AS count
		FROM transactions t
		JOIN events e ON e.tx_id = t.tx_id
		WHERE e.block_height <> t.block_height
			AND t.block_height > ${floorHeight}
		`.execute(db);
	return { count: Number(rows[0]?.count ?? 0) };
}

/** Bounded to the same trailing window as the desync check; height 0 is
 *  exempt (genesis carries no timestamp). See BlockFieldGaps. */
export async function summarizeBlockFieldGaps(
	db: Kysely<Database>,
	floorHeight: number,
): Promise<BlockFieldGaps> {
	const { rows } = await sql<{ count: string | number; first: string | null }>`
		SELECT COUNT(*) AS count, MIN(height) AS first
		FROM blocks
		WHERE canonical = true
			AND height > ${floorHeight}
			AND height > 0
			AND (timestamp = 0 OR burn_block_hash IS NULL OR index_block_hash IS NULL)
	`.execute(db);
	const count = Number(rows[0]?.count ?? 0);
	return {
		healthy: count === 0,
		empty_field_blocks: count,
		first_empty_field_height: nullableNumber(rows[0]?.first),
		floor_height: floorHeight,
	};
}

export async function summarizeRowInvariants(
	db: Kysely<Database>,
	txIndexFloorHeight: number,
): Promise<RowInvariants> {
	const duplicates = await findDuplicateTxIndexes(db, {
		window: null,
		floorHeight: txIndexFloorHeight,
	});
	const regressions = await findBurnHeightRegressions(db, { window: null });
	const first = duplicates[0];
	return {
		healthy: duplicates.length === 0 && regressions.length === 0,
		duplicate_tx_index_count: duplicates.length,
		first_duplicate_tx_index: first
			? { height: first.height, tx_index: first.txIndex }
			: null,
		tx_index_floor_height: txIndexFloorHeight,
		burn_height_regression_count: regressions.length,
		first_burn_height_regression_height: regressions[0]?.height ?? null,
	};
}

async function readObserverJournal(
	db: Kysely<Database>,
	network: string,
): Promise<CanonicalCoverageAudit["observer_journal"]> {
	const relation = await sql<{ relation: string | null }>`
		SELECT to_regclass('public.observer_journal') AS relation
		`.execute(db);
	if (!relation.rows[0]?.relation) {
		return {
			available: false,
			sequence_from: null,
			sequence_to: null,
			processed: 0,
			received: 0,
			failed: 0,
			paths: [],
			...EMPTY_COLD_COVERAGE,
		};
	}

	const { rows } = await sql<{
		sequence_from: string | null;
		sequence_to: string | null;
		processed: string | number;
		received: string | number;
		failed: string | number;
		paths: string[] | null;
	}>`
		SELECT
			MIN(sequence) AS sequence_from,
			MAX(sequence) AS sequence_to,
			COUNT(*) FILTER (WHERE status = 'processed') AS processed,
			COUNT(*) FILTER (WHERE status = 'received') AS received,
			COUNT(*) FILTER (WHERE status = 'failed') AS failed,
			ARRAY_REMOVE(ARRAY_AGG(DISTINCT path ORDER BY path), NULL) AS paths
		FROM observer_journal
		WHERE network = ${network}
		`.execute(db);
	const row = rows[0];
	const cold = await readColdCoverage(db, network);
	return {
		available: true,
		sequence_from: row?.sequence_from ?? null,
		sequence_to: row?.sequence_to ?? null,
		processed: Number(row?.processed ?? 0),
		received: Number(row?.received ?? 0),
		failed: Number(row?.failed ?? 0),
		paths: row?.paths ?? [],
		...cold,
	};
}

type ColdCoverage = Pick<
	CanonicalCoverageAudit["observer_journal"],
	| "cold_ranges"
	| "cold_rows"
	| "cold_verified_ranges"
	| "cold_from_height"
	| "cold_to_height"
>;

const EMPTY_COLD_COVERAGE: ColdCoverage = {
	cold_ranges: 0,
	cold_rows: 0,
	cold_verified_ranges: 0,
	cold_from_height: null,
	cold_to_height: null,
};

async function readColdCoverage(
	db: Kysely<Database>,
	network: string,
): Promise<ColdCoverage> {
	const relation = await sql<{ relation: string | null }>`
		SELECT to_regclass('public.observer_journal_cold_ranges') AS relation
		`.execute(db);
	if (!relation.rows[0]?.relation) return EMPTY_COLD_COVERAGE;

	const { rows } = await sql<{
		cold_ranges: string | number;
		cold_rows: string | number | null;
		cold_verified_ranges: string | number;
		cold_from_height: string | number | null;
		cold_to_height: string | number | null;
	}>`
		SELECT
			COUNT(*) AS cold_ranges,
			SUM(rows) AS cold_rows,
			COUNT(*) FILTER (WHERE verified_at IS NOT NULL) AS cold_verified_ranges,
			MIN(from_height) FILTER (WHERE kind = 'new_block') AS cold_from_height,
			MAX(to_height) FILTER (WHERE kind = 'new_block') AS cold_to_height
		FROM observer_journal_cold_ranges
		WHERE network = ${network}
		`.execute(db);
	const row = rows[0];
	return {
		cold_ranges: Number(row?.cold_ranges ?? 0),
		cold_rows: Number(row?.cold_rows ?? 0),
		cold_verified_ranges: Number(row?.cold_verified_ranges ?? 0),
		cold_from_height: nullableNumber(row?.cold_from_height),
		cold_to_height: nullableNumber(row?.cold_to_height),
	};
}

function nullableNumber(
	value: string | number | null | undefined,
): number | null {
	return value === null || value === undefined ? null : Number(value);
}

export type FinalizedBound = {
	toBlock: number;
	burnTip: number;
	finalizedBurnHeight: number;
	confirmations: number;
};

export async function resolveFinalizedBound(
	db: Kysely<Database> = getSourceDb(),
): Promise<FinalizedBound> {
	const confirmations = DEFAULT_BTC_CONFIRMATIONS;
	const burnTipRow = await db
		.selectFrom("blocks")
		.select(({ fn }) => fn.max("burn_block_height").as("burn_tip"))
		.where("canonical", "=", true)
		.executeTakeFirst();
	const burnTip = Number(burnTipRow?.burn_tip ?? 0);
	if (!Number.isSafeInteger(burnTip) || burnTip <= 0) {
		throw new Error("no canonical blocks to derive a finalized bound from");
	}
	const finalizedBurn = finalizedBurnHeight(burnTip, confirmations);
	const finalized = await getFinalizedStacksHeight(finalizedBurn, db);
	if (finalized <= 0) {
		throw new Error("no finalized canonical height yet — cannot bound audit");
	}
	return {
		toBlock: finalized,
		burnTip,
		finalizedBurnHeight: finalizedBurn,
		confirmations,
	};
}

async function main(): Promise<void> {
	const network = process.env.STACKS_NETWORK ?? "mainnet";
	const expectedToRaw = process.env.STACKS_EXPECTED_TO_BLOCK;
	const expectedToBlock =
		expectedToRaw === "auto"
			? (await resolveFinalizedBound()).toBlock
			: parseOptionalInteger(expectedToRaw);
	const report = await auditCanonicalCoverage({
		network,
		expectedFromBlock: parseOptionalInteger(
			process.env.STACKS_EXPECTED_FROM_BLOCK,
		),
		expectedToBlock,
	});
	console.log(JSON.stringify(report, null, 2));
	if (
		!report.continuity.complete ||
		!report.tx_event_height_desync.healthy ||
		!report.block_field_gaps.healthy ||
		!report.row_invariants.healthy
	)
		process.exitCode = 2;
}

function parseOptionalInteger(value: string | undefined): number | undefined {
	if (value === undefined) return undefined;
	const parsed = Number.parseInt(value, 10);
	if (!Number.isSafeInteger(parsed) || parsed < 0) {
		throw new Error(`expected a non-negative integer, got ${value}`);
	}
	return parsed;
}

if (import.meta.main) {
	main()
		.catch((error) => {
			console.error(error instanceof Error ? error.message : error);
			process.exitCode = 1;
		})
		.finally(async () => {
			await closeDbOrTimeout().catch(() => {});
			process.exit(process.exitCode ?? 0);
		});
}
