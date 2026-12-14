import {
	afterAll,
	afterEach,
	beforeAll,
	beforeEach,
	describe,
	expect,
	test,
} from "bun:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import {
	REFERENCE_RESOURCE_URIS,
	createApiRequest,
	createServer,
} from "@secondlayer/mcp";
import { creditCredits } from "@secondlayer/platform/db/queries/account-credits";
import { SecondLayer } from "@secondlayer/sdk";
import { getDb } from "@secondlayer/shared/db";
import { Hono } from "hono";
import { generateApiKey } from "../auth/keys.ts";
import {
	MCP_PROOF_HEADER,
	signMcpProof,
	verifyMcpProof,
} from "../auth/mcp-proof.ts";
import { isMcpRequest } from "../auth/oauth/audience.ts";
import { _resetRateLimitStoreForTests } from "../auth/rate-limit-store.ts";
import { OAUTH_READABLE_PATHS, createApiApp } from "../create-app.ts";
import { errorHandler } from "../middleware/error.ts";
import introspectRouter from "./internal-introspect.ts";
import { createMcpFetch, createMcpRouter, innerRoute } from "./mcp.ts";

const allowedInnerPath = (path: string, method: string) =>
	innerRoute(path, method) !== null;

describe("/mcp rate limit", () => {
	let prevMode: string | undefined;

	beforeEach(async () => {
		prevMode = process.env.INSTANCE_MODE;
		await _resetRateLimitStoreForTests();
	});

	afterEach(async () => {
		await _resetRateLimitStoreForTests();
		if (prevMode === undefined) delete process.env.INSTANCE_MODE;
		else process.env.INSTANCE_MODE = prevMode;
	});

	test("enforces ipRateLimit and returns 429 past 60 requests per IP", async () => {
		process.env.INSTANCE_MODE = "platform";
		const app = createApiApp("platform");
		const ip = "203.0.113.42";
		const payload = JSON.stringify({
			jsonrpc: "2.0",
			id: 1,
			method: "tools/call",
			params: { name: "index_status" },
		});

		for (let i = 0; i < 60; i++) {
			const res = await app.request("/mcp", {
				method: "POST",
				headers: {
					"content-type": "application/json",
					"x-forwarded-for": ip,
				},
				body: payload,
			});
			expect(res.status, `attempt ${i + 1}`).toBe(401);
			expect(res.headers.get("X-RateLimit-Limit")).toBe("60");
		}

		const blocked = await app.request("/mcp", {
			method: "POST",
			headers: {
				"content-type": "application/json",
				"x-forwarded-for": ip,
			},
			body: payload,
		});
		expect(blocked.status).toBe(429);
		expect(blocked.headers.get("Retry-After")).toBeTruthy();

		const otherIp = await app.request("/mcp", {
			method: "POST",
			headers: {
				"content-type": "application/json",
				"x-forwarded-for": "203.0.113.43",
			},
			body: payload,
		});
		expect(otherIp.status).toBe(401);
	});
});

describe("/mcp without a credential", () => {
	let prevMode: string | undefined;

	beforeEach(async () => {
		prevMode = process.env.INSTANCE_MODE;
		process.env.INSTANCE_MODE = "platform";
		await _resetRateLimitStoreForTests();
	});

	afterEach(async () => {
		await _resetRateLimitStoreForTests();
		if (prevMode === undefined) delete process.env.INSTANCE_MODE;
		else process.env.INSTANCE_MODE = prevMode;
	});

	const call = (method: string, params: Record<string, unknown> = {}) =>
		createApiApp("platform").request("/mcp", {
			method: "POST",
			headers: {
				"content-type": "application/json",
				accept: "application/json, text/event-stream",
			},
			body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
		});

	test("resources/list names only what reads without signing in", async () => {
		const res = await call("resources/list");
		expect(res.status).toBe(200);
		const { result } = (await res.json()) as {
			result: { resources: { uri: string }[] };
		};
		expect(result.resources.map((r) => r.uri).sort()).toEqual(
			[...REFERENCE_RESOURCE_URIS].sort(),
		);
	});

	test("every listed resource reads with a mime type and content", async () => {
		for (const uri of REFERENCE_RESOURCE_URIS) {
			const res = await call("resources/read", { uri });
			expect(res.status, uri).toBe(200);
			const { result } = (await res.json()) as {
				result: { contents: { mimeType: string; text: string }[] };
			};
			expect(result.contents[0]?.mimeType, uri).toBe("application/json");
			expect(JSON.parse(result.contents[0]?.text ?? "null"), uri).toBeTruthy();
		}
	});

	test("resources/templates/list is answered", async () => {
		const res = await call("resources/templates/list");
		expect(res.status).toBe(200);
	});

	test("the account context and unknown resources still need sign-in", async () => {
		for (const uri of ["secondlayer://context", "secondlayer://samples/x.y"]) {
			const res = await call("resources/read", { uri });
			expect(res.status, uri).toBe(401);
			expect(res.headers.get("WWW-Authenticate")).toContain(
				"resource_metadata",
			);
		}
	});
});

describe("hosted /mcp inner paths", () => {
	test("billing status and usage are readable with GET only", () => {
		for (const path of ["/api/billing/status", "/api/billing/usage"]) {
			expect(allowedInnerPath(path, "GET"), path).toBe(true);
			expect(allowedInnerPath(path, "POST"), path).toBe(false);
			expect(OAUTH_READABLE_PATHS.has(path), path).toBe(true);
		}
	});

	test("other billing, key and grant routes stay unreachable", () => {
		for (const path of [
			"/api/billing/topup",
			"/api/billing/refill",
			"/api/billing/caps",
			"/api/keys",
			"/api/keys/abc/rotate",
			"/api/oauth/grants",
			"/mcp",
		]) {
			expect(allowedInnerPath(path, "GET"), path).toBe(false);
			expect(allowedInnerPath(path, "POST"), path).toBe(false);
			expect(OAUTH_READABLE_PATHS.has(path), path).toBe(false);
		}
	});

	test("proofs ride the /v1 read planes", () => {
		expect(allowedInnerPath("/v1/proofs/writes/9137005", "GET")).toBe(true);
	});
});

describe("hosted /mcp workload reads", () => {
	const ORIGIN = "https://api.mcp.test";
	const OAUTH_TOKEN = "oat-sl_mcp-route-token";
	const KEY = "sk-sl_mcp-route-key";
	let previousHostKey: string | undefined;

	beforeAll(() => {
		previousHostKey = process.env.WORKLOAD_HOST_KEY;
		process.env.WORKLOAD_HOST_KEY = "mcp-route-test-host-key";
	});

	afterAll(() => {
		if (previousHostKey === undefined) delete process.env.WORKLOAD_HOST_KEY;
		else process.env.WORKLOAD_HOST_KEY = previousHostKey;
	});

	type Sent = {
		url: string;
		method: string;
		headers: Headers;
		body?: RequestInit["body"];
	};

	function harness(
		token: string,
		answer: () => Response = () => Response.json({ data: [] }),
	) {
		const network: Sent[] = [];
		const dispatched: Request[] = [];
		const mcpFetch = createMcpFetch({
			origin: ORIGIN,
			token,
			callerIp: "203.0.113.9",
			dispatch: async (req) => {
				dispatched.push(req);
				return Response.json({ ok: true });
			},
			network: (async (input: string | URL | Request, init?: RequestInit) => {
				network.push({
					url: String(input),
					method: init?.method ?? "GET",
					headers: new Headers(init?.headers),
					body: init?.body,
				});
				return answer();
			}) as typeof fetch,
		});
		return { mcpFetch, network, dispatched };
	}

	async function hostedClient(token: string, mcpFetch: typeof fetch) {
		const sdk = new SecondLayer({
			apiKey: token,
			baseUrl: ORIGIN,
			origin: "mcp",
			fetchImpl: mcpFetch,
			etagCache: false,
		});
		const server = createServer({
			hosted: true,
			clientProvider: () => sdk,
			apiRequest: createApiRequest({
				baseUrl: ORIGIN,
				apiKey: token,
				fetchImpl: mcpFetch,
			}),
		});
		const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
		await server.connect(serverSide);
		const client = new Client({ name: "mcp-route-test", version: "0.0.0" });
		await client.connect(clientSide);
		return client;
	}

	test("subgraph and webhook GETs route to workload; only subgraph deploy and delete route to workload-write", () => {
		for (const path of [
			"/api/subgraphs",
			"/api/subgraphs/swaps",
			"/v1/subgraphs/swaps/trades",
			"/v1/subgraphs/swaps/trades/count",
			"/api/webhooks",
			"/api/webhooks/wh_1/deliveries",
		]) {
			expect(innerRoute(path, "GET"), path).toBe("workload");
		}
		expect(innerRoute("/api/subgraphs", "POST")).toBe("workload-write");
		expect(innerRoute("/api/subgraphs/my-sg", "DELETE")).toBe("workload-write");
		for (const [method, path] of [
			["PUT", "/api/subgraphs"],
			["PATCH", "/api/subgraphs"],
			["DELETE", "/api/subgraphs"],
			["HEAD", "/api/subgraphs"],
			["POST", "/api/subgraphs/swaps"],
			["PUT", "/api/subgraphs/swaps"],
			["PATCH", "/api/subgraphs/swaps"],
			["POST", "/api/subgraphs/foo/reindex"],
			["DELETE", "/api/subgraphs/a/b"],
			["DELETE", "/api/subgraphs/.."],
			["DELETE", "/api/subgraphs/."],
			["POST", "/v1/subgraphs/swaps/trades"],
			["POST", "/api/webhooks"],
			["DELETE", "/api/webhooks/1"],
			["POST", "/api/webhooks/wh_1/deliveries"],
		] as const) {
			expect(innerRoute(path, method), `${method} ${path}`).toBeNull();
		}
		for (const path of [
			"/v1/subgraphs/swaps/trades/stream",
			"/testnet/api/webhooks",
			"/api/subgraphsx",
		]) {
			expect(innerRoute(path, "GET"), path).toBeNull();
		}
		expect(innerRoute("/v1/index/blocks", "GET")).toBe("in-process");
	});

	test("hosted tools/list serves subgraph deploy and delete, excludes subgraphs_test, and stays <= 20", async () => {
		const { mcpFetch } = harness(KEY);
		const client = await hostedClient(KEY, mcpFetch);
		const names = (await client.listTools()).tools.map((t) => t.name);
		for (const name of [
			"subgraphs_list",
			"subgraphs_status",
			"subgraphs_query",
			"subgraphs_deploy",
			"subgraphs_delete",
			"webhooks_list",
			"webhooks_deliveries",
		]) {
			expect(names, name).toContain(name);
		}
		expect(names).not.toContain("subgraphs_test");
		expect(names.length).toBeLessThanOrEqual(20);
		await client.close();
	});

	test("an OAuth subgraphs_list goes to the public origin with a fresh proof for that token", async () => {
		const { mcpFetch, network, dispatched } = harness(OAUTH_TOKEN);
		const client = await hostedClient(OAUTH_TOKEN, mcpFetch);
		const result = await client.callTool({
			name: "subgraphs_list",
			arguments: {},
		});
		expect(result.isError).toBeFalsy();
		expect(network).toHaveLength(1);
		const sent = network[0] as Sent;
		expect(sent.url).toBe(`${ORIGIN}/api/subgraphs`);
		expect(sent.method).toBe("GET");
		expect(sent.headers.get("authorization")).toBe(`Bearer ${OAUTH_TOKEN}`);
		expect(
			verifyMcpProof(OAUTH_TOKEN, sent.headers.get(MCP_PROOF_HEADER)),
		).toBe(true);
		expect(dispatched).toHaveLength(0);
		await client.close();
	});

	test("an account key read carries a valid MCP proof so the gateway treats it as read-only", async () => {
		const { mcpFetch, network } = harness(KEY);
		const client = await hostedClient(KEY, mcpFetch);
		await client.callTool({
			name: "webhooks_deliveries",
			arguments: { id: "11111111-1111-4111-8111-111111111111" },
		});
		expect(network).toHaveLength(1);
		const sent = network[0] as Sent;
		expect(sent.url).toStartWith(
			`${ORIGIN}/api/webhooks/11111111-1111-4111-8111-111111111111/deliveries`,
		);
		expect(sent.headers.get("authorization")).toBe(`Bearer ${KEY}`);
		expect(verifyMcpProof(KEY, sent.headers.get(MCP_PROOF_HEADER))).toBe(true);
		await client.close();
	});

	test("a caller-supplied proof is dropped, never relayed", async () => {
		const forged = `${Math.floor(Date.now() / 1000)}.${"f".repeat(64)}`;
		for (const token of [KEY, OAUTH_TOKEN]) {
			const { mcpFetch, network } = harness(token);
			await mcpFetch(`${ORIGIN}/api/webhooks`, {
				headers: { [MCP_PROOF_HEADER]: forged, authorization: "Bearer other" },
			});
			const sent = network[0] as Sent;
			expect(sent.headers.get(MCP_PROOF_HEADER), token).not.toBe(forged);
			expect(sent.headers.get("authorization"), token).toBe(`Bearer ${token}`);
		}
	});

	test("a read never asks the gateway to wake a stack", async () => {
		const { mcpFetch, network } = harness(OAUTH_TOKEN);
		await mcpFetch(`${ORIGIN}/api/webhooks/wh_1/deliveries?wake=1&limit=5`);
		const sent = new URL((network[0] as Sent).url);
		expect(sent.searchParams.has("wake")).toBe(false);
		expect(sent.searchParams.get("limit")).toBe("5");
	});

	test("a proof header in the gateway's answer never reaches the tool", async () => {
		const { mcpFetch } = harness(OAUTH_TOKEN, () =>
			Response.json({ data: [] }, { headers: { [MCP_PROOF_HEADER]: "echo" } }),
		);
		const res = await mcpFetch(`${ORIGIN}/api/subgraphs`);
		expect(res.headers.get(MCP_PROOF_HEADER)).toBeNull();
		expect(await res.json()).toEqual({ data: [] });
	});

	test("writes, streams and other origins are refused without leaving the api for OAuth tokens", async () => {
		const { mcpFetch, network, dispatched } = harness(OAUTH_TOKEN);
		const oauthWriteRes = await Promise.all([
			mcpFetch(`${ORIGIN}/api/subgraphs`, { method: "POST", body: "{}" }),
			mcpFetch(`${ORIGIN}/api/subgraphs/my-sg`, { method: "DELETE" }),
		]);
		for (const res of oauthWriteRes) {
			expect(res.status).toBe(403);
			const body = (await res.json()) as { code: string };
			expect(body.code).toBe("READ_ONLY_CREDENTIAL");
		}
		const refused = [
			mcpFetch(`${ORIGIN}/v1/subgraphs`, { method: "POST", body: "{}" }),
			mcpFetch(`${ORIGIN}/api/webhooks/wh_1`, { method: "DELETE" }),
			mcpFetch(`${ORIGIN}/v1/subgraphs/swaps/trades/stream`),
			mcpFetch("https://evil.example/api/subgraphs"),
		];
		for (const res of await Promise.all(refused)) {
			expect(res.status).toBe(403);
		}
		expect(network).toHaveLength(0);
		expect(dispatched).toHaveLength(0);
	});

	test("sk-sl_* subgraph deploy and delete forward method and body without MCP_PROOF_HEADER", async () => {
		const { mcpFetch, network, dispatched } = harness(KEY, () =>
			Response.json({ ok: true }),
		);
		const payload = JSON.stringify({ name: "my-sg" });
		const postRes = await mcpFetch(
			`${ORIGIN}/api/subgraphs?placement=dedicated`,
			{
				method: "POST",
				headers: {
					"content-type": "application/json",
					[MCP_PROOF_HEADER]: "forged",
				},
				body: payload,
			},
		);
		expect(postRes.status).toBe(200);
		const delRes = await mcpFetch(`${ORIGIN}/api/subgraphs/my-sg?force=true`, {
			method: "DELETE",
			headers: { [MCP_PROOF_HEADER]: "forged" },
		});
		expect(delRes.status).toBe(200);
		expect(dispatched).toHaveLength(0);
		expect(network).toHaveLength(2);
		const [postSent, delSent] = network as [Sent, Sent];
		expect(postSent.url).toBe(`${ORIGIN}/api/subgraphs?placement=dedicated`);
		expect(postSent.method).toBe("POST");
		expect(postSent.body).toBe(payload);
		expect(postSent.headers.get("authorization")).toBe(`Bearer ${KEY}`);
		expect(postSent.headers.get(MCP_PROOF_HEADER)).toBeNull();
		expect(delSent.url).toBe(`${ORIGIN}/api/subgraphs/my-sg?force=true`);
		expect(delSent.method).toBe("DELETE");
		expect(delSent.headers.get("authorization")).toBe(`Bearer ${KEY}`);
		expect(delSent.headers.get(MCP_PROOF_HEADER)).toBeNull();
	});

	test("sk-sl_* GET on /v1/subgraphs still sends MCP_PROOF_HEADER and strips ?wake", async () => {
		const { mcpFetch, network } = harness(KEY);
		await mcpFetch(`${ORIGIN}/v1/subgraphs/my-sg/rows?wake=1&limit=10`);
		expect(network).toHaveLength(1);
		const sent = network[0] as Sent;
		const sentUrl = new URL(sent.url);
		expect(sentUrl.pathname).toBe("/v1/subgraphs/my-sg/rows");
		expect(sentUrl.searchParams.has("wake")).toBe(false);
		expect(sentUrl.searchParams.get("limit")).toBe("10");
		expect(sent.headers.get("authorization")).toBe(`Bearer ${KEY}`);
		expect(verifyMcpProof(KEY, sent.headers.get(MCP_PROOF_HEADER))).toBe(true);
	});

	test("other reads stay in process, marked, with the caller's IP", async () => {
		const { mcpFetch, network, dispatched } = harness(OAUTH_TOKEN);
		await mcpFetch(`${ORIGIN}/v1/index/blocks`);
		expect(network).toHaveLength(0);
		const inner = dispatched[0] as Request;
		expect(isMcpRequest(inner)).toBe(true);
		expect(inner.headers.get("x-forwarded-for")).toBe("203.0.113.9");
		expect(inner.headers.get(MCP_PROOF_HEADER)).toBeNull();
	});

	test.if(!!process.env.DATABASE_URL)(
		"introspect marks sk-sl_* read_only: true when a valid MCP proof is attached",
		async () => {
			const db = getDb();
			const account = await db
				.insertInto("accounts")
				.values({ email: `mcp-sk-proof-${crypto.randomUUID()}@test.local` })
				.returning("id")
				.executeTakeFirstOrThrow();
			try {
				await creditCredits(db, account.id, 1_000_000n);
				const generated = generateApiKey();
				await db
					.insertInto("api_keys")
					.values({
						account_id: account.id,
						key_hash: generated.hash,
						key_prefix: generated.prefix,
						name: "mcp-proof-test",
						ip_address: "127.0.0.1",
						product: "account",
						tier: "free",
						scopes: ["read", "write"],
					})
					.execute();

				const root = new Hono();
				root.onError(errorHandler);
				root.route("/internal/keys/introspect", introspectRouter);

				const post = (body: Record<string, unknown>) =>
					root.request("/internal/keys/introspect", {
						method: "POST",
						headers: {
							authorization: `Bearer ${process.env.WORKLOAD_HOST_KEY}`,
							"content-type": "application/json",
						},
						body: JSON.stringify(body),
					});

				const plainRes = await post({ key: generated.raw });
				expect(plainRes.status).toBe(200);
				expect(
					((await plainRes.json()) as { read_only: boolean }).read_only,
				).toBe(false);

				const proof = signMcpProof(generated.raw);
				expect(proof).toBeTruthy();
				const provenRes = await post({ key: generated.raw, mcp_proof: proof });
				expect(provenRes.status).toBe(200);
				expect(
					((await provenRes.json()) as { read_only: boolean }).read_only,
				).toBe(true);
			} finally {
				await db.deleteFrom("accounts").where("id", "=", account.id).execute();
			}
		},
	);

	test.if(!!process.env.DATABASE_URL)(
		"a subgraph-scoped key is refused on POST /mcp with 403",
		async () => {
			const db = getDb();
			const account = await db
				.insertInto("accounts")
				.values({ email: `mcp-scoped-${crypto.randomUUID()}@test.local` })
				.returning("id")
				.executeTakeFirstOrThrow();
			try {
				const generated = generateApiKey();
				await db
					.insertInto("api_keys")
					.values({
						account_id: account.id,
						key_hash: generated.hash,
						key_prefix: generated.prefix,
						name: "widget",
						ip_address: "127.0.0.1",
						product: "account",
						tier: "free",
						scopes: ["read"],
						allowed_subgraph: "my-app",
					})
					.execute();

				const app = createMcpRouter(async () => new Response("ok"));
				const res = await app.request("/", {
					method: "POST",
					headers: {
						authorization: `Bearer ${generated.raw}`,
						"content-type": "application/json",
						accept: "application/json, text/event-stream",
					},
					body: JSON.stringify({
						jsonrpc: "2.0",
						id: 1,
						method: "tools/list",
						params: {},
					}),
				});
				expect(res.status).toBe(403);
			} finally {
				await db.deleteFrom("accounts").where("id", "=", account.id).execute();
			}
		},
	);
});
