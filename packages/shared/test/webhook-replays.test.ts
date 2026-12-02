import { afterAll, describe, expect, test } from "bun:test";
import { sql } from "kysely";
import { up as applyOpsConstraints } from "../migrations/0229_ops_and_replay_constraints.ts";
import { getDb } from "../src/db/index.ts";
import {
	beginReplay,
	failScan,
	finishScan,
	readReplay,
	restartReplay,
} from "../src/db/queries/webhook-replays.ts";

const HAS_DB = !!process.env.DATABASE_URL;
const db = HAS_DB ? getDb() : (null as never);
const accountIds: string[] = [];
const webhookIds: string[] = [];

afterAll(async () => {
	if (!HAS_DB) return;
	if (webhookIds.length) {
		await db.deleteFrom("webhooks").where("id", "in", webhookIds).execute();
	}
	if (accountIds.length) {
		await db.deleteFrom("accounts").where("id", "in", accountIds).execute();
	}
});

async function makeWebhook(): Promise<string> {
	const account = await db
		.insertInto("accounts")
		.values({ email: `replay-${crypto.randomUUID()}@example.com` })
		.returning("id")
		.executeTakeFirstOrThrow();
	accountIds.push(account.id);
	const webhook = await db
		.insertInto("webhooks")
		.values({
			account_id: account.id,
			name: `wh-${crypto.randomUUID().slice(0, 8)}`,
			kind: "chain",
			url: "https://example.com/hook",
			signing_secret_enc: Buffer.from("test-secret"),
			triggers: JSON.stringify([{ type: "stx_transfer" }]),
		})
		.returning("id")
		.executeTakeFirstOrThrow();
	webhookIds.push(webhook.id);
	return webhook.id;
}

async function rejection(
	statement: (trx: ReturnType<typeof getDb>) => Promise<unknown>,
): Promise<string | null> {
	let message: string | null = null;
	await db
		.transaction()
		.execute(async (trx) => {
			try {
				await statement(trx as unknown as ReturnType<typeof getDb>);
			} catch (error) {
				message = String(error instanceof Error ? error.message : error);
			}
			throw new Error("rollback");
		})
		.catch(() => {});
	return message;
}

describe.skipIf(!HAS_DB)("webhook-replays guards", () => {
	test("restartReplay refuses a failed replay whose scan never completed", async () => {
		const webhookId = await makeWebhook();
		const replayId = `r-${crypto.randomUUID().slice(0, 12)}`;
		await beginReplay(db, {
			id: replayId,
			webhookId,
			fromBlock: 100,
			toBlock: 200,
		});
		expect(await failScan(db, replayId, "process crashed")).toBe(true);
		expect(await restartReplay(db, webhookId, replayId)).toBe(false);

		const row = await db
			.selectFrom("webhook_replays")
			.select(["status", "enqueued_count", "scanned_count"])
			.where("id", "=", replayId)
			.executeTakeFirstOrThrow();
		expect(row.status).toBe("failed");
	});

	test("progressWithFinalize clamps delivered to >= 0 when dead exceeds enqueued_count", async () => {
		const webhookId = await makeWebhook();
		const replayId = `r-${crypto.randomUUID().slice(0, 12)}`;
		await beginReplay(db, {
			id: replayId,
			webhookId,
			fromBlock: 100,
			toBlock: 200,
		});
		expect(await finishScan(db, replayId, { scanned: 1, enqueued: 1 })).toBe(
			true,
		);
		await db
			.insertInto("webhook_outbox")
			.values([
				{
					webhook_id: webhookId,
					kind: "chain",
					block_height: 101,
					row_pk: "{}",
					event_type: "stx_transfer",
					payload: "{}",
					dedup_key: `d1-${replayId}`,
					status: "dead",
					dead_reason: "exhausted",
					replay_id: replayId,
				},
				{
					webhook_id: webhookId,
					kind: "chain",
					block_height: 102,
					row_pk: "{}",
					event_type: "stx_transfer",
					payload: "{}",
					dedup_key: `d2-${replayId}`,
					status: "dead",
					dead_reason: "exhausted",
					replay_id: replayId,
				},
			])
			.execute();

		const progress = await readReplay(db, webhookId, replayId);
		expect(progress?.status).toBe("done");
		expect(progress?.gaveUp).toBe(2);
		expect(progress?.delivered).toBe(0);
	});
});

describe.skipIf(!HAS_DB)("0229 ops and replay constraints", () => {
	test("migration up() is idempotent", async () => {
		await applyOpsConstraints(db as never);
		await applyOpsConstraints(db as never);
	});

	test("observer_journal_cold_ranges rejects bad bounds and overlapping ranges", async () => {
		const badHeight = await rejection((trx) =>
			sql`
				INSERT INTO observer_journal_cold_ranges
					(network, kind, from_height, to_height, rows, min_sequence, max_sequence, object_key, file_sha256, manifest_key)
				VALUES ('test-net', 'new_block', 200, 100, 1, 1, 2, 'k', 's', 'm')
			`.execute(trx),
		);
		expect(badHeight).toContain(
			"observer_journal_cold_ranges_height_order_check",
		);

		const badSeq = await rejection((trx) =>
			sql`
				INSERT INTO observer_journal_cold_ranges
					(network, kind, from_height, to_height, rows, min_sequence, max_sequence, object_key, file_sha256, manifest_key)
				VALUES ('test-net', 'new_block', 100, 200, 1, 10, 5, 'k', 's', 'm')
			`.execute(trx),
		);
		expect(badSeq).toContain(
			"observer_journal_cold_ranges_sequence_order_check",
		);

		const badRows = await rejection((trx) =>
			sql`
				INSERT INTO observer_journal_cold_ranges
					(network, kind, from_height, to_height, rows, min_sequence, max_sequence, object_key, file_sha256, manifest_key)
				VALUES ('test-net', 'new_block', 100, 200, -1, 1, 2, 'k', 's', 'm')
			`.execute(trx),
		);
		expect(badRows).toContain(
			"observer_journal_cold_ranges_rows_nonnegative_check",
		);

		const overlap = await rejection(async (trx) => {
			await sql`
				INSERT INTO observer_journal_cold_ranges
					(network, kind, from_height, to_height, rows, min_sequence, max_sequence, object_key, file_sha256, manifest_key)
				VALUES ('test-net', 'new_block', 100, 200, 10, 1, 10, 'k1', 's1', 'm1')
			`.execute(trx);
			await sql`
				INSERT INTO observer_journal_cold_ranges
					(network, kind, from_height, to_height, rows, min_sequence, max_sequence, object_key, file_sha256, manifest_key)
				VALUES ('test-net', 'new_block', 200, 300, 10, 11, 20, 'k2', 's2', 'm2')
			`.execute(trx);
		});
		expect(overlap).toContain("observer_journal_cold_ranges_no_overlap");
	});

	test("events_total_baseline rejects negative or half-null values", async () => {
		const neg = await rejection(async (trx) => {
			await sql`DELETE FROM events_total_baseline`.execute(trx);
			await sql`
				INSERT INTO events_total_baseline (id, through, count)
				VALUES (TRUE, -1, 0)
			`.execute(trx);
		});
		expect(neg).toContain("events_total_baseline_through_nonnegative_check");

		const halfNull = await rejection(async (trx) => {
			await sql`DELETE FROM events_total_baseline`.execute(trx);
			await sql`
				INSERT INTO events_total_baseline (id, through, count)
				VALUES (TRUE, 10, NULL)
			`.execute(trx);
		});
		expect(halfNull).toContain("events_total_baseline_pair_check");
	});

	test("webhook_replays rejects inverted block range and negative counts", async () => {
		const webhookId = await makeWebhook();

		const badRange = await rejection((trx) =>
			sql`
				INSERT INTO webhook_replays (id, webhook_id, from_block, to_block, status)
				VALUES ('bad-range', ${webhookId}, 200, 100, 'scanning')
			`.execute(trx),
		);
		expect(badRange).toContain("webhook_replays_block_range_check");

		const negDelivered = await rejection((trx) =>
			sql`
				INSERT INTO webhook_replays (id, webhook_id, from_block, to_block, status, delivered)
				VALUES ('neg-deliv', ${webhookId}, 100, 200, 'done', -1)
			`.execute(trx),
		);
		expect(negDelivered).toContain(
			"webhook_replays_delivered_nonnegative_check",
		);
	});

	test("insights and insight_mutes enforce accounts FK and cascade on delete", async () => {
		const missingAccountId = crypto.randomUUID();
		const orphanInsight = await rejection((trx) =>
			sql`
				INSERT INTO insights (account_id, resource_kind, resource_id, rule, severity, payload)
				VALUES (${missingAccountId}, 'account', 'r1', 'rule1', 'info', '{}')
			`.execute(trx),
		);
		expect(orphanInsight).toContain("insights_account_id_fkey");

		const orphanMute = await rejection((trx) =>
			sql`
				INSERT INTO insight_mutes (account_id, resource_kind, resource_id, rule)
				VALUES (${missingAccountId}, 'account', 'r1', 'rule1')
			`.execute(trx),
		);
		expect(orphanMute).toContain("insight_mutes_account_id_fkey");

		const nullOk = await rejection(async (trx) => {
			await sql`
				INSERT INTO insights (account_id, resource_kind, resource_id, rule, severity, payload)
				VALUES (NULL, 'webhook', 'w1', 'rule1', 'info', '{}')
			`.execute(trx);
			await sql`
				INSERT INTO insight_mutes (account_id, resource_kind, resource_id, rule)
				VALUES (NULL, 'webhook', 'w1', 'rule1')
			`.execute(trx);
		});
		expect(nullOk).toBeNull();

		const cascadeAccount = await db
			.insertInto("accounts")
			.values({ email: `cascade-${crypto.randomUUID()}@example.com` })
			.returning("id")
			.executeTakeFirstOrThrow();
		await sql`
			INSERT INTO insights (account_id, resource_kind, resource_id, rule, severity, payload)
			VALUES (${cascadeAccount.id}, 'account', 'r-casc', 'rule-casc', 'info', '{}')
		`.execute(db);
		await sql`
			INSERT INTO insight_mutes (account_id, resource_kind, resource_id, rule)
			VALUES (${cascadeAccount.id}, 'account', 'r-casc', 'rule-casc')
		`.execute(db);
		await db
			.deleteFrom("accounts")
			.where("id", "=", cascadeAccount.id)
			.execute();
		const remainingInsights = await db
			.selectFrom("insights")
			.select("id")
			.where("account_id", "=", cascadeAccount.id)
			.execute();
		const remainingMutes = await db
			.selectFrom("insight_mutes")
			.select("rule")
			.where("account_id", "=", cascadeAccount.id)
			.execute();
		expect(remainingInsights).toEqual([]);
		expect(remainingMutes).toEqual([]);
	});
});
