import { describe, expect, test } from "bun:test";
import { blockEndCursor, encodeStreamsCursor } from "@secondlayer/shared";
import { findGapsAndMissingCount } from "@secondlayer/shared/db/queries/integrity";
import type { Database } from "@secondlayer/shared/db/schema";
import {
	type CompiledQuery,
	type DatabaseConnection,
	type Driver,
	Kysely,
	PostgresAdapter,
	PostgresIntrospector,
	PostgresQueryCompiler,
	type QueryResult,
} from "kysely";
import { runClassicDecodeCycle } from "./classic-decoders.ts";
import { SBTC_DECODER_NAME } from "./decoders/sbtc.ts";
import { getDecoderHealth, getDecodersHealth } from "./health.ts";
import { runProtocolDecodeCycle } from "./protocol-decoders.ts";
import { DECODER_NAMES } from "./storage.ts";

function makeRecordingDb(
	respond: (query: CompiledQuery) => unknown[] = () => [],
): { db: Kysely<Database>; queries: CompiledQuery[] } {
	const queries: CompiledQuery[] = [];
	const connection: DatabaseConnection = {
		async executeQuery<R>(
			compiledQuery: CompiledQuery,
		): Promise<QueryResult<R>> {
			queries.push(compiledQuery);
			return { rows: respond(compiledQuery) as R[] };
		},
		async *streamQuery<R>(): AsyncIterableIterator<QueryResult<R>> {},
	};
	const driver: Driver = {
		async init() {},
		async acquireConnection() {
			return connection;
		},
		async beginTransaction() {},
		async commitTransaction() {},
		async rollbackTransaction() {},
		async releaseConnection() {},
		async destroy() {},
	};
	const db = new Kysely<Database>({
		dialect: {
			createAdapter: () => new PostgresAdapter(),
			createDriver: () => driver,
			createIntrospector: (kysely) => new PostgresIntrospector(kysely),
			createQueryCompiler: () => new PostgresQueryCompiler(),
		},
	});
	return { db, queries };
}

describe("getDecodersHealth", () => {
	test("batches checkpoints, tip, and checkpoint block timestamps into <= 3 queries with exact per-decoder parity", async () => {
		const now = new Date("2026-12-24T12:00:00.000Z");
		const fresh = new Date(now.getTime() - 60_000);
		const stale = new Date(now.getTime() - 10 * 60_000);

		const checkpoints = [
			{
				decoder_name: "decode.ft_transfer.v1",
				last_cursor: encodeStreamsCursor(blockEndCursor(1000)),
				updated_at: fresh,
				last_output_at: null,
			},
			{
				decoder_name: "decode.nft_transfer.v1",
				last_cursor: "950:4",
				updated_at: fresh,
				last_output_at: fresh,
			},
			{
				decoder_name: "decode.stx_transfer.v1",
				last_cursor: encodeStreamsCursor(blockEndCursor(900)),
				updated_at: stale,
				last_output_at: stale,
			},
			{
				decoder_name: "decode.print.v1",
				last_cursor: "800:0",
				updated_at: fresh,
				last_output_at: null,
			},
		];

		const blocks = new Map<number, { height: number; timestamp: number }>([
			[1000, { height: 1000, timestamp: 1_800_002_000 }],
			[950, { height: 950, timestamp: 1_800_001_400 }],
			[900, { height: 900, timestamp: 1_800_000_800 }],
			[800, { height: 800, timestamp: 0 }],
		]);

		const respond = (q: CompiledQuery): unknown[] => {
			if (q.sql.includes('from "decoder_checkpoints"')) {
				const requested = new Set(q.parameters.map(String));
				return checkpoints.filter((row) => requested.has(row.decoder_name));
			}
			if (q.sql.includes('from "blocks"') && q.sql.includes("order by")) {
				return [blocks.get(1000)];
			}
			if (q.sql.includes('from "blocks"')) {
				const heights = q.parameters
					.filter((p): p is number => typeof p === "number")
					.map((h) => blocks.get(h))
					.filter(Boolean);
				return heights;
			}
			return [];
		};

		const decoderNames = [
			"decode.ft_transfer.v1",
			"decode.nft_transfer.v1",
			"decode.stx_transfer.v1",
			"decode.print.v1",
			"decode.sbtc.v1",
		];

		const { db, queries } = makeRecordingDb(respond);
		const batched = await getDecodersHealth({ db, decoderNames, now });

		expect(queries.length).toBe(3);
		expect(batched.status).toBe("unhealthy");
		expect(batched.decoders).toHaveLength(5);

		expect(batched.decoders[0]).toEqual({
			status: "healthy",
			decoder: "decode.ft_transfer.v1",
			checkpoint: encodeStreamsCursor(blockEndCursor(1000)),
			checkpoint_block_height: 1000,
			checkpoint_committed_height: 1000,
			tip_block_height: 1000,
			lag_seconds: 0,
			last_decoded_at: null,
			writes_recent: false,
			checkpoint_recent: true,
		});
		expect(batched.decoders[1]).toEqual({
			status: "healthy",
			decoder: "decode.nft_transfer.v1",
			checkpoint: "950:4",
			checkpoint_block_height: 950,
			checkpoint_committed_height: 949,
			tip_block_height: 1000,
			lag_seconds: 600,
			last_decoded_at: fresh.toISOString(),
			writes_recent: true,
			checkpoint_recent: true,
		});
		expect(batched.decoders[2]?.status).toBe("unhealthy");
		expect(batched.decoders[2]?.lag_seconds).toBe(1200);
		expect(batched.decoders[3]?.lag_seconds).toBeNull();
		expect(batched.decoders[3]?.status).toBe("unhealthy");
		expect(batched.decoders[4]).toEqual({
			status: "unhealthy",
			decoder: "decode.sbtc.v1",
			checkpoint: null,
			checkpoint_block_height: null,
			checkpoint_committed_height: null,
			tip_block_height: 1000,
			lag_seconds: null,
			last_decoded_at: null,
			writes_recent: false,
			checkpoint_recent: false,
		});

		for (const decoderName of decoderNames) {
			const single = await getDecoderHealth({
				db: makeRecordingDb(respond).db,
				decoderName,
				now,
			});
			expect(batched.decoders.find((d) => d.decoder === decoderName)).toEqual(
				single,
			);
		}
	});

	test("issues only 2 queries when all decoders are at tip", async () => {
		const now = new Date("2026-12-24T12:00:00.000Z");
		const fresh = new Date(now.getTime() - 30_000);
		const tipCursor = encodeStreamsCursor(blockEndCursor(500));

		const { db, queries } = makeRecordingDb((q) => {
			if (q.sql.includes('from "decoder_checkpoints"')) {
				return ["decode.a", "decode.b", "decode.c"].map((decoder_name) => ({
					decoder_name,
					last_cursor: tipCursor,
					updated_at: fresh,
					last_output_at: fresh,
				}));
			}
			if (q.sql.includes('from "blocks"')) {
				return [{ height: 500, timestamp: 1_800_000_500 }];
			}
			return [];
		});

		const result = await getDecodersHealth({
			db,
			decoderNames: ["decode.a", "decode.b", "decode.c"],
			now,
		});

		expect(queries).toHaveLength(2);
		expect(result.status).toBe("healthy");
		expect(result.decoders.every((d) => d.lag_seconds === 0)).toBe(true);
	});

	test("issues zero queries for empty decoderNames", async () => {
		const { db, queries } = makeRecordingDb();
		const result = await getDecodersHealth({ db, decoderNames: [] });
		expect(queries).toHaveLength(0);
		expect(result).toEqual({ status: "healthy", decoders: [] });
	});
});

describe("batched checkpoint reads and single-pass integrity", () => {
	test("runClassicDecodeCycle fetches all 11 checkpoints in one IN query", async () => {
		const tipCursor = encodeStreamsCursor(blockEndCursor(250));
		const { db, queries } = makeRecordingDb((q) => {
			if (q.sql.includes('from "decoder_checkpoints"')) {
				return DECODER_NAMES.map((decoder_name) => ({
					decoder_name,
					last_cursor: tipCursor,
				}));
			}
			if (q.sql.includes('from "blocks"')) {
				return [{ height: 250, hash: "0x250" }];
			}
			return [];
		});

		const result = await runClassicDecodeCycle({ db });
		expect(result.progressed).toBe(false);
		expect(result.toHeight).toBe(250);
		const checkpointQueries = queries.filter((q) =>
			q.sql.includes('from "decoder_checkpoints"'),
		);
		expect(checkpointQueries).toHaveLength(1);
		expect(checkpointQueries[0]?.parameters).toHaveLength(DECODER_NAMES.length);
	});

	test("findGapsAndMissingCount runs a single LEAD(height) scan", async () => {
		const { db, queries } = makeRecordingDb(() => [
			{ gap_start: "4", gap_end: "6", size: "3", total_missing: "6" },
		]);

		const summary = await findGapsAndMissingCount(db, 1);
		expect(queries).toHaveLength(1);
		expect(queries[0]?.sql).toContain("LEAD(height) OVER (ORDER BY height)");
		expect(queries[0]?.sql).toContain("SUM(size) OVER ()");
		expect(summary).toEqual({
			gaps: [{ gapStart: 4, gapEnd: 6, size: 3 }],
			totalMissing: 6,
		});

		const empty = await findGapsAndMissingCount(makeRecordingDb().db, 100);
		expect(empty).toEqual({ gaps: [], totalMissing: 0 });
	});

	test("decode.sbtc.v1 filters ft_mint by literal asset_identifier instead of split_part", async () => {
		const { db, queries } = makeRecordingDb((q) => {
			if (q.sql.includes('from "blocks"')) {
				return [{ height: 100, hash: "0x100" }];
			}
			if (q.sql.includes('from "decoder_checkpoints"')) {
				return [{ last_cursor: "99:2147483647" }];
			}
			return [];
		});

		await runProtocolDecodeCycle({
			db,
			enabled: [SBTC_DECODER_NAME],
			maxPagesPerCycle: 1,
		});

		const eventsQuery = queries.find((q) => q.sql.includes("FROM events e"));
		expect(eventsQuery).toBeDefined();
		expect(eventsQuery?.sql).toContain("e.data->>'asset_identifier' =");
		expect(eventsQuery?.sql).not.toContain("split_part");
	});
});
