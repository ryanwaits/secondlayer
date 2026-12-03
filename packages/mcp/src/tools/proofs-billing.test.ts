import { describe, expect, it } from "bun:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ApiRequest } from "../lib/client.ts";
import { registerAccountTools } from "./account.ts";
import { registerProofTools } from "./proofs.ts";

async function connect(
	register: (server: McpServer, request: ApiRequest) => void,
	request: ApiRequest,
) {
	const server = new McpServer({ name: "test", version: "0.0.0" });
	register(server, request);
	const [serverSide, clientSide] = InMemoryTransport.createLinkedPair();
	const client = new Client({ name: "test-client", version: "0.0.0" });
	await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
	return client;
}

const textOf = (result: unknown) =>
	JSON.parse(
		(result as { content: Array<{ text: string }> }).content[0]?.text ?? "null",
	);

describe("billing_status", () => {
	it("merges credits state with this month's usage and burn", async () => {
		const calls: string[] = [];
		const request = (async (_method: string, path: string) => {
			calls.push(path);
			if (path === "/api/billing/status")
				return {
					creditsUsdMicros: "5000000",
					creditsSpentThisMonthUsdMicros: "1200000",
					refill: { belowUsd: null, packUsd: 25, lastAt: null },
					stripeCustomerId: "cus_secret",
				};
			return {
				month: "2026-12",
				usage: { rows: 10 },
				daily: [{ date: "2026-12-01" }],
				burn: { rateDayUsdMicros: "100", windowHours: 24 },
				service: {},
			};
		}) as ApiRequest;
		const client = await connect(registerAccountTools, request);
		const body = textOf(
			await client.callTool({ name: "billing_status", arguments: {} }),
		);
		expect(calls.sort()).toEqual(["/api/billing/status", "/api/billing/usage"]);
		expect(body).toEqual({
			creditsUsdMicros: "5000000",
			creditsSpentThisMonthUsdMicros: "1200000",
			refill: { belowUsd: null, packUsd: 25, lastAt: null },
			month: "2026-12",
			usage: { rows: 10 },
			burn: { rateDayUsdMicros: "100", windowHours: 24 },
		});
	});
});

describe("proofs_verify_block", () => {
	it("returns the block's state writes and the proof routes", async () => {
		const request = (async (_method: string, path: string) => {
			expect(path).toBe("/v1/proofs/writes/9137005");
			return { block_height: 9137005, state_writes: [{ ordinal: 0 }] };
		}) as ApiRequest;
		const client = await connect(registerProofTools, request);
		const body = textOf(
			await client.callTool({
				name: "proofs_verify_block",
				arguments: { height: 9137005 },
			}),
		);
		expect(body.stateWrites).toEqual({
			items: [{ ordinal: 0 }],
			truncated: false,
			total: 1,
		});
		expect(body.routes.block).toBe("/v1/proofs/block/height/9137005");
		expect(body.verify).toBe("secondlayer verify block 9137005");
	});

	it("reports writes as unavailable on a 404", async () => {
		const request = (async () => {
			throw Object.assign(new Error("not found"), { status: 404 });
		}) as ApiRequest;
		const client = await connect(registerProofTools, request);
		const body = textOf(
			await client.callTool({
				name: "proofs_verify_block",
				arguments: { height: 1 },
			}),
		);
		expect(body.stateWrites.available).toBe(false);
	});
});
