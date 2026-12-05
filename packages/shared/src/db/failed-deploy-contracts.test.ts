import { describe, expect, test } from "bun:test";
import { type Kysely, sql } from "kysely";
import { getDb } from "./index.ts";

const FAILED_DEPLOYS_MIGRATION =
	"../../migrations/0240_delete_failed_deploy_contracts.ts";
const SEED_HEIGHT = 990_579;
const SEED_DEPLOYER = "SPX";

let txIndex = 0;

type Trx = ReturnType<typeof getDb>;

async function dropFailedDeploys(db: Kysely<unknown>): Promise<void> {
	const migration = (await import(FAILED_DEPLOYS_MIGRATION)) as {
		up(db: Kysely<unknown>): Promise<void>;
	};
	await migration.up(db);
}

async function deployTx(trx: Trx, contractId: string, status: string) {
	await sql`
		INSERT INTO transactions
			(tx_id, block_height, tx_index, type, sender, status, contract_id, raw_tx)
		VALUES
			(${`0x${crypto.randomUUID()}`}, ${SEED_HEIGHT}, ${txIndex++}, 'smart_contract', ${SEED_DEPLOYER},
			 ${status}, ${contractId}, '0x')
	`.execute(trx);
}

async function contract(trx: Trx, contractId: string, abiStatus: string) {
	await sql`
		INSERT INTO contracts (contract_id, deployer, block_height, abi_status)
		VALUES (${contractId}, ${SEED_DEPLOYER}, ${SEED_HEIGHT}, ${abiStatus})
	`.execute(trx);
}

describe.skipIf(!process.env.DATABASE_URL)("failed deploy contracts", () => {
	test("deletes only failed-ABI contracts with no successful deploy", async () => {
		let remaining: string[] = [];
		await getDb()
			.transaction()
			.execute(async (rawTrx) => {
				const trx = rawTrx as unknown as Trx;
				await sql`
					INSERT INTO blocks (height, hash, parent_hash, burn_block_height, timestamp, canonical)
					VALUES (${SEED_HEIGHT}, ${`0x${crypto.randomUUID()}`}, '0x00', 1, 1, true)
				`.execute(trx);

				await deployTx(trx, "SPX.failed-only", "abort_by_response");
				await contract(trx, "SPX.failed-only", "failed");

				await deployTx(trx, "SPX.failed-then-ok", "abort_by_post_condition");
				await deployTx(trx, "SPX.failed-then-ok", "success");
				await contract(trx, "SPX.failed-then-ok", "failed");

				await deployTx(trx, "SPX.ok-fetched", "success");
				await contract(trx, "SPX.ok-fetched", "fetched");

				await contract(trx, "SPX.pending-no-tx-yet", "pending");

				await dropFailedDeploys(trx as unknown as Kysely<unknown>);

				const { rows } = await sql<{ contract_id: string }>`
					SELECT contract_id FROM contracts
					WHERE contract_id LIKE 'SPX.%' ORDER BY contract_id
				`.execute(trx);
				remaining = rows.map((r) => r.contract_id);
				throw new Error("rollback");
			})
			.catch((error: Error) => {
				if (error.message !== "rollback") throw error;
			});
		expect(remaining).toEqual([
			"SPX.failed-then-ok",
			"SPX.ok-fetched",
			"SPX.pending-no-tx-yet",
		]);
	});
});
