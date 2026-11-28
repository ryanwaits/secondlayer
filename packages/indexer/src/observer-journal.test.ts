import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { getSourceDb, sql } from "@secondlayer/shared/db";
import { OBSERVER_APPEND_LOCK_KEY } from "@secondlayer/shared/leader";
import {
	appendObserverReceipt,
	bodyFromText,
	canonicalJson,
	journalBacklog,
	markObserverFailed,
	markObserverProcessed,
	parseObserverBody,
	semanticObserverSha256,
	sha256Hex,
	transitionJournal,
} from "./observer-journal.ts";

describe("observer journal encoding", () => {
	test("canonical JSON sorts object keys but preserves array order", () => {
		expect(
			canonicalJson({ z: 1, nested: { b: true, a: null }, a: [2, 1] }),
		).toBe('{"a":[2,1],"nested":{"a":null,"b":true},"z":1}');
	});

	test("semantic digest includes the observer path", () => {
		const payload = { block_height: 42, block_hash: "0xabc" };
		expect(semanticObserverSha256("/new_block", payload)).not.toBe(
			semanticObserverSha256("/new_burn_block", payload),
		);
	});

	test("raw digest hashes exact request bytes", () => {
		const body = bodyFromText('{"b":1,"a":2}');
		expect(parseObserverBody<Record<string, number>>(body)).toEqual({
			b: 1,
			a: 2,
		});
		expect(sha256Hex(body)).toBe(
			"a1d46c3cdb4e5795c8d637f80daeb578ebb1a9a65dc1ed5f11f51794c3c89f3a",
		);
	});
});

const HAS_DB = !!process.env.DATABASE_URL;
const NETWORK = "observer-journal-test";

describe.skipIf(!HAS_DB)("observer journal retried failures", () => {
	const db = HAS_DB ? getSourceDb() : null;

	async function clean() {
		await db
			?.deleteFrom("observer_journal")
			.where("network", "=", NETWORK)
			.execute();
	}

	async function receive(body: string) {
		if (!db) throw new Error("no db");
		return appendObserverReceipt(db, {
			network: NETWORK,
			path: "/new_block",
			source: null,
			body: bodyFromText(body),
		});
	}

	async function statuses() {
		const rows = await db
			?.selectFrom("observer_journal")
			.select(["sequence", "status"])
			.where("network", "=", NETWORK)
			.orderBy("sequence")
			.execute();
		return (rows ?? []).map((r) => r.status);
	}

	const processed = {
		path: "/new_block" as const,
		payload: { block_height: 1, block_hash: "0x01" },
		result: {},
	};

	beforeEach(clean);
	afterAll(clean);

	test("a failed body later processed with identical bytes becomes retried", async () => {
		if (!db) return;
		const first = await receive('{"block_height":1}');
		await markObserverFailed(db, first, new Error("fk violation"));
		const second = await receive('{"block_height":1}');
		await markObserverProcessed(db, second, processed);
		expect(await statuses()).toEqual(["retried", "processed"]);
	});

	test("a failure stays failed when a different body is processed", async () => {
		if (!db) return;
		const failed = await receive('{"block_height":1}');
		await markObserverFailed(db, failed, new Error("fk violation"));
		const other = await receive('{"block_height":2}');
		await markObserverProcessed(db, other, processed);
		expect(await statuses()).toEqual(["failed", "processed"]);
	});

	test("received rows with the same body are never touched", async () => {
		if (!db) return;
		await receive('{"block_height":1}');
		const done = await receive('{"block_height":1}');
		await markObserverProcessed(db, done, processed);
		expect(await statuses()).toEqual(["received", "processed"]);
	});
	test("a processed receipt cannot be marked failed afterwards", async () => {
		if (!db) return;
		const receipt = await receive('{"block_height":1}');
		await markObserverProcessed(db, receipt, processed);
		expect(await markObserverFailed(db, receipt, new Error("late"))).toBe(
			false,
		);
		expect(await statuses()).toEqual(["processed"]);
	});

	test("a receipt moves only once: the second writer loses", async () => {
		if (!db) return;
		const receipt = await receive('{"block_height":1}');
		expect(
			await transitionJournal(db, receipt.sequence, ["received"], "poisoned"),
		).toBe(true);
		expect(await markObserverProcessed(db, receipt, processed)).toBe(false);
		expect(await statuses()).toEqual(["poisoned"]);
	});

	test("backlog counts unapplied blocks and unresolved failures, not burn receipts", async () => {
		if (!db) return;
		await receive('{"block_height":1}');
		const failed = await receive('{"block_height":2}');
		await markObserverFailed(db, failed, new Error("boom"));
		const poisoned = await receive('{"block_height":3}');
		await transitionJournal(db, poisoned.sequence, ["received"], "poisoned");
		await appendObserverReceipt(db, {
			network: NETWORK,
			path: "/new_burn_block",
			source: null,
			body: bodyFromText('{"burn_block_height":9}'),
		});
		const backlog = await journalBacklog(db, NETWORK);
		expect(backlog.received).toBe(1);
		expect(backlog.failed).toBe(1);
		expect(backlog.poisoned).toBe(1);
	});
});

describe.skipIf(!HAS_DB)("observer journal append order", () => {
	const db = HAS_DB ? getSourceDb() : null;

	afterAll(async () => {
		await db
			?.deleteFrom("observer_journal")
			.where("network", "=", NETWORK)
			.execute();
	});

	test("an append commits only after an in-flight append with a lower sequence", async () => {
		if (!db) return;
		let second: Promise<{ sequence: string }> | null = null;
		let secondSettled = false;
		let firstSequence = "";
		await db.transaction().execute(async (tx) => {
			await sql`SELECT pg_advisory_xact_lock(${OBSERVER_APPEND_LOCK_KEY})`.execute(
				tx,
			);
			const first = await tx
				.insertInto("observer_journal")
				.values({
					network: NETWORK,
					path: "/new_block",
					source: null,
					raw_body: Buffer.from('{"block_height":1}'),
					raw_body_sha256: sha256Hex(bodyFromText('{"block_height":1}')),
					status: "received",
				})
				.returning("sequence")
				.executeTakeFirstOrThrow();
			firstSequence = String(first.sequence);
			second = appendObserverReceipt(db, {
				network: NETWORK,
				path: "/new_block",
				source: null,
				body: bodyFromText('{"block_height":2}'),
			});
			second.then(() => {
				secondSettled = true;
			});
			await Bun.sleep(150);
			expect(secondSettled).toBe(false);
		});
		const receipt = await (second as unknown as Promise<{ sequence: string }>);
		expect(BigInt(receipt.sequence) > BigInt(firstSequence)).toBe(true);
	});
});
