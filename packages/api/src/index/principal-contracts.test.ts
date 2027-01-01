import {
	afterAll,
	afterEach,
	beforeEach,
	describe,
	expect,
	test,
} from "bun:test";
import { getSourceDb, sql } from "@secondlayer/shared/db";
import { Hono } from "hono";
import { errorHandler } from "../middleware/error.ts";
import { createIndexRouter } from "../routes/index.ts";
import { INDEX_READ_SCOPE, type IndexTokenStore } from "./auth.ts";
import {
	type IndexPrincipalContract,
	type PrincipalContractsReader,
	type ReadPrincipalContractsParams,
	decodePrincipalContractsCursor,
	encodePrincipalContractsCursor,
	getPrincipalContractsResponse,
	principalContractsQuery,
	readPrincipalContracts,
} from "./principal-contracts.ts";
import type { IndexTip } from "./tip.ts";

const HAS_DB = !!process.env.DATABASE_URL;
const H = 991_701;
const TIP: IndexTip = {
	block_height: H + 10,
	finalized_height: H + 3,
	lag_seconds: 1,
};
const OWNER = "SP182A5TQC0E1BNPKKXQW5Y17ACJC0PNM007AKY4Q";
const OTHER = "SP2MYQF316JWNY0M6MBGRFPZS17GJKRA26ZPB35HM";
const ISSUER = "SP102V8P0F7JX67ARQ77WEA3D3CFB5XW39REDT0AM";
const VAULT = `${ISSUER}.amm-vault`;
const MARKET = `${ISSUER}.market`;
const TOKEN = `${ISSUER}.token`;

function contract(contract_id: string): IndexPrincipalContract {
	return { contract_id, first_height: H, last_height: H, writes: 1 };
}

describe("principal contracts cursor", () => {
	test("a contract id round-trips through the cursor", () => {
		expect(
			decodePrincipalContractsCursor(encodePrincipalContractsCursor(VAULT)),
		).toBe(VAULT);
	});

	test("a cursor that is not base64url of a contract id is refused", () => {
		for (const bad of ["", "not base64!", "a+b/"]) {
			expect(() => decodePrincipalContractsCursor(bad)).toThrow(
				"cursor must be a next_cursor",
			);
		}
	});
});

describe("principal contracts response", () => {
	const q = (s: string) => new URLSearchParams(s);

	test("a full page carries a cursor at its last contract", async () => {
		let seen: ReadPrincipalContractsParams | undefined;
		const response = await getPrincipalContractsResponse({
			principal: OWNER,
			query: q("limit=2"),
			tip: { ...TIP, source_block_height: TIP.block_height + 5 },
			readPrincipalContracts: async (p) => {
				seen = p;
				return [contract(MARKET), contract(VAULT)];
			},
		});
		expect(seen).toEqual({ principal: OWNER, limit: 2 });
		expect(response.next_cursor).toBe(encodePrincipalContractsCursor(VAULT));
		expect(response.tip.block_height).toBe(TIP.block_height + 5);
	});

	test("a short page ends the list and a cursor resumes after its contract", async () => {
		let seen: ReadPrincipalContractsParams | undefined;
		const response = await getPrincipalContractsResponse({
			principal: OWNER,
			query: q(`cursor=${encodePrincipalContractsCursor(MARKET)}`),
			tip: TIP,
			readPrincipalContracts: async (p) => {
				seen = p;
				return [contract(VAULT)];
			},
		});
		expect(seen?.afterContractId).toBe(MARKET);
		expect(response.next_cursor).toBeNull();
	});

	test("a malformed principal is refused", async () => {
		await expect(
			getPrincipalContractsResponse({
				principal: "SP1",
				query: q(""),
				tip: TIP,
				readPrincipalContracts: async () => [],
			}),
		).rejects.toThrow(
			"principal must be one Stacks address or contract principal",
		);
	});
});

const FIXTURE_KEY = "sk-sl_principal_contracts_internal_fixture";
const FIXTURE_TOKENS: IndexTokenStore = new Map([
	[
		FIXTURE_KEY,
		{
			tenant_id: "tenant_principal_contracts_internal_fixture",
			tier: "internal",
			scopes: [INDEX_READ_SCOPE],
		},
	],
]);

describe("GET /v1/index/principals/:principal/contracts", () => {
	let prevMode: string | undefined;
	beforeEach(() => {
		prevMode = process.env.INSTANCE_MODE;
		process.env.INSTANCE_MODE = "oss";
	});
	afterEach(() => {
		if (prevMode === undefined) delete process.env.INSTANCE_MODE;
		else process.env.INSTANCE_MODE = prevMode;
	});

	function app(readPrincipalContracts: PrincipalContractsReader) {
		const a = new Hono();
		a.onError(errorHandler);
		a.route(
			"/v1/index",
			createIndexRouter({
				tokens: FIXTURE_TOKENS,
				getTip: () => TIP,
				readPrincipalContracts,
			}),
		);
		return a;
	}

	const ONE_ROW: PrincipalContractsReader = async () => [contract(VAULT)];

	test("serves contracts, cursor and tip with a short cache", async () => {
		let seen: ReadPrincipalContractsParams | undefined;
		const res = await app(async (p) => {
			seen = p;
			return [contract(VAULT)];
		}).request(`/v1/index/principals/${OWNER}/contracts`);
		expect(res.status).toBe(200);
		expect(seen?.principal).toBe(OWNER);
		const body = (await res.json()) as {
			contracts: IndexPrincipalContract[];
			next_cursor: string | null;
			tip: IndexTip;
		};
		expect(body.contracts).toEqual([contract(VAULT)]);
		expect(body.next_cursor).toBeNull();
		expect(body.tip.block_height).toBe(TIP.block_height);
		expect(res.headers.get("cache-control")).not.toContain("immutable");
	});

	test("a contract principal is a valid principal", async () => {
		const res = await app(ONE_ROW).request(
			`/v1/index/principals/${VAULT}/contracts`,
		);
		expect(res.status).toBe(200);
	});

	test("a malformed principal, unknown params and a bad cursor are refused", async () => {
		for (const path of [
			"/v1/index/principals/SP1/contracts",
			"/v1/index/principals/not-a-principal/contracts",
			`/v1/index/principals/${OWNER}/contracts?contract_id=${VAULT}`,
			`/v1/index/principals/${OWNER}/contracts?cursor=%2B%2B`,
			`/v1/index/principals/${OWNER}/contracts?limit=0`,
		]) {
			const res = await app(ONE_ROW).request(path);
			expect(res.status, path).toBe(400);
		}
	});

	test("hosted reads need an account key", async () => {
		process.env.INSTANCE_MODE = "platform";
		const path = `/v1/index/principals/${OWNER}/contracts`;
		expect((await app(ONE_ROW).request(path)).status).toBe(401);
		const keyed = await app(ONE_ROW).request(path, {
			headers: { authorization: `Bearer ${FIXTURE_KEY}` },
		});
		expect(keyed.status).toBe(200);
	});
});

describe.skipIf(!HAS_DB)("principal contracts read", () => {
	const db = HAS_DB ? getSourceDb() : null;
	const HEIGHTS = [H, H + 1, H + 2, H + 3];

	async function cleanup(): Promise<void> {
		if (!db) return;
		await db
			.deleteFrom("state_write_principals")
			.where("block_height", "in", HEIGHTS)
			.execute();
		await db.deleteFrom("blocks").where("height", "in", HEIGHTS).execute();
	}

	beforeEach(cleanup);
	afterAll(cleanup);

	async function seed(
		rows: Array<[string, string, number, number]>,
		canonical: Record<number, boolean> = {},
	) {
		if (!db) throw new Error("missing db");
		await db
			.insertInto("blocks")
			.values(
				HEIGHTS.map((height) => ({
					height,
					hash: `0xpc-${height}`,
					parent_hash: "0xparent",
					burn_block_height: 1,
					timestamp: 1_700_000_000,
					canonical: canonical[height] ?? true,
				})),
			)
			.execute();
		await db
			.insertInto("state_write_principals")
			.values(
				rows.map(([principal, contract_id, block_height, ordinal]) => ({
					principal,
					contract_id,
					block_height,
					ordinal,
				})),
			)
			.execute();
	}

	const read = (p: Partial<ReadPrincipalContractsParams> = {}) =>
		readPrincipalContracts({
			principal: OWNER,
			limit: 100,
			db: db ?? undefined,
			...p,
		});

	test("one row per contract in contract order with its height span and write count", async () => {
		await seed([
			[OWNER, VAULT, H, 0],
			[OWNER, VAULT, H + 2, 0],
			[OWNER, VAULT, H + 2, 1],
			[OWNER, TOKEN, H + 1, 0],
			[OWNER, MARKET, H + 3, 4],
			[OTHER, VAULT, H, 1],
		]);
		expect(await read()).toEqual([
			{ contract_id: VAULT, first_height: H, last_height: H + 2, writes: 3 },
			{
				contract_id: MARKET,
				first_height: H + 3,
				last_height: H + 3,
				writes: 1,
			},
			{
				contract_id: TOKEN,
				first_height: H + 1,
				last_height: H + 1,
				writes: 1,
			},
		]);
	});

	test("a cursor resumes after the last contract of the page", async () => {
		await seed([
			[OWNER, VAULT, H, 0],
			[OWNER, MARKET, H, 1],
			[OWNER, TOKEN, H, 2],
		]);
		const response = await getPrincipalContractsResponse({
			principal: OWNER,
			query: new URLSearchParams("limit=2"),
			tip: TIP,
			readPrincipalContracts: (p) =>
				readPrincipalContracts({ ...p, db: db ?? undefined }),
		});
		expect(response.contracts.map((c) => c.contract_id)).toEqual([
			VAULT,
			MARKET,
		]);
		expect(response.next_cursor).toBe(encodePrincipalContractsCursor(MARKET));
		const rest = await read({ afterContractId: MARKET });
		expect(rest.map((c) => c.contract_id)).toEqual([TOKEN]);
	});

	test("rows of non-canonical blocks are excluded from the list and the counts", async () => {
		await seed(
			[
				[OWNER, VAULT, H, 0],
				[OWNER, VAULT, H + 1, 0],
				[OWNER, VAULT, H + 3, 0],
				[OWNER, MARKET, H + 1, 1],
			],
			{ [H + 1]: false, [H + 3]: false },
		);
		expect(await read()).toEqual([
			{ contract_id: VAULT, first_height: H, last_height: H, writes: 1 },
		]);
	});

	test("an unknown principal has no contracts", async () => {
		await seed([[OWNER, VAULT, H, 0]]);
		expect(await read({ principal: OTHER })).toEqual([]);
	});

	const ROLLBACK = new Error("rollback explain fixture");
	const SPREAD_FROM = 7_200_000;

	test.skipIf(process.env.VEIN === "1")(
		"every read of the principal table rides its primary key",
		async () => {
			if (!db) throw new Error("missing db");
			let plan = "";
			await db
				.transaction()
				.execute(async (trx) => {
					await sql`
					INSERT INTO blocks (height, hash, parent_hash, burn_block_height, timestamp, canonical)
					SELECT h, '0xpc-spread-' || h, '0xparent', 1, 1700000000, h % 50 <> 0
					FROM generate_series(${SPREAD_FROM}::bigint, ${SPREAD_FROM + 499}::bigint) h
				`.execute(trx);
					await sql`
					INSERT INTO state_write_principals (principal, contract_id, block_height, ordinal)
					SELECT 'SPP' || (i % 500), 'SPX' || (i % 200) || '.c', ${SPREAD_FROM}::bigint + i / 40, i % 40
					FROM generate_series(0, 19999) i
				`.execute(trx);
					await sql`ANALYZE blocks, state_write_principals`.execute(trx);
					await sql`SET LOCAL enable_seqscan = off`.execute(trx);
					const { rows } = await sql<{
						"QUERY PLAN": string;
					}>`EXPLAIN ${principalContractsQuery({ principal: "SPP7", afterContractId: "SPX1.c", limit: 100 })}`.execute(
						trx,
					);
					plan = rows.map((r) => r["QUERY PLAN"]).join("\n");
					throw ROLLBACK;
				})
				.catch((error) => {
					if (error !== ROLLBACK) throw error;
				});
			const scans = plan
				.split("\n")
				.filter((line) => /Scan.* on state_write_principals/.test(line));
			expect(scans.length).toBeGreaterThan(0);
			for (const line of scans) {
				expect(line).toContain("state_write_principals_pkey");
			}
			expect(plan).not.toContain("state_write_principals_height_idx");
			expect(plan).not.toContain("Seq Scan");
		},
	);
});
