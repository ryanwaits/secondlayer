/**
 * The provisioner: trusted, our code, the only thing on the workload host
 * that runs `docker compose` against a tenant's stack. One compose project
 * per account (`tenant-<acct8>`), own network, own Postgres container and
 * volume (D1). Idempotent at every transition (Design table): a retried
 * `up()` for a tenant that's already running is a no-op; a retried
 * `destroy()` for a tenant already gone is a no-op.
 *
 * Secrets are generated once, at first provision, and never regenerated —
 * they're written to a root-only directory on disk
 * (`<secretsRoot>/<acct8>/.env`), one per tenant, and handed to `docker
 * compose --env-file` so they never appear in `docker inspect` or shell
 * history. This module never logs a secret value.
 */

import { createHash, randomBytes } from "node:crypto";
import {
	chmodSync,
	existsSync,
	mkdirSync,
	readFileSync,
	renameSync,
	writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import {
	STACK_MEMORY_LIMITS,
	type StackMemoryProfile,
	isStackMemoryProfile,
} from "@secondlayer/platform/billing/account-tiers";
import { logger } from "@secondlayer/shared";
import { generateEd25519KeyPair } from "@secondlayer/shared/crypto/ed25519";
import type postgres from "postgres";
import { type BackupConfig, finalBackupTenant } from "./backups.ts";
import {
	type StopReason,
	type TenantRow,
	acct8For,
	getTenant,
	insertDestroyedTombstone,
	insertProvisioningTenant,
	listPollableTenants,
	listProvisioningTenants,
	setTenantImageSha,
	setTenantMemoryProfile,
	setTenantTemplateSha,
	transitionTenant,
} from "./control-db.ts";
import type { FetchLike } from "./fetch-like.ts";
import { countTenantWorkloads } from "./meters.ts";

export interface TenantSecrets {
	instanceToken: string;
	postgresPassword: string;
	secondlayerSecretsKey: string;
	streamsSigningPrivateKey: string;
	webhookSigningPrivateKey: string;
}

/** Fresh, per-tenant secrets. Never derived from a shared/prod value —
 *  Design: "A stack holds only that tenant's own secrets." */
export function generateTenantSecrets(): TenantSecrets {
	const streams = generateEd25519KeyPair();
	const webhook = generateEd25519KeyPair();
	return {
		instanceToken: randomBytes(32).toString("hex"),
		postgresPassword: randomBytes(24).toString("hex"),
		secondlayerSecretsKey: randomBytes(32).toString("hex"),
		streamsSigningPrivateKey: streams.privateKeyPem,
		webhookSigningPrivateKey: webhook.privateKeyPem,
	};
}

/** First octet pair of the pool tenant networks are carved from:
 *  `10.64.0.0/10`, split into /24s. Chosen to sit clear of Docker's default
 *  address pools (172.17-31.0.0/16 and 192.168.0.0/16, which compose's own
 *  networks and any `default` network draw from) and of the Hetzner metadata
 *  range. The host firewall (`docker/workload-host/docker-user-egress.sh`)
 *  drops container-originated traffic to 10.0.0.0/8, which cannot touch a
 *  tenant's own api/postgres traffic: that stays on one bridge, which the
 *  firewall accepts before the private-range drops. */
const TENANT_NETWORK_FIRST_OCTET = 10;
const TENANT_NETWORK_SECOND_OCTET_BASE = 64;
export const TENANT_NETWORK_CAPACITY = 64 * 256;

/** The private /24 and static postgres address for the tenant whose
 *  `subnet_idx` (control DB, allocated once from a never-reused sequence) is
 *  `idx`. Index 0 is never allocated (the sequence starts at 1), so the pool
 *  keeps `10.64.0.0/24` free. */
export function tenantNetwork(idx: number): { subnet: string; pgIp: string } {
	if (!Number.isInteger(idx) || idx < 1 || idx >= TENANT_NETWORK_CAPACITY) {
		throw new Error(`tenant network index out of range: ${idx}`);
	}
	const second = TENANT_NETWORK_SECOND_OCTET_BASE + (idx >> 8);
	const third = idx & 255;
	const prefix = `${TENANT_NETWORK_FIRST_OCTET}.${second}.${third}`;
	return { subnet: `${prefix}.0/24`, pgIp: `${prefix}.10` };
}

/**
 * The compose `--env-file` contents for one tenant. Two dedicated account
 * keys are minted for this account (`mintTenantKey`,
 * `POST /internal/keys/tenant`), never the customer's own presented key
 * ("The customer's key never reaches the stack"):
 * - `accountReadKey` (`hosted-stack`, internal, unmetered): `webhook-service`
 *   only. It imports no customer code.
 * - `subgraphReadKey` (`hosted-subgraphs`, metered): everything that runs
 *   customer code (`api`, `subgraph-processor`). Its reads bill the account's
 *   allowance and spend cap like any other key.
 */
export function buildTenantEnv(opts: {
	secrets: TenantSecrets;
	accountReadKey: string;
	subgraphReadKey: string;
	hostedApiUrl: string;
	tenantSocketDir: string;
	apiPort: number;
	subnetIdx: number;
}): Record<string, string> {
	const network = tenantNetwork(opts.subnetIdx);
	return {
		POSTGRES_PASSWORD: opts.secrets.postgresPassword,
		INSTANCE_TOKEN: opts.secrets.instanceToken,
		SECONDLAYER_SECRETS_KEY: opts.secrets.secondlayerSecretsKey,
		STREAMS_SIGNING_PRIVATE_KEY: opts.secrets.streamsSigningPrivateKey,
		SECONDLAYER_WEBHOOK_SIGNING_PRIVATE_KEY:
			opts.secrets.webhookSigningPrivateKey,
		HOSTED_API_URL: opts.hostedApiUrl,
		TENANT_HOSTED_READ_KEY: opts.accountReadKey,
		TENANT_SUBGRAPH_READ_KEY: opts.subgraphReadKey,
		TENANT_SUBNET: network.subnet,
		TENANT_PG_IP: network.pgIp,
		TENANT_SOCKET_DIR: opts.tenantSocketDir,
		TENANT_API_PORT: String(opts.apiPort),
	};
}

/** `KEY=value` lines, one secret per line, no quoting surprises (values are
 *  hex/PEM/URL — none contain a bare newline except the PEM keys, which
 *  compose's env-file parser must receive as literal `\n`, matching how
 *  `docker/oss` operators already paste PEM keys into `.env`). */
export function renderEnvFile(env: Record<string, string>): string {
	return `${Object.entries(env)
		.map(([k, v]) => `${k}=${v.replace(/\r?\n/g, "\\n")}`)
		.join("\n")}\n`;
}

export function parseEnvFile(contents: string): Record<string, string> {
	const env: Record<string, string> = {};
	for (const line of contents.split("\n")) {
		if (!line || line.startsWith("#")) continue;
		const eq = line.indexOf("=");
		if (eq <= 0) continue;
		env[line.slice(0, eq)] = line.slice(eq + 1).replace(/\\n/g, "\n");
	}
	return env;
}

export interface ComposeResult {
	code: number;
	stdout: string;
	stderr: string;
}

export type RunCompose = (
	args: string[],
	env: Record<string, string>,
) => Promise<ComposeResult>;

/** Real `docker compose` invocation. `env` is merged over `process.env` so
 *  compose's own var-substitution (`${WORKLOAD_IMAGE_OWNER:-ryanwaits}`,
 *  etc.) still resolves from the provisioner process's own environment. */
export const spawnCompose: RunCompose = async (args, env) => {
	const proc = Bun.spawn(["docker", "compose", ...args], {
		env: { ...process.env, ...env },
		stdout: "pipe",
		stderr: "pipe",
	});
	const [stdout, stderr, exitCode] = await Promise.all([
		new Response(proc.stdout).text(),
		new Response(proc.stderr).text(),
		proc.exited,
	]);
	return { code: exitCode, stdout, stderr };
};

export interface CreditsStatus {
	ok: boolean;
	reason: Exclude<StopReason, "idle"> | null;
	graceUntil?: Date;
	memoryProfile?: StackMemoryProfile;
	accountTier?: string;
	planLapsePendingAt?: string;
}

export type CheckCreditsOk = (
	accountIds: string[],
) => Promise<Record<string, CreditsStatus>>;

/** Reads one entry of the route's response. A bare boolean is the shape an
 *  app-server from before stop reasons answers with: `false` was always a
 *  zero balance. */
function parseCreditsStatus(value: unknown): CreditsStatus {
	if (typeof value === "boolean") {
		return { ok: value, reason: value ? null : "credits" };
	}
	const entry = value as {
		ok?: unknown;
		reason?: unknown;
		grace_until?: unknown;
		memory_profile?: unknown;
		account_tier?: unknown;
		plan_lapse_pending_at?: unknown;
	} | null;
	const ok = entry?.ok === true;
	const memoryProfile = {
		...(isStackMemoryProfile(entry?.memory_profile)
			? { memoryProfile: entry.memory_profile }
			: {}),
		...(typeof entry?.account_tier === "string"
			? { accountTier: entry.account_tier }
			: {}),
		...(typeof entry?.plan_lapse_pending_at === "string"
			? { planLapsePendingAt: entry.plan_lapse_pending_at }
			: {}),
	};
	if (ok) return { ok, reason: null, ...memoryProfile };
	const reason = entry?.reason === "cap" ? "cap" : "credits";
	const graceUntil =
		reason === "credits" && typeof entry?.grace_until === "string"
			? new Date(entry.grace_until)
			: null;
	return {
		ok,
		reason,
		...memoryProfile,
		...(graceUntil && !Number.isNaN(graceUntil.getTime())
			? { graceUntil }
			: {}),
	};
}

export function inRefillGrace(status: CreditsStatus, now: number): boolean {
	return (
		!status.ok &&
		status.reason === "credits" &&
		status.graceUntil !== undefined &&
		status.graceUntil.getTime() > now
	);
}

/** Real implementation: `POST /internal/accounts/credits`. Chunks at
 *  `batchSize` (matches the route's own cap) so a large tenant count never
 *  sends one oversized request. */
export function makeCheckCreditsOk(
	hostedApiUrl: string,
	workloadHostKey: string,
	fetchImpl: FetchLike = fetch,
	batchSize = 500,
): CheckCreditsOk {
	return async (
		accountIds: string[],
	): Promise<Record<string, CreditsStatus>> => {
		const out: Record<string, CreditsStatus> = {};
		for (let i = 0; i < accountIds.length; i += batchSize) {
			const chunk = accountIds.slice(i, i + batchSize);
			const res = await fetchImpl(
				`${hostedApiUrl.replace(/\/+$/, "")}/internal/accounts/credits`,
				{
					method: "POST",
					headers: {
						"content-type": "application/json",
						authorization: `Bearer ${workloadHostKey}`,
					},
					body: JSON.stringify({ account_ids: chunk }),
				},
			);
			if (!res.ok) {
				throw new Error(`check credits failed: ${res.status}`);
			}
			const body = (await res.json()) as Record<string, unknown>;
			for (const [id, value] of Object.entries(body)) {
				out[id] = parseCreditsStatus(value);
			}
		}
		return out;
	};
}

export type TenantKeyName = "hosted-stack" | "hosted-subgraphs";

export type MintTenantKey = (
	accountId: string,
	name: TenantKeyName,
) => Promise<string>;

export function makeMintTenantKey(
	hostedApiUrl: string,
	workloadHostKey: string,
	fetchImpl: FetchLike = fetch,
): MintTenantKey {
	return async (accountId: string, name: TenantKeyName): Promise<string> => {
		const res = await fetchImpl(
			`${hostedApiUrl.replace(/\/+$/, "")}/internal/keys/tenant`,
			{
				method: "POST",
				headers: {
					"content-type": "application/json",
					authorization: `Bearer ${workloadHostKey}`,
				},
				body: JSON.stringify({ account_id: accountId, name }),
			},
		);
		if (!res.ok) {
			throw new Error(`mint tenant key (${name}) failed: ${res.status}`);
		}
		const body = (await res.json()) as { key?: string };
		if (!body.key) throw new Error("mint tenant key: no key in response");
		return body.key;
	};
}

export interface ProvisionerConfig {
	db: postgres.Sql;
	secretsRoot: string;
	composeFile: string;
	hostedApiUrl: string;
	workloadHostKey?: string;
	runCompose?: RunCompose;
	mintTenantKey?: MintTenantKey;
	checkCreditsOk?: CheckCreditsOk;
	countWorkloads?: (acct8: string) => Promise<number | null>;
	backups?: BackupConfig | null;
	fetchImpl?: FetchLike;
	/** The current deployed-image target (`upgrade.ts`'s `resolveTargetSha`,
	 *  cached in memory by the caller) — a function, not a fixed value, so
	 *  every `runCompose` call sees whatever `/health` reported most
	 *  recently, never a sha captured once at process start. `null` before
	 *  the first successful resolution: `up()`/`start()` refuse to run
	 *  compose against an undetermined target rather than pass an empty
	 *  `WORKLOAD_IMAGE_TAG`. */
	getTargetSha: () => string | null;
	/** The deploy sequence of that target (`/health`'s `deploy_sequence`), or
	 *  `null` while the api does not report one. Recorded on each tenant and
	 *  compared before a roll, so an upgrade only moves forward. */
	getTargetSequence?: () => number | null;
	/** Called after every control-DB write that changes a tenant row, so the
	 *  gateway's short-lived tenant cache never routes on a stale state. */
	onTenantChanged?: (accountId: string) => void;
	testnetStack?: TestnetStackConfig;
	/** The one shared mainnet webhook stack's internal account
	 *  (`MAINNET_WEBHOOK_STACK_ACCOUNT_ID`). Set, every customer's webhooks live
	 *  on it and no other tenant runs `webhook-service`. Unset, webhooks stay on
	 *  each account's own stack. */
	mainnetWebhookStackAccountId?: string;
	sharedSubgraphStackAccountId?: string;
	sharedSubgraphsComposeFile?: string;
}

export interface TestnetStackConfig {
	accountId: string;
	apiUrl: string;
	apiKey: string;
}

/** `TESTNET_STACK_ACCOUNT_ID` / `TESTNET_API_URL` / `TESTNET_API_KEY`, all or
 *  nothing. A partial set is logged and ignored, never half-applied. */
export function testnetStackFromEnv(
	env: Record<string, string | undefined>,
): TestnetStackConfig | undefined {
	const accountId = env.TESTNET_STACK_ACCOUNT_ID?.trim();
	const apiUrl = env.TESTNET_API_URL?.trim();
	const apiKey = env.TESTNET_API_KEY?.trim();
	if (!accountId && !apiUrl && !apiKey) return undefined;
	if (!accountId || !apiUrl || !apiKey) {
		logger.error("workload.testnet_stack.partial_config", {
			hasAccountId: Boolean(accountId),
			hasApiUrl: Boolean(apiUrl),
			hasApiKey: Boolean(apiKey),
		});
		return undefined;
	}
	return { accountId, apiUrl, apiKey };
}

export function isTestnetStackAccount(
	cfg: Pick<ProvisionerConfig, "testnetStack">,
	accountId: string,
): boolean {
	return cfg.testnetStack?.accountId === accountId;
}

export function mainnetWebhookStackFromEnv(
	env: Record<string, string | undefined>,
): string | undefined {
	return env.MAINNET_WEBHOOK_STACK_ACCOUNT_ID?.trim() || undefined;
}

export function sharedSubgraphStackFromEnv(
	env: Record<string, string | undefined>,
): string | undefined {
	return env.SHARED_SUBGRAPH_STACK_ACCOUNT_ID?.trim() || undefined;
}

export type SharedStackConfig = Pick<
	ProvisionerConfig,
	| "testnetStack"
	| "mainnetWebhookStackAccountId"
	| "sharedSubgraphStackAccountId"
>;

export function isMainnetWebhookStackAccount(
	cfg: SharedStackConfig,
	accountId: string,
): boolean {
	return cfg.mainnetWebhookStackAccountId === accountId;
}

export function isSharedSubgraphStackAccount(
	cfg: SharedStackConfig,
	accountId: string,
): boolean {
	return cfg.sharedSubgraphStackAccountId === accountId;
}

/** A stack many accounts' webhooks share: never idle-stopped, never runs
 *  customer subgraphs, never reported as one account's webhooks. */
export function isSharedStackAccount(
	cfg: SharedStackConfig,
	accountId: string,
): boolean {
	return (
		isTestnetStackAccount(cfg, accountId) ||
		isMainnetWebhookStackAccount(cfg, accountId) ||
		isSharedSubgraphStackAccount(cfg, accountId)
	);
}

/** Whether this tenant's stack runs `webhook-service`. Once the mainnet shared
 *  stack is configured it is the only mainnet stack that does. */
export function runsWebhookService(
	cfg: SharedStackConfig,
	accountId: string,
): boolean {
	if (isSharedSubgraphStackAccount(cfg, accountId)) return false;
	return (
		!cfg.mainnetWebhookStackAccountId ||
		isTestnetStackAccount(cfg, accountId) ||
		isMainnetWebhookStackAccount(cfg, accountId)
	);
}

/** Env that turns on a shared stack's per-account webhook rules and, for the
 *  testnet stack, points it at the testnet API. `{}` for every other tenant,
 *  so their rendered `.env` is unchanged. Spread in BOTH writers of a tenant
 *  `.env`: `up()` and `ensureTenantEnv`. */
export function sharedStackEnvOverride(
	cfg: SharedStackConfig,
	accountId: string,
): Record<string, string> {
	if (isSharedSubgraphStackAccount(cfg, accountId)) {
		return { SHARED_SUBGRAPH_STACK: "true" };
	}
	if (isMainnetWebhookStackAccount(cfg, accountId)) {
		return { SHARED_WEBHOOK_STACK: "true" };
	}
	const stack = cfg.testnetStack;
	if (!stack || stack.accountId !== accountId) return {};
	return {
		HOSTED_API_URL: stack.apiUrl,
		TENANT_HOSTED_READ_KEY: stack.apiKey,
		SHARED_WEBHOOK_STACK: "true",
		STACKS_NETWORK: "testnet",
	};
}

/** The flag the stack's API reads to scope webhooks per account. A shared
 *  stack booted without it would serve every account's webhooks to any caller,
 *  so the env is checked before it is written, not trusted. */
export function assertSharedFlag(
	cfg: SharedStackConfig,
	accountId: string,
	env: Record<string, string>,
): void {
	if (isSharedSubgraphStackAccount(cfg, accountId)) {
		if (env.SHARED_SUBGRAPH_STACK !== "true") {
			throw new Error(
				`shared subgraph stack ${accountId} would boot without SHARED_SUBGRAPH_STACK=true`,
			);
		}
		return;
	}
	if (
		isSharedStackAccount(cfg, accountId) &&
		env.SHARED_WEBHOOK_STACK !== "true"
	) {
		throw new Error(
			`shared webhook stack ${accountId} would boot without SHARED_WEBHOOK_STACK=true`,
		);
	}
}

function resolveMintTenantKey(cfg: ProvisionerConfig): MintTenantKey {
	if (cfg.mintTenantKey) return cfg.mintTenantKey;
	if (!cfg.workloadHostKey) {
		throw new Error(
			"ProvisionerConfig needs workloadHostKey (or an injected mintTenantKey) to mint a tenant key",
		);
	}
	return makeMintTenantKey(
		cfg.hostedApiUrl,
		cfg.workloadHostKey,
		cfg.fetchImpl,
	);
}

export function resolveCheckCreditsOk(cfg: ProvisionerConfig): CheckCreditsOk {
	if (cfg.checkCreditsOk) return cfg.checkCreditsOk;
	if (!cfg.workloadHostKey) {
		throw new Error(
			"ProvisionerConfig needs workloadHostKey (or an injected checkCreditsOk) to poll credits",
		);
	}
	return makeCheckCreditsOk(
		cfg.hostedApiUrl,
		cfg.workloadHostKey,
		cfg.fetchImpl,
	);
}

/** Exported for `upgrade.ts`, which drives the same compose project from a
 *  separate loop (the 5-minute rolling upgrade) and must resolve identical
 *  paths/names — never its own copy that could drift from this one. */
export function tenantDir(cfg: ProvisionerConfig, acct8: string): string {
	return join(cfg.secretsRoot, acct8);
}

export function projectName(acct8: string): string {
	return `tenant-${acct8}`;
}

/** Services every lifecycle operation addresses by name. `volume-init` is a
 *  one-shot that has already exited, so it is never stopped or pulled.
 *  `subgraph-processor` only for a tenant with subgraphs, `webhook-service`
 *  only for a stack that runs webhooks: naming a profiled service on the CLI
 *  activates it, so listing one a tenant doesn't run would pull or start it. */
export function tenantServices(
	stack: Pick<ComposeStack, "has_subgraphs" | "runs_webhooks">,
): string[] {
	return [
		"migrate",
		"api",
		...(stack.runs_webhooks ? ["webhook-service"] : []),
		...(stack.has_subgraphs ? ["subgraph-processor"] : []),
	];
}

export type ComposeStack = Pick<
	TenantRow,
	"has_subgraphs" | "memory_profile"
> & { runs_webhooks: boolean };

/** The compose shape of a tenant's stack: its own row plus whether it runs
 *  `webhook-service` (`runsWebhookService`). A tenant with no row yet is a
 *  new, standard-size stack with no subgraphs. */
export function composeStack(
	cfg: SharedStackConfig,
	accountId: string,
	row?: Pick<TenantRow, "has_subgraphs" | "memory_profile"> | null,
): ComposeStack {
	return {
		has_subgraphs: row?.has_subgraphs ?? false,
		memory_profile: row?.memory_profile ?? "standard",
		runs_webhooks: runsWebhookService(cfg, accountId),
	};
}

/** Every profile on: `down` must remove whatever the stack ever ran. */
function everyService(stack: ComposeStack): ComposeStack {
	return { ...stack, has_subgraphs: true, runs_webhooks: true };
}

export function composeEnv(
	imageTag: string,
	stack: ComposeStack,
	base: Record<string, string> = {},
): Record<string, string> {
	const memory =
		STACK_MEMORY_LIMITS[stack.memory_profile] ?? STACK_MEMORY_LIMITS.standard;
	const profiles = [
		...(stack.has_subgraphs ? ["subgraphs"] : []),
		...(stack.runs_webhooks ? ["webhooks"] : []),
	];
	return {
		...base,
		WORKLOAD_IMAGE_TAG: imageTag,
		TENANT_PG_MEM: memory.postgres,
		TENANT_APP_MEM: memory.app,
		...(profiles.length > 0 ? { COMPOSE_PROFILES: profiles.join(",") } : {}),
	};
}

/** Removes a `webhook-service` container a tenant no longer runs, left over
 *  from before the mainnet shared stack took its webhooks. `up` never touches
 *  a service outside its active profiles, so it has to be removed by name. A
 *  no-op when there is none. */
export async function removeRetiredWebhookService(
	cfg: ProvisionerConfig,
	runCompose: RunCompose,
	acct8: string,
	imageTag: string,
	stack: ComposeStack,
): Promise<void> {
	if (stack.runs_webhooks) return;
	const result = await runCompose(
		[
			"-p",
			projectName(acct8),
			"-f",
			cfg.composeFile,
			"--env-file",
			join(tenantDir(cfg, acct8), ".env"),
			"rm",
			"--stop",
			"--force",
			"webhook-service",
		],
		composeEnv(imageTag, stack),
	);
	if (result.code !== 0) {
		logger.warn("workload.provisioner.webhook_service_remove_failed", {
			acct8,
			stderr: result.stderr.slice(0, 2000),
		});
	}
}

function writeSecretsToDisk(
	dir: string,
	socketDir: string,
	envFile: string,
): void {
	mkdirSync(dir, { recursive: true, mode: 0o700 });
	mkdirSync(socketDir, { recursive: true, mode: 0o700 });
	const path = join(dir, ".env");
	writeFileSync(path, envFile, { mode: 0o600 });
	chmodSync(path, 0o600);
}

const LOCAL_MOUNT = /^\s*-\s+["']?(\.{1,2}\/[^:\s"']+):/gm;

/**
 * Fingerprint of the compose template a tenant stack was last brought up on:
 * the compose file plus every local file it bind-mounts by relative path
 * (found by reading the template, so a new `./file` mount is covered with no
 * code change). A tenant whose recorded fingerprint differs needs a roll even
 * when its image sha is current, e.g. a template-only change like a new
 * `command` flag. `null` when the template can't be read: callers then fall
 * back to image-sha staleness alone rather than rolling everyone on a read
 * error.
 */
export function sharedSubgraphsComposeFile(
	cfg: Pick<ProvisionerConfig, "composeFile" | "sharedSubgraphsComposeFile">,
): string {
	return (
		cfg.sharedSubgraphsComposeFile ??
		join(dirname(cfg.composeFile), "shared-subgraphs.compose.yml")
	);
}

export function templateSha(
	cfg: ProvisionerConfig,
	composeFile = cfg.composeFile,
): string | null {
	try {
		const compose = readFileSync(composeFile);
		const hash = createHash("sha256").update(compose);
		const mounts = [...compose.toString("utf8").matchAll(LOCAL_MOUNT)]
			.map((m) => m[1] as string)
			.sort();
		for (const mount of new Set(mounts)) {
			hash
				.update(`\0${mount}\0`)
				.update(readFileSync(join(dirname(composeFile), mount)));
		}
		return hash.digest("hex");
	} catch (err) {
		logger.warn("workload.template_sha_unreadable", {
			composeFile,
			error: err instanceof Error ? err.message : String(err),
		});
		return null;
	}
}

export function canDeploySequence(
	tenantSeq: number | string | null | undefined,
	targetSeq: number | null | undefined,
): boolean {
	if (tenantSeq == null) return true;
	const current = Number(tenantSeq);
	if (!Number.isFinite(current)) return true;
	if (targetSeq == null) return false;
	return targetSeq >= current;
}

export async function recordTenantRelease(
	cfg: ProvisionerConfig,
	accountId: string,
	imageSha: string,
	template: string | null = templateSha(cfg),
	deploySequence: number | null = cfg.getTargetSequence?.() ?? null,
): Promise<void> {
	await setTenantImageSha(cfg.db, accountId, imageSha, deploySequence);
	if (template) await setTenantTemplateSha(cfg.db, accountId, template);
}

/** Every compose call needs SOME `WORKLOAD_IMAGE_TAG` — the file interpolates
 *  it up front, before acting on any subcommand (plan 064). Throws rather
 *  than let compose fail with its own less legible "variable is not set"
 *  error when no target has resolved yet. */
function requireTargetSha(
	cfg: ProvisionerConfig,
	accountId: string,
	op: string,
): string {
	const sha = cfg.getTargetSha();
	if (!sha) {
		logger.error("workload.provisioner.op_refused_no_target", {
			accountId,
			op,
		});
		throw new Error(
			`refusing to ${op} tenant for ${accountId}: no resolved image target yet`,
		);
	}
	return sha;
}

/**
 * Brings an existing tenant's `.env` up to the shape the current template
 * needs: the metered subgraph key and the per-tenant network vars. A tenant
 * provisioned before subgraph hosting has neither, and `start()` /
 * `upgradeTenants` build their own compose calls from that file.
 *
 * The network vars are derived from the control-DB row (no network call), so
 * they are always written, which keeps compose's required-var check from
 * failing the WHOLE project. The key is minted only when absent (a mint
 * rotates the previous key). Never throws: a failed mint is logged as
 * `workload.tenant_env_backfill_failed` and the old env stays in place, so one
 * bad mint can't abort an upgrade round or stop a webhook tenant. The
 * processor fails to start for that tenant alone and the next round retries.
 */
export async function ensureTenantEnv(
	cfg: ProvisionerConfig,
	accountId: string,
): Promise<void> {
	try {
		const row = await getTenant(cfg.db, accountId);
		if (!row) return;
		const acct8 = acct8For(accountId);
		const envPath = join(tenantDir(cfg, acct8), ".env");
		const current = parseEnvFile(readFileSync(envPath, "utf8"));
		const { TESTNET_WEBHOOK_STACK: _retired, ...kept } = current;
		const next = { ...kept, ...sharedStackEnvOverride(cfg, accountId) };
		assertSharedFlag(cfg, accountId, next);

		const network = tenantNetwork(row.subnet_idx);
		next.TENANT_SUBNET ||= network.subnet;
		next.TENANT_PG_IP ||= network.pgIp;

		let mintError: unknown;
		if (!next.TENANT_SUBGRAPH_READ_KEY) {
			try {
				next.TENANT_SUBGRAPH_READ_KEY = await resolveMintTenantKey(cfg)(
					accountId,
					"hosted-subgraphs",
				);
			} catch (err) {
				mintError = err;
			}
		}

		if (renderEnvFile(next) !== renderEnvFile(current)) {
			const tmp = `${envPath}.tmp`;
			writeFileSync(tmp, renderEnvFile(next), { mode: 0o600 });
			chmodSync(tmp, 0o600);
			renameSync(tmp, envPath);
			logger.info("workload.tenant_env_backfilled", { accountId, acct8 });
		}
		if (mintError) throw mintError;
	} catch (err) {
		logger.warn("workload.tenant_env_backfill_failed", {
			accountId,
			error: err instanceof Error ? err.message : String(err),
		});
	}
}

/**
 * `none → provisioning → running` (Design). Idempotent: a tenant already
 * `running` returns immediately; a tenant mid-`provisioning` (a concurrent
 * request raced this one) is left alone rather than double-provisioned —
 * the control DB's PK is the single point of truth for "who provisions."
 *
 * Never takes the customer's presented key — it mints dedicated
 * `hosted-stack` and `hosted-subgraphs` keys for the account itself (`resolveMintTenantKey`,
 * `POST /internal/keys/tenant`), so the customer's own key never reaches a
 * tenant stack (Design fix).
 *
 * On failure past the point secrets are written (compose up errors), this
 * tears down whatever compose managed to start and keeps the `provisioning`
 * row: it holds the account's port and subnet, so the NEXT request's `up()`
 * retries on the same row instead of burning a new allocation. A
 * `provisioning` row this process is not working on (`provisioningInFlight`)
 * is such a leftover, from a failure or a restart.
 *
 * Provisioning and restarting run in the account's lane (`inLane`), after
 * any start, stop, destroy, upgrade or processor reconcile on it. An account
 * this process is already provisioning, a `running` tenant and a `destroyed`
 * tombstone answer from the row without waiting for the lane, so a caller
 * polling `up()` never queues behind a slow compose run.
 */
export async function up(
	cfg: ProvisionerConfig,
	accountId: string,
): Promise<TenantRow["state"]> {
	if (provisioningInFlight.has(accountId)) return "provisioning";
	const settled = upSettledState(accountId, await getTenant(cfg.db, accountId));
	if (settled) return settled;
	return inLane(accountId, () => upOnce(cfg, accountId));
}

function upSettledState(
	accountId: string,
	row: TenantRow | undefined,
): TenantRow["state"] | null {
	if (row?.state === "destroyed") {
		logger.warn("workload.provisioner.up_refused_destroyed", {
			accountId,
			acct8: acct8For(accountId),
		});
		return "destroyed";
	}
	if (row?.state === "running") return "running";
	return null;
}

async function upOnce(
	cfg: ProvisionerConfig,
	accountId: string,
): Promise<TenantRow["state"]> {
	const runCompose = cfg.runCompose ?? spawnCompose;
	const acct8 = acct8For(accountId);
	const existing = await getTenant(cfg.db, accountId);
	const settled = upSettledState(accountId, existing);
	if (settled) return settled;
	if (existing?.state === "stopped") {
		await startOnce(cfg, accountId);
		return (await getTenant(cfg.db, accountId))?.state ?? "destroyed";
	}

	// Checked before the row insert (not just before the compose call) so an
	// undetermined target never leaves behind a stuck `provisioning` row that
	// would 503 this account forever (plan 064).
	const targetSha = requireTargetSha(cfg, accountId, "provision");

	provisioningInFlight.add(accountId);
	try {
		return await provisionStack(
			cfg,
			runCompose,
			accountId,
			acct8,
			targetSha,
			existing,
		);
	} finally {
		provisioningInFlight.delete(accountId);
	}
}

/** Accounts this process is provisioning right now. A `provisioning` row not
 *  in here was left by a failure or a restart and is retried by the next
 *  `up()`. */
const provisioningInFlight = new Set<string>();

async function provisionStack(
	cfg: ProvisionerConfig,
	runCompose: RunCompose,
	accountId: string,
	acct8: string,
	targetSha: string,
	existing: TenantRow | undefined,
): Promise<TenantRow["state"]> {
	let apiPort: number;
	let subnetIdx: number;
	if (existing) {
		apiPort = existing.api_port;
		subnetIdx = existing.subnet_idx;
		logger.info("workload.provisioner.retry_provisioning", {
			accountId,
			acct8,
		});
	} else {
		const insert = await insertProvisioningTenant(cfg.db, accountId, acct8);
		cfg.onTenantChanged?.(accountId);
		if (!insert.inserted) {
			const row = await getTenant(cfg.db, accountId);
			return row?.state ?? "provisioning";
		}
		apiPort = insert.apiPort;
		subnetIdx = insert.subnetIdx;
	}

	const dir = tenantDir(cfg, acct8);
	const socketDir = join(dir, "sockets");

	try {
		const mint = resolveMintTenantKey(cfg);
		const [accountReadKey, subgraphReadKey] = await Promise.all([
			mint(accountId, "hosted-stack"),
			mint(accountId, "hosted-subgraphs"),
		]);
		const secrets = generateTenantSecrets();
		const env = {
			...buildTenantEnv({
				secrets,
				accountReadKey,
				subgraphReadKey,
				hostedApiUrl: cfg.hostedApiUrl,
				tenantSocketDir: socketDir,
				apiPort,
				subnetIdx,
			}),
			...sharedStackEnvOverride(cfg, accountId),
		};
		assertSharedFlag(cfg, accountId, env);
		writeSecretsToDisk(dir, socketDir, renderEnvFile(env));

		const result = await runCompose(
			[
				"-p",
				projectName(acct8),
				"-f",
				cfg.composeFile,
				"--env-file",
				join(dir, ".env"),
				"up",
				"-d",
				"--wait",
			],
			// A new tenant has no subgraphs yet: no processor until the first
			// deploy (`processor-watch.ts` reconcile).
			composeEnv(targetSha, composeStack(cfg, accountId), env),
		);
		if (result.code !== 0) {
			logger.error("workload.provisioner.up_failed", {
				accountId,
				acct8,
				stderr: result.stderr.slice(0, 2000),
			});
			throw new Error(
				`docker compose up failed for tenant-${acct8} (exit ${result.code})`,
			);
		}
	} catch (err) {
		await cleanupFailedProvision(
			cfg,
			runCompose,
			accountId,
			acct8,
			targetSha,
			err,
		);
		throw err;
	}

	const running = await transitionTenant(cfg.db, accountId, {
		from: ["provisioning"],
		to: "running",
	});
	cfg.onTenantChanged?.(accountId);
	if (!running) {
		// The row left `provisioning` while compose ran (a destroy, or a boot
		// sweep): report what it is now instead of claiming it is running.
		const row = await getTenant(cfg.db, accountId);
		logger.error("workload.provisioner.up_lost_race", {
			accountId,
			acct8,
			state: row?.state ?? null,
		});
		if (!row || row.state === "destroyed") {
			await teardownProvision(cfg, runCompose, accountId, acct8, targetSha);
		}
		return row?.state ?? "destroyed";
	}
	await recordTenantRelease(cfg, accountId, targetSha);
	logger.info("workload.provisioner.up", {
		accountId,
		acct8,
		imageSha: targetSha,
	});
	return "running";
}

/** Best-effort teardown for a failed `up()`: removes the half-started stack
 *  so the retry on the kept `provisioning` row starts clean.
 *  `compose down -v` failures here are logged, not thrown —
 *  the ORIGINAL error is what the caller needs to see; a cleanup failure on
 *  top of it just means the next `up()` retry's `compose up` may need to
 *  clean up a half-started project itself (compose handles that fine). */
async function cleanupFailedProvision(
	cfg: ProvisionerConfig,
	runCompose: RunCompose,
	accountId: string,
	acct8: string,
	targetSha: string,
	originalErr: unknown,
): Promise<void> {
	logger.error("workload.provisioner.up_failed_cleanup", {
		accountId,
		acct8,
		error:
			originalErr instanceof Error ? originalErr.message : String(originalErr),
	});
	await teardownProvision(cfg, runCompose, accountId, acct8, targetSha);
}

/** Shared by the failed-`up()` cleanup and the boot sweep: `compose down -v`
 *  for the tenant's project (skipped when there is no image tag to give
 *  compose). The control-db row stays `provisioning` so the next `up()` reuses
 *  it. Never throws on a compose failure. */
async function teardownProvision(
	cfg: ProvisionerConfig,
	runCompose: RunCompose,
	accountId: string,
	acct8: string,
	targetSha: string | null,
): Promise<void> {
	if (targetSha) {
		try {
			await runCompose(
				[
					"-p",
					projectName(acct8),
					"-f",
					cfg.composeFile,
					"--env-file",
					join(tenantDir(cfg, acct8), ".env"),
					"down",
					"-v",
				],
				{ WORKLOAD_IMAGE_TAG: targetSha },
			);
		} catch (cleanupErr) {
			logger.warn("workload.provisioner.up_failed_cleanup_compose_down_error", {
				accountId,
				acct8,
				error:
					cleanupErr instanceof Error ? cleanupErr.message : String(cleanupErr),
			});
		}
	} else {
		logger.warn("workload.provisioner.teardown_compose_skipped_no_target", {
			accountId,
			acct8,
		});
	}
	cfg.onTenantChanged?.(accountId);
}

/** Boot sweep: a restart mid-`up()` kills the fire-and-forget provision, so a
 *  `provisioning` row found at boot is orphaned. Each row is torn down inside
 *  its account's lane after re-reading it, so a row another operation already
 *  moved out of `provisioning` is left alone and the sweep is safe at any
 *  point in boot. Tear down is the same as a failed `up()`'s; the rows stay,
 *  so the next request retries `up()` on them (the gateway kicks it for a
 *  `provisioning` tenant). Returns how many rows were torn down. */
export async function recoverInterruptedProvisions(
	cfg: ProvisionerConfig,
): Promise<number> {
	const runCompose = cfg.runCompose ?? spawnCompose;
	const rows = await listProvisioningTenants(cfg.db);
	let recovered = 0;
	for (const row of rows) {
		const acct8 = acct8For(row.account_id);
		const tornDown = await inLane(row.account_id, async () => {
			if ((await getTenant(cfg.db, row.account_id))?.state !== "provisioning")
				return false;
			await teardownProvision(
				cfg,
				runCompose,
				row.account_id,
				acct8,
				cfg.getTargetSha(),
			);
			return true;
		});
		if (!tornDown) continue;
		recovered += 1;
		logger.warn("workload.provisioner.recovered_interrupted", {
			accountId: row.account_id,
			acct8,
		});
	}
	return recovered;
}

function workloadCount(
	cfg: ProvisionerConfig,
	acct8: string,
): Promise<number | null> {
	return (cfg.countWorkloads ?? countTenantWorkloads)(acct8);
}

const lanes = new Map<string, Promise<unknown>>();

/** One lane per account for every compose operation on its project (up,
 *  start, stop, destroy, upgrade, processor reconcile): they run one after
 *  another, never side by side. A stop moves the row to `stopped` before
 *  compose runs, so a gateway start can arrive mid-stop; it waits here, then
 *  re-reads the row. Not re-entrant: `op` must never call a lane-taking
 *  function (`up`, `start`, `stop`, `destroy`, `inLane`) for the same
 *  account, or it waits on itself forever. */
export function inLane<T>(accountId: string, op: () => Promise<T>): Promise<T> {
	const previous = lanes.get(accountId) ?? Promise.resolve();
	const run = previous.then(op, op);
	const tail = run.catch(() => {});
	lanes.set(accountId, tail);
	tail.then(() => {
		if (lanes.get(accountId) === tail) lanes.delete(accountId);
	});
	return run;
}

/** `running → stopped`: stop every service except `postgres` (Design) so
 *  webhook delivery pauses and the memory meter stops, but tenant data is
 *  kept. `reason` decides what brings it back: the poll restarts a
 *  `credits`/`cap` stop once the account is ok; an `idle` stop waits for a
 *  write or a `?wake` read through the gateway.
 *
 *  The state moves first (compare-and-swap from `running`), then compose
 *  stops the services, and a compose failure moves it back: so a stop never
 *  acts on a row that changed under it. An `idle` stop also re-counts
 *  workloads after the swap and gives up when the tenant is no longer empty
 *  (a webhook created since the poll looked), and `ifStartedAt` makes it give
 *  up when the stack restarted since. Returns whether the tenant was stopped. */
export function stop(
	cfg: ProvisionerConfig,
	accountId: string,
	reason: StopReason,
	opts: { ifStartedAt?: Date | null } = {},
): Promise<boolean> {
	return inLane(accountId, () => stopOnce(cfg, accountId, reason, opts));
}

async function stopOnce(
	cfg: ProvisionerConfig,
	accountId: string,
	reason: StopReason,
	opts: { ifStartedAt?: Date | null },
): Promise<boolean> {
	const runCompose = cfg.runCompose ?? spawnCompose;
	const acct8 = acct8For(accountId);
	const dir = tenantDir(cfg, acct8);
	// `stop` doesn't change what's running, but compose still interpolates
	// the WHOLE file (including the `api`/`webhook-service`/`migrate` image
	// lines) before it can act on any service — a required var with nothing
	// supplied fails parsing even for a subcommand that never touches the
	// image (plan 064). Any resolvable value works here.
	const workloadImageTag = requireTargetSha(cfg, accountId, "stop");
	const row = await transitionTenant(cfg.db, accountId, {
		from: ["running"],
		to: "stopped",
		reason,
		ifStartedAt: opts.ifStartedAt,
	});
	cfg.onTenantChanged?.(accountId);
	if (!row) {
		logger.warn("workload.provisioner.stop_skipped", {
			accountId,
			acct8,
			reason,
		});
		return false;
	}

	const undoStop = async () => {
		await transitionTenant(cfg.db, accountId, {
			from: ["stopped"],
			to: "running",
			keepStartedAt: true,
		});
		cfg.onTenantChanged?.(accountId);
	};

	if (reason === "idle" && (await workloadCount(cfg, acct8)) !== 0) {
		await undoStop();
		logger.info("workload.provisioner.idle_stop_aborted", { accountId, acct8 });
		return false;
	}

	try {
		const result = await runCompose(
			[
				"-p",
				projectName(acct8),
				"-f",
				cfg.composeFile,
				"--env-file",
				join(dir, ".env"),
				"stop",
				...tenantServices(composeStack(cfg, accountId, row)),
			],
			composeEnv(workloadImageTag, composeStack(cfg, accountId, row)),
		);
		if (result.code !== 0) {
			throw new Error(
				`docker compose stop failed for tenant-${acct8} (exit ${result.code})`,
			);
		}
	} catch (err) {
		await undoStop();
		throw err;
	}
	logger.info("workload.provisioner.stop", { accountId, acct8, reason });
	return true;
}

/** Starts queued or running per account: the gateway kicks a start per request
 *  and the poll starts too, so callers share one. */
const startsInFlight = new Map<string, Promise<void>>();

export function start(
	cfg: ProvisionerConfig,
	accountId: string,
): Promise<void> {
	const inflight = startsInFlight.get(accountId);
	if (inflight) return inflight;
	const run = inLane(accountId, () => startOnce(cfg, accountId)).finally(() => {
		startsInFlight.delete(accountId);
	});
	startsInFlight.set(accountId, run);
	return run;
}

async function startOnce(
	cfg: ProvisionerConfig,
	accountId: string,
): Promise<void> {
	const runCompose = cfg.runCompose ?? spawnCompose;
	const acct8 = acct8For(accountId);
	const dir = tenantDir(cfg, acct8);
	const current = await getTenant(cfg.db, accountId);
	if (current?.state !== "stopped") {
		logger.info("workload.provisioner.start_skipped", {
			accountId,
			acct8,
			state: current?.state ?? null,
		});
		return;
	}
	const targetSha = requireTargetSha(cfg, accountId, "start");
	const targetSequence = cfg.getTargetSequence?.() ?? null;
	const downgradeBlocked = !canDeploySequence(
		current.image_sequence,
		targetSequence,
	);
	let imageSha = targetSha;
	if (downgradeBlocked) {
		logger.warn("workload.provisioner.start_downgrade_blocked", {
			accountId,
			acct8,
			tenantSequence: Number(current.image_sequence),
			targetSequence,
			currentImageSha: current.image_sha,
			targetSha,
		});
		if (!current.image_sha) {
			throw new Error(
				`refusing to start tenant-${acct8}: target sequence ${targetSequence ?? "null"} is behind tenant sequence ${current.image_sequence} and no current image_sha is recorded`,
			);
		}
		imageSha = current.image_sha;
	}
	cfg.onTenantChanged?.(accountId);
	await ensureTenantEnv(cfg, accountId);
	const result = await runCompose(
		[
			"-p",
			projectName(acct8),
			"-f",
			cfg.composeFile,
			"--env-file",
			join(dir, ".env"),
			"up",
			"-d",
			"--wait",
		],
		composeEnv(imageSha, composeStack(cfg, accountId, current)),
	);
	if (result.code !== 0) {
		throw new Error(
			`docker compose up (restart) failed for tenant-${acct8} (exit ${result.code})`,
		);
	}
	await removeRetiredWebhookService(
		cfg,
		runCompose,
		acct8,
		imageSha,
		composeStack(cfg, accountId, current),
	);
	const running = await transitionTenant(cfg.db, accountId, {
		from: ["stopped"],
		to: "running",
	});
	cfg.onTenantChanged?.(accountId);
	if (!running) {
		logger.error("workload.provisioner.start_lost_race", { accountId, acct8 });
		return;
	}
	if (downgradeBlocked) {
		const template = templateSha(cfg);
		if (template) await setTenantTemplateSha(cfg.db, accountId, template);
	} else {
		await recordTenantRelease(
			cfg,
			accountId,
			imageSha,
			undefined,
			targetSequence,
		);
	}
	logger.info("workload.provisioner.start", {
		accountId,
		acct8,
		imageSha,
	});
}

/** `any → destroyed`: final `pg_dump` to the backup bucket (`backups.ts`,
 *  kept 30 days), then `compose down -v`, then the row becomes a `destroyed`
 *  tombstone (never deleted: the gateway answers 401 for it and `up()`
 *  refuses it, so a deleted account can't get a new stack). Refuses to run
 *  without a backup store, and aborts before touching the stack when the dump
 *  fails: a destroy never deletes data it couldn't save. Idempotent — a second
 *  call on a destroyed (or never provisioned) account skips the dump and runs
 *  a no-op `compose down`. */
export function destroy(
	cfg: ProvisionerConfig,
	accountId: string,
): Promise<void> {
	return inLane(accountId, () => destroyOnce(cfg, accountId));
}

async function destroyOnce(
	cfg: ProvisionerConfig,
	accountId: string,
): Promise<void> {
	const runCompose = cfg.runCompose ?? spawnCompose;
	const acct8 = acct8For(accountId);
	const dir = tenantDir(cfg, acct8);
	if (!cfg.backups) {
		throw new Error(
			`refusing to destroy tenant-${acct8}: no backup store configured (TENANT_BACKUP_*)`,
		);
	}
	const row = await getTenant(cfg.db, accountId);
	const envFile = join(dir, ".env");
	const needsComposeDown =
		(row != null && row.state !== "destroyed") || existsSync(envFile);
	const workloadImageTag = needsComposeDown
		? requireTargetSha(cfg, accountId, "destroy")
		: null;
	if (row && row.state !== "destroyed") {
		await finalBackupTenant(cfg.backups, acct8);
	}
	if (needsComposeDown && workloadImageTag) {
		const result = await runCompose(
			[
				"-p",
				projectName(acct8),
				"-f",
				cfg.composeFile,
				"--env-file",
				envFile,
				"down",
				"-v",
			],
			composeEnv(
				workloadImageTag,
				everyService(composeStack(cfg, accountId, row)),
			),
		);
		if (result.code !== 0) {
			throw new Error(
				`docker compose down failed for tenant-${acct8} (exit ${result.code})`,
			);
		}
	}
	if (!row) {
		await insertDestroyedTombstone(cfg.db, accountId, acct8);
		cfg.onTenantChanged?.(accountId);
	} else if (row.state !== "destroyed") {
		await transitionTenant(cfg.db, accountId, {
			from: ["provisioning", "running", "stopped"],
			to: "destroyed",
		});
		cfg.onTenantChanged?.(accountId);
	}
	logger.info("workload.provisioner.destroy", { accountId, acct8 });
}

/** A tenant that came up less than this long ago is never idle-stopped:
 *  room to create the first webhook or deploy the first subgraph. */
export const IDLE_GRACE_MS = 15 * 60 * 1000;

/**
 * The 5-minute poll. Per tenant:
 *
 * | state   | account                | action            |
 * |---------|------------------------|-------------------|
 * | running | not ok (credits / cap) | `stop(reason)`    |
 * | running | out of credits, auto-refill retrying, inside `grace_until` | none |
 * | running | ok, 0 active webhooks and 0 subgraphs, up ≥ `IDLE_GRACE_MS` | `stop("idle")` |
 * | stopped | ok, reason not `idle`  | `start()`         |
 *
 * An idle-stopped tenant restarts on a write or a `?wake` read through the
 * gateway, never from here. A workload count that can't be read never stops a tenant.
 * One tenant's stop/start failure is logged and does not stop the poll from
 * processing every other tenant in the batch.
 */
export async function pollCredits(
	cfg: ProvisionerConfig,
): Promise<Record<string, CreditsStatus>> {
	const tenants = await listPollableTenants(cfg.db);
	if (tenants.length === 0) return {};

	const checkCreditsOk = resolveCheckCreditsOk(cfg);
	const statuses = await checkCreditsOk(tenants.map((t) => t.account_id));
	for (const tenant of tenants) {
		const status = statuses[tenant.account_id] ?? {
			ok: false,
			reason: "credits",
		};
		try {
			if (status.memoryProfile) {
				await setTenantMemoryProfile(
					cfg.db,
					tenant.account_id,
					status.memoryProfile,
				);
			}
			if (tenant.state === "running" && inRefillGrace(status, Date.now())) {
				continue;
			}
			if (tenant.state === "running" && !status.ok) {
				await stop(cfg, tenant.account_id, status.reason ?? "credits");
			} else if (tenant.state === "running") {
				// A shared stack starts with no webhooks and must answer the first
				// create, so it is never idle-stopped.
				if (isSharedStackAccount(cfg, tenant.account_id)) continue;
				const startedAt = tenant.started_at?.getTime() ?? 0;
				if (Date.now() - startedAt < IDLE_GRACE_MS) continue;
				const count = await workloadCount(cfg, acct8For(tenant.account_id));
				// `stop` re-counts after it takes the row, and only stops the stack
				// that came up when this poll read it.
				if (count === 0) {
					await stop(cfg, tenant.account_id, "idle", {
						ifStartedAt: tenant.started_at ?? null,
					});
				}
			} else if (status.ok && tenant.stop_reason !== "idle") {
				await start(cfg, tenant.account_id);
			}
		} catch (err) {
			logger.error("workload.provisioner.poll_credits_transition_failed", {
				accountId: tenant.account_id,
				fromState: tenant.state,
				error: err instanceof Error ? err.message : String(err),
			});
		}
	}
	return statuses;
}
