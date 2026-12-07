import { insertFailedRequest } from "@secondlayer/platform/db/queries/api-failed-requests";
import { insertRequestLog } from "@secondlayer/platform/db/queries/api-request-log";
import { getDb } from "@secondlayer/shared/db";
import type { InstanceMode } from "@secondlayer/shared/mode";
import { Hono, type MiddlewareHandler } from "hono";
import { cors } from "hono/cors";
import { ipRateLimit, keysRouter, requireAuth } from "./auth/index.ts";
import { isMcpRequest, markMcpRequest } from "./auth/oauth/audience.ts";
import { createOauthRouter, oauthCors } from "./auth/oauth/routes.ts";
import { RATE_LIMIT_HEADERS } from "./auth/rate-limit-headers.ts";
import { v1InstanceGate } from "./auth/read-plane.ts";
import { instanceTokenAuth } from "./middleware/auth-modes.ts";
import { requireJsonWrites } from "./middleware/csrf.ts";
import { errorEnvelope } from "./middleware/error-envelope.ts";
import { errorHandler } from "./middleware/error.ts";
import { requestLogger } from "./middleware/logging.ts";
import { requestId } from "./middleware/request-id.ts";
import { requestLog } from "./middleware/request-log.ts";
import { sharedWebhookStackGuard } from "./middleware/shared-webhook-stack.ts";
import accountsRouter from "./routes/accounts.ts";
import archiveVerifyRouter from "./routes/archive-verify.ts";
import archiveRouter from "./routes/archive.ts";
import authRouter from "./routes/auth.ts";
import { createBatchRouter } from "./routes/batch.ts";
import webhooksStripeRouter from "./routes/billing-stripe.ts";
import billingRouter from "./routes/billing.ts";
import bitcoinRouter from "./routes/bitcoin.ts";
import chainReadRouter from "./routes/chain-read.ts";
import cliDeviceRouter from "./routes/cli-device.ts";
import contractsRouter from "./routes/contracts.ts";
import feedbackRouter from "./routes/feedback.ts";
import indexRouter from "./routes/index.ts";
import {
	createInstanceCatalogRouter,
	renderLocalConsole,
} from "./routes/instance-catalog.ts";
import internalAccountsCreditsRouter from "./routes/internal-accounts-credits.ts";
import internalFailedRequestsRouter from "./routes/internal-failed-requests.ts";
import internalIntrospectRouter from "./routes/internal-introspect.ts";
import internalMetersRouter from "./routes/internal-meters.ts";
import internalPlanLapseRouter from "./routes/internal-plan-lapse.ts";
import internalSentinelRouter from "./routes/internal-sentinel.ts";
import internalStackStateRouter from "./routes/internal-stack-state.ts";
import internalTenantKeyRouter from "./routes/internal-tenant-key.ts";
import internalWebhookIncidentsRouter from "./routes/internal-webhook-incidents.ts";
import { createMcpRouter } from "./routes/mcp.ts";
import nodeRouter from "./routes/node.ts";
import oauthConsentRouter from "./routes/oauth-consent.ts";
import openApiRouter from "./routes/openapi.ts";
import proofsRouter from "./routes/proofs.ts";
import publicContactRouter from "./routes/public-contact.ts";
import publicCreditsRouter from "./routes/public-credits.ts";
import publicDataRouter from "./routes/public-data.ts";
import publicDocsKeyRouter from "./routes/public-docs-key.ts";
import publicWaitlistRouter from "./routes/public-waitlist.ts";
import sentinelConsentRouter from "./routes/sentinel-consent.ts";
import statusRouter from "./routes/status.ts";
import streamsRouter from "./routes/streams.ts";
import subgraphsRouter from "./routes/subgraphs.ts";
import v1IndexRouter from "./routes/v1-index.ts";
import v1SubgraphsRouter from "./routes/v1-subgraphs.ts";
import v1WebhooksRouter from "./routes/v1-webhooks.ts";
import webhooksRouter from "./routes/webhooks.ts";
import { apiTelemetry } from "./telemetry/api.ts";

/** Routes that run an operator's workload: deploying and executing handler
 *  code, delivering webhooks. Mounted only on a self-hosted (non-platform)
 *  instance; hosted serves them from each account's own stack, routed by
 *  Caddy (`docker/prod/Caddyfile` `@workload`). */
const WORKLOAD_PATHS = [
	"/api/subgraphs",
	"/api/subgraphs/*",
	"/api/webhooks",
	"/api/webhooks/*",
	"/api/node",
	"/api/node/*",
];

const ACCOUNT_PATHS = [
	"/api/accounts",
	"/api/accounts/*",
	"/api/billing",
	"/api/billing/*",
	"/api/auth/logout",
];

export const OPEN_READS_PER_MINUTE = 120;

export const OPEN_READ_PATHS = [
	"/v1",
	"/v1/openapi.json",
	"/v1/index",
	"/v1/streams",
	"/v1/streams/tip",
] as const;

export const OAUTH_READABLE_PATHS = new Set([
	"/api/accounts/me",
	"/api/billing/status",
	"/api/billing/usage",
]);

const PUBLIC_EXPOSE_HEADERS = [
	...RATE_LIMIT_HEADERS,
	"ETag",
	"X-Signature",
	"X-Signature-KeyId",
	// `/v1/proofs/witness`: a browser verifier needs these to check the bytes.
	"X-Block-Height",
	"X-State-Root",
	"X-Request-Id",
];

export function createApiApp(mode: InstanceMode): Hono {
	const app = new Hono();

	const dashboardOrigins = (
		process.env.DASHBOARD_ORIGINS ||
		"https://secondlayer.tools,https://www.secondlayer.tools,https://app.secondlayer.tools,http://localhost:3000"
	)
		.split(",")
		.map((s) => s.trim())
		.filter(Boolean);

	const publicCors = cors({
		origin: "*",
		credentials: false,
		allowMethods: ["GET", "OPTIONS"],
		allowHeaders: ["Authorization", "Content-Type"],
		exposeHeaders: PUBLIC_EXPOSE_HEADERS,
		maxAge: 86400,
	});

	const platformCors = cors({
		origin: dashboardOrigins,
		credentials: true,
		allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
		allowHeaders: ["Authorization", "Content-Type", "X-Provisioner-Secret"],
		exposeHeaders: ["X-Request-Id"],
	});

	// Outermost: request id + error envelope wrap CORS, the gates, auth and
	// every router, including onError / notFound responses.
	app.use("*", requestId());
	app.use(
		"*",
		errorEnvelope({
			mode,
			record:
				mode === "platform"
					? (row) => insertFailedRequest(getDb(), row)
					: undefined,
		}),
	);
	if (mode !== "platform") app.use("*", sharedWebhookStackGuard());
	// Hosted: 7-day log of account-attributed Index/Streams reads. A new
	// account-attributed /v1 read surface must be added here.
	if (mode === "platform") {
		const logRead = requestLog({
			record: (row) => insertRequestLog(getDb(), row),
		});
		app.use("/v1/index/*", logRead);
		app.use("/v1/streams/*", logRead);
		app.use("/v1/bitcoin/*", logRead);
		app.use("/v1/webhooks/*", logRead);
	}
	app.use("/v1/*", publicCors);
	// Self-host: the read plane is open on a loopback bind and needs the
	// instance token past it. Index/Streams/subgraphs enforce this themselves
	// (they also accept first-party service credentials); this closes the
	// remaining /v1 leaves — contracts, the instance catalog, openapi, batch.
	if (mode === "oss") app.use("/v1/*", v1InstanceGate());
	app.use("/health", publicCors);
	app.use("/public/*", publicCors);
	app.use("/api/*", platformCors);
	// CSRF: every write under `/api` must declare `Content-Type:
	// application/json`, which a browser cannot set cross-origin without a
	// preflight the CORS policy above gets to refuse. Mounted on the whole
	// prefix rather than route by route so a new `/api` write is covered the
	// day it is added; `middleware/csrf.ts` exempts the Stripe webhook, which
	// authenticates with a signature over raw bytes. Runs ahead of auth so a
	// mis-shaped write is told what is wrong instead of being told it is
	// unauthorized.
	app.use("/api/*", requireJsonWrites());
	app.use("*", requestLogger);
	app.use("*", apiTelemetry());
	app.onError(errorHandler);
	app.notFound((c) =>
		c.json({ error: "Not Found", code: "NOT_FOUND", path: c.req.path }, 404),
	);

	const resourceAuth: MiddlewareHandler =
		mode === "oss"
			? instanceTokenAuth()
			: requireAuth({
					oauth: (c) =>
						c.req.method === "GET" && OAUTH_READABLE_PATHS.has(c.req.path),
				});

	if (mode === "platform") {
		app.route("/", createOauthRouter());
		// The consent page's answers and the account's connected apps:
		// browser sessions only (keys and app tokens get 403), limited per
		// account inside the router. Every call arrives from the web server,
		// so a per-IP limit there would be one bucket for every user.
		app.route("/api/oauth", oauthConsentRouter);
		app.route("/api/keys", keysRouter);
		app.use("/api/auth/*", ipRateLimit(10, "auth"));
		app.route("/api/auth", authRouter);
		// Own path and limiter: the CLI polls every few seconds, which the
		// 10/min `/api/auth/*` limit would trip.
		app.use("/api/cli/device/*", ipRateLimit(30, "cli-device"));
		app.route("/api/cli/device", cliDeviceRouter);
		app.use("/api/sentinel/*", ipRateLimit(20, "sentinel-consent"));
		app.route("/api/sentinel/consent", sentinelConsentRouter);
		app.route("/api/billing/stripe", webhooksStripeRouter);
		app.use("/api/public/credits/*", ipRateLimit(20, "public-credits"));
		app.route("/api/public/credits", publicCreditsRouter);
		app.use("/api/public/waitlist", ipRateLimit(20, "public-waitlist"));
		app.use(
			"/api/public/waitlist/:list/*",
			ipRateLimit(60, "public-waitlist-read"),
		);
		app.route("/api/public/waitlist", publicWaitlistRouter);
		app.route("/api/public/contact", publicContactRouter);
		app.route("/api/public/docs-key", publicDocsKeyRouter);
		app.route("/api/public/trial-key", publicDocsKeyRouter);
	}

	app.use("/status", resourceAuth);

	if (mode !== "platform") {
		for (const path of WORKLOAD_PATHS) app.use(path, resourceAuth);
		app.route("/api/subgraphs", subgraphsRouter);
		app.route("/api/webhooks", webhooksRouter);
		app.route("/api/node", nodeRouter);
	}

	const optionalResourceAuth: MiddlewareHandler = (c, next) =>
		c.req.header("authorization") ? resourceAuth(c, next) : next();

	if (mode === "platform") {
		for (const path of ACCOUNT_PATHS) app.use(path, resourceAuth);
		app.route("/api/accounts", accountsRouter);
		app.route("/api/billing", billingRouter);
		app.use("/api/archive/*", ipRateLimit(60, "archive"));
		app.use("/api/archive/*", optionalResourceAuth);
		app.route("/api/archive", archiveRouter);
		app.use("/v1/feedback", requireJsonWrites());
		app.use("/v1/feedback", resourceAuth);
		app.route("/v1/feedback", feedbackRouter);
		app.route("/v1/chain-read", chainReadRouter);
		// Own bearer guard (WORKLOAD_HOST_KEY), not the session/instance-token
		// `resourceAuth` the ACCOUNT_PATHS above use — this is a first-party
		// workload host, not an account.
		app.route("/internal/meters", internalMetersRouter);
		app.route("/internal/failed-requests", internalFailedRequestsRouter);
		app.route("/internal/webhook-incidents", internalWebhookIncidentsRouter);
		app.route("/internal/keys/introspect", internalIntrospectRouter);
		app.route("/internal/keys/tenant", internalTenantKeyRouter);
		app.route("/internal/accounts/credits", internalAccountsCreditsRouter);
		app.route("/internal/accounts/plan-lapse", internalPlanLapseRouter);
		app.route("/internal/stack-state", internalStackStateRouter);
		// Sentinel's own guard: SENTINEL_SERVICE_KEY only, never the workload host key.
		app.route("/internal/sentinel", internalSentinelRouter);
	}
	app.route("/", statusRouter);
	app.get("/", (c) =>
		c.json({
			openapi: "/v1/openapi.json",
			docs: "https://secondlayer.tools/docs",
			health: "/health",
		}),
	);
	app.get("/openapi.json", (c) => c.redirect("/v1/openapi.json", 308));
	app.route("/", publicDataRouter);
	if (mode !== "platform") {
		app.route("/v1/instance", createInstanceCatalogRouter());
	}
	if (mode === "oss") {
		app.get("/console", (c) => {
			c.header("X-Frame-Options", "DENY");
			c.header(
				"Content-Security-Policy",
				"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'",
			);
			return c.html(renderLocalConsole());
		});
	}
	if (mode === "platform") {
		const openReads = ipRateLimit(OPEN_READS_PER_MINUTE, "open", {
			failClosed: false,
		});
		for (const path of OPEN_READ_PATHS) app.get(path, openReads);
	}
	app.route("/v1", v1IndexRouter);
	app.route("/v1/openapi.json", openApiRouter);
	app.route("/v1/streams", streamsRouter);
	app.route("/v1/index", indexRouter);
	app.route("/v1/archive", archiveVerifyRouter);
	// Free in every mode: checking a row is never metered.
	app.route("/v1/proofs", proofsRouter);
	app.route("/v1/bitcoin", bitcoinRouter);
	app.route("/v1/webhooks", v1WebhooksRouter);
	// Subgraph reads are self-host only: hosted runs no subgraphs.
	if (mode !== "platform") app.route("/v1/subgraphs", v1SubgraphsRouter);
	app.route("/v1/contracts", contractsRouter);
	app.route(
		"/v1/batch",
		createBatchRouter((path, init, parent) => {
			const item = new Request(
				new URL(path, "http://localhost").toString(),
				init,
			);
			if (isMcpRequest(parent)) markMcpRequest(item);
			return Promise.resolve(app.fetch(item));
		}),
	);
	if (mode === "platform") {
		app.use("/mcp", oauthCors);
		app.use("/mcp", ipRateLimit(60, "mcp"));
		app.route(
			"/mcp",
			createMcpRouter((req) => Promise.resolve(app.fetch(req))),
		);
	}
	return app;
}
