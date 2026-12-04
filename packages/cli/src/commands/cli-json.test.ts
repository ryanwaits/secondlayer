import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveDataPlaneKey, resolveEnvKey } from "../lib/resolve-auth.ts";

const CLI_ENTRY = join(import.meta.dir, "../cli.ts");

const WEBHOOK = {
	id: "11111111-1111-4111-8111-111111111111",
	name: "hook",
	status: "active",
	url: "https://example.com/hook",
	triggers: [],
};

const TRANSFER_EVENT = {
	cursor: "100:0",
	block_height: 100,
	block_hash: "0xabc",
	block_time: "2026-01-01T00:00:00Z",
	tx_id: "0xtx1",
	tx_index: 0,
	event_index: 0,
	contract_id: null,
	event_type: "stx_transfer",
	sender: "SP000000000000000000002Q6VF78",
	recipient: "SP000000000000000000002Q6VF78",
	amount: "5",
	tx_sender: "SP000000000000000000002Q6VF78",
	tx_type: "token_transfer",
	tx_status: "success",
};

let server: ReturnType<typeof Bun.serve>;
let workDir: string;
let baseUrl: string;
const recorded: string[] = [];
const simulateBodies: unknown[] = [];

const SIMULATION = {
	from_height: 191,
	to_height: 200,
	scanned_blocks: 10,
	scanned_rows: 4,
	matched_count: 1,
	samples: [
		{
			block_height: 195,
			tx_id: "0xtx1",
			event_type: "chain.map_set.apply",
			payload: { action: "apply", trigger: "map_set" },
		},
	],
};

beforeAll(() => {
	server = Bun.serve({
		port: 0,
		fetch(req) {
			const url = new URL(req.url);
			recorded.push(`${req.method} ${url.pathname}`);
			if (url.pathname === "/api/webhooks" && req.method === "GET") {
				return Response.json({ data: [WEBHOOK] });
			}
			if (url.pathname === `/api/webhooks/${WEBHOOK.id}`) {
				return Response.json(WEBHOOK);
			}
			if (url.pathname === `/api/webhooks/${WEBHOOK.id}/test`) {
				return Response.json({ ok: true, delivered: true });
			}
			if (url.pathname === "/api/webhooks" && req.method === "POST") {
				return Response.json({
					webhook: WEBHOOK,
					signingSecret: "whsec_test",
				});
			}
			if (url.pathname === "/v1/webhooks/simulate" && req.method === "POST") {
				return req.json().then((body) => {
					simulateBodies.push(body);
					return Response.json(SIMULATION);
				});
			}
			if (url.pathname === "/v1/index/events") {
				return Response.json({
					events: [TRANSFER_EVENT],
					next_cursor: null,
					tip: { block_height: 200, finalized_height: 190, lag_seconds: 0 },
					reorgs: [],
				});
			}
			return new Response("not found", { status: 404 });
		},
	});
	baseUrl = `http://127.0.0.1:${server.port}`;
	workDir = mkdtempSync(join(tmpdir(), "sl-cli-json-"));
});

afterAll(() => {
	server.stop(true);
	rmSync(workDir, { recursive: true, force: true });
});

async function runCli(args: string[]) {
	const proc = Bun.spawn([process.execPath, CLI_ENTRY, ...args], {
		cwd: workDir,
		stdout: "pipe",
		stderr: "pipe",
		env: {
			...process.env,
			NO_COLOR: "1",
			HOME: workDir,
			SECONDLAYER_API_URL: baseUrl,
			INSTANCE_TOKEN: "deadbeef",
			SECONDLAYER_API_KEY: "",
			SIGNING_SECRET: "",
		},
	});
	const [stdout, stderr, exitCode] = await Promise.all([
		new Response(proc.stdout).text(),
		new Response(proc.stderr).text(),
		proc.exited,
	]);
	return { stdout, stderr, exitCode };
}

function subgraphFile(handlerBody: string): string {
	const file = join(workDir, `sg-${Math.random().toString(36).slice(2)}.ts`);
	writeFileSync(
		file,
		`import { defineSubgraph } from "@secondlayer/subgraphs";

export default defineSubgraph({
	name: "json-oracle",
	sources: { transfers: { type: "stx_transfer" } },
	schema: {
		rows: { columns: { amount: { type: "uint" } } },
	},
	handlers: {
		transfers: async (event, ctx) => {
			${handlerBody}
		},
	},
});
`,
	);
	return file;
}

describe("webhooks test --post", () => {
	test("sends the server test delivery without a signing secret", async () => {
		const proc = await runCli([
			"webhooks",
			"test",
			WEBHOOK.name,
			"--post",
			"--json",
		]);
		expect(proc.exitCode).toBe(0);
		expect(JSON.parse(proc.stdout)).toEqual({
			ok: true,
			delivered: true,
		});
		expect(recorded).toContain(`POST /api/webhooks/${WEBHOOK.id}/test`);
	});

	test("the local fixture still requires a signing secret", async () => {
		const proc = await runCli(["webhooks", "test", WEBHOOK.name, "--json"]);
		expect(proc.exitCode).not.toBe(0);
		expect(proc.stderr).toContain("signing-secret");
	});
});

describe("webhooks create --json", () => {
	test("prints only the created webhook as JSON on stdout", async () => {
		const proc = await runCli([
			"webhooks",
			"create",
			"hook",
			"-u",
			"https://example.com/hook",
			"--trigger",
			'{"type":"sbtc_deposit"}',
			"--json",
		]);
		expect(proc.exitCode).toBe(0);
		expect(JSON.parse(proc.stdout)).toEqual({
			id: WEBHOOK.id,
			name: "hook",
			url: "https://example.com/hook",
			status: "active",
			signingSecret: "whsec_test",
			triggers: [],
		});
	});
});

describe("webhooks simulate --json", () => {
	test("posts the parsed triggers and range and prints only the result", async () => {
		const proc = await runCli([
			"webhooks",
			"simulate",
			"--trigger",
			'{"type":"map_set","contractId":"SP102V8P0F7JX67ARQ77WEA3D3CFB5XW39REDT0AM.amm-vault-v2-01"}',
			"--recent",
			"10",
			"--json",
		]);
		expect(proc.exitCode).toBe(0);
		expect(JSON.parse(proc.stdout)).toEqual(SIMULATION);
		expect(simulateBodies.at(-1)).toEqual({
			triggers: [
				{
					type: "map_set",
					contractId:
						"SP102V8P0F7JX67ARQ77WEA3D3CFB5XW39REDT0AM.amm-vault-v2-01",
				},
			],
			recent_blocks: 10,
		});
	});

	test("refuses --recent together with --from before calling the API", async () => {
		const before = simulateBodies.length;
		const proc = await runCli([
			"webhooks",
			"simulate",
			"--trigger",
			'{"type":"stx_transfer"}',
			"--recent",
			"10",
			"--from",
			"5",
		]);
		expect(proc.exitCode).not.toBe(0);
		expect(proc.stderr + proc.stdout).toContain("--recent or --from/--to");
		expect(simulateBodies.length).toBe(before);
	});
});

describe("subgraphs create --json", () => {
	test("prints the created file as JSON on stdout", async () => {
		const proc = await runCli([
			"subgraphs",
			"create",
			"scratch",
			"--blank",
			"--json",
		]);
		expect(proc.exitCode).toBe(0);
		const out = JSON.parse(proc.stdout);
		expect(out.name).toBe("scratch");
		expect(out.mode).toBe("blank");
		expect(out.file).toEndWith("subgraphs/scratch.ts");
	});
});

describe("subgraphs test --json --recent", () => {
	test("reports tables, errors and determinism for a passing handler", async () => {
		const file = subgraphFile(
			'ctx.insert("rows", { amount: BigInt(event.amount) });',
		);
		const proc = await runCli([
			"subgraphs",
			"test",
			file,
			"--recent",
			"5",
			"--json",
		]);
		expect(proc.stderr).not.toContain("✗");
		expect(proc.exitCode).toBe(0);
		const out = JSON.parse(proc.stdout);
		expect(out.ok).toBe(true);
		expect(out.written).toBe(1);
		expect(out.tables[0].name).toBe("rows");
		expect(out.determinism.level).toBeDefined();
		expect(out.errors).toBeUndefined();
	});

	test("a throwing handler exits 1 with HANDLER_ERROR and the message", async () => {
		const file = subgraphFile('throw new TypeError("handler blew up");');
		const proc = await runCli([
			"subgraphs",
			"test",
			file,
			"--recent",
			"5",
			"--json",
		]);
		expect(proc.exitCode).toBe(1);
		const out = JSON.parse(proc.stdout);
		expect(out.code).toBe("HANDLER_ERROR");
		expect(out.errors[0].error).toBe("handler blew up");
	});
});

describe("context credential", () => {
	test("an account key alone is a credential for the hosted API", () => {
		const saved = { ...process.env };
		try {
			process.env.INSTANCE_TOKEN = "";
			process.env.SECONDLAYER_API_URL = "";
			process.env.SECONDLAYER_API_KEY = "sk-sl_testkey";
			expect(resolveDataPlaneKey()).toBe("sk-sl_testkey");
			expect(resolveEnvKey()).toBeUndefined();
		} finally {
			process.env = saved;
		}
	});
});
