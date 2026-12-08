import { afterAll, beforeEach, describe, expect, it } from "bun:test";
import { randomUUID } from "node:crypto";
import { getDb } from "@secondlayer/shared/db";
import type { Block, Event, Transaction } from "@secondlayer/shared/db";
import { createWebhook } from "@secondlayer/shared/db/queries/webhooks";
import type { BlockData } from "./batch-loader.ts";
import type { BlockSource } from "./block-source.ts";
import { WebhookOutboxCapError, replayChainWebhook } from "./replay.ts";

process.env.INSTANCE_MODE = process.env.INSTANCE_MODE ?? "oss";
process.env.DATABASE_URL =
	process.env.DATABASE_URL ??
	"postgresql://postgres:postgres@127.0.0.1:5440/secondlayer";

const db = getDb();
const NAME_PREFIX = `replay-cap-${randomUUID()}-`;
const EVENTS_PER_BLOCK = 3;

function stxBlock(height: number): BlockData {
	const txId = `0xreplay-${height}`;
	return {
		block: { hash: `0xblock-${height}`, timestamp: 0 } as Block,
		txs: [
			{
				tx_id: txId,
				block_height: height,
				tx_index: 0,
				type: "token_transfer",
				sender: "SP1",
				status: "success",
			} as Transaction,
		],
		events: Array.from(
			{ length: EVENTS_PER_BLOCK },
			(_, i) =>
				({
					id: `${txId}#${i}`,
					tx_id: txId,
					block_height: height,
					event_index: i,
					type: "stx_transfer_event",
					data: { sender: "A", recipient: "B", amount: "5" },
				}) as Event,
		),
		vmEvents: [],
	};
}

const source: BlockSource = {
	getTip: async () => 1_000_000,
	loadBlockRange: async (from, to) => {
		const blocks = new Map<number, BlockData>();
		for (let h = from; h <= to; h++) blocks.set(h, stxBlock(h));
		return blocks;
	},
};

describe("replay pending outbox cap (DB)", () => {
	const savedCap = process.env.WEBHOOK_MAX_PENDING_OUTBOX;

	async function cleanup(): Promise<void> {
		await db
			.deleteFrom("webhooks")
			.where("name", "like", `${NAME_PREFIX}%`)
			.execute();
	}

	async function makeSub() {
		const { webhook } = await createWebhook(db, {
			accountId: randomUUID(),
			name: `${NAME_PREFIX}${randomUUID()}`,
			triggers: [{ type: "stx_transfer" }],
			url: "https://webhook.site/replay-cap",
		});
		return webhook;
	}

	async function pendingCount(webhookId: string): Promise<number> {
		const rows = await db
			.selectFrom("webhook_outbox")
			.select("id")
			.where("webhook_id", "=", webhookId)
			.where("status", "=", "pending")
			.execute();
		return rows.length;
	}

	beforeEach(cleanup);

	afterAll(async () => {
		await cleanup();
		if (savedCap === undefined) delete process.env.WEBHOOK_MAX_PENDING_OUTBOX;
		else process.env.WEBHOOK_MAX_PENDING_OUTBOX = savedCap;
	});

	it("throws before inserting when the webhook is already at the cap", async () => {
		process.env.WEBHOOK_MAX_PENDING_OUTBOX = "2";
		const sub = await makeSub();
		await db
			.insertInto("webhook_outbox")
			.values(
				[0, 1].map((i) => ({
					webhook_id: sub.id,
					kind: "chain" as const,
					block_height: 1,
					tx_id: `0xseed-${i}`,
					row_pk: { tx_id: `0xseed-${i}`, event_index: 0 },
					event_type: "chain.stx_transfer.apply",
					payload: {},
					dedup_key: `seed:${sub.id}:${i}`,
				})),
			)
			.execute();

		await expect(
			replayChainWebhook(
				db,
				sub,
				{ accountId: "", webhookId: sub.id, fromBlock: 10, toBlock: 12 },
				{ source },
			),
		).rejects.toBeInstanceOf(WebhookOutboxCapError);
		expect(await pendingCount(sub.id)).toBe(2);
	});

	it("throws mid-replay without letting pending rows exceed the cap", async () => {
		process.env.WEBHOOK_MAX_PENDING_OUTBOX = "5";
		const sub = await makeSub();

		await expect(
			replayChainWebhook(
				db,
				sub,
				{ accountId: "", webhookId: sub.id, fromBlock: 10, toBlock: 20 },
				{ source },
			),
		).rejects.toMatchObject({ name: "WebhookOutboxCapError", cap: 5 });
		expect(await pendingCount(sub.id)).toBe(5);
	});

	it("completes a replay that fits under the cap", async () => {
		process.env.WEBHOOK_MAX_PENDING_OUTBOX = "100";
		const sub = await makeSub();

		const result = await replayChainWebhook(
			db,
			sub,
			{ accountId: "", webhookId: sub.id, fromBlock: 10, toBlock: 12 },
			{ source },
		);
		expect(result.enqueuedCount).toBe(3 * EVENTS_PER_BLOCK);
		expect(await pendingCount(sub.id)).toBe(3 * EVENTS_PER_BLOCK);
	});
});
