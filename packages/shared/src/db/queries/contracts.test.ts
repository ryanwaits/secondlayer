import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { type Kysely, sql } from "kysely";
import { getDb } from "../index.ts";
import type { Database } from "../schema.ts";
import {
	ABI_MAX_ATTEMPTS,
	cachedRegistryClassifiedThrough,
	forgetRegistryReading,
	registryClassifiedThrough,
} from "./contracts.ts";

const HAS_DB = !!process.env.DATABASE_URL;
const LOW = 100;
const HIGH = 200;
const BLOCKS = [LOW, HIGH];
const CONTRACTS = ["SP7.orphan", "SP7.retrying", "SP7.exhausted", "SP7.done"];
const TXS = CONTRACTS.map((id) => `0xreg-${id}`);

describe.skipIf(!HAS_DB)("registryClassifiedThrough", () => {
	const db = (HAS_DB ? getDb() : null) as Kysely<Database>;

	async function clean() {
		await db
			.deleteFrom("contracts")
			.where("contract_id", "in", CONTRACTS)
			.execute();
		await db.deleteFrom("transactions").where("tx_id", "in", TXS).execute();
		await db.deleteFrom("blocks").where("height", "in", BLOCKS).execute();
	}

	beforeEach(async () => {
		await clean();
		await db
			.insertInto("blocks")
			.values(
				BLOCKS.map((height) => ({
					height,
					hash: `0xregblock${height}`,
					parent_hash: "0xparent",
					burn_block_height: 1,
					burn_block_hash: null,
					timestamp: 1_700_000_000,
					canonical: true,
				})),
			)
			.execute();
	});
	afterEach(clean);

	async function deploy(contractId: string, height: number) {
		await db
			.insertInto("transactions")
			.values({
				tx_id: `0xreg-${contractId}`,
				block_height: height,
				tx_index: 0,
				type: "smart_contract",
				sender: "SP7",
				status: "success",
				contract_id: contractId,
				raw_tx: "0x00",
			})
			.execute();
	}

	test("a deploy on an orphaned block does not hold the height back", async () => {
		await deploy("SP7.orphan", LOW);
		await deploy("SP7.done", HIGH);
		await db
			.insertInto("contracts")
			.values({
				contract_id: "SP7.done",
				deployer: "SP7",
				block_height: HIGH,
				abi_status: "fetched",
			})
			.execute();
		const before = await registryClassifiedThrough(db);
		expect(before).toBeLessThan(LOW);

		await db
			.updateTable("blocks")
			.set({ canonical: false })
			.where("height", "=", LOW)
			.execute();

		const after = await registryClassifiedThrough(db);
		expect(after === null || after >= LOW).toBe(true);
	});

	test("a reorg whose random id sorts below the previous one still drops the cached reading", async () => {
		const reorgIds = [
			"ffffffff-ffff-4fff-bfff-ffffffffffff",
			"00000000-0000-4000-8000-000000000000",
		];
		const cleanReorgs = () =>
			sql`DELETE FROM chain_reorgs WHERE id IN (${sql.join(reorgIds)})`.execute(
				db,
			);
		const insertReorg = (id: string, detectedAt: string) =>
			sql`
				INSERT INTO chain_reorgs (
					id, detected_at, fork_point_height, orphaned_from_height,
					orphaned_from_event_index, orphaned_to_height,
					orphaned_to_event_index, new_canonical_height,
					new_canonical_event_index
				) VALUES (${id}::uuid, ${detectedAt}::timestamptz, ${LOW}, ${LOW}, 0, ${LOW}, 0, ${LOW}, 0)
			`.execute(db);
		await cleanReorgs();
		forgetRegistryReading(db);
		try {
			await deploy("SP7.retrying", LOW);
			await db
				.insertInto("contracts")
				.values({
					contract_id: "SP7.retrying",
					deployer: "SP7",
					block_height: LOW,
					abi_status: "pending",
				})
				.execute();
			await insertReorg(reorgIds[0] as string, "2030-01-01T00:00:00Z");
			expect(await cachedRegistryClassifiedThrough(db)).toBe(LOW - 1);

			await db
				.updateTable("contracts")
				.set({ abi_status: "fetched" })
				.where("contract_id", "=", "SP7.retrying")
				.execute();
			await insertReorg(reorgIds[1] as string, "2030-01-02T00:00:00Z");

			const fresh = await cachedRegistryClassifiedThrough(db);
			expect(fresh === null || fresh >= LOW).toBe(true);
		} finally {
			await cleanReorgs();
			forgetRegistryReading(db);
		}
	});

	test("a failed ABI inside its retry budget holds the height back and an exhausted one does not", async () => {
		await deploy("SP7.retrying", LOW);
		await deploy("SP7.exhausted", HIGH);
		await db
			.insertInto("contracts")
			.values([
				{
					contract_id: "SP7.retrying",
					deployer: "SP7",
					block_height: LOW,
					abi_status: "failed",
					abi_attempts: 1,
				},
				{
					contract_id: "SP7.exhausted",
					deployer: "SP7",
					block_height: HIGH,
					abi_status: "failed",
					abi_attempts: ABI_MAX_ATTEMPTS,
				},
			])
			.execute();

		expect(await registryClassifiedThrough(db)).toBe(LOW - 1);

		await db
			.updateTable("contracts")
			.set({ abi_attempts: ABI_MAX_ATTEMPTS })
			.where("contract_id", "=", "SP7.retrying")
			.execute();

		const settled = await registryClassifiedThrough(db);
		expect(settled === null || settled >= LOW).toBe(true);
	});
});

describe("cachedRegistryClassifiedThrough", () => {
	test("a reading taken before a reorg is not served after it", async () => {
		const db = {} as Kysely<Database>;
		let height = 500;
		let reorg: string | null = "1";
		const opts = {
			now: () => 1_000,
			read: async () => height,
			reorgId: async () => reorg,
		};

		expect(await cachedRegistryClassifiedThrough(db, opts)).toBe(500);
		height = 400;
		expect(await cachedRegistryClassifiedThrough(db, opts)).toBe(500);

		reorg = "2";

		expect(await cachedRegistryClassifiedThrough(db, opts)).toBe(400);
	});
});
