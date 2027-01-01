import { describe, expect, test } from "bun:test";
import { type Kysely, sql } from "kysely";
import { getDb } from "../index.ts";
import type { Database } from "../schema.ts";

const HAS_DB = !!process.env.DATABASE_URL;

type PlanNode = {
	"Index Name"?: string;
	Plans?: PlanNode[];
};

function collectIndexNames(node: PlanNode, out = new Set<string>()): string[] {
	if (node["Index Name"]) out.add(node["Index Name"]);
	if (node.Plans) {
		for (const child of node.Plans) collectIndexNames(child, out);
	}
	return [...out];
}

async function explainGenericIndexes(
	db: Kysely<Database>,
	statement: string,
): Promise<string[]> {
	let indexes: string[] = [];
	await db.transaction().execute(async (trx) => {
		await sql`SET LOCAL enable_seqscan = off`.execute(trx);
		await sql`SET LOCAL enable_bitmapscan = off`.execute(trx);
		const { rows } = await sql
			.raw<{ "QUERY PLAN": Array<{ Plan: PlanNode }> }>(
				`EXPLAIN (GENERIC_PLAN, FORMAT JSON) ${statement}`,
			)
			.execute(trx);
		const plan = rows[0]?.["QUERY PLAN"]?.[0]?.Plan;
		indexes = plan ? collectIndexNames(plan) : [];
	});
	return indexes;
}

describe.skipIf(!HAS_DB || process.env.VEIN === "1")(
	"postgres index plan contracts",
	() => {
		const db = (HAS_DB ? getDb() : null) as Kysely<Database>;

		test("discoverDeploys predicate matches transactions_smart_contract_success_height_idx", async () => {
			const indexes = await explainGenericIndexes(
				db,
				`
				SELECT block_height, contract_id
				FROM transactions
				WHERE type = 'smart_contract'
				  AND status = 'success'
				  AND contract_id IS NOT NULL
				ORDER BY block_height DESC
				LIMIT 500
			`,
			);
			expect(indexes).toContain(
				"transactions_smart_contract_success_height_idx",
			);
		});

		test("pending ABI predicate matches contracts_pending_abi_height_idx", async () => {
			const indexes = await explainGenericIndexes(
				db,
				`
				SELECT block_height
				FROM contracts
				WHERE canonical = true
				  AND (
				    abi_status = 'pending'
				    OR (
				      abi_status = 'failed'
				      AND abi_attempts < 5
				    )
				  )
				ORDER BY block_height ASC
				LIMIT 100
			`,
			);
			expect(indexes).toContain("contracts_pending_abi_height_idx");
		});

		test("events literal JSONB key queries match expression indexes under generic plans and parameterized keys do not", async () => {
			const cases = [
				{
					field: "asset_identifier",
					index: "events_asset_identifier_height_idx",
				},
				{
					field: "sender",
					index: "events_sender_height_idx",
				},
				{
					field: "recipient",
					index: "events_recipient_height_idx",
				},
			];

			for (const c of cases) {
				const matched = await explainGenericIndexes(
					db,
					`SELECT block_height FROM events WHERE data->>'${c.field}' = $1`,
				);
				expect(matched).toContain(c.index);
			}

			const mismatched = await explainGenericIndexes(
				db,
				"SELECT block_height FROM events WHERE data->>$1 = $2",
			);
			expect(mismatched).not.toContain("events_asset_identifier_height_idx");
		});
	},
);
