import {
	afterAll,
	afterEach,
	beforeAll,
	describe,
	expect,
	test,
} from "bun:test";
import { getDb } from "@secondlayer/shared/db";
import { createWebhook } from "@secondlayer/shared/db/queries/webhooks";
import { Hono } from "hono";
import { errorHandler } from "../src/middleware/error.ts";
import { sharedWebhookStackGuard } from "../src/middleware/shared-webhook-stack.ts";
import webhooksRouter from "../src/routes/webhooks.ts";

const SKIP = !process.env.DATABASE_URL;
const ACCOUNT_A = "shared-stack-a";
const ACCOUNT_B = "shared-stack-b";
const ENV_KEYS = [
	"INSTANCE_MODE",
	"SHARED_WEBHOOK_STACK",
	"STACKS_NETWORK",
	"SECONDLAYER_SECRETS_KEY",
] as const;

function stackApp(): Hono {
	const app = new Hono();
	app.use("*", sharedWebhookStackGuard());
	app.route("/api/webhooks", webhooksRouter);
	app.onError(errorHandler);
	return app;
}

function as(
	accountId: string | null,
	init: RequestInit & { tier?: string } = {},
): RequestInit {
	const headers = new Headers(init.headers);
	headers.set("content-type", "application/json");
	if (accountId) headers.set("x-secondlayer-account-id", accountId);
	if (init.tier) headers.set("x-secondlayer-account-tier", init.tier);
	return { ...init, headers };
}

function createBody(name: string): string {
	return JSON.stringify({
		name,
		url: "https://example.com/hook",
		triggers: [{ type: "stx_transfer" }],
	});
}

async function seed(accountId: string, count: number): Promise<void> {
	for (let i = 0; i < count; i++) {
		await createWebhook(getDb(), {
			accountId,
			name: `seed-${accountId}-${i}`,
			triggers: [{ type: "stx_transfer" }],
			url: "https://example.com/hook",
		});
	}
}

describe.skipIf(SKIP)("shared webhook stack", () => {
	const saved = new Map<string, string | undefined>();
	const app = stackApp();

	beforeAll(() => {
		for (const key of ENV_KEYS) saved.set(key, process.env[key]);
		process.env.INSTANCE_MODE = "oss";
		process.env.SHARED_WEBHOOK_STACK = "true";
		process.env.SECONDLAYER_SECRETS_KEY ??=
			"0000000000000000000000000000000000000000000000000000000000000000";
	});

	afterEach(async () => {
		delete process.env.STACKS_NETWORK;
		await getDb()
			.deleteFrom("webhooks")
			.where("account_id", "in", [ACCOUNT_A, ACCOUNT_B])
			.execute();
	});

	afterAll(() => {
		for (const key of ENV_KEYS) {
			const value = saved.get(key);
			if (value === undefined) delete process.env[key];
			else process.env[key] = value;
		}
	});

	test("a request without the gateway's account header is refused", async () => {
		const res = await app.request("/api/webhooks", as(null));
		expect(res.status).toBe(401);
	});

	test("routes other than webhooks are refused on a shared stack", async () => {
		const res = await app.request("/api/subgraphs", as(ACCOUNT_A));
		expect(res.status).toBe(403);
	});

	test("an account never lists, reads, changes or deletes another account's webhook", async () => {
		const created = await app.request(
			"/api/webhooks",
			as(ACCOUNT_B, { method: "POST", body: createBody("b-only") }),
		);
		expect(created.status).toBe(201);
		const { webhook } = (await created.json()) as { webhook: { id: string } };

		const list = await app.request("/api/webhooks", as(ACCOUNT_A));
		expect(((await list.json()) as { data: unknown[] }).data).toEqual([]);

		const read = await app.request(
			`/api/webhooks/${webhook.id}`,
			as(ACCOUNT_A),
		);
		expect(read.status).toBe(404);

		const patch = await app.request(
			`/api/webhooks/${webhook.id}`,
			as(ACCOUNT_A, { method: "PATCH", body: JSON.stringify({ name: "x" }) }),
		);
		expect(patch.status).toBe(404);

		const pause = await app.request(
			`/api/webhooks/${webhook.id}/pause`,
			as(ACCOUNT_A, { method: "POST" }),
		);
		expect(pause.status).toBe(404);

		const del = await app.request(
			`/api/webhooks/${webhook.id}`,
			as(ACCOUNT_A, { method: "DELETE" }),
		);
		expect(del.status).toBe(404);

		const own = await app.request(`/api/webhooks/${webhook.id}`, as(ACCOUNT_B));
		expect(own.status).toBe(200);
		const ownList = await app.request("/api/webhooks", as(ACCOUNT_B));
		expect(((await ownList.json()) as { data: unknown[] }).data).toHaveLength(
			1,
		);
	});

	test("the testnet stack refuses replay and the mainnet shared stack takes it", async () => {
		await seed(ACCOUNT_A, 1);
		const [row] = await getDb()
			.selectFrom("webhooks")
			.select("id")
			.where("account_id", "=", ACCOUNT_A)
			.execute();
		const replay = () =>
			app.request(
				`/api/webhooks/${row?.id}/replay`,
				as(ACCOUNT_A, { method: "POST", body: JSON.stringify({}) }),
			);

		process.env.STACKS_NETWORK = "testnet";
		const testnet = await replay();
		expect(testnet.status).toBe(400);
		expect(await testnet.json()).toMatchObject({
			code: "TESTNET_REPLAY_UNAVAILABLE",
		});

		delete process.env.STACKS_NETWORK;
		const mainnet = await replay();
		expect(((await mainnet.json()) as { code?: string }).code).not.toBe(
			"TESTNET_REPLAY_UNAVAILABLE",
		);
	});

	test("the testnet trigger allowlist applies on testnet only", async () => {
		const body = JSON.stringify({
			name: "rune-hook",
			url: "https://example.com/hook",
			triggers: [
				{ type: "stx_transfer" },
				{ type: "stx_transfer" },
				{ type: "stx_transfer" },
				{ type: "stx_transfer" },
				{ type: "stx_transfer" },
				{ type: "stx_transfer" },
			],
		});
		process.env.STACKS_NETWORK = "testnet";
		const testnet = await app.request(
			"/api/webhooks",
			as(ACCOUNT_A, { method: "POST", body }),
		);
		expect(testnet.status).toBe(400);

		delete process.env.STACKS_NETWORK;
		const mainnet = await app.request(
			"/api/webhooks",
			as(ACCOUNT_A, { method: "POST", body }),
		);
		expect(mainnet.status).toBe(201);
	});
});
