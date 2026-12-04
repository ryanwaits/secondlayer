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
	test("a standard account stops at 100 webhooks on the mainnet shared stack", async () => {
		await seed(ACCOUNT_A, 100);
		const res = await app.request(
			"/api/webhooks",
			as(ACCOUNT_A, { method: "POST", body: createBody("one-too-many") }),
		);
		expect(res.status).toBe(400);
		expect(await res.json()).toMatchObject({
			code: "WEBHOOK_LIMIT",
			limit: 100,
		});

		const other = await app.request(
			"/api/webhooks",
			as(ACCOUNT_B, { method: "POST", body: createBody("b-is-fine") }),
		);
		expect(other.status).toBe(201);
	});

	test("a production account goes past 100 and stops at 1,000", async () => {
		await seed(ACCOUNT_A, 100);
		const past = await app.request(
			"/api/webhooks",
			as(ACCOUNT_A, {
				method: "POST",
				body: createBody("hundred-and-one"),
				tier: "production",
			}),
		);
		expect(past.status).toBe(201);

		await seed(ACCOUNT_B, 1_000);
		const capped = await app.request(
			"/api/webhooks",
			as(ACCOUNT_B, {
				method: "POST",
				body: createBody("thousand-and-one"),
				tier: "production_xl",
			}),
		);
		expect(capped.status).toBe(400);
		expect(await capped.json()).toMatchObject({ limit: 1_000 });
	});

	test("the testnet stack keeps its own 10-webhook cap", async () => {
		process.env.STACKS_NETWORK = "testnet";
		await seed(ACCOUNT_A, 10);
		const res = await app.request(
			"/api/webhooks",
			as(ACCOUNT_A, {
				method: "POST",
				body: createBody("testnet-eleven"),
				tier: "production",
			}),
		);
		expect(res.status).toBe(400);
		expect(await res.json()).toMatchObject({ code: "TESTNET_WEBHOOK_LIMIT" });
	});

	describe("plan lapse", () => {
		const PLAN_HEADER = "x-secondlayer-account-plan";

		async function webhookOf(accountId: string, name: string, type: string) {
			const { webhook } = await createWebhook(getDb(), {
				accountId,
				name,
				triggers: [
					{ type, contractIdentifier: "SP000000000000000000002Q6VF78.pox-4" },
				],
				url: "https://example.com/hook",
			});
			return webhook.id;
		}

		async function stateOf(id: string) {
			return getDb()
				.selectFrom("webhooks")
				.select(["status", "pause_reason"])
				.where("id", "=", id)
				.executeTakeFirstOrThrow();
		}

		const lapse = (
			accountId: string | null,
			headers: Record<string, string> = {},
		) =>
			app.request(
				"/api/webhooks/plan-lapse",
				as(accountId, { method: "POST", headers }),
			);

		test("a request through the gateway, which carries the plan header, is refused", async () => {
			const id = await webhookOf(ACCOUNT_A, "gw-map-set", "map_set");
			const res = await lapse(ACCOUNT_A, { [PLAN_HEADER]: "build" });
			expect(res.status).toBe(404);
			expect((await stateOf(id)).status).toBe("active");
		});

		test("a lapse without the account header is refused", async () => {
			expect((await lapse(null)).status).toBe(401);
		});

		test("a lapse pauses the account's map_set webhook with reason plan and leaves print_event and other accounts active", async () => {
			const state = await webhookOf(ACCOUNT_A, "a-map-set", "map_set");
			const print = await webhookOf(ACCOUNT_A, "a-print", "print_event");
			const other = await webhookOf(ACCOUNT_B, "b-map-set", "map_set");

			const res = await lapse(ACCOUNT_A);
			expect(res.status).toBe(200);
			expect(await res.json()).toEqual({
				paused: [{ id: state, name: "a-map-set" }],
			});
			expect(await stateOf(state)).toEqual({
				status: "paused",
				pause_reason: "plan",
			});
			expect(await stateOf(print)).toEqual({
				status: "active",
				pause_reason: null,
			});
			expect((await stateOf(other)).status).toBe("active");

			const again = await lapse(ACCOUNT_A);
			expect(await again.json()).toEqual({
				paused: [{ id: state, name: "a-map-set" }],
			});
		});

		test("a plan-paused webhook reads paused_plan and resumes once the plan is back", async () => {
			const id = await webhookOf(ACCOUNT_A, "resume-map-set", "map_set");
			await lapse(ACCOUNT_A);

			const list = await app.request("/api/webhooks", as(ACCOUNT_A));
			const [row] = (
				(await list.json()) as {
					data: { pauseReason: string; health: string }[];
				}
			).data;
			expect(row).toMatchObject({ pauseReason: "plan", health: "paused_plan" });

			const refused = await app.request(
				`/api/webhooks/${id}/resume`,
				as(ACCOUNT_A, { method: "POST", headers: { [PLAN_HEADER]: "build" } }),
			);
			expect(refused.status).toBe(402);
			expect((await stateOf(id)).pause_reason).toBe("plan");

			const resumed = await app.request(
				`/api/webhooks/${id}/resume`,
				as(ACCOUNT_A, {
					method: "POST",
					headers: { [PLAN_HEADER]: "contract_state" },
				}),
			);
			expect(resumed.status).toBe(200);
			expect(await stateOf(id)).toEqual({
				status: "active",
				pause_reason: null,
			});
		});
	});
});
