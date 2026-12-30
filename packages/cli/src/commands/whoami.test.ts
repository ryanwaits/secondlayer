import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runWhoami } from "./whoami.ts";

const CLI_ENTRY = join(import.meta.dir, "../cli.ts");

let server: ReturnType<typeof Bun.serve>;
let serverUrl: string;
let workDir: string;

beforeAll(() => {
	server = Bun.serve({
		port: 0,
		fetch(req) {
			const url = new URL(req.url);
			const auth = req.headers.get("authorization");
			if (url.pathname === "/api/accounts/me") {
				if (auth === "Bearer sk-sl_valid") {
					return Response.json({ email: "dev@example.com" });
				}
				if (auth === "Bearer sk-sl_trial") {
					return Response.json(
						{
							error:
								"Trial keys can only read Streams and Index. Sign in or create an account key for account, subgraph, and webhook endpoints.",
							code: "AUTHORIZATION_ERROR",
							details: {
								reason: "trial_key_read_only",
								hint: "Sign in at https://secondlayer.tools or run `secondlayer login` to create an account key.",
							},
						},
						{ status: 403 },
					);
				}
				if (auth === "Bearer sk-sl_legacy_docs") {
					return Response.json(
						{
							error: "Docs keys can only read Streams and Index.",
							code: "AUTHORIZATION_ERROR",
						},
						{ status: 403 },
					);
				}
				return Response.json(
					{ error: "Invalid API key", code: "AUTHENTICATION_ERROR" },
					{ status: 401 },
				);
			}
			return Response.json({ error: "Not found" }, { status: 404 });
		},
	});
	serverUrl = `http://127.0.0.1:${server.port}`;
	workDir = mkdtempSync(join(tmpdir(), "sl-whoami-"));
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
		SL_CREDITS_API_URL: serverUrl,
		SECONDLAYER_API_URL: "",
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

describe("whoami", () => {
	test("reports missing when no credential is set and uses account label", async () => {
		const proc = await runCli(["whoami"]);
		expect(proc.exitCode).toBe(0);
		expect(proc.stdout).toContain("instance");
		expect(proc.stdout).toContain("account");
		expect(proc.stdout).not.toContain("merchant");
		expect(proc.stderr).toContain("account identity missing.");
		expect(proc.stderr).not.toContain("merchant");

		const jsonProc = await runCli(["whoami", "--json"]);
		expect(jsonProc.exitCode).toBe(0);
		const out = JSON.parse(jsonProc.stdout);
		expect(out.account.status).toBe("missing");
		expect(out.account.credential).toBeNull();
		expect(out.account.email).toBeNull();
		expect(out.instance.credential).toBe("INSTANCE_TOKEN");
		expect(out.instance.status).toBe("missing");
	});

	test("reports trial (read-only) on 403 trial key and omits INSTANCE_TOKEN row when targeting hosted", async () => {
		const proc = await runCli(["whoami"], {
			SECONDLAYER_API_KEY: "sk-sl_trial",
		});
		expect(proc.exitCode).toBe(0);
		expect(proc.stdout).toContain("account");
		expect(proc.stdout).toContain("SECONDLAYER_API_KEY");
		expect(proc.stdout).toContain("trial (read-only)");
		expect(proc.stdout).not.toContain("INSTANCE_TOKEN");
		expect(proc.stdout).not.toContain("merchant");
		expect(proc.stderr).toContain("Trial key can read Streams and Index only");

		const jsonProc = await runCli(["whoami", "--json"], {
			SECONDLAYER_API_KEY: "sk-sl_trial",
		});
		expect(jsonProc.exitCode).toBe(0);
		const out = JSON.parse(jsonProc.stdout);
		expect(out.account.status).toBe("trial");
		expect(out.account.credential).toBe("SECONDLAYER_API_KEY");
		expect(out.instance.url).toBe("https://api.secondlayer.tools");
		expect(out.instance.credential).toBe("SECONDLAYER_API_KEY");
		expect(out.instance.status).toBe("trial");
	});

	test("recognizes legacy docs key 403 as trial", async () => {
		const jsonProc = await runCli(["whoami", "--json"], {
			SECONDLAYER_API_KEY: "sk-sl_legacy_docs",
		});
		expect(jsonProc.exitCode).toBe(0);
		const out = JSON.parse(jsonProc.stdout);
		expect(out.account.status).toBe("trial");
	});

	test("reports invalid on 401 rejected key and on malformed SECONDLAYER_API_KEY", async () => {
		const rejected = await runCli(["whoami"], {
			SECONDLAYER_API_KEY: "sk-sl_invalid",
		});
		expect(rejected.exitCode).toBe(0);
		expect(rejected.stdout).toContain("SECONDLAYER_API_KEY");
		expect(rejected.stdout).toContain("invalid");
		expect(rejected.stdout).not.toContain("INSTANCE_TOKEN");
		expect(rejected.stderr).toContain("account credential invalid.");

		const malformed = await runCli(["whoami", "--json"], {
			SECONDLAYER_API_KEY: "not-a-valid-key",
		});
		expect(malformed.exitCode).toBe(0);
		const out = JSON.parse(malformed.stdout);
		expect(out.account.status).toBe("invalid");
		expect(out.account.credential).toBe("SECONDLAYER_API_KEY");
	});

	test("reports set with email on 200 valid key", async () => {
		const saved = { ...process.env };
		try {
			process.env.HOME = workDir;
			process.env.SL_CREDITS_API_URL = serverUrl;
			process.env.SECONDLAYER_API_URL = "";
			process.env.INSTANCE_TOKEN = "";
			process.env.SECONDLAYER_API_KEY = "sk-sl_valid";

			const result = await runWhoami();
			expect(result.account.status).toBe("set");
			expect(result.account.email).toBe("dev@example.com");
			expect(result.account.credential).toBe("SECONDLAYER_API_KEY");
			expect(result.instance.url).toBe("https://api.secondlayer.tools");
			expect(result.instance.status).toBe("set");
		} finally {
			process.env = saved;
		}

		const human = await runCli(["whoami"], {
			SECONDLAYER_API_KEY: "sk-sl_valid",
		});
		expect(human.exitCode).toBe(0);
		expect(human.stdout).toContain("dev@example.com");
		expect(human.stdout).not.toContain("INSTANCE_TOKEN");
	});
});
