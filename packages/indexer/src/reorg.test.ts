import { beforeEach, describe, expect, test } from "bun:test";
import { getDb } from "@secondlayer/shared/db";
import { handleReorg } from "./reorg.ts";
import { STREAMS_DB_EVENT_TYPES } from "./streams-events.ts";

const HAS_DB = !!process.env.DATABASE_URL;
const H = 990050;

// Events at the orphaned tip, including a `contract_event` print — the current
// post-rename label that the old forked list in reorg.ts omitted. Order matters:
// event_index is assigned by position so the firehose count maps to a cursor.
const SEED_EVENTS = [
	{ event_index: 0, type: "stx_transfer_event" },
	{ event_index: 1, type: "contract_event" },
	{ event_index: 2, type: "nft_mint_event" },
] as const;

async function seedOrphanedBlock(db: NonNullable<ReturnType<typeof getDb>>) {
	await db
		.insertInto("blocks")
		.values({
			height: H,
			hash: "0xreorgA",
			parent_hash: "0xparent",
			burn_block_height: 1,
			burn_block_hash: null,
			timestamp: 1_700_000_000,
			canonical: true,
		})
		.execute();
	await db
		.insertInto("transactions")
		.values({
			tx_id: "0xreorgtx",
			block_height: H,
			tx_index: 0,
			type: "contract_call",
			sender: "SP1",
			status: "success",
			contract_id: "SP1.c",
			function_name: "f",
			raw_tx: "0x00",
		})
		.execute();
	await db
		.insertInto("events")
		.values(
			SEED_EVENTS.map((e) => ({
				tx_id: "0xreorgtx",
				block_height: H,
				event_index: e.event_index,
				type: e.type,
				data: {},
			})),
		)
		.execute();
	await db
		.insertInto("contracts")
		.values({
			contract_id: "SP1.reorged-deploy",
			deployer: "SP1",
			block_height: H,
		})
		.execute();
}

describe.skipIf(!HAS_DB)("handleReorg orphaned_to cursor", () => {
	const db = HAS_DB ? getDb() : null;

	beforeEach(async () => {
		if (!db) return;
		await db.deleteFrom("events").where("block_height", "=", H).execute();
		await db.deleteFrom("transactions").where("block_height", "=", H).execute();
		await db
			.deleteFrom("decoded_events")
			.where("block_height", "=", H)
			.execute();
		await db.deleteFrom("blocks").where("height", "=", H).execute();
		await db
			.deleteFrom("chain_reorgs")
			.where("fork_point_height", "=", H)
			.execute();
		await db
			.deleteFrom("contracts")
			.where("contract_id", "=", "SP1.reorged-deploy")
			.execute();
	});

	test("seed inserts the orphaned block's streams-typed events", async () => {
		if (!db) throw new Error("missing db");
		await seedOrphanedBlock(db);

		const seeded = await db
			.selectFrom("events")
			.select(({ fn }) => fn.countAll<string>().as("count"))
			.where("block_height", "=", H)
			.where("type", "in", [...STREAMS_DB_EVENT_TYPES])
			.executeTakeFirstOrThrow();

		expect(Number(seeded.count)).toBe(SEED_EVENTS.length);
	});

	test("orphaned_to event_index counts contract_event prints", async () => {
		if (!db) throw new Error("missing db");
		await seedOrphanedBlock(db);

		// Capture the firehose event count BEFORE the reorg flips canonical. The
		// orphaned tip cursor is COUNT-1 over the same vocab reorg.ts uses.
		const firehose = await db
			.selectFrom("events")
			.select(({ fn }) => fn.countAll<string>().as("count"))
			.where("block_height", "=", H)
			.where("type", "in", [...STREAMS_DB_EVENT_TYPES])
			.executeTakeFirstOrThrow();
		const expectedEventIndex = Number(firehose.count) - 1;

		await handleReorg(H, "0xreorgA", "0xreorgB");

		const reorg = await db
			.selectFrom("chain_reorgs")
			.select(["orphaned_to_height", "orphaned_to_event_index"])
			.where("fork_point_height", "=", H)
			.executeTakeFirstOrThrow();

		expect(Number(reorg.orphaned_to_height)).toBe(H);
		// 2 (stx@0, contract_event@1, nft@2) — the old forked list omitted
		// contract_event and would record 1 here.
		expect(Number(reorg.orphaned_to_event_index)).toBe(expectedEventIndex);
		expect(Number(reorg.orphaned_to_event_index)).toBe(SEED_EVENTS.length - 1);
	});

	test("chain_reorgs stores the orphaned header hash apart from the index block hash", async () => {
		if (!db) throw new Error("missing db");
		await seedOrphanedBlock(db);

		await handleReorg(H, "0xreorgA", "0xreorgB");

		const reorg = await db
			.selectFrom("chain_reorgs")
			.select(["old_block_hash", "old_index_block_hash"])
			.where("fork_point_height", "=", H)
			.executeTakeFirstOrThrow();
		expect(reorg.old_block_hash).toBe("0xreorgA");
		expect(reorg.old_index_block_hash).not.toBe("0xreorgA");
	});

	test("flips contracts deployed at/above the fork point to non-canonical", async () => {
		if (!db) throw new Error("missing db");
		await seedOrphanedBlock(db);

		await handleReorg(H, "0xreorgA", "0xreorgB");

		const contract = await db
			.selectFrom("contracts")
			.select("canonical")
			.where("contract_id", "=", "SP1.reorged-deploy")
			.executeTakeFirstOrThrow();
		expect(contract.canonical).toBe(false);
	});
	test("a reorg lowers highest_seen_block to the block below the fork point", async () => {
		if (!db) throw new Error("missing db");
		const network = process.env.STACKS_NETWORK || "mainnet";
		await seedOrphanedBlock(db);
		const previous = await db
			.selectFrom("index_progress")
			.selectAll()
			.where("network", "=", network)
			.executeTakeFirst();
		await db
			.deleteFrom("index_progress")
			.where("network", "=", network)
			.execute();
		await db
			.insertInto("index_progress")
			.values({
				network,
				last_indexed_block: H + 5,
				last_contiguous_block: H + 5,
				highest_seen_block: H + 5,
			})
			.execute();
		try {
			await handleReorg(H, "0xreorgA", "0xreorgB");
			const row = await db
				.selectFrom("index_progress")
				.select("highest_seen_block")
				.where("network", "=", network)
				.executeTakeFirstOrThrow();
			expect(Number(row.highest_seen_block)).toBe(H - 1);
		} finally {
			await db
				.deleteFrom("index_progress")
				.where("network", "=", network)
				.execute();
			if (previous)
				await db.insertInto("index_progress").values(previous).execute();
		}
	});
	test("a reorg lowers last_contiguous_block and last_indexed_block to the block below the fork point", async () => {
		if (!db) throw new Error("missing db");
		const network = process.env.STACKS_NETWORK || "mainnet";
		await seedOrphanedBlock(db);
		const previous = await db
			.selectFrom("index_progress")
			.selectAll()
			.where("network", "=", network)
			.executeTakeFirst();
		await db
			.deleteFrom("index_progress")
			.where("network", "=", network)
			.execute();
		await db
			.insertInto("index_progress")
			.values({
				network,
				last_indexed_block: H + 5,
				last_contiguous_block: H + 5,
				highest_seen_block: H + 5,
			})
			.execute();
		try {
			await handleReorg(H, "0xreorgA", "0xreorgB");
			const row = await db
				.selectFrom("index_progress")
				.selectAll()
				.where("network", "=", network)
				.executeTakeFirstOrThrow();
			expect(Number(row.last_contiguous_block)).toBe(H - 1);
			expect(Number(row.last_indexed_block)).toBe(H - 1);
		} finally {
			await db
				.deleteFrom("index_progress")
				.where("network", "=", network)
				.execute();
			if (previous)
				await db.insertInto("index_progress").values(previous).execute();
		}
	});
});
