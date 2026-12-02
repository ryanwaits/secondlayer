import { beforeEach, describe, expect, test } from "bun:test";
import { getDb, sql } from "@secondlayer/shared/db";
import { listen } from "@secondlayer/shared/queue/listener";
import { commitGenericDecoderBatch } from "./generic-commit.ts";
import {
	DecoderCheckpointRewoundError,
	FT_TRANSFER_DECODER_NAME,
	NFT_TRANSFER_DECODER_NAME,
	assertCheckpointUnmoved,
	bumpDecoderCheckpoint,
	getEnabledDecoderNames,
	handleDecodedEventsReorg,
	writeDecodedEvents,
	writeDecoderCheckpoint,
} from "./storage.ts";

const HAS_DB = !!process.env.DATABASE_URL;

const ALWAYS_ON = [
	"decode.ft_transfer.v1",
	"decode.nft_transfer.v1",
	"decode.stx_transfer.v1",
	"decode.stx_mint.v1",
	"decode.stx_burn.v1",
	"decode.stx_lock.v1",
	"decode.ft_mint.v1",
	"decode.ft_burn.v1",
	"decode.nft_mint.v1",
	"decode.nft_burn.v1",
	"decode.print.v1",
];

describe("getEnabledDecoderNames", () => {
	test("always-on decoders plus sbtc + pox5 (all enabled by default)", () => {
		expect(getEnabledDecoderNames({})).toEqual([
			...ALWAYS_ON,
			"decode.sbtc.v1",
			"decode.pox5.v1",
		]);
	});

	test("SBTC_DECODER_ENABLED=false suppresses sbtc (pox5 still default-on)", () => {
		expect(getEnabledDecoderNames({ SBTC_DECODER_ENABLED: "false" })).toEqual([
			...ALWAYS_ON,
			"decode.pox5.v1",
		]);
	});

	test("POX5_DECODER_ENABLED=false suppresses its decoder", () => {
		expect(
			getEnabledDecoderNames({
				SBTC_DECODER_ENABLED: "false",
				POX5_DECODER_ENABLED: "false",
			}),
		).toEqual(ALWAYS_ON);
	});

	test("includes bns when its flag is 'true'", () => {
		expect(
			getEnabledDecoderNames({
				SBTC_DECODER_ENABLED: "false",
				POX5_DECODER_ENABLED: "false",
				BNS_DECODER_ENABLED: "true",
			}),
		).toEqual([...ALWAYS_ON, "decode.bns.v1"]);
	});

	test("opt-in bns ignores non-'true' values; opt-out pox5 ignores non-'false' values", () => {
		expect(
			getEnabledDecoderNames({
				SBTC_DECODER_ENABLED: "false",
				POX5_DECODER_ENABLED: "on", // not "false" → pox5 stays on
				BNS_DECODER_ENABLED: "TRUE", // not "true" → bns stays off
			}),
		).toEqual([...ALWAYS_ON, "decode.pox5.v1"]);
	});
});

describe.skipIf(!HAS_DB)("L2 decoded event storage", () => {
	const db = HAS_DB ? getDb() : null;

	beforeEach(async () => {
		if (!db) return;
		await sql`DELETE FROM decoded_events`.execute(db);
		await sql`DELETE FROM decoder_checkpoints`.execute(db);
	});

	test("reorg deletes affected rows and rewinds checkpoint", async () => {
		if (!db) throw new Error("missing db");
		// Seed an old-fork row at 11 on a cursor (11:3) the new fork will NOT
		// reproduce — a flag-only reconciliation would strand it; the delete must
		// remove every row at/above the fork regardless of cursor.
		await db
			.insertInto("decoded_events")
			.values([
				row("9:0", 9, true),
				row("10:0", 10, true),
				row("11:0", 11, true),
				row("11:3", 11, true),
			])
			.execute();
		await writeDecoderCheckpoint({
			db,
			decoderName: FT_TRANSFER_DECODER_NAME,
			cursor: "12:3",
		});

		const result = await handleDecodedEventsReorg(10, { db });
		const rows = await db
			.selectFrom("decoded_events")
			.select(["cursor", "canonical"])
			.orderBy("cursor")
			.execute();
		const checkpoint = await db
			.selectFrom("decoder_checkpoints")
			.select("last_cursor")
			.where("decoder_name", "=", FT_TRANSFER_DECODER_NAME)
			.executeTakeFirst();
		const nftCheckpoint = await db
			.selectFrom("decoder_checkpoints")
			.select("last_cursor")
			.where("decoder_name", "=", NFT_TRANSFER_DECODER_NAME)
			.executeTakeFirst();

		expect(result).toEqual({
			deleted: 3,
			checkpoint: "9:2147483647",
			checkpoints: {
				"decode.ft_transfer.v1": "9:2147483647",
				"decode.nft_transfer.v1": null,
				"decode.stx_transfer.v1": null,
				"decode.stx_mint.v1": null,
				"decode.stx_burn.v1": null,
				"decode.stx_lock.v1": null,
				"decode.ft_mint.v1": null,
				"decode.ft_burn.v1": null,
				"decode.nft_mint.v1": null,
				"decode.nft_burn.v1": null,
				"decode.print.v1": null,
			},
		});
		expect(rows).toEqual([{ cursor: "9:0", canonical: true }]);
		expect(checkpoint?.last_cursor).toBe("9:2147483647");
		expect(nftCheckpoint).toBeUndefined();
	});

	test("writeDecodedEvents reactivates canonical row after re-decode", async () => {
		if (!db) throw new Error("missing db");
		await db
			.insertInto("decoded_events")
			.values(row("10:0", 10, false))
			.execute();

		await writeDecodedEvents(
			[
				{
					cursor: "10:0",
					block_height: 10,
					tx_id: "tx-new",
					tx_index: 1,
					event_index: 0,
					event_type: "ft_transfer",
					decoded_payload: {
						contract_id: "SP1.token",
						asset_identifier: "SP1.token::token",
						token_name: "token",
						sender: "SP3",
						recipient: "SP4",
						amount: "25",
					},
				},
			],
			{ db },
		);

		const updated = await db
			.selectFrom("decoded_events")
			.select(["cursor", "canonical", "tx_id", "sender", "recipient", "amount"])
			.where("cursor", "=", "10:0")
			.executeTakeFirstOrThrow();

		expect(updated).toEqual({
			cursor: "10:0",
			canonical: true,
			tx_id: "tx-new",
			sender: "SP3",
			recipient: "SP4",
			amount: "25",
		});
	});

	test("writeDecodedEvents de-dupes a batch by cursor (reorg dup-tx safety)", async () => {
		if (!db) throw new Error("missing db");
		const event = (txId: string, amount: string) => ({
			cursor: "20:0",
			block_height: 20,
			tx_id: txId,
			tx_index: 0,
			event_index: 0,
			event_type: "stx_transfer" as const,
			decoded_payload: {
				sender: "SP1",
				recipient: "SP2",
				amount,
				memo: null,
			},
		});

		// Two events colliding on one cursor must not throw "ON CONFLICT ...
		// cannot affect row a second time"; last occurrence wins.
		await writeDecodedEvents([event("tx-a", "10"), event("tx-b", "20")], {
			db,
		});

		const rows = await db
			.selectFrom("decoded_events")
			.select(["cursor", "tx_id", "amount"])
			.where("cursor", "=", "20:0")
			.execute();
		expect(rows).toEqual([{ cursor: "20:0", tx_id: "tx-b", amount: "20" }]);
	});

	test("writeDecodedEvents stores raw nft_transfer values", async () => {
		if (!db) throw new Error("missing db");

		await writeDecodedEvents(
			[
				{
					cursor: "12:0",
					block_height: 12,
					tx_id: "tx-nft",
					tx_index: 0,
					event_index: 0,
					event_type: "nft_transfer",
					decoded_payload: {
						contract_id: "SP1.collection",
						asset_identifier: "SP1.collection::token",
						token_name: "token",
						sender: "SP1",
						recipient: "SP2",
						value: "0x0100000000000000000000000000000001",
					},
				},
			],
			{ db },
		);

		const inserted = await db
			.selectFrom("decoded_events")
			.select(["event_type", "amount", "value"])
			.where("cursor", "=", "12:0")
			.executeTakeFirstOrThrow();

		expect(inserted).toEqual({
			event_type: "nft_transfer",
			amount: null,
			value: "0x0100000000000000000000000000000001",
		});
	});

	test("writeDecodedEvents stores a print value once as bytes with a null payload", async () => {
		if (!db) throw new Error("missing db");
		const rawValue = `0x0c00000001016101${"00".repeat(15)}01`;

		await writeDecodedEvents(
			[
				{
					cursor: "13:0",
					block_height: 13,
					tx_id: "tx-print",
					tx_index: 0,
					event_index: 0,
					event_type: "print",
					decoded_payload: {
						contract_id: "SP1.contract",
						payload: {
							topic: "print",
							value: { a: "1" },
							raw_value: rawValue,
						},
					},
				},
			],
			{ db },
		);

		const inserted = await db
			.selectFrom("decoded_events")
			.select(["payload", "raw_value"])
			.where("cursor", "=", "13:0")
			.executeTakeFirstOrThrow();
		expect(inserted.payload).toBeNull();
		expect(Buffer.from(inserted.raw_value ?? []).toString("hex")).toBe(
			rawValue.slice(2),
		);
	});

	test("writeDecodedEvents keeps a print payload when its raw value is not canonical hex", async () => {
		if (!db) throw new Error("missing db");

		await writeDecodedEvents(
			[
				{
					cursor: "14:0",
					block_height: 14,
					tx_id: "tx-print-odd",
					tx_index: 0,
					event_index: 0,
					event_type: "print",
					decoded_payload: {
						contract_id: "SP1.contract",
						payload: { topic: "print", value: "x", raw_value: null },
					},
				},
			],
			{ db },
		);

		const inserted = await db
			.selectFrom("decoded_events")
			.select(["payload", "raw_value"])
			.where("cursor", "=", "14:0")
			.executeTakeFirstOrThrow();
		expect(inserted.raw_value).toBeNull();
		expect(inserted.payload).toEqual({
			topic: "print",
			value: "x",
			raw_value: null,
		});
	});

	test("writeDecodedEvents stores stx_lock payload as a jsonb object", async () => {
		if (!db) throw new Error("missing db");

		await writeDecodedEvents(
			[
				{
					cursor: "15:0",
					block_height: 15,
					tx_id: "tx-lock",
					tx_index: 0,
					event_index: 0,
					event_type: "stx_lock",
					decoded_payload: {
						sender: "SP1",
						amount: "100",
						payload: { unlock_height: "500" },
					},
				},
			],
			{ db },
		);

		const { rows } = await sql<{ kind: string; unlock: string }>`
			SELECT jsonb_typeof(payload) AS kind, payload->>'unlock_height' AS unlock
			FROM decoded_events WHERE cursor = '15:0'
		`.execute(db);
		expect(rows).toEqual([{ kind: "object", unlock: "500" }]);
	});

	test("assertCheckpointUnmoved throws when last_cursor moved", async () => {
		if (!db) throw new Error("missing db");
		await writeDecoderCheckpoint({
			db,
			decoderName: FT_TRANSFER_DECODER_NAME,
			cursor: "100:0",
		});
		await expect(
			db.transaction().execute((tx) =>
				assertCheckpointUnmoved({
					db: tx,
					decoderName: FT_TRANSFER_DECODER_NAME,
					expected: "90:0",
				}),
			),
		).rejects.toBeInstanceOf(DecoderCheckpointRewoundError);
	});

	test("assertCheckpointUnmoved passes when last_cursor matches", async () => {
		if (!db) throw new Error("missing db");
		await writeDecoderCheckpoint({
			db,
			decoderName: FT_TRANSFER_DECODER_NAME,
			cursor: "100:0",
		});
		await db.transaction().execute((tx) =>
			assertCheckpointUnmoved({
				db: tx,
				decoderName: FT_TRANSFER_DECODER_NAME,
				expected: "100:0",
			}),
		);
	});

	test("assertCheckpointUnmoved is identity, not a less-than check", async () => {
		if (!db) throw new Error("missing db");
		await writeDecoderCheckpoint({
			db,
			decoderName: FT_TRANSFER_DECODER_NAME,
			cursor: "105:0",
		});
		await expect(
			db.transaction().execute((tx) =>
				assertCheckpointUnmoved({
					db: tx,
					decoderName: FT_TRANSFER_DECODER_NAME,
					expected: "100:0",
				}),
			),
		).rejects.toMatchObject({
			name: "DecoderCheckpointRewoundError",
			expected: "100:0",
			current: "105:0",
		});
	});

	test("commitGenericDecoderBatch aborts output when checkpoint was rewound", async () => {
		if (!db) throw new Error("missing db");
		await writeDecoderCheckpoint({
			db,
			decoderName: FT_TRANSFER_DECODER_NAME,
			cursor: "90:0",
		});
		await expect(
			commitGenericDecoderBatch({
				db,
				decoderName: FT_TRANSFER_DECODER_NAME,
				checkpointCursor: "110:0",
				startedFrom: "100:0",
				rows: [ftRow("110:0", 110)],
			}),
		).rejects.toBeInstanceOf(DecoderCheckpointRewoundError);

		const checkpoint = await db
			.selectFrom("decoder_checkpoints")
			.select("last_cursor")
			.where("decoder_name", "=", FT_TRANSFER_DECODER_NAME)
			.executeTakeFirst();
		expect(checkpoint?.last_cursor).toBe("90:0");
		const written = await db
			.selectFrom("decoded_events")
			.select("cursor")
			.where("cursor", "=", "110:0")
			.execute();
		expect(written).toEqual([]);
	});

	test("commitGenericDecoderBatch writes when checkpoint is unmoved", async () => {
		if (!db) throw new Error("missing db");
		await writeDecoderCheckpoint({
			db,
			decoderName: FT_TRANSFER_DECODER_NAME,
			cursor: "100:0",
		});
		await commitGenericDecoderBatch({
			db,
			decoderName: FT_TRANSFER_DECODER_NAME,
			checkpointCursor: "110:0",
			startedFrom: "100:0",
			rows: [ftRow("110:0", 110)],
		});
		const checkpoint = await db
			.selectFrom("decoder_checkpoints")
			.select("last_cursor")
			.where("decoder_name", "=", FT_TRANSFER_DECODER_NAME)
			.executeTakeFirst();
		expect(checkpoint?.last_cursor).toBe("110:0");
		const inserted = await db
			.selectFrom("decoded_events")
			.select("cursor")
			.where("cursor", "=", "110:0")
			.executeTakeFirst();
		expect(inserted?.cursor).toBe("110:0");
	});

	test("re-committing the SAME checkpoint cursor (an idle decoder's empty-poll re-commit) does not NOTIFY index:tip", async () => {
		if (!db) throw new Error("missing db");
		await writeDecoderCheckpoint({
			db,
			decoderName: FT_TRANSFER_DECODER_NAME,
			cursor: "100:0",
		});
		const received: string[] = [];
		const stop = await listen("index:tip", (payload) => {
			if (payload) received.push(payload);
		});
		try {
			// Same cursor the row already holds — exactly what an idle decoder's
			// no-sink consume loop re-commits every empty-poll backoff interval.
			await commitGenericDecoderBatch({
				db,
				decoderName: FT_TRANSFER_DECODER_NAME,
				checkpointCursor: "100:0",
				startedFrom: "100:0",
				rows: [],
			});
			await commitGenericDecoderBatch({
				db,
				decoderName: FT_TRANSFER_DECODER_NAME,
				checkpointCursor: "100:0",
				startedFrom: "100:0",
				rows: [],
			});
			// A genuine advance still notifies exactly once.
			await commitGenericDecoderBatch({
				db,
				decoderName: FT_TRANSFER_DECODER_NAME,
				checkpointCursor: "110:0",
				startedFrom: "100:0",
				rows: [ftRow("110:0", 110)],
			});
			await new Promise((resolve) => setTimeout(resolve, 200));
			expect(received).toEqual([FT_TRANSFER_DECODER_NAME]);
		} finally {
			await stop();
		}
	});

	test("a decoder's first-ever commit persists even when its checkpoint row already exists with last_cursor NULL", async () => {
		if (!db) throw new Error("missing db");
		// A registered-but-never-committed decoder: the row exists (e.g. seeded
		// by a health/registry pass) but `last_cursor` is still NULL. SQL's
		// `NULL != x` is NULL, not true — a naive "did this change" check
		// using `!=` treats that as "unchanged" and silently drops the
		// decoder's very first real commit forever. `IS DISTINCT FROM` is the
		// only comparison that gets this right.
		await writeDecoderCheckpoint({
			db,
			decoderName: FT_TRANSFER_DECODER_NAME,
			cursor: null,
		});
		await commitGenericDecoderBatch({
			db,
			decoderName: FT_TRANSFER_DECODER_NAME,
			checkpointCursor: "1:0",
			startedFrom: null,
			rows: [ftRow("1:0", 1)],
		});
		const checkpoint = await db
			.selectFrom("decoder_checkpoints")
			.select("last_cursor")
			.where("decoder_name", "=", FT_TRANSFER_DECODER_NAME)
			.executeTakeFirst();
		expect(checkpoint?.last_cursor).toBe("1:0");
	});

	async function lastOutputAt(decoderName: string): Promise<Date | null> {
		if (!db) throw new Error("missing db");
		const row = await db
			.selectFrom("decoder_checkpoints")
			.select("last_output_at")
			.where("decoder_name", "=", decoderName)
			.executeTakeFirst();
		return row?.last_output_at ?? null;
	}

	test("a commit that writes rows stamps last_output_at", async () => {
		if (!db) throw new Error("missing db");
		await writeDecoderCheckpoint({
			db,
			decoderName: FT_TRANSFER_DECODER_NAME,
			cursor: "100:0",
		});
		await commitGenericDecoderBatch({
			db,
			decoderName: FT_TRANSFER_DECODER_NAME,
			checkpointCursor: "110:1",
			startedFrom: "100:0",
			rows: [ftRow("110:0", 110), ftRow("110:1", 110)],
		});
		expect(await lastOutputAt(FT_TRANSFER_DECODER_NAME)).toBeInstanceOf(Date);
	});

	test("a commit with zero rows leaves last_output_at null", async () => {
		if (!db) throw new Error("missing db");
		await writeDecoderCheckpoint({
			db,
			decoderName: FT_TRANSFER_DECODER_NAME,
			cursor: "100:0",
		});
		await commitGenericDecoderBatch({
			db,
			decoderName: FT_TRANSFER_DECODER_NAME,
			checkpointCursor: "110:0",
			startedFrom: "100:0",
			rows: [],
		});
		expect(await lastOutputAt(FT_TRANSFER_DECODER_NAME)).toBeNull();
	});

	test("a rewound checkpoint abort does not stamp last_output_at", async () => {
		if (!db) throw new Error("missing db");
		await writeDecoderCheckpoint({
			db,
			decoderName: FT_TRANSFER_DECODER_NAME,
			cursor: "90:0",
		});
		await expect(
			commitGenericDecoderBatch({
				db,
				decoderName: FT_TRANSFER_DECODER_NAME,
				checkpointCursor: "110:0",
				startedFrom: "100:0",
				rows: [ftRow("110:0", 110)],
			}),
		).rejects.toBeInstanceOf(DecoderCheckpointRewoundError);
		expect(await lastOutputAt(FT_TRANSFER_DECODER_NAME)).toBeNull();
	});

	test("bumpDecoderCheckpoint refreshes every named row's updated_at and leaves last_cursor", async () => {
		if (!db) throw new Error("missing db");
		for (const decoderName of [
			FT_TRANSFER_DECODER_NAME,
			NFT_TRANSFER_DECODER_NAME,
		]) {
			await writeDecoderCheckpoint({ db, decoderName, cursor: "5:0" });
		}
		const old = new Date(Date.now() - 3_600_000);
		await sql`UPDATE decoder_checkpoints SET updated_at = ${old}`.execute(db);

		await bumpDecoderCheckpoint({
			db,
			decoderNames: [FT_TRANSFER_DECODER_NAME, NFT_TRANSFER_DECODER_NAME],
		});

		const rows = await db
			.selectFrom("decoder_checkpoints")
			.select(["last_cursor", "updated_at"])
			.execute();
		expect(rows).toHaveLength(2);
		for (const r of rows) {
			expect(r.last_cursor).toBe("5:0");
			expect(r.updated_at.getTime()).toBeGreaterThan(old.getTime() + 1000);
		}
	});

	test("bumpDecoderCheckpoint with an empty list is a no-op", async () => {
		if (!db) throw new Error("missing db");
		await writeDecoderCheckpoint({
			db,
			decoderName: FT_TRANSFER_DECODER_NAME,
			cursor: "5:0",
		});
		const old = new Date(Date.now() - 3_600_000);
		await sql`UPDATE decoder_checkpoints SET updated_at = ${old}`.execute(db);
		await bumpDecoderCheckpoint({ db, decoderNames: [] });
		const row = await db
			.selectFrom("decoder_checkpoints")
			.select("updated_at")
			.executeTakeFirstOrThrow();
		expect(row.updated_at.getTime()).toBe(old.getTime());
	});
});

function ftRow(cursor: string, blockHeight: number) {
	return {
		cursor,
		block_height: blockHeight,
		tx_id: `tx-${cursor}`,
		tx_index: 0,
		event_index: Number(cursor.split(":")[1]),
		event_type: "ft_transfer" as const,
		decoded_payload: {
			contract_id: "SP1.token",
			asset_identifier: "SP1.token::token",
			token_name: "token",
			sender: "SP1",
			recipient: "SP2",
			amount: "1",
		},
	};
}

function row(cursor: string, blockHeight: number, canonical: boolean) {
	return {
		cursor,
		block_height: blockHeight,
		tx_id: `tx-${cursor}`,
		tx_index: 0,
		event_index: Number(cursor.split(":")[1]),
		event_type: "ft_transfer",
		canonical,
		contract_id: "SP1.token",
		sender: "SP1",
		recipient: "SP2",
		amount: "10",
		asset_identifier: "SP1.token::token",
		value: null,
		memo: null,
	};
}
