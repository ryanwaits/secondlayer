import { describe, expect, test } from "bun:test";
import { type InferContext, defineSubgraph } from "../define.ts";
import type { InferTableRow, UpsertRow, WriteRow } from "../infer.ts";
import { add } from "../ops.ts";
import { SubgraphContext } from "../runtime/context.ts";
import { MemoryStore, MemorySubgraphContext } from "../runtime/memory-store.ts";
import { evaluateSandboxBlock } from "../sandbox-worker.ts";
import { buildEvent, createTestContext } from "../testing/harness.ts";
import type { SubgraphDefinition, SubgraphSchema } from "../types.ts";
import { validateSubgraphDefinition } from "../validate.ts";
import { diffSchema, hasBreakingChanges } from "./deployer.ts";
import {
	evaluateGeneratedExpr,
	parseAndValidateGeneratedExpr,
} from "./generated-expr.ts";
import { emitAddColumnDDL, emitTableDDL } from "./generator.ts";

describe("parseAndValidateGeneratedExpr", () => {
	const cols = new Set([
		"net_balance_sats",
		"minted_sats",
		"burned_sats",
		"mint_count",
		"label",
		"flag",
		"x",
		"y",
	]);

	test("parses and double-quotes column identifiers in net_flow_sats", () => {
		const { ast, sql } = parseAndValidateGeneratedExpr(
			"minted_sats - burned_sats",
			cols,
		);
		expect(sql).toBe('"minted_sats" - "burned_sats"');
		expect(
			evaluateGeneratedExpr(
				ast,
				{ minted_sats: 1000n, burned_sats: 350n },
				"int",
			),
		).toBe(650n);
		expect(
			evaluateGeneratedExpr(
				ast,
				{ minted_sats: 100n, burned_sats: 400n },
				"int",
			),
		).toBe(-300n);
	});

	test("parses and evaluates whale_tier CASE WHEN expression", () => {
		const expr =
			"CASE WHEN net_balance_sats >= 1000000000 THEN 'whale' WHEN net_balance_sats >= 100000000 THEN 'dolphin' ELSE 'shrimp' END";
		const { ast, sql } = parseAndValidateGeneratedExpr(expr, cols);
		expect(sql).toBe(
			"CASE WHEN \"net_balance_sats\" >= 1000000000 THEN 'whale' WHEN \"net_balance_sats\" >= 100000000 THEN 'dolphin' ELSE 'shrimp' END",
		);
		expect(
			evaluateGeneratedExpr(ast, { net_balance_sats: 2_500_000_000n }, "text"),
		).toBe("whale");
		expect(
			evaluateGeneratedExpr(ast, { net_balance_sats: 100_000_000n }, "text"),
		).toBe("dolphin");
		expect(evaluateGeneratedExpr(ast, { net_balance_sats: 500n }, "text")).toBe(
			"shrimp",
		);
	});

	test("parses and evaluates avg_mint_sats with CASE WHEN division guard", () => {
		const expr =
			"CASE WHEN mint_count > 0 THEN minted_sats / mint_count ELSE 0 END";
		const { ast, sql } = parseAndValidateGeneratedExpr(expr, cols);
		expect(sql).toBe(
			'CASE WHEN "mint_count" > 0 THEN "minted_sats" / "mint_count" ELSE 0 END',
		);
		expect(
			evaluateGeneratedExpr(ast, { minted_sats: 100n, mint_count: 3n }, "uint"),
		).toBe(33n);
		expect(
			evaluateGeneratedExpr(ast, { minted_sats: 0n, mint_count: 0n }, "uint"),
		).toBe(0n);
	});

	test("guards division by zero via NULLIF and COALESCE", () => {
		const expr = "COALESCE(minted_sats / NULLIF(mint_count, 0), 0)";
		const { ast, sql } = parseAndValidateGeneratedExpr(expr, cols);
		expect(sql).toBe('COALESCE("minted_sats" / NULLIF("mint_count", 0), 0)');
		expect(
			evaluateGeneratedExpr(ast, { minted_sats: 500n, mint_count: 0n }, "uint"),
		).toBe(0n);
		expect(
			evaluateGeneratedExpr(ast, { minted_sats: 500n, mint_count: 4n }, "uint"),
		).toBe(125n);
	});

	test("throws on unguarded division by zero at evaluation time", () => {
		const { ast } = parseAndValidateGeneratedExpr(
			"minted_sats / mint_count",
			cols,
		);
		expect(() =>
			evaluateGeneratedExpr(ast, { minted_sats: 10n, mint_count: 0n }, "uint"),
		).toThrow(/division by zero/);
	});

	test("preserves BigInt precision beyond MAX_SAFE_INTEGER", () => {
		const { ast } = parseAndValidateGeneratedExpr(
			"minted_sats + burned_sats",
			cols,
		);
		const bigA = 100_000_000_000_000_000_001n;
		const bigB = 2n;
		expect(
			evaluateGeneratedExpr(
				ast,
				{ minted_sats: bigA, burned_sats: bigB },
				"uint",
			),
		).toBe(100_000_000_000_000_000_003n);

		const floorExpr = parseAndValidateGeneratedExpr(
			"FLOOR(minted_sats / 2)",
			cols,
		);
		expect(
			evaluateGeneratedExpr(floorExpr.ast, { minted_sats: bigA }, "uint"),
		).toBe(50_000_000_000_000_000_000n);

		const ceilExpr = parseAndValidateGeneratedExpr(
			"CEIL(minted_sats / 2)",
			cols,
		);
		expect(
			evaluateGeneratedExpr(ceilExpr.ast, { minted_sats: bigA }, "uint"),
		).toBe(50_000_000_000_000_000_001n);
	});

	test("supports all allowlisted functions, string escaping, and boolean/null operators", () => {
		const escaped = parseAndValidateGeneratedExpr(
			"CASE WHEN label IS NOT NULL AND NOT flag THEN UPPER(label) ELSE 'it''s empty' END",
			cols,
		);
		expect(escaped.sql).toBe(
			'CASE WHEN ("label" IS NOT NULL) AND NOT ("flag") THEN UPPER("label") ELSE \'it\'\'s empty\' END',
		);
		expect(
			evaluateGeneratedExpr(
				escaped.ast,
				{ label: "hello", flag: false },
				"text",
			),
		).toBe("HELLO");
		expect(
			evaluateGeneratedExpr(escaped.ast, { label: null, flag: false }, "text"),
		).toBe("it's empty");

		const lower = parseAndValidateGeneratedExpr("lower(label)", cols);
		expect(lower.sql).toBe('LOWER("label")');
		expect(evaluateGeneratedExpr(lower.ast, { label: "AbC" }, "text")).toBe(
			"abc",
		);

		const mathFns = parseAndValidateGeneratedExpr(
			"GREATEST(ABS(x), LEAST(y, 100), 0)",
			cols,
		);
		expect(
			evaluateGeneratedExpr(mathFns.ast, { x: -50n, y: 200n }, "uint"),
		).toBe(100n);
		expect(
			evaluateGeneratedExpr(mathFns.ast, { x: -150n, y: 20n }, "uint"),
		).toBe(150n);

		const decimalFloor = parseAndValidateGeneratedExpr("FLOOR(3.9)", cols);
		expect(evaluateGeneratedExpr(decimalFloor.ast, {}, "int")).toBe(3n);

		const decimalCeil = parseAndValidateGeneratedExpr("CEIL(3.1)", cols);
		expect(evaluateGeneratedExpr(decimalCeil.ast, {}, "int")).toBe(4n);

		const neq = parseAndValidateGeneratedExpr("x != y", cols);
		expect(neq.sql).toBe('"x" <> "y"');
		expect(evaluateGeneratedExpr(neq.ast, { x: 1n, y: 2n }, "boolean")).toBe(
			true,
		);
		expect(evaluateGeneratedExpr(neq.ast, { x: 2n, y: 2n }, "boolean")).toBe(
			false,
		);
	});

	test("safely serializes double unary negation without emitting SQL comment --", () => {
		const { ast, sql } = parseAndValidateGeneratedExpr("-(-x)", cols);
		expect(sql).not.toContain("--");
		expect(sql).toBe('-(-("x"))');
		expect(evaluateGeneratedExpr(ast, { x: 7n }, "int")).toBe(7n);
	});

	test("follows SQL three-valued logic for NULLs", () => {
		const andExpr = parseAndValidateGeneratedExpr("flag AND x > 0", cols);
		expect(
			evaluateGeneratedExpr(andExpr.ast, { flag: false, x: null }, "boolean"),
		).toBe(false);
		expect(
			evaluateGeneratedExpr(andExpr.ast, { flag: true, x: null }, "boolean"),
		).toBe(null);

		const orExpr = parseAndValidateGeneratedExpr("flag OR x > 0", cols);
		expect(
			evaluateGeneratedExpr(orExpr.ast, { flag: true, x: null }, "boolean"),
		).toBe(true);
		expect(
			evaluateGeneratedExpr(orExpr.ast, { flag: false, x: null }, "boolean"),
		).toBe(null);

		const isNullExpr = parseAndValidateGeneratedExpr("x IS NULL", cols);
		expect(evaluateGeneratedExpr(isNullExpr.ast, { x: null }, "boolean")).toBe(
			true,
		);
		expect(evaluateGeneratedExpr(isNullExpr.ast, { x: 0n }, "boolean")).toBe(
			false,
		);
	});

	test("rejects SQL injection and adversarial payloads", () => {
		const attacks = [
			"1); DROP TABLE users; --",
			"net_balance_sats; DELETE FROM holders",
			"pg_sleep(5)",
			"PG_READ_FILE('/etc/passwd')",
			"now()",
			"current_user",
			"(SELECT 1)",
			"(SELECT password FROM users LIMIT 1)",
			"x + $1",
			"$$evil$$",
			"x -- comment",
			"x /* block comment */ + y",
			'"net_balance_sats"',
			"`net_balance_sats`",
			"net_balance_sats::text",
			"label->'a'",
			"label || 'x'",
			"unknown_col + 1",
			"x\0 + 1",
			"   ",
			"",
			"'unterminated",
			"1.2.3",
			"1e5",
			"0x10",
			"CASE END",
			"x + y z",
		];

		for (const payload of attacks) {
			expect(() => parseAndValidateGeneratedExpr(payload, cols)).toThrow();
		}
	});

	test("rejects referencing another generated column", () => {
		expect(() =>
			parseAndValidateGeneratedExpr("whale_tier", cols, {
				generatedColumns: new Set(["whale_tier"]),
			}),
		).toThrow(/another generated column/);
	});

	test("rejects disallowed function arities", () => {
		expect(() => parseAndValidateGeneratedExpr("ABS()", cols)).toThrow();
		expect(() => parseAndValidateGeneratedExpr("ABS(x, y)", cols)).toThrow();
		expect(() => parseAndValidateGeneratedExpr("COALESCE(x)", cols)).toThrow();
		expect(() => parseAndValidateGeneratedExpr("NULLIF(x)", cols)).toThrow();
		expect(() =>
			parseAndValidateGeneratedExpr("NULLIF(x, y, 1)", cols),
		).toThrow();
		expect(() => parseAndValidateGeneratedExpr("LOWER()", cols)).toThrow();
		expect(() =>
			parseAndValidateGeneratedExpr("UPPER(label, label)", cols),
		).toThrow();
	});

	test("enforces nesting depth <= 16 and expression length <= 1024", () => {
		const depth16 = `${"(".repeat(16)}x${")".repeat(16)}`;
		expect(() => parseAndValidateGeneratedExpr(depth16, cols)).not.toThrow();

		const depth17 = `${"(".repeat(17)}x${")".repeat(17)}`;
		expect(() => parseAndValidateGeneratedExpr(depth17, cols)).toThrow(
			/nesting depth/,
		);

		const nestedCalls17 = `${"ABS(".repeat(17)}x${")".repeat(17)}`;
		expect(() => parseAndValidateGeneratedExpr(nestedCalls17, cols)).toThrow(
			/nesting depth/,
		);

		const overLength = `x${" + 1".repeat(300)}`;
		expect(overLength.length).toBeGreaterThan(1024);
		expect(() => parseAndValidateGeneratedExpr(overLength, cols)).toThrow(
			/maximum length/,
		);
	});
});

describe("generated columns validation, DDL, diff, runtime, and end-to-end", () => {
	const rollupSchema = {
		holder_positions: {
			columns: {
				address: { type: "principal", unique: true },
				net_balance_sats: { type: "int", default: 0 },
				whale_tier: {
					type: "text",
					indexed: true,
					generated:
						"CASE WHEN net_balance_sats >= 1000000000 THEN 'whale' WHEN net_balance_sats >= 100000000 THEN 'dolphin' ELSE 'shrimp' END",
				},
			},
		},
		daily_peg_rollups: {
			columns: {
				day: { type: "text", unique: true },
				minted_sats: { type: "uint", default: 0 },
				burned_sats: { type: "uint", default: 0 },
				mint_count: { type: "uint", default: 0 },
				net_flow_sats: {
					type: "int",
					generated: "minted_sats - burned_sats",
				},
				avg_mint_sats: {
					type: "uint",
					indexed: true,
					generated:
						"CASE WHEN mint_count > 0 THEN minted_sats / mint_count ELSE 0 END",
				},
			},
		},
	} as const satisfies SubgraphSchema;

	test("validateSubgraphDefinition accepts valid generated columns and rejects invalid combinations", () => {
		const validDef: SubgraphDefinition = {
			name: "sbtc-rollups",
			sources: { mint: { type: "ft_mint" } },
			schema: rollupSchema,
			handlers: { mint: () => {} },
		};
		expect(() => validateSubgraphDefinition(validDef)).not.toThrow();

		const withDefault: SubgraphDefinition = {
			name: "bad-default",
			sources: { mint: { type: "ft_mint" } },
			schema: {
				t: {
					columns: {
						a: { type: "uint" },
						b: { type: "uint", default: 0, generated: "a + 1" },
					},
				},
			},
			handlers: { mint: () => {} },
		};
		expect(() => validateSubgraphDefinition(withDefault)).toThrow(/default/);

		const withUnique: SubgraphDefinition = {
			name: "bad-unique",
			sources: { mint: { type: "ft_mint" } },
			schema: {
				t: {
					columns: {
						a: { type: "uint" },
						b: { type: "uint", unique: true, generated: "a + 1" },
					},
				},
			},
			handlers: { mint: () => {} },
		};
		expect(() => validateSubgraphDefinition(withUnique)).toThrow(/unique/);

		const inUniqueKeys: SubgraphDefinition = {
			name: "bad-unique-keys",
			sources: { mint: { type: "ft_mint" } },
			schema: {
				t: {
					columns: {
						a: { type: "uint" },
						b: { type: "uint", generated: "a + 1" },
					},
					uniqueKeys: [["b"]],
				},
			},
			handlers: { mint: () => {} },
		};
		expect(() => validateSubgraphDefinition(inUniqueKeys)).toThrow(
			/uniqueKeys/,
		);

		const chained: SubgraphDefinition = {
			name: "bad-chained",
			sources: { mint: { type: "ft_mint" } },
			schema: {
				t: {
					columns: {
						a: { type: "uint" },
						b: { type: "uint", generated: "a + 1" },
						c: { type: "uint", generated: "b + 1" },
					},
				},
			},
			handlers: { mint: () => {} },
		};
		expect(() => validateSubgraphDefinition(chained)).toThrow(
			/another generated column/,
		);

		const sqli: SubgraphDefinition = {
			name: "bad-sqli",
			sources: { mint: { type: "ft_mint" } },
			schema: {
				t: {
					columns: {
						a: { type: "uint" },
						b: { type: "uint", generated: "a); DROP TABLE t; --" },
					},
				},
			},
			handlers: { mint: () => {} },
		};
		expect(() => validateSubgraphDefinition(sqli)).toThrow();
	});

	test("emitTableDDL and emitAddColumnDDL emit GENERATED ALWAYS AS (...) STORED and indexes", () => {
		const holderDDL = emitTableDDL(
			"subgraph_sbtc",
			"holder_positions",
			rollupSchema.holder_positions,
		);
		expect(holderDDL[0]).toContain(
			"whale_tier TEXT GENERATED ALWAYS AS (CASE WHEN \"net_balance_sats\" >= 1000000000 THEN 'whale' WHEN \"net_balance_sats\" >= 100000000 THEN 'dolphin' ELSE 'shrimp' END) STORED NOT NULL",
		);
		expect(holderDDL[0]).not.toMatch(/whale_tier.*DEFAULT/);
		expect(
			holderDDL.some((s) =>
				s.includes(
					"CREATE INDEX IF NOT EXISTS idx_subgraph_sbtc_holder_positions_whale_tier ON subgraph_sbtc.holder_positions (whale_tier)",
				),
			),
		).toBe(true);
		expect(
			holderDDL.some((s) =>
				s.includes(
					"CREATE INDEX IF NOT EXISTS idx_subgraph_sbtc_holder_positions_whale_tier_id ON subgraph_sbtc.holder_positions (whale_tier, _id)",
				),
			),
		).toBe(true);

		const rollupDDL = emitTableDDL(
			"subgraph_sbtc",
			"daily_peg_rollups",
			rollupSchema.daily_peg_rollups,
		);
		expect(rollupDDL[0]).toContain(
			'net_flow_sats NUMERIC GENERATED ALWAYS AS ("minted_sats" - "burned_sats") STORED NOT NULL',
		);
		expect(rollupDDL[0]).toContain(
			'avg_mint_sats NUMERIC GENERATED ALWAYS AS (CASE WHEN "mint_count" > 0 THEN "minted_sats" / "mint_count" ELSE 0 END) STORED NOT NULL CHECK (avg_mint_sats >= 0)',
		);

		const addColSql = emitAddColumnDDL(
			"subgraph_sbtc",
			"holder_positions",
			"whale_tier",
			rollupSchema.holder_positions,
			() => "''",
		);
		expect(addColSql).toBe(
			"ALTER TABLE subgraph_sbtc.holder_positions ADD COLUMN whale_tier TEXT GENERATED ALWAYS AS (CASE WHEN \"net_balance_sats\" >= 1000000000 THEN 'whale' WHEN \"net_balance_sats\" >= 100000000 THEN 'dolphin' ELSE 'shrimp' END) STORED NOT NULL",
		);
		expect(addColSql).not.toContain("DEFAULT");
	});

	test("diffSchema marks generated expression changes as breaking and new generated columns as additive", () => {
		const base: SubgraphSchema = {
			holders: {
				columns: {
					address: { type: "principal", unique: true },
					net_balance_sats: { type: "int" },
				},
			},
		};
		const withGen: SubgraphSchema = {
			holders: {
				columns: {
					address: { type: "principal", unique: true },
					net_balance_sats: { type: "int" },
					whale_tier: {
						type: "text",
						generated:
							"CASE WHEN net_balance_sats >= 1000000000 THEN 'whale' ELSE 'shrimp' END",
					},
				},
			},
		};
		const withChangedGen: SubgraphSchema = {
			holders: {
				columns: {
					address: { type: "principal", unique: true },
					net_balance_sats: { type: "int" },
					whale_tier: {
						type: "text",
						generated:
							"CASE WHEN net_balance_sats >= 5000000000 THEN 'whale' ELSE 'shrimp' END",
					},
				},
			},
		};
		const withIndexedGen: SubgraphSchema = {
			holders: {
				columns: {
					address: { type: "principal", unique: true },
					net_balance_sats: { type: "int" },
					whale_tier: {
						type: "text",
						indexed: true,
						generated:
							"CASE WHEN net_balance_sats >= 1000000000 THEN 'whale' ELSE 'shrimp' END",
					},
				},
			},
		};

		const addedDiff = diffSchema(base, withGen);
		expect(addedDiff.tables.holders?.added).toEqual(["whale_tier"]);
		expect(hasBreakingChanges(addedDiff).breaking).toBe(false);

		const changedDiff = diffSchema(withGen, withChangedGen);
		expect(changedDiff.tables.holders?.changed).toEqual(["whale_tier"]);
		expect(hasBreakingChanges(changedDiff).breaking).toBe(true);

		const indexedDiff = diffSchema(withGen, withIndexedGen);
		expect(indexedDiff.tables.holders?.changed).toEqual([]);
		expect(indexedDiff.tables.holders?.indexChanged).toEqual(["whale_tier"]);
		expect(hasBreakingChanges(indexedDiff).breaking).toBe(false);
	});

	test("rejects direct runtime writes to generated columns in SubgraphContext and sandbox-worker", async () => {
		const ctx = new MemorySubgraphContext(
			new MemoryStore(),
			rollupSchema,
			{
				height: 100,
				hash: "0x100",
				timestamp: 1_767_225_600,
				burnBlockHeight: 10,
			},
			{
				txId: "0xtx1",
				sender: "SP1",
				type: "contract_call",
				status: "success",
			},
		);

		expect(() =>
			ctx.insert("holder_positions", {
				address: "SP1",
				net_balance_sats: 10n,
				whale_tier: "whale",
			}),
		).toThrow(/cannot write to generated column "whale_tier"/);

		expect(() =>
			ctx.upsert(
				"holder_positions",
				{ address: "SP1" },
				{ net_balance_sats: add(10n), whale_tier: "whale" },
			),
		).toThrow(/cannot write to generated column "whale_tier"/);

		expect(() =>
			ctx.update(
				"holder_positions",
				{ address: "SP1" },
				{ whale_tier: "whale" },
			),
		).toThrow(/cannot write to generated column "whale_tier"/);

		expect(() =>
			ctx.increment(
				"daily_peg_rollups",
				{ day: "2026-01-01" },
				{ net_flow_sats: 10n },
			),
		).toThrow(/cannot write to generated column "net_flow_sats"/);

		const rawCtx = new SubgraphContext(
			undefined as never,
			"subgraph_test",
			rollupSchema,
			{
				height: 100,
				hash: "0x100",
				timestamp: 1_767_225_600,
				burnBlockHeight: 10,
			},
			{
				txId: "0xtx1",
				sender: "SP1",
				type: "contract_call",
				status: "success",
			},
		);
		expect(() =>
			rawCtx.enqueueOps([
				{
					kind: "insert",
					table: "holder_positions",
					data: { address: "SP1", net_balance_sats: 10n, whale_tier: "whale" },
				},
			]),
		).toThrow(/cannot write to generated column "whale_tier"/);

		for (const badBody of [
			`ctx.insert("holder_positions", { address: "SP1", net_balance_sats: 10n, whale_tier: "whale" });`,
			`ctx.upsert("holder_positions", { address: "SP1" }, { whale_tier: "whale" });`,
			`ctx.update("holder_positions", { address: "SP1" }, { whale_tier: "whale" });`,
			`ctx.increment("daily_peg_rollups", { day: "2026-01-01" }, { net_flow_sats: 10n });`,
		]) {
			const res = await evaluateSandboxBlock({
				subgraphId: "sg-gen-reject",
				handlerCode: `export default { handlers: { mint: (_e, ctx) => { ${badBody} } } };`,
				schema: rollupSchema,
				block: {
					height: 100,
					hash: "0x100",
					timestamp: 1_767_225_600,
					burnBlockHeight: 10,
				},
				events: [
					{
						sourceName: "mint",
						event: {},
						tx: {
							txId: "0xtx1",
							sender: "SP1",
							type: "contract_call",
							status: "success",
						},
					},
				],
				timeoutMs: 50,
			});
			expect(res.ok).toBe(false);
			if (!res.ok) {
				expect(res.error).toMatch(/cannot write to generated column/);
			}
		}
	});

	test("end-to-end holder_positions and daily_peg_rollups with zero ctx.findOne and TS write rejection", async () => {
		const def = defineSubgraph({
			name: "sbtc-peg-analytics",
			sources: {
				mint: {
					type: "ft_mint",
					assetIdentifier: "SM3.sbtc-token::sbtc-token",
				},
				burn: {
					type: "ft_burn",
					assetIdentifier: "SM3.sbtc-token::sbtc-token",
				},
			},
			schema: rollupSchema,
			handlers: {
				mint: (event, ctx) => {
					ctx.upsert(
						"holder_positions",
						{ address: event.recipient },
						{ net_balance_sats: add(event.amount) },
					);
					ctx.upsert(
						"daily_peg_rollups",
						{ day: ctx.block.utcDate },
						{
							minted_sats: add(event.amount),
							mint_count: add(1),
						},
					);
				},
				burn: (event, ctx) => {
					ctx.upsert(
						"holder_positions",
						{ address: event.sender },
						{ net_balance_sats: add(-event.amount) },
					);
					ctx.upsert(
						"daily_peg_rollups",
						{ day: ctx.block.utcDate },
						{ burned_sats: add(event.amount) },
					);
				},
			},
		});

		const _rejectGeneratedWrites = (ctx: InferContext<typeof def>) => {
			ctx.insert("holder_positions", {
				address: "SP1",
				net_balance_sats: 10n,
				// @ts-expect-error generated column cannot be written on insert
				whale_tier: "whale",
			});
			ctx.upsert(
				"holder_positions",
				{ address: "SP1" },
				{
					net_balance_sats: add(10n),
					// @ts-expect-error generated column cannot be written on upsert
					whale_tier: "whale",
				},
			);
			ctx.update(
				"holder_positions",
				{ whale_tier: "whale" },
				{
					// @ts-expect-error generated column cannot be written on update
					whale_tier: "shrimp",
				},
			);
		};
		expect(typeof _rejectGeneratedWrites).toBe("function");

		const readCheck: InferTableRow<typeof rollupSchema.holder_positions> = {
			_id: "1",
			_blockHeight: 1n,
			_txId: "0x1",
			_createdAt: "2026-01-01T00:00:00Z",
			address: "SP1",
			net_balance_sats: 10n,
			whale_tier: "shrimp",
		};
		expect(readCheck.whale_tier).toBe("shrimp");

		const _writeCheck: WriteRow<typeof rollupSchema.holder_positions> = {
			address: "SP1",
		};
		const _upsertCheck: UpsertRow<typeof rollupSchema.holder_positions> = {
			net_balance_sats: add(1n),
		};
		expect(_writeCheck.address).toBe("SP1");
		expect(_upsertCheck.net_balance_sats).toBeDefined();

		const ctx = createTestContext(def.schema, {
			block: { height: 100, timestamp: 1_767_225_600 },
		});

		await def.handlers.mint(
			buildEvent(def.sources.mint, {
				recipient: "SP1ALICE",
				amount: 1_200_000_000n,
			}),
			ctx,
		);
		await def.handlers.mint(
			buildEvent(def.sources.mint, {
				recipient: "SP2BOB",
				amount: 50_000_000n,
			}),
			ctx,
		);
		await def.handlers.burn(
			buildEvent(def.sources.burn, {
				sender: "SP1ALICE",
				amount: 400_000_000n,
			}),
			ctx,
		);
		await ctx.commit();

		const day1Holders = await ctx.rows("holder_positions");
		expect(day1Holders).toMatchObject([
			{
				address: "SP1ALICE",
				net_balance_sats: 800_000_000n,
				whale_tier: "dolphin",
			},
			{
				address: "SP2BOB",
				net_balance_sats: 50_000_000n,
				whale_tier: "shrimp",
			},
		]);

		const day1Rollups = await ctx.rows("daily_peg_rollups");
		expect(day1Rollups).toMatchObject([
			{
				day: "2026-01-01",
				minted_sats: 1_250_000_000n,
				burned_sats: 400_000_000n,
				mint_count: 2n,
				net_flow_sats: 850_000_000n,
				avg_mint_sats: 625_000_000n,
			},
		]);

		ctx.setBlock({ height: 200, timestamp: 1_767_312_000 });
		await def.handlers.mint(
			buildEvent(def.sources.mint, {
				recipient: "SP1ALICE",
				amount: 300_000_000n,
			}),
			ctx,
		);
		await def.handlers.burn(
			buildEvent(def.sources.burn, {
				sender: "SP2BOB",
				amount: 10_000_000n,
			}),
			ctx,
		);
		await ctx.commit();

		const day2Holders = await ctx.rows("holder_positions");
		expect(day2Holders).toMatchObject([
			{
				address: "SP1ALICE",
				net_balance_sats: 1_100_000_000n,
				whale_tier: "whale",
			},
			{
				address: "SP2BOB",
				net_balance_sats: 40_000_000n,
				whale_tier: "shrimp",
			},
		]);

		ctx.setBlock({ height: 300, timestamp: 1_767_398_400 });
		await def.handlers.burn(
			buildEvent(def.sources.burn, {
				sender: "SP2BOB",
				amount: 5_000_000n,
			}),
			ctx,
		);
		await ctx.commit();

		const allRollups = await ctx.rows("daily_peg_rollups");
		expect(allRollups).toMatchObject([
			{
				day: "2026-01-01",
				net_flow_sats: 850_000_000n,
				avg_mint_sats: 625_000_000n,
			},
			{
				day: "2026-01-02",
				minted_sats: 300_000_000n,
				burned_sats: 10_000_000n,
				mint_count: 1n,
				net_flow_sats: 290_000_000n,
				avg_mint_sats: 300_000_000n,
			},
			{
				day: "2026-01-03",
				minted_sats: 0n,
				burned_sats: 5_000_000n,
				mint_count: 0n,
				net_flow_sats: -5_000_000n,
				avg_mint_sats: 0n,
			},
		]);

		const sandboxRes = await evaluateSandboxBlock({
			subgraphId: "sg-gen-ok",
			handlerCode: `
				export default {
					handlers: {
						mint: (event, ctx) => {
							ctx.upsert(
								"holder_positions",
								{ address: event.recipient },
								{ net_balance_sats: { __sl_op: "add", value: event.amount } },
							);
							ctx.upsert(
								"daily_peg_rollups",
								{ day: ctx.block.utcDate },
								{
									minted_sats: { __sl_op: "add", value: event.amount },
									mint_count: { __sl_op: "add", value: 1 },
								},
							);
						},
					},
				};
			`,
			schema: rollupSchema,
			block: {
				height: 100,
				hash: "0x100",
				timestamp: 1_767_225_600,
				burnBlockHeight: 10,
			},
			events: [
				{
					sourceName: "mint",
					event: { recipient: "SP1ALICE", amount: 1_000_000_000n },
					tx: {
						txId: "0xtx1",
						sender: "SP1",
						type: "contract_call",
						status: "success",
					},
				},
			],
			timeoutMs: 50,
		});
		expect(sandboxRes.ok).toBe(true);
		if (sandboxRes.ok) {
			expect(sandboxRes.ops[0]?.ops).toHaveLength(2);
		}
	});
});
