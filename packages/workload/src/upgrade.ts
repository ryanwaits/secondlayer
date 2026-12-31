/**
 * Rolling tenant upgrades (plan 064): a prod deploy never touches a tenant
 * stack by itself — this is what actually pulls a tenant forward to the sha
 * app-server just deployed, a few minutes after `/health` reports it.
 *
 * Two pieces:
 *   - `resolveTargetSha` reads app-server's `/health` `image_sha` and caches
 *     the last good value — an outage or a bad response keeps serving the
 *     last known target rather than ever falling back to `latest`.
 *   - `upgradeTenants` walks every `running` tenant whose recorded
 *     `image_sha` doesn't match the target and rolls it forward one at a
 *     time, stopping the round on the first failure (a bad image fails every
 *     tenant the same way, so there's nothing to gain from trying the rest).
 */

import {
	chmodSync,
	existsSync,
	readFileSync,
	renameSync,
	writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { logger } from "@secondlayer/shared";
import { type TenantRow, getTenant, listRunningTenants } from "./control-db.ts";
import type { FetchLike } from "./fetch-like.ts";
import {
	type ProvisionerConfig,
	type RunCompose,
	canDeploySequence,
	composeEnv,
	composeStack,
	ensureTenantEnv,
	inLane,
	isSharedSubgraphStackAccount,
	isTestnetStackAccount,
	parseEnvFile,
	projectName,
	recordTenantRelease,
	removeRetiredWebhookService,
	renderEnvFile,
	sharedSubgraphsComposeFile,
	spawnCompose,
	templateSha,
	tenantDir,
	tenantServices,
} from "./provisioner.ts";

export { canDeploySequence };

const IMAGE_SHA_PATTERN = /^[0-9a-f]{40}$/;

export interface TargetShaCache {
	lastGood: string | null;
	sequence?: number | null;
}

export function createTargetShaCache(): TargetShaCache {
	return { lastGood: null, sequence: null };
}

/**
 * The deployed target sha, from app-server's `GET /health`
 * (`{"image_sha":"<40-char sha>"}`). Never throws: an unreachable app-server,
 * a non-200, a missing field, or a value that isn't a 40-char lowercase hex
 * sha all fall back to `cache.lastGood` (whatever the last good resolution
 * was) rather than `null` — the ONE case that returns `null` is no
 * resolution ever having succeeded. Never returns a value that didn't pass
 * validation: the target the caller upgrades tenants to is always something
 * app-server actually reported.
 */
export async function resolveTargetSha(
	appServerUrl: string,
	fetchImpl: FetchLike,
	cache: TargetShaCache,
): Promise<string | null> {
	let res: Response;
	try {
		res = await fetchImpl(`${appServerUrl.replace(/\/+$/, "")}/health`);
	} catch (err) {
		logger.warn("workload.upgrade.health_check_failed", {
			error: err instanceof Error ? err.message : String(err),
		});
		return cache.lastGood;
	}
	if (!res.ok) {
		logger.warn("workload.upgrade.health_check_failed", {
			status: res.status,
		});
		return cache.lastGood;
	}
	const body = (await res.json().catch(() => null)) as {
		image_sha?: unknown;
		deploy_sequence?: unknown;
	} | null;
	const sha = body?.image_sha;
	if (typeof sha !== "string" || !IMAGE_SHA_PATTERN.test(sha)) {
		logger.warn("workload.upgrade.health_check_bad_sha", { sha });
		return cache.lastGood;
	}
	const sequence =
		typeof body?.deploy_sequence === "number" &&
		Number.isSafeInteger(body.deploy_sequence) &&
		body.deploy_sequence >= 0
			? body.deploy_sequence
			: null;
	if (!canDeploySequence(cache.sequence, sequence)) {
		logger.warn("workload.upgrade.health_older_deploy_ignored", {
			sequence,
			knownSequence: cache.sequence,
		});
		return cache.lastGood;
	}
	cache.lastGood = sha;
	cache.sequence = sequence;
	return sha;
}

const SHARED_SUBGRAPH_SERVICES = [
	"migrate",
	"api",
	"shared-runner",
	"sandbox-worker",
] as const;

function composeArgs(
	cfg: ProvisionerConfig,
	acct8: string,
	sub: string[],
	composeFile = cfg.composeFile,
): string[] {
	return [
		"-p",
		projectName(acct8),
		"-f",
		composeFile,
		"--env-file",
		join(tenantDir(cfg, acct8), ".env"),
		...sub,
	];
}

function updateSharedSubgraphEnvTag(
	cfg: ProvisionerConfig,
	acct8: string,
	imageTag: string,
): void {
	const envPath = join(tenantDir(cfg, acct8), ".env");
	if (!existsSync(envPath)) return;
	const current = parseEnvFile(readFileSync(envPath, "utf8"));
	if (current.WORKLOAD_IMAGE_TAG === imageTag) return;
	const next = { ...current, WORKLOAD_IMAGE_TAG: imageTag };
	const tmp = `${envPath}.tmp`;
	writeFileSync(tmp, renderEnvFile(next), { mode: 0o600 });
	chmodSync(tmp, 0o600);
	renameSync(tmp, envPath);
}

/**
 * Rolls every stale `running` tenant onto `targetSha`, one at a time, in
 * `listRunningTenants`'s order. A tenant already on `targetSha` AND the current
 * compose template (`templateSha`) is skipped with no compose call at all.
 *
 * Per tenant: `docker pull` the target image for that tenant's compose
 * project first. A failed pull stops the round immediately — nothing has
 * changed yet, so there's nothing to roll back. A failed `up -d --wait`
 * (image pulled but the new containers never got healthy) re-ups the
 * tenant's previous sha to restore service, leaves `image_sha` and
 * `template_sha` unchanged,
 * logs `workload.upgrade.rolled_back`, and stops the round the same way (a
 * bad image fails every tenant identically — trying the next one just fails
 * it too).
 *
 * Each tenant rolls inside its own account lane (`inLane`), one lane at a
 * time, and its row is re-read there: a tenant stopped or destroyed while it
 * waited is skipped, and the roll uses the row as it is now.
 */
export async function upgradeTenants(
	cfg: ProvisionerConfig,
	targetSha: string,
): Promise<void> {
	const runCompose: RunCompose = cfg.runCompose ?? spawnCompose;
	const tenants = await listRunningTenants(cfg.db);
	// Hashed once per round: every tenant runs the same template. A template
	// change (a new command flag, a new mount) rolls tenants on a current image.
	const template = templateSha(cfg);
	const sharedTemplate = cfg.sharedSubgraphStackAccountId
		? templateSha(cfg, sharedSubgraphsComposeFile(cfg))
		: null;
	const templateFor = (accountId: string): string | null =>
		isSharedSubgraphStackAccount(cfg, accountId) ? sharedTemplate : template;
	const isLowPriority = (accountId: string): boolean =>
		isTestnetStackAccount(cfg, accountId) ||
		isSharedSubgraphStackAccount(cfg, accountId);
	// The free shared testnet stack goes last: the round stops at the first
	// failure, and a failing free stack must not block paying tenants.
	const targetSequence = cfg.getTargetSequence?.() ?? null;
	const stale = tenants
		.filter((t: TenantRow) => {
			const expectedTemplate = templateFor(t.account_id);
			return (
				t.image_sha !== targetSha ||
				(expectedTemplate !== null && t.template_sha !== expectedTemplate)
			);
		})
		.filter((t) => {
			if (!canDeploySequence(t.image_sequence, targetSequence)) {
				logger.warn("workload.upgrade.skipped_tenant_ahead_of_target", {
					accountId: t.account_id,
					tenantSequence: Number(t.image_sequence),
					targetSequence,
				});
				return false;
			}
			return true;
		})
		.sort(
			(a, b) =>
				Number(isLowPriority(a.account_id)) -
				Number(isLowPriority(b.account_id)),
		);
	if (stale.length === 0) return;

	for (const listed of stale) {
		const outcome = await inLane(listed.account_id, () =>
			upgradeTenant(
				cfg,
				runCompose,
				listed.account_id,
				targetSha,
				targetSequence,
				templateFor(listed.account_id),
			),
		);
		if (outcome === "failed") return;
	}
}

async function upgradeTenant(
	cfg: ProvisionerConfig,
	runCompose: RunCompose,
	accountId: string,
	targetSha: string,
	targetSequence: number | null,
	template: string | null,
): Promise<"upgraded" | "skipped" | "failed"> {
	const tenant = await getTenant(cfg.db, accountId);
	if (tenant?.state !== "running") {
		logger.info("workload.upgrade.skipped_tenant_not_running", {
			accountId,
			state: tenant?.state ?? null,
		});
		return "skipped";
	}
	if (
		tenant.image_sha === targetSha &&
		(template === null || tenant.template_sha === template)
	) {
		logger.info("workload.upgrade.skipped_tenant_already_current", {
			accountId,
			imageSha: tenant.image_sha,
		});
		return "skipped";
	}
	if (!canDeploySequence(tenant.image_sequence, targetSequence)) {
		logger.warn("workload.upgrade.skipped_tenant_ahead_of_target", {
			accountId,
			tenantSequence: Number(tenant.image_sequence),
			targetSequence,
		});
		return "skipped";
	}
	const acct8 = tenant.acct8;
	if (isSharedSubgraphStackAccount(cfg, accountId)) {
		const composeFile = sharedSubgraphsComposeFile(cfg);
		const pullResult = await runCompose(
			composeArgs(
				cfg,
				acct8,
				["pull", ...SHARED_SUBGRAPH_SERVICES],
				composeFile,
			),
			{ WORKLOAD_IMAGE_TAG: targetSha },
		);
		if (pullResult.code !== 0) {
			logger.error("workload.upgrade.pull_failed", {
				accountId,
				targetSha,
				stderr: pullResult.stderr.slice(0, 2000),
			});
			return "failed";
		}

		const upArgs = composeArgs(
			cfg,
			acct8,
			["up", "-d", "--no-build", "--remove-orphans", "--wait"],
			composeFile,
		);
		const upResult = await runCompose(upArgs, {
			WORKLOAD_IMAGE_TAG: targetSha,
		});
		if (upResult.code !== 0) {
			logger.error("workload.upgrade.up_failed", {
				accountId,
				targetSha,
				stderr: upResult.stderr.slice(0, 2000),
			});
			const previousSha = tenant.image_sha;
			if (previousSha) {
				await runCompose(upArgs, { WORKLOAD_IMAGE_TAG: previousSha });
			} else {
				logger.warn("workload.upgrade.rollback_skipped_no_previous_sha", {
					accountId,
				});
			}
			logger.error("workload.upgrade.rolled_back", {
				accountId,
				from: targetSha,
				to: previousSha,
				stderr: upResult.stderr.slice(0, 2000),
			});
			return "failed";
		}

		updateSharedSubgraphEnvTag(cfg, acct8, targetSha);
		await recordTenantRelease(
			cfg,
			accountId,
			targetSha,
			template,
			targetSequence,
		);
		logger.info("workload.upgrade.tenant_upgraded", {
			accountId,
			from: tenant.image_sha,
			to: targetSha,
		});
		return "upgraded";
	}

	const stack = composeStack(cfg, accountId, tenant);

	await ensureTenantEnv(cfg, accountId);

	const pullResult = await runCompose(
		composeArgs(cfg, acct8, ["pull", ...tenantServices(stack)]),
		composeEnv(targetSha, stack),
	);
	if (pullResult.code !== 0) {
		logger.error("workload.upgrade.pull_failed", {
			accountId,
			targetSha,
			stderr: pullResult.stderr.slice(0, 2000),
		});
		return "failed";
	}

	const upResult = await runCompose(
		composeArgs(cfg, acct8, ["up", "-d", "--wait"]),
		composeEnv(targetSha, stack),
	);
	if (upResult.code !== 0) {
		logger.error("workload.upgrade.up_failed", {
			accountId,
			targetSha,
			stderr: upResult.stderr.slice(0, 2000),
		});
		const previousSha = tenant.image_sha;
		if (previousSha) {
			await runCompose(
				composeArgs(cfg, acct8, ["up", "-d", "--wait"]),
				composeEnv(previousSha, stack),
			);
		} else {
			logger.warn("workload.upgrade.rollback_skipped_no_previous_sha", {
				accountId,
			});
		}
		logger.error("workload.upgrade.rolled_back", {
			accountId,
			from: targetSha,
			to: previousSha,
			stderr: upResult.stderr.slice(0, 2000),
		});
		return "failed";
	}

	await removeRetiredWebhookService(cfg, runCompose, acct8, targetSha, stack);
	await recordTenantRelease(
		cfg,
		accountId,
		targetSha,
		template,
		targetSequence,
	);
	logger.info("workload.upgrade.tenant_upgraded", {
		accountId,
		from: tenant.image_sha,
		to: targetSha,
	});
	return "upgraded";
}

export interface UpgradeRunner {
	run(targetSha: string): Promise<void>;
	isBusy(): boolean;
	drain(timeoutMs: number): Promise<boolean>;
}

/**
 * Wraps `upgradeTenants` with an overlap guard: a round that's still running
 * (e.g. a slow `--wait` on a large tenant) makes the NEXT tick's call a
 * no-op instead of a second round stacking on top of it. `drain` lets
 * shutdown wait out the round instead of killing `docker compose` mid-recreate.
 * One runner per process — `index.ts` creates it once and calls it every tick.
 */
export function createUpgradeRunner(cfg: ProvisionerConfig): UpgradeRunner {
	let inFlight: Promise<void> | null = null;
	let draining = false;
	return {
		async run(targetSha) {
			if (draining) {
				logger.warn("workload.upgrade.round_skipped_draining", { targetSha });
				return;
			}
			if (inFlight) {
				logger.warn("workload.upgrade.round_skipped_overlap", { targetSha });
				return;
			}
			const round = upgradeTenants(cfg, targetSha);
			inFlight = round;
			try {
				await round;
			} finally {
				inFlight = null;
			}
		},
		isBusy: () => inFlight !== null,
		async drain(timeoutMs) {
			draining = true;
			const round = inFlight;
			if (!round) return true;
			let timer: ReturnType<typeof setTimeout> | undefined;
			const timedOut = new Promise<false>((resolve) => {
				timer = setTimeout(() => resolve(false), timeoutMs);
			});
			const finished = round.then(
				() => true as const,
				() => true as const, // a failed round is still a finished round
			);
			try {
				return await Promise.race([finished, timedOut]);
			} finally {
				clearTimeout(timer);
			}
		},
	};
}
