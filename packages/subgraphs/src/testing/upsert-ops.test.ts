import { describe, expect, test } from "bun:test";
import {
	inferRepairMode,
	inferRepairModeFromHandlers,
} from "../bundler/repair-mode.ts";
import { defineSubgraph } from "../define.ts";
import { add, max, min, once } from "../ops.ts";
import { generateTraitSubgraph } from "../scaffold/trait-scaffold.ts";
import type { SubgraphSchema } from "../types.ts";
import { buildEvent, createTestContext } from "./harness.ts";

describe("ctx.upsert field ops in memory store", () => {
	const schema = {
		positions: {
			columns: {
				address: { type: "principal", unique: true },
				net_balance_sats: { type: "int" },
				total_inflow_sats: { type: "uint" },
				tx_count: { type: "uint" },
				first_seen_height: { type: "uint" },
				last_active_height: { type: "uint" },
				first_day: { type: "text" },
				last_tx_id: { type: "text" },
				label: { type: "text", nullable: true },
			},
		},
		first_seen_only: {
			columns: {
				address: { type: "principal", unique: true },
				first_day: { type: "text" },
			},
		},
	} as const satisfies SubgraphSchema;

	test("applies add, min, max, once, plain set, and omitted-column preservation across blocks", async () => {
		const ctx = createTestContext(schema, {
			block: { height: 200, timestamp: 1_767_225_600 },
			tx: { txId: "0xtx1" },
		});

		const cp0 = ctx.opsCheckpoint();
		ctx.upsert(
			"positions",
			{ address: "SP1ALICE" },
			{
				net_balance_sats: add(1000n),
				total_inflow_sats: add(1000n),
				tx_count: add(1),
				first_seen_height: min(ctx.block.height),
				last_active_height: max(ctx.block.height),
				first_day: once(ctx.block.utcDate),
				last_tx_id: ctx.tx.txId,
				label: "whale",
			},
		);

		const writes = ctx.pendingWritesSince(cp0);
		expect(writes).toHaveLength(1);
		expect(writes[0]?.op).toBe("upsert");
		expect(writes[0]?.row.net_balance_sats).toBe(1000n);
		expect(writes[0]?.row.first_day).toBe("2026-01-01");

		await ctx.commit();

		ctx.setBlock({ height: 150, timestamp: 1_767_312_000 });
		ctx.setTx({ txId: "0xtx2" });
		ctx.upsert(
			"positions",
			{ address: "SP1ALICE" },
			{
				net_balance_sats: add(-400n),
				tx_count: add(1),
				first_seen_height: min(ctx.block.height),
				last_active_height: max(ctx.block.height),
				first_day: once(ctx.block.utcDate),
				last_tx_id: ctx.tx.txId,
			},
		);

		const sameBlockRow = await ctx.findOne("positions", {
			address: "SP1ALICE",
		});
		expect(sameBlockRow).toMatchObject({
			address: "SP1ALICE",
			net_balance_sats: 600n,
			total_inflow_sats: 1000n,
			tx_count: 2n,
			first_seen_height: 150,
			last_active_height: 200,
			first_day: "2026-01-01",
			last_tx_id: "0xtx2",
			label: "whale",
		});

		await ctx.commit();

		ctx.setBlock({ height: 300, timestamp: 1_767_398_400 });
		ctx.setTx({ txId: "0xtx3" });
		ctx.upsert(
			"positions",
			{ address: "SP1ALICE" },
			{
				last_active_height: max(ctx.block.height),
				last_tx_id: ctx.tx.txId,
			},
		);
		await ctx.commit();

		const finalRows = await ctx.rows("positions");
		expect(finalRows).toHaveLength(1);
		expect(finalRows[0]).toMatchObject({
			address: "SP1ALICE",
			net_balance_sats: 600n,
			total_inflow_sats: 1000n,
			tx_count: 2n,
			first_seen_height: 150,
			last_active_height: 300,
			first_day: "2026-01-01",
			last_tx_id: "0xtx3",
			label: "whale",
		});
	});

	test("all-once upsert keeps original value on subsequent conflicts", async () => {
		const ctx = createTestContext(schema);
		ctx.upsert(
			"first_seen_only",
			{ address: "SP1ALICE" },
			{ first_day: once("2026-01-01") },
		);
		await ctx.commit();
		ctx.upsert(
			"first_seen_only",
			{ address: "SP1ALICE" },
			{ first_day: once("2026-12-30") },
		);
		await ctx.commit();

		const rows = await ctx.rows("first_seen_only");
		expect(rows).toHaveLength(1);
		expect(rows[0]?.first_day).toBe("2026-01-01");
	});

	test("defineSubgraph handler works end-to-end with createTestContext and buildEvent", async () => {
		const def = defineSubgraph({
			name: "positions-e2e",
			sources: {
				xfer: { type: "ft_transfer", assetIdentifier: "SP1.tok::tok" },
			},
			schema,
			handlers: {
				xfer: (event, ctx) => {
					ctx.upsert(
						"positions",
						{ address: event.recipient },
						{
							net_balance_sats: add(event.amount),
							total_inflow_sats: add(event.amount),
							tx_count: add(1),
							first_seen_height: min(ctx.block.height),
							last_active_height: max(ctx.block.height),
							first_day: once(ctx.block.utcDate),
							last_tx_id: ctx.tx.txId,
						},
					);
				},
			},
		});

		const ctx = createTestContext(def.schema, {
			block: { height: 500, timestamp: 1_767_225_600 },
		});
		await def.handlers.xfer(
			buildEvent(def.sources.xfer, {
				sender: "SP1",
				recipient: "SP2",
				amount: 250n,
			}),
			ctx,
		);
		await ctx.commit();
		const rows = await ctx.rows("positions");
		expect(rows[0]).toMatchObject({
			address: "SP2",
			net_balance_sats: 250n,
			total_inflow_sats: 250n,
			tx_count: 1n,
			first_seen_height: 500,
			last_active_height: 500,
			first_day: "2026-01-01",
		});
	});
});

describe("inferRepairMode with upsert field ops", () => {
	test("classifies add() as full_reindex and plain upsert / min / max / once as range_safe", () => {
		const withAdd = inferRepairModeFromHandlers({
			transfer: `(e, ctx) => { ctx.upsert("holders", { address: e.recipient }, { balance: add(e.amount) }); }`,
		});
		expect(withAdd.mode).toBe("full_reindex");
		expect(withAdd.reasons).toContain("transfer: accumulator");

		const idempotent = inferRepairModeFromHandlers({
			transfer: `(e, ctx) => { ctx.upsert("holders", { address: e.recipient }, { first_height: min(ctx.block.height), last_height: max(ctx.block.height), first_day: once(ctx.block.utcDate), last_tx: ctx.tx.txId }); }`,
		});
		expect(idempotent.mode).toBe("range_safe");
		expect(idempotent.reasons).toEqual([]);

		const setMethod = inferRepairMode(
			`(e, ctx) => { const seen = new Set(); seen.add(e.sender); ctx.insert("t", { s: e.sender }); }`,
		);
		expect(setMethod.mode).toBe("range_safe");
	});
});

describe("trait scaffold balances output", () => {
	test("emits ctx.upsert with add() instead of ctx.increment", () => {
		const code = generateTraitSubgraph({ trait: "sip-010", balances: true });
		expect(code).toContain(
			"import { add, defineSubgraph } from '@secondlayer/subgraphs';",
		);
		expect(code).toContain("ctx.upsert('balances'");
		expect(code).toContain("{ amount: add(-event.amount) }");
		expect(code).toContain("{ amount: add(event.amount) }");
		expect(code).not.toContain("ctx.increment");
	});
});
