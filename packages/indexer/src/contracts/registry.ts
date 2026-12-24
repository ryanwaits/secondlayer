import type { Database } from "@secondlayer/shared/db";
import {
	listContractsPendingAbi,
	recordAbiFetchFailure,
	recordContractDeploys,
	setContractAbi,
} from "@secondlayer/shared/db/queries/contracts";
import { logger } from "@secondlayer/shared/logger";
import type { StacksNodeClient } from "@secondlayer/shared/node/client";
import { http, createPublicClient } from "@secondlayer/stacks";
import { getContractSource } from "@secondlayer/stacks/actions";
import {
	type AbiContract,
	classifyContract,
	parseDeclaredStandards,
} from "@secondlayer/stacks/clarity";
import type { Kysely } from "kysely";

/**
 * Discover contract deploys not yet in the registry and record them. Anti-joins
 * against `contracts` (newest-first) so it's self-progressing: new tip deploys
 * are registered immediately and historical deploys drain over successive ticks,
 * with no cursor to track. Uses the partial index on
 * `transactions (contract_id) WHERE type='smart_contract'`.
 */
export async function discoverDeploys(
	db: Kysely<Database>,
	opts: { limit?: number } = {},
): Promise<number> {
	const rows = await db
		.selectFrom("transactions")
		.innerJoin("blocks", "blocks.height", "transactions.block_height")
		.select([
			"transactions.contract_id",
			"transactions.sender",
			"transactions.block_height",
		])
		.where("blocks.canonical", "=", true)
		.where("transactions.type", "=", "smart_contract")
		.where("transactions.status", "=", "success")
		.where("transactions.contract_id", "is not", null)
		// Anti-join against CANONICAL rows only: a contract flipped non-canonical
		// by a reorg is re-selected here once its deploy tx exists on the new
		// fork, and recordContractDeploy's upsert re-canonicalizes it (one-shot —
		// the row is canonical again on the next tick, so it drops back out).
		.where((eb) =>
			eb.not(
				eb.exists(
					eb
						.selectFrom("contracts")
						.select("contracts.contract_id")
						.whereRef("contracts.contract_id", "=", "transactions.contract_id")
						.where("contracts.canonical", "=", true),
				),
			),
		)
		.orderBy("transactions.block_height", "desc")
		.limit(opts.limit ?? 500)
		.execute();

	const validRows: Array<{
		contractId: string;
		deployer: string;
		blockHeight: number;
	}> = [];
	for (const row of rows) {
		if (!row.contract_id) continue;
		validRows.push({
			contractId: row.contract_id,
			deployer: row.sender,
			blockHeight: Number(row.block_height),
		});
	}
	await recordContractDeploys(db, validRows);
	return validRows.length;
}

export async function processPendingAbis(
	db: Kysely<Database>,
	node: StacksNodeClient,
	opts: { limit?: number } = {},
): Promise<{ fetched: number; failed: number }> {
	const pending = await listContractsPendingAbi(db, opts.limit ?? 50);
	let fetched = 0;
	let failed = 0;
	// getContractSource is node-RPC-only (no Hiro/proxy equivalent) — reuse the
	// same rpcUrl StacksNodeClient is already configured against.
	const client = createPublicClient({ transport: http(node.getRpcUrl()) });

	for (const contract of pending) {
		let abi: AbiContract | null = null;
		try {
			abi = (await node.getContractAbi(contract.contract_id)) as AbiContract;
		} catch (err) {
			await recordAbiFetchFailure(db, contract.contract_id);
			failed++;
			logger.debug("contract ABI fetch failed", {
				contract: contract.contract_id,
				error: err instanceof Error ? err.message : String(err),
			});
			continue;
		}

		const inferred = abi ? classifyContract(abi) : [];

		// Declared traits come from source (ABI/RPC don't carry them). Best-effort.
		let declared: string[] = [];
		try {
			const result = await getContractSource(client, {
				contract: contract.contract_id,
			});
			if (result) declared = parseDeclaredStandards(result.source);
		} catch {}

		await setContractAbi(db, contract.contract_id, {
			abi,
			status: abi ? "fetched" : "unparseable",
			inferredStandards: inferred,
			declaredTraits: declared,
		});
		fetched++;
	}

	return { fetched, failed };
}
