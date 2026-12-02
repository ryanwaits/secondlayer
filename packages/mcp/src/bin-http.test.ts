import { afterEach, describe, expect, it } from "bun:test";
import { type Server, createServer as createHttpServer } from "node:http";
import type { AddressInfo } from "node:net";
import type { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import {
	authenticateRequest,
	createMcpHttpHandler,
	isLoopbackHost,
	resolveMcpBindConfig,
} from "./bin-http.ts";
import { MAX_SESSIONS, SessionRegistry } from "./lib/http-sessions.ts";

let activeServer: Server | undefined;

afterEach(async () => {
	if (activeServer) {
		await new Promise<void>((resolve) => activeServer?.close(() => resolve()));
		activeServer = undefined;
	}
});

async function startHandler(
	options: Parameters<typeof createMcpHttpHandler>[0],
): Promise<string> {
	const server = createHttpServer(createMcpHttpHandler(options));
	activeServer = server;
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const { port } = server.address() as AddressInfo;
	return `http://127.0.0.1:${port}`;
}

describe("resolveMcpBindConfig", () => {
	it("defaults to loopback 127.0.0.1 without requiring a secret", () => {
		const config = resolveMcpBindConfig({});
		expect(config.host).toBe("127.0.0.1");
		expect(config.port).toBe(3100);
		expect(config.secret).toBeUndefined();
	});

	it("allows loopback hosts without a secret", () => {
		for (const host of ["127.0.0.1", "::1", "localhost"]) {
			expect(isLoopbackHost(host)).toBe(true);
			expect(resolveMcpBindConfig({ SECONDLAYER_MCP_HOST: host }).host).toBe(
				host,
			);
		}
	});

	it("refuses non-loopback binding without SECONDLAYER_MCP_SECRET", () => {
		expect(isLoopbackHost("0.0.0.0")).toBe(false);
		expect(() =>
			resolveMcpBindConfig({ SECONDLAYER_MCP_HOST: "0.0.0.0" }),
		).toThrow(/SECONDLAYER_MCP_SECRET/);
		expect(() => resolveMcpBindConfig({ SECONDLAYER_MCP_HOST: "::" })).toThrow(
			/SECONDLAYER_MCP_SECRET/,
		);
	});

	it("allows non-loopback binding when SECONDLAYER_MCP_SECRET is set", () => {
		const config = resolveMcpBindConfig({
			SECONDLAYER_MCP_HOST: "0.0.0.0",
			SECONDLAYER_MCP_SECRET: "top-secret",
		});
		expect(config.host).toBe("0.0.0.0");
		expect(config.secret).toBe("top-secret");
	});
});

describe("authenticateRequest", () => {
	it("allows requests when no secret is configured", () => {
		expect(authenticateRequest(undefined, undefined)).toBe(true);
	});

	it("accepts matching Bearer secret and rejects mismatches of any length", () => {
		expect(authenticateRequest("Bearer s3cr3t", "s3cr3t")).toBe(true);
		expect(authenticateRequest(undefined, "s3cr3t")).toBe(false);
		expect(authenticateRequest("", "s3cr3t")).toBe(false);
		expect(authenticateRequest("Bearer wrong", "s3cr3t")).toBe(false);
		expect(authenticateRequest("Bearer s3cr3t-longer", "s3cr3t")).toBe(false);
		expect(authenticateRequest("s3cr3t", "s3cr3t")).toBe(false);
	});
});

describe("createMcpHttpHandler", () => {
	it("enforces Bearer auth when secret is configured", async () => {
		const base = await startHandler({ port: 0, secret: "my-secret" });
		const unauth = await fetch(`${base}/mcp`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }),
		});
		expect(unauth.status).toBe(401);

		const wrong = await fetch(`${base}/mcp`, {
			method: "POST",
			headers: {
				"content-type": "application/json",
				authorization: "Bearer nope",
			},
			body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }),
		});
		expect(wrong.status).toBe(401);

		const right = await fetch(`${base}/mcp`, {
			method: "POST",
			headers: {
				"content-type": "application/json",
				authorization: "Bearer my-secret",
			},
			body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }),
		});
		expect(right.status).toBe(400);
	});

	it("returns 400 for null, primitive, or null-element JSON bodies", async () => {
		const base = await startHandler({ port: 0 });
		for (const payload of ["null", "42", '"hello"', "[null]"]) {
			const res = await fetch(`${base}/mcp`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: payload,
			});
			expect(res.status).toBe(400);
		}
	});

	it("returns 503 when session registry reaches maxSessions", async () => {
		expect(MAX_SESSIONS).toBe(256);
		const sessions = new SessionRegistry<StreamableHTTPServerTransport>(
			60_000,
			Date.now,
			1,
		);
		const stubTransport = {
			close: async () => {},
		} as unknown as StreamableHTTPServerTransport;
		expect(sessions.add("existing-1", stubTransport)).toBe(true);
		expect(sessions.isFull).toBe(true);
		expect(sessions.add("overflow-2", stubTransport)).toBe(false);

		let factoryCalled = false;
		const base = await startHandler({
			port: 0,
			sessions,
			serverFactory: () => {
				factoryCalled = true;
				throw new Error("should not create server when full");
			},
		});

		const res = await fetch(`${base}/mcp`, {
			method: "POST",
			headers: {
				"content-type": "application/json",
				accept: "application/json, text/event-stream",
			},
			body: JSON.stringify({
				jsonrpc: "2.0",
				id: 1,
				method: "initialize",
				params: {
					protocolVersion: "2025-03-26",
					capabilities: {},
					clientInfo: { name: "test", version: "0.0.1" },
				},
			}),
		});
		expect(res.status).toBe(503);
		expect(factoryCalled).toBe(false);
	});
});
