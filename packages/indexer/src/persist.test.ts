import { beforeEach, describe, expect, spyOn, test } from "bun:test";
import { getDb, sql } from "@secondlayer/shared/db";
import { logger } from "@secondlayer/shared/logger";
import { listen } from "@secondlayer/shared/queue/listener";
import { type PersistBlockInput, persistBlock } from "./persist.ts";
import { reconcileReorgedRange } from "./reorg.ts";
import type { NewBlockPayload } from "./types/node-events.ts";

const HAS_DB = !!process.env.DATABASE_URL;
const H = 990001;
const NETWORK = "persist-test";

function payload(
	hash: string,
	txId: string,
	height: number = H,
): PersistBlockInput {
	return {
		block: {
			height,
			hash,
			parent_hash: "0xparent",
			burn_block_height: 1,
			burn_block_hash: null,
			timestamp: 1_700_000_000,
			canonical: true,
		},
		txs: [
			{
				tx_id: txId,
				block_height: height,
				tx_index: 0,
				type: "contract_call",
				sender: "SP1",
				status: "success",
				contract_id: "SP1.c",
				function_name: "f",
				raw_tx: "0x00",
			},
		],
		evts: [
			{
				tx_id: txId,
				block_height: height,
				event_index: 0,
				type: "stx_transfer_event",
				data: { amount: "1" },
			},
		],
		blockHeight: height,
		network: NETWORK,
	};
}

/** The raw `/new_block` shape the reconcile reads from `observer_journal` —
 *  deliberately a different type from `payload()`'s `PersistBlockInput`, since
 *  the reconcile parses the journal's node event JSON, not our internal
 *  insert shape. */
function nodePayload(
	hash: string,
	txId: string,
	height: number = H,
): NewBlockPayload {
	return {
		block_hash: hash,
		block_height: height,
		index_block_hash: `${hash}-ibh`,
		parent_block_hash: "0xparent",
		parent_index_block_hash: "0xparent-ibh",
		burn_block_hash: "0xburn",
		burn_block_height: 1,
		timestamp: 1_700_000_000,
		miner_txid: "0xminer",
		transactions: [
			{
				txid: txId,
				raw_tx: "0x00",
				status: "success",
				tx_index: 0,
			},
		],
		events: [
			{
				txid: txId,
				event_index: 0,
				type: "stx_transfer_event",
				stx_transfer_event: { sender: "SP1", recipient: "SP2", amount: "1" },
			},
		],
	};
}

async function seedJournal(
	db: NonNullable<ReturnType<typeof getDb>>,
	block: NewBlockPayload,
): Promise<void> {
	await db
		.insertInto("observer_journal")
		.values({
			network: NETWORK,
			path: "/new_block",
			source: "test",
			raw_body: Buffer.from(JSON.stringify(block)),
			raw_body_sha256: "test",
			status: "processed",
			semantic_sha256: null,
			block_height: block.block_height,
			block_hash: block.block_hash,
			burn_block_height: block.burn_block_height,
			burn_block_hash: block.burn_block_hash ?? null,
			result: null,
			error: null,
			processed_at: new Date(),
		})
		.execute();
}

describe.skipIf(!HAS_DB)("persistBlock replace-per-height", () => {
	const db = HAS_DB ? getDb() : null;

	beforeEach(async () => {
		if (!db) return;
		await db
			.deleteFrom("vm_events")
			.where("block_height", "in", [H, H + 1])
			.execute();
		await db
			.deleteFrom("state_writes")
			.where("block_height", "in", [H, H + 1])
			.execute();
		await db
			.deleteFrom("state_writes_archive")
			.where("block_height", "in", [H, H + 1])
			.execute();
		await db
			.deleteFrom("events")
			.where("block_height", "in", [H, H + 1])
			.execute();
		await db
			.deleteFrom("transactions")
			.where("block_height", "in", [H, H + 1])
			.execute();
		await db
			.deleteFrom("blocks")
			.where("height", "in", [H, H + 1])
			.execute();
		await db
			.deleteFrom("index_progress")
			.where("network", "=", NETWORK)
			.execute();
		await db
			.deleteFrom("events_archive")
			.where("block_height", "in", [H, H + 1])
			.execute();
		await db
			.deleteFrom("transactions_archive")
			.where("block_height", "in", [H, H + 1])
			.execute();
		await db
			.deleteFrom("vm_events_archive")
			.where("block_height", "in", [H, H + 1])
			.execute();
		await db
			.deleteFrom("observer_journal")
			.where("network", "=", NETWORK)
			.execute();
	});

	test("a reorged height holds only the latest block's txs/events", async () => {
		if (!db) throw new Error("missing db");
		await persistBlock(db, payload("0xblockA", "0xtxA"));
		// Reorg: a new block at the same height with a different tx set.
		await persistBlock(db, payload("0xblockB", "0xtxB"));

		const txs = await db
			.selectFrom("transactions")
			.select(["tx_id"])
			.where("block_height", "=", H)
			.execute();
		const evts = await db
			.selectFrom("events")
			.select(["tx_id"])
			.where("block_height", "=", H)
			.execute();
		const block = await db
			.selectFrom("blocks")
			.select(["hash"])
			.where("height", "=", H)
			.executeTakeFirst();

		// Replaced, not accumulated.
		expect(txs.map((t) => t.tx_id)).toEqual(["0xtxB"]);
		expect(evts.map((e) => e.tx_id)).toEqual(["0xtxB"]);
		expect(block?.hash).toBe("0xblockB");
	});

	test("reorg archives the orphaned rows instead of destroying them", async () => {
		if (!db) throw new Error("missing db");
		await persistBlock(db, payload("0xblockA", "0xtxA"));
		await persistBlock(db, payload("0xblockB", "0xtxB"));

		const archivedTxs = await db
			.selectFrom("transactions_archive")
			.select(["tx_id", "orphaned_block_hash"])
			.where("block_height", "=", H)
			.execute();
		const archivedEvts = await db
			.selectFrom("events_archive")
			.select(["tx_id", "orphaned_block_hash"])
			.where("block_height", "=", H)
			.execute();

		// The orphaned A rows are preserved, tagged with the displaced block hash.
		expect(archivedTxs.map((t) => t.tx_id)).toEqual(["0xtxA"]);
		expect(archivedTxs[0]?.orphaned_block_hash).toBe("0xblockA");
		expect(archivedEvts.map((e) => e.tx_id)).toEqual(["0xtxA"]);
		expect(archivedEvts[0]?.orphaned_block_hash).toBe("0xblockA");
	});

	test("redelivery of the same block does not archive", async () => {
		if (!db) throw new Error("missing db");
		await persistBlock(db, payload("0xblockA", "0xtxA"));
		// Same hash → not a reorg, nothing orphaned.
		await persistBlock(db, payload("0xblockA", "0xtxA"));

		const archivedTxs = await db
			.selectFrom("transactions_archive")
			.select(["tx_id"])
			.where("block_height", "=", H)
			.execute();
		expect(archivedTxs).toHaveLength(0);
	});

	test("a re-mined tx is owned by the incoming block; replace-H leaves H+1 intact", async () => {
		if (!db) throw new Error("missing db");

		const first = payload("0xblockA", "0xtxT", H);
		first.vmEvts = [
			{
				block_height: H,
				ordinal: 0,
				tx_index: 0,
				type: "map_set",
				data: { map_name: "orig" },
			},
		];
		await persistBlock(db, first);

		const remine = payload("0xblockC", "0xtxT", H + 1);
		const remineTx = remine.txs[0];
		if (!remineTx) throw new Error("payload tx");
		remine.txs = [{ ...remineTx, tx_index: 3 }];
		remine.vmEvts = [
			{
				block_height: H + 1,
				ordinal: 1,
				tx_index: 3,
				type: "map_set",
				data: { map_name: "remine" },
			},
		];
		await persistBlock(db, remine);

		const txT = await db
			.selectFrom("transactions")
			.select(["tx_id", "block_height", "tx_index"])
			.where("tx_id", "=", "0xtxT")
			.executeTakeFirst();
		expect(Number(txT?.block_height)).toBe(H + 1);
		expect(Number(txT?.tx_index)).toBe(3);

		// Old ownership is archived before the move — not after H is replaced,
		// when the live row is already gone.
		const archivedAtMove = await db
			.selectFrom("transactions_archive")
			.select([
				"tx_id",
				"block_height",
				"tx_index",
				"type",
				"sender",
				"status",
				"function_name",
				"orphaned_block_hash",
			])
			.where("tx_id", "=", "0xtxT")
			.execute();
		expect(archivedAtMove).toHaveLength(1);
		expect(archivedAtMove[0]?.tx_id).toBe("0xtxT");
		expect(Number(archivedAtMove[0]?.block_height)).toBe(H);
		expect(Number(archivedAtMove[0]?.tx_index)).toBe(0);
		expect(archivedAtMove[0]?.type).toBe("contract_call");
		expect(archivedAtMove[0]?.sender).toBe("SP1");
		expect(archivedAtMove[0]?.status).toBe("success");
		expect(archivedAtMove[0]?.function_name).toBe("f");
		expect(archivedAtMove[0]?.orphaned_block_hash).toBe("0xblockA");

		await persistBlock(db, payload("0xblockB", "0xtxOther", H));

		const moved = await db
			.selectFrom("transactions")
			.select(["block_height", "tx_index"])
			.where("tx_id", "=", "0xtxT")
			.executeTakeFirst();
		expect(Number(moved?.block_height)).toBe(H + 1);
		expect(Number(moved?.tx_index)).toBe(3);

		const evtsAtHPlus1 = await db
			.selectFrom("events")
			.select(["tx_id"])
			.where("tx_id", "=", "0xtxT")
			.where("block_height", "=", H + 1)
			.execute();
		expect(evtsAtHPlus1).toHaveLength(1);

		const vmAtHPlus1 = await db
			.selectFrom("vm_events")
			.select(["ordinal", "data"])
			.where("tx_index", "=", 3)
			.where("block_height", "=", H + 1)
			.execute();
		expect(vmAtHPlus1).toHaveLength(1);
		expect(Number(vmAtHPlus1[0]?.ordinal)).toBe(1);
		expect((vmAtHPlus1[0]?.data as { map_name: string }).map_name).toBe(
			"remine",
		);

		const archivedHPlus1 = await db
			.selectFrom("vm_events_archive")
			.select("tx_id")
			.where("block_height", "=", H + 1)
			.execute();
		expect(archivedHPlus1).toHaveLength(0);

		const archivedVmAtH = await db
			.selectFrom("vm_events_archive")
			.select(["tx_id", "orphaned_block_hash"])
			.where("block_height", "=", H)
			.where("tx_id", "=", "0xtxT")
			.execute();
		expect(archivedVmAtH).toEqual([
			{ tx_id: "0xtxT", orphaned_block_hash: "0xblockA" },
		]);
		const archivedTxAtH = await db
			.selectFrom("transactions_archive")
			.select("tx_id")
			.where("tx_id", "=", "0xtxT")
			.where("block_height", "=", H)
			.execute();
		expect(archivedTxAtH).toHaveLength(1);
	});

	test("a re-mined tx upsert succeeds while vm rows still sit at its old height", async () => {
		if (!db) throw new Error("missing db");
		const first = payload("0xblockA", "0xtxT", H);
		first.vmEvts = [
			{
				block_height: H,
				ordinal: 0,
				tx_index: 0,
				type: "var_set",
				data: { var_name: "old" },
			},
		];
		await persistBlock(db, first);

		const remine = payload("0xblockC", "0xtxT", H + 1);
		const remineTx = remine.txs[0];
		if (!remineTx) throw new Error("payload tx");
		remine.txs = [{ ...remineTx, tx_index: 5 }];
		await persistBlock(db, remine);

		const atOldHeight = await db
			.selectFrom("vm_events")
			.select(["ordinal", "tx_index"])
			.where("block_height", "=", H)
			.execute();
		expect(atOldHeight).toEqual([{ ordinal: 0, tx_index: 0 }]);
	});

	test("leftover events at another height for a tx still at H do not halt ingest", async () => {
		if (!db) throw new Error("missing db");
		await persistBlock(db, payload("0xblockA", "0xtxT", H));
		await db
			.insertInto("blocks")
			.values({
				height: H + 1,
				hash: "0xstray",
				parent_hash: "0xblockA",
				burn_block_height: 1,
				timestamp: 1_700_000_001,
				canonical: true,
			})
			.execute();
		// Desync the old way: events at H+1, tx row still at H.
		await db
			.insertInto("events")
			.values({
				tx_id: "0xtxT",
				block_height: H + 1,
				event_index: 0,
				type: "stx_transfer_event",
				data: { amount: "1" },
			})
			.execute();

		await persistBlock(db, payload("0xblockB", "0xtxOther", H));

		expect(
			await db
				.selectFrom("transactions")
				.select("tx_id")
				.where("tx_id", "=", "0xtxT")
				.execute(),
		).toHaveLength(0);
	});

	test("absent vm_events leaves the second clock empty and classic events intact", async () => {
		if (!db) throw new Error("missing db");
		await persistBlock(db, payload("0xblockA", "0xtxA"));

		const classic = await db
			.selectFrom("events")
			.select(["event_index", "type"])
			.where("block_height", "=", H)
			.execute();
		const vm = await db
			.selectFrom("vm_events")
			.selectAll()
			.where("block_height", "=", H)
			.execute();

		expect(classic).toEqual([{ event_index: 0, type: "stx_transfer_event" }]);
		expect(vm).toHaveLength(0);
	});

	test("present vm_events persist remapped types on ordinal", async () => {
		if (!db) throw new Error("missing db");
		const input = payload("0xblockA", "0xtxA");
		input.vmEvts = [
			{
				block_height: H,
				ordinal: 0,
				tx_index: 0,
				type: "nested_contract_call",
				data: { function_name: "set-value" },
			},
			{
				block_height: H,
				ordinal: 1,
				tx_index: 0,
				type: "map_set",
				data: { map_name: "store" },
			},
		];
		await persistBlock(db, input);

		const classic = await db
			.selectFrom("events")
			.select(["event_index", "type"])
			.where("block_height", "=", H)
			.execute();
		const vm = await db
			.selectFrom("vm_events")
			.select(["ordinal", "type"])
			.where("block_height", "=", H)
			.orderBy("ordinal", "asc")
			.execute();
		const mixed = await db
			.selectFrom("events")
			.select(["type"])
			.where("block_height", "=", H)
			.where("type", "in", ["nested_contract_call", "map_set"])
			.execute();

		expect(classic).toEqual([{ event_index: 0, type: "stx_transfer_event" }]);
		expect(vm).toEqual([
			{ ordinal: 0, type: "nested_contract_call" },
			{ ordinal: 1, type: "map_set" },
		]);
		expect(mixed).toHaveLength(0);
	});

	test("reorg archives vm_events instead of destroying them", async () => {
		if (!db) throw new Error("missing db");
		const first = payload("0xblockA", "0xtxA");
		first.vmEvts = [
			{
				block_height: H,
				ordinal: 0,
				tx_index: 0,
				type: "map_set",
				data: { map_name: "store" },
			},
		];
		await persistBlock(db, first);
		await persistBlock(db, payload("0xblockB", "0xtxB"));

		const live = await db
			.selectFrom("vm_events")
			.select(["ordinal"])
			.where("block_height", "=", H)
			.execute();
		const archived = await db
			.selectFrom("vm_events_archive")
			.select(["id", "tx_id", "orphaned_block_hash", "ordinal"])
			.where("block_height", "=", H)
			.execute();

		expect(live).toHaveLength(0);
		// The archive id is the row's logical key: vm_events has no surrogate id.
		expect(archived).toEqual([
			{
				id: `${H}:0`,
				tx_id: "0xtxA",
				orphaned_block_hash: "0xblockA",
				ordinal: 0,
			},
		]);
	});

	test("a reorged height holds only the latest block's state_writes and archives the orphaned ones", async () => {
		if (!db) throw new Error("missing db");
		const first = payload("0xblockA", "0xtxA");
		first.stateWrites = [
			{
				block_height: H,
				ordinal: 0,
				tx_index: null,
				key: "vm-account::SP1::19",
				value: Buffer.from("3031", "hex"),
			},
			{
				block_height: H,
				ordinal: 1,
				tx_index: 0,
				key: "vm::SP1.c::0::map::0a",
				value: Buffer.from("3062", "hex"),
			},
		];
		await persistBlock(db, first);
		const second = payload("0xblockB", "0xtxB");
		second.stateWrites = [
			{
				block_height: H,
				ordinal: 0,
				tx_index: 0,
				key: "vm::SP1.c::0::map::0b",
				value: Buffer.from("3063", "hex"),
			},
		];
		await persistBlock(db, second);

		const live = await db
			.selectFrom("state_writes")
			.select(["ordinal", "tx_index", "key"])
			.where("block_height", "=", H)
			.execute();
		const archived = await db
			.selectFrom("state_writes_archive")
			.select([
				"id",
				"ordinal",
				"tx_index",
				"key",
				"value_hex",
				"orphaned_block_hash",
			])
			.where("block_height", "=", H)
			.orderBy("ordinal", "asc")
			.execute();

		expect(live).toEqual([
			{ ordinal: 0, tx_index: 0, key: "vm::SP1.c::0::map::0b" },
		]);
		// The archive id is the row's logical key, as for vm_events.
		expect(archived).toEqual([
			{
				id: `${H}:0`,
				ordinal: 0,
				tx_index: null,
				key: "vm-account::SP1::19",
				value_hex: "3031",
				orphaned_block_hash: "0xblockA",
			},
			{
				id: `${H}:1`,
				ordinal: 1,
				tx_index: 0,
				key: "vm::SP1.c::0::map::0a",
				value_hex: "3062",
				orphaned_block_hash: "0xblockA",
			},
		]);
	});

	test("a persisted height indexes the principals its keys name and a reorg replaces them", async () => {
		if (!db) throw new Error("missing db");
		const owner = "SP182A5TQC0E1BNPKKXQW5Y17ACJC0PNM007AKY4Q";
		const other = "SP2C2YFP12AJZB4MABJBAJ55XECVS7E4PMMZ89YZR";
		const ownerBalance = `vm::SP3.token::2::coin::{"Standard":[22,[80,37,23,87,96,28,21,214,211,159,111,194,248,39,83,36,192,90,180,0]]}`;
		const otherBalance = `vm::SP3.token::2::coin::{"Standard":[22,[152,47,62,193,18,165,245,146,138,92,150,169,20,189,115,55,147,184,150,165]]}`;
		const first = payload("0xblockA", "0xtxA");
		first.stateWrites = [
			{
				block_height: H,
				ordinal: 0,
				tx_index: 0,
				key: "vm::SP3.vault::0::stakers::051650251757601c15d6d39f6fc2f8275324c05ab400",
				value: Buffer.from("03", "hex"),
			},
			{
				block_height: H,
				ordinal: 1,
				tx_index: 0,
				key: ownerBalance,
				value: Buffer.from("0100", "hex"),
			},
			{
				block_height: H,
				ordinal: 2,
				tx_index: 0,
				key: "vm::SP3.vault::1::total",
				value: Buffer.from("0100", "hex"),
			},
		];
		await persistBlock(db, first);
		const principalsAtH = () =>
			db
				.selectFrom("state_write_principals")
				.select(["principal", "contract_id", "ordinal"])
				.where("block_height", "=", H)
				.orderBy("ordinal", "asc")
				.execute();
		expect(await principalsAtH()).toEqual([
			{ principal: owner, contract_id: "SP3.vault", ordinal: 0 },
			{ principal: owner, contract_id: "SP3.token", ordinal: 1 },
		]);

		const second = payload("0xblockB", "0xtxB");
		second.stateWrites = [
			{
				block_height: H,
				ordinal: 0,
				tx_index: 0,
				key: otherBalance,
				value: Buffer.from("0100", "hex"),
			},
		];
		await persistBlock(db, second);
		expect(await principalsAtH()).toEqual([
			{ principal: other, contract_id: "SP3.token", ordinal: 0 },
		]);
	});

	test("a block with more state_writes than one INSERT can bind lands in full", async () => {
		// 14,000 rows × 5 columns = 70,000 binds, past Postgres' 65,535 limit for
		// one statement: only the chunked insert (same chunk as vm_events) lands it.
		if (!db) throw new Error("missing db");
		const count = 14_000;
		const input = payload("0xblockA", "0xtxA");
		input.stateWrites = Array.from({ length: count }, (_, ordinal) => ({
			block_height: H,
			ordinal,
			tx_index: ordinal % 7 === 0 ? null : 0,
			key: `vm::SP1.c::0::map::${ordinal.toString(16).padStart(8, "0")}`,
			value: Buffer.from("3031", "hex"),
		}));
		await persistBlock(db, input);

		const { rows } = await sql<{ n: number; max: number }>`
			SELECT count(*)::int AS n, max(ordinal)::int AS max
			FROM state_writes WHERE block_height = ${H}
		`.execute(db);
		expect(rows[0]).toEqual({ n: count, max: count - 1 });
	});

	test("a write that lands fewer txs than the incoming block throws and leaves prior rows intact", async () => {
		if (!db) throw new Error("missing db");
		await persistBlock(db, payload("0xblockA", "0xtxA"));

		// A duplicate tx_id inside one incoming block can never land as two rows:
		// the chunked upsert hits the same conflict target twice in one statement
		// and Postgres refuses it. That is exactly the shape the fail-loud
		// assertion exists to catch generally — a persist that cannot possibly
		// write every incoming tx must never commit a partial result.
		const broken = payload("0xblockBroken", "0xtxA");
		const firstTx = broken.txs[0];
		if (!firstTx) throw new Error("payload tx");
		broken.txs = [firstTx, { ...firstTx, tx_index: 1 }];

		await expect(persistBlock(db, broken)).rejects.toThrow();

		const txs = await db
			.selectFrom("transactions")
			.select(["tx_id", "block_height"])
			.where("block_height", "=", H)
			.execute();
		const block = await db
			.selectFrom("blocks")
			.select(["hash"])
			.where("height", "=", H)
			.executeTakeFirst();

		// Rolled back entirely — the original block A is still there, not
		// half-replaced.
		expect(txs.map((t) => t.tx_id)).toEqual(["0xtxA"]);
		expect(block?.hash).toBe("0xblockA");
	});

	test("a payload that repeats a logical event persists once, records the distinct count and warns", async () => {
		if (!db) throw new Error("missing db");
		const dup = payload("0xblockDup", "0xtxA");
		const first = dup.evts[0];
		if (!first) throw new Error("payload event");
		dup.evts = [first, { ...first, data: { amount: "2" } }];

		const warn = spyOn(logger, "warn");
		try {
			await persistBlock(db, dup);
			expect(warn).toHaveBeenCalledWith(
				"persistBlock: payload repeats events on the logical key",
				{ height: H, received: 2, distinct: 1 },
			);
		} finally {
			warn.mockRestore();
		}

		const block = await db
			.selectFrom("blocks")
			.select(["hash", "event_count"])
			.where("height", "=", H)
			.executeTakeFirst();
		expect(block?.hash).toBe("0xblockDup");
		expect(Number(block?.event_count)).toBe(1);
	});

	test("an event that is dropped without being a repeat makes the write throw and leaves the prior block intact", async () => {
		if (!db) throw new Error("missing db");
		await persistBlock(db, payload("0xblockA", "0xtxA"));

		// A trigger that swallows one insert stands in for any silent drop.
		await sql`
			CREATE OR REPLACE FUNCTION test_drop_event() RETURNS trigger AS $$
			BEGIN
				IF NEW.data->>'amount' = 'drop' THEN RETURN NULL; END IF;
				RETURN NEW;
			END $$ LANGUAGE plpgsql
		`.execute(db);
		await sql`CREATE TRIGGER test_drop_event BEFORE INSERT ON events
			FOR EACH ROW EXECUTE FUNCTION test_drop_event()`.execute(db);
		try {
			const broken = payload("0xblockBroken", "0xtxA");
			const first = broken.evts[0];
			if (!first) throw new Error("payload event");
			broken.evts = [
				first,
				{ ...first, event_index: 1, data: { amount: "drop" } },
			];

			await expect(persistBlock(db, broken)).rejects.toThrow(
				/incomplete event write/,
			);
		} finally {
			await sql`DROP TRIGGER IF EXISTS test_drop_event ON events`.execute(db);
			await sql`DROP FUNCTION IF EXISTS test_drop_event()`.execute(db);
		}

		const block = await db
			.selectFrom("blocks")
			.select(["hash", "event_count"])
			.where("height", "=", H)
			.executeTakeFirst();
		expect(block?.hash).toBe("0xblockA");
		expect(Number(block?.event_count)).toBe(1);
	});

	test("a tx stolen by a same-height collision at a fresh height is restored by the post-reorg reconcile", async () => {
		if (!db) throw new Error("missing db");

		// W@H really contains T — and the journal holds the ground truth for it.
		await seedJournal(db, nodePayload("0xblockA", "0xtxT", H));
		await persistBlock(db, payload("0xblockA", "0xtxT", H));

		// A losing block claims a FRESH height (H+1, never seen before) and also
		// carries T. Nothing marks this a reorg — it's the first block seen at
		// H+1 — so last-writer-wins moves T there.
		await persistBlock(db, payload("0xblockLoser", "0xtxT", H + 1));

		// The chain's real block at H+1 replaces the loser and does not carry T.
		// Replace-per-height deletes everything currently at H+1, including the
		// stolen T — which was never really the loser's tx to begin with, and
		// (absent the reconcile) is now gone from both heights.
		await seedJournal(db, nodePayload("0xblockWinner", "0xtxOther2", H + 1));
		await persistBlock(db, payload("0xblockWinner", "0xtxOther2", H + 1));

		const beforeReconcile = await db
			.selectFrom("transactions")
			.select(["tx_id"])
			.where("block_height", "=", H)
			.execute();
		expect(beforeReconcile).toHaveLength(0);

		const result = await reconcileReorgedRange(db, H, H + 1);
		expect(result).toEqual({ checked: 2, repaired: 1 });

		const atH = await db
			.selectFrom("transactions")
			.select(["tx_id"])
			.where("block_height", "=", H)
			.execute();
		expect(atH.map((t) => t.tx_id)).toEqual(["0xtxT"]);

		// H+1 already matched its own journal payload — left untouched.
		const atHPlus1 = await db
			.selectFrom("transactions")
			.select(["tx_id"])
			.where("block_height", "=", H + 1)
			.execute();
		expect(atHPlus1.map((t) => t.tx_id)).toEqual(["0xtxOther2"]);
	});

	test("a reconcile that changes a height's rows records a reorg so derived planes rewind", async () => {
		if (!db) throw new Error("missing db");
		await sql`DELETE FROM chain_reorgs WHERE fork_point_height = ${H}`.execute(
			db,
		);
		await seedJournal(db, nodePayload("0xblockA", "0xtxT", H));
		// The stored copy of the block lost its tx; the journal still has it.
		await persistBlock(db, {
			...payload("0xblockA", "0xtxT", H),
			txs: [],
			evts: [],
		});

		const result = await reconcileReorgedRange(db, H, H);
		expect(result).toEqual({ checked: 1, repaired: 1 });

		const { rows } = await sql<{ fork_point_height: string | number }>`
			SELECT fork_point_height FROM chain_reorgs WHERE fork_point_height = ${H}
		`.execute(db);
		expect(rows).toHaveLength(1);
	});

	test("reconcile fails loudly when a canonical height has no journal payload", async () => {
		if (!db) throw new Error("missing db");
		await persistBlock(db, payload("0xblockA", "0xtxA", H));
		// No journal row seeded for H — the reconcile cannot verify it and must
		// not silently skip it.
		await expect(reconcileReorgedRange(db, H, H)).rejects.toThrow(
			/no observer_journal payload/,
		);
	});

	test("notifies indexer:new_block with the committed height only after commit", async () => {
		if (!db) throw new Error("missing db");
		const received: string[] = [];
		const stop = await listen("indexer:new_block", (payload) => {
			if (payload) received.push(payload);
		});
		try {
			await persistBlock(db, payload("0xblockNotify", "0xtxNotify"));
			// LISTEN/NOTIFY delivery isn't synchronous with commit — give the
			// notification a moment to arrive on this connection.
			await new Promise((resolve) => setTimeout(resolve, 200));
			expect(received).toContain(String(H));
		} finally {
			await stop();
		}
	});
});
