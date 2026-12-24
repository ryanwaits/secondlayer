import { describe, expect, test } from "bun:test";
import type { Database, InsertWebhookOutbox } from "@secondlayer/shared/db";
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
import { measureSchemaUsage } from "../shared-runner.ts";
import type { SubgraphSchema } from "../types.ts";
import { SubgraphContext } from "./context.ts";
import {
	OUTBOX_INSERT_CHUNK_SIZE,
	insertOutboxRows,
} from "./trigger-evaluator.ts";

interface RecordedQuery {
	sql: string;
	parameters: readonly unknown[];
}

function createMockDb(
	handler: (
		sqlText: string,
		parameters: readonly unknown[],
		callIndex: number,
	) => QueryResult<unknown>,
): { db: Kysely<Database>; queries: RecordedQuery[] } {
	const queries: RecordedQuery[] = [];
	const connection: DatabaseConnection = {
		async executeQuery<R>(
			compiledQuery: CompiledQuery,
		): Promise<QueryResult<R>> {
			const idx = queries.length;
			queries.push({
				sql: compiledQuery.sql,
				parameters: compiledQuery.parameters,
			});
			return handler(
				compiledQuery.sql,
				compiledQuery.parameters,
				idx,
			) as QueryResult<R>;
		},
		streamQuery() {
			throw new Error("streaming not supported in mock");
		},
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
			createIntrospector: (instance) => new PostgresIntrospector(instance),
			createQueryCompiler: () => new PostgresQueryCompiler(),
		},
	});
	return { db, queries };
}

const SCHEMA: SubgraphSchema = {
	balances: {
		columns: {
			address: { type: "principal" },
			token_id: { type: "uint" },
			balance: { type: "uint" },
			net_delta: { type: "int" },
		},
		uniqueKeys: [["address"], ["address", "token_id"]],
	},
	typed_keys: {
		columns: {
			label: { type: "text" },
			active: { type: "boolean" },
			meta: { type: "jsonb" },
			seen_at: { type: "timestamp" },
			hits: { type: "uint" },
		},
		uniqueKeys: [["label", "active", "meta", "seen_at"]],
	},
};

const BLOCK = {
	height: 100,
	hash: "0xblock100",
	timestamp: 1_700_000_000,
	burnBlockHeight: 800_000,
};

const TX = {
	txId: "0xtx100",
	sender: "SP1SENDER",
	type: "contract_call",
	status: "success",
};

describe("SubgraphContext batched ctx.increment SQL", () => {
	test("single-key increment stays on minimal single-row UPDATE/INSERT path", async () => {
		const { db, queries } = createMockDb(() => ({
			rows: [],
			numAffectedRows: 1n,
		}));
		const ctx = new SubgraphContext(db, "sg_test", SCHEMA, BLOCK, TX, false);
		ctx.increment("balances", { address: "SP1ALICE" }, { balance: 50n });
		await ctx.flush();

		expect(queries).toHaveLength(1);
		expect(queries[0]?.sql).toBe(
			`UPDATE "sg_test"."balances" SET "balance" = COALESCE("balance", 0) + (50) WHERE "address" = 'SP1ALICE'`,
		);
	});

	test("multi-key increment runs a single batched UPDATE when all keys exist", async () => {
		const { db, queries } = createMockDb(() => ({
			rows: [{ __sl_idx: 0 }, { __sl_idx: 1 }],
		}));
		const ctx = new SubgraphContext(db, "sg_test", SCHEMA, BLOCK, TX, false);
		ctx.increment("balances", { address: "SP1ALICE" }, { balance: -25n });
		ctx.increment("balances", { address: "SP2BOB" }, { balance: 25n });
		ctx.increment("balances", { address: "SP1ALICE" }, { balance: 10n });
		await ctx.flush();

		expect(queries).toHaveLength(1);
		expect(queries[0]?.sql).toBe(
			`UPDATE "sg_test"."balances" AS t SET "balance" = COALESCE(t."balance", 0) + v."balance" ` +
				`FROM (VALUES (0, CAST('SP1ALICE' AS TEXT), CAST(-15 AS NUMERIC)), (1, CAST('SP2BOB' AS TEXT), CAST(25 AS NUMERIC))) AS v("__sl_idx", "address", "balance") ` +
				`WHERE t."address" = v."address" ` +
				`RETURNING v."__sl_idx" AS "__sl_idx"`,
		);
	});

	test("multi-key increment inserts only rows missed by UPDATE with explicit Postgres casts", async () => {
		const { db, queries } = createMockDb((_sql, _params, idx) => {
			if (idx === 0) return { rows: [{ __sl_idx: 0 }] };
			if (idx === 1) return { rows: [{ __sl_idx: 1 }] };
			throw new Error(`unexpected query #${idx}`);
		});
		const ctx = new SubgraphContext(db, "sg_test", SCHEMA, BLOCK, TX, false);
		ctx.increment(
			"balances",
			{ address: "SP1ALICE", token_id: 1n },
			{ balance: 100n, net_delta: -5n },
		);
		ctx.increment(
			"balances",
			{ address: "SP2BOB", token_id: 2n },
			{ balance: 200n, net_delta: 5n },
		);
		await ctx.flush();

		expect(queries).toHaveLength(2);
		expect(queries[0]?.sql).toContain(
			`UPDATE "sg_test"."balances" AS t SET "balance" = COALESCE(t."balance", 0) + v."balance", "net_delta" = COALESCE(t."net_delta", 0) + v."net_delta"`,
		);
		expect(queries[0]?.sql).toContain(
			`WHERE t."address" = v."address" AND t."token_id" = v."token_id"`,
		);
		expect(queries[1]?.sql).toBe(
			[
				`WITH "_sl_vals"("__sl_idx", "address", "token_id", "balance", "net_delta", "_block_height", "_tx_id") AS (VALUES (1, CAST('SP2BOB' AS TEXT), CAST(2 AS NUMERIC), CAST(200 AS NUMERIC), CAST(5 AS NUMERIC), CAST(100 AS BIGINT), CAST('0xtx100' AS TEXT))),`,
				`"_sl_ins" AS (`,
				`INSERT INTO "sg_test"."balances" ("address", "token_id", "balance", "net_delta", "_block_height", "_tx_id", "_created_at")`,
				`SELECT v."address", v."token_id", v."balance", v."net_delta", v."_block_height", v."_tx_id", NOW() FROM "_sl_vals" v`,
				`WHERE NOT EXISTS (SELECT 1 FROM "sg_test"."balances" t WHERE t."address" = v."address" AND t."token_id" = v."token_id")`,
				`RETURNING "address", "token_id"`,
				")",
				`SELECT v."__sl_idx" AS "__sl_idx"`,
				`FROM "_sl_vals" v JOIN "_sl_ins" i ON i."address" = v."address" AND i."token_id" = v."token_id"`,
			].join(" "),
		);
	});

	test("handles all schema column types in VALUES casts", async () => {
		const { db, queries } = createMockDb(() => ({
			rows: [{ __sl_idx: 0 }, { __sl_idx: 1 }],
		}));
		const ctx = new SubgraphContext(db, "sg_test", SCHEMA, BLOCK, TX, false);
		ctx.increment(
			"typed_keys",
			{
				label: "k1",
				active: true,
				meta: { pool: 1 },
				seen_at: "2026-01-01T00:00:00Z",
			},
			{ hits: 1n },
		);
		ctx.increment(
			"typed_keys",
			{
				label: "k2",
				active: false,
				meta: { pool: 2 },
				seen_at: "2026-01-02T00:00:00Z",
			},
			{ hits: 2n },
		);
		await ctx.flush();

		expect(queries).toHaveLength(1);
		expect(queries[0]?.sql).toContain("CAST(TRUE AS BOOLEAN)");
		expect(queries[0]?.sql).toContain("CAST('k1' AS TEXT)");
		expect(queries[0]?.sql).toContain(`CAST('{"pool":1}'::jsonb AS JSONB)`);
		expect(queries[0]?.sql).toContain(
			"CAST('2026-01-01T00:00:00Z' AS TIMESTAMPTZ)",
		);
		expect(queries[0]?.sql).toContain("CAST(1 AS NUMERIC)");
	});

	test("retries UPDATE only for rows skipped by concurrent INSERT under READ COMMITTED", async () => {
		const { db, queries } = createMockDb((_sql, _params, idx) => {
			if (idx === 0) return { rows: [{ __sl_idx: 0 }] };
			if (idx === 1) return { rows: [{ __sl_idx: 1 }] };
			if (idx === 2) return { rows: [{ __sl_idx: 2 }] };
			throw new Error(`unexpected query #${idx}`);
		});
		const ctx = new SubgraphContext(db, "sg_test", SCHEMA, BLOCK, TX, false);
		ctx.increment("balances", { address: "SP1A" }, { balance: 10n });
		ctx.increment("balances", { address: "SP2B" }, { balance: 20n });
		ctx.increment("balances", { address: "SP3C" }, { balance: 30n });
		await ctx.flush();

		expect(queries).toHaveLength(3);
		expect(queries[1]?.sql).toContain("SP2B");
		expect(queries[1]?.sql).toContain("SP3C");
		expect(queries[1]?.sql).not.toContain("SP1A");
		expect(queries[2]?.sql).toContain("SP3C");
		expect(queries[2]?.sql).not.toContain("SP1A");
		expect(queries[2]?.sql).not.toContain("SP2B");
	});

	test("throws loudly when retry UPDATE still misses a row", async () => {
		const { db } = createMockDb(() => ({ rows: [] }));
		const ctx = new SubgraphContext(db, "sg_test", SCHEMA, BLOCK, TX, false);
		ctx.increment("balances", { address: "SP1A" }, { balance: 10n });
		ctx.increment("balances", { address: "SP2B" }, { balance: 20n });

		await expect(ctx.flush()).rejects.toThrow(
			`increment could not be applied to sg_test.balances where "address" = 'SP1A': row neither updated nor inserted`,
		);
	});

	test("chunks increment batches exceeding 500 keys", async () => {
		const { db, queries } = createMockDb((sqlText) => {
			const matches = sqlText.match(/\(\d+, CAST\(/g) ?? [];
			return {
				rows: matches.map((_, i) => ({ __sl_idx: i })),
			};
		});
		const ctx = new SubgraphContext(db, "sg_test", SCHEMA, BLOCK, TX, false);
		for (let i = 0; i < 505; i++) {
			ctx.increment("balances", { address: `SP${i}` }, { balance: 1n });
		}
		await ctx.flush();

		expect(queries).toHaveLength(2);
		expect(queries[0]?.sql.match(/\(\d+, CAST\(/g)).toHaveLength(500);
		expect(queries[1]?.sql.match(/\(\d+, CAST\(/g)).toHaveLength(5);
	});
});

describe("insertOutboxRows batching", () => {
	function makeRow(i: number): InsertWebhookOutbox {
		return {
			webhook_id: "00000000-0000-0000-0000-000000000001",
			dedup_key: `key_${i}`,
			block_height: 100 + i,
			tx_id: `0xtx${i}`,
			event_index: 0,
			event_type: "ft_transfer",
			payload: {},
			status: "pending",
		} as unknown as InsertWebhookOutbox;
	}

	test("skips DB query when rows are empty", async () => {
		const { db, queries } = createMockDb(() => ({
			rows: [],
			numAffectedRows: 0n,
		}));
		const inserted = await insertOutboxRows(db, []);
		expect(inserted).toBe(0);
		expect(queries).toHaveLength(0);
	});

	test("executes chunked INSERT ... ON CONFLICT DO NOTHING queries and sums inserted counts", async () => {
		const rows = Array.from(
			{ length: OUTBOX_INSERT_CHUNK_SIZE * 2 + 7 },
			(_, i) => makeRow(i),
		);
		const { db, queries } = createMockDb((_sql, _params, idx) => ({
			rows: [],
			numAffectedRows: idx < 2 ? BigInt(OUTBOX_INSERT_CHUNK_SIZE) : 5n,
		}));

		const inserted = await insertOutboxRows(db, rows);
		expect(inserted).toBe(OUTBOX_INSERT_CHUNK_SIZE * 2 + 5);
		expect(queries).toHaveLength(3);
		for (const q of queries) {
			expect(q.sql).toContain(`insert into "webhook_outbox"`);
			expect(q.sql).toContain(
				`on conflict ("webhook_id", "dedup_key") do nothing`,
			);
		}
	});
});

describe("measureSchemaUsage approximate vs exact fallback", () => {
	test("uses pg_stat_user_tables without COUNT(*) when large schema is well under rowCap", async () => {
		const { db, queries } = createMockDb((sqlText) => {
			if (sqlText.includes("pg_total_relation_size")) {
				return { rows: [{ bytes: "1048576" }] };
			}
			if (sqlText.includes("pg_stat_user_tables")) {
				return { rows: [{ rows: "12000" }] };
			}
			throw new Error(`unexpected exact scan: ${sqlText}`);
		});

		const usage = await measureSchemaUsage(
			db,
			"sg_shared",
			["transfers", "balances"],
			{ rowCap: 100_000, pendingRows: 10 },
		);
		expect(usage).toEqual({ bytes: 1_048_576, rows: 12_010 });
		expect(queries).toHaveLength(2);
		expect(queries[1]?.sql).toContain("pg_stat_user_tables");
	});

	test("falls back to exact COUNT(*) when schema is small (<= 256 KB)", async () => {
		const { db, queries } = createMockDb((sqlText) => {
			if (sqlText.includes("pg_total_relation_size")) {
				return { rows: [{ bytes: "16384" }] };
			}
			if (sqlText.includes("COUNT(*)::bigint")) {
				return { rows: [{ count: "4" }] };
			}
			throw new Error(`unexpected query: ${sqlText}`);
		});

		const usage = await measureSchemaUsage(
			db,
			"sg_shared",
			["transfers", "balances"],
			{ rowCap: 3, pendingRows: 4 },
		);
		expect(usage).toEqual({ bytes: 16_384, rows: 4 });
		expect(queries).toHaveLength(2);
		expect(queries[1]?.sql).toContain("UNION ALL");
	});

	test("falls back to exact COUNT(*) when approximate count reaches 80% of rowCap", async () => {
		const { db, queries } = createMockDb((sqlText) => {
			if (sqlText.includes("pg_total_relation_size")) {
				return { rows: [{ bytes: "5000000" }] };
			}
			if (sqlText.includes("pg_stat_user_tables")) {
				return { rows: [{ rows: "80000" }] };
			}
			if (sqlText.includes("COUNT(*)::bigint")) {
				return { rows: [{ count: "81234" }] };
			}
			throw new Error(`unexpected query: ${sqlText}`);
		});

		const usage = await measureSchemaUsage(db, "sg_shared", ["transfers"], {
			rowCap: 100_000,
			pendingRows: 5,
		});
		expect(usage).toEqual({ bytes: 5_000_000, rows: 81_234 });
		expect(queries).toHaveLength(3);
	});

	test("falls back to exact COUNT(*) when pg_stat_user_tables reports 0 rows on a non-empty schema", async () => {
		const { db, queries } = createMockDb((sqlText) => {
			if (sqlText.includes("pg_total_relation_size")) {
				return { rows: [{ bytes: "1000000" }] };
			}
			if (sqlText.includes("pg_stat_user_tables")) {
				return { rows: [{ rows: "0" }] };
			}
			if (sqlText.includes("COUNT(*)::bigint")) {
				return { rows: [{ count: "500" }] };
			}
			throw new Error(`unexpected query: ${sqlText}`);
		});

		const usage = await measureSchemaUsage(db, "sg_shared", ["transfers"], {
			rowCap: 100_000,
		});
		expect(usage).toEqual({ bytes: 1_000_000, rows: 500 });
		expect(queries).toHaveLength(3);
	});

	test("honors exact: true directly without querying pg_stat_user_tables", async () => {
		const { db, queries } = createMockDb((sqlText) => {
			if (sqlText.includes("pg_total_relation_size")) {
				return { rows: [{ bytes: "5000000" }] };
			}
			if (sqlText.includes("COUNT(*)::bigint")) {
				return { rows: [{ count: "42000" }] };
			}
			throw new Error(`unexpected query: ${sqlText}`);
		});

		const usage = await measureSchemaUsage(db, "sg_shared", ["transfers"], {
			exact: true,
		});
		expect(usage).toEqual({ bytes: 5_000_000, rows: 42_000 });
		expect(queries).toHaveLength(2);
		expect(queries[1]?.sql).toContain("COUNT(*)::bigint");
	});
});
