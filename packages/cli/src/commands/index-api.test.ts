import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Command } from "commander";
import { explainContextNulls } from "../lib/instance-diagnosis.ts";
import { parseFields, registerIndexCommand } from "./index-api.ts";

const CLI_ENTRY = join(import.meta.dir, "../cli.ts");

let server: ReturnType<typeof Bun.serve>;
let baseUrl: string;
let workDir: string;
const requests: URL[] = [];

beforeAll(() => {
	server = Bun.serve({
		port: 0,
		fetch(req) {
			const url = new URL(req.url);
			requests.push(url);
			if (
				url.pathname === "/v1/index/ft-transfers" ||
				url.pathname === "/v1/index/nft-transfers" ||
				url.pathname === "/v1/index/events"
			) {
				return Response.json({
					events: [],
					next_cursor: null,
					tip: { block_height: 100, finalized_height: 90, lag_seconds: 0 },
					reorgs: [],
				});
			}
			return Response.json({ error: "Not found" }, { status: 404 });
		},
	});
	baseUrl = `http://127.0.0.1:${server.port}`;
	workDir = mkdtempSync(join(tmpdir(), "sl-index-cli-"));
});

afterAll(() => {
	server.stop(true);
	rmSync(workDir, { recursive: true, force: true });
});

async function runCli(
	args: string[],
	envOverrides: Record<string, string | undefined> = {},
) {
	const env: Record<string, string | undefined> = {
		...process.env,
		NO_COLOR: "1",
		HOME: workDir,
		SECONDLAYER_API_URL: baseUrl,
		INSTANCE_TOKEN: "",
		SECONDLAYER_API_KEY: "",
		...envOverrides,
	};
	for (const [k, v] of Object.entries(env)) {
		if (v === undefined) delete env[k];
	}
	const proc = Bun.spawn([process.execPath, CLI_ENTRY, ...args], {
		cwd: workDir,
		stdout: "pipe",
		stderr: "pipe",
		env,
	});
	const [stdout, stderr, exitCode] = await Promise.all([
		new Response(proc.stdout).text(),
		new Response(proc.stderr).text(),
		proc.exited,
	]);
	return { stdout, stderr, exitCode };
}

describe("index CLI filter and fields parity", () => {
	test("parseFields trims comma-separated fields and omits empty input", () => {
		expect(parseFields(undefined)).toBeUndefined();
		expect(parseFields(" , ")).toBeUndefined();
		expect(parseFields("sender, recipient , amount")).toEqual([
			"sender",
			"recipient",
			"amount",
		]);
	});

	test("ft-transfers, nft-transfers, and events register --asset-identifier and --fields", () => {
		const program = new Command().name("sl");
		registerIndexCommand(program);
		const index = program.commands.find((c) => c.name() === "index");
		for (const sub of ["ft-transfers", "nft-transfers", "events"]) {
			const longs =
				index?.commands
					.find((c) => c.name() === sub)
					?.options.map((o) => o.long) ?? [];
			expect(longs, sub).toContain("--asset-identifier");
			expect(longs, sub).toContain("--fields");
		}
	});

	test("ft-transfers forwards --asset-identifier and --fields to /v1/index/ft-transfers", async () => {
		const proc = await runCli([
			"index",
			"ft-transfers",
			"--asset-identifier",
			"SP3K8BC0PPEVCV7NZ6QSRWPQ2JE9E5B6N3PA0KBR9.token-wstx::wstx",
			"--fields",
			"sender,recipient,amount",
			"--limit",
			"5",
			"--json",
		]);
		expect(proc.exitCode).toBe(0);
		const req = requests.find((u) => u.pathname === "/v1/index/ft-transfers");
		expect(req).toBeDefined();
		expect(req?.searchParams.get("asset_identifier")).toBe(
			"SP3K8BC0PPEVCV7NZ6QSRWPQ2JE9E5B6N3PA0KBR9.token-wstx::wstx",
		);
		expect(req?.searchParams.get("fields")).toBe("sender,recipient,amount");
		expect(req?.searchParams.get("limit")).toBe("5");
	});
});

describe("hosted-aware CLI copy and context 403 explanation", () => {
	test("--help covers hosted and self-host without merchant wording", async () => {
		const proc = await runCli(["--help"]);
		expect(proc.exitCode).toBe(0);
		expect(proc.stdout).toContain(
			"Secondlayer CLI — Stacks Index, Streams, Subgraphs, Webhooks, and Archive",
		);
		expect(proc.stdout).toContain("SECONDLAYER_API_KEY");
		expect(proc.stdout).not.toContain("merchant");
		expect(proc.stdout).not.toContain("docker/oss");
	});

	test("doctor offline hint mentions SECONDLAYER_API_KEY and avoids docker/oss", async () => {
		const proc = await runCli(["doctor", "--json"], {
			SECONDLAYER_API_URL: "http://127.0.0.1:1",
		});
		expect(proc.exitCode).toBe(0);
		const out = JSON.parse(proc.stdout);
		expect(out.apiHealthy).toBe(false);
		const steps: string[] = out.issues[0].nextSteps;
		expect(steps.some((s) => s.includes("SECONDLAYER_API_KEY"))).toBe(true);
		expect(steps.some((s) => s.includes("docker/oss"))).toBe(false);
	});

	test("context hosted 403 explains trial-key restriction and never suggests INSTANCE_TOKEN", () => {
		const explanation = explainContextNulls(
			{
				account: null,
				streamsTip: { block_height: 100 },
				indexTip: { block_height: 100 },
				subgraphs: null,
				webhooks: null,
				activeOperations: null,
			},
			{
				apiUrl: "https://api.secondlayer.tools",
				selfHosted: false,
				hasCredential: true,
				status: {
					status: "healthy",
					chainTip: 100,
					chainIntegrity: { ok: true, maxHeight: 100 },
				},
				fieldErrors: {
					account: { status: 403, code: "AUTHORIZATION_ERROR" },
					subgraphs: { status: 403, code: "AUTHORIZATION_ERROR" },
					webhooks: { status: 403, code: "AUTHORIZATION_ERROR" },
				},
			},
		);
		expect(explanation.nulls.account).toContain("Scoped or trial key");
		expect(explanation.nulls.subgraphs).toContain("Scoped or trial key");
		expect(explanation.nulls.webhooks).toContain("Scoped or trial key");
		expect(JSON.stringify(explanation)).not.toContain("INSTANCE_TOKEN");
	});
});
