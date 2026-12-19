import {
	afterAll,
	afterEach,
	beforeAll,
	describe,
	expect,
	test,
} from "bun:test";
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import postgres from "postgres";
import type { BackupConfig } from "./backups.ts";
import {
	acct8For,
	deleteTenant,
	ensureControlSchema,
	getTenant,
	insertProvisioningTenant,
	setTenantHasSubgraphs,
	setTenantImageSha,
	setTenantTemplateSha,
} from "./control-db.ts";
import {
	type ComposeResult,
	type CreditsStatus,
	type ProvisionerConfig,
	TENANT_NETWORK_CAPACITY,
	type TenantKeyName,
	assertSharedFlag,
	buildTenantEnv,
	destroy,
	ensureTenantEnv,
	generateTenantSecrets,
	inLane,
	makeCheckCreditsOk,
	makeMintTenantKey,
	parseEnvFile,
	pollCredits,
	recoverInterruptedProvisions,
	renderEnvFile,
	start,
	stop,
	tenantNetwork,
	testnetStackFromEnv,
	up,
} from "./provisioner.ts";
import { forceTenantState } from "./tenant-fixture.ts";

const HAS_DB = !!process.env.DATABASE_URL;
const db = HAS_DB
	? postgres(process.env.DATABASE_URL as string)
	: (null as never);

describe("generateTenantSecrets", () => {
	test("every secret is fresh across two calls (no shared/prod fallback)", () => {
		const a = generateTenantSecrets();
		const b = generateTenantSecrets();
		expect(a.instanceToken).not.toBe(b.instanceToken);
		expect(a.postgresPassword).not.toBe(b.postgresPassword);
		expect(a.secondlayerSecretsKey).not.toBe(b.secondlayerSecretsKey);
		expect(a.streamsSigningPrivateKey).not.toBe(b.streamsSigningPrivateKey);
	});

	test("secondlayerSecretsKey is 32 bytes hex (matches SECONDLAYER_SECRETS_KEY's expected shape)", () => {
		const s = generateTenantSecrets();
		expect(s.secondlayerSecretsKey).toMatch(/^[a-f0-9]{64}$/);
	});
});

describe("buildTenantEnv / renderEnvFile", () => {
	test("PEM newlines survive as literal \\n in the rendered env file", () => {
		const secrets = generateTenantSecrets();
		const env = buildTenantEnv({
			secrets,
			accountReadKey: "sk-sl_reader",
			subgraphReadKey: "sk-sl_subgraphs",
			hostedApiUrl: "https://api.secondlayer.tools",
			tenantSocketDir: "/tmp/x/sockets",
			apiPort: 20001,
			subnetIdx: 7,
		});
		const rendered = renderEnvFile(env);
		expect(rendered).not.toMatch(/-----BEGIN PRIVATE KEY-----\n/); // no bare newline mid-value
		expect(rendered).toContain("TENANT_HOSTED_READ_KEY=sk-sl_reader");
		expect(rendered).toContain("HOSTED_API_URL=https://api.secondlayer.tools");
		expect(rendered).toContain("TENANT_API_PORT=20001");
		expect(rendered).toContain("TENANT_SUBGRAPH_READ_KEY=sk-sl_subgraphs");
		expect(rendered).toContain("TENANT_SUBNET=10.64.7.0/24");
		expect(rendered).toContain("TENANT_PG_IP=10.64.7.10");
	});

	test("parseEnvFile inverts renderEnvFile, PEM newlines included", () => {
		const env = buildTenantEnv({
			secrets: generateTenantSecrets(),
			accountReadKey: "a",
			subgraphReadKey: "b",
			hostedApiUrl: "https://api.secondlayer.tools",
			tenantSocketDir: "/tmp/x/sockets",
			apiPort: 20001,
			subnetIdx: 1,
		});
		expect(parseEnvFile(renderEnvFile(env))).toEqual(env);
	});
});

describe("tenantNetwork", () => {
	test("each index gets its own /24 and a postgres address inside it, all in 10.64.0.0/10", () => {
		const seen = new Set<string>();
		for (const idx of [
			1,
			2,
			255,
			256,
			257,
			4096,
			TENANT_NETWORK_CAPACITY - 1,
		]) {
			const { subnet, pgIp } = tenantNetwork(idx);
			expect(seen.has(subnet)).toBe(false);
			seen.add(subnet);
			const [a, b, c] = subnet.split(".").map(Number) as [
				number,
				number,
				number,
			];
			expect(a).toBe(10);
			expect(b).toBeGreaterThanOrEqual(64);
			expect(b).toBeLessThanOrEqual(127);
			expect(subnet).toBe(`10.${b}.${c}.0/24`);
			expect(pgIp).toBe(`10.${b}.${c}.10`);
		}
	});

	test("rejects indexes outside the pool instead of wrapping into another tenant's range", () => {
		expect(() => tenantNetwork(0)).toThrow(/out of range/);
		expect(() => tenantNetwork(-1)).toThrow(/out of range/);
		expect(() => tenantNetwork(TENANT_NETWORK_CAPACITY)).toThrow(
			/out of range/,
		);
	});
});

describe("makeMintTenantKey", () => {
	test("sends the requested key name, so each key is minted and rotated on its own", async () => {
		const bodies: unknown[] = [];
		const mint = makeMintTenantKey(
			"https://api.secondlayer.tools/",
			"host-key",
			async (_url, init) => {
				bodies.push(JSON.parse(String(init?.body)));
				return new Response(JSON.stringify({ key: "sk-sl_k" }), {
					status: 200,
				});
			},
		);
		await mint("acct", "hosted-stack");
		await mint("acct", "hosted-subgraphs");
		expect(bodies).toEqual([
			{ account_id: "acct", name: "hosted-stack" },
			{ account_id: "acct", name: "hosted-subgraphs" },
		]);
	});
});

const TARGET_SHA = "a".repeat(40);
const OTHER_SHA = "b".repeat(40);

/** In-memory backup bucket + a dump that exits with `exitCode`. */
function fakeBackups(exitCode: number): {
	cfg: BackupConfig;
	objects: Map<string, Uint8Array>;
} {
	const objects = new Map<string, Uint8Array>();
	return {
		objects,
		cfg: {
			prefix: "tenant-backups",
			store: {
				upload: async (key, body) => {
					objects.set(
						key,
						new Uint8Array(await new Response(body).arrayBuffer()),
					);
				},
				list: async (prefix) =>
					[...objects.keys()].filter((k) => k.startsWith(prefix)),
				delete: async (key) => {
					objects.delete(key);
				},
			},
			spawnDump: () => ({
				stdout: new Response("PGDMP").body as ReadableStream<Uint8Array>,
				exited: Promise.resolve(exitCode),
			}),
		},
	};
}

describe.skipIf(!HAS_DB)("provisioner up/stop/start/destroy", () => {
	let secretsRoot: string;
	const composeCalls: Array<{ args: string[]; env: Record<string, string> }> =
		[];
	let nextResult: ComposeResult = { code: 0, stdout: "", stderr: "" };
	let mintCalls: Array<{ accountId: string; name: TenantKeyName }> = [];
	let targetSha: string | null = TARGET_SHA;
	const MINTED_KEY = "sk-sl_minted-hosted-stack-key";
	const MINTED_SUBGRAPH_KEY = "sk-sl_minted-hosted-subgraphs-key";

	function cfg(): ProvisionerConfig {
		return {
			db,
			secretsRoot,
			composeFile: "docker/workload/tenant.compose.yml",
			hostedApiUrl: "https://api.secondlayer.tools",
			runCompose: async (args, env) => {
				composeCalls.push({ args, env });
				return nextResult;
			},
			mintTenantKey: async (accountId, name) => {
				mintCalls.push({ accountId, name });
				return name === "hosted-subgraphs" ? MINTED_SUBGRAPH_KEY : MINTED_KEY;
			},
			getTargetSha: () => targetSha,
		};
	}

	beforeAll(async () => {
		await ensureControlSchema(db);
	});

	afterEach(() => {
		composeCalls.length = 0;
		mintCalls = [];
		nextResult = { code: 0, stdout: "", stderr: "" };
		targetSha = TARGET_SHA;
		if (secretsRoot) rmSync(secretsRoot, { recursive: true, force: true });
	});

	// db.end() happens once, in the LAST describe block below
	// ("pollCredits") — this file's `db` is a single module-level connection
	// shared across both describes.

	test("up() writes root-only secrets and brings the stack up exactly once", async () => {
		secretsRoot = mkdtempSync(join(tmpdir(), "workload-secrets-"));
		const accountId = crypto.randomUUID();
		const acct8 = acct8For(accountId);

		const state = await up(cfg(), accountId);
		expect(state).toBe("running");

		const envPath = join(secretsRoot, acct8, ".env");
		expect(existsSync(envPath)).toBe(true);
		const mode = statSync(envPath).mode & 0o777;
		expect(mode).toBe(0o600);
		const contents = readFileSync(envPath, "utf8");
		expect(contents).toContain("INSTANCE_TOKEN=");
		expect(contents).toContain("TENANT_API_PORT=");

		expect(composeCalls).toHaveLength(1);
		expect(composeCalls[0]?.args).toContain(`tenant-${acct8}`);
		expect(composeCalls[0]?.args).toContain("up");

		const row = await getTenant(db, accountId);
		expect(row?.state).toBe("running");
		// The env file's TENANT_API_PORT matches the port the control DB
		// allocated for this tenant — not a made-up or hardcoded value.
		expect(contents).toContain(`TENANT_API_PORT=${row?.api_port}`);
		// Same for the network: derived from the control-DB index, so the file
		// and the allocation can't disagree.
		const network = tenantNetwork(row?.subnet_idx as number);
		expect(contents).toContain(`TENANT_SUBNET=${network.subnet}`);
		expect(contents).toContain(`TENANT_PG_IP=${network.pgIp}`);

		await deleteTenant(db, accountId);
	});

	test("up() passes the target sha as WORKLOAD_IMAGE_TAG and records it on the row", async () => {
		secretsRoot = mkdtempSync(join(tmpdir(), "workload-secrets-"));
		const accountId = crypto.randomUUID();

		await up(cfg(), accountId);
		expect(composeCalls[0]?.env.WORKLOAD_IMAGE_TAG).toBe(TARGET_SHA);

		const row = await getTenant(db, accountId);
		expect(row?.image_sha).toBe(TARGET_SHA);

		await deleteTenant(db, accountId);
	});

	test("up() refuses to provision a new tenant when no target has resolved, and leaves no row behind", async () => {
		secretsRoot = mkdtempSync(join(tmpdir(), "workload-secrets-"));
		const accountId = crypto.randomUUID();
		targetSha = null;

		await expect(up(cfg(), accountId)).rejects.toThrow(
			/no resolved image target/,
		);
		expect(composeCalls).toHaveLength(0);
		expect(await getTenant(db, accountId)).toBeUndefined();
	});

	test("up() mints a DEDICATED tenant key — never forwards a customer's presented key (Design fix)", async () => {
		secretsRoot = mkdtempSync(join(tmpdir(), "workload-secrets-"));
		const accountId = crypto.randomUUID();

		await up(cfg(), accountId);
		expect(mintCalls).toHaveLength(2);
		expect(mintCalls.map((c) => c.accountId)).toEqual([accountId, accountId]);
		expect(mintCalls.map((c) => c.name).sort()).toEqual([
			"hosted-stack",
			"hosted-subgraphs",
		]);

		const acct8 = acct8For(accountId);
		const contents = readFileSync(join(secretsRoot, acct8, ".env"), "utf8");
		// The internal key and the metered key land in different variables.
		expect(contents).toContain(`TENANT_HOSTED_READ_KEY=${MINTED_KEY}`);
		expect(contents).toContain(
			`TENANT_SUBGRAPH_READ_KEY=${MINTED_SUBGRAPH_KEY}`,
		);

		await deleteTenant(db, accountId);
	});

	test("up() is idempotent: a second call on a running tenant never calls compose or mint again", async () => {
		secretsRoot = mkdtempSync(join(tmpdir(), "workload-secrets-"));
		const accountId = crypto.randomUUID();

		await up(cfg(), accountId);
		expect(composeCalls).toHaveLength(1);
		expect(mintCalls).toHaveLength(2);

		const state = await up(cfg(), accountId);
		expect(state).toBe("running");
		expect(composeCalls).toHaveLength(1); // no second compose invocation
		expect(mintCalls).toHaveLength(2); // no second mint — no key rotation on a no-op

		await deleteTenant(db, accountId);
	});

	test("up() surfaces a non-zero compose exit as a thrown error, tears the half-started stack down, and a retry reuses the same row, port and subnet", async () => {
		secretsRoot = mkdtempSync(join(tmpdir(), "workload-secrets-"));
		const accountId = crypto.randomUUID();
		nextResult = { code: 1, stdout: "", stderr: "boom" };

		await expect(up(cfg(), accountId)).rejects.toThrow(
			/docker compose up failed/,
		);

		// The row stays (its port and subnet are not burned), still
		// `provisioning`, ready for the retry.
		const failed = await getTenant(db, accountId);
		expect(failed?.state).toBe("provisioning");

		// Cleanup called `compose down -v` for the half-started project.
		const cleanupCall = composeCalls.at(-1);
		expect(cleanupCall?.args).toContain("down");
		expect(cleanupCall?.args).toContain("-v");

		// A retried up() reuses the row's allocation and succeeds.
		nextResult = { code: 0, stdout: "", stderr: "" };
		const state = await up(cfg(), accountId);
		expect(state).toBe("running");
		const retried = await getTenant(db, accountId);
		expect(retried?.api_port).toBe(failed?.api_port);
		expect(retried?.subnet_idx).toBe(failed?.subnet_idx);

		await deleteTenant(db, accountId);
	});

	test("failed provisions do not advance the port and subnet sequences", async () => {
		secretsRoot = mkdtempSync(join(tmpdir(), "workload-secrets-"));
		const accountId = crypto.randomUUID();
		nextResult = { code: 1, stdout: "", stderr: "boom" };
		await expect(up(cfg(), accountId)).rejects.toThrow();
		const [afterFirst] = await db`SELECT last_value FROM tenant_subnet_seq`;

		for (let i = 0; i < 3; i++) {
			await expect(up(cfg(), accountId)).rejects.toThrow();
		}
		const [afterRetries] = await db`SELECT last_value FROM tenant_subnet_seq`;
		expect(afterRetries?.last_value).toBe(afterFirst?.last_value);

		await deleteTenant(db, accountId);
	});

	test("a second up() while the first is still provisioning does not start another compose run", async () => {
		secretsRoot = mkdtempSync(join(tmpdir(), "workload-secrets-"));
		const accountId = crypto.randomUUID();
		let release: () => void = () => {};
		const gate = new Promise<void>((r) => {
			release = r;
		});
		const slow: ProvisionerConfig = {
			...cfg(),
			runCompose: async (args, env) => {
				composeCalls.push({ args, env });
				await gate;
				return { code: 0, stdout: "", stderr: "" };
			},
		};

		const first = up(slow, accountId);
		await Bun.sleep(50);
		expect(await up(slow, accountId)).toBe("provisioning");
		release();
		expect(await first).toBe("running");
		expect(composeCalls.filter((c) => c.args.includes("up"))).toHaveLength(1);

		await deleteTenant(db, accountId);
	});

	test("up() cleans up even when the compose-down cleanup itself fails (logs, doesn't throw over the original error)", async () => {
		secretsRoot = mkdtempSync(join(tmpdir(), "workload-secrets-"));
		const accountId = crypto.randomUUID();
		let call = 0;
		const cfgWithFlakyCleanup: ProvisionerConfig = {
			...cfg(),
			runCompose: async (args, env) => {
				composeCalls.push({ args, env });
				call++;
				if (call === 1) return { code: 1, stdout: "", stderr: "boom" }; // the `up` that fails
				throw new Error("compose down also failed"); // the cleanup attempt
			},
		};

		await expect(up(cfgWithFlakyCleanup, accountId)).rejects.toThrow(
			/docker compose up failed/, // original error surfaces, not the cleanup error
		);
		expect((await getTenant(db, accountId))?.state).toBe("provisioning"); // row kept for the retry
		await deleteTenant(db, accountId);
	});

	test("recoverInterruptedProvisions tears down a provisioning row with compose down -v and keeps the row for the retry", async () => {
		secretsRoot = mkdtempSync(join(tmpdir(), "workload-secrets-"));
		const accountId = crypto.randomUUID();
		const acct8 = acct8For(accountId);
		await insertProvisioningTenant(db, accountId, acct8);

		const count = await recoverInterruptedProvisions(cfg());
		expect(count).toBeGreaterThanOrEqual(1);

		const mine = composeCalls.filter((c) => c.args.includes(`tenant-${acct8}`));
		expect(mine).toHaveLength(1);
		expect(mine[0]?.args).toContain("down");
		expect(mine[0]?.args).toContain("-v");
		expect(mine[0]?.env.WORKLOAD_IMAGE_TAG).toBe(TARGET_SHA);
		expect((await getTenant(db, accountId))?.state).toBe("provisioning");
		await deleteTenant(db, accountId);
	});

	test("recoverInterruptedProvisions leaves running and stopped tenants alone", async () => {
		secretsRoot = mkdtempSync(join(tmpdir(), "workload-secrets-"));
		const runningId = crypto.randomUUID();
		const stoppedId = crypto.randomUUID();
		await insertProvisioningTenant(db, runningId, acct8For(runningId));
		await forceTenantState(db, runningId, "running");
		await insertProvisioningTenant(db, stoppedId, acct8For(stoppedId));
		await forceTenantState(db, stoppedId, "stopped");

		await recoverInterruptedProvisions(cfg());

		expect((await getTenant(db, runningId))?.state).toBe("running");
		expect((await getTenant(db, stoppedId))?.state).toBe("stopped");
		const touched = composeCalls.filter(
			(c) =>
				c.args.includes(`tenant-${acct8For(runningId)}`) ||
				c.args.includes(`tenant-${acct8For(stoppedId)}`),
		);
		expect(touched).toHaveLength(0);

		await deleteTenant(db, runningId);
		await deleteTenant(db, stoppedId);
	});

	test("recoverInterruptedProvisions leaves a row another lane operation moved out of provisioning", async () => {
		secretsRoot = mkdtempSync(join(tmpdir(), "workload-secrets-"));
		const accountId = crypto.randomUUID();
		const acct8 = acct8For(accountId);
		await insertProvisioningTenant(db, accountId, acct8);

		let release: () => void = () => {};
		const gate = new Promise<void>((resolve) => {
			release = resolve;
		});
		const holder = inLane(accountId, async () => {
			await gate;
			await forceTenantState(db, accountId, "running");
		});
		const recovery = recoverInterruptedProvisions(cfg());
		await new Promise((resolve) => setTimeout(resolve, 100));
		release();
		await Promise.all([holder, recovery]);

		expect((await getTenant(db, accountId))?.state).toBe("running");
		expect(
			composeCalls.filter((c) => c.args.includes(`tenant-${acct8}`)),
		).toHaveLength(0);
		await deleteTenant(db, accountId);
	});

	test("recoverInterruptedProvisions with no resolved target skips compose and keeps the row", async () => {
		secretsRoot = mkdtempSync(join(tmpdir(), "workload-secrets-"));
		const accountId = crypto.randomUUID();
		await insertProvisioningTenant(db, accountId, acct8For(accountId));
		targetSha = null;

		await recoverInterruptedProvisions(cfg());

		expect(composeCalls).toHaveLength(0);
		expect((await getTenant(db, accountId))?.state).toBe("provisioning");
		await deleteTenant(db, accountId);
	});

	test("stop() transitions running → stopped and stops the app services, not postgres", async () => {
		secretsRoot = mkdtempSync(join(tmpdir(), "workload-secrets-"));
		const accountId = crypto.randomUUID();
		await up(cfg(), accountId);
		composeCalls.length = 0;

		await stop(cfg(), accountId, "credits");
		expect(composeCalls).toHaveLength(1);
		expect(composeCalls[0]?.args).toContain("stop");
		expect(composeCalls[0]?.args).not.toContain("postgres");
		// A stopped (out-of-credits) tenant must not keep indexing or metering.
		for (const service of ["api", "webhook-service", "migrate"]) {
			expect(composeCalls[0]?.args).toContain(service);
		}
		// `stop` still needs SOME WORKLOAD_IMAGE_TAG for compose to parse the
		// file — the value it's given doesn't change what's running.
		expect(composeCalls[0]?.env.WORKLOAD_IMAGE_TAG).toBe(TARGET_SHA);

		const row = await getTenant(db, accountId);
		expect(row?.state).toBe("stopped");
		expect(row?.stopped_at).not.toBeNull();

		await deleteTenant(db, accountId);
	});

	test("stop() reports the changed tenant so the gateway cache can drop it", async () => {
		secretsRoot = mkdtempSync(join(tmpdir(), "workload-secrets-"));
		const accountId = crypto.randomUUID();
		await up(cfg(), accountId);

		const changed: string[] = [];
		await stop(
			{ ...cfg(), onTenantChanged: (id) => changed.push(id) },
			accountId,
			"credits",
		);
		expect(changed).toEqual([accountId]);

		await deleteTenant(db, accountId);
	});

	test("a webhook-only tenant's compose calls run webhooks and never the processor", async () => {
		secretsRoot = mkdtempSync(join(tmpdir(), "workload-secrets-"));
		const accountId = crypto.randomUUID();
		await up(cfg(), accountId);
		expect((await getTenant(db, accountId))?.has_subgraphs).toBe(false);
		await stop(cfg(), accountId, "credits");
		await start(cfg(), accountId);

		expect(composeCalls.length).toBeGreaterThanOrEqual(3);
		for (const call of composeCalls) {
			expect(call.env.COMPOSE_PROFILES).toBe("webhooks");
			expect(call.args).not.toContain("subgraph-processor");
		}
		await destroy({ ...cfg(), backups: fakeBackups(0).cfg }, accountId);
	});

	test("down removes every service a stack ever ran", async () => {
		secretsRoot = mkdtempSync(join(tmpdir(), "workload-secrets-"));
		const accountId = crypto.randomUUID();
		const mainnetCfg = {
			...cfg(),
			mainnetWebhookStackAccountId: crypto.randomUUID(),
		};
		await up(mainnetCfg, accountId);
		composeCalls.length = 0;

		await destroy({ ...mainnetCfg, backups: fakeBackups(0).cfg }, accountId);

		const down = composeCalls.find((c) => c.args.includes("down"));
		expect(down?.env.COMPOSE_PROFILES).toBe("subgraphs,webhooks");
	});

	test("once the mainnet shared stack is configured, other tenants run no webhook-service and drop a leftover one", async () => {
		secretsRoot = mkdtempSync(join(tmpdir(), "workload-secrets-"));
		const stack = crypto.randomUUID();
		const accountId = crypto.randomUUID();
		const mainnetCfg = { ...cfg(), mainnetWebhookStackAccountId: stack };
		await up(mainnetCfg, accountId);
		await setTenantHasSubgraphs(db, accountId, true);
		await stop(mainnetCfg, accountId, "credits");
		await start(mainnetCfg, accountId);
		await up(mainnetCfg, stack);

		const forTenant = composeCalls.filter((c) =>
			c.args.includes(`tenant-${acct8For(accountId)}`),
		);
		for (const call of forTenant.filter((c) => !c.args.includes("down"))) {
			expect(call.env.COMPOSE_PROFILES ?? "").not.toContain("webhooks");
		}
		const stopCall = forTenant.find((c) => c.args.includes("stop"));
		expect(stopCall?.args).not.toContain("webhook-service");
		expect(stopCall?.args).toContain("subgraph-processor");
		const removed = forTenant.find((c) => c.args.includes("rm"));
		expect(removed?.args).toEqual(
			expect.arrayContaining(["rm", "--stop", "--force", "webhook-service"]),
		);

		const forStack = composeCalls.filter((c) =>
			c.args.includes(`tenant-${acct8For(stack)}`),
		);
		expect(forStack[0]?.env.COMPOSE_PROFILES).toBe("webhooks");
		expect(forStack.some((c) => c.args.includes("rm"))).toBe(false);

		await deleteTenant(db, accountId);
		await deleteTenant(db, stack);
	});

	test("a tenant with subgraphs passes both profiles on start, stop and down", async () => {
		secretsRoot = mkdtempSync(join(tmpdir(), "workload-secrets-"));
		const accountId = crypto.randomUUID();
		await up(cfg(), accountId);
		await setTenantHasSubgraphs(db, accountId, true);
		composeCalls.length = 0;

		await stop(cfg(), accountId, "credits");
		await start(cfg(), accountId);
		await destroy({ ...cfg(), backups: fakeBackups(0).cfg }, accountId);

		expect(
			composeCalls.map((c) =>
				c.args.find((a) => ["stop", "up", "down"].includes(a)),
			),
		).toEqual(["stop", "up", "down"]);
		for (const call of composeCalls) {
			expect(call.env.COMPOSE_PROFILES).toBe("subgraphs,webhooks");
		}
		expect(composeCalls[0]?.args).toContain("subgraph-processor");
	});

	test("up() on a stopped tenant restarts it instead of re-provisioning (no second mint)", async () => {
		secretsRoot = mkdtempSync(join(tmpdir(), "workload-secrets-"));
		const accountId = crypto.randomUUID();
		await up(cfg(), accountId);
		await stop(cfg(), accountId, "credits");
		composeCalls.length = 0;
		mintCalls = [];

		const state = await up(cfg(), accountId);
		expect(state).toBe("running");
		expect(composeCalls).toHaveLength(1);
		expect(composeCalls[0]?.args).toContain("up");
		expect(mintCalls).toHaveLength(0); // restart, not re-provision (key is already in the env)

		const row = await getTenant(db, accountId);
		expect(row?.state).toBe("running");

		await deleteTenant(db, accountId);
	});

	/** A tenant provisioned before subgraph hosting: its `.env` lacks the
	 *  metered key and the network vars. */
	async function seedOldTenant(): Promise<{
		accountId: string;
		envPath: string;
	}> {
		const accountId = crypto.randomUUID();
		const acct8 = acct8For(accountId);
		await insertProvisioningTenant(db, accountId, acct8);
		await forceTenantState(db, accountId, "running");
		const dir = join(secretsRoot, acct8);
		mkdirSync(dir, { recursive: true });
		const envPath = join(dir, ".env");
		writeFileSync(
			envPath,
			renderEnvFile({
				POSTGRES_PASSWORD: "pw",
				TENANT_HOSTED_READ_KEY: "sk-sl_internal",
				TENANT_API_PORT: "20001",
			}),
			{ mode: 0o600 },
		);
		return { accountId, envPath };
	}

	test("ensureTenantEnv backfills the metered key and network vars on an old tenant, mode 600, leaving existing values alone", async () => {
		secretsRoot = mkdtempSync(join(tmpdir(), "workload-secrets-"));
		const { accountId, envPath } = await seedOldTenant();

		await ensureTenantEnv(cfg(), accountId);

		const env = parseEnvFile(readFileSync(envPath, "utf8"));
		const row = await getTenant(db, accountId);
		const network = tenantNetwork(row?.subnet_idx as number);
		expect(env.TENANT_SUBGRAPH_READ_KEY).toBe(MINTED_SUBGRAPH_KEY);
		expect(env.TENANT_SUBNET).toBe(network.subnet);
		expect(env.TENANT_PG_IP).toBe(network.pgIp);
		expect(env.POSTGRES_PASSWORD).toBe("pw");
		expect(env.TENANT_HOSTED_READ_KEY).toBe("sk-sl_internal");
		expect(statSync(envPath).mode & 0o777).toBe(0o600);
		// Only the subgraph key is minted: the internal key is never rotated.
		expect(mintCalls.map((c) => c.name)).toEqual(["hosted-subgraphs"]);

		// A second pass is a no-op: no re-mint (a mint rotates the old key).
		mintCalls = [];
		await ensureTenantEnv(cfg(), accountId);
		expect(mintCalls).toHaveLength(0);

		await deleteTenant(db, accountId);
	});

	test("ensureTenantEnv never throws on a failed mint, still writes the network vars, and retries next time", async () => {
		secretsRoot = mkdtempSync(join(tmpdir(), "workload-secrets-"));
		const { accountId, envPath } = await seedOldTenant();
		const failing: ProvisionerConfig = {
			...cfg(),
			mintTenantKey: async () => {
				throw new Error("mint tenant key failed: 503");
			},
		};

		await ensureTenantEnv(failing, accountId);

		const env = parseEnvFile(readFileSync(envPath, "utf8"));
		expect(env.TENANT_SUBGRAPH_READ_KEY).toBeUndefined();
		// compose requires these; without them the whole project fails to parse.
		expect(env.TENANT_SUBNET).toMatch(/^10\.\d+\.\d+\.0\/24$/);
		expect(env.TENANT_PG_IP).toBeDefined();

		await ensureTenantEnv(cfg(), accountId);
		expect(
			parseEnvFile(readFileSync(envPath, "utf8")).TENANT_SUBGRAPH_READ_KEY,
		).toBe(MINTED_SUBGRAPH_KEY);

		await deleteTenant(db, accountId);
	});

	test("ensureTenantEnv on a tenant with no env file logs and returns instead of throwing", async () => {
		secretsRoot = mkdtempSync(join(tmpdir(), "workload-secrets-"));
		const accountId = crypto.randomUUID();
		await insertProvisioningTenant(db, accountId, acct8For(accountId));

		await expect(ensureTenantEnv(cfg(), accountId)).resolves.toBeUndefined();
		expect(mintCalls).toHaveLength(0);

		await deleteTenant(db, accountId);
	});

	describe("shared testnet stack env", () => {
		const TESTNET = {
			apiUrl: "https://api.secondlayer.tools/testnet",
			apiKey: "sk-sl_testnet-reader",
		};

		function testnetCfg(accountId: string): ProvisionerConfig {
			return { ...cfg(), testnetStack: { accountId, ...TESTNET } };
		}

		test("up() points the testnet account's env at the testnet API with its key and the flag", async () => {
			secretsRoot = mkdtempSync(join(tmpdir(), "workload-secrets-"));
			const accountId = crypto.randomUUID();

			await up(testnetCfg(accountId), accountId);

			const env = parseEnvFile(
				readFileSync(join(secretsRoot, acct8For(accountId), ".env"), "utf8"),
			);
			expect(env.HOSTED_API_URL).toBe(TESTNET.apiUrl);
			expect(env.TENANT_HOSTED_READ_KEY).toBe(TESTNET.apiKey);
			expect(env.SHARED_WEBHOOK_STACK).toBe("true");
			expect(env.STACKS_NETWORK).toBe("testnet");
			// Compose gets the same values, so the first boot has the flag.
			expect(composeCalls[0]?.env.SHARED_WEBHOOK_STACK).toBe("true");
			expect(composeCalls[0]?.env.STACKS_NETWORK).toBe("testnet");
			expect(composeCalls[0]?.env.HOSTED_API_URL).toBe(TESTNET.apiUrl);

			await deleteTenant(db, accountId);
		});

		test("ensureTenantEnv applies the same override to an existing env, and a second pass changes nothing", async () => {
			secretsRoot = mkdtempSync(join(tmpdir(), "workload-secrets-"));
			const { accountId, envPath } = await seedOldTenant();

			await ensureTenantEnv(testnetCfg(accountId), accountId);

			const env = parseEnvFile(readFileSync(envPath, "utf8"));
			expect(env.HOSTED_API_URL).toBe(TESTNET.apiUrl);
			expect(env.TENANT_HOSTED_READ_KEY).toBe(TESTNET.apiKey);
			expect(env.SHARED_WEBHOOK_STACK).toBe("true");
			expect(env.STACKS_NETWORK).toBe("testnet");
			expect(env.POSTGRES_PASSWORD).toBe("pw");

			const before = readFileSync(envPath, "utf8");
			await ensureTenantEnv(testnetCfg(accountId), accountId);
			expect(readFileSync(envPath, "utf8")).toBe(before);

			await deleteTenant(db, accountId);
		});

		test("ensureTenantEnv drops the retired testnet flag from an env rendered before the rename", async () => {
			secretsRoot = mkdtempSync(join(tmpdir(), "workload-secrets-"));
			const { accountId, envPath } = await seedOldTenant();
			writeFileSync(
				envPath,
				`${readFileSync(envPath, "utf8")}TESTNET_WEBHOOK_STACK=true\n`,
			);

			await ensureTenantEnv(testnetCfg(accountId), accountId);

			const env = parseEnvFile(readFileSync(envPath, "utf8"));
			expect(env.TESTNET_WEBHOOK_STACK).toBeUndefined();
			expect(env.SHARED_WEBHOOK_STACK).toBe("true");

			await deleteTenant(db, accountId);
		});

		test("a shared stack's env without the flag is refused, any other stack's is not", () => {
			const accountId = crypto.randomUUID();
			const testnet = testnetCfg(accountId);
			expect(() => assertSharedFlag(testnet, accountId, {})).toThrow(
				/without SHARED_WEBHOOK_STACK=true/,
			);
			expect(() =>
				assertSharedFlag(testnet, accountId, {
					SHARED_WEBHOOK_STACK: "true",
				}),
			).not.toThrow();
			expect(() =>
				assertSharedFlag(testnet, crypto.randomUUID(), {}),
			).not.toThrow();
			expect(() => assertSharedFlag(cfg(), accountId, {})).not.toThrow();
		});

		test("up() turns on the shared flag for the mainnet webhook stack and keeps the mainnet API", async () => {
			secretsRoot = mkdtempSync(join(tmpdir(), "workload-secrets-"));
			const accountId = crypto.randomUUID();
			const mainnetCfg = { ...cfg(), mainnetWebhookStackAccountId: accountId };

			await up(mainnetCfg, accountId);

			const env = parseEnvFile(
				readFileSync(join(secretsRoot, acct8For(accountId), ".env"), "utf8"),
			);
			expect(env.SHARED_WEBHOOK_STACK).toBe("true");
			expect(env.STACKS_NETWORK).toBeUndefined();
			expect(env.HOSTED_API_URL).toBe("https://api.secondlayer.tools");
			expect(env.TENANT_HOSTED_READ_KEY).toBe(MINTED_KEY);
			expect(() => assertSharedFlag(mainnetCfg, accountId, {})).toThrow(
				/without SHARED_WEBHOOK_STACK=true/,
			);

			await deleteTenant(db, accountId);
		});

		test("another account's env is unchanged when a testnet stack is configured", async () => {
			secretsRoot = mkdtempSync(join(tmpdir(), "workload-secrets-"));
			const testnetAccount = crypto.randomUUID();
			const other = crypto.randomUUID();

			await up(testnetCfg(testnetAccount), other);

			const env = parseEnvFile(
				readFileSync(join(secretsRoot, acct8For(other), ".env"), "utf8"),
			);
			expect(env.HOSTED_API_URL).toBe("https://api.secondlayer.tools");
			expect(env.TENANT_HOSTED_READ_KEY).toBe(MINTED_KEY);
			expect(env.SHARED_WEBHOOK_STACK).toBeUndefined();

			const old = await seedOldTenant();
			const before = readFileSync(old.envPath, "utf8");
			await ensureTenantEnv(testnetCfg(testnetAccount), old.accountId);
			const after = parseEnvFile(readFileSync(old.envPath, "utf8"));
			expect(after.SHARED_WEBHOOK_STACK).toBeUndefined();
			expect(after.TENANT_HOSTED_READ_KEY).toBe("sk-sl_internal");
			expect(before).not.toContain("SHARED_WEBHOOK_STACK");

			await deleteTenant(db, other);
			await deleteTenant(db, old.accountId);
		});
	});

	test("start() backfills an old tenant's env before running compose, and a failed backfill doesn't stop the start", async () => {
		secretsRoot = mkdtempSync(join(tmpdir(), "workload-secrets-"));
		const { accountId, envPath } = await seedOldTenant();
		await forceTenantState(db, accountId, "stopped");
		let envAtCompose: Record<string, string> = {};
		const withSnapshot: ProvisionerConfig = {
			...cfg(),
			runCompose: async (args, env) => {
				envAtCompose = parseEnvFile(readFileSync(envPath, "utf8"));
				composeCalls.push({ args, env });
				return nextResult;
			},
		};
		await start(withSnapshot, accountId);
		expect(envAtCompose.TENANT_SUBGRAPH_READ_KEY).toBe(MINTED_SUBGRAPH_KEY);
		expect(envAtCompose.TENANT_SUBNET).toBeDefined();
		expect((await getTenant(db, accountId))?.state).toBe("running");

		// Same tenant, mint down: start still succeeds.
		await forceTenantState(db, accountId, "stopped");
		writeFileSync(envPath, renderEnvFile({ POSTGRES_PASSWORD: "pw" }), {
			mode: 0o600,
		});
		await start(
			{
				...cfg(),
				mintTenantKey: async () => {
					throw new Error("down");
				},
			},
			accountId,
		);
		expect((await getTenant(db, accountId))?.state).toBe("running");

		await deleteTenant(db, accountId);
	});

	test("start() undoes stop()", async () => {
		secretsRoot = mkdtempSync(join(tmpdir(), "workload-secrets-"));
		const accountId = crypto.randomUUID();
		await up(cfg(), accountId);
		await stop(cfg(), accountId, "credits");

		await start(cfg(), accountId);
		const row = await getTenant(db, accountId);
		expect(row?.state).toBe("running");

		await deleteTenant(db, accountId);
	});

	test("start() always uses the CURRENT target, not whatever the tenant last ran (stopped tenants upgrade lazily)", async () => {
		secretsRoot = mkdtempSync(join(tmpdir(), "workload-secrets-"));
		const accountId = crypto.randomUUID();
		await up(cfg(), accountId); // provisions on TARGET_SHA
		await stop(cfg(), accountId, "credits");
		targetSha = OTHER_SHA; // a deploy landed while it was stopped
		composeCalls.length = 0;

		await start(cfg(), accountId);
		expect(composeCalls[0]?.env.WORKLOAD_IMAGE_TAG).toBe(targetSha);

		const row = await getTenant(db, accountId);
		expect(row?.image_sha).toBe(targetSha);

		await deleteTenant(db, accountId);
	});

	test("start() refuses when no target has resolved", async () => {
		secretsRoot = mkdtempSync(join(tmpdir(), "workload-secrets-"));
		const accountId = crypto.randomUUID();
		await up(cfg(), accountId);
		await stop(cfg(), accountId, "credits");
		composeCalls.length = 0;
		targetSha = null;

		await expect(start(cfg(), accountId)).rejects.toThrow(
			/no resolved image target/,
		);
		expect(composeCalls).toHaveLength(0);

		const row = await getTenant(db, accountId);
		expect(row?.state).toBe("stopped"); // untouched by the refused start

		await deleteTenant(db, accountId);
	});

	test("start() keeps current image_sha and image_sequence when target sequence is lower or null", async () => {
		secretsRoot = mkdtempSync(join(tmpdir(), "workload-secrets-"));
		const accountId = crypto.randomUUID();
		await up({ ...cfg(), getTargetSequence: () => 500 }, accountId);
		await stop(cfg(), accountId, "credits");

		targetSha = OTHER_SHA;
		composeCalls.length = 0;
		await start({ ...cfg(), getTargetSequence: () => 400 }, accountId);
		expect(composeCalls[0]?.env.WORKLOAD_IMAGE_TAG).toBe(TARGET_SHA);
		let row = await getTenant(db, accountId);
		expect(row?.state).toBe("running");
		expect(row?.image_sha).toBe(TARGET_SHA);
		expect(Number(row?.image_sequence)).toBe(500);

		await stop(cfg(), accountId, "credits");
		composeCalls.length = 0;
		await start({ ...cfg(), getTargetSequence: () => null }, accountId);
		expect(composeCalls[0]?.env.WORKLOAD_IMAGE_TAG).toBe(TARGET_SHA);
		row = await getTenant(db, accountId);
		expect(row?.state).toBe("running");
		expect(row?.image_sha).toBe(TARGET_SHA);
		expect(Number(row?.image_sequence)).toBe(500);

		await deleteTenant(db, accountId);
	});

	test("start() refuses when downgrade is blocked and tenant has no recorded image_sha", async () => {
		secretsRoot = mkdtempSync(join(tmpdir(), "workload-secrets-"));
		const accountId = crypto.randomUUID();
		await up({ ...cfg(), getTargetSequence: () => 500 }, accountId);
		await stop(cfg(), accountId, "credits");
		await db`UPDATE tenants SET image_sha = NULL WHERE account_id = ${accountId}`;
		composeCalls.length = 0;

		await expect(
			start({ ...cfg(), getTargetSequence: () => 400 }, accountId),
		).rejects.toThrow(/behind tenant sequence/);
		expect(composeCalls).toHaveLength(0);
		expect((await getTenant(db, accountId))?.state).toBe("stopped");

		await setTenantImageSha(db, accountId, TARGET_SHA, 500);
		await deleteTenant(db, accountId);
	});

	test("destroy() takes a final dump, then leaves a destroyed tombstone after compose down -v", async () => {
		secretsRoot = mkdtempSync(join(tmpdir(), "workload-secrets-"));
		const accountId = crypto.randomUUID();
		await up(cfg(), accountId);
		const backups = fakeBackups(0);

		await destroy({ ...cfg(), backups: backups.cfg }, accountId);
		expect((await getTenant(db, accountId))?.state).toBe("destroyed");
		expect([...backups.objects.keys()]).toEqual([
			expect.stringMatching(
				new RegExp(`^tenant-backups/final/${acct8For(accountId)}/`),
			),
		]);

		const lastCall = composeCalls.at(-1);
		expect(lastCall?.args).toContain("down");
		expect(lastCall?.args).toContain("-v");
	});

	test("destroy refuses to tear down a tenant whose final dump failed", async () => {
		secretsRoot = mkdtempSync(join(tmpdir(), "workload-secrets-"));
		const accountId = crypto.randomUUID();
		await up(cfg(), accountId);
		composeCalls.length = 0;
		const backups = fakeBackups(1);

		await expect(
			destroy({ ...cfg(), backups: backups.cfg }, accountId),
		).rejects.toThrow("pg_dump failed");
		expect(composeCalls).toHaveLength(0);
		expect((await getTenant(db, accountId))?.state).toBe("running");
		expect(backups.objects.size).toBe(0);

		await deleteTenant(db, accountId);
	});

	test("destroy refuses to run without a backup store", async () => {
		secretsRoot = mkdtempSync(join(tmpdir(), "workload-secrets-"));
		const accountId = crypto.randomUUID();
		await up(cfg(), accountId);
		composeCalls.length = 0;

		await expect(destroy(cfg(), accountId)).rejects.toThrow(
			"no backup store configured",
		);
		expect(composeCalls).toHaveLength(0);

		await deleteTenant(db, accountId);
	});

	test("ten parallel starts of a stopped tenant run compose up once", async () => {
		secretsRoot = mkdtempSync(join(tmpdir(), "workload-secrets-"));
		const accountId = crypto.randomUUID();
		await up(cfg(), accountId);
		await stop(cfg(), accountId, "credits");
		composeCalls.length = 0;
		const slow: ProvisionerConfig = {
			...cfg(),
			runCompose: async (args, env) => {
				composeCalls.push({ args, env });
				await Bun.sleep(30);
				return { code: 0, stdout: "", stderr: "" };
			},
		};

		await Promise.all(Array.from({ length: 10 }, () => start(slow, accountId)));

		expect(composeCalls.filter((c) => c.args.includes("up"))).toHaveLength(1);
		expect((await getTenant(db, accountId))?.state).toBe("running");

		await deleteTenant(db, accountId);
	});

	test("a start requested during a slow compose stop waits for it, and the row ends matching the last compose op", async () => {
		secretsRoot = mkdtempSync(join(tmpdir(), "workload-secrets-"));
		const accountId = crypto.randomUUID();
		await up(cfg(), accountId);
		composeCalls.length = 0;
		const events: string[] = [];
		let releaseStop = () => {};
		const slow: ProvisionerConfig = {
			...cfg(),
			runCompose: async (args) => {
				const op = args.includes("stop") ? "stop" : "up";
				events.push(`${op}:begin`);
				if (op === "stop") {
					await new Promise<void>((resolve) => {
						releaseStop = resolve;
					});
				}
				events.push(`${op}:end`);
				return { code: 0, stdout: "", stderr: "" };
			},
		};

		const stopping = stop(slow, accountId, "credits");
		// The row says stopped while compose is still stopping: a gateway sees
		// that and asks for a start.
		while ((await getTenant(db, accountId))?.state !== "stopped") {
			await Bun.sleep(1);
		}
		const starting = start(slow, accountId);
		await Bun.sleep(30);
		expect(events).toEqual(["stop:begin"]);

		releaseStop();
		await Promise.all([stopping, starting]);

		expect(events).toEqual(["stop:begin", "stop:end", "up:begin", "up:end"]);
		expect((await getTenant(db, accountId))?.state).toBe("running");

		await deleteTenant(db, accountId);
	});

	test("a start that fails is retried by the next caller, not cached", async () => {
		secretsRoot = mkdtempSync(join(tmpdir(), "workload-secrets-"));
		const accountId = crypto.randomUUID();
		await up(cfg(), accountId);
		await stop(cfg(), accountId, "credits");

		nextResult = { code: 1, stdout: "", stderr: "boom" };
		await expect(start(cfg(), accountId)).rejects.toThrow("restart) failed");
		expect((await getTenant(db, accountId))?.state).toBe("stopped");

		nextResult = { code: 0, stdout: "", stderr: "" };
		await start(cfg(), accountId);
		expect((await getTenant(db, accountId))?.state).toBe("running");

		await deleteTenant(db, accountId);
	});

	test("a failed compose stop puts the tenant back to running with its start time", async () => {
		secretsRoot = mkdtempSync(join(tmpdir(), "workload-secrets-"));
		const accountId = crypto.randomUUID();
		await up(cfg(), accountId);
		const before = await getTenant(db, accountId);

		nextResult = { code: 1, stdout: "", stderr: "boom" };
		await expect(stop(cfg(), accountId, "credits")).rejects.toThrow(
			"compose stop failed",
		);

		const row = await getTenant(db, accountId);
		expect(row?.state).toBe("running");
		expect(row?.stop_reason).toBeNull();
		expect(row?.started_at).toEqual(before?.started_at ?? null);

		await deleteTenant(db, accountId);
	});

	test("an idle stop leaves a tenant running when it was restarted after the poll read it", async () => {
		secretsRoot = mkdtempSync(join(tmpdir(), "workload-secrets-"));
		const accountId = crypto.randomUUID();
		await up(cfg(), accountId);
		await db`UPDATE tenants SET started_at = now() - interval '1 minute' WHERE account_id = ${accountId}`;
		const seen = (await getTenant(db, accountId))?.started_at ?? null;
		await forceTenantState(db, accountId, "stopped", "credits");
		await forceTenantState(db, accountId, "running");
		composeCalls.length = 0;

		const stopped = await stop(
			{ ...cfg(), countWorkloads: async () => 0 },
			accountId,
			"idle",
			{ ifStartedAt: seen },
		);

		expect(stopped).toBe(false);
		expect((await getTenant(db, accountId))?.state).toBe("running");
		expect(composeCalls).toHaveLength(0);

		await deleteTenant(db, accountId);
	});

	test("destroy leaves a tombstone that up() refuses and the poll ignores", async () => {
		secretsRoot = mkdtempSync(join(tmpdir(), "workload-secrets-"));
		const accountId = crypto.randomUUID();
		await up(cfg(), accountId);
		const backups = fakeBackups(0);
		await destroy({ ...cfg(), backups: backups.cfg }, accountId);
		composeCalls.length = 0;
		mintCalls = [];

		expect(await up(cfg(), accountId)).toBe("destroyed");
		await start(cfg(), accountId);
		await pollCredits({
			...cfg(),
			checkCreditsOk: async () => ({ [accountId]: { ok: true, reason: null } }),
		});

		expect(composeCalls).toHaveLength(0);
		expect(mintCalls).toHaveLength(0);
		expect((await getTenant(db, accountId))?.state).toBe("destroyed");

		// A second destroy is a no-op: no new dump, still a tombstone.
		const dumps = backups.objects.size;
		await destroy({ ...cfg(), backups: backups.cfg }, accountId);
		expect(backups.objects.size).toBe(dumps);
		expect((await getTenant(db, accountId))?.state).toBe("destroyed");

		await deleteTenant(db, accountId);
	});

	test("destroy() on a never-provisioned account skips compose down, writes a tombstone, and blocks up()", async () => {
		secretsRoot = mkdtempSync(join(tmpdir(), "workload-secrets-"));
		const accountId = crypto.randomUUID();
		const backups = fakeBackups(0);
		composeCalls.length = 0;

		await destroy({ ...cfg(), backups: backups.cfg }, accountId);
		expect(composeCalls).toHaveLength(0);
		expect(backups.objects.size).toBe(0);
		expect((await getTenant(db, accountId))?.state).toBe("destroyed");

		expect(await up(cfg(), accountId)).toBe("destroyed");
		expect(composeCalls).toHaveLength(0);

		await destroy({ ...cfg(), backups: backups.cfg }, accountId);
		expect(composeCalls).toHaveLength(0);
		expect((await getTenant(db, accountId))?.state).toBe("destroyed");

		await deleteTenant(db, accountId);
	});

	test("destroy() on a never-provisioned account with a stray .env runs compose down then tombstones", async () => {
		secretsRoot = mkdtempSync(join(tmpdir(), "workload-secrets-"));
		const accountId = crypto.randomUUID();
		const dir = join(secretsRoot, acct8For(accountId));
		mkdirSync(dir, { recursive: true });
		writeFileSync(join(dir, ".env"), "POSTGRES_PASSWORD=pw\n", { mode: 0o600 });
		const backups = fakeBackups(0);
		composeCalls.length = 0;

		await destroy({ ...cfg(), backups: backups.cfg }, accountId);
		expect(composeCalls).toHaveLength(1);
		expect(composeCalls[0]?.args).toContain("down");
		expect((await getTenant(db, accountId))?.state).toBe("destroyed");

		await deleteTenant(db, accountId);
	});

	test("a failed provision keeps its provisioning row so the next request retries on it", async () => {
		secretsRoot = mkdtempSync(join(tmpdir(), "workload-secrets-"));
		const accountId = crypto.randomUUID();
		nextResult = { code: 1, stdout: "", stderr: "boom" };
		await expect(up(cfg(), accountId)).rejects.toThrow("compose up failed");
		expect((await getTenant(db, accountId))?.state).toBe("provisioning");
		await deleteTenant(db, accountId);
	});

	describe("account lane", () => {
		const LANE_TEST_TIMEOUT_MS = 5_000;

		test(
			"up() on a stopped tenant restarts it inside the lane, alongside a start(), without deadlocking",
			async () => {
				secretsRoot = mkdtempSync(join(tmpdir(), "workload-secrets-"));
				const accountId = crypto.randomUUID();
				await up(cfg(), accountId);
				await stop(cfg(), accountId, "credits");
				composeCalls.length = 0;

				const [viaUp] = await Promise.all([
					up(cfg(), accountId),
					start(cfg(), accountId),
				]);

				expect(viaUp).toBe("running");
				expect(composeCalls.filter((c) => c.args.includes("up"))).toHaveLength(
					1,
				);
				expect((await getTenant(db, accountId))?.state).toBe("running");

				await deleteTenant(db, accountId);
			},
			LANE_TEST_TIMEOUT_MS,
		);

		test(
			"up() that loses its row to a destroy while compose ran tears the new stack down",
			async () => {
				secretsRoot = mkdtempSync(join(tmpdir(), "workload-secrets-"));
				const accountId = crypto.randomUUID();
				const racing: ProvisionerConfig = {
					...cfg(),
					runCompose: async (args, env) => {
						composeCalls.push({ args, env });
						if (args.includes("up")) {
							await forceTenantState(db, accountId, "destroyed");
						}
						return { code: 0, stdout: "", stderr: "" };
					},
				};

				expect(await up(racing, accountId)).toBe("destroyed");

				const last = composeCalls.at(-1);
				expect(last?.args).toContain(`tenant-${acct8For(accountId)}`);
				expect(last?.args).toContain("down");
				expect(last?.args).toContain("-v");
				expect((await getTenant(db, accountId))?.state).toBe("destroyed");

				await deleteTenant(db, accountId);
			},
			LANE_TEST_TIMEOUT_MS,
		);

		for (const owner of ["running", "stopped"] as const) {
			test(
				`up() that loses its row to a ${owner} owner leaves the stack alone`,
				async () => {
					secretsRoot = mkdtempSync(join(tmpdir(), "workload-secrets-"));
					const accountId = crypto.randomUUID();
					const racing: ProvisionerConfig = {
						...cfg(),
						runCompose: async (args, env) => {
							composeCalls.push({ args, env });
							if (args.includes("up")) {
								await forceTenantState(db, accountId, owner);
							}
							return { code: 0, stdout: "", stderr: "" };
						},
					};

					expect(await up(racing, accountId)).toBe(owner);

					expect(composeCalls.some((c) => c.args.includes("down"))).toBe(false);

					await deleteTenant(db, accountId);
				},
				LANE_TEST_TIMEOUT_MS,
			);
		}

		test(
			"a destroy during a slow up() waits for it, then removes the stack it brought up",
			async () => {
				secretsRoot = mkdtempSync(join(tmpdir(), "workload-secrets-"));
				const accountId = crypto.randomUUID();
				const events: string[] = [];
				let releaseUp = () => {};
				const slow: ProvisionerConfig = {
					...cfg(),
					backups: fakeBackups(0).cfg,
					runCompose: async (args) => {
						const op = args.includes("down") ? "down" : "up";
						events.push(`${op}:begin`);
						if (op === "up") {
							await new Promise<void>((resolve) => {
								releaseUp = resolve;
							});
						}
						events.push(`${op}:end`);
						return { code: 0, stdout: "", stderr: "" };
					},
				};

				const provisioning = up(slow, accountId);
				while (!events.includes("up:begin")) await Bun.sleep(1);
				const destroying = destroy(slow, accountId);
				await Bun.sleep(30);
				expect(events).toEqual(["up:begin"]);

				releaseUp();
				const [state] = await Promise.all([provisioning, destroying]);

				expect(state).toBe("running");
				expect(events).toEqual([
					"up:begin",
					"up:end",
					"down:begin",
					"down:end",
				]);
				expect((await getTenant(db, accountId))?.state).toBe("destroyed");

				await deleteTenant(db, accountId);
			},
			LANE_TEST_TIMEOUT_MS,
		);

		test(
			"up() answers for a running tenant without waiting on a busy lane",
			async () => {
				secretsRoot = mkdtempSync(join(tmpdir(), "workload-secrets-"));
				const accountId = crypto.randomUUID();
				await up(cfg(), accountId);
				let release = () => {};
				const held = inLane(
					accountId,
					() =>
						new Promise<void>((resolve) => {
							release = resolve;
						}),
				);

				expect(await up(cfg(), accountId)).toBe("running");

				release();
				await held;
				await deleteTenant(db, accountId);
			},
			LANE_TEST_TIMEOUT_MS,
		);
	});
});

describe.skipIf(!HAS_DB)("pollCredits (review fix 3a)", () => {
	let secretsRoot: string;
	const composeCalls: Array<{ args: string[]; env: Record<string, string> }> =
		[];

	function cfg(
		creditsOk: Record<string, boolean | "cap">,
		workloads: number | null = 1,
	): ProvisionerConfig {
		return {
			db,
			secretsRoot,
			composeFile: "docker/workload/tenant.compose.yml",
			hostedApiUrl: "https://api.secondlayer.tools",
			runCompose: async (args, env) => {
				composeCalls.push({ args, env });
				return { code: 0, stdout: "", stderr: "" };
			},
			mintTenantKey: async () => "sk-sl_minted",
			checkCreditsOk: async (ids) =>
				Object.fromEntries(
					ids.map((id) => {
						const value = creditsOk[id] ?? false;
						if (value === true) return [id, { ok: true, reason: null }];
						return [
							id,
							{ ok: false, reason: value === "cap" ? "cap" : "credits" },
						];
					}),
				),
			countWorkloads: async () => workloads,
			getTargetSha: () => TARGET_SHA,
		};
	}

	/** Backdate a tenant's start past the idle grace period. */
	async function startedLongAgo(accountId: string): Promise<void> {
		await db`UPDATE tenants SET started_at = now() - interval '1 hour' WHERE account_id = ${accountId}`;
	}

	beforeAll(async () => {
		secretsRoot = mkdtempSync(join(tmpdir(), "workload-secrets-poll-"));
		await ensureControlSchema(db);
	});

	afterEach(() => {
		composeCalls.length = 0;
	});

	afterAll(async () => {
		rmSync(secretsRoot, { recursive: true, force: true });
		await db.end();
	});

	test("running & zero balance → stopped", async () => {
		const accountId = crypto.randomUUID();
		await up(cfg({}), accountId);
		composeCalls.length = 0;

		await pollCredits(cfg({ [accountId]: false }));

		const row = await getTenant(db, accountId);
		expect(row?.state).toBe("stopped");
		expect(composeCalls.some((c) => c.args.includes("stop"))).toBe(true);

		await deleteTenant(db, accountId);
	});

	test("stopped & topped up → running", async () => {
		const accountId = crypto.randomUUID();
		await up(cfg({}), accountId);
		await stop(cfg({}), accountId, "credits");
		composeCalls.length = 0;

		await pollCredits(cfg({ [accountId]: true }));

		const row = await getTenant(db, accountId);
		expect(row?.state).toBe("running");
		expect(composeCalls.some((c) => c.args.includes("up"))).toBe(true);

		await deleteTenant(db, accountId);
	});

	test("running & funded stays running (no compose call)", async () => {
		const accountId = crypto.randomUUID();
		await up(cfg({}), accountId);
		composeCalls.length = 0;

		await pollCredits(cfg({ [accountId]: true }));

		expect(composeCalls).toHaveLength(0);
		const row = await getTenant(db, accountId);
		expect(row?.state).toBe("running");

		await deleteTenant(db, accountId);
	});

	function cfgWith(statuses: Record<string, CreditsStatus>): ProvisionerConfig {
		return {
			...cfg({}),
			checkCreditsOk: async (ids) =>
				Object.fromEntries(
					ids.map((id) => [
						id,
						statuses[id] ?? { ok: false, reason: "credits" },
					]),
				),
		};
	}

	const inADay = () => new Date(Date.now() + 23 * 60 * 60_000);

	test("out of credits with auto-refill retrying inside its grace stays running", async () => {
		const accountId = crypto.randomUUID();
		await up(cfg({}), accountId);
		composeCalls.length = 0;

		await pollCredits(
			cfgWith({
				[accountId]: { ok: false, reason: "credits", graceUntil: inADay() },
			}),
		);

		expect((await getTenant(db, accountId))?.state).toBe("running");
		expect(composeCalls).toHaveLength(0);
		await deleteTenant(db, accountId);
	});

	test("out of credits after the grace ends → stopped", async () => {
		const accountId = crypto.randomUUID();
		await up(cfg({}), accountId);

		await pollCredits(
			cfgWith({
				[accountId]: {
					ok: false,
					reason: "credits",
					graceUntil: new Date(Date.now() - 1000),
				},
			}),
		);

		const row = await getTenant(db, accountId);
		expect(row?.state).toBe("stopped");
		expect(row?.stop_reason).toBe("credits");
		await deleteTenant(db, accountId);
	});

	test("the spend cap is never graced", async () => {
		const accountId = crypto.randomUUID();
		await up(cfg({}), accountId);

		await pollCredits(
			cfgWith({
				[accountId]: { ok: false, reason: "cap", graceUntil: inADay() },
			}),
		);

		expect((await getTenant(db, accountId))?.stop_reason).toBe("cap");
		await deleteTenant(db, accountId);
	});

	test("a new memory profile on a running stack marks it for the rolling upgrade", async () => {
		const accountId = crypto.randomUUID();
		await up(cfg({}), accountId);
		await setTenantTemplateSha(db, accountId, "template-before");

		await pollCredits(
			cfgWith({
				[accountId]: { ok: true, reason: null, memoryProfile: "large" },
			}),
		);

		const row = await getTenant(db, accountId);
		expect(row?.memory_profile).toBe("large");
		expect(row?.template_sha).toBeNull();
		await deleteTenant(db, accountId);
	});

	test("a stopped stack starts on its new memory profile", async () => {
		const accountId = crypto.randomUUID();
		await up(cfg({}), accountId);
		await stop(cfg({}), accountId, "credits");
		composeCalls.length = 0;

		await pollCredits(
			cfgWith({ [accountId]: { ok: true, reason: null, memoryProfile: "xl" } }),
		);

		const upCall = composeCalls.find((c) => c.args.includes("up"));
		expect(upCall?.env).toMatchObject({
			TENANT_PG_MEM: "4g",
			TENANT_APP_MEM: "2g",
		});
		await deleteTenant(db, accountId);
	});

	test("a new stack comes up on the standard memory profile", async () => {
		const accountId = crypto.randomUUID();
		composeCalls.length = 0;
		await up(cfg({}), accountId);
		const upCall = composeCalls.find((c) => c.args.includes("up"));
		expect(upCall?.env).toMatchObject({
			TENANT_PG_MEM: "192m",
			TENANT_APP_MEM: "512m",
		});
		expect((await getTenant(db, accountId))?.memory_profile).toBe("standard");
		await deleteTenant(db, accountId);
	});

	test("running & over the spend cap → stopped with reason cap", async () => {
		const accountId = crypto.randomUUID();
		await up(cfg({}), accountId);

		await pollCredits(cfg({ [accountId]: "cap" }));

		const row = await getTenant(db, accountId);
		expect(row?.state).toBe("stopped");
		expect(row?.stop_reason).toBe("cap");

		await deleteTenant(db, accountId);
	});

	test("a running tenant with no active webhooks or subgraphs stops as idle", async () => {
		const accountId = crypto.randomUUID();
		await up(cfg({}), accountId);
		await startedLongAgo(accountId);
		composeCalls.length = 0;

		await pollCredits(cfg({ [accountId]: true }, 0));

		const row = await getTenant(db, accountId);
		expect(row?.state).toBe("stopped");
		expect(row?.stop_reason).toBe("idle");
		expect(composeCalls.some((c) => c.args.includes("stop"))).toBe(true);

		await deleteTenant(db, accountId);
	});

	test("a webhook created after the poll counted zero keeps the tenant running", async () => {
		const accountId = crypto.randomUUID();
		await up(cfg({}), accountId);
		await startedLongAgo(accountId);
		composeCalls.length = 0;
		// The poll reads 0; by the time the stop re-checks, the user created one.
		const counts = [0, 1];
		await pollCredits({
			...cfg({ [accountId]: true }),
			countWorkloads: async () => counts.shift() ?? 1,
		});

		const row = await getTenant(db, accountId);
		expect(row?.state).toBe("running");
		expect(row?.stop_reason).toBeNull();
		expect(composeCalls.some((c) => c.args.includes("stop"))).toBe(false);

		await deleteTenant(db, accountId);
	});

	test("the shared testnet stack is never idle-stopped, while another idle account still is", async () => {
		const testnetAccount = crypto.randomUUID();
		const other = crypto.randomUUID();
		const testnetCfg: ProvisionerConfig = {
			...cfg({ [testnetAccount]: true, [other]: true }, 0),
			testnetStack: {
				accountId: testnetAccount,
				apiUrl: "https://api.secondlayer.tools/testnet",
				apiKey: "sk-sl_testnet-reader",
			},
		};
		await up(testnetCfg, testnetAccount);
		await up(testnetCfg, other);
		await startedLongAgo(testnetAccount);
		await startedLongAgo(other);

		await pollCredits(testnetCfg);

		expect((await getTenant(db, testnetAccount))?.state).toBe("running");
		expect((await getTenant(db, other))?.state).toBe("stopped");
		expect((await getTenant(db, other))?.stop_reason).toBe("idle");

		await deleteTenant(db, testnetAccount);
		await deleteTenant(db, other);
	});

	test("the mainnet shared webhook stack is never idle-stopped either", async () => {
		const stack = crypto.randomUUID();
		const mainnetCfg: ProvisionerConfig = {
			...cfg({ [stack]: true }, 0),
			mainnetWebhookStackAccountId: stack,
		};
		await up(mainnetCfg, stack);
		await startedLongAgo(stack);

		await pollCredits(mainnetCfg);

		expect((await getTenant(db, stack))?.state).toBe("running");
		await deleteTenant(db, stack);
	});

	test("an idle-stopped tenant is not restarted by the poll", async () => {
		const accountId = crypto.randomUUID();
		await up(cfg({}), accountId);
		await stop(cfg({}, 0), accountId, "idle");
		composeCalls.length = 0;

		await pollCredits(cfg({ [accountId]: true }, 0));

		expect(composeCalls).toHaveLength(0);
		const row = await getTenant(db, accountId);
		expect(row?.state).toBe("stopped");
		expect(row?.stop_reason).toBe("idle");

		await deleteTenant(db, accountId);
	});

	test("starting a tenant clears its stop reason and stamps started_at", async () => {
		const accountId = crypto.randomUUID();
		await up(cfg({}), accountId);
		await stop(cfg({}, 0), accountId, "idle");

		await start(cfg({}), accountId);

		const row = await getTenant(db, accountId);
		expect(row?.state).toBe("running");
		expect(row?.stop_reason).toBeNull();
		expect(row?.started_at).toBeInstanceOf(Date);

		await deleteTenant(db, accountId);
	});

	test("a tenant started under 15 minutes ago is never idle-stopped", async () => {
		const accountId = crypto.randomUUID();
		await up(cfg({}), accountId);
		composeCalls.length = 0;

		await pollCredits(cfg({ [accountId]: true }, 0));

		expect(composeCalls).toHaveLength(0);
		const row = await getTenant(db, accountId);
		expect(row?.state).toBe("running");

		await deleteTenant(db, accountId);
	});

	test("an unreadable count never stops a tenant", async () => {
		const accountId = crypto.randomUUID();
		await up(cfg({}), accountId);
		await startedLongAgo(accountId);
		composeCalls.length = 0;

		await pollCredits(cfg({ [accountId]: true }, null));

		expect(composeCalls).toHaveLength(0);
		const row = await getTenant(db, accountId);
		expect(row?.state).toBe("running");

		await deleteTenant(db, accountId);
	});

	test("a tenant with an active webhook or subgraph keeps running", async () => {
		const accountId = crypto.randomUUID();
		await up(cfg({}), accountId);
		await startedLongAgo(accountId);
		composeCalls.length = 0;

		await pollCredits(cfg({ [accountId]: true }, 2));

		expect(composeCalls).toHaveLength(0);
		expect((await getTenant(db, accountId))?.state).toBe("running");

		await deleteTenant(db, accountId);
	});

	test("provisioning tenants are excluded from the poll", async () => {
		const accountId = crypto.randomUUID();
		await insertProvisioningTenant(db, accountId, acct8For(accountId));

		await pollCredits(cfg({ [accountId]: false }));

		expect(composeCalls).toHaveLength(0);
		const row = await getTenant(db, accountId);
		expect(row?.state).toBe("provisioning"); // untouched

		await deleteTenant(db, accountId);
	});

	test("one tenant's transition failure doesn't stop the rest of the batch", async () => {
		const good = crypto.randomUUID();
		const bad = crypto.randomUUID();
		await up(cfg({}), good);
		await up(cfg({}), bad);
		composeCalls.length = 0;

		let call = 0;
		const cfgFlaky: ProvisionerConfig = {
			...cfg({ [good]: false, [bad]: false }),
			runCompose: async (args, env) => {
				call++;
				if (args.includes(`tenant-${acct8For(bad)}`)) {
					throw new Error("compose stop failed for bad tenant");
				}
				composeCalls.push({ args, env });
				return { code: 0, stdout: "", stderr: "" };
			},
		};
		await pollCredits(cfgFlaky);

		const goodRow = await getTenant(db, good);
		expect(goodRow?.state).toBe("stopped"); // succeeded despite the other failing
		const badRow = await getTenant(db, bad);
		expect(badRow?.state).toBe("running"); // untouched by its own failed transition

		await deleteTenant(db, good);
		await deleteTenant(db, bad);
		void call;
	});
});

describe("makeCheckCreditsOk", () => {
	test("reads the stop reason, and a bare boolean from an older app-server as a credit stop", async () => {
		const check = makeCheckCreditsOk(
			"https://api.example",
			"host-key",
			async () =>
				Response.json({
					a: { ok: true, reason: null },
					b: { ok: false, reason: "cap" },
					c: { ok: false, reason: "credits" },
					d: false,
					e: true,
				}),
		);
		expect(await check(["a", "b", "c", "d", "e"])).toEqual({
			a: { ok: true, reason: null },
			b: { ok: false, reason: "cap" },
			c: { ok: false, reason: "credits" },
			d: { ok: false, reason: "credits" },
			e: { ok: true, reason: null },
		});
	});

	test("reads the refill grace and the memory profile, and drops a grace on a cap stop", async () => {
		const check = makeCheckCreditsOk(
			"https://api.example",
			"host-key",
			async () =>
				Response.json({
					a: {
						ok: false,
						reason: "credits",
						grace_until: "2026-12-04T12:00:00.000Z",
						memory_profile: "large",
					},
					b: {
						ok: false,
						reason: "cap",
						grace_until: "2026-12-04T12:00:00.000Z",
					},
					c: { ok: true, reason: null, memory_profile: "huge" },
				}),
		);
		expect(await check(["a", "b", "c"])).toEqual({
			a: {
				ok: false,
				reason: "credits",
				graceUntil: new Date("2026-12-04T12:00:00.000Z"),
				memoryProfile: "large",
			},
			b: { ok: false, reason: "cap" },
			c: { ok: true, reason: null },
		});
	});
});

describe("testnetStackFromEnv", () => {
	test("all three set builds the config", () => {
		expect(
			testnetStackFromEnv({
				TESTNET_STACK_ACCOUNT_ID: "acct",
				TESTNET_API_URL: "https://api.secondlayer.tools/testnet",
				TESTNET_API_KEY: "sk-sl_x",
			}),
		).toEqual({
			accountId: "acct",
			apiUrl: "https://api.secondlayer.tools/testnet",
			apiKey: "sk-sl_x",
		});
	});

	test("none set is undefined", () => {
		expect(testnetStackFromEnv({})).toBeUndefined();
	});

	test("a partial set is undefined, never half-applied", () => {
		expect(
			testnetStackFromEnv({
				TESTNET_STACK_ACCOUNT_ID: "acct",
				TESTNET_API_URL: "https://api.secondlayer.tools/testnet",
			}),
		).toBeUndefined();
		expect(testnetStackFromEnv({ TESTNET_API_KEY: "sk-sl_x" })).toBeUndefined();
	});
});
