import { afterEach, describe, expect, it } from "bun:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { isHostedArchiveUrl } from "./lib/hosted.ts";
import { createServer } from "./server.ts";
import { registerSubgraphTools } from "./tools/subgraphs.ts";

const SRC = import.meta.dir;

async function createServerToolNames(
	env: Record<string, string | undefined>,
): Promise<string[]> {
	const childEnv: Record<string, string> = {};
	for (const [key, value] of Object.entries(process.env)) {
		if (
			value !== undefined &&
			key !== "SECONDLAYER_API_URL" &&
			key !== "SL_API_URL"
		) {
			childEnv[key] = value;
		}
	}
	for (const [key, value] of Object.entries(env)) {
		if (value !== undefined) childEnv[key] = value;
	}

	const proc = Bun.spawn(
		[
			"bun",
			"-e",
			`import { createServer } from ${JSON.stringify(`${SRC}/server.ts`)};
import { getRegisteredToolNames } from ${JSON.stringify(`${SRC}/lib/tool.ts`)};
createServer();
process.stdout.write(JSON.stringify(getRegisteredToolNames()));`,
		],
		{ env: childEnv, stdout: "pipe", stderr: "pipe" },
	);
	const [stdout, stderr, code] = await Promise.all([
		new Response(proc.stdout).text(),
		new Response(proc.stderr).text(),
		proc.exited,
	]);
	if (code !== 0) {
		throw new Error(`createServer child failed (${code}): ${stderr || stdout}`);
	}
	return JSON.parse(stdout) as string[];
}

const originalArchive = process.env.SECONDLAYER_API_URL;
const originalApiUrl = process.env.SL_API_URL;

afterEach(() => {
	if (originalArchive === undefined) delete process.env.SECONDLAYER_API_URL;
	else process.env.SECONDLAYER_API_URL = originalArchive;
	if (originalApiUrl === undefined) delete process.env.SL_API_URL;
	else process.env.SL_API_URL = originalApiUrl;
});

describe("isHostedArchiveUrl", () => {
	it("is true for the hosted archive hostname", () => {
		expect(isHostedArchiveUrl("https://api.secondlayer.tools")).toBe(true);
		expect(isHostedArchiveUrl("https://api.secondlayer.tools/v1")).toBe(true);
	});

	it("is false for loopback", () => {
		expect(isHostedArchiveUrl("http://127.0.0.1:3800")).toBe(false);
		expect(isHostedArchiveUrl("http://localhost:3800")).toBe(false);
	});

	it("is false for garbage", () => {
		expect(isHostedArchiveUrl("not a url")).toBe(false);
		expect(isHostedArchiveUrl("")).toBe(false);
	});
});

describe("createServer account tools", () => {
	it("omits account tools on the default loopback base", async () => {
		const names = await createServerToolNames({});
		expect(names).not.toContain("account_whoami");
		expect(names).not.toContain("billing_status");
		expect(names).toContain("proofs_inspect");
	});

	it("registers account tools when pointed at the hosted archive", async () => {
		const names = await createServerToolNames({
			SECONDLAYER_API_URL: "https://api.secondlayer.tools",
		});
		expect(names).toContain("account_whoami");
		expect(names).toContain("billing_status");
		expect(names).not.toContain("account_create_key");
		expect(names).not.toContain("account_list_keys");
		expect(names).not.toContain("account_rotate_key");
	});
});

describe("createServer tool ceiling", () => {
	it("stays at 21 tools or fewer on stdio pointed at the hosted archive", async () => {
		const names = await createServerToolNames({
			SECONDLAYER_API_URL: "https://api.secondlayer.tools",
		});
		expect(names.length).toBeLessThanOrEqual(21);
	});

	it("stays at 20 tools or fewer on hosted /mcp with deploy and delete enabled", async () => {
		const server = createServer({ hosted: true, signedOut: true });
		const [serverSide, clientSide] = InMemoryTransport.createLinkedPair();
		const client = new Client({ name: "test-client", version: "0.0.0" });
		await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
		const { tools } = await client.listTools();
		const names = tools.map((t) => t.name);
		expect(names.length).toBeLessThanOrEqual(20);
		expect(names).toContain("subgraphs_deploy");
		expect(names).toContain("subgraphs_delete");
		expect(names).not.toContain("subgraphs_test");
	});
});

const MINIMAL_SUBGRAPH_CODE = `import { defineSubgraph } from "@secondlayer/subgraphs";
export default defineSubgraph({
	name: "stx-watch",
	sources: { transfers: { type: "stx_transfer" } },
	schema: {
		transfers: {
			columns: {
				sender: { type: "principal" },
				amount: { type: "uint" },
			},
		},
	},
	handlers: {
		transfers: (event, ctx) => {
			ctx.insert("transfers", { sender: event.sender, amount: event.amount });
		},
	},
});
`;

describe("subgraphs_deploy and subgraphs_delete tools", () => {
	async function connectSubgraphTools(subgraphs: Record<string, unknown>) {
		const server = new McpServer({ name: "test", version: "0.0.0" });
		registerSubgraphTools(server, () => ({ subgraphs }) as never);
		const [serverSide, clientSide] = InMemoryTransport.createLinkedPair();
		const client = new Client({ name: "test-client", version: "0.0.0" });
		await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
		return client;
	}

	it("forwards placement: dedicated to subgraphs.deploy", async () => {
		let receivedPayload: unknown;
		let receivedOptions: unknown;
		const client = await connectSubgraphTools({
			deploy: async (payload: unknown, options: unknown) => {
				receivedPayload = payload;
				receivedOptions = options;
				return { subgraphId: "sg_1", version: "1.0.0", action: "created" };
			},
		});
		const res = await client.callTool({
			name: "subgraphs_deploy",
			arguments: { code: MINIMAL_SUBGRAPH_CODE, placement: "dedicated" },
		});
		const body = JSON.parse(
			(res as { content: Array<{ text: string }> }).content[0]?.text ?? "null",
		);
		expect(body.action).toBe("created");
		expect((receivedPayload as { name: string }).name).toBe("stx-watch");
		expect(receivedOptions).toEqual({ placement: "dedicated" });
	});

	it("calls subgraphs.delete and forwards force", async () => {
		const calls: Array<{ name: string; options: unknown }> = [];
		const client = await connectSubgraphTools({
			delete: async (name: string, options: unknown) => {
				calls.push({ name, options });
				return { message: `Deleted ${name}` };
			},
		});
		const res = await client.callTool({
			name: "subgraphs_delete",
			arguments: { name: "stx-watch", force: true },
		});
		const body = JSON.parse(
			(res as { content: Array<{ text: string }> }).content[0]?.text ?? "null",
		);
		expect(body).toEqual({ message: "Deleted stx-watch" });
		expect(calls).toEqual([{ name: "stx-watch", options: { force: true } }]);
	});
});
