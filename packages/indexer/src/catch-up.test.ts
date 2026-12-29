import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { type Database, getSourceDb } from "@secondlayer/shared/db";
import { OBSERVER_APPLY_LOCK_KEY } from "@secondlayer/shared/leader";
import {
	type CompiledQuery,
	type DatabaseConnection,
	type Driver,
	Kysely,
	PostgresAdapter,
	PostgresIntrospector,
	PostgresQueryCompiler,
	type QueryResult,
	sql,
} from "kysely";
import {
	JournalApplier,
	LIVE_BACKLOG_MAX,
	LIVE_BURN_TIP_DISTANCE,
	type ReceiveOutcome,
	applyBurnBlockUnderLock,
	chooseIngestMode,
	receiveNewBlock,
} from "./catch-up.ts";
import { type IngestResult, ingestNewBlock } from "./ingest.ts";
import {
	appendObserverReceipt,
	bodyFromText,
	sha256Hex,
} from "./observer-journal.ts";
import type {
	NewBlockPayload,
	NewBurnBlockPayload,
} from "./types/node-events.ts";

const HAS_DB = !!process.env.DATABASE_URL;
const NETWORK = "catch-up-test";
const BURN = 900_000;
const FAR_TIP = BURN + 1_000;
const H = 990_301;

describe("chooseIngestMode", () => {
	const base = {
		forcedLive: false,
		backlog: 0,
		blockBurnHeight: BURN,
		nodeBurnTip: BURN,
	};

	test("a block at the node's burn tip with no backlog is live", () => {
		expect(chooseIngestMode(base)).toBe("live");
	});

	test("a block far behind the node's burn tip catches up", () => {
		expect(
			chooseIngestMode({
				...base,
				nodeBurnTip: BURN + LIVE_BURN_TIP_DISTANCE + 1,
			}),
		).toBe("catch-up");
		expect(
			chooseIngestMode({ ...base, nodeBurnTip: BURN + LIVE_BURN_TIP_DISTANCE }),
		).toBe("live");
	});

	test("a backlog keeps catch-up on until it drains, even at the tip", () => {
		expect(chooseIngestMode({ ...base, backlog: LIVE_BACKLOG_MAX })).toBe(
			"catch-up",
		);
		expect(chooseIngestMode({ ...base, backlog: LIVE_BACKLOG_MAX - 1 })).toBe(
			"live",
		);
	});

	test("an unknown node tip keeps synchronous ingest", () => {
		expect(chooseIngestMode({ ...base, nodeBurnTip: null })).toBe("live");
	});

	test("INGEST_MODE=live forces live", () => {
		expect(
			chooseIngestMode({
				...base,
				forcedLive: true,
				backlog: 5_000,
				nodeBurnTip: FAR_TIP,
			}),
		).toBe("live");
	});
});

interface FakeJournalRow {
	sequence: string;
	network: string;
	path: string;
	raw_body: Buffer;
	raw_body_sha256: string;
	status: string;
	received_at: Date;
}

function createFakeJournalDb() {
	let seq = 1;
	const rows: FakeJournalRow[] = [];
	const queries: string[] = [];

	const conn: DatabaseConnection = {
		async executeQuery<R>(compiled: CompiledQuery): Promise<QueryResult<R>> {
			const text = compiled.sql.trim();
			const params = compiled.parameters;
			queries.push(text);

			if (
				text.startsWith("SET LOCAL") ||
				text.includes("pg_advisory_xact_lock") ||
				text.includes("pg_advisory_lock") ||
				text.includes("pg_advisory_unlock")
			) {
				return { rows: [] };
			}

			if (text.startsWith('insert into "observer_journal"')) {
				const sequence = String(seq++);
				const rawBody = params.find((p): p is Buffer => Buffer.isBuffer(p));
				rows.push({
					sequence,
					network: String(params[0]),
					path: String(params[1]),
					raw_body: rawBody ? Buffer.from(rawBody) : Buffer.alloc(0),
					raw_body_sha256: String(params[4] ?? ""),
					status: "received",
					received_at: new Date(),
				});
				return { rows: [{ sequence } as R] };
			}

			if (text.includes("FILTER (WHERE status = 'received'")) {
				const pending = rows.filter(
					(r) => r.status === "received" && r.path === "/new_block",
				);
				return {
					rows: [
						{
							received: pending.length,
							oldest: pending[0]?.received_at ?? null,
							failed: rows.filter((r) => r.status === "failed").length,
							poisoned: rows.filter((r) => r.status === "poisoned").length,
						} as R,
					],
				};
			}

			if (text.startsWith('select "raw_body" from "observer_journal"')) {
				const sequence = String(params[0]);
				const match = rows.find((r) => r.sequence === sequence);
				return { rows: match ? [{ raw_body: match.raw_body } as R] : [] };
			}

			if (
				text.startsWith(
					'select "sequence", "raw_body_sha256", "received_at" from "observer_journal"',
				)
			) {
				const pending = rows
					.filter((r) => r.status === "received" && r.path === "/new_block")
					.map((r) => ({
						sequence: r.sequence,
						raw_body_sha256: r.raw_body_sha256,
						received_at: r.received_at,
					}));
				return { rows: pending as R[] };
			}

			if (text.startsWith('select "sequence" from "observer_journal"')) {
				return { rows: [] };
			}

			if (text.startsWith('UPDATE "observer_journal"')) {
				const to = String(params[0]);
				const sequence = String(params[params.length - 2]);
				const from = params[params.length - 1] as string[];
				const match = rows.find((r) => r.sequence === sequence);
				if (match && from.includes(match.status)) {
					match.status = to;
					return { rows: [{ sequence } as R] };
				}
				return { rows: [] };
			}

			return { rows: [] };
		},
		streamQuery() {
			throw new Error("streamQuery not implemented");
		},
	};

	const driver: Driver = {
		async init() {},
		async acquireConnection() {
			return conn;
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

	return { db, rows, queries };
}

function getLivePayloadsMap(
	applier: JournalApplier,
): Map<string, NewBlockPayload> {
	return (applier as unknown as { livePayloads: Map<string, NewBlockPayload> })
		.livePayloads;
}

describe("live payload handoff", () => {
	test("reuses handed-off payload in live mode with single JSON.parse and clears cache on success", async () => {
		const fake = createFakeJournalDb();
		const ingested: NewBlockPayload[] = [];
		const applier = new JournalApplier({
			network: NETWORK,
			db: fake.db,
			ingest: async (payload) => {
				ingested.push(payload);
				return {
					status: "ok",
					block_height: payload.block_height,
					transactions: 0,
					events: 0,
				};
			},
		});
		applier.start();

		const originalParse = JSON.parse;
		let parseCalls = 0;
		JSON.parse = ((...args: Parameters<typeof JSON.parse>) => {
			parseCalls++;
			return originalParse(...args);
		}) as typeof JSON.parse;

		try {
			const outcome = await receiveNewBlock(
				{
					db: fake.db,
					network: NETWORK,
					applier,
					forcedLive: true,
					nodeBurnTip: () => BURN,
				},
				{
					body: bodyFromText(JSON.stringify(block(777))),
					source: "stacks-node",
				},
			);

			expect(outcome.mode).toBe("live");
			expect(parseCalls).toBe(1);
			expect(ingested).toHaveLength(1);
			expect(ingested[0]?.block_height).toBe(777);
			expect(getLivePayloadsMap(applier).size).toBe(0);
			expect(
				fake.queries.filter(
					(q) => q.startsWith("select") && q.includes('"raw_body"'),
				).length,
			).toBe(0);
		} finally {
			JSON.parse = originalParse;
			await applier.stop();
		}
	});

	test("clears livePayloads on live failure without selecting raw_body", async () => {
		const fake = createFakeJournalDb();
		const applier = new JournalApplier({
			network: NETWORK,
			db: fake.db,
			ingest: async () => {
				throw new Error("live-fail");
			},
		});
		applier.start();

		try {
			await expect(
				receiveNewBlock(
					{
						db: fake.db,
						network: NETWORK,
						applier,
						forcedLive: true,
						nodeBurnTip: () => BURN,
					},
					{
						body: bodyFromText(JSON.stringify(block(778))),
						source: "stacks-node",
					},
				),
			).rejects.toThrow("live-fail");

			expect(getLivePayloadsMap(applier).size).toBe(0);
			expect(fake.rows[0]?.status).toBe("failed");
			expect(
				fake.queries.filter(
					(q) => q.startsWith("select") && q.includes('"raw_body"'),
				).length,
			).toBe(0);
		} finally {
			await applier.stop();
		}
	});

	test("fetches raw_body per row on catch-up miss and bounds livePayloads to 4 entries", async () => {
		const fake = createFakeJournalDb();
		const applied: number[] = [];
		const applier = new JournalApplier({
			network: NETWORK,
			db: fake.db,
			ingest: async (payload) => {
				applied.push(payload.block_height);
				return {
					status: "ok",
					block_height: payload.block_height,
					transactions: 0,
					events: 0,
				};
			},
		});

		for (let i = 1; i <= 6; i++) {
			applier.handoffLivePayload(String(i), block(100 + i));
		}
		expect([...getLivePayloadsMap(applier).keys()]).toEqual([
			"3",
			"4",
			"5",
			"6",
		]);
		await applier.stop();
		expect(getLivePayloadsMap(applier).size).toBe(0);

		applier.start();
		try {
			const outcome = await receiveNewBlock(
				{
					db: fake.db,
					network: NETWORK,
					applier,
					forcedLive: false,
					nodeBurnTip: () => FAR_TIP,
				},
				{
					body: bodyFromText(JSON.stringify(block(779))),
					source: "stacks-node",
				},
			);
			expect(outcome.mode).toBe("catch-up");
			await applier.whenIdle();
			expect(applied).toEqual([779]);
			expect(getLivePayloadsMap(applier).size).toBe(0);
			expect(
				fake.queries.filter((q) =>
					q.startsWith('select "raw_body" from "observer_journal"'),
				).length,
			).toBe(1);
			expect(
				fake.queries.filter(
					(q) => q.startsWith('select "sequence"') && q.includes('"raw_body"'),
				).length,
			).toBe(0);
		} finally {
			await applier.stop();
		}
	});
});

function block(height: number, burn = BURN): NewBlockPayload {
	return {
		block_hash: `0xcatchup${height}`,
		block_height: height,
		index_block_hash: `0xcatchup${height}`,
		parent_block_hash: `0xcatchup${height - 1}`,
		parent_index_block_hash: `0xcatchup${height - 1}`,
		burn_block_hash: "0xburn",
		burn_block_height: burn,
		miner_txid: "0x00",
		timestamp: 1_700_000_000 + height,
		transactions: [],
		events: [],
	};
}

/** Ingest stub that parks every block until the test lets it through. */
function gatedIngest() {
	const started: number[] = [];
	const applied: number[] = [];
	const gates: Array<() => void> = [];
	let open = false;
	return {
		started,
		applied,
		ingest: async (payload: NewBlockPayload): Promise<IngestResult> => {
			started.push(payload.block_height);
			if (!open) await new Promise<void>((resolve) => gates.push(resolve));
			applied.push(payload.block_height);
			return {
				status: "ok",
				block_height: payload.block_height,
				transactions: 0,
				events: 0,
			};
		},
		releaseOne: () => gates.shift()?.(),
		openAll: () => {
			open = true;
			for (const gate of gates.splice(0)) gate();
		},
	};
}

async function until(check: () => boolean, timeoutMs = 5_000): Promise<void> {
	const deadline = Date.now() + timeoutMs;
	while (!check()) {
		if (Date.now() > deadline) throw new Error("condition not met in time");
		await Bun.sleep(5);
	}
}

function settledFlag<T>(promise: Promise<T>): { done: boolean } {
	const flag = { done: false };
	promise.then(
		() => {
			flag.done = true;
		},
		() => {
			flag.done = true;
		},
	);
	return flag;
}

async function journalStatus(sequence: string) {
	return getSourceDb()
		.selectFrom("observer_journal")
		.select(["status", "result"])
		.where("sequence", "=", sequence)
		.executeTakeFirstOrThrow();
}

describe.skipIf(!HAS_DB)("catch-up ingest", () => {
	let applier: JournalApplier | null = null;
	let tip: number | null = FAR_TIP;

	async function clean() {
		await getSourceDb()
			.deleteFrom("observer_journal")
			.where("network", "=", NETWORK)
			.execute();
	}

	beforeEach(async () => {
		tip = FAR_TIP;
		await clean();
	});
	afterEach(async () => {
		await applier?.stop();
		applier = null;
		await clean();
	});

	function receive(
		height: number,
		burn = BURN,
		forcedLive = false,
	): Promise<ReceiveOutcome> {
		if (!applier) throw new Error("no applier");
		return receiveNewBlock(
			{ network: NETWORK, applier, forcedLive, nodeBurnTip: () => tip },
			{
				body: bodyFromText(JSON.stringify(block(height, burn))),
				source: "stacks-node",
			},
		);
	}

	test("catch-up replies once the block is journaled, before it is applied", async () => {
		const stub = gatedIngest();
		applier = new JournalApplier({ network: NETWORK, ingest: stub.ingest });
		applier.start();

		const outcome = await receive(100);
		expect(outcome.mode).toBe("catch-up");
		expect(stub.applied).toEqual([]);
		expect((await journalStatus(outcome.sequence)).status).toBe("received");

		stub.openAll();
		await applier.whenIdle();
		expect(stub.applied).toEqual([100]);
		expect((await journalStatus(outcome.sequence)).status).toBe("processed");
	});

	test("the applier applies blocks strictly in journal order", async () => {
		const applied: number[] = [];
		let inFlight = 0;
		let maxInFlight = 0;
		applier = new JournalApplier({
			network: NETWORK,
			ingest: async (payload) => {
				inFlight++;
				maxInFlight = Math.max(maxInFlight, inFlight);
				await Bun.sleep(Math.floor(Math.random() * 3));
				applied.push(payload.block_height);
				inFlight--;
				return {
					status: "ok",
					block_height: payload.block_height,
					transactions: 0,
					events: 0,
				};
			},
		});
		applier.start();

		// Concurrent deliveries: journal order is whatever order the appends
		// committed in, and the applier must follow it exactly.
		const heights = Array.from({ length: 60 }, (_, i) => 200 + i);
		const outcomes = await Promise.all(heights.map((h) => receive(h)));
		await applier.whenIdle();

		const journalOrder = outcomes
			.map((o) => ({
				seq: BigInt(o.sequence),
				height: o.mode === "catch-up" ? o.block_height : -1,
			}))
			.sort((a, b) => (a.seq < b.seq ? -1 : 1))
			.map((o) => o.height);
		expect(applied).toEqual(journalOrder);
		expect(maxInFlight).toBe(1);
	});

	test("backpressure holds the reply once the backlog passes the limit", async () => {
		const stub = gatedIngest();
		applier = new JournalApplier({
			network: NETWORK,
			ingest: stub.ingest,
			backlogLimit: 3,
		});
		applier.start();

		await receive(300);
		await until(() => stub.started.includes(300));
		await receive(301);
		await receive(302);
		const fourth = receive(303);
		const fourthDone = settledFlag(fourth);
		await Bun.sleep(100);
		expect(fourthDone.done).toBe(false);

		stub.releaseOne();
		const outcome = await fourth;
		expect(outcome.mode).toBe("catch-up");
		expect(stub.applied).toEqual([300]);

		stub.openAll();
		await applier.whenIdle();
		expect(stub.applied).toEqual([300, 301, 302, 303]);
	});

	test("near the tip the reply waits for the apply (live)", async () => {
		const stub = gatedIngest();
		applier = new JournalApplier({ network: NETWORK, ingest: stub.ingest });
		applier.start();
		tip = BURN;

		const reply = receive(400);
		const replied = settledFlag(reply);
		await until(() => stub.started.includes(400));
		await Bun.sleep(50);
		expect(replied.done).toBe(false);

		stub.openAll();
		const outcome = await reply;
		expect(outcome.mode).toBe("live");
		if (outcome.mode !== "live") throw new Error("expected live");
		expect(outcome.result.block_height).toBe(400);
		expect((await journalStatus(outcome.sequence)).status).toBe("processed");
	});

	test("switches back to live on its own once the backlog drains near the tip", async () => {
		const stub = gatedIngest();
		applier = new JournalApplier({ network: NETWORK, ingest: stub.ingest });
		applier.start();

		const modes: string[] = [];
		for (let h = 500; h < 500 + LIVE_BACKLOG_MAX + 2; h++) {
			modes.push((await receive(h)).mode);
		}
		// The node reached its tip, but the backlog is still draining.
		tip = BURN;
		modes.push((await receive(600)).mode);
		expect(new Set(modes)).toEqual(new Set(["catch-up"]));

		stub.openAll();
		await applier.whenIdle();
		const live = await receive(601);
		expect(live.mode).toBe("live");
		expect(stub.applied.at(-1)).toBe(601);
	});

	test("a failed live apply is marked failed and fails the reply, as synchronous ingest did", async () => {
		applier = new JournalApplier({
			network: NETWORK,
			ingest: async () => {
				throw new Error("boom");
			},
		});
		applier.start();
		tip = BURN;

		const reply = receive(700);
		await expect(reply).rejects.toThrow("boom");
		const row = await getSourceDb()
			.selectFrom("observer_journal")
			.select(["status", "error"])
			.where("network", "=", NETWORK)
			.executeTakeFirstOrThrow();
		expect(row).toEqual({ status: "failed", error: "boom" });
	});

	test("a recovered catch-up apply resolves earlier failures of the same body", async () => {
		const stub = gatedIngest();
		stub.openAll();
		const body = Buffer.from(JSON.stringify(block(900)));
		const failed = await getSourceDb()
			.insertInto("observer_journal")
			.values({
				network: NETWORK,
				path: "/new_block",
				source: "stacks-node",
				raw_body: body,
				raw_body_sha256: sha256Hex(body),
				status: "failed",
				semantic_sha256: null,
				block_height: 900,
				block_hash: "0xcatchup900",
				burn_block_height: BURN,
				burn_block_hash: null,
				result: null,
				error: "earlier",
				processed_at: new Date(),
			})
			.returning("sequence")
			.executeTakeFirstOrThrow();
		applier = new JournalApplier({ network: NETWORK, ingest: stub.ingest });
		applier.start();

		await receive(900);
		await applier.whenIdle();

		expect((await journalStatus(String(failed.sequence))).status).toBe(
			"retried",
		);
	});

	test("a failed catch-up apply is retried, never skipped", async () => {
		let attempts = 0;
		const applied: number[] = [];
		applier = new JournalApplier({
			network: NETWORK,
			ingest: async (payload) => {
				if (payload.block_height === 800 && attempts++ < 2) {
					throw new Error("transient");
				}
				applied.push(payload.block_height);
				return {
					status: "ok",
					block_height: payload.block_height,
					transactions: 0,
					events: 0,
				};
			},
		});
		applier.start();

		await receive(800);
		await receive(801);
		await until(() => applied.length === 2, 10_000);
		expect(applied).toEqual([800, 801]);
		expect(attempts).toBe(3);
		expect(applier.state().lastError).toBeNull();
	});

	test("a block that fails the same way every time is poisoned and the backlog moves on", async () => {
		const applied: number[] = [];
		applier = new JournalApplier({
			network: NETWORK,
			poisonAfter: 3,
			ingest: async (payload) => {
				if (payload.block_height === 1_000) throw new Error("bad block");
				applied.push(payload.block_height);
				return {
					status: "ok",
					block_height: payload.block_height,
					transactions: 0,
					events: 0,
				};
			},
		});
		applier.start();

		const stuck = await receive(1_000);
		await receive(1_001);
		await until(() => applied.includes(1_001), 15_000);

		const row = await journalStatus(stuck.sequence);
		expect(row.status).toBe("poisoned");
		const poisoned = await getSourceDb()
			.selectFrom("observer_journal")
			.select("error")
			.where("sequence", "=", stuck.sequence)
			.executeTakeFirstOrThrow();
		expect(poisoned.error).toBe("bad block");
		expect(applied).toEqual([1_001]);
	}, 20_000);

	test("a burn receipt left received by a crash is replayed once, and a superseded one is skipped", async () => {
		const db = getSourceDb();
		const burnBody = (height: number, hash: string) =>
			bodyFromText(
				JSON.stringify({ burn_block_height: height, burn_block_hash: hash }),
			);
		const old = new Date(Date.now() - 10 * 60_000);
		const orphan = await appendObserverReceipt(db, {
			network: NETWORK,
			path: "/new_burn_block",
			source: null,
			body: burnBody(5_000, "0xa"),
		});
		const stale = await appendObserverReceipt(db, {
			network: NETWORK,
			path: "/new_burn_block",
			source: null,
			body: burnBody(5_001, "0xb"),
		});
		const newer = await appendObserverReceipt(db, {
			network: NETWORK,
			path: "/new_burn_block",
			source: null,
			body: burnBody(5_001, "0xc"),
		});
		await db
			.updateTable("observer_journal")
			.set({ received_at: old })
			.where("sequence", "in", [
				orphan.sequence,
				stale.sequence,
				newer.sequence,
			])
			.execute();
		await db
			.updateTable("observer_journal")
			.set({ status: "processed", burn_block_height: 5_001 })
			.where("sequence", "=", newer.sequence)
			.execute();

		const replayed: number[] = [];
		applier = new JournalApplier({
			network: NETWORK,
			ingest: gatedIngest().ingest,
			applyBurn: async (payload) => {
				replayed.push(payload.burn_block_height);
				return { rewards: 0, slots: 0 };
			},
		});
		applier.start();
		await until(() => replayed.length > 0);
		await applier.whenIdle();

		expect(replayed).toEqual([5_000]);
		expect((await journalStatus(orphan.sequence)).status).toBe("processed");
		expect((await journalStatus(stale.sequence)).status).toBe("skipped");
	});
});

describe.skipIf(!HAS_DB)("live burn block apply", () => {
	const db = HAS_DB ? getSourceDb() : null;

	beforeEach(clean);
	afterEach(clean);

	async function clean() {
		if (!db) return;
		await db
			.deleteFrom("observer_journal")
			.where("network", "=", NETWORK)
			.execute();
	}

	async function burnReceipt(height: number, hash: string) {
		if (!db) throw new Error("missing db");
		const body = bodyFromText(
			JSON.stringify({ burn_block_height: height, burn_block_hash: hash }),
		);
		const appended = await appendObserverReceipt(db, {
			network: NETWORK,
			path: "/new_burn_block",
			source: null,
			body,
		});
		return {
			receipt: {
				sequence: appended.sequence,
				path: "/new_burn_block" as const,
				body: Buffer.from(body),
				rawBodySha256: "",
			},
			payload: {
				burn_block_height: height,
				burn_block_hash: hash,
			} as NewBurnBlockPayload,
		};
	}

	test("a live burn block waits for the apply lock before writing", async () => {
		if (!db) throw new Error("missing db");
		const { receipt, payload } = await burnReceipt(6_000, "0xlive");
		const applied: number[] = [];
		const holder = await db.connection().execute(async (conn) => {
			await sql`SELECT pg_advisory_lock(${OBSERVER_APPLY_LOCK_KEY})`.execute(
				conn,
			);
			const pending = applyBurnBlockUnderLock({
				db,
				network: NETWORK,
				receipt,
				payload,
				apply: async (burn) => {
					applied.push(burn.burn_block_height);
					return { rewards: 0, slots: 0 };
				},
			});
			const flag = settledFlag(pending);
			await Bun.sleep(150);
			const waitedWhileHeld = !flag.done && applied.length === 0;
			await sql`SELECT pg_advisory_unlock(${OBSERVER_APPLY_LOCK_KEY})`.execute(
				conn,
			);
			return { waitedWhileHeld, pending };
		});

		expect(holder.waitedWhileHeld).toBe(true);
		expect(await holder.pending).toEqual({ rewards: 0, slots: 0 });
		expect(applied).toEqual([6_000]);
	});

	test("a live burn block already rewritten by a later receipt is skipped, not applied", async () => {
		if (!db) throw new Error("missing db");
		const stale = await burnReceipt(6_100, "0xstale");
		const newer = await burnReceipt(6_100, "0xnewer");
		await db
			.updateTable("observer_journal")
			.set({ status: "processed", burn_block_height: 6_100 })
			.where("sequence", "=", newer.receipt.sequence)
			.execute();
		const applied: number[] = [];

		const result = await applyBurnBlockUnderLock({
			db,
			network: NETWORK,
			receipt: stale.receipt,
			payload: stale.payload,
			apply: async (burn) => {
				applied.push(burn.burn_block_height);
				return { rewards: 0, slots: 0 };
			},
		});

		expect(result).toBeNull();
		expect(applied).toEqual([]);
		expect((await journalStatus(stale.receipt.sequence)).status).toBe(
			"skipped",
		);
	});
});

describe.skipIf(!HAS_DB)("catch-up crash resume", () => {
	const PROGRESS_NETWORK = "catch-up-crash-test";

	async function clean() {
		const db = getSourceDb();
		await db
			.deleteFrom("observer_journal")
			.where("network", "=", NETWORK)
			.execute();
		await db.deleteFrom("vm_events").where("block_height", "=", H).execute();
		await db
			.deleteFrom("vm_events_archive")
			.where("block_height", "=", H)
			.execute();
		await db.deleteFrom("events").where("block_height", "=", H).execute();
		await db
			.deleteFrom("events_archive")
			.where("block_height", "=", H)
			.execute();
		await db.deleteFrom("transactions").where("block_height", "=", H).execute();
		await db
			.deleteFrom("transactions_archive")
			.where("block_height", "=", H)
			.execute();
		await db.deleteFrom("blocks").where("height", "=", H).execute();
		await db
			.deleteFrom("index_progress")
			.where("network", "=", PROGRESS_NETWORK)
			.execute();
	}

	beforeEach(clean);
	afterEach(clean);

	async function fixture(): Promise<NewBlockPayload> {
		const url = new URL(
			"../test/fixtures/observer/new_block.vm_events.all_types.json",
			import.meta.url,
		);
		const payload = (await Bun.file(url).json()) as NewBlockPayload;
		return { ...payload, block_height: H, block_hash: "0xcrash-resume" };
	}

	async function counts() {
		const db = getSourceDb();
		const one = async (table: "transactions" | "events" | "vm_events") =>
			Number(
				(
					await db
						.selectFrom(table)
						.select(db.fn.countAll().as("n"))
						.where("block_height", "=", H)
						.executeTakeFirstOrThrow()
				).n,
			);
		const blocks = await db
			.selectFrom("blocks")
			.select(db.fn.countAll().as("n"))
			.where("height", "=", H)
			.executeTakeFirstOrThrow();
		return {
			blocks: Number(blocks.n),
			transactions: await one("transactions"),
			events: await one("events"),
			vm_events: await one("vm_events"),
		};
	}

	async function resume(): Promise<void> {
		const applier = new JournalApplier({
			network: NETWORK,
			ingest: (payload) =>
				ingestNewBlock(payload, {
					network: PROGRESS_NETWORK,
					applyLockHeld: true,
				}),
		});
		applier.start();
		await applier.whenIdle();
		await applier.stop();
	}

	test("a crash after the apply committed but before the row was marked re-applies as a duplicate", async () => {
		const db = getSourceDb();
		const payload = await fixture();
		const receipt = await appendObserverReceipt(db, {
			network: NETWORK,
			path: "/new_block",
			source: "stacks-node",
			body: bodyFromText(JSON.stringify(payload)),
		});
		// The applier got this far, then the process died.
		await ingestNewBlock(payload, { network: PROGRESS_NETWORK });
		const before = await counts();
		expect(before).toEqual({
			blocks: 1,
			transactions: 1,
			events: 1,
			vm_events: 5,
		});

		await resume();

		expect(await counts()).toEqual(before);
		const row = await journalStatus(receipt.sequence);
		expect(row.status).toBe("processed");
		expect((row.result as IngestResult).status).toBe("duplicate");
	});

	test("a crash before the apply committed applies the journaled block on restart", async () => {
		const db = getSourceDb();
		const receipt = await appendObserverReceipt(db, {
			network: NETWORK,
			path: "/new_block",
			source: "stacks-node",
			body: bodyFromText(JSON.stringify(await fixture())),
		});

		await resume();

		expect(await counts()).toEqual({
			blocks: 1,
			transactions: 1,
			events: 1,
			vm_events: 5,
		});
		const row = await journalStatus(receipt.sequence);
		expect(row.status).toBe("processed");
		expect((row.result as IngestResult).status).toBe("ok");
	});
});
