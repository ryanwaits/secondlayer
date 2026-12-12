/**
 * Review fix 7: the gateway binds 127.0.0.1 only — a local Caddy
 * (`docker/workload-host/Caddyfile`) terminates :443 and reverse-proxies to
 * it. This process never listens on a public interface itself.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { MAX_METER_BATCH } from "@secondlayer/platform/billing/prices";
import { logger } from "@secondlayer/shared";
import {
	backupConfigFromEnv,
	backupTenant,
	pruneFinalBackups,
} from "./backups.ts";
import {
	acct8For,
	ensureControlSchema,
	getControlDb,
	getTenant,
	listRunningTenants,
} from "./control-db.ts";
import { createFailedRequestRecorder } from "./failed-requests.ts";
import { handleGatewayRequest } from "./gateway.ts";
import { IntrospectClient } from "./introspect-client.ts";
import {
	DAILY_JOB_TICK_MS,
	MEMORY_SAMPLE_INTERVAL_MS,
	createBackupTick,
	createMemorySampleTick,
	createStorageSampleTick,
} from "./loops.ts";
import {
	DEFAULT_PENDING_CAP,
	DrainWindow,
	MemoryAccumulator,
	type MeterBatchItem,
	collectShutdownFlushItems,
	createMeterSocketRegistry,
	drainReadItems,
	eventsMeterItem,
	flushAll,
	flushOnShutdown,
	logDroppedMeters,
	mergePending,
	rowsDeliveredMeterItem,
	sampleAllTenantMemoryBytes,
	sampleTenantDatabaseBytes,
	sampleTenantMemoryBytes,
} from "./meters.ts";
import { createPlanLapseSweep } from "./plan-lapse-sweep.ts";
import {
	createProcessorReconciler,
	createProcessorWatch,
	realProcessorWatchDeps,
} from "./processor-watch.ts";
import {
	type ProvisionerConfig,
	mainnetWebhookStackFromEnv,
	pollCredits,
	start as provisionStart,
	up as provisionUp,
	recoverInterruptedProvisions,
	sharedSubgraphStackFromEnv,
	testnetStackFromEnv,
} from "./provisioner.ts";
import { createRateLimiter } from "./rate-limiter.ts";
import { ReadCounter } from "./read-meter.ts";
import {
	SharedWebhookAccounts,
	makeCheckSharedAccountCredits,
} from "./shared-webhook-accounts.ts";
import { createStackStateReporter } from "./stack-state-reporter.ts";
import { TenantCache } from "./tenant-cache.ts";
import { skipWhileRunning } from "./tick-guard.ts";
import {
	createTargetShaCache,
	createUpgradeRunner,
	resolveTargetSha,
} from "./upgrade.ts";
import { createWebhookIncidentWatch } from "./webhook-incident-watch.ts";

const METER_FLUSH_INTERVAL_MS = 60_000;
const MEMORY_FLUSH_INTERVAL_MS = 60 * 60_000;
const CREDITS_POLL_INTERVAL_MS = 5 * 60_000;
const WEBHOOK_INCIDENT_INTERVAL_MS = 60_000;
const SHUTDOWN_FLUSH_TIMEOUT_MS = 5_000;
/** Longest shutdown waits for an in-flight tenant upgrade round: one
 *  `docker compose up -d --wait` plus a rollback up. Must stay below the
 *  unit's `TimeoutStopSec` (180). */
const UPGRADE_DRAIN_MS = 150_000;
const INITIAL_TARGET_RESOLUTION_ATTEMPTS = 3;
const INITIAL_TARGET_RESOLUTION_RETRY_MS = 2_000;

function resolveWorkloadSha(): string | null {
	const fromEnv = process.env.WORKLOAD_SHA?.trim();
	if (fromEnv) return fromEnv;
	try {
		const out = Bun.spawnSync(["git", "rev-parse", "HEAD"], {
			stdout: "pipe",
			stderr: "ignore",
		});
		const sha = out.stdout.toString().trim();
		return out.exitCode === 0 && /^[0-9a-f]{40}$/.test(sha) ? sha : null;
	} catch {
		return null;
	}
}

function requireEnv(name: string): string {
	const value = process.env[name]?.trim();
	if (!value) throw new Error(`${name} is required`);
	return value;
}

async function main(): Promise<void> {
	const controlDbUrl = requireEnv("CONTROL_DATABASE_URL");
	const appServerUrl = requireEnv("APP_SERVER_URL");
	const workloadHostKey = requireEnv("WORKLOAD_HOST_KEY");
	const secretsRoot = requireEnv("TENANT_SECRETS_ROOT");
	const composeFile = requireEnv("TENANT_COMPOSE_FILE");
	const gatewayPort = Number(process.env.GATEWAY_PORT ?? 8080);

	const db = getControlDb(controlDbUrl);
	await ensureControlSchema(db);

	const introspect = new IntrospectClient({ appServerUrl, workloadHostKey });
	const failedRequests = createFailedRequestRecorder({
		appServerUrl,
		workloadHostKey,
	});
	const stopFailedRequests = failedRequests.start();
	const rateLimit = createRateLimiter();

	// The deployed target sha is derived from app-server's `/health`, not
	// configured — `getTargetSha` always reads whatever this cache
	// holds at call time, never a value captured once at process start.
	const targetShaCache = createTargetShaCache();
	for (
		let attempt = 1;
		attempt <= INITIAL_TARGET_RESOLUTION_ATTEMPTS;
		attempt++
	) {
		const sha = await resolveTargetSha(appServerUrl, fetch, targetShaCache);
		if (sha) break;
		if (attempt < INITIAL_TARGET_RESOLUTION_ATTEMPTS) {
			await new Promise((r) =>
				setTimeout(r, INITIAL_TARGET_RESOLUTION_RETRY_MS),
			);
		}
	}
	if (!targetShaCache.lastGood) {
		// Existing tenants keep running on whatever they're already on — only
		// NEW provisioning (`up()`'s `requireTargetSha`) refuses until the next
		// poll resolves something.
		logger.error("workload.upgrade.no_initial_target", {
			attempts: INITIAL_TARGET_RESOLUTION_ATTEMPTS,
		});
	}

	const backups = backupConfigFromEnv();
	if (!backups) {
		logger.warn("workload.backup.disabled", {
			hint: "set TENANT_BACKUP_BUCKET, TENANT_BACKUP_ENDPOINT, TENANT_BACKUP_ACCESS_KEY_ID, TENANT_BACKUP_SECRET_ACCESS_KEY",
		});
	}

	const tenantCache = new TenantCache({
		load: (accountId) => getTenant(db, accountId),
		readToken: (accountId) => {
			const acct8 = acct8For(accountId);
			const contents = readFileSync(join(secretsRoot, acct8, ".env"), "utf8");
			const match = contents.match(/^INSTANCE_TOKEN=(.+)$/m);
			if (!match) throw new Error(`no INSTANCE_TOKEN for tenant-${acct8}`);
			return match[1] ?? "";
		},
	});

	const stackState = createStackStateReporter(db, {
		appServerUrl,
		workloadHostKey,
	});

	const provisionerCfg: ProvisionerConfig = {
		db,
		secretsRoot,
		composeFile,
		hostedApiUrl: appServerUrl,
		workloadHostKey,
		backups,
		getTargetSha: () => targetShaCache.lastGood,
		getTargetSequence: () => targetShaCache.sequence ?? null,
		testnetStack: testnetStackFromEnv(process.env),
		mainnetWebhookStackAccountId: mainnetWebhookStackFromEnv(process.env),
		sharedSubgraphStackAccountId: sharedSubgraphStackFromEnv(process.env),
		onTenantChanged: (accountId) => {
			tenantCache.invalidate(accountId);
			stackState.schedule(accountId);
		},
	};
	const upgradeRunner = createUpgradeRunner(provisionerCfg);
	const processorDeps = realProcessorWatchDeps(provisionerCfg);
	const processorReconciler = createProcessorReconciler(
		provisionerCfg,
		processorDeps,
	);
	const checkProcessors = createProcessorWatch(
		provisionerCfg,
		processorDeps,
		processorReconciler,
	);

	// Before the gateway accepts requests: a restart mid-provision leaves
	// `provisioning` rows nothing will ever finish. Failure here must not
	// block boot.
	try {
		const recovered = await recoverInterruptedProvisions(provisionerCfg);
		if (recovered > 0) {
			logger.warn("workload.provisioner.recovered_interrupted_total", {
				count: recovered,
			});
		}
	} catch (err) {
		logger.error("workload.provisioner.recover_interrupted_failed", {
			error: err instanceof Error ? err.message : String(err),
		});
	}

	// Tell the platform where every stack stands now, so it does not wait a
	// poll interval after a deploy. Never blocks boot.
	void stackState.reconcile();

	const sharedWebhookAccounts = new SharedWebhookAccounts(
		provisionerCfg,
		makeCheckSharedAccountCredits(appServerUrl, workloadHostKey),
	);
	const meterSockets = createMeterSocketRegistry({
		socketPathFor: (accountId) =>
			join(secretsRoot, acct8For(accountId), "sockets", "meter.sock"),
		sharedStacks: sharedWebhookAccounts,
	});
	try {
		meterSockets.sync(
			(await listRunningTenants(db)).map((tenant) => tenant.account_id),
		);
	} catch (err) {
		logger.error("workload.meters.socket_boot_sync_failed", {
			error: err instanceof Error ? err.message : String(err),
		});
	}

	async function tenantUpstream(
		accountId: string,
	): Promise<{ baseUrl: string; instanceToken: string }> {
		const row = await tenantCache.row(accountId);
		if (!row) throw new Error(`no tenant row for ${accountId}`);
		return {
			baseUrl: `http://127.0.0.1:${row.api_port}`,
			instanceToken: tenantCache.token(accountId),
		};
	}

	const workloadSha = resolveWorkloadSha();

	const readCounter = new ReadCounter();
	const server = Bun.serve({
		port: gatewayPort,
		hostname: "127.0.0.1",
		// Bun's default idleTimeout is 10s, which closes any proxied call that
		// takes longer to answer (a delete waiting on a reindex runner, a deploy
		// with a large bundle). Stay above the tenant API's own 90s so the tenant
		// is always the one to time out, never the gateway.
		idleTimeout: 120,
		fetch: (req) =>
			handleGatewayRequest(
				{
					introspect,
					recordFailure: failedRequests.record,
					resolveTenant: async (accountId) => {
						const row = await tenantCache.row(accountId);
						if (row) meterSockets.ensure(accountId);
						return row?.state;
					},
					stopReason: async (accountId) =>
						(await tenantCache.row(accountId))?.stop_reason ?? null,
					startProvisioning: (accountId) => {
						provisionUp(provisionerCfg, accountId)
							.then(() => meterSockets.ensure(accountId))
							.catch((err) => {
								logger.error("workload.provisioner.up_background_failed", {
									accountId,
									error: err instanceof Error ? err.message : String(err),
								});
							});
					},
					startTenant: (accountId) => {
						provisionStart(provisionerCfg, accountId).catch((err) => {
							logger.error("workload.provisioner.start_background_failed", {
								accountId,
								error: err instanceof Error ? err.message : String(err),
							});
						});
					},
					tenantUpstream,
					onSubgraphDeployed: (accountId) => {
						processorReconciler.reconcileAccount(accountId).catch((err) => {
							logger.error("workload.processor.reconcile_failed", {
								accountId,
								error: err instanceof Error ? err.message : String(err),
							});
						});
					},
					rateLimit,
					countRead: (accountId, apiKeyId, n) =>
						readCounter.add(accountId, apiKeyId, n),
					testnetAccountId: provisionerCfg.testnetStack?.accountId,
					mainnetWebhookAccountId: provisionerCfg.mainnetWebhookStackAccountId,
					sharedSubgraphAccountId: provisionerCfg.sharedSubgraphStackAccountId,
					hasDedicatedSubgraphs: async (accountId) => {
						const row = await tenantCache.row(accountId);
						return Boolean(
							row && row.state !== "destroyed" && row.has_subgraphs,
						);
					},
					sha: workloadSha,
					isBusy: upgradeRunner.isBusy,
				},
				req,
			),
	});
	logger.info("workload gateway ready", {
		port: server.port,
		hostname: "127.0.0.1",
	});

	// Event meter flush (step 5): drains each tenant's in-memory delivered
	// count every 60s. A failed flush's items come back from `flushAll` and
	// are resent (unchanged — same idempotency keys) ahead of the next
	// tick's fresh items, so an app-server outage delays a batch instead of
	// losing it.
	let eventPending: MeterBatchItem[] = [];
	// Windows start at boot, so a restart in the same minute never reuses the
	// previous process's keys.
	const eventWindow = new DrainWindow();
	const eventFlushTick = skipWhileRunning(
		async () => {
			// One window for the whole tick: every counter drained this pass is
			// keyed and dated by it, so a batch that fails to flush and gets
			// resent later keeps its real window.
			const window = eventWindow.roll();
			const fresh: MeterBatchItem[] = [];
			for (const [accountId, counter] of meterSockets.counters) {
				const item = eventsMeterItem(accountId, counter.drain(), window);
				if (item) fresh.push(item);
			}
			for (const [accountId, counter] of meterSockets.rowsCounters) {
				const item = rowsDeliveredMeterItem(accountId, counter.drain(), window);
				if (item) fresh.push(item);
			}
			fresh.push(...drainReadItems(readCounter, window));
			const { items, dropped } = mergePending(
				eventPending,
				fresh,
				DEFAULT_PENDING_CAP,
			);
			logDroppedMeters("pending_overflow:events", dropped);
			eventPending = await flushAll(
				{ appServerUrl, workloadHostKey },
				items,
				MAX_METER_BATCH,
			);
		},
		() => logger.warn("workload.meters.event_flush_skipped_overlap"),
	);
	const eventFlushLoop = setInterval(eventFlushTick, METER_FLUSH_INTERVAL_MS);

	const memoryAccumulator = new MemoryAccumulator();
	const memorySampleLoop = setInterval(
		createMemorySampleTick({
			listRunning: () => listRunningTenants(db),
			sampleBytes: (accountId) => sampleTenantMemoryBytes(acct8For(accountId)),
			sampleAllBytes: () => sampleAllTenantMemoryBytes(),
			accumulator: memoryAccumulator,
			onRunning: (accountIds) => meterSockets.sync(accountIds),
			onSkip: () =>
				logger.warn("workload.meters.memory_sample_skipped_overlap"),
		}),
		MEMORY_SAMPLE_INTERVAL_MS,
	);

	let memoryPending: MeterBatchItem[] = [];
	const memoryFlushTick = skipWhileRunning(
		async () => {
			const fresh = memoryAccumulator.drain();
			const { items, dropped } = mergePending(
				memoryPending,
				fresh,
				DEFAULT_PENDING_CAP,
			);
			logDroppedMeters("pending_overflow:memory", dropped);
			memoryPending = await flushAll(
				{ appServerUrl, workloadHostKey },
				items,
				MAX_METER_BATCH,
			);
		},
		() => logger.warn("workload.meters.memory_flush_skipped_overlap"),
	);
	const memoryFlushLoop = setInterval(
		memoryFlushTick,
		MEMORY_FLUSH_INTERVAL_MS,
	);

	const storageSample = createStorageSampleTick({
		db,
		sampleBytes: (accountId) => sampleTenantDatabaseBytes(acct8For(accountId)),
		flush: (items) =>
			flushAll({ appServerUrl, workloadHostKey }, items, MAX_METER_BATCH),
		onSkip: () => logger.warn("workload.meters.storage_tick_skipped_overlap"),
	});
	void storageSample.tick();
	const storageLoop = setInterval(storageSample.tick, DAILY_JOB_TICK_MS);

	const backupTick = backups
		? createBackupTick({
				db,
				backups,
				backup: backupTenant,
				pruneFinal: pruneFinalBackups,
				onSkip: () => logger.warn("workload.backup.tick_skipped_overlap"),
			})
		: null;
	if (backupTick) void backupTick();
	const backupLoop = backupTick
		? setInterval(backupTick, DAILY_JOB_TICK_MS)
		: null;

	const sweepPlanLapses = createPlanLapseSweep(provisionerCfg, {
		appServerUrl,
		workloadHostKey,
	});

	// `setInterval` doesn't wait for an async tick: a slow round must not
	// overlap the next one (two rounds would stop/start the same tenants).
	const creditsPollTick = skipWhileRunning(
		async () => {
			const targetSha = await resolveTargetSha(
				appServerUrl,
				fetch,
				targetShaCache,
			);
			if (targetSha) {
				await upgradeRunner.run(targetSha).catch((err) => {
					logger.error("workload.upgrade.round_failed", {
						error: err instanceof Error ? err.message : String(err),
					});
				});
			}
			const tenantStatuses = await pollCredits(provisionerCfg).catch((err) => {
				logger.error("workload.provisioner.poll_credits_failed", {
					error: err instanceof Error ? err.message : String(err),
				});
				return {};
			});
			await sharedWebhookAccounts.refresh();
			await sweepPlanLapses(
				new Map([
					...Object.entries(tenantStatuses).flatMap(([accountId, status]) =>
						status.planLapsePendingAt
							? [[accountId, status.planLapsePendingAt] as const]
							: [],
					),
					...sharedWebhookAccounts.planLapses(),
				]),
			);
			await checkProcessors().catch((err) => {
				logger.error("workload.processor.watch_failed", {
					error: err instanceof Error ? err.message : String(err),
				});
			});
			// After the poll and watch above have moved tenants. A failed report
			// is retried by the next tick's full reconcile.
			await stackState.reconcile();
		},
		() => logger.warn("workload.credits_poll.skipped_overlap"),
	);
	const creditsPollLoop = setInterval(
		creditsPollTick,
		CREDITS_POLL_INTERVAL_MS,
	);

	// Webhook outage emails: read each tenant's webhooks over loopback and
	// report to the platform, which debounces and sends. Tenants never hold
	// the workload host key.
	const checkWebhookIncidents = createWebhookIncidentWatch(provisionerCfg, {
		appServerUrl,
		workloadHostKey,
	});
	const webhookIncidentTick = skipWhileRunning(
		async () => {
			await checkWebhookIncidents().catch((err) => {
				logger.error("workload.webhook_incidents.tick_failed", {
					error: err instanceof Error ? err.message : String(err),
				});
			});
		},
		() => logger.warn("workload.webhook_incidents.skipped_overlap"),
	);
	const webhookIncidentLoop = setInterval(
		webhookIncidentTick,
		WEBHOOK_INCIDENT_INTERVAL_MS,
	);

	let shuttingDown = false;
	const shutdown = async () => {
		if (shuttingDown) return;
		shuttingDown = true;
		logger.info("workload host shutting down");
		clearInterval(eventFlushLoop);
		clearInterval(memorySampleLoop);
		clearInterval(memoryFlushLoop);
		clearInterval(storageLoop);
		if (backupLoop) clearInterval(backupLoop);
		clearInterval(creditsPollLoop);
		clearInterval(webhookIncidentLoop);
		stackState.stop();
		await stopFailedRequests();
		// Before anything else stops: a tenant upgrade round is a child
		// `docker compose up`; letting it finish avoids a half-recreated stack.
		if (!(await upgradeRunner.drain(UPGRADE_DRAIN_MS))) {
			logger.warn("workload.upgrade.drain_timeout", {
				timeoutMs: UPGRADE_DRAIN_MS,
			});
		}
		meterSockets.stopAll();
		server.stop();

		const [eventsDrained, memoryDrained, storageDrained] = await Promise.all([
			eventFlushTick.drain(SHUTDOWN_FLUSH_TIMEOUT_MS),
			memoryFlushTick.drain(SHUTDOWN_FLUSH_TIMEOUT_MS),
			storageSample.drain(SHUTDOWN_FLUSH_TIMEOUT_MS),
		]);
		if (!eventsDrained || !memoryDrained || !storageDrained) {
			logger.warn("workload.meters.shutdown_drain_timeout", {
				timeoutMs: SHUTDOWN_FLUSH_TIMEOUT_MS,
				eventsDrained,
				memoryDrained,
				storageDrained,
			});
		}

		// Final flush: drains each meter's live accumulator (an EventCounter's
		// in-flight minute, memory's in-flight hour) plus whatever's already
		// sitting in a pending retry buffer, so a restart never under-bills —
		// bounded so a dead app-server can't delay exit past the timeout.
		const items = collectShutdownFlushItems({
			eventCounters: meterSockets.counters,
			rowsCounters: meterSockets.rowsCounters,
			eventWindow,
			eventPending,
			memory: memoryAccumulator,
			memoryPending,
			storagePending: storageSample.pending(),
			readCounter,
		});
		await flushOnShutdown(
			{ appServerUrl, workloadHostKey },
			items,
			MAX_METER_BATCH,
			SHUTDOWN_FLUSH_TIMEOUT_MS,
		);

		process.exit(0);
	};
	process.on("SIGINT", shutdown);
	process.on("SIGTERM", shutdown);
}

main().catch((err) => {
	logger.error("workload host failed to start", {
		error: err instanceof Error ? err.message : String(err),
	});
	process.exit(1);
});
