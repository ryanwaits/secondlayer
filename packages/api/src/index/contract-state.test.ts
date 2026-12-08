import {
	afterAll,
	afterEach,
	beforeEach,
	describe,
	expect,
	test,
} from "bun:test";
import {
	type Database,
	getRawClient,
	getSourceDb,
	sql,
} from "@secondlayer/shared/db";
import { backfillStateWritePrincipals } from "@secondlayer/shared/state-write-principals";
import { Hono } from "hono";
import type { Transaction } from "kysely";
import { errorHandler } from "../middleware/error.ts";
import { createIndexRouter } from "../routes/index.ts";
import { INDEX_READ_SCOPE, type IndexTokenStore } from "./auth.ts";
import {
	type ContractStateReader,
	type IndexContractStateRow,
	type ReadContractStateParams,
	contractStateQuery,
	decodeContractStateCursor,
	encodeContractStateCursor,
	getContractStateResponse,
	readContractState,
} from "./contract-state.ts";
import type { IndexTip } from "./tip.ts";

const HAS_DB = !!process.env.DATABASE_URL;
const H = 990_601;
const TIP: IndexTip = {
	block_height: H + 10,
	finalized_height: H + 3,
	lag_seconds: 1,
};
const VAULT = "SP102V8P0F7JX67ARQ77WEA3D3CFB5XW39REDT0AM.amm_vault";
const LOOKALIKE = "SP102V8P0F7JX67ARQ77WEA3D3CFB5XW39REDT0AM.ammXvault";

function row(key: string, block_height = H): IndexContractStateRow {
	return { key, block_height, ordinal: 0, tx_index: 0, value_hex: "3031" };
}

describe("contract state cursor", () => {
	test("a key round-trips through the cursor", () => {
		const key = `vm::${VAULT}::0::stakers::0516`;
		expect(decodeContractStateCursor(encodeContractStateCursor(key))).toBe(key);
	});

	test("a cursor that is not base64url of a key is refused", () => {
		for (const bad of ["", "not base64!", "a+b/"]) {
			expect(() => decodeContractStateCursor(bad)).toThrow(
				"cursor must be a next_cursor from /v1/index/state",
			);
		}
	});
});

describe("contract state response", () => {
	const q = (s: string) => new URLSearchParams(s);

	test("defaults at_height to the source tip and pages by the last key", async () => {
		let seen: ReadContractStateParams | undefined;
		const response = await getContractStateResponse({
			query: q(`contract_id=${VAULT}&limit=2`),
			tip: { ...TIP, source_block_height: TIP.block_height + 5 },
			readContractState: async (p) => {
				seen = p;
				return [row("vm::a"), row("vm::b")];
			},
		});
		expect(seen?.atHeight).toBe(TIP.block_height + 5);
		expect(seen?.contractId).toBe(VAULT);
		expect(response.at_height).toBe(TIP.block_height + 5);
		expect(response.tip.block_height).toBe(TIP.block_height + 5);
		expect(response.next_cursor).toBe(encodeContractStateCursor("vm::b"));
	});

	test("a short page ends the snapshot", async () => {
		const response = await getContractStateResponse({
			query: q(`contract_id=${VAULT}&limit=5`),
			tip: TIP,
			readContractState: async () => [row("vm::a")],
		});
		expect(response.next_cursor).toBeNull();
	});

	test("a cursor reaches the reader as the key to resume after", async () => {
		let seen: ReadContractStateParams | undefined;
		await getContractStateResponse({
			query: q(
				`contract_id=${VAULT}&at_height=${H}&cursor=${encodeContractStateCursor("vm::b")}`,
			),
			tip: TIP,
			readContractState: async (p) => {
				seen = p;
				return [];
			},
		});
		expect(seen?.afterKey).toBe("vm::b");
		expect(seen?.atHeight).toBe(H);
	});

	test("contract_id is required and at_height cannot pass the tip", async () => {
		const read: ContractStateReader = async () => [];
		await expect(
			getContractStateResponse({
				query: q(""),
				tip: TIP,
				readContractState: read,
			}),
		).rejects.toThrow("contract_id is required");
		await expect(
			getContractStateResponse({
				query: q(`contract_id=${VAULT}&at_height=${TIP.block_height + 1}`),
				tip: TIP,
				readContractState: read,
			}),
		).rejects.toThrow("at_height must be at or below the tip");
	});
});

const FIXTURE_KEY = "sk-sl_contract_state_internal_fixture";
const FIXTURE_TOKENS: IndexTokenStore = new Map([
	[
		FIXTURE_KEY,
		{
			tenant_id: "tenant_contract_state_internal_fixture",
			tier: "internal",
			scopes: [INDEX_READ_SCOPE],
		},
	],
]);

describe("GET /v1/index/state", () => {
	let prevMode: string | undefined;
	beforeEach(() => {
		prevMode = process.env.INSTANCE_MODE;
		process.env.INSTANCE_MODE = "oss";
	});
	afterEach(() => {
		if (prevMode === undefined) delete process.env.INSTANCE_MODE;
		else process.env.INSTANCE_MODE = prevMode;
	});

	function app(readContractState: ContractStateReader) {
		const a = new Hono();
		a.onError(errorHandler);
		a.route(
			"/v1/index",
			createIndexRouter({
				tokens: FIXTURE_TOKENS,
				getTip: () => TIP,
				readContractState,
			}),
		);
		return a;
	}

	const ONE_ROW: ContractStateReader = async () => [row(`vm::${VAULT}::1::x`)];

	test("serves the envelope with state, cursor, at_height and tip", async () => {
		const res = await app(ONE_ROW).request(
			`/v1/index/state?contract_id=${VAULT}`,
		);
		expect(res.status).toBe(200);
		const body = (await res.json()) as {
			state: IndexContractStateRow[];
			next_cursor: string | null;
			at_height: number;
			tip: IndexTip;
		};
		expect(body.state).toEqual([row(`vm::${VAULT}::1::x`)]);
		expect(body.next_cursor).toBeNull();
		expect(body.at_height).toBe(TIP.block_height);
		expect(body.tip.block_height).toBe(TIP.block_height);
	});

	test("a snapshot pinned at or below finality is cached immutable; the tip is not", async () => {
		const pinned = await app(ONE_ROW).request(
			`/v1/index/state?contract_id=${VAULT}&at_height=${TIP.finalized_height}`,
		);
		expect(pinned.headers.get("cache-control")).toContain("immutable");
		const live = await app(ONE_ROW).request(
			`/v1/index/state?contract_id=${VAULT}`,
		);
		expect(live.headers.get("cache-control")).not.toContain("immutable");
		const recent = await app(ONE_ROW).request(
			`/v1/index/state?contract_id=${VAULT}&at_height=${TIP.block_height}`,
		);
		expect(recent.headers.get("cache-control")).not.toContain("immutable");
	});

	test("unknown params, a missing contract_id, a bad cursor and a future at_height are refused", async () => {
		for (const query of [
			`contract_id=${VAULT}&from_height=1`,
			`contract_id=${VAULT}&block_height=1`,
			"at_height=1",
			`contract_id=${VAULT}&cursor=%2B%2B`,
			`contract_id=${VAULT}&at_height=${TIP.block_height + 1}`,
			`contract_id=${VAULT}&principal=SP1`,
			`contract_id=${VAULT}&tx_context=yes`,
		]) {
			const res = await app(ONE_ROW).request(`/v1/index/state?${query}`);
			expect(res.status, query).toBe(400);
		}
	});

	test("hosted reads need an account key", async () => {
		process.env.INSTANCE_MODE = "platform";
		const res = await app(ONE_ROW).request(
			`/v1/index/state?contract_id=${VAULT}`,
		);
		expect(res.status).toBe(401);
		const keyed = await app(ONE_ROW).request(
			`/v1/index/state?contract_id=${VAULT}`,
			{ headers: { authorization: `Bearer ${FIXTURE_KEY}` } },
		);
		expect(keyed.status).toBe(200);
	});
});

describe.skipIf(!HAS_DB)("contract state read", () => {
	const db = HAS_DB ? getSourceDb() : null;
	const HEIGHTS = [H, H + 1, H + 2, H + 3];
	const OWNER = "SP182A5TQC0E1BNPKKXQW5Y17ACJC0PNM007AKY4Q";
	const OWNER_MAP_KEY = "051650251757601c15d6d39f6fc2f8275324c05ab400";
	const OTHER_MAP_KEY = "0516982f3ec112a5f5928a5c96a914bd733793b896a5";

	async function cleanup(): Promise<void> {
		if (!db) return;
		await db
			.deleteFrom("state_write_principals")
			.where("block_height", "in", HEIGHTS)
			.execute();
		await db
			.deleteFrom("state_writes")
			.where("block_height", "in", HEIGHTS)
			.execute();
		await db
			.deleteFrom("transactions")
			.where("block_height", "in", HEIGHTS)
			.execute();
		await db.deleteFrom("blocks").where("height", "in", HEIGHTS).execute();
	}

	beforeEach(cleanup);
	afterAll(cleanup);

	async function seedBlocks(canonical: Record<number, boolean> = {}) {
		if (!db) throw new Error("missing db");
		await db
			.insertInto("blocks")
			.values(
				HEIGHTS.map((height) => ({
					height,
					hash: `0xcs-${height}`,
					parent_hash: "0xparent",
					burn_block_height: 1,
					timestamp: 1_700_000_000,
					canonical: canonical[height] ?? true,
				})),
			)
			.execute();
	}

	async function seedWrites(
		rows: Array<[number, number, string, string, number?]>,
	) {
		if (!db) throw new Error("missing db");
		await db
			.insertInto("state_writes")
			.values(
				rows.map(([block_height, ordinal, key, value, tx_index]) => ({
					block_height,
					ordinal,
					tx_index: tx_index ?? 0,
					key,
					value: Buffer.from(value, "utf8"),
				})),
			)
			.execute();
	}

	const read = (p: Partial<ReadContractStateParams> = {}) =>
		readContractState({
			contractId: VAULT,
			atHeight: H + 3,
			limit: 100,
			db: db ?? undefined,
			...p,
		});

	const mapKey = (name: string) => `vm::${VAULT}::0::${name}::0100`;
	const SOME_1 = "0a0100000000000000000000000000000001";
	const SOME_2 = "0a0100000000000000000000000000000002";
	const DELETED = "09";

	test("set then set keeps the latest value", async () => {
		await seedBlocks();
		await seedWrites([
			[H, 0, mapKey("a"), SOME_1],
			[H + 1, 0, mapKey("a"), SOME_2],
		]);
		const state = await read();
		expect(state).toEqual([
			{
				key: mapKey("a"),
				block_height: H + 1,
				ordinal: 0,
				tx_index: 0,
				value_hex: Buffer.from(SOME_2, "utf8").toString("hex"),
			},
		]);
	});

	test("the later ordinal wins inside one block", async () => {
		await seedBlocks();
		await seedWrites([
			[H, 0, mapKey("a"), SOME_1],
			[H, 1, mapKey("a"), SOME_2],
		]);
		expect((await read()).map((r) => r.ordinal)).toEqual([1]);
	});

	test("set then delete omits the key", async () => {
		await seedBlocks();
		await seedWrites([
			[H, 0, mapKey("a"), SOME_1],
			[H + 1, 0, mapKey("a"), DELETED],
			[H, 1, mapKey("b"), SOME_1],
		]);
		expect((await read()).map((r) => r.key)).toEqual([mapKey("b")]);
	});

	test("set, delete, set brings the key back", async () => {
		await seedBlocks();
		await seedWrites([
			[H, 0, mapKey("a"), SOME_1],
			[H + 1, 0, mapKey("a"), DELETED],
			[H + 2, 0, mapKey("a"), SOME_2],
		]);
		const state = await read();
		expect(state.map((r) => [r.key, r.block_height])).toEqual([
			[mapKey("a"), H + 2],
		]);
	});

	test("a data var holding none is state, not a delete", async () => {
		await seedBlocks();
		await seedWrites([[H, 0, `vm::${VAULT}::1::owner`, DELETED]]);
		expect((await read()).map((r) => r.key)).toEqual([
			`vm::${VAULT}::1::owner`,
		]);
	});

	test("at_height between writes returns the older value", async () => {
		await seedBlocks();
		await seedWrites([
			[H, 0, mapKey("a"), SOME_1],
			[H + 2, 0, mapKey("a"), SOME_2],
			[H + 2, 1, mapKey("b"), SOME_1],
			[H + 1, 0, mapKey("c"), SOME_1],
			[H + 2, 2, mapKey("c"), DELETED],
		]);
		const state = await read({ atHeight: H + 1 });
		expect(state.map((r) => [r.key, r.block_height])).toEqual([
			[mapKey("a"), H],
			[mapKey("c"), H + 1],
		]);
	});

	test("writes of a non-canonical block are ignored", async () => {
		await seedBlocks({ [H + 1]: false });
		await seedWrites([
			[H, 0, mapKey("a"), SOME_1],
			[H + 1, 0, mapKey("a"), DELETED],
			[H + 1, 1, mapKey("b"), SOME_1],
		]);
		const state = await read();
		expect(state.map((r) => [r.key, r.block_height])).toEqual([
			[mapKey("a"), H],
		]);
	});

	test("only the contract's own keys, never a LIKE lookalike or another plane", async () => {
		await seedBlocks();
		await seedWrites([
			[H, 0, mapKey("a"), SOME_1],
			[H, 1, `vm::${LOOKALIKE}::0::a::0100`, SOME_1],
			[H, 2, `vm-account::${OWNER}::19`, "01"],
			[H, 3, `vm::${VAULT}`, "01"],
		]);
		expect((await read()).map((r) => r.key)).toEqual([mapKey("a")]);
	});

	test("a cursor resumes after a key, and a delete does not shorten a page", async () => {
		await seedBlocks();
		await seedWrites([
			[H, 0, mapKey("a"), SOME_1],
			[H, 1, mapKey("b"), SOME_1],
			[H + 1, 0, mapKey("b"), DELETED],
			[H, 2, mapKey("c"), SOME_1],
			[H, 3, mapKey("d"), SOME_1],
		]);
		const first = await read({ limit: 2 });
		expect(first.map((r) => r.key)).toEqual([mapKey("a"), mapKey("c")]);
		const second = await read({ limit: 2, afterKey: mapKey("c") });
		expect(second.map((r) => r.key)).toEqual([mapKey("d")]);
		const response = await getContractStateResponse({
			query: new URLSearchParams(
				`contract_id=${VAULT}&limit=2&cursor=${encodeContractStateCursor(mapKey("a"))}`,
			),
			tip: { ...TIP, block_height: H + 3 },
			readContractState: (p) =>
				readContractState({ ...p, db: db ?? undefined }),
		});
		expect(response.state.map((r) => r.key)).toEqual([
			mapKey("c"),
			mapKey("d"),
		]);
		expect(response.next_cursor).toBe(encodeContractStateCursor(mapKey("d")));
	});

	test("tx_context joins the writing tx", async () => {
		if (!db) throw new Error("missing db");
		await seedBlocks();
		await db
			.insertInto("transactions")
			.values({
				tx_id: "0xcs-tx-1",
				block_height: H,
				tx_index: 1,
				type: "contract_call",
				sender: OWNER,
				status: "success",
				contract_id: VAULT,
				function_name: "stake",
				raw_tx: "0x00",
			})
			.execute();
		await seedWrites([[H, 0, mapKey("a"), SOME_1, 1]]);
		const [first] = await read({ txContext: true });
		expect(first?.tx_id).toBe("0xcs-tx-1");
		expect(first?.tx_function_name).toBe("stake");
		expect(Object.keys((await read())[0] ?? {})).not.toContain("tx_id");
	});

	test("principal returns only that principal's keys, latest value, deletes omitted", async () => {
		await seedBlocks();
		await seedWrites([
			[H, 0, `vm::${VAULT}::0::stakers::${OWNER_MAP_KEY}`, SOME_1],
			[H + 1, 0, `vm::${VAULT}::0::stakers::${OWNER_MAP_KEY}`, SOME_2],
			[H, 1, `vm::${VAULT}::0::loans::${OWNER_MAP_KEY}`, SOME_1],
			[H + 2, 0, `vm::${VAULT}::0::loans::${OWNER_MAP_KEY}`, DELETED],
			[H, 2, `vm::${VAULT}::0::stakers::${OTHER_MAP_KEY}`, SOME_1],
			[H, 3, `vm::${LOOKALIKE}::0::stakers::${OWNER_MAP_KEY}`, SOME_1],
			[H, 4, `vm::${VAULT}::1::total`, "01"],
		]);
		await backfillStateWritePrincipals(getRawClient("source"), H, H + 3);

		const state = await read({ principal: OWNER });
		expect(state.map((r) => [r.key, r.block_height])).toEqual([
			[`vm::${VAULT}::0::stakers::${OWNER_MAP_KEY}`, H + 1],
		]);
		const before = await read({ principal: OWNER, atHeight: H + 1 });
		expect(before.map((r) => r.key)).toEqual([
			`vm::${VAULT}::0::loans::${OWNER_MAP_KEY}`,
			`vm::${VAULT}::0::stakers::${OWNER_MAP_KEY}`,
		]);
		const resumed = await read({
			principal: OWNER,
			atHeight: H + 1,
			afterKey: `vm::${VAULT}::0::loans::${OWNER_MAP_KEY}`,
		});
		expect(resumed.map((r) => r.key)).toEqual([
			`vm::${VAULT}::0::stakers::${OWNER_MAP_KEY}`,
		]);
	});

	const ROLLBACK = new Error("rollback explain fixture");
	const SPREAD_FROM = 7_100_000;

	async function inRollback(
		fn: (trx: Transaction<Database>) => Promise<void>,
	): Promise<void> {
		if (!db) throw new Error("missing db");
		await db
			.transaction()
			.execute(async (trx) => {
				await sql`
					INSERT INTO blocks (height, hash, parent_hash, burn_block_height, timestamp, canonical)
					SELECT h, '0xcs-spread-' || h, '0xparent', 1, 1700000000, true
					FROM generate_series(${SPREAD_FROM}::bigint, ${SPREAD_FROM + 499}::bigint) h
				`.execute(trx);
				await fn(trx);
				throw ROLLBACK;
			})
			.catch((error) => {
				if (error !== ROLLBACK) throw error;
			});
	}

	async function explain(
		params: Omit<ReadContractStateParams, "db">,
	): Promise<string> {
		let plan = "";
		await inRollback(async (trx) => {
			await sql`
				INSERT INTO state_writes (block_height, ordinal, tx_index, key, value)
				SELECT ${SPREAD_FROM}::bigint + i / 40, i % 40, 0,
					'vm::SPX' || (i % 200) || '.c::0::m::' || i, '\x3031'::bytea
				FROM generate_series(0, 19999) i
			`.execute(trx);
			await sql`
				INSERT INTO state_write_principals (principal, contract_id, block_height, ordinal)
				SELECT 'SPP' || (i % 500), 'SPX' || (i % 200) || '.c', ${SPREAD_FROM}::bigint + i / 40, i % 40
				FROM generate_series(0, 19999) i
			`.execute(trx);
			await sql`ANALYZE blocks, state_writes, state_write_principals`.execute(
				trx,
			);
			await sql`SET LOCAL enable_seqscan = off`.execute(trx);
			const { rows } = await sql<{
				"QUERY PLAN": string;
			}>`EXPLAIN ${contractStateQuery(params)}`.execute(trx);
			plan = rows.map((r) => r["QUERY PLAN"]).join("\n");
		});
		return plan;
	}

	test("the contract path reads through the per-key index without sorting", async () => {
		const plan = await explain({
			contractId: "SPX7.c",
			atHeight: SPREAD_FROM + 499,
			limit: 100,
			afterKey: "vm::SPX7.c::0::m::7",
		});
		expect(plan).toMatch(
			/Index (Only )?Scan using state_writes_contract_key_idx on state_writes/,
		);
		expect(plan).toContain("Recursive Union");
	});

	test("a long history of one key reads one row per key", async () => {
		const contractId = "SPLONG.c";
		const hot = `vm::${contractId}::0::m::hot`;
		let plan = "";
		let rows: { key: string; block_height: number; value_hex: string }[] = [];
		await inRollback(async (trx) => {
			await sql`
				INSERT INTO state_writes (block_height, ordinal, tx_index, key, value)
				SELECT ${SPREAD_FROM}::bigint + i / 40, i % 40, 0, ${hot}, decode(lpad(to_hex(i % 256), 2, '0'), 'hex')
				FROM generate_series(0, 4999) i
			`.execute(trx);
			await sql`
				INSERT INTO state_writes (block_height, ordinal, tx_index, key, value)
				SELECT ${SPREAD_FROM}::bigint, 100 + k, 0, ${`vm::${contractId}::0::m::k`} || k, '\x3031'::bytea
				FROM generate_series(1, 3) k
			`.execute(trx);
			await sql`
				INSERT INTO state_writes (block_height, ordinal, tx_index, key, value)
				SELECT ${SPREAD_FROM}::bigint + i, 200, 0, 'vm::SPOTHER' || (i % 50) || '.c::0::m::' || i, '\x3031'::bytea
				FROM generate_series(0, 399) i
			`.execute(trx);
			await sql`ANALYZE blocks, state_writes`.execute(trx);
			await sql`SET LOCAL enable_seqscan = off`.execute(trx);
			const base = {
				contractId,
				atHeight: SPREAD_FROM + 499,
				txContext: false,
			};
			rows = (await contractStateQuery({ ...base, limit: 100 }).execute(trx))
				.rows as typeof rows;
			const analyzed = await sql<{
				"QUERY PLAN": string;
			}>`EXPLAIN (ANALYZE, FORMAT TEXT) ${contractStateQuery({ ...base, limit: 2 })}`.execute(
				trx,
			);
			plan = analyzed.rows.map((r) => r["QUERY PLAN"]).join("\n");
		});
		expect(rows).toHaveLength(4);
		const latest = rows.find((r) => r.key === hot);
		expect(Number(latest?.block_height)).toBe(SPREAD_FROM + 124);
		expect(latest?.value_hex).toBe((4999 % 256).toString(16).padStart(2, "0"));
		expect(plan).toContain("state_writes_contract_key_idx");
		expect(plan).toMatch(/Recursive Union .*actual time=\S+ rows=2 loops=1/);
	});

	test("at_height below a key's first write omits that key", async () => {
		await seedBlocks();
		await seedWrites([
			[H, 0, `vm::${VAULT}::0::stakers::early`, SOME_1],
			[H + 2, 0, `vm::${VAULT}::0::stakers::late`, SOME_1],
		]);
		const state = await read({ atHeight: H + 1 });
		expect(state.map((r) => r.key)).toEqual([
			`vm::${VAULT}::0::stakers::early`,
		]);
	});

	test("the principal path drives from the principal index, never the contract index", async () => {
		const plan = await explain({
			contractId: "SPX7.c",
			principal: "SPP7",
			atHeight: SPREAD_FROM + 499,
			limit: 100,
			txContext: true,
		});
		expect(plan).toMatch(
			/Index (Only )?Scan using state_write_principals_pkey on state_write_principals p/,
		);
		expect(plan).toMatch(
			/Index Cond: \(\(principal = .*\) AND \(contract_id = .*\) AND \(block_height <= .*\)\)/,
		);
		expect(plan).not.toContain("state_writes_contract_height_idx");
		expect(plan.indexOf("state_write_principals_pkey")).toBeLessThan(
			plan.indexOf("state_writes_pkey"),
		);
		expect(plan).toMatch(
			/Index Scan using state_writes_pkey on state_writes s .*\n\s+Index Cond: \(\(block_height = p\.block_height\) AND \(ordinal = p\.ordinal\)\)/,
		);
	});
});
