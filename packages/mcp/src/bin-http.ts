#!/usr/bin/env node
import { createHash, timingSafeEqual } from "node:crypto";
import { realpathSync } from "node:fs";
import {
	type IncomingMessage,
	type ServerResponse,
	createServer as createHttpServer,
} from "node:http";
import { fileURLToPath, pathToFileURL } from "node:url";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { SessionRegistry } from "./lib/http-sessions.ts";
import { createServer } from "./server.ts";

export interface McpBindConfig {
	port: number;
	host: string;
	secret: string | undefined;
}

export function isLoopbackHost(host: string): boolean {
	return host === "127.0.0.1" || host === "::1" || host === "localhost";
}

export function resolveMcpBindConfig(
	env: Record<string, string | undefined> = process.env,
): McpBindConfig {
	const port = Number.parseInt(env.SECONDLAYER_MCP_PORT || "3100", 10);
	const host = env.SECONDLAYER_MCP_HOST || "127.0.0.1";
	const secret = env.SECONDLAYER_MCP_SECRET || undefined;
	if (!isLoopbackHost(host) && !secret) {
		throw new Error(
			"SECONDLAYER_MCP_SECRET is required when SECONDLAYER_MCP_HOST is not loopback",
		);
	}
	return { port, host, secret };
}

export function authenticateRequest(
	authHeader: string | undefined,
	secret: string | undefined,
): boolean {
	if (!secret) return true;
	const actual = createHash("sha256")
		.update(authHeader ?? "")
		.digest();
	const expected = createHash("sha256").update(`Bearer ${secret}`).digest();
	return timingSafeEqual(actual, expected);
}

export interface McpHttpHandlerOptions {
	port: number;
	secret?: string;
	sessions?: SessionRegistry<StreamableHTTPServerTransport>;
	serverFactory?: () => ReturnType<typeof createServer>;
}

export function createMcpHttpHandler(
	options: McpHttpHandlerOptions,
): (req: IncomingMessage, res: ServerResponse) => Promise<void> {
	const sessions =
		options.sessions ?? new SessionRegistry<StreamableHTTPServerTransport>();
	const serverFactory = options.serverFactory ?? createServer;

	return async (req: IncomingMessage, res: ServerResponse) => {
		const url = new URL(req.url ?? "/", `http://localhost:${options.port}`);
		if (url.pathname !== "/mcp") {
			res.writeHead(404).end(JSON.stringify({ error: "Not found" }));
			return;
		}

		if (!authenticateRequest(req.headers.authorization, options.secret)) {
			res.writeHead(401).end(JSON.stringify({ error: "Unauthorized" }));
			return;
		}

		const sessionId = req.headers["mcp-session-id"] as string | undefined;

		if (req.method === "POST") {
			const MAX_BODY = 1_048_576;
			const chunks: Buffer[] = [];
			let totalSize = 0;
			for await (const chunk of req) {
				totalSize += (chunk as Buffer).length;
				if (totalSize > MAX_BODY) {
					res
						.writeHead(413)
						.end(JSON.stringify({ error: "Request body too large" }));
					return;
				}
				chunks.push(chunk as Buffer);
			}
			let body: unknown;
			try {
				body = JSON.parse(Buffer.concat(chunks).toString());
			} catch {
				res.writeHead(400).end(JSON.stringify({ error: "Invalid JSON" }));
				return;
			}

			if (!body || typeof body !== "object") {
				res.writeHead(400).end(JSON.stringify({ error: "Invalid JSON body" }));
				return;
			}

			const isInitialize = Array.isArray(body)
				? body.some(
						(m: unknown) =>
							m !== null &&
							typeof m === "object" &&
							(m as { method?: unknown }).method === "initialize",
					)
				: (body as { method?: unknown }).method === "initialize";

			if (isInitialize) {
				if (sessions.isFull) {
					res
						.writeHead(503)
						.end(JSON.stringify({ error: "Too many active sessions" }));
					return;
				}
				const transport = new StreamableHTTPServerTransport({
					sessionIdGenerator: () => crypto.randomUUID(),
				});
				transport.onclose = () => {
					if (transport.sessionId) sessions.delete(transport.sessionId);
				};
				const server = serverFactory();
				try {
					await server.connect(transport);
					await transport.handleRequest(req, res, body);
				} catch (err) {
					await transport.close().catch(() => {});
					if (!res.headersSent) {
						res
							.writeHead(500)
							.end(JSON.stringify({ error: "Session initialization failed" }));
					}
					console.error("MCP session init failed:", err);
					return;
				}
				if (transport.sessionId) {
					if (!sessions.add(transport.sessionId, transport)) {
						await transport.close().catch(() => {});
					}
				} else {
					await transport.close().catch(() => {});
				}
				return;
			}

			const existing = sessions.get(sessionId);
			if (!existing) {
				res
					.writeHead(400)
					.end(JSON.stringify({ error: "Invalid or missing session ID" }));
				return;
			}
			await existing.handleRequest(req, res, body);
		} else if (req.method === "GET") {
			const existing = sessions.get(sessionId);
			if (!existing) {
				res
					.writeHead(400)
					.end(JSON.stringify({ error: "Invalid or missing session ID" }));
				return;
			}
			await existing.handleRequest(req, res);
		} else if (req.method === "DELETE") {
			const transport = sessions.get(sessionId);
			if (sessionId && transport) {
				await transport.handleRequest(req, res);
				await transport.close();
				sessions.delete(sessionId);
			} else {
				res
					.writeHead(400)
					.end(JSON.stringify({ error: "Invalid or missing session ID" }));
			}
		} else {
			res.writeHead(405).end(JSON.stringify({ error: "Method not allowed" }));
		}
	};
}

function isMainModule(): boolean {
	const entry = process.argv[1];
	if (!entry) return false;
	try {
		return realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url));
	} catch {
		return pathToFileURL(entry).href === import.meta.url;
	}
}

if (isMainModule()) {
	let config: McpBindConfig;
	try {
		config = resolveMcpBindConfig(process.env);
	} catch (err) {
		console.error(err instanceof Error ? err.message : String(err));
		process.exit(1);
	}
	const sessions = new SessionRegistry<StreamableHTTPServerTransport>();
	sessions.startSweeping();
	const httpServer = createHttpServer(
		createMcpHttpHandler({
			port: config.port,
			secret: config.secret,
			sessions,
		}),
	);
	httpServer.listen(config.port, config.host, () => {
		console.error(
			`SecondLayer MCP HTTP server listening on ${config.host}:${config.port}`,
		);
		if (!config.secret) {
			console.error(
				"Warning: SECONDLAYER_MCP_SECRET not set, authentication disabled",
			);
		}
	});
}
