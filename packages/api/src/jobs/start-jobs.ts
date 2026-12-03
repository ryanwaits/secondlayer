import { logger } from "@secondlayer/shared";
import { resolveTargetUrl } from "@secondlayer/shared/db";
import {
	type LeaderBackend,
	PLATFORM_JOBS_LOCK_KEY,
	createPostgresLeaderBackend,
	withLeaderLock,
} from "@secondlayer/shared/leader";
import { startAuthRecordsPurgeCron } from "./auth-records-purge.ts";
import { startBalanceAlertCron } from "./balance-alert.ts";
import { startCliDeviceLoginsPurgeCron } from "./cli-device-logins-purge.ts";
import { startContactNotifyRetryCron } from "./contact-notify-retry.ts";
import { startCreditsRefillCron } from "./credits-refill.ts";
import { settleInFlightTicks } from "./cron-schedule.ts";
import { startFailedRequestsPurgeCron } from "./failed-requests-purge.ts";
import { startFeedbackClassifyCron } from "./feedback-classify.ts";
import { startGhostAccountsPurgeCron } from "./ghost-accounts-purge.ts";
import { startOauthPurgeCron } from "./oauth-purge.ts";
import { startRequestLogPurgeCron } from "./request-log-purge.ts";
import { startSpendCapAlertCron } from "./spend-cap-alert.ts";
import { startWebhookIncidentsPurgeCron } from "./webhook-incidents-purge.ts";

type StartCron = () => () => void;

export const PLATFORM_JOBS: readonly StartCron[] = [
	startSpendCapAlertCron,
	startCreditsRefillCron,
	startBalanceAlertCron,
	startFailedRequestsPurgeCron,
	startRequestLogPurgeCron,
	startCliDeviceLoginsPurgeCron,
	startGhostAccountsPurgeCron,
	startAuthRecordsPurgeCron,
	startContactNotifyRetryCron,
	startOauthPurgeCron,
	startFeedbackClassifyCron,
	startWebhookIncidentsPurgeCron,
];

const SETTLE_TIMEOUT_MS = 10_000;

export interface PlatformJobsOptions {
	jobs?: readonly StartCron[];
	lockKey?: number;
	pollMs?: number;
	heartbeatMs?: number;
	createBackend?: () => LeaderBackend;
}

export function startPlatformJobs(
	options: PlatformJobsOptions = {},
): () => Promise<void> {
	const jobs = options.jobs ?? PLATFORM_JOBS;
	return withLeaderLock(
		options.lockKey ?? PLATFORM_JOBS_LOCK_KEY,
		() => {
			logger.info("Platform jobs started on this replica", {
				jobs: jobs.length,
			});
			const stops = jobs.map((start) => start());
			return async () => {
				for (const stop of stops) stop();
				const stuck = await settleInFlightTicks(SETTLE_TIMEOUT_MS);
				if (stuck > 0) {
					logger.warn("Platform jobs stopped with ticks still running", {
						stuck,
					});
				}
				logger.info("Platform jobs stopped on this replica");
			};
		},
		{
			pollMs: options.pollMs ?? 30_000,
			heartbeatMs: options.heartbeatMs ?? 30_000,
			createBackend:
				options.createBackend ??
				(() => createPostgresLeaderBackend(resolveTargetUrl())),
		},
	);
}
