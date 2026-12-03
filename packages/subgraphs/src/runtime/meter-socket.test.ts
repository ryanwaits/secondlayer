import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AccountGate } from "./account-gate.ts";
import {
	flushMeterSocketForTests,
	pendingByAccountForTests,
	pendingCountForTests,
	recordDelivery,
	resetMeterSocketCounterForTests,
} from "./meter-socket.ts";

const ENV_KEYS = ["SHARED_WEBHOOK_STACK", "WEBHOOK_METER_SOCKET"] as const;

function host(answer: (body: Record<string, unknown>) => Response) {
	const path = join(tmpdir(), `meter-socket-${randomUUID()}.sock`);
	const bodies: Record<string, unknown>[] = [];
	const server = Bun.serve({
		unix: path,
		fetch: async (req) => {
			const body = (await req.json()) as Record<string, unknown>;
			bodies.push(body);
			return answer(body);
		},
	});
	return { path, bodies, stop: () => server.stop(true) };
}

describe("meter socket reporter", () => {
	const saved = new Map<string, string | undefined>();

	beforeEach(() => {
		for (const key of ENV_KEYS) saved.set(key, process.env[key]);
		resetMeterSocketCounterForTests();
	});

	afterEach(() => {
		for (const key of ENV_KEYS) {
			const value = saved.get(key);
			if (value === undefined) delete process.env[key];
			else process.env[key] = value;
		}
		resetMeterSocketCounterForTests();
	});

	test("an account's own stack pushes one stack-wide count", async () => {
		const server = host(() => new Response("ok"));
		try {
			process.env.WEBHOOK_METER_SOCKET = server.path;
			recordDelivery("ignored");
			recordDelivery("ignored");
			await flushMeterSocketForTests(server.path);
			expect(server.bodies).toEqual([{ delivered_events: 2 }]);
			expect(pendingCountForTests()).toBe(0);
		} finally {
			server.stop();
		}
	});

	test("a shared stack pushes per-account counts with every active account and applies the limits it gets back", async () => {
		const server = host(() =>
			Response.json({
				accepted: "by_account",
				accounts: {
					a: { held: false, in_flight: 10, per_second: 50 },
					idle: { held: true, in_flight: 10, per_second: 50 },
				},
			}),
		);
		const gate = new AccountGate();
		try {
			process.env.WEBHOOK_METER_SOCKET = server.path;
			process.env.SHARED_WEBHOOK_STACK = "true";
			recordDelivery("a");
			recordDelivery("a");
			await flushMeterSocketForTests(server.path, async () => ["idle"], gate);
			expect(server.bodies).toEqual([
				{ delivered_events_by_account: { a: 2 }, account_ids: ["idle", "a"] },
			]);
			expect(pendingByAccountForTests()).toEqual({});
			expect(gate.isHeld("idle")).toBe(true);
			expect(gate.isHeld("a")).toBe(false);
		} finally {
			server.stop();
		}
	});

	test("a host that does not acknowledge per-account counts keeps them for the next push", async () => {
		const server = host(() => new Response("ok"));
		try {
			process.env.WEBHOOK_METER_SOCKET = server.path;
			process.env.SHARED_WEBHOOK_STACK = "true";
			recordDelivery("a");
			await flushMeterSocketForTests(server.path);
			expect(pendingByAccountForTests()).toEqual({ a: 1 });
		} finally {
			server.stop();
		}
	});
});
