import {
	afterAll,
	afterEach,
	beforeAll,
	describe,
	expect,
	test,
} from "bun:test";
import {
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import postgres from "postgres";
import {
	type TenantRow,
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
	type ProvisionerConfig,
	inLane,
	parseEnvFile,
	renderEnvFile,
	sharedSubgraphsComposeFile,
	templateSha,
} from "./provisioner.ts";
import { forceTenantState } from "./tenant-fixture.ts";
import {
	type TargetShaCache,
	canDeploySequence,
	createUpgradeRunner,
	resolveTargetSha,
	upgradeTenants,
} from "./upgrade.ts";

function jsonResponse(status: number, body: unknown): Response {
	return new Response(JSON.stringify(body), {
		status,
		headers: { "content-type": "application/json" },
	});
}

const GOOD_SHA = "a".repeat(40);
const OTHER_SHA = "b".repeat(40);

describe("canDeploySequence", () => {
	test("allows any target when tenant has no recorded sequence", () => {
		expect(canDeploySequence(null, null)).toBe(true);
		expect(canDeploySequence(undefined, null)).toBe(true);
		expect(canDeploySequence(null, 100)).toBe(true);
	});

	test("blocks null or lower target sequence for a sequenced tenant", () => {
		expect(canDeploySequence(200, null)).toBe(false);
		expect(canDeploySequence("200", undefined)).toBe(false);
		expect(canDeploySequence("200", 199)).toBe(false);
		expect(canDeploySequence(200, 0)).toBe(false);
	});

	test("allows equal or higher target sequence for a sequenced tenant", () => {
		expect(canDeploySequence("200", 200)).toBe(true);
		expect(canDeploySequence("200", 201)).toBe(true);
		expect(canDeploySequence(0, 0)).toBe(true);
	});
});

describe("resolveTargetSha", () => {
	test("a good sha is returned and cached", async () => {
		const cache: TargetShaCache = { lastGood: null };
		const sha = await resolveTargetSha(
			"https://api.secondlayer.tools",
			async () => jsonResponse(200, { status: "ok", image_sha: GOOD_SHA }),
			cache,
		);
		expect(sha).toBe(GOOD_SHA);
		expect(cache.lastGood).toBe(GOOD_SHA);
	});

	test("a missing image_sha field falls back to null when there's no last-known value", async () => {
		const cache: TargetShaCache = { lastGood: null };
		const sha = await resolveTargetSha(
			"https://api.secondlayer.tools",
			async () => jsonResponse(200, { status: "ok" }),
			cache,
		);
		expect(sha).toBeNull();
	});

	test("a badly-formatted sha falls back to null when there's no last-known value", async () => {
		const cache: TargetShaCache = { lastGood: null };
		const sha = await resolveTargetSha(
			"https://api.secondlayer.tools",
			async () => jsonResponse(200, { status: "ok", image_sha: "not-a-sha" }),
			cache,
		);
		expect(sha).toBeNull();
	});

	test("a 500 falls back to null when there's no last-known value", async () => {
		const cache: TargetShaCache = { lastGood: null };
		const sha = await resolveTargetSha(
			"https://api.secondlayer.tools",
			async () => jsonResponse(500, { error: "boom" }),
			cache,
		);
		expect(sha).toBeNull();
	});

	test("a network error falls back to null when there's no last-known value", async () => {
		const cache: TargetShaCache = { lastGood: null };
		const sha = await resolveTargetSha(
			"https://api.secondlayer.tools",
			async () => {
				throw new Error("ECONNREFUSED");
			},
			cache,
		);
		expect(sha).toBeNull();
	});

	test("never falls back to `latest` — a failure after a good resolution keeps the last-known sha", async () => {
		const cache: TargetShaCache = { lastGood: GOOD_SHA };
		const sha = await resolveTargetSha(
			"https://api.secondlayer.tools",
			async () => jsonResponse(500, { error: "boom" }),
			cache,
		);
		expect(sha).toBe(GOOD_SHA);
		expect(cache.lastGood).toBe(GOOD_SHA); // unchanged, not cleared
	});

	test("a network error after a good resolution keeps the last-known sha", async () => {
		const cache: TargetShaCache = { lastGood: GOOD_SHA };
		const sha = await resolveTargetSha(
			"https://api.secondlayer.tools",
			async () => {
				throw new Error("ECONNREFUSED");
			},
			cache,
		);
		expect(sha).toBe(GOOD_SHA);
	});

	test("a fresh good resolution replaces an older last-known sha", async () => {
		const cache: TargetShaCache = { lastGood: OTHER_SHA };
		const sha = await resolveTargetSha(
			"https://api.secondlayer.tools",
			async () => jsonResponse(200, { status: "ok", image_sha: GOOD_SHA }),
			cache,
		);
		expect(sha).toBe(GOOD_SHA);
		expect(cache.lastGood).toBe(GOOD_SHA);
	});

	function health(sha: string, deploySequence?: number) {
		return async () =>
			jsonResponse(200, {
				status: "ok",
				image_sha: sha,
				...(deploySequence === undefined
					? {}
					: { deploy_sequence: deploySequence }),
			});
	}

	test("the deploy sequence is cached with the sha", async () => {
		const cache: TargetShaCache = { lastGood: null };
		await resolveTargetSha("https://x", health(GOOD_SHA, 200), cache);
		expect(cache.sequence).toBe(200);
	});

	test("an older replica answering mid-deploy does not move the target back", async () => {
		const cache: TargetShaCache = { lastGood: null };
		await resolveTargetSha("https://x", health(GOOD_SHA, 200), cache);
		const sha = await resolveTargetSha(
			"https://x",
			health(OTHER_SHA, 100),
			cache,
		);
		expect(sha).toBe(GOOD_SHA);
		expect(cache.lastGood).toBe(GOOD_SHA);
		expect(cache.sequence).toBe(200);
	});

	test("a reply without a sequence after one with it does not move the target", async () => {
		const cache: TargetShaCache = { lastGood: null };
		await resolveTargetSha("https://x", health(GOOD_SHA, 200), cache);
		const sha = await resolveTargetSha("https://x", health(OTHER_SHA), cache);
		expect(sha).toBe(GOOD_SHA);
		expect(cache.sequence).toBe(200);
	});

	test("a rollback deploy has a newer sequence, so an older sha is followed", async () => {
		const cache: TargetShaCache = { lastGood: null };
		await resolveTargetSha("https://x", health(GOOD_SHA, 200), cache);
		const sha = await resolveTargetSha(
			"https://x",
			health(OTHER_SHA, 300),
			cache,
		);
		expect(sha).toBe(OTHER_SHA);
		expect(cache.sequence).toBe(300);
	});

	test("an api that reports no sequence yet is followed as before", async () => {
		const cache: TargetShaCache = { lastGood: OTHER_SHA };
		const sha = await resolveTargetSha("https://x", health(GOOD_SHA), cache);
		expect(sha).toBe(GOOD_SHA);
		expect(cache.sequence).toBeNull();
	});
});

const HAS_DB = !!process.env.DATABASE_URL;
const db = HAS_DB
	? postgres(process.env.DATABASE_URL as string)
	: (null as never);

describe.skipIf(!HAS_DB)("upgradeTenants", () => {
	let secretsRoot: string;
	let composeDir: string;
	let composeFile: string;
	let composeCalls: Array<{ args: string[]; env: Record<string, string> }>;

	function cfg(runCompose: ProvisionerConfig["runCompose"]): ProvisionerConfig {
		return {
			db,
			secretsRoot,
			composeFile,
			hostedApiUrl: "https://api.secondlayer.tools",
			runCompose,
			getTargetSha: () => GOOD_SHA,
		};
	}

	/** A tenant on the template currently on disk unless told otherwise, so the
	 *  image-sha tests below stay about the image alone. */
	async function seedRunningTenant(
		imageSha: string | null,
		template: string | null = templateSha(cfg(undefined)),
	): Promise<string> {
		const accountId = crypto.randomUUID();
		await insertProvisioningTenant(db, accountId, acct8For(accountId));
		await forceTenantState(db, accountId, "running");
		if (imageSha) await setTenantImageSha(db, accountId, imageSha);
		if (template) await setTenantTemplateSha(db, accountId, template);
		return accountId;
	}

	beforeAll(async () => {
		secretsRoot = mkdtempSync(join(tmpdir(), "workload-upgrade-"));
		composeDir = mkdtempSync(join(tmpdir(), "workload-template-"));
		composeFile = join(composeDir, "tenant.compose.yml");
		writeFileSync(
			composeFile,
			"services:\n  api:\n    volumes:\n      - ./resolv.conf:/etc/resolv.conf:ro\n",
		);
		writeFileSync(join(composeDir, "resolv.conf"), "nameserver 1.1.1.1\n");
		await ensureControlSchema(db);
	});

	afterEach(() => {
		composeCalls = [];
	});

	afterAll(async () => {
		rmSync(secretsRoot, { recursive: true, force: true });
		rmSync(composeDir, { recursive: true, force: true });
		await db.end();
	});

	test("two stale tenants are both upgraded — one pull and one up per tenant, rows updated", async () => {
		const a = await seedRunningTenant(OTHER_SHA);
		const b = await seedRunningTenant(OTHER_SHA);
		composeCalls = [];

		await upgradeTenants(
			cfg(async (args, env) => {
				composeCalls.push({ args, env });
				return { code: 0, stdout: "", stderr: "" };
			}),
			GOOD_SHA,
		);

		expect(composeCalls).toHaveLength(4); // pull + up, for each of the two tenants
		for (const acct8 of [acct8For(a), acct8For(b)]) {
			const forThisTenant = composeCalls.filter((c) =>
				c.args.includes(`tenant-${acct8}`),
			);
			expect(forThisTenant.map((c) => c.args.includes("pull"))).toEqual([
				true,
				false,
			]);
			expect(forThisTenant.map((c) => c.args.includes("up"))).toEqual([
				false,
				true,
			]);
		}
		for (const call of composeCalls) {
			expect(call.env.WORKLOAD_IMAGE_TAG).toBe(GOOD_SHA);
			// Both are webhook-only: the processor is never pulled or started.
			expect(call.args).not.toContain("subgraph-processor");
			expect(call.env.COMPOSE_PROFILES).toBe("webhooks");
		}

		expect((await getTenant(db, a))?.image_sha).toBe(GOOD_SHA);
		expect((await getTenant(db, b))?.image_sha).toBe(GOOD_SHA);

		await deleteTenant(db, a);
		await deleteTenant(db, b);
	});

	/** An old-layout tenant: `.env` has no metered key or network vars. */
	function seedOldEnv(accountId: string): string {
		const dir = join(secretsRoot, acct8For(accountId));
		mkdirSync(dir, { recursive: true });
		const path = join(dir, ".env");
		writeFileSync(path, renderEnvFile({ POSTGRES_PASSWORD: "pw" }), {
			mode: 0o600,
		});
		return path;
	}

	test("an upgrade of a tenant with subgraphs pulls every service including subgraph-processor, after backfilling the tenant's env", async () => {
		const a = await seedRunningTenant(OTHER_SHA);
		await setTenantHasSubgraphs(db, a, true);
		const envPath = seedOldEnv(a);
		let envAtFirstCompose: Record<string, string> | undefined;

		await upgradeTenants(
			{
				...cfg(async (args, env) => {
					composeCalls.push({ args, env });
					envAtFirstCompose ??= parseEnvFile(readFileSync(envPath, "utf8"));
					return { code: 0, stdout: "", stderr: "" };
				}),
				mintTenantKey: async (_id, name) => `sk-sl_${name}`,
			},
			GOOD_SHA,
		);

		const mine = composeCalls.filter((c) =>
			c.args.includes(`tenant-${acct8For(a)}`),
		);
		const pull = mine.find((c) => c.args.includes("pull"));
		for (const service of [
			"migrate",
			"api",
			"webhook-service",
			"subgraph-processor",
		]) {
			expect(pull?.args).toContain(service);
		}
		for (const call of mine) {
			expect(call.env.COMPOSE_PROFILES).toBe("subgraphs,webhooks");
		}
		expect(envAtFirstCompose?.TENANT_SUBGRAPH_READ_KEY).toBe(
			"sk-sl_hosted-subgraphs",
		);
		expect(envAtFirstCompose?.TENANT_SUBNET).toBeDefined();
		expect((await getTenant(db, a))?.image_sha).toBe(GOOD_SHA);

		await deleteTenant(db, a);
	});

	test("a failed key mint during backfill doesn't abort the round: every tenant is still upgraded", async () => {
		const a = await seedRunningTenant(OTHER_SHA);
		const b = await seedRunningTenant(OTHER_SHA);
		seedOldEnv(a);
		seedOldEnv(b);
		composeCalls = [];

		await upgradeTenants(
			{
				...cfg(async (args, env) => {
					composeCalls.push({ args, env });
					return { code: 0, stdout: "", stderr: "" };
				}),
				mintTenantKey: async () => {
					throw new Error("mint tenant key failed: 503");
				},
			},
			GOOD_SHA,
		);

		expect(composeCalls).toHaveLength(4); // pull + up, for both tenants
		expect((await getTenant(db, a))?.image_sha).toBe(GOOD_SHA);
		expect((await getTenant(db, b))?.image_sha).toBe(GOOD_SHA);

		await deleteTenant(db, a);
		await deleteTenant(db, b);
	});

	test("the first-processed tenant's up failure rolls it back to its previous sha and leaves the other untouched", async () => {
		const a = await seedRunningTenant(OTHER_SHA);
		const b = await seedRunningTenant(OTHER_SHA);
		composeCalls = [];

		// Fail whichever tenant's `up -d --wait` (on the new target) runs
		// first — `listRunningTenants`' order isn't asserted anywhere else in
		// this file, so this test doesn't assume it either.
		let failedOnce = false;
		await upgradeTenants(
			cfg(async (args, env) => {
				composeCalls.push({ args, env });
				if (
					!failedOnce &&
					args.includes("up") &&
					env.WORKLOAD_IMAGE_TAG === GOOD_SHA
				) {
					failedOnce = true;
					return { code: 1, stdout: "", stderr: "unhealthy" };
				}
				return { code: 0, stdout: "", stderr: "" };
			}),
			GOOD_SHA,
		);

		const callsFor = (accountId: string) =>
			composeCalls.filter((c) =>
				c.args.includes(`tenant-${acct8For(accountId)}`),
			);
		const [touchedId, untouchedId] = callsFor(a).length > 0 ? [a, b] : [b, a];
		const touchedCalls = callsFor(touchedId);

		// pull [ok], up on the new target [fails], up on the previous target
		// [rollback] — round stops there, the other tenant is never touched.
		expect(touchedCalls).toHaveLength(3);
		expect(touchedCalls[0]?.args).toContain("pull");
		expect(touchedCalls[1]?.args).toContain("up");
		expect(touchedCalls[1]?.env.WORKLOAD_IMAGE_TAG).toBe(GOOD_SHA);
		expect(touchedCalls[2]?.args).toContain("up");
		expect(touchedCalls[2]?.env.WORKLOAD_IMAGE_TAG).toBe(OTHER_SHA);
		expect(callsFor(untouchedId)).toHaveLength(0);

		// image_sha unchanged for both — rollback never "records" the failed
		// target, and the untouched tenant was never even looked at.
		expect((await getTenant(db, touchedId))?.image_sha).toBe(OTHER_SHA);
		expect((await getTenant(db, untouchedId))?.image_sha).toBe(OTHER_SHA);

		await deleteTenant(db, a);
		await deleteTenant(db, b);
	});

	test("a failing testnet stack doesn't block another tenant's upgrade", async () => {
		// Seeded first, so created_at order would put it ahead of the other tenant.
		const testnet = await seedRunningTenant(OTHER_SHA);
		const other = await seedRunningTenant(OTHER_SHA);
		composeCalls = [];
		const testnetCfg: ProvisionerConfig = {
			...cfg(async (args, env) => {
				composeCalls.push({ args, env });
				if (
					args.includes(`tenant-${acct8For(testnet)}`) &&
					args.includes("up") &&
					env.WORKLOAD_IMAGE_TAG === GOOD_SHA
				) {
					return { code: 1, stdout: "", stderr: "unhealthy" };
				}
				return { code: 0, stdout: "", stderr: "" };
			}),
			testnetStack: {
				accountId: testnet,
				apiUrl: "https://api.secondlayer.tools/testnet",
				apiKey: "sk-sl_testnet-reader",
			},
		};

		await upgradeTenants(testnetCfg, GOOD_SHA);

		expect((await getTenant(db, other))?.image_sha).toBe(GOOD_SHA);
		expect((await getTenant(db, testnet))?.image_sha).toBe(OTHER_SHA);

		await deleteTenant(db, testnet);
		await deleteTenant(db, other);
	});

	test("a tenant whose schema came from a newer deploy is never rolled back to an older target", async () => {
		const ahead = await seedRunningTenant(OTHER_SHA);
		const behind = await seedRunningTenant(OTHER_SHA);
		await setTenantImageSha(db, ahead, OTHER_SHA, 500);
		await setTenantImageSha(db, behind, OTHER_SHA, 100);
		composeCalls = [];

		await upgradeTenants(
			{
				...cfg(async (args, env) => {
					composeCalls.push({ args, env });
					return { code: 0, stdout: "", stderr: "" };
				}),
				getTargetSequence: () => 200,
			},
			GOOD_SHA,
		);

		const touched = (accountId: string) =>
			composeCalls.some((c) =>
				c.args.includes(`tenant-${acct8For(accountId)}`),
			);
		expect(touched(ahead)).toBe(false);
		expect(touched(behind)).toBe(true);
		expect((await getTenant(db, ahead))?.image_sha).toBe(OTHER_SHA);
		expect((await getTenant(db, behind))?.image_sha).toBe(GOOD_SHA);
		expect(Number((await getTenant(db, behind))?.image_sequence)).toBe(200);

		await deleteTenant(db, ahead);
		await deleteTenant(db, behind);
	});

	test("a sequenced tenant is never downgraded when target sequence is null", async () => {
		const sequenced = await seedRunningTenant(OTHER_SHA);
		const legacy = await seedRunningTenant(OTHER_SHA);
		await setTenantImageSha(db, sequenced, OTHER_SHA, 500);
		composeCalls = [];

		await upgradeTenants(
			{
				...cfg(async (args, env) => {
					composeCalls.push({ args, env });
					return { code: 0, stdout: "", stderr: "" };
				}),
				getTargetSequence: () => null,
			},
			GOOD_SHA,
		);

		const touched = (accountId: string) =>
			composeCalls.some((c) =>
				c.args.includes(`tenant-${acct8For(accountId)}`),
			);
		expect(touched(sequenced)).toBe(false);
		expect(touched(legacy)).toBe(true);
		expect((await getTenant(db, sequenced))?.image_sha).toBe(OTHER_SHA);
		expect((await getTenant(db, legacy))?.image_sha).toBe(GOOD_SHA);

		await deleteTenant(db, sequenced);
		await deleteTenant(db, legacy);
	});

	test("upgradeTenant re-checks image_sequence and image_sha inside inLane", async () => {
		const advancedSeq = await seedRunningTenant(OTHER_SHA);
		const alreadyCurrent = await seedRunningTenant(OTHER_SHA);
		await setTenantImageSha(db, advancedSeq, OTHER_SHA, 100);
		await setTenantImageSha(db, alreadyCurrent, OTHER_SHA, 100);
		composeCalls = [];

		let releaseSeq = () => {};
		const heldSeq = inLane(
			advancedSeq,
			() =>
				new Promise<void>((resolve) => {
					releaseSeq = resolve;
				}),
		);
		let releaseCurrent = () => {};
		const heldCurrent = inLane(
			alreadyCurrent,
			() =>
				new Promise<void>((resolve) => {
					releaseCurrent = resolve;
				}),
		);

		const round = upgradeTenants(
			{
				...cfg(async (args, env) => {
					composeCalls.push({ args, env });
					return { code: 0, stdout: "", stderr: "" };
				}),
				getTargetSequence: () => 200,
			},
			GOOD_SHA,
		);
		await Bun.sleep(30);
		await setTenantImageSha(db, advancedSeq, "c".repeat(40), 300);
		await setTenantImageSha(db, alreadyCurrent, GOOD_SHA, 200);
		releaseSeq();
		releaseCurrent();
		await Promise.all([heldSeq, heldCurrent, round]);

		expect(composeCalls).toHaveLength(0);
		expect((await getTenant(db, advancedSeq))?.image_sha).toBe("c".repeat(40));
		expect(Number((await getTenant(db, advancedSeq))?.image_sequence)).toBe(
			300,
		);
		expect((await getTenant(db, alreadyCurrent))?.image_sha).toBe(GOOD_SHA);

		await deleteTenant(db, advancedSeq);
		await deleteTenant(db, alreadyCurrent);
	}, 5_000);

	test("a tenant already on the target sha and template is skipped with no compose calls", async () => {
		const a = await seedRunningTenant(GOOD_SHA);
		composeCalls = [];

		await upgradeTenants(
			cfg(async (args, env) => {
				composeCalls.push({ args, env });
				return { code: 0, stdout: "", stderr: "" };
			}),
			GOOD_SHA,
		);

		expect(composeCalls).toHaveLength(0);

		await deleteTenant(db, a);
	});

	test("a tenant on the current image but an older template is rolled, and both shas are recorded", async () => {
		const a = await seedRunningTenant(GOOD_SHA, "an-older-template-sha");
		composeCalls = [];

		await upgradeTenants(
			cfg(async (args, env) => {
				composeCalls.push({ args, env });
				return { code: 0, stdout: "", stderr: "" };
			}),
			GOOD_SHA,
		);

		expect(composeCalls.map((c) => c.args.includes("pull"))).toEqual([
			true,
			false,
		]);
		const row = await getTenant(db, a);
		expect(row?.image_sha).toBe(GOOD_SHA);
		expect(row?.template_sha).toBe(templateSha(cfg(undefined)));

		await deleteTenant(db, a);
	});

	test("editing a file the template mounts rolls a tenant that was current", async () => {
		const a = await seedRunningTenant(GOOD_SHA);
		composeCalls = [];

		writeFileSync(join(composeDir, "resolv.conf"), "nameserver 9.9.9.9\n");
		await upgradeTenants(
			cfg(async (args, env) => {
				composeCalls.push({ args, env });
				return { code: 0, stdout: "", stderr: "" };
			}),
			GOOD_SHA,
		);
		writeFileSync(join(composeDir, "resolv.conf"), "nameserver 1.1.1.1\n");

		expect(composeCalls).toHaveLength(2);

		await deleteTenant(db, a);
	});

	test("a failed roll leaves template_sha as it was", async () => {
		const a = await seedRunningTenant(GOOD_SHA, "an-older-template-sha");

		await upgradeTenants(
			cfg(async (args) =>
				args.includes("pull")
					? { code: 0, stdout: "", stderr: "" }
					: { code: 1, stdout: "", stderr: "unhealthy" },
			),
			GOOD_SHA,
		);

		expect((await getTenant(db, a))?.template_sha).toBe(
			"an-older-template-sha",
		);

		await deleteTenant(db, a);
	});

	test("an unreadable template falls back to image-sha staleness alone", async () => {
		const a = await seedRunningTenant(GOOD_SHA, null);
		composeCalls = [];

		await upgradeTenants(
			{
				...cfg(async (args, env) => {
					composeCalls.push({ args, env });
					return { code: 0, stdout: "", stderr: "" };
				}),
				composeFile: join(composeDir, "missing.yml"),
			},
			GOOD_SHA,
		);

		expect(composeCalls).toHaveLength(0);

		await deleteTenant(db, a);
	});

	test("a pull failure stops the round before any compose up call", async () => {
		const a = await seedRunningTenant(OTHER_SHA);
		const b = await seedRunningTenant(OTHER_SHA);
		composeCalls = [];

		await upgradeTenants(
			cfg(async (args, env) => {
				composeCalls.push({ args, env });
				if (args.includes("pull")) {
					return { code: 1, stdout: "", stderr: "no such image" };
				}
				return { code: 0, stdout: "", stderr: "" };
			}),
			GOOD_SHA,
		);

		expect(composeCalls).toHaveLength(1);
		expect(composeCalls[0]?.args).toContain("pull");
		expect(composeCalls.some((c) => c.args.includes("up"))).toBe(false);

		expect((await getTenant(db, a))?.image_sha).toBe(OTHER_SHA);
		expect((await getTenant(db, b))?.image_sha).toBe(OTHER_SHA);

		await deleteTenant(db, a);
		await deleteTenant(db, b);
	});

	for (const left of ["stopped", "destroyed"] as const) {
		test(`a tenant ${left} while it waited for its lane is skipped, and the round goes on`, async () => {
			const a = await seedRunningTenant(OTHER_SHA);
			const b = await seedRunningTenant(OTHER_SHA);
			composeCalls = [];
			let release = () => {};
			const held = inLane(
				a,
				() =>
					new Promise<void>((resolve) => {
						release = resolve;
					}),
			);

			const round = upgradeTenants(
				cfg(async (args, env) => {
					composeCalls.push({ args, env });
					return { code: 0, stdout: "", stderr: "" };
				}),
				GOOD_SHA,
			);
			await Bun.sleep(30);
			expect(
				composeCalls.some((c) => c.args.includes(`tenant-${acct8For(a)}`)),
			).toBe(false);
			await forceTenantState(db, a, left);
			release();
			await held;
			await round;

			expect(
				composeCalls.some((c) => c.args.includes(`tenant-${acct8For(a)}`)),
			).toBe(false);
			expect((await getTenant(db, a))?.image_sha).toBe(OTHER_SHA);
			expect((await getTenant(db, a))?.state).toBe(left);
			expect((await getTenant(db, b))?.image_sha).toBe(GOOD_SHA);

			await deleteTenant(db, a);
			await deleteTenant(db, b);
		}, 5_000);
	}

	test("createUpgradeRunner skips a round that overlaps one still in flight", async () => {
		const a = await seedRunningTenant(OTHER_SHA);
		composeCalls = [];

		let releaseFirstPull: (() => void) | undefined;
		const gate = new Promise<void>((resolve) => {
			releaseFirstPull = resolve;
		});

		const runner = createUpgradeRunner(
			cfg(async (args, env) => {
				if (args.includes("pull")) await gate;
				composeCalls.push({ args, env });
				return { code: 0, stdout: "", stderr: "" };
			}),
		);

		const firstRound = runner.run(GOOD_SHA); // blocks on the pull gate
		const secondRound = await runner.run(GOOD_SHA); // must be a no-op, not queued
		expect(secondRound).toBeUndefined();
		expect(composeCalls).toHaveLength(0); // second call never touched compose

		releaseFirstPull?.();
		await firstRound;
		expect(composeCalls).toHaveLength(2); // exactly one round's worth (pull + up)

		await deleteTenant(db, a);
	});

	test("isBusy is true during a round and false after", async () => {
		const a = await seedRunningTenant(OTHER_SHA);
		let release: (() => void) | undefined;
		const gate = new Promise<void>((resolve) => {
			release = resolve;
		});
		const runner = createUpgradeRunner(
			cfg(async (args) => {
				if (args.includes("pull")) await gate;
				return { code: 0, stdout: "", stderr: "" };
			}),
		);
		expect(runner.isBusy()).toBe(false);
		const round = runner.run(GOOD_SHA);
		expect(runner.isBusy()).toBe(true);
		release?.();
		await round;
		expect(runner.isBusy()).toBe(false);
		await deleteTenant(db, a);
	});

	test("drain waits for an in-flight round and resolves true", async () => {
		const a = await seedRunningTenant(OTHER_SHA);
		let release: (() => void) | undefined;
		const gate = new Promise<void>((resolve) => {
			release = resolve;
		});
		const runner = createUpgradeRunner(
			cfg(async (args) => {
				if (args.includes("pull")) await gate;
				return { code: 0, stdout: "", stderr: "" };
			}),
		);
		const round = runner.run(GOOD_SHA);
		const drained = runner.drain(5_000);
		let settled = false;
		drained.then(() => {
			settled = true;
		});
		await new Promise((r) => setTimeout(r, 20));
		expect(settled).toBe(false); // still waiting on the round
		release?.();
		expect(await drained).toBe(true);
		await round;
		await deleteTenant(db, a);
	});

	test("drain resolves false when the round outlasts the timeout", async () => {
		const a = await seedRunningTenant(OTHER_SHA);
		let release: (() => void) | undefined;
		const gate = new Promise<void>((resolve) => {
			release = resolve;
		});
		const runner = createUpgradeRunner(
			cfg(async (args) => {
				if (args.includes("pull")) await gate;
				return { code: 0, stdout: "", stderr: "" };
			}),
		);
		const round = runner.run(GOOD_SHA);
		expect(await runner.drain(30)).toBe(false);
		release?.(); // let the round end so the test leaves nothing hanging
		await round;
		await deleteTenant(db, a);
	});

	test("after drain, run starts no new round", async () => {
		const a = await seedRunningTenant(OTHER_SHA);
		composeCalls = [];
		const runner = createUpgradeRunner(
			cfg(async (args, env) => {
				composeCalls.push({ args, env });
				return { code: 0, stdout: "", stderr: "" };
			}),
		);
		expect(await runner.drain(1_000)).toBe(true); // idle: resolves at once
		await runner.run(GOOD_SHA);
		expect(composeCalls).toHaveLength(0);
		expect(runner.isBusy()).toBe(false);
		await deleteTenant(db, a);
	});
});

describe("templateSha", () => {
	let dir: string;
	const cfgFor = (composeFile: string) =>
		({ composeFile }) as unknown as ProvisionerConfig;

	function write(name: string, body: string) {
		writeFileSync(join(dir, name), body);
	}

	beforeAll(() => {
		dir = mkdtempSync(join(tmpdir(), "workload-templatesha-"));
	});
	afterAll(() => rmSync(dir, { recursive: true, force: true }));

	test("covers the compose file and every local file it mounts, found from the template itself", () => {
		write(
			"a.yml",
			'services:\n  s:\n    volumes:\n      - data:/d\n      - ./one.conf:/etc/one:ro\n      - "./two.conf:/etc/two"\n',
		);
		write("one.conf", "1");
		write("two.conf", "2");
		const base = templateSha(cfgFor(join(dir, "a.yml")));
		expect(base).toMatch(/^[0-9a-f]{64}$/);
		expect(templateSha(cfgFor(join(dir, "a.yml")))).toBe(base);

		write("two.conf", "changed");
		expect(templateSha(cfgFor(join(dir, "a.yml")))).not.toBe(base);
	});

	test("a named volume is not a file mount, and an unrelated file does not affect the hash", () => {
		write("b.yml", "services:\n  s:\n    volumes:\n      - data:/d\n");
		write("stray.conf", "x");
		const before = templateSha(cfgFor(join(dir, "b.yml")));
		write("stray.conf", "y");
		expect(templateSha(cfgFor(join(dir, "b.yml")))).toBe(before);
	});

	test("an unreadable template or mount is null, not a throw", () => {
		expect(templateSha(cfgFor(join(dir, "nope.yml")))).toBeNull();
		write("c.yml", "services:\n  s:\n    volumes:\n      - ./absent.conf:/x\n");
		expect(templateSha(cfgFor(join(dir, "c.yml")))).toBeNull();
	});
});

describe("shared subgraph stack upgrades", () => {
	function makeFakeControlDb(initial: TenantRow[]): {
		db: postgres.Sql;
		rows: Map<string, TenantRow>;
	} {
		const rows = new Map(initial.map((r) => [r.account_id, { ...r }]));
		const fake = async (
			strings: TemplateStringsArray,
			...values: unknown[]
		) => {
			const sql = strings.join("?").replace(/\s+/g, " ").trim();
			if (sql.includes("WHERE state = 'running'")) {
				return [...rows.values()].filter((r) => r.state === "running");
			}
			if (sql.startsWith("SELECT * FROM tenants WHERE account_id =")) {
				const row = rows.get(String(values[0]));
				return row ? [{ ...row }] : [];
			}
			if (sql.startsWith("UPDATE tenants SET image_sha =")) {
				const [imageSha, deploySequence, accountId] = values;
				const row = rows.get(String(accountId));
				if (row) {
					row.image_sha = String(imageSha);
					if (deploySequence != null) {
						row.image_sequence = String(deploySequence);
					}
				}
				return [];
			}
			if (sql.startsWith("UPDATE tenants SET template_sha =")) {
				const [tpl, accountId] = values;
				const row = rows.get(String(accountId));
				if (row) row.template_sha = String(tpl);
				return [];
			}
			throw new Error(`unexpected SQL in fake control db: ${sql}`);
		};
		return { db: fake as unknown as postgres.Sql, rows };
	}

	function makeTenantRow(
		accountId: string,
		overrides: Partial<TenantRow> = {},
	): TenantRow {
		return {
			account_id: accountId,
			acct8: acct8For(accountId),
			state: "running",
			api_port: 4100,
			subnet_idx: 1,
			created_at: new Date(),
			stopped_at: null,
			started_at: new Date(),
			storage_cap_bytes: null,
			image_sha: OTHER_SHA,
			image_sequence: "100",
			template_sha: null,
			stop_reason: null,
			has_subgraphs: false,
			last_storage_sample_day: null,
			last_backup_at: null,
			memory_profile: "standard",
			...overrides,
		};
	}

	test("upgrades shared subgraph stack after dedicated tenants using shared-subgraphs.compose.yml and updates .env", async () => {
		const secretsRoot = mkdtempSync(join(tmpdir(), "workload-shared-sg-env-"));
		const composeDir = mkdtempSync(join(tmpdir(), "workload-shared-sg-tpl-"));
		try {
			const composeFile = join(composeDir, "tenant.compose.yml");
			const sharedComposeFile = join(
				composeDir,
				"shared-subgraphs.compose.yml",
			);
			writeFileSync(composeFile, "services:\n  api: {}\n");
			writeFileSync(sharedComposeFile, "services:\n  shared-runner: {}\n");

			const sharedId = "c59d4830-0000-4000-8000-000000000001";
			const dedicatedId = "11111111-0000-4000-8000-000000000002";

			const sharedDir = join(secretsRoot, acct8For(sharedId));
			mkdirSync(sharedDir, { recursive: true });
			const sharedEnvPath = join(sharedDir, ".env");
			writeFileSync(
				sharedEnvPath,
				renderEnvFile({
					POSTGRES_PASSWORD: "secret",
					WORKLOAD_IMAGE_TAG: OTHER_SHA,
					SHARED_SUBGRAPH_STACK: "true",
				}),
				{ mode: 0o600 },
			);

			// Seed shared stack first to verify sorting places dedicated tenants ahead of it.
			const { db, rows } = makeFakeControlDb([
				makeTenantRow(sharedId, { api_port: 4100, subnet_idx: 1 }),
				makeTenantRow(dedicatedId, { api_port: 4101, subnet_idx: 2 }),
			]);

			const composeCalls: Array<{
				args: string[];
				env: Record<string, string>;
			}> = [];
			const cfg: ProvisionerConfig = {
				db,
				secretsRoot,
				composeFile,
				hostedApiUrl: "https://api.secondlayer.tools",
				sharedSubgraphStackAccountId: sharedId,
				getTargetSha: () => GOOD_SHA,
				getTargetSequence: () => 200,
				runCompose: async (args, env) => {
					composeCalls.push({ args, env });
					return { code: 0, stdout: "", stderr: "" };
				},
			};

			await upgradeTenants(cfg, GOOD_SHA);

			expect(sharedSubgraphsComposeFile(cfg)).toBe(sharedComposeFile);
			const projectOrder = composeCalls.map((c) => c.args[1]);
			expect(projectOrder).toEqual([
				`tenant-${acct8For(dedicatedId)}`,
				`tenant-${acct8For(dedicatedId)}`,
				`tenant-${acct8For(sharedId)}`,
				`tenant-${acct8For(sharedId)}`,
			]);

			const sharedCalls = composeCalls.slice(2);
			expect(sharedCalls[0]?.args).toEqual([
				"-p",
				`tenant-${acct8For(sharedId)}`,
				"-f",
				sharedComposeFile,
				"--env-file",
				sharedEnvPath,
				"pull",
				"migrate",
				"api",
				"shared-runner",
				"sandbox-worker",
			]);
			expect(sharedCalls[0]?.env).toEqual({ WORKLOAD_IMAGE_TAG: GOOD_SHA });
			expect(sharedCalls[1]?.args).toEqual([
				"-p",
				`tenant-${acct8For(sharedId)}`,
				"-f",
				sharedComposeFile,
				"--env-file",
				sharedEnvPath,
				"up",
				"-d",
				"--no-build",
				"--remove-orphans",
				"--wait",
			]);
			expect(sharedCalls[1]?.env).toEqual({ WORKLOAD_IMAGE_TAG: GOOD_SHA });

			const updatedEnv = parseEnvFile(readFileSync(sharedEnvPath, "utf8"));
			expect(updatedEnv.WORKLOAD_IMAGE_TAG).toBe(GOOD_SHA);
			expect(updatedEnv.POSTGRES_PASSWORD).toBe("secret");

			const sharedRow = rows.get(sharedId);
			expect(sharedRow?.image_sha).toBe(GOOD_SHA);
			expect(sharedRow?.image_sequence).toBe("200");
			expect(sharedRow?.template_sha).toBe(templateSha(cfg, sharedComposeFile));
			expect(rows.get(dedicatedId)?.image_sha).toBe(GOOD_SHA);
		} finally {
			rmSync(secretsRoot, { recursive: true, force: true });
			rmSync(composeDir, { recursive: true, force: true });
		}
	});

	test("shared subgraph stack failure rolls back cleanly without blocking dedicated tenants", async () => {
		const secretsRoot = mkdtempSync(join(tmpdir(), "workload-shared-sg-rb-"));
		const composeDir = mkdtempSync(join(tmpdir(), "workload-shared-sg-rbt-"));
		try {
			const composeFile = join(composeDir, "tenant.compose.yml");
			const sharedComposeFile = join(
				composeDir,
				"shared-subgraphs.compose.yml",
			);
			writeFileSync(composeFile, "services:\n  api: {}\n");
			writeFileSync(sharedComposeFile, "services:\n  shared-runner: {}\n");

			const sharedId = "c59d4830-0000-4000-8000-000000000003";
			const dedicatedId = "22222222-0000-4000-8000-000000000004";

			const sharedDir = join(secretsRoot, acct8For(sharedId));
			mkdirSync(sharedDir, { recursive: true });
			const sharedEnvPath = join(sharedDir, ".env");
			writeFileSync(
				sharedEnvPath,
				renderEnvFile({
					POSTGRES_PASSWORD: "secret",
					WORKLOAD_IMAGE_TAG: OTHER_SHA,
				}),
				{ mode: 0o600 },
			);

			const { db, rows } = makeFakeControlDb([
				makeTenantRow(sharedId, { api_port: 4100, subnet_idx: 1 }),
				makeTenantRow(dedicatedId, { api_port: 4101, subnet_idx: 2 }),
			]);

			const composeCalls: Array<{
				args: string[];
				env: Record<string, string>;
			}> = [];
			const cfg: ProvisionerConfig = {
				db,
				secretsRoot,
				composeFile,
				hostedApiUrl: "https://api.secondlayer.tools",
				sharedSubgraphStackAccountId: sharedId,
				getTargetSha: () => GOOD_SHA,
				getTargetSequence: () => 200,
				runCompose: async (args, env) => {
					composeCalls.push({ args, env });
					if (
						args.includes(`tenant-${acct8For(sharedId)}`) &&
						args.includes("up") &&
						env.WORKLOAD_IMAGE_TAG === GOOD_SHA
					) {
						return { code: 1, stdout: "", stderr: "sandbox-worker unhealthy" };
					}
					return { code: 0, stdout: "", stderr: "" };
				},
			};

			await upgradeTenants(cfg, GOOD_SHA);

			expect(rows.get(dedicatedId)?.image_sha).toBe(GOOD_SHA);
			expect(rows.get(sharedId)?.image_sha).toBe(OTHER_SHA);

			const sharedCalls = composeCalls.filter((c) =>
				c.args.includes(`tenant-${acct8For(sharedId)}`),
			);
			expect(sharedCalls).toHaveLength(3);
			expect(sharedCalls[0]?.args).toContain("pull");
			expect(sharedCalls[1]?.args).toContain("up");
			expect(sharedCalls[1]?.env.WORKLOAD_IMAGE_TAG).toBe(GOOD_SHA);
			expect(sharedCalls[2]?.args).toContain("up");
			expect(sharedCalls[2]?.args).toContain(sharedComposeFile);
			expect(sharedCalls[2]?.env.WORKLOAD_IMAGE_TAG).toBe(OTHER_SHA);

			const envAfter = parseEnvFile(readFileSync(sharedEnvPath, "utf8"));
			expect(envAfter.WORKLOAD_IMAGE_TAG).toBe(OTHER_SHA);
		} finally {
			rmSync(secretsRoot, { recursive: true, force: true });
			rmSync(composeDir, { recursive: true, force: true });
		}
	});
});
