import { describe, expect, test } from "bun:test";
import { type Kysely, type RawBuilder, sql } from "kysely";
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

async function explainIndexes(
	db: Kysely<Database>,
	query: RawBuilder<unknown>,
): Promise<string[]> {
	let indexes: string[] = [];
	await db.transaction().execute(async (trx) => {
		await sql`SET LOCAL enable_seqscan = off`.execute(trx);
		await sql`SET LOCAL enable_bitmapscan = off`.execute(trx);
		const { rows } = await sql<{
			"QUERY PLAN": Array<{ Plan: PlanNode }>;
		}>`EXPLAIN (FORMAT JSON) ${query}`.execute(trx);
		const plan = rows[0]?.["QUERY PLAN"]?.[0]?.Plan;
		indexes = plan ? collectIndexNames(plan) : [];
	});
	return indexes;
}

describe.skipIf(!HAS_DB)("postgres index plan contracts", () => {
	const db = (HAS_DB ? getDb() : null) as Kysely<Database>;

	test("discoverDeploys predicate matches transactions_smart_contract_success_height_idx", async () => {
		const indexes = await explainIndexes(
			db,
			sql`
				SELECT block_height, contract_id
				FROM transactions
				WHERE type = 'smart_contract'
				  AND status = 'success'
				  AND contract_id IS NOT NULL
				ORDER BY block_height DESC
				LIMIT 500
			`,
		);
		expect(indexes).toContain("transactions_smart_contract_success_height_idx");
	});

	test("pending ABI predicate matches contracts_pending_abi_height_idx", async () => {
		const indexes = await explainIndexes(
			db,
			sql`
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

	test("events literal JSONB key queries match expression indexes and parameterized keys do not", async () => {
		const cases = [
			{
				field: "asset_identifier" as const,
				index: "events_asset_identifier_height_idx",
				value: "SP000.sbtc-token::sbtc-token",
			},
			{
				field: "sender" as const,
				index: "events_sender_height_idx",
				value: "SP000000000000000000002Q6VF78",
			},
			{
				field: "recipient" as const,
				index: "events_recipient_height_idx",
				value: "SP000000000000000000002Q6VF78",
			},
		];

		for (const c of cases) {
			const key = sql.lit(c.field);
			const matched = await explainIndexes(
				db,
				sql`
					SELECT block_height
					FROM events
					WHERE data->>${key} = ${c.value}
				`,
			);
			expect(matched).toContain(c.index);
		}

		const paramField = "asset_identifier";
		const mismatched = await explainIndexes(
			db,
			sql`
				SELECT block_height
				FROM events
				WHERE data->>${paramField} = ${"SP000.sbtc-token::sbtc-token"}
			`,
		);
		expect(mismatched).not.toContain("events_asset_identifier_height_idx");
	});
});
