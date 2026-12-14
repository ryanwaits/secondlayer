import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import {
	REFERENCE_RESOURCE_URIS,
	createApiRequest,
	createServer,
} from "@secondlayer/mcp";
import {
	OAUTH_ACCESS_PREFIX,
	resolveOauthAccessToken,
} from "@secondlayer/platform/db/queries/oauth";
import { SecondLayer } from "@secondlayer/sdk";
import { getDb } from "@secondlayer/shared/db";
import { type Context, Hono } from "hono";
import { getClientIp } from "../auth/http.ts";
import { liveKeyWhere } from "../auth/key-state.ts";
import { hashToken } from "../auth/keys.ts";
import { MCP_PROOF_HEADER, signMcpProof } from "../auth/mcp-proof.ts";
import { markMcpRequest } from "../auth/oauth/audience.ts";
import { issuerOrigin, mcpChallenge } from "../auth/oauth/config.ts";
import { isStreamingPath } from "./batch.ts";

/**
 * The hosted MCP endpoint, `POST /mcp`: Streamable HTTP, stateless. Every
 * request gets its own server, bound to that request's bearer, answers and is
 * closed. No session map, so any API replica can answer any request.
 *
 * The bearer is an account key (`sk-sl_`) or an OAuth access token
 * (`oat-sl_`, see auth/oauth/). Each tool call is dispatched back into this
 * app in process, with the caller's IP, so auth, rate limits, the credits
 * gate and metering apply exactly as on a direct read. Those in-process
 * requests are the only ones marked (auth/oauth/audience.ts), so an OAuth
 * token works there and, for subgraph and webhook GETs sent to the workload
 * gateway with an api-signed MCP proof (auth/mcp-proof.ts), nowhere else.
 *
 * No bearer: `initialize`, `ping`, `tools/list`, `resources/list`,
 * `resources/templates/list`, reads of the reference resources and
 * notifications are answered, so anyone (or an agent choosing a server) sees what it does before
 * signing up. Anything else, tool calls and the account context included, is 401 with
 * `WWW-Authenticate` naming the protected-resource metadata, so a client like
 * Claude Code runs the browser sign-in. A bearer that does not resolve is 401
 * on every method.
 */

const MAX_BODY_BYTES = 1024 * 1024;

const READ_ONLY_BILLING_PATHS = new Set([
	"/api/billing/status",
	"/api/billing/usage",
]);

const WORKLOAD_READ_PREFIXES = [
	"/api/subgraphs",
	"/v1/subgraphs",
	"/api/webhooks",
] as const;

export type InnerRoute = "in-process" | "workload" | "workload-write" | null;

const SINGLE_SUBGRAPH_PATH = /^\/api\/subgraphs\/([^/]+)$/;

export function innerRoute(path: string, method: string): InnerRoute {
	if (isStreamingPath(path)) return null;
	if (method === "POST" && path === "/api/subgraphs") return "workload-write";
	if (method === "DELETE") {
		const match = SINGLE_SUBGRAPH_PATH.exec(path);
		if (match && match[1] !== "." && match[1] !== "..") return "workload-write";
	}
	if (
		WORKLOAD_READ_PREFIXES.some(
			(prefix) => path === prefix || path.startsWith(`${prefix}/`),
		)
	)
		return method === "GET" ? "workload" : null;
	if (
		path.startsWith("/v1/") ||
		path === "/api/accounts/me" ||
		path === "/public/streams/signing-key" ||
		(method === "GET" && READ_ONLY_BILLING_PATHS.has(path))
	)
		return "in-process";
	return null;
}

const notReachable = () =>
	Response.json(
		{ error: "Not reachable from the hosted MCP.", code: "FORBIDDEN" },
		{ status: 403 },
	);

const readOnlyCredential = () =>
	Response.json(
		{
			error: "read_only_credential",
			code: "READ_ONLY_CREDENTIAL",
			message:
				"OAuth MCP tokens are read-only. Authenticate with a builder or admin sk-sl_* API key to deploy or delete subgraphs.",
		},
		{ status: 403 },
	);

export interface McpFetchOptions {
	origin: string;
	token: string;
	callerIp: string;
	dispatch: (req: Request) => Promise<Response>;
	network?: typeof fetch;
}

export function createMcpFetch(options: McpFetchOptions): typeof fetch {
	const publicOrigin = new URL(options.origin).origin;
	const network = options.network ?? fetch;
	return (async (input: string | URL | Request, init?: RequestInit) => {
		const url = new URL(input instanceof Request ? input.url : String(input));
		const method = (
			init?.method ?? (input instanceof Request ? input.method : "GET")
		).toUpperCase();
		const route =
			url.origin === publicOrigin ? innerRoute(url.pathname, method) : null;
		if (!route) return notReachable();
		const headers = new Headers(
			init?.headers ?? (input instanceof Request ? input.headers : undefined),
		);
		headers.delete(MCP_PROOF_HEADER);
		if (route === "workload-write") {
			if (options.token.startsWith(OAUTH_ACCESS_PREFIX)) {
				return readOnlyCredential();
			}
			headers.set("authorization", `Bearer ${options.token}`);
			const res = await network(url.toString(), {
				method,
				headers,
				body: init?.body ?? (input instanceof Request ? input.body : undefined),
				signal: init?.signal,
			});
			const resHeaders = new Headers(res.headers);
			resHeaders.delete(MCP_PROOF_HEADER);
			return new Response(res.body, {
				status: res.status,
				statusText: res.statusText,
				headers: resHeaders,
			});
		}
		if (route === "workload") {
			url.searchParams.delete("wake");
			headers.set("authorization", `Bearer ${options.token}`);
			const proof = signMcpProof(options.token);
			if (proof) headers.set(MCP_PROOF_HEADER, proof);
			const res = await network(url.toString(), {
				method: "GET",
				headers,
				signal: init?.signal,
			});
			const resHeaders = new Headers(res.headers);
			resHeaders.delete(MCP_PROOF_HEADER);
			return new Response(res.body, {
				status: res.status,
				statusText: res.statusText,
				headers: resHeaders,
			});
		}
		headers.set("x-forwarded-for", options.callerIp);
		const inner = new Request(url.toString(), { ...init, headers });
		markMcpRequest(inner);
		return options.dispatch(inner);
	}) as typeof fetch;
}

const bearerOf = (c: Context) =>
	c.req.header("authorization")?.match(/^Bearer\s+(\S+)$/i)?.[1];

async function checkCredential(
	token: string,
): Promise<"ok" | "invalid" | "forbidden"> {
	if (token.startsWith(OAUTH_ACCESS_PREFIX)) {
		return (await resolveOauthAccessToken(getDb(), token)) !== null
			? "ok"
			: "invalid";
	}
	if (!token.startsWith("sk-sl_")) return "invalid";
	const key = await getDb()
		.selectFrom("api_keys")
		.select(["id", "allowed_subgraph"])
		.where("key_hash", "=", hashToken(token))
		.where("product", "=", "account")
		.where(liveKeyWhere())
		.executeTakeFirst();
	if (!key) return "invalid";
	if (key.allowed_subgraph !== null) return "forbidden";
	return "ok";
}

function unauthorized(c: Context, invalid: boolean) {
	c.header("WWW-Authenticate", mcpChallenge(issuerOrigin(), invalid));
	return c.json(
		{
			error: invalid
				? "Invalid or expired token. Sign in again."
				: "Sign in (OAuth), or send Authorization: Bearer <sk-sl_ key>.",
			code: "UNAUTHORIZED",
		},
		401,
	);
}

const OPEN_METHODS = new Set([
	"initialize",
	"ping",
	"tools/list",
	"resources/list",
	"resources/templates/list",
]);

function anonymousAllowed(body: ArrayBuffer): boolean {
	let parsed: unknown;
	try {
		parsed = JSON.parse(new TextDecoder().decode(body));
	} catch {
		return false;
	}
	const messages = Array.isArray(parsed) ? parsed : [parsed];
	return (
		messages.length > 0 &&
		messages.every((m) => {
			if (typeof m !== "object" || m === null) return false;
			const method = (m as { method?: unknown }).method;
			if (typeof method !== "string") return false;
			if (method === "resources/read") {
				const uri = (m as { params?: { uri?: unknown } }).params?.uri;
				return typeof uri === "string" && REFERENCE_RESOURCE_URIS.includes(uri);
			}
			return OPEN_METHODS.has(method) || method.startsWith("notifications/");
		})
	);
}

const signInFirst = (): never => {
	throw new Error("Sign in to call tools.");
};

async function serve(
	c: Context,
	body: ArrayBuffer,
	server: ReturnType<typeof createServer>,
): Promise<Response> {
	const transport = new WebStandardStreamableHTTPServerTransport({
		sessionIdGenerator: undefined,
		enableJsonResponse: true,
	});
	try {
		await server.connect(transport);
		return await transport.handleRequest(
			new Request(c.req.url, {
				method: "POST",
				headers: c.req.raw.headers,
				body,
			}),
		);
	} finally {
		await transport.close();
		await server.close();
	}
}

export function createMcpRouter(
	dispatch: (req: Request) => Promise<Response>,
): Hono {
	const app = new Hono();

	app.post("/", async (c) => {
		const token = bearerOf(c);
		if (token) {
			const status = await checkCredential(token);
			if (status === "invalid") return unauthorized(c, true);
			if (status === "forbidden") {
				return c.json(
					{
						error:
							"Subgraph-scoped keys can only read their assigned subgraph.",
						code: "FORBIDDEN",
					},
					403,
				);
			}
		}

		if (Number(c.req.header("content-length") ?? 0) > MAX_BODY_BYTES)
			return c.json(
				{ error: "Body over 1 MB.", code: "PAYLOAD_TOO_LARGE" },
				413,
			);
		const body = await c.req.arrayBuffer();
		if (body.byteLength > MAX_BODY_BYTES)
			return c.json(
				{ error: "Body over 1 MB.", code: "PAYLOAD_TOO_LARGE" },
				413,
			);
		if (!token) {
			if (!anonymousAllowed(body)) return unauthorized(c, false);
			// No credential to bind: a tool reaching for one is a bug, and fails.
			return serve(
				c,
				body,
				createServer({
					hosted: true,
					signedOut: true,
					clientProvider: signInFirst,
					apiRequest: signInFirst,
				}),
			);
		}

		const origin = issuerOrigin();
		const inProcess = createMcpFetch({
			origin,
			token,
			callerIp: getClientIp(c),
			dispatch,
		});

		const client = new SecondLayer({
			apiKey: token,
			baseUrl: origin,
			origin: "mcp",
			fetchImpl: inProcess,
			// A fresh client per request: nothing cached across callers.
			etagCache: false,
		});
		return serve(
			c,
			body,
			createServer({
				hosted: true,
				clientProvider: () => client,
				apiRequest: createApiRequest({
					baseUrl: origin,
					apiKey: token,
					fetchImpl: inProcess,
				}),
			}),
		);
	});

	app.on(["GET", "DELETE", "PUT", "PATCH"], "/", (c) =>
		c.json({ error: "Use POST.", code: "METHOD_NOT_ALLOWED" }, 405, {
			Allow: "POST",
		}),
	);

	return app;
}
