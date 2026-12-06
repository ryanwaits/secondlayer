import { afterAll, describe, expect, test } from "bun:test";
import { Cl, serializeCV } from "@secondlayer/stacks/clarity";
import { getRawClient } from "./db/index.ts";
import {
	type StateWritePrincipalRow,
	backfillStateWritePrincipals,
	deleteStateWritePrincipals,
	principalsInStateWriteKey,
} from "./state-write-principals.ts";

const HAS_DB = !!process.env.DATABASE_URL;

const ALEX = "SP102V8P0F7JX67ARQ77WEA3D3CFB5XW39REDT0AM";
const SBTC = "SM3VDXK3WZZSA84XXFKAFAF15NNZX32CTSG82JFQ4.sbtc-token";
const STAKER = "SP182A5TQC0E1BNPKKXQW5Y17ACJC0PNM007AKY4Q";

describe("principalsInStateWriteKey", () => {
	test("a map entry keyed by a contract principal names that contract", () => {
		expect(
			principalsInStateWriteKey(
				`vm::${ALEX}.amm-vault-v2-01::0::reserve::0616402da2c079e5d31d58b9cfc7286d1b1eb2f7834e0b746f6b656e2d776b696b69`,
			),
		).toEqual({
			contractId: `${ALEX}.amm-vault-v2-01`,
			principals: [`${ALEX}.token-wkiki`],
		});
	});

	test("a token balance owned by a contract names the owning contract", () => {
		expect(
			principalsInStateWriteKey(
				`vm::${ALEX}.token-alex::2::alex::{"Contract":{"issuer":[22,[64,45,162,192,121,229,211,29,88,185,207,199,40,109,27,30,178,247,131,78]],"name":"amm-vault-v2-01"}}`,
			),
		).toEqual({
			contractId: `${ALEX}.token-alex`,
			principals: [`${ALEX}.amm-vault-v2-01`],
		});
	});

	test("a token balance owned by a standard address names that address", () => {
		expect(
			principalsInStateWriteKey(
				`vm::${SBTC}::2::sbtc-token::{"Standard":[22,[80,37,23,87,96,28,21,214,211,159,111,194,248,39,83,36,192,90,180,0]]}`,
			),
		).toEqual({ contractId: SBTC, principals: [STAKER] });
	});

	test("a tuple key yields every principal inside it once", () => {
		const keyHex = serializeCV(
			Cl.tuple({
				staker: Cl.principal(STAKER),
				token: Cl.principal(SBTC),
				history: Cl.list([Cl.some(Cl.principal(STAKER)), Cl.uint(1)]),
			}),
		);
		const result = principalsInStateWriteKey(
			`vm::${ALEX}.vault::0::stakers::${keyHex}`,
		);
		expect(result?.contractId).toBe(`${ALEX}.vault`);
		expect(result?.principals.sort()).toEqual([STAKER, SBTC].sort());
	});

	test("a key that does not deserialize yields nothing", () => {
		expect(
			principalsInStateWriteKey(`vm::${ALEX}.vault::0::stakers::ffzz`),
		).toBeNull();
	});

	test("a map key with no principal yields nothing", () => {
		expect(
			principalsInStateWriteKey(
				`vm::${ALEX}.vault::0::requests::0100000000000000000000000000003865`,
			),
		).toBeNull();
	});

	test("data vars, supplies, NFTs and STX accounts are not indexed", () => {
		for (const key of [
			`vm::${ALEX}.vault::1::token-uri`,
			`vm::${ALEX}.token-alex::3::alex`,
			`vm::${ALEX}.nft::4::item::0100000000000000000000000000000001`,
			`vm-account::${STAKER}::19`,
			"_stx-data::something",
		]) {
			expect(principalsInStateWriteKey(key)).toBeNull();
		}
	});

	test("a malformed token owner yields nothing", () => {
		for (const owner of [
			"not json",
			'{"Standard":[22,[1,2,3]]}',
			'{"Standard":[22,[300,37,23,87,96,28,21,214,211,159,111,194,248,39,83,36,192,90,180,0]]}',
			'{"Other":1}',
		]) {
			expect(
				principalsInStateWriteKey(`vm::${SBTC}::2::sbtc-token::${owner}`),
			).toBeNull();
		}
	});
});

describe.skipIf(!HAS_DB)("backfillStateWritePrincipals", () => {
	const FROM = 9_583_000;
	const TO = FROM + 2;
	const raw = HAS_DB ? getRawClient("source") : null;
	const mapKey = `vm::${ALEX}.amm-vault-v2-01::0::reserve::0616402da2c079e5d31d58b9cfc7286d1b1eb2f7834e0b746f6b656e2d776b696b69`;
	const ftKey = `vm::${SBTC}::2::sbtc-token::{"Standard":[22,[80,37,23,87,96,28,21,214,211,159,111,194,248,39,83,36,192,90,180,0]]}`;

	async function clean() {
		await raw?.unsafe("DELETE FROM blocks WHERE height BETWEEN $1 AND $2", [
			FROM,
			TO,
		]);
	}
	afterAll(clean);

	async function seed() {
		if (!raw) throw new Error("missing db");
		await clean();
		for (let height = FROM; height <= TO; height++) {
			await raw.unsafe(
				"INSERT INTO blocks (height, hash, parent_hash, burn_block_height, timestamp) VALUES ($1, $2, $3, $1, 1700000000)",
				[height, `0xh${height}`, `0xh${height - 1}`],
			);
		}
		const writes: [number, number, string][] = [
			[FROM, 0, mapKey],
			[FROM, 1, `vm::${ALEX}.vault::1::token-uri`],
			[FROM + 1, 0, ftKey],
			[TO, 3, mapKey],
		];
		for (const [height, ordinal, key] of writes) {
			await raw.unsafe(
				"INSERT INTO state_writes (block_height, ordinal, tx_index, key, value) VALUES ($1, $2, 0, $3, '\\x00')",
				[height, ordinal, key],
			);
		}
	}

	async function stored(): Promise<StateWritePrincipalRow[]> {
		if (!raw) throw new Error("missing db");
		const rows = await raw.unsafe(
			"SELECT principal, contract_id, block_height::int AS block_height, ordinal FROM state_write_principals WHERE block_height BETWEEN $1 AND $2 ORDER BY block_height, ordinal",
			[FROM, TO],
		);
		return rows.map((row) => ({
			principal: row.principal,
			contract_id: row.contract_id,
			block_height: row.block_height,
			ordinal: row.ordinal,
		}));
	}

	test("derives every keyed principal once and a second run inserts nothing", async () => {
		if (!raw) throw new Error("missing db");
		await seed();
		expect(await backfillStateWritePrincipals(raw, FROM, TO)).toBe(3);
		expect(await backfillStateWritePrincipals(raw, FROM, TO)).toBe(0);
		expect(await stored()).toEqual([
			{
				principal: `${ALEX}.token-wkiki`,
				contract_id: `${ALEX}.amm-vault-v2-01`,
				block_height: FROM,
				ordinal: 0,
			},
			{
				principal: STAKER,
				contract_id: SBTC,
				block_height: FROM + 1,
				ordinal: 0,
			},
			{
				principal: `${ALEX}.token-wkiki`,
				contract_id: `${ALEX}.amm-vault-v2-01`,
				block_height: TO,
				ordinal: 3,
			},
		]);
	});

	test("a height range bounds both the derive and the delete", async () => {
		if (!raw) throw new Error("missing db");
		await seed();
		expect(await backfillStateWritePrincipals(raw, FROM + 1, FROM + 1)).toBe(1);
		await deleteStateWritePrincipals(raw, FROM, FROM + 1);
		expect(await stored()).toEqual([]);
	});
});
