import { logger } from "@secondlayer/shared";
import { assertDbSplit, closeDb, getTargetDb } from "@secondlayer/shared/db";
import { checkInstanceNetwork } from "@secondlayer/shared/db/queries/instance";
import { getInstanceMode } from "@secondlayer/shared/mode";
import { createApiApp } from "./create-app.ts";
import { startIndexTipInvalidationListener } from "./index/tip.ts";
import { drainLongPolls, startIndexTipWakeListener } from "./index/wait.ts";
import {
	assertInstanceBindAuth,
	resolveInstanceToken,
	resolveListenHost,
} from "./instance-bind.ts";
import { startPlatformJobs } from "./jobs/start-jobs.ts";
import { startSubgraphCache, stopSubgraphCache } from "./routes/subgraphs.ts";
import { startStreamsTipInvalidationListener } from "./streams/tip.ts";

const mode = getInstanceMode();

if (process.env.NODE_ENV === "production" && process.env.DEV_MODE === "true") {
	logger.error(
		"DEV_MODE=true is set in NODE_ENV=production — refusing to start",
	);
	process.exit(1);
}

if (
	process.env.NODE_ENV === "production" &&
	mode === "platform" &&
	!process.env.REDIS_URL
) {
	logger.error(
		"REDIS_URL is unset in NODE_ENV=production platform mode — refusing to start (rate limits would be process-local and enforced N× per replica)",
	);
	process.exit(1);
}

const app = createApiApp(mode);

// Start server. API_PORT first: in the one-box runtime both planes share one
// environ, so a generic PORT would collide with the indexer's bind.
const PORT = Number.parseInt(
	process.env.API_PORT || process.env.PORT || "3800",
);
const listenHost = mode === "oss" ? resolveListenHost() : "0.0.0.0";
if (mode === "oss") {
	try {
		assertInstanceBindAuth({
			host: listenHost,
			token: resolveInstanceToken(),
		});
	} catch (err) {
		logger.error(err instanceof Error ? err.message : String(err));
		process.exit(1);
	}
}

logger.info("Starting API service", {
	port: PORT,
	hostname: listenHost,
	mode,
});

if (mode !== "platform") {
	startSubgraphCache().catch((err) => {
		logger.warn(
			"Failed to start subgraph cache, subgraphs will load on-demand",
			{
				error: String(err),
			},
		);
	});
}

assertDbSplit();
// Logs only: a stale pin must never keep a correctly configured stack down.
void checkInstanceNetwork(getTargetDb());
// Wake sources (NOTIFY over polling). All three degrade
// safely on their own — a failed/dropped LISTEN just leaves the Streams/Index
// tip caches on their normal TTL and Index long-polls waiting out their full
// `wait` timeout, never wrong either way — so a failure here never blocks
// startup.
startStreamsTipInvalidationListener();
startIndexTipInvalidationListener();
startIndexTipWakeListener();
const server = Bun.serve({
	port: PORT,
	hostname: listenHost,
	fetch: app.fetch,
	// Bun's default `idleTimeout` is 10s. We have legitimate long-tail
	// requests that exceed that:
	//   - BNS print scans against unindexed jsonb (5–20s during backfill)
	//   - `DELETE /api/subgraphs/<name>` waiting for active reindex ops to
	//     drain via `waitForSubgraphOperationsClear` (up to 5s)
	//   - sBTC/streams pagination over dense contract ranges
	// Closing the socket mid-response surfaces as either
	// `socket connection closed unexpectedly` (downstream consumers) or a
	// generic 5xx in the SDK (DELETE finishes server-side but the client
	// already gave up). 90s comfortably covers both cases.
	//
	// 🛑 Don't revert without also lengthening the wait-for-clear timeout in
	// `routes/subgraphs.ts` and tuning streams page sizes. This was silently
	// reverted in commit 9a4c8d35 after first landing in 0650816b — keep it.
	idleTimeout: 90,
});

const stopPlatformJobs = mode === "platform" ? startPlatformJobs() : null;

let stopping = false;
const shutdown = async () => {
	if (stopping) return;
	stopping = true;
	logger.info("Shutting down API service...");

	// Stop taking new requests and let in-flight ones finish before closing the
	// database; closing it first turned every in-flight request (and every 20s
	// long-poll) into a 500 on each deploy. Long-polls are told to answer now,
	// otherwise they would hold stop() open past the container's grace period.
	drainLongPolls();
	await Promise.all([server.stop(), stopPlatformJobs?.()]);
	await stopSubgraphCache();
	await closeDb();
	logger.info("API service stopped");
	process.exit(0);
};

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
