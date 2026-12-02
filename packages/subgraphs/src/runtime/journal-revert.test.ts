import { afterAll, describe, expect, it } from "bun:test";
import { sql } from "@secondlayer/shared/db";
import type { SubgraphDefinition, SubgraphHandler } from "../types.ts";
import { processBlock } from "./block-processor.ts";
import type { SubgraphContext } from "./context.ts";
import { ADDRESS, ReorgFixture, mintBlock } from "./reorg-fixtures.ts";
import { handleSubgraphReorg } from "./reorg.ts";

process.env.INSTANCE_MODE = process.env.INSTANCE_MODE ?? "oss";
process.env.DATABASE_URL =
	process.env.DATABASE_URL ??
	"postgresql://postgres:postgres@127.0.0.1:5440/secondlayer";

const FIRST = 7_400_000;
const FORK = FIRST + 3;
const fx = new ReorgFixture(FIRST, FIRST + 20);

afterAll(() => fx.cleanup());

type Step = (ctx: SubgraphContext, height: number) => void;

function withHandler(def: SubgraphDefinition, step: Step): SubgraphDefinition {
	return {
		...def,
		handlers: {
			mint: (async (_e: unknown, ctx: SubgraphContext) => {
				step(ctx, ctx.block.height);
			}) as unknown as SubgraphHandler,
		},
	};
}

async function balances(pgSchema: string): Promise<Record<string, string>> {
	const { rows } = await sql
		.raw(`SELECT address, balance FROM "${pgSchema}"."balances"`)
		.execute(fx.db);
	return Object.fromEntries(
		(rows as { address: string; balance: string }[]).map((r) => [
			r.address,
			String(r.balance),
		]),
	);
}

describe("a reorg restores each row once from the earliest pre-image", () => {
	it("reverts a row touched by an increment and an update in the same fork-era block", async () => {
		await fx.seedCanonical();
		const { def, pgSchema } = await fx.newSubgraph();
		const walked = withHandler(def, (ctx, height) => {
			ctx.increment("balances", { address: ADDRESS }, { balance: 1n });
			if (height >= FORK) {
				ctx.update("balances", { address: ADDRESS }, { balance: 100n });
			}
		});
		await fx.walk(walked, FIRST, FIRST + 5);
		expect(await balances(pgSchema)).toEqual({ [ADDRESS]: "100" });

		await handleSubgraphReorg(FORK, async () => walked);

		expect(await balances(pgSchema)).toEqual({ [ADDRESS]: "3" });
	});

	it("reverts a row touched by an update then a delete across fork-era blocks", async () => {
		await fx.seedCanonical();
		const { def, pgSchema } = await fx.newSubgraph();
		const walked = withHandler(def, (ctx, height) => {
			if (height < FORK) {
				ctx.increment("balances", { address: ADDRESS }, { balance: 1n });
			} else if (height === FORK) {
				ctx.update("balances", { address: ADDRESS }, { balance: 50n });
			} else {
				ctx.delete("balances", { address: ADDRESS });
			}
		});
		await fx.walk(walked, FIRST, FIRST + 5);
		expect(await balances(pgSchema)).toEqual({});

		await handleSubgraphReorg(FORK, async () => walked);

		expect(await balances(pgSchema)).toEqual({ [ADDRESS]: "3" });
	});

	it("does not resurrect a row inserted in the fork era and updated later", async () => {
		await fx.seedCanonical();
		const { def, pgSchema } = await fx.newSubgraph();
		const walked = withHandler(def, (ctx, height) => {
			if (height < FORK) {
				ctx.increment("balances", { address: ADDRESS }, { balance: 1n });
			} else if (height === FORK) {
				ctx.insert("balances", { address: "SPFORK", balance: 1n });
			} else {
				ctx.update("balances", { address: "SPFORK" }, { balance: 9n });
			}
		});
		await fx.walk(walked, FIRST, FIRST + 5);
		expect((await balances(pgSchema)).SPFORK).toBe("9");

		await handleSubgraphReorg(FORK, async () => walked);

		expect(await balances(pgSchema)).toEqual({ [ADDRESS]: "3" });
	});
});

describe("a reorg of a stranded reindex", () => {
	it("moves the cursor back with the revert", async () => {
		await fx.seedCanonical();
		const { def, pgSchema } = await fx.newSubgraph("reindexing");
		for (let h = FIRST; h <= FIRST + 5; h++) {
			await processBlock(def, def.name, h, {
				skipProgressUpdate: true,
				atomicProgress: { status: "reindexing" },
				journalFromHeight: FIRST,
				preloaded: mintBlock(h),
			});
		}
		await fx.db
			.updateTable("subgraphs")
			.set({ last_processed_block: FIRST + 5 })
			.where("name", "=", def.name)
			.execute();

		await handleSubgraphReorg(FORK, async () => def);

		expect(await balances(pgSchema)).toEqual({ [ADDRESS]: "3" });
		const row = await fx.row(def.name);
		expect(row.status).toBe("reindexing");
		expect(Number(row.last_processed_block)).toBe(FORK - 1);
	});
});
