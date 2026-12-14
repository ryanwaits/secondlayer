import {
	afterAll,
	beforeAll,
	beforeEach,
	describe,
	expect,
	mock,
	test,
} from "bun:test";
import { Hono } from "hono";
import { generateApiKey, hashToken } from "./keys.ts";
import { requireAuth } from "./middleware.ts";

// Local dev `.env` typically sets DEV_MODE=true to bypass auth — but this
// test exercises the auth path, so force it off.
const priorDevMode = process.env.DEV_MODE;
beforeAll(() => {
	process.env.DEV_MODE = "false";
});
afterAll(() => {
	if (priorDevMode === undefined) delete process.env.DEV_MODE;
	else process.env.DEV_MODE = priorDevMode;
});

// Mock DB — injected via requireAuth({ getDb }) instead of mock.module
const mockExecuteTakeFirst = mock(() => Promise.resolve(null));
const mockExecute = mock(() => Promise.resolve([]));
const mockDb = {
	selectFrom: (table: string) => ({
		selectAll: () => ({
			where: (_col: string, _op: string, _val: string) => ({
				executeTakeFirst: mockExecuteTakeFirst,
			}),
		}),
		select: () => ({
			where: () => ({
				executeTakeFirst: async () =>
					table === "accounts" ? { ghost: false } : null,
			}),
		}),
	}),
	updateTable: () => ({
		set: () => ({
			where: () => ({
				execute: mockExecute,
			}),
		}),
	}),
};

// biome-ignore lint/suspicious/noExplicitAny: test mock typing for stubs/spies; constraining types adds noise without safety benefit
const mockGetDb = () => mockDb as any;

function createApp() {
	const app = new Hono();
	app.onError((err, c) => {
		// biome-ignore lint/suspicious/noExplicitAny: test mock typing for stubs/spies; constraining types adds noise without safety benefit
		if ((err as any).code === "KEY_REVOKED")
			return c.json({ error: err.message, code: "KEY_REVOKED" }, 401);
		if (err.message.includes("revoked"))
			return c.json({ error: err.message }, 403);
		// biome-ignore lint/suspicious/noExplicitAny: test mock typing for stubs/spies; constraining types adds noise without safety benefit
		if ((err as any).code === "AUTHENTICATION_ERROR")
			return c.json({ error: err.message }, 401);
		// biome-ignore lint/suspicious/noExplicitAny: test mock typing for stubs/spies; constraining types adds noise without safety benefit
		if ((err as any).code === "AUTHORIZATION_ERROR")
			return c.json({ error: err.message }, 403);
		return c.json({ error: err.message }, 500);
	});
	app.use("/*", requireAuth({ getDb: mockGetDb }));
	app.get("/test", (c) =>
		// biome-ignore lint/suspicious/noExplicitAny: test mock typing for stubs/spies; constraining types adds noise without safety benefit
		c.json({ ok: true, apiKey: (c as any).get("apiKey") }),
	);
	return app;
}

describe("requireAuth middleware", () => {
	beforeEach(() => {
		mockExecuteTakeFirst.mockReset();
		mockExecute.mockReset();
	});

	test("no key → 401", async () => {
		const app = createApp();
		const res = await app.request("/test");
		expect(res.status).toBe(401);
	});

	test("invalid key → 401", async () => {
		const app = createApp();
		mockExecuteTakeFirst.mockResolvedValue(null);
		const res = await app.request("/test", {
			headers: {
				Authorization: "Bearer sk-sl_0000000000000000000000000000000a",
			},
		});
		expect(res.status).toBe(401);
	});

	test("revoked account key → 401 KEY_REVOKED", async () => {
		const app = createApp();
		mockExecuteTakeFirst.mockResolvedValue({
			id: "test-id",
			account_id: "acct-1",
			product: "account",
			status: "revoked",
			key_hash: "x",
			// biome-ignore lint/suspicious/noExplicitAny: test mock typing for stubs/spies; constraining types adds noise without safety benefit
		} as any);
		const res = await app.request("/test", {
			headers: {
				Authorization: "Bearer sk-sl_00000000000000000000000000000001",
			},
		});
		expect(res.status).toBe(401);
		expect(((await res.json()) as { code: string }).code).toBe("KEY_REVOKED");
	});

	test("sentinel-product key → 401 (account keys only)", async () => {
		const { raw } = generateApiKey();
		mockExecuteTakeFirst.mockResolvedValue({
			id: "test-id",
			status: "active",
			key_hash: hashToken(raw),
			product: "sentinel",
			// biome-ignore lint/suspicious/noExplicitAny: test mock typing for stubs/spies; constraining types adds noise without safety benefit
		} as any);
		const res = await createApp().request("/test", {
			headers: { Authorization: `Bearer ${raw}` },
		});
		expect(res.status).toBe(401);
	});

	test("valid key → passes with apiKey on context", async () => {
		const { raw } = generateApiKey();
		const keyRecord = {
			id: "test-id",
			status: "active",
			key_hash: hashToken(raw),
			product: "account",
			rate_limit: 120,
		};
		// biome-ignore lint/suspicious/noExplicitAny: test mock typing for stubs/spies; constraining types adds noise without safety benefit
		mockExecuteTakeFirst.mockResolvedValue(keyRecord as any);
		// biome-ignore lint/suspicious/noExplicitAny: test mock typing for stubs/spies; constraining types adds noise without safety benefit
		mockExecute.mockResolvedValue([] as any);

		const app = createApp();
		const res = await app.request("/test", {
			headers: { Authorization: `Bearer ${raw}` },
		});
		expect(res.status).toBe(200);
		// biome-ignore lint/suspicious/noExplicitAny: test mock typing for stubs/spies; constraining types adds noise without safety benefit
		const body = (await res.json()) as any;
		expect(body.apiKey.id).toBe("test-id");
	});
});

describe("requireAuth key scopes", () => {
	beforeEach(() => {
		mockExecuteTakeFirst.mockReset();
		mockExecute.mockReset();
	});

	function scopedApp() {
		const app = createApp();
		app.all("*", (c) => c.json({ ok: true }));
		return app;
	}

	async function call(
		scopes: string[] | undefined,
		method: string,
		path: string,
	): Promise<number> {
		const { raw } = generateApiKey();
		mockExecuteTakeFirst.mockResolvedValue({
			id: "key-1",
			account_id: "acct-1",
			status: "active",
			key_hash: hashToken(raw),
			product: "account",
			scopes,
			// biome-ignore lint/suspicious/noExplicitAny: test mock typing for stubs/spies; constraining types adds noise without safety benefit
		} as any);
		// biome-ignore lint/suspicious/noExplicitAny: test mock typing for stubs/spies; constraining types adds noise without safety benefit
		mockExecute.mockResolvedValue([] as any);
		const res = await scopedApp().request(path, {
			method,
			headers: { Authorization: `Bearer ${raw}` },
		});
		return res.status;
	}

	test("a read-only key reads", async () => {
		expect(await call(["read"], "GET", "/api/billing/status")).toBe(200);
		expect(await call(["read"], "GET", "/api/keys")).toBe(200);
	});

	test("a read-only key cannot create or revoke keys", async () => {
		expect(await call(["read"], "POST", "/api/keys")).toBe(403);
		expect(await call(["read"], "DELETE", "/api/keys/abc")).toBe(403);
	});

	test("a read-only key cannot write", async () => {
		expect(await call(["read"], "POST", "/api/subgraphs")).toBe(403);
		expect(await call(["read"], "PATCH", "/api/accounts/me")).toBe(403);
	});

	test("a read-only key may still fetch and quote an archive fetch and send feedback", async () => {
		expect(await call(["read"], "POST", "/api/archive/quote")).toBe(200);
		expect(await call(["read"], "POST", "/api/archive/fetch")).toBe(200);
		expect(await call(["read"], "POST", "/v1/feedback")).toBe(200);
	});

	test("a builder key writes but cannot manage keys", async () => {
		expect(await call(["read", "write"], "POST", "/api/subgraphs")).toBe(200);
		expect(await call(["read", "write"], "POST", "/api/keys")).toBe(403);
		expect(await call(["read", "write"], "POST", "/api/keys/abc/rotate")).toBe(
			403,
		);
	});

	test("an admin key manages keys", async () => {
		expect(await call(["read", "write", "keys"], "POST", "/api/keys")).toBe(
			200,
		);
	});

	test("a key row without scopes keeps full access", async () => {
		expect(await call(undefined, "POST", "/api/keys")).toBe(200);
	});

	test("a subgraph-scoped key is refused on requireAuth routes", async () => {
		const { raw } = generateApiKey();
		mockExecuteTakeFirst.mockResolvedValue({
			id: "key-scoped",
			account_id: "acct-1",
			status: "active",
			key_hash: hashToken(raw),
			product: "account",
			scopes: ["read"],
			allowed_subgraph: "my-app",
			// biome-ignore lint/suspicious/noExplicitAny: test mock typing for stubs/spies; constraining types adds noise without safety benefit
		} as any);
		// biome-ignore lint/suspicious/noExplicitAny: test mock typing for stubs/spies; constraining types adds noise without safety benefit
		mockExecute.mockResolvedValue([] as any);

		for (const path of ["/api/keys", "/api/billing/status"]) {
			const res = await scopedApp().request(path, {
				method: "GET",
				headers: { Authorization: `Bearer ${raw}` },
			});
			expect(res.status, path).toBe(403);
		}
	});
});
