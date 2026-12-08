import { afterAll, describe, expect, it } from "bun:test";
import { randomUUID } from "node:crypto";
import { getDb } from "@secondlayer/shared/db";
import {
	createWebhook,
	toggleWebhookStatus,
} from "@secondlayer/shared/db/queries/webhooks";
import { startEmitter } from "./emitter.ts";

const previousEgress = process.env.SECONDLAYER_ALLOW_PRIVATE_EGRESS;
process.env.SECONDLAYER_ALLOW_PRIVATE_EGRESS = "true";

const db = getDb();
const webhookIds: string[] = [];

function receiver(gated: boolean) {
	let received = 0;
	let released = !gated;
	const waiters: (() => void)[] = [];
	const server = Bun.serve({
		port: 0,
		async fetch() {
			received++;
			if (!released) await new Promise<void>((r) => waiters.push(r));
			return new Response("ok");
		},
	});
	return {
		url: `http://localhost:${server.port}`,
		received: () => received,
		release: () => {
			released = true;
			for (const w of waiters.splice(0)) w();
		},
		stop: () => {
			released = true;
			for (const w of waiters.splice(0)) w();
			server.stop(true);
		},
	};
}

async function webhookFor(
	url: string,
	concurrency = 4,
): Promise<{ id: string; accountId: string }> {
	const accountId = `bp-${randomUUID()}`;
	const { webhook } = await createWebhook(db, {
		accountId,
		name: `bp-${randomUUID().slice(0, 8)}`,
		triggers: [{ type: "stx_transfer" }],
		url,
		timeoutMs: 5_000,
		concurrency,
	});
	webhookIds.push(webhook.id);
	return { id: webhook.id, accountId };
}

async function enqueue(webhookId: string, count: number): Promise<void> {
	await db
		.insertInto("webhook_outbox")
		.values(
			Array.from({ length: count }, (_, i) => ({
				webhook_id: webhookId,
				block_height: 1000 + i,
				tx_id: `0x${i}`,
				row_pk: { blockHeight: 1000 + i, txId: `0x${i}`, rowIndex: 0 },
				event_type: "chain.stx_transfer.apply",
				payload: { amount: String(i) },
				dedup_key: `bp-${randomUUID()}`,
			})),
		)
		.execute();
}

async function countRows(
	webhookId: string,
	where: { status?: "pending" | "delivered"; locked?: boolean },
): Promise<number> {
	let q = db
		.selectFrom("webhook_outbox")
		.select((eb) => eb.fn.countAll<string>().as("n"))
		.where("webhook_id", "=", webhookId);
	if (where.status) q = q.where("status", "=", where.status);
	if (where.locked) q = q.where("locked_by", "is not", null);
	return Number((await q.executeTakeFirstOrThrow()).n);
}

async function until(check: () => boolean | Promise<boolean>, ms: number) {
	const start = Date.now();
	while (!(await check()) && Date.now() - start < ms) await Bun.sleep(50);
}

afterAll(async () => {
	if (webhookIds.length > 0) {
		await db.deleteFrom("webhooks").where("id", "in", webhookIds).execute();
	}
	if (previousEgress === undefined) {
		delete process.env.SECONDLAYER_ALLOW_PRIVATE_EGRESS;
	} else process.env.SECONDLAYER_ALLOW_PRIVATE_EGRESS = previousEgress;
});

describe("emitter backpressure", () => {
	it("a paused webhook with a backlog neither spins the claim loop nor starves an active webhook", async () => {
		const pausedTarget = receiver(false);
		const activeTarget = receiver(false);
		try {
			const paused = await webhookFor(pausedTarget.url);
			await enqueue(paused.id, 60);
			await toggleWebhookStatus(db, paused.accountId, paused.id, "paused");
			const active = await webhookFor(activeTarget.url);
			await enqueue(active.id, 5);

			const stop = await startEmitter({ pollIntervalMs: 60_000 });
			try {
				const start = Date.now();
				await until(
					async () =>
						(await countRows(active.id, { status: "delivered" })) === 5,
					3_000,
				);
				expect(await countRows(active.id, { status: "delivered" })).toBe(5);
				expect(Date.now() - start).toBeLessThan(3_000);
				expect(await countRows(paused.id, { status: "pending" })).toBe(60);
				expect(await countRows(paused.id, { locked: true })).toBe(0);
				expect(pausedTarget.received()).toBe(0);
			} finally {
				await stop();
			}
		} finally {
			pausedTarget.stop();
			activeTarget.stop();
		}
	}, 15_000);

	it("buffers a bounded number of rows while receivers are held and refills as they drain", async () => {
		const target = receiver(true);
		try {
			const hook = await webhookFor(target.url, 2);
			await enqueue(hook.id, 30);
			const stop = await startEmitter({
				maxBufferedRows: 12,
				maxSubQueueDepth: 6,
				pollIntervalMs: 60_000,
			});
			try {
				await until(() => target.received() >= 2, 3_000);
				await Bun.sleep(300);
				const locked = await countRows(hook.id, { locked: true });
				expect(locked).toBeGreaterThan(0);
				expect(locked).toBeLessThanOrEqual(12);
				expect(locked).toBeLessThan(30);

				const start = Date.now();
				target.release();
				await until(
					async () =>
						(await countRows(hook.id, { status: "delivered" })) === 30,
					5_000,
				);
				expect(await countRows(hook.id, { status: "delivered" })).toBe(30);
				expect(Date.now() - start).toBeLessThan(5_000);
			} finally {
				await stop();
			}
		} finally {
			target.stop();
		}
	}, 20_000);

	it("a saturated webhook does not starve another active webhook", async () => {
		const slowTarget = receiver(true);
		const fastTarget = receiver(false);
		try {
			const slow = await webhookFor(slowTarget.url, 1);
			await enqueue(slow.id, 120);
			const stop = await startEmitter({
				maxBufferedRows: 50,
				maxSubQueueDepth: 6,
				pollIntervalMs: 60_000,
			});
			try {
				await until(() => slowTarget.received() >= 1, 3_000);
				await Bun.sleep(300);
				const fast = await webhookFor(fastTarget.url);
				await enqueue(fast.id, 5);

				const start = Date.now();
				await until(
					async () => (await countRows(fast.id, { status: "delivered" })) === 5,
					3_000,
				);
				expect(await countRows(fast.id, { status: "delivered" })).toBe(5);
				expect(Date.now() - start).toBeLessThan(3_000);
				expect(slowTarget.received()).toBe(1);
				const slowLocked = await countRows(slow.id, { locked: true });
				expect(slowLocked).toBeGreaterThan(0);
				expect(slowLocked).toBeLessThanOrEqual(50);
			} finally {
				await stop();
			}
		} finally {
			slowTarget.stop();
			fastTarget.stop();
		}
	}, 20_000);
});
