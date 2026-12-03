import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { randomUUID } from "node:crypto";
import { getDb } from "@secondlayer/shared/db";
import { createWebhook } from "@secondlayer/shared/db/queries/webhooks";
import { accountGate } from "./account-gate.ts";
import { startEmitter } from "./emitter.ts";
import {
	pendingByAccountForTests,
	resetMeterSocketCounterForTests,
} from "./meter-socket.ts";

const ENV_KEYS = [
	"INSTANCE_MODE",
	"SHARED_WEBHOOK_STACK",
	"SECONDLAYER_ALLOW_PRIVATE_EGRESS",
	"WEBHOOK_METER_SOCKET",
] as const;
const saved = new Map<string, string | undefined>();
for (const key of ENV_KEYS) saved.set(key, process.env[key]);
process.env.INSTANCE_MODE = "oss";
process.env.SHARED_WEBHOOK_STACK = "true";
process.env.SECONDLAYER_ALLOW_PRIVATE_EGRESS = "true";
process.env.WEBHOOK_METER_SOCKET = "/nonexistent/meter.sock";

const db = getDb();
const webhookIds: string[] = [];
let stopEmitter: (() => Promise<void>) | null = null;

function receiver(delayMs = 0) {
	let inFlight = 0;
	let maxInFlight = 0;
	let received = 0;
	const server = Bun.serve({
		port: 0,
		async fetch() {
			inFlight++;
			maxInFlight = Math.max(maxInFlight, inFlight);
			received++;
			if (delayMs > 0) await Bun.sleep(delayMs);
			inFlight--;
			return new Response("ok");
		},
	});
	return {
		url: `http://localhost:${server.port}`,
		received: () => received,
		maxInFlight: () => maxInFlight,
		stop: () => server.stop(true),
	};
}

async function webhookFor(
	accountId: string,
	url: string,
	concurrency = 4,
): Promise<string> {
	const { webhook } = await createWebhook(db, {
		accountId,
		name: `shared-${randomUUID().slice(0, 8)}`,
		triggers: [{ type: "stx_transfer" }],
		url,
		timeoutMs: 5_000,
		concurrency,
	});
	webhookIds.push(webhook.id);
	return webhook.id;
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
				dedup_key: `shared-${randomUUID()}`,
			})),
		)
		.execute();
}

async function until(check: () => boolean | Promise<boolean>, ms = 8_000) {
	const start = Date.now();
	while (!(await check()) && Date.now() - start < ms) await Bun.sleep(50);
}

beforeAll(async () => {
	resetMeterSocketCounterForTests();
	stopEmitter = await startEmitter({ pollIntervalMs: 500 });
});

afterAll(async () => {
	await stopEmitter?.();
	accountGate.setLimits({});
	resetMeterSocketCounterForTests();
	if (webhookIds.length > 0) {
		await db.deleteFrom("webhooks").where("id", "in", webhookIds).execute();
	}
	for (const key of ENV_KEYS) {
		const value = saved.get(key);
		if (value === undefined) delete process.env[key];
		else process.env[key] = value;
	}
});

describe("emitter on a shared webhook stack", () => {
	it("holds an account out of credits while another account keeps getting deliveries", async () => {
		const broke = `broke-${randomUUID()}`;
		const paying = `paying-${randomUUID()}`;
		accountGate.setLimits({
			[broke]: { held: true, inFlight: 10, perSecond: 50 },
			[paying]: { held: false, inFlight: 10, perSecond: 50 },
		});
		const brokeReceiver = receiver();
		const payingReceiver = receiver();
		try {
			const brokeHook = await webhookFor(broke, brokeReceiver.url);
			const payingHook = await webhookFor(paying, payingReceiver.url);
			await enqueue(brokeHook, 2);
			await enqueue(payingHook, 2);

			await until(() => payingReceiver.received() >= 2);
			await Bun.sleep(300);

			expect(payingReceiver.received()).toBe(2);
			expect(brokeReceiver.received()).toBe(0);
			const held = await db
				.selectFrom("webhook_outbox")
				.select(["status", "next_attempt_at", "locked_by"])
				.where("webhook_id", "=", brokeHook)
				.execute();
			expect(held).toHaveLength(2);
			for (const row of held) {
				expect(row.status).toBe("pending");
				expect(row.locked_by).toBeNull();
				expect(new Date(row.next_attempt_at).getTime()).toBeGreaterThan(
					Date.now() + 30_000,
				);
			}
		} finally {
			brokeReceiver.stop();
			payingReceiver.stop();
		}
	});

	it("meters each delivery to the webhook's own account", async () => {
		const first = `meter-a-${randomUUID()}`;
		const second = `meter-b-${randomUUID()}`;
		accountGate.setLimits({});
		const target = receiver();
		try {
			await enqueue(await webhookFor(first, target.url), 2);
			await enqueue(await webhookFor(second, target.url), 1);
			await until(async () => {
				const pending = pendingByAccountForTests();
				return pending[first] === 2 && pending[second] === 1;
			});
			const pending = pendingByAccountForTests();
			expect(pending[first]).toBe(2);
			expect(pending[second]).toBe(1);
		} finally {
			target.stop();
		}
	});

	it("caps a slow account's deliveries in flight without slowing another account", async () => {
		const slow = `slow-${randomUUID()}`;
		const fast = `fast-${randomUUID()}`;
		accountGate.setLimits({
			[slow]: { held: false, inFlight: 2, perSecond: 50 },
			[fast]: { held: false, inFlight: 2, perSecond: 50 },
		});
		const slowReceiver = receiver(1_500);
		const fastReceiver = receiver();
		try {
			await enqueue(await webhookFor(slow, slowReceiver.url, 8), 3);
			await enqueue(await webhookFor(slow, slowReceiver.url, 8), 3);
			await enqueue(await webhookFor(fast, fastReceiver.url, 8), 6);

			await until(() => fastReceiver.received() >= 6, 1_200);
			expect(fastReceiver.received()).toBe(6);
			expect(slowReceiver.received()).toBeLessThanOrEqual(2);

			await until(() => slowReceiver.received() >= 6, 10_000);
			expect(slowReceiver.received()).toBe(6);
			expect(slowReceiver.maxInFlight()).toBe(2);
		} finally {
			slowReceiver.stop();
			fastReceiver.stop();
		}
	}, 20_000);
});
