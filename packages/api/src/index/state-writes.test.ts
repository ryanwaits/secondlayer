import {
	afterAll,
	afterEach,
	beforeEach,
	describe,
	expect,
	test,
} from "bun:test";
import { getRawClient, getSourceDb, sql } from "@secondlayer/shared/db";
import {
	insertChainReorg,
	readChainReorgsForRange,
} from "@secondlayer/shared/db/queries/chain-reorgs";
import { backfillStateWritePrincipals } from "@secondlayer/shared/state-write-principals";
import { Hono } from "hono";
import type { RawBuilder } from "kysely";
import { errorHandler } from "../middleware/error.ts";
import { createIndexRouter } from "../routes/index.ts";
import { INDEX_READ_SCOPE, type IndexTokenStore } from "./auth.ts";
import {
	type IndexStateWrite,
	type ReadStateWritesParams,
	type StateWritesReader,
	getStateWritesResponse,
	readBlockStateWrites,
	readStateWrites,
	resolveStateWritesQuery,
	stateWritesQuery,
} from "./state-writes.ts";
import type { IndexTip } from "./tip.ts";

const HAS_DB = !!process.env.DATABASE_URL;
const H = 990_401;
const TIP: IndexTip = {
	block_height: H + 1,
	finalized_height: H - 6,
	lag_seconds: 1,
};

function write(
	block_height: number,
	ordinal: number,
	tx_index: number | null = 0,
): IndexStateWrite {
	return {
		cursor: `${block_height}:${ordinal}`,
		block_height,
		ordinal,
		tx_index,
		key: `vm::SP.store::1::k${ordinal}`,
		value_hex: "0100",
	};
}

describe("state-writes query", () => {
	const q = (s: string) => new URLSearchParams(s);

	test("block_height reads exactly one block", () => {
		const resolved = resolveStateWritesQuery(q("block_height=100&limit=5"));
		expect(resolved.get("from_height")).toBe("100");
		expect(resolved.get("to_height")).toBe("100");
		expect(resolved.get("limit")).toBe("5");
		expect(resolved.has("block_height")).toBe(false);
	});

	test("block_height with a cursor at that height resumes inside the block", () => {
		const resolved = resolveStateWritesQuery(
			q("block_height=100&cursor=100:7"),
		);
		expect(resolved.get("to_height")).toBe("100");
		expect(resolved.has("from_height")).toBe(false);
		expect(resolved.get("cursor")).toBe("100:7");
	});

	test("block_height refuses a cursor at another height", () => {
		expect(() =>
			resolveStateWritesQuery(q("block_height=100&cursor=99:7")),
		).toThrow("cursor must sit at block_height");
	});

	test("block_height refuses an explicit window", () => {
		expect(() =>
			resolveStateWritesQuery(q("block_height=100&from_height=90")),
		).toThrow("mutually exclusive");
		expect(() =>
			resolveStateWritesQuery(q("block_height=100&to_height=120")),
		).toThrow("mutually exclusive");
	});

	test("block_height must be a non-negative integer", () => {
		expect(() => resolveStateWritesQuery(q("block_height=-1"))).toThrow(
			"block_height must be a non-negative integer",
		);
	});
});

describe("state-writes response", () => {
	test("reads the source tip, not the decoded tip", async () => {
		let seen: ReadStateWritesParams | undefined;
		const response = await getStateWritesResponse({
			query: new URLSearchParams("from_height=0"),
			tip: { ...TIP, block_height: 50, source_block_height: 60 },
			readStateWrites: async (params) => {
				seen = params;
				return { state_writes: [], next_cursor: null };
			},
		});
		expect(seen?.toHeight).toBe(60);
		expect(response.tip.block_height).toBe(60);
	});

	test("a resumed empty page still reports a reorg of the checkpoint height", async () => {
		const response = await getStateWritesResponse({
			query: new URLSearchParams("cursor=100:5"),
			tip: { ...TIP, block_height: 110 },
			readStateWrites: async () => ({ state_writes: [], next_cursor: null }),
			readReorgs: async (range) =>
				range.from.block_height <= 100 && range.to.block_height >= 100
					? [
							{
								id: "orphaned-writes",
								detected_at: "2026-10-07T00:00:00Z",
								fork_point_height: 100,
								old_index_block_hash: "0xold",
								new_index_block_hash: "0xnew",
								orphaned_range: { from: "100:0", to: "100:0" },
								new_canonical_tip: "100:0",
							},
						]
					: [],
		});
		expect(response.state_writes).toEqual([]);
		expect(response.reorgs.map((r) => r.id)).toEqual(["orphaned-writes"]);
	});
});

// First-party fixture: the repo's own seed strings never authenticate on platform.
const FIXTURE_KEY = "sk-sl_state_writes_internal_fixture";
const FIXTURE_TOKENS: IndexTokenStore = new Map([
	[
		FIXTURE_KEY,
		{
			tenant_id: "tenant_state_writes_internal_fixture",
			tier: "internal",
			scopes: [INDEX_READ_SCOPE],
		},
	],
]);

describe("GET /v1/index/state-writes", () => {
	let prevMode: string | undefined;
	beforeEach(() => {
		prevMode = process.env.INSTANCE_MODE;
	});
	afterEach(() => {
		if (prevMode === undefined) delete process.env.INSTANCE_MODE;
		else process.env.INSTANCE_MODE = prevMode;
	});

	function app(readStateWrites: StateWritesReader) {
		const a = new Hono();
		a.onError(errorHandler);
		a.route(
			"/v1/index",
			createIndexRouter({
				tokens: FIXTURE_TOKENS,
				getTip: () => TIP,
				readStateWrites,
				readReorgs: async () => [],
			}),
		);
		return a;
	}

	const ONE_PAGE: StateWritesReader = async () => ({
		state_writes: [write(H, 0), write(H, 1, null)],
		next_cursor: `${H}:1`,
	});

	test("serves the envelope with rows, cursor, tip and reorgs", async () => {
		process.env.INSTANCE_MODE = "oss";
		const res = await app(ONE_PAGE).request(
			`/v1/index/state-writes?block_height=${H}`,
		);
		expect(res.status).toBe(200);
		const body = (await res.json()) as {
			state_writes: IndexStateWrite[];
			next_cursor: string;
			tip: IndexTip;
			reorgs: unknown[];
		};
		expect(body.state_writes).toEqual([write(H, 0), write(H, 1, null)]);
		expect(body.next_cursor).toBe(`${H}:1`);
		expect(body.tip.block_height).toBe(TIP.block_height);
		expect(body.reorgs).toEqual([]);
	});

	test("a finalized block is cached immutable", async () => {
		process.env.INSTANCE_MODE = "oss";
		const res = await app(ONE_PAGE).request(
			`/v1/index/state-writes?block_height=${TIP.finalized_height}`,
		);
		expect(res.headers.get("cache-control")).toContain("immutable");
		const tip = await app(ONE_PAGE).request(
			`/v1/index/state-writes?block_height=${TIP.block_height}`,
		);
		expect(tip.headers.get("cache-control")).not.toContain("immutable");
	});

	test("unknown params are refused", async () => {
		process.env.INSTANCE_MODE = "oss";
		const res = await app(ONE_PAGE).request(
			"/v1/index/state-writes?event_type=map_set",
		);
		expect(res.status).toBe(400);
	});

	test("contract_id and tx_context reach the reader; malformed values are refused", async () => {
		process.env.INSTANCE_MODE = "oss";
		let seen: ReadStateWritesParams | undefined;
		const res = await app(async (p) => {
			seen = p;
			return { state_writes: [], next_cursor: null };
		}).request(
			`/v1/index/state-writes?block_height=${H}&contract_id=SP000000000000000000002Q6VF78.pox-4&tx_context=true`,
		);
		expect(res.status).toBe(200);
		expect(seen?.contractId).toBe("SP000000000000000000002Q6VF78.pox-4");
		expect(seen?.txContext).toBe(true);
		for (const bad of [
			"contract_id=SP000000000000000000002Q6VF78",
			"contract_id=SP000000000000000000002Q6VF78.pox-*",
			"contract_id=SP1.a,SP2.b",
			"tx_context=yes",
		]) {
			const refused = await app(ONE_PAGE).request(
				`/v1/index/state-writes?block_height=${H}&${bad}`,
			);
			expect(refused.status).toBe(400);
		}
	});

	test("principal reaches the reader with contract_id; a bad principal or a missing contract_id is refused", async () => {
		process.env.INSTANCE_MODE = "oss";
		let seen: ReadStateWritesParams | undefined;
		const res = await app(async (p) => {
			seen = p;
			return { state_writes: [], next_cursor: null };
		}).request(
			`/v1/index/state-writes?block_height=${H}&contract_id=SP000000000000000000002Q6VF78.pox-4&principal=SP2C2YFP12AJZB4MABJBAJ55XECVS7E4PMMZ89YZR.arkadiko-token`,
		);
		expect(res.status).toBe(200);
		expect(seen?.contractId).toBe("SP000000000000000000002Q6VF78.pox-4");
		expect(seen?.principal).toBe(
			"SP2C2YFP12AJZB4MABJBAJ55XECVS7E4PMMZ89YZR.arkadiko-token",
		);
		for (const [query, message] of [
			[
				"contract_id=SP000000000000000000002Q6VF78.pox-4&principal=SP1",
				"principal must be one Stacks address or contract principal",
			],
			[
				"contract_id=SP000000000000000000002Q6VF78.pox-4&principal=SP2C2YFP12AJZB4MABJBAJ55XECVS7E4PMMZ89YZR.a.b",
				"principal must be one Stacks address or contract principal",
			],
			[
				"principal=SP2C2YFP12AJZB4MABJBAJ55XECVS7E4PMMZ89YZR",
				"principal needs contract_id",
			],
		]) {
			const refused = await app(ONE_PAGE).request(
				`/v1/index/state-writes?block_height=${H}&${query}`,
			);
			expect(refused.status).toBe(400);
			expect(JSON.stringify(await refused.json())).toContain(message);
		}
	});

	test("hosted reads need an account key", async () => {
		process.env.INSTANCE_MODE = "platform";
		const res = await app(ONE_PAGE).request(
			`/v1/index/state-writes?block_height=${H}`,
		);
		expect(res.status).toBe(401);
		const keyed = await app(ONE_PAGE).request(
			`/v1/index/state-writes?block_height=${H}`,
			{ headers: { authorization: `Bearer ${FIXTURE_KEY}` } },
		);
		expect(keyed.status).toBe(200);
	});
});

describe.skipIf(!HAS_DB)("state_writes read", () => {
	const db = HAS_DB ? getSourceDb() : null;
	const HEIGHTS = [H, H + 1, H + 2];

	async function cleanup(): Promise<void> {
		if (!db) return;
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
	// Leave no canonical block behind: other suites assert the DB tip.
	afterAll(cleanup);

	async function seedBlocks(canonical: Record<number, boolean> = {}) {
		if (!db) throw new Error("missing db");
		await db
			.insertInto("blocks")
			.values(
				HEIGHTS.map((height) => ({
					height,
					hash: `0xsw-${height}`,
					parent_hash: "0xparent",
					burn_block_height: 1,
					timestamp: 1_700_000_000,
					canonical: canonical[height] ?? true,
				})),
			)
			.execute();
	}

	async function seedWrites(rows: Array<[number, number, number | null]>) {
		if (!db) throw new Error("missing db");
		await db
			.insertInto("state_writes")
			.values(
				rows.map(([block_height, ordinal, tx_index]) => ({
					block_height,
					ordinal,
					tx_index,
					key: `vm::SP.store::1::k${ordinal}`,
					value: Buffer.from("0100", "hex"),
				})),
			)
			.execute();
	}

	const read = (p: Partial<ReadStateWritesParams> = {}) =>
		readStateWrites({
			fromHeight: H,
			toHeight: H + 2,
			limit: 100,
			db: db ?? undefined,
			...p,
		});

	test("an empty table yields an empty page", async () => {
		await seedBlocks();
		const page = await read();
		expect(page.state_writes).toEqual([]);
		expect(page.next_cursor).toBeNull();
	});

	test("rows come back in (block_height, ordinal) order, whatever the insert order", async () => {
		await seedBlocks();
		await seedWrites([
			[H + 1, 1, 2],
			[H, 2, null],
			[H + 1, 0, 0],
			[H, 0, 0],
			[H, 1, 1],
		]);
		const page = await read();
		expect(page.state_writes.map((r) => r.cursor)).toEqual([
			`${H}:0`,
			`${H}:1`,
			`${H}:2`,
			`${H + 1}:0`,
			`${H + 1}:1`,
		]);
		expect(page.state_writes[2]).toEqual({
			cursor: `${H}:2`,
			block_height: H,
			ordinal: 2,
			tx_index: null,
			key: "vm::SP.store::1::k2",
			value_hex: "0100",
		});
	});

	test("a cursor resumes after the last row, across heights", async () => {
		await seedBlocks();
		await seedWrites([
			[H, 0, 0],
			[H, 1, 0],
			[H + 1, 0, 0],
			[H + 2, 0, 0],
		]);
		const first = await read({ limit: 2 });
		expect(first.state_writes.map((r) => r.cursor)).toEqual([
			`${H}:0`,
			`${H}:1`,
		]);
		expect(first.next_cursor).toBe(`${H}:1`);
		const second = await read({
			limit: 2,
			after: { block_height: H, event_index: 1 },
		});
		expect(second.state_writes.map((r) => r.cursor)).toEqual([
			`${H + 1}:0`,
			`${H + 2}:0`,
		]);
		const last = await read({
			limit: 2,
			after: { block_height: H + 2, event_index: 0 },
		});
		expect(last.state_writes).toEqual([]);
		expect(last.next_cursor).toBeNull();
	});

	test("block_height through the response reads only that block", async () => {
		await seedBlocks();
		await seedWrites([
			[H, 0, 0],
			[H + 1, 0, 0],
			[H + 1, 1, 0],
			[H + 2, 0, 0],
		]);
		const response = await getStateWritesResponse({
			query: resolveStateWritesQuery(
				new URLSearchParams(`block_height=${H + 1}`),
			),
			tip: { ...TIP, block_height: H + 2 },
			readStateWrites: (p) => readStateWrites({ ...p, db: db ?? undefined }),
			readReorgs: async () => [],
		});
		expect(response.state_writes.map((r) => r.cursor)).toEqual([
			`${H + 1}:0`,
			`${H + 1}:1`,
		]);
	});

	test("writes of a non-canonical block never reach a page", async () => {
		await seedBlocks({ [H + 1]: false });
		await seedWrites([
			[H, 0, 0],
			[H + 1, 0, 0],
			[H + 2, 0, 0],
		]);
		const page = await read();
		expect(page.state_writes.map((r) => r.block_height)).toEqual([H, H + 2]);
	});

	test("a resumed page reports a reorg recorded against a lower classic ordinal", async () => {
		await seedBlocks();
		if (!db) throw new Error("missing db");
		const reorg = await insertChainReorg({
			db,
			forkPointHeight: H,
			oldIndexBlockHash: "0xsw-orphan",
			newIndexBlockHash: `0xsw-${H}`,
			orphanedFrom: { block_height: H, event_index: 0 },
			orphanedTo: { block_height: H, event_index: 0 },
			newCanonicalTip: { block_height: H, event_index: 0 },
		});
		try {
			const response = await getStateWritesResponse({
				query: new URLSearchParams(`cursor=${H}:5`),
				tip: { ...TIP, block_height: H + 2 },
				readStateWrites: (p) => readStateWrites({ ...p, db }),
				readReorgs: (range) => readChainReorgsForRange({ ...range, db }),
			});
			expect(response.state_writes).toEqual([]);
			expect(response.reorgs.map((r) => r.id)).toContain(reorg.id);
		} finally {
			await db.deleteFrom("chain_reorgs").where("id", "=", reorg.id).execute();
		}
	});

	const VAULT = "SP102V8P0F7JX67ARQ77WEA3D3CFB5XW39REDT0AM.amm_vault";
	// `_` is a LIKE wildcard: a LIKE filter on VAULT would match this one too.
	const LOOKALIKE = "SP102V8P0F7JX67ARQ77WEA3D3CFB5XW39REDT0AM.ammXvault";

	const ROLLBACK = new Error("rollback explain fixture");
	const SPREAD_FROM = 7_100_000;
	const SPREAD_OWNER = "SP182A5TQC0E1BNPKKXQW5Y17ACJC0PNM007AKY4Q";

	async function explain(query: RawBuilder<unknown>): Promise<string> {
		if (!db) throw new Error("missing db");
		let plan = "";
		await db
			.transaction()
			.execute(async (trx) => {
				await sql`
					INSERT INTO blocks (height, hash, parent_hash, burn_block_height, timestamp, canonical)
					SELECT h, '0xsw-spread-' || h, '0xparent', 1, 1700000000, true
					FROM generate_series(${SPREAD_FROM}::bigint, ${SPREAD_FROM + 499}::bigint) h
				`.execute(trx);
				await sql`
					INSERT INTO transactions (tx_id, block_height, tx_index, type, sender, status, contract_id, function_name, raw_tx)
					SELECT '0xsw-spread-tx-' || i, ${SPREAD_FROM}::bigint + i / 40, i % 40, 'contract_call',
						'SP000000000000000000002Q6VF78', 'success', ${VAULT}, 'swap', '0x00'
					FROM generate_series(0, 19999) i
				`.execute(trx);
				await sql`
					INSERT INTO state_writes (block_height, ordinal, tx_index, key, value)
					SELECT ${SPREAD_FROM}::bigint + i / 40, i % 40, i % 40,
						'vm::' || CASE WHEN i % 200 = 0 THEN ${VAULT} ELSE 'SPX' || (i % 200) || '.c' END || '::0::m::' || i,
						'\x3031'::bytea
					FROM generate_series(0, 19999) i
				`.execute(trx);
				await sql`
					INSERT INTO state_write_principals (principal, contract_id, block_height, ordinal)
					SELECT CASE WHEN i % 200 = 0 AND i % 400 = 0 THEN ${SPREAD_OWNER} ELSE 'SPP' || (i % 500) END,
						CASE WHEN i % 200 = 0 THEN ${VAULT} ELSE 'SPX' || (i % 200) || '.c' END,
						${SPREAD_FROM}::bigint + i / 40, i % 40
					FROM generate_series(0, 19999) i
				`.execute(trx);
				await sql`ANALYZE blocks, transactions, state_writes, state_write_principals`.execute(
					trx,
				);
				await sql`SET LOCAL enable_seqscan = off`.execute(trx);
				const { rows } = await sql<{
					"QUERY PLAN": string;
				}>`EXPLAIN ${query}`.execute(trx);
				plan = rows.map((r) => r["QUERY PLAN"]).join("\n");
				throw ROLLBACK;
			})
			.catch((error) => {
				if (error !== ROLLBACK) throw error;
			});
		return plan;
	}

	async function seedKeyed(rows: Array<[number, number | null, string]>) {
		if (!db) throw new Error("missing db");
		await db
			.insertInto("state_writes")
			.values(
				rows.map(([ordinal, tx_index, key]) => ({
					block_height: H,
					ordinal,
					tx_index,
					key,
					value: Buffer.from("3031", "hex"),
				})),
			)
			.execute();
	}

	async function seedTx(tx_index: number, tx_id: string) {
		if (!db) throw new Error("missing db");
		await db
			.insertInto("transactions")
			.values({
				tx_id,
				block_height: H,
				tx_index,
				type: "contract_call",
				sender: "SP000000000000000000002Q6VF78",
				status: "success",
				contract_id: VAULT,
				function_name: "swap",
				raw_tx: "0x00",
			})
			.execute();
	}

	test("contract_id keeps one contract's keys, never a LIKE lookalike", async () => {
		await seedBlocks();
		await seedKeyed([
			[0, 0, `vm::${VAULT}::0::reserve::0100`],
			[1, 0, `vm::${LOOKALIKE}::0::reserve::0100`],
			[2, null, `vm::${VAULT}::1::paused`],
			[3, 0, "vm-account::SP000000000000000000002Q6VF78::stx"],
		]);
		const page = await read({ contractId: VAULT });
		expect(page.state_writes.map((r) => r.ordinal)).toEqual([0, 2]);
	});

	test("contract_id query emits indexable split_part + starts_with predicates and returns exact rows", async () => {
		if (!db) throw new Error("missing db");
		const compiled = stateWritesQuery({
			fromHeight: H,
			toHeight: H + 2,
			limit: 100,
			contractId: VAULT,
		}).compile(db);
		expect(compiled.sql).toContain("starts_with(sw.key, 'vm::')");
		expect(compiled.sql).toContain("split_part(sw.key, '::', 2) =");
		expect(compiled.parameters).toContain(VAULT);

		if (process.env.VEIN !== "1") {
			const plan = await explain(
				stateWritesQuery({
					fromHeight: 0,
					toHeight: SPREAD_FROM + 499,
					limit: 100,
					contractId: VAULT,
				}),
			);
			expect(plan).toMatch(
				/Index (Only )?Scan using state_writes_contract_height_idx on state_writes|Bitmap Index Scan on state_writes_contract_height_idx/,
			);
		}

		await seedBlocks();
		await seedKeyed([
			[0, 0, `vm::${VAULT}::0::reserve::0100`],
			[1, 0, `vm::${VAULT}`],
			[2, 0, `vm::${LOOKALIKE}::0::reserve::0100`],
			[3, null, `vm::${VAULT}::1::paused`],
			[4, 0, `other::${VAULT}::0::reserve::0100`],
		]);
		const page = await read({ contractId: VAULT });
		expect(page.state_writes.map((r) => r.ordinal)).toEqual([0, 3]);
	});

	test("principal keeps the contract's map keys naming it and its own token balance, through the principal index", async () => {
		if (!db) throw new Error("missing db");
		const owner = SPREAD_OWNER;
		const ownerBytes =
			"[22,[80,37,23,87,96,28,21,214,211,159,111,194,248,39,83,36,192,90,180,0]]";
		const otherBytes =
			"[22,[152,47,62,193,18,165,245,146,138,92,150,169,20,189,115,55,147,184,150,165]]";
		const ownerMapKey = "051650251757601c15d6d39f6fc2f8275324c05ab400";
		await seedBlocks();
		await seedKeyed([
			[0, 0, `vm::${VAULT}::0::stakers::${ownerMapKey}`],
			[1, 0, `vm::${VAULT}::2::lp::{"Standard":${ownerBytes}}`],
			[2, 0, `vm::${VAULT}::2::lp::{"Standard":${otherBytes}}`],
			[3, 0, `vm::${LOOKALIKE}::0::stakers::${ownerMapKey}`],
			[4, 0, `vm::${VAULT}::1::total`],
		]);
		await backfillStateWritePrincipals(getRawClient("source"), H, H);

		const page = await read({ contractId: VAULT, principal: owner });
		expect(page.state_writes.map((r) => r.ordinal)).toEqual([0, 1]);
		const resumed = await read({
			contractId: VAULT,
			principal: owner,
			after: { block_height: H, event_index: 0 },
		});
		expect(resumed.state_writes.map((r) => r.ordinal)).toEqual([1]);
		expect(
			(
				await read({
					contractId: LOOKALIKE,
					principal: "SP2C2YFP12AJZB4MABJBAJ55XECVS7E4PMMZ89YZR",
				})
			).state_writes,
		).toEqual([]);

		if (process.env.VEIN !== "1") {
			const plan = await explain(
				stateWritesQuery({
					fromHeight: 0,
					toHeight: SPREAD_FROM + 499,
					limit: 100,
					contractId: VAULT,
					principal: owner,
					after: { block_height: 10, event_index: 0 },
				}),
			);
			expect(plan).toMatch(
				/Index (Only )?Scan using state_write_principals_pkey on state_write_principals p/,
			);
			expect(plan.indexOf("state_write_principals_pkey")).toBeLessThan(
				plan.indexOf("state_writes_pkey"),
			);
			expect(plan).toMatch(
				/Index Cond: \(\(principal = .*\) AND \(contract_id = .*\) AND .*\(ROW\(block_height, ordinal\) > ROW/,
			);
			expect(plan).not.toContain("state_writes_contract_height_idx");
			expect(plan).toMatch(
				/Index Scan using state_writes_pkey on state_writes s .*\n\s+Index Cond: \(\(block_height = p\.block_height\) AND \(ordinal = p\.ordinal\)\)/,
			);
		}
	});

	test("tx_context joins the writing tx; a block-level write gets null tx fields", async () => {
		await seedBlocks();
		await seedTx(0, "0xsw-tx-0");
		await seedTx(1, "0xsw-tx-1");
		await seedKeyed([
			[0, 1, `vm::${VAULT}::1::a`],
			[1, null, `vm::${VAULT}::1::b`],
		]);
		const page = await read({ contractId: VAULT, txContext: true });
		expect(page.state_writes.map(({ cursor, ...r }) => r)).toEqual([
			{
				block_height: H,
				ordinal: 0,
				tx_index: 1,
				key: `vm::${VAULT}::1::a`,
				value_hex: "3031",
				tx_id: "0xsw-tx-1",
				tx_sender: "SP000000000000000000002Q6VF78",
				tx_type: "contract_call",
				tx_status: "success",
				tx_contract_id: VAULT,
				tx_function_name: "swap",
			},
			{
				block_height: H,
				ordinal: 1,
				tx_index: null,
				key: `vm::${VAULT}::1::b`,
				value_hex: "3031",
				tx_id: null,
				tx_sender: null,
				tx_type: null,
				tx_status: null,
				tx_contract_id: null,
				tx_function_name: null,
			},
		]);
		// Without the flag, no tx fields at all.
		expect(Object.keys((await read()).state_writes[0] ?? {})).not.toContain(
			"tx_id",
		);
	});

	test.skipIf(process.env.VEIN === "1")(
		"the tx_context join finds each tx through the block_height index",
		async () => {
			if (!db) throw new Error("missing db");
			const plan = await explain(
				stateWritesQuery({
					fromHeight: SPREAD_FROM,
					toHeight: SPREAD_FROM,
					limit: 1000,
					contractId: VAULT,
					txContext: true,
				}),
			);
			// A busier table can tip the planner to a bitmap scan on the same index.
			// Where the `(block_height, tx_index)` unique index exists it serves the
			// join directly.
			expect(plan).toMatch(
				/Index (Only )?Scan using transactions_(block_height_idx|height_tx_index_uniq) on transactions|Bitmap Index Scan on transactions_(block_height_idx|height_tx_index_uniq)/,
			);
		},
	);

	test("a whole block for the proofs route: ordinal order, canonical only", async () => {
		await seedBlocks({ [H + 1]: false });
		await seedWrites([
			[H, 1, 0],
			[H, 0, null],
			[H + 1, 0, 0],
		]);
		expect(
			(await readBlockStateWrites(H, db ?? undefined)).map((r) => r.ordinal),
		).toEqual([0, 1]);
		expect(await readBlockStateWrites(H + 1, db ?? undefined)).toEqual([]);
		expect(await readBlockStateWrites(H + 2, db ?? undefined)).toEqual([]);
	});
});
