#!/usr/bin/env bun
import { closeDb, getRawClient } from "@secondlayer/shared/db";
import { backfillStateWritePrincipals } from "@secondlayer/shared/state-write-principals";

const DEFAULT_BATCH_HEIGHTS = 10_000;

type RawSql = ReturnType<typeof getRawClient>;

export type BackfillRange = { from: number; to: number };

export type BackfillSummary = {
	from: number;
	to: number;
	inserted: number;
	lastFinishedHeight: number | null;
};

export async function stateWriteHeightRange(
	sql: RawSql,
): Promise<BackfillRange | null> {
	const [row] = await sql.unsafe(
		"SELECT min(block_height)::bigint AS min, max(block_height)::bigint AS max FROM state_writes",
	);
	if (row?.min === null || row?.min === undefined) return null;
	return { from: Number(row.min), to: Number(row.max) };
}

export async function runStateWritePrincipalBackfill(
	sql: RawSql,
	range: BackfillRange,
	options: {
		batchHeights?: number;
		log?: (message: string) => void;
	} = {},
): Promise<BackfillSummary> {
	const batchHeights = options.batchHeights ?? DEFAULT_BATCH_HEIGHTS;
	const log = options.log ?? (() => {});
	let inserted = 0;
	let lastFinishedHeight: number | null = null;
	for (let start = range.from; start <= range.to; start += batchHeights) {
		const end = Math.min(start + batchHeights - 1, range.to);
		const startedAt = performance.now();
		const batch = await backfillStateWritePrincipals(sql, start, end);
		inserted += batch;
		lastFinishedHeight = end;
		log(
			`heights ${start}-${end}: +${batch} rows (${Math.round(performance.now() - startedAt)} ms); last finished height ${end}; resume with --from ${end + 1}`,
		);
	}
	return { from: range.from, to: range.to, inserted, lastFinishedHeight };
}

type Args = { from?: number; to?: number; batchHeights: number };

function parseArgs(argv: string[]): Args {
	const args: Args = { batchHeights: DEFAULT_BATCH_HEIGHTS };
	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i];
		if (arg === "--from") args.from = Number(argv[++i]);
		else if (arg === "--to") args.to = Number(argv[++i]);
		else if (arg === "--batch-heights") args.batchHeights = Number(argv[++i]);
		else throw new Error(`unknown argument ${arg}`);
	}
	for (const [name, value] of [
		["--from", args.from],
		["--to", args.to],
		["--batch-heights", args.batchHeights],
	] as const) {
		if (value !== undefined && (!Number.isSafeInteger(value) || value < 0)) {
			throw new Error(`${name} must be a non-negative integer`);
		}
	}
	if (args.batchHeights < 1) throw new Error("--batch-heights must be >= 1");
	return args;
}

async function main(): Promise<void> {
	const args = parseArgs(process.argv.slice(2));
	const sql = getRawClient("source");
	const held = await stateWriteHeightRange(sql);
	if (held === null) {
		console.log("state_writes is empty: nothing to backfill");
		return;
	}
	const range = { from: args.from ?? held.from, to: args.to ?? held.to };
	if (range.from > range.to) throw new Error("--from must be <= --to");
	console.log(
		`backfilling state_write_principals for heights ${range.from}-${range.to} in batches of ${args.batchHeights}`,
	);
	const summary = await runStateWritePrincipalBackfill(sql, range, {
		batchHeights: args.batchHeights,
		log: (message) => console.log(message),
	});
	console.log(
		`done: ${summary.inserted} rows inserted; last finished height ${summary.lastFinishedHeight}`,
	);
}

if (import.meta.main) {
	main()
		.then(() => closeDb())
		.catch(async (err) => {
			console.error(
				"backfill-state-write-principals failed:",
				err instanceof Error ? (err.stack ?? err.message) : err,
			);
			await closeDb().catch(() => {});
			process.exit(1);
		});
}
