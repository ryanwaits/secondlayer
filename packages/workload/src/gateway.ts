/**
 * The workload host's gateway (Design, step 4): the ONLY thing that ever
 * sees a customer's `sk-sl_*` key. Introspect → resolve the account's
 * tenant stack (provisioning it on the first request) → forward with the
 * stack's own `INSTANCE_TOKEN` swapped in. The customer key never reaches a
 * tenant stack.
 *
 * Routes `/api/webhooks*`, `/api/subgraphs*` and `/v1/subgraphs*`: all three
 * get the same request handling, and the path is forwarded unchanged (there is
 * no path allowlist here; prod's Caddy decides which prefixes reach this host).
 * Reads never provision a tenant; only a write does.
 */

import { logger } from "@secondlayer/shared";
import {
	DEFAULT_CODE_BY_STATUS,
	FEEDBACK_URL,
	type FailedRequestRecord,
	REQUEST_ID_PATTERN,
	augmentErrorBody,
	newRequestId,
	normalizeOrigin,
	redactQuery,
} from "@secondlayer/shared/error-envelope";
import type { StopReason, TenantState } from "./control-db.ts";
import type { FetchLike } from "./fetch-like.ts";
import type { IntrospectClient } from "./introspect-client.ts";
import { classifyBillableRead, createSseBatchCounter } from "./read-meter.ts";

export interface GatewayDeps {
	introspect: IntrospectClient;
	resolveTenant: (accountId: string) => Promise<TenantState | undefined>;
	/** `provisioner.up()` — called fire-and-forget on a `none` tenant so the
	 *  first caller doesn't block on the full provision; they get 503 +
	 *  Retry-After and the tenant is `running` by the time they retry. Takes
	 *  only `accountId` — the customer's presented key is NEVER passed to the
	 *  provisioner (Design fix: the provisioner mints its own dedicated
	 *  `hosted-stack` key via `POST /internal/keys/tenant`). */
	startProvisioning: (accountId: string) => void;
	/** `provisioner.start()` — called fire-and-forget on a `stopped` tenant
	 *  whose introspect result just came back `creditsOk: true` (review fix
	 *  3b: a topped-up account must not stay 402'd waiting for the next
	 *  5-minute poll). The caller still gets 503 + Retry-After on THIS
	 *  request; the stack is usually up well before the retry. */
	startTenant: (accountId: string) => void;
	stopReason: (accountId: string) => Promise<StopReason | null>;
	tenantUpstream: (
		accountId: string,
	) => Promise<{ baseUrl: string; instanceToken: string }>;
	onSubgraphDeployed?: (accountId: string) => void;
	fetchImpl?: FetchLike;
	sleep?: (ms: number) => Promise<void>;
	rateLimit?: RateLimiter;
	/** Git sha this process started from, served at `/healthz` so the
	 *  self-upgrade script can confirm a restart landed. Read once at boot;
	 *  `null`/unset when unknown. */
	sha?: string | null;
	/** True while a tenant upgrade round is running; served at `/healthz` so
	 *  the self-upgrade script restarts the service between rounds. */
	isBusy?: () => boolean;
	/** Record one failed request for the account (feedback evidence).
	 *  Fire-and-forget; must never throw or block. */
	recordFailure?: (row: FailedRequestRecord) => void;
	/** The one shared testnet webhook stack's account. Unset: every
	 *  `/testnet/*` path is a 404. */
	testnetAccountId?: string;
	/** The one shared mainnet webhook stack's account. Set: every
	 *  `/api/webhooks*` request goes to it, scoped to the caller's account.
	 *  Unset: webhooks stay on each account's own stack. */
	mainnetWebhookAccountId?: string;
	sharedSubgraphAccountId?: string;
	hasDedicatedSubgraphs?: (accountId: string) => Promise<boolean>;
	/** Count `n` billable hosted subgraph reads for an account key
	 *  (`read-meter.ts`). Fire-and-forget; never throws. */
	countRead?: (accountId: string, apiKeyId: string | null, n: number) => void;
	now?: () => number;
}

function isWebhookPath(pathname: string): boolean {
	return pathname === "/api/webhooks" || pathname.startsWith("/api/webhooks/");
}

function isSubgraphPath(pathname: string): boolean {
	return (
		pathname === "/api/subgraphs" ||
		pathname.startsWith("/api/subgraphs/") ||
		pathname === "/v1/subgraphs" ||
		pathname.startsWith("/v1/subgraphs/")
	);
}

function isTestnetWebhookPath(pathname: string): boolean {
	return (
		pathname.startsWith("/testnet/") &&
		isWebhookPath(pathname.slice("/testnet".length))
	);
}

function sharedStackFor(
	deps: GatewayDeps,
	pathname: string,
): string | undefined {
	if (isTestnetWebhookPath(pathname)) return deps.testnetAccountId;
	if (isWebhookPath(pathname)) return deps.mainnetWebhookAccountId;
	return undefined;
}

const ACCOUNT_SCOPE_HEADER = "x-secondlayer-account-id";
const ACCOUNT_TIER_HEADER = "x-secondlayer-account-tier";
export const ACCOUNT_PLAN_HEADER = "x-secondlayer-account-plan";
export const PLACEMENT_HEADER = "x-secondlayer-placement";

function wantsDedicatedPlacement(req: Request, url: URL): boolean {
	return (
		url.searchParams.get("placement")?.trim().toLowerCase() === "dedicated" ||
		req.headers.get(PLACEMENT_HEADER)?.trim().toLowerCase() === "dedicated"
	);
}

export interface RateLimitDecision {
	allowed: boolean;
	retryAfterSeconds?: number;
}

export type RateLimiter = (
	accountId: string,
	bucket: string,
	readsPerMin?: number,
) => RateLimitDecision;

function bearerToken(header: string | null): string | null {
	if (!header?.startsWith("Bearer ")) return null;
	const raw = header.slice(7).trim();
	return raw.length > 0 ? raw : null;
}

export function classifyRequest(
	method: string,
	pathname: string,
): "write" | "test" | "replay" | "read" {
	if (/\/test\b/.test(pathname)) return "test";
	if (/\/replay\b/.test(pathname)) return "replay";
	if (method === "GET" || method === "HEAD") return "read";
	return "write";
}

const PROVISIONING_RETRY_AFTER_SECONDS = 30;

const MCP_PROOF_HEADER = "x-secondlayer-mcp-proof";

const UPSTREAM_RETRY_FIRST_DELAY_MS = 250;
const UPSTREAM_RETRY_MAX_DELAY_MS = 1000;
const UPSTREAM_RETRY_BUDGET_MS = 10_000;

export async function handleGatewayRequest(
	deps: GatewayDeps,
	req: Request,
): Promise<Response> {
	const incoming = req.headers.get("x-request-id");
	const requestId =
		incoming && REQUEST_ID_PATTERN.test(incoming) ? incoming : newRequestId();
	const ctx: { accountId?: string } = {};
	const res = await route(deps, req, requestId, ctx);
	return finalize(deps, req, res, requestId, ctx.accountId);
}

const MAX_REWRITE_BYTES = 65536;

const STRIPPED_RESPONSE_HEADERS = [
	"set-cookie",
	"connection",
	"keep-alive",
	"transfer-encoding",
	"te",
	"trailer",
	"upgrade",
	"proxy-authenticate",
	"proxy-authorization",
] as const;

function isSubgraphsCorsPath(pathname: string): boolean {
	return pathname === "/v1/subgraphs" || pathname.startsWith("/v1/subgraphs/");
}

export function matchesAllowedSubgraph(
	pathname: string,
	allowed: string,
): boolean {
	if (
		pathname.includes("..") ||
		pathname.includes("\\") ||
		/%2f/i.test(pathname) ||
		/%5c/i.test(pathname)
	) {
		return false;
	}
	let decoded: string;
	try {
		decoded = decodeURIComponent(pathname);
	} catch {
		return false;
	}
	if (decoded.includes("..") || decoded.includes("\\")) {
		return false;
	}
	const exact = `/v1/subgraphs/${allowed}`;
	const prefix = `${exact}/`;
	return (
		(pathname === exact || pathname.startsWith(prefix)) &&
		(decoded === exact || decoded.startsWith(prefix))
	);
}

async function finalize(
	deps: GatewayDeps,
	req: Request,
	res: Response,
	requestId: string,
	accountId: string | undefined,
): Promise<Response> {
	const headers = new Headers(res.headers);
	headers.set("x-request-id", requestId);
	const reqUrl = new URL(req.url);
	if (isSubgraphsCorsPath(reqUrl.pathname)) {
		headers.set("Access-Control-Allow-Origin", "*");
		headers.set(
			"Access-Control-Expose-Headers",
			"X-Stack-State, X-Request-Id, ETag",
		);
	}
	const status = res.status;
	if (status < 400) return new Response(res.body, { status, headers });

	let code = DEFAULT_CODE_BY_STATUS[status] ?? "HTTP_ERROR";
	let message = "";
	let outBody: string | ReadableStream<Uint8Array> | null = res.body;
	const length = Number(headers.get("content-length") ?? Number.NaN);
	if (
		headers.get("content-type")?.includes("application/json") &&
		(Number.isNaN(length) || length <= MAX_REWRITE_BYTES)
	) {
		const text = await res.text();
		outBody = text;
		try {
			const augmented = augmentErrorBody(JSON.parse(text), {
				status,
				requestId,
				feedbackUrl: FEEDBACK_URL.platform,
				overrideFeedback: true,
			});
			if (augmented) {
				outBody = JSON.stringify(augmented);
				code = String(augmented.code);
				message = String(augmented.error ?? "").slice(0, 200);
				headers.delete("content-length");
			}
		} catch {}
	}

	// A rate limit or an asleep stack is not a failed request.
	if (accountId && status !== 429 && code !== ASLEEP_CODE) {
		const url = new URL(req.url);
		try {
			deps.recordFailure?.({
				request_id: requestId,
				account_id: accountId,
				method: req.method,
				path: url.pathname,
				status,
				code,
				message,
				query: redactQuery(url.searchParams),
				origin: normalizeOrigin(req.headers.get("x-sl-origin") ?? undefined),
			});
		} catch {}
	}
	return new Response(outBody, { status, headers });
}

async function route(
	deps: GatewayDeps,
	req: Request,
	requestId: string,
	ctx: { accountId?: string },
): Promise<Response> {
	const url = new URL(req.url);
	if (url.pathname === "/healthz") {
		return Response.json({
			status: "ok",
			sha: deps.sha ?? null,
			busy: deps.isBusy?.() ?? false,
		});
	}
	if (req.method === "OPTIONS" && isSubgraphsCorsPath(url.pathname)) {
		return new Response(null, {
			status: 204,
			headers: {
				"Access-Control-Allow-Origin": "*",
				"Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
				"Access-Control-Allow-Headers":
					"Authorization, Cache-Control, If-None-Match",
				"Access-Control-Max-Age": "86400",
			},
		});
	}
	const presentedKey = bearerToken(req.headers.get("authorization"));
	if (!presentedKey) {
		return Response.json(
			{
				error: "missing_api_key",
				hint: "Send Authorization: Bearer sk-sl_...",
			},
			{ status: 401 },
		);
	}

	const bucket = classifyRequest(req.method, url.pathname);
	const introspected = await deps.introspect.resolve(presentedKey, {
		write: bucket !== "read",
		mcpProof: req.headers.get(MCP_PROOF_HEADER),
	});
	if (!introspected.ok) {
		if (introspected.docsKey) {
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
		return Response.json({ error: "invalid_api_key" }, { status: 401 });
	}

	ctx.accountId = introspected.accountId;

	if (introspected.allowedSubgraph != null) {
		if (
			(req.method !== "GET" && req.method !== "HEAD") ||
			!matchesAllowedSubgraph(url.pathname, introspected.allowedSubgraph)
		) {
			return Response.json(
				{
					error: "key_scope_denied",
					message: `This key can only read /v1/subgraphs/${introspected.allowedSubgraph}/*.`,
					allowed_subgraph: introspected.allowedSubgraph,
				},
				{ status: 403 },
			);
		}
	}

	if (introspected.readOnly && req.method !== "GET" && req.method !== "HEAD") {
		return Response.json(
			{
				error: "read_only_credential",
				code: "READ_ONLY_CREDENTIAL",
				message:
					"The hosted MCP only reads subgraphs and webhooks. Use an account key to change them.",
			},
			{ status: 403 },
		);
	}

	if (bucket !== "read" && !introspected.canWrite) {
		return Response.json(
			{
				error: "key_scope_denied",
				message:
					"This key is read-only. Use a builder or admin key to change subgraphs or webhooks.",
				required_scope: "write",
			},
			{ status: 403 },
		);
	}

	const decision = deps.rateLimit?.(
		introspected.accountId,
		bucket,
		introspected.readsPerMin,
	);
	if (decision && !decision.allowed) {
		const res = Response.json({ error: "rate_limited" }, { status: 429 });
		if (decision.retryAfterSeconds !== undefined) {
			res.headers.set("Retry-After", String(decision.retryAfterSeconds));
		}
		return res;
	}

	// Webhooks run on shared stacks owned by internal accounts: testnet's is
	// free, mainnet's (once configured) bills each caller. Auth and rate limits
	// above stay the customer's; state, provisioning and upstream are the
	// stack's.
	const testnetPath = isTestnetWebhookPath(url.pathname);
	if (
		url.pathname.startsWith("/testnet/") &&
		(!testnetPath || !deps.testnetAccountId)
	) {
		return Response.json({ error: "not_found" }, { status: 404 });
	}
	let sharedStackAccountId = sharedStackFor(deps, url.pathname);
	let isSharedSubgraph = false;
	if (
		!sharedStackAccountId &&
		deps.sharedSubgraphAccountId &&
		isSubgraphPath(url.pathname) &&
		!wantsDedicatedPlacement(req, url)
	) {
		const dedicated =
			(await deps.hasDedicatedSubgraphs?.(introspected.accountId)) ?? false;
		if (!dedicated) {
			sharedStackAccountId = deps.sharedSubgraphAccountId;
			isSharedSubgraph = true;
		}
	}
	const stackAccountId = sharedStackAccountId ?? introspected.accountId;

	const state = await deps.resolveTenant(stackAccountId);
	// A read against an account with no tenant yet must not provision one —
	// opening the dashboard's webhooks or subgraphs page shouldn't start a
	// billed service. Only a write (create/update/delete/pause/deploy/...)
	// provisions. It also runs before the credits gate, so a new account with
	// no credits sees an empty dashboard, not a top-up wall.
	if (state === undefined && bucket === "read" && !sharedStackAccountId) {
		return emptyRead(url.pathname);
	}
	// A destroyed account's tombstone: its keys are dead whatever its balance,
	// so this answers before the credits gate and for reads and writes alike.
	if (state === "destroyed") {
		return Response.json({ error: "invalid_api_key" }, { status: 401 });
	}
	const allowZeroCreditsOnSharedSubgraph =
		isSharedSubgraph &&
		introspected.creditsStopReason !== "cap" &&
		introspected.creditsStopReason !== "key_cap";
	if (
		!testnetPath &&
		!introspected.creditsOk &&
		!allowZeroCreditsOnSharedSubgraph
	) {
		return Response.json(
			introspected.creditsStopReason === "key_cap"
				? {
						error: "key_spend_cap_reached",
						message:
							"This key reached its monthly spend cap. Raise it at https://www.secondlayer.tools/account/keys. Other keys on the account keep working.",
					}
				: introspected.creditsStopReason === "cap"
					? {
							error: "spend_cap_reached",
							message:
								"You reached your monthly spend cap. Raise it at https://www.secondlayer.tools/account/credits#cap.",
							top_up_url: "https://www.secondlayer.tools/account/credits#cap",
						}
					: {
							error: "insufficient_credits",
							hint: "Add usage credits to resume your hosted stack.",
							top_up_url: "https://www.secondlayer.tools/account/credits",
						},
			{ status: 402 },
		);
	}

	if (state === undefined) {
		deps.startProvisioning(stackAccountId);
		return withRetryAfter(
			Response.json(
				{
					error: "provisioning",
					retry_after: PROVISIONING_RETRY_AFTER_SECONDS,
				},
				{ status: 503 },
			),
			PROVISIONING_RETRY_AFTER_SECONDS,
		);
	}
	const noWake = introspected.readOnly || introspected.allowedSubgraph != null;
	if (state === "provisioning") {
		// Idempotent: `up()` ignores an account it is already provisioning, and
		// retries a row a failure or restart left behind.
		if (!noWake) deps.startProvisioning(stackAccountId);
		return withRetryAfter(
			Response.json(
				{
					error: "provisioning",
					retry_after: PROVISIONING_RETRY_AFTER_SECONDS,
				},
				{ status: 503 },
			),
			PROVISIONING_RETRY_AFTER_SECONDS,
		);
	}
	if (state === "stopped" && noWake) {
		return (await deps.stopReason(stackAccountId)) === "idle"
			? asleepRead(url.pathname, READ_ONLY_ASLEEP_MESSAGE)
			: asleepResponse(READ_ONLY_ASLEEP_MESSAGE);
	}
	if (
		state === "stopped" &&
		bucket === "read" &&
		!sharedStackAccountId &&
		!url.searchParams.has("wake") &&
		(await deps.stopReason(stackAccountId)) === "idle"
	) {
		return asleepRead(url.pathname, ASLEEP_MESSAGE);
	}
	if (state === "stopped") {
		// Review fix 3b: introspect already confirmed creditsOk (checked
		// above) — a stopped tenant whose balance is fine just hasn't been
		// restarted by the 5-minute poll yet. Kick it in the background and
		// tell the caller to retry, instead of 402'ing a topped-up account.
		deps.startTenant(stackAccountId);
		return withRetryAfter(
			Response.json(
				{
					error: "starting",
					retry_after: PROVISIONING_RETRY_AFTER_SECONDS,
				},
				{ status: 503 },
			),
			PROVISIONING_RETRY_AFTER_SECONDS,
		);
	}

	const upstream = await deps.tenantUpstream(stackAccountId);
	const forwardPath = testnetPath
		? url.pathname.slice("/testnet".length)
		: url.pathname;
	const forwardUrl = new URL(forwardPath + url.search, upstream.baseUrl);
	if (
		!forwardPath.startsWith("/") ||
		forwardPath.startsWith("//") ||
		forwardUrl.origin !== new URL(upstream.baseUrl).origin
	) {
		logger.warn("workload.gateway.invalid_forward_url", {
			accountId: introspected.accountId,
			requestId,
			path: url.pathname,
		});
		return Response.json({ error: "invalid_path" }, { status: 400 });
	}
	const doFetch = deps.fetchImpl ?? fetch;

	const forwardHeaders = new Headers(req.headers);
	// The customer's key never reaches the stack — swap it for that stack's
	// own INSTANCE_TOKEN (Design, step 4).
	forwardHeaders.set("authorization", `Bearer ${upstream.instanceToken}`);
	forwardHeaders.delete("host");
	forwardHeaders.delete(MCP_PROOF_HEADER);
	// Shared stacks scope by these headers, so a caller can never supply them:
	// drop them everywhere, then set them from the introspected key.
	forwardHeaders.delete(ACCOUNT_SCOPE_HEADER);
	forwardHeaders.delete(ACCOUNT_TIER_HEADER);
	forwardHeaders.delete(ACCOUNT_PLAN_HEADER);
	forwardHeaders.delete(PLACEMENT_HEADER);
	if (sharedStackAccountId) {
		forwardHeaders.set(ACCOUNT_SCOPE_HEADER, introspected.accountId);
		forwardHeaders.set(ACCOUNT_TIER_HEADER, introspected.accountTier);
	}
	forwardHeaders.set(ACCOUNT_PLAN_HEADER, introspected.accountPlan);
	forwardHeaders.set("x-request-id", requestId);

	const isRead = req.method === "GET" || req.method === "HEAD";
	const sleep = deps.sleep ?? ((ms: number) => Bun.sleep(ms));
	let attempts = 0;
	try {
		let upstreamRes: Response;
		// A tenant upgrade swaps the stack's single API container for a few
		// seconds (connection refused). Reads wait it out instead of failing;
		// writes are never retried (the body may be consumed, and they are not
		// idempotent).
		for (let slept = 0; ; ) {
			attempts++;
			try {
				upstreamRes = await doFetch(forwardUrl.toString(), {
					method: req.method,
					headers: forwardHeaders,
					body: isRead ? undefined : req.body,
					duplex: req.body ? "half" : undefined,
				});
				break;
			} catch (err) {
				if (!isRead || slept >= UPSTREAM_RETRY_BUDGET_MS) throw err;
				const delay = Math.min(
					UPSTREAM_RETRY_MAX_DELAY_MS,
					UPSTREAM_RETRY_FIRST_DELAY_MS * 2 ** (attempts - 1),
					UPSTREAM_RETRY_BUDGET_MS - slept,
				);
				await sleep(delay);
				slept += delay;
			}
		}
		if (
			upstreamRes.ok &&
			!isSharedSubgraph &&
			req.method === "POST" &&
			url.pathname.replace(/\/+$/, "") === "/api/subgraphs"
		) {
			deps.onSubgraphDeployed?.(introspected.accountId);
		}
		const responseHeaders = new Headers(upstreamRes.headers);
		for (const name of STRIPPED_RESPONSE_HEADERS) {
			responseHeaders.delete(name);
		}
		return new Response(
			countedBody(upstreamRes, deps, introspected, req.method, url.pathname),
			{
				status: upstreamRes.status,
				headers: responseHeaders,
			},
		);
	} catch (err) {
		logger.error("workload.gateway.upstream_error", {
			accountId: introspected.accountId,
			requestId,
			attempts,
			error: err instanceof Error ? err.message : String(err),
		});
		return Response.json({ error: "upstream_unavailable" }, { status: 502 });
	}
}

/**
 * Counts a hosted subgraph table read for billing and returns the body to
 * relay. Counts only a 2xx answered to a request made with an account key
 * (`apiKeyId` non-null: a dashboard session is free); the path is the
 * original one the customer asked for. A single read counts now; a stream
 * body passes through a counter and bills each batch it delivers, bytes
 * untouched. Metering can never break a read.
 */
function countedBody(
	upstreamRes: Response,
	deps: GatewayDeps,
	introspected: {
		accountId: string;
		apiKeyId: string | null;
		meterReads: boolean;
	},
	method: string,
	pathname: string,
): ReadableStream<Uint8Array> | null {
	const { countRead } = deps;
	const { accountId, apiKeyId, meterReads } = introspected;
	if (!upstreamRes.ok || !meterReads || !countRead) {
		return upstreamRes.body;
	}
	const kind = classifyBillableRead(method, pathname);
	const count = (n: number) => {
		try {
			countRead(accountId, apiKeyId, n);
		} catch (err) {
			logger.error("workload.gateway.count_read_failed", {
				accountId,
				error: err instanceof Error ? err.message : String(err),
			});
		}
	};
	if (kind === "read") {
		count(1);
		return upstreamRes.body;
	}
	if (kind === "stream" && upstreamRes.body) {
		const batches = createSseBatchCounter({ now: deps.now ?? Date.now });
		return upstreamRes.body.pipeThrough(
			new TransformStream<Uint8Array, Uint8Array>({
				transform(chunk, controller) {
					const n = batches.push(chunk);
					if (n > 0) count(n);
					controller.enqueue(chunk);
				},
			}),
		);
	}
	return upstreamRes.body;
}

const LIST_PATHS = new Set([
	"/api/webhooks",
	"/api/subgraphs",
	"/v1/subgraphs",
]);

function emptyRead(pathname: string): Response {
	if (LIST_PATHS.has(pathname.replace(/\/+$/, ""))) {
		return Response.json({ data: [] }, { status: 200 });
	}
	const isSubgraph =
		pathname.startsWith("/api/subgraphs") ||
		pathname.startsWith("/v1/subgraphs");
	return Response.json(
		{ error: isSubgraph ? "Subgraph not found" : "Webhook not found" },
		{ status: 404 },
	);
}

/** A read against an idle-stopped stack. Opening the dashboard must not
 *  restart a billed stack that nothing is using: idle means no subgraphs and
 *  no active webhooks, so subgraph reads answer as if empty, and the rest
 *  answer 503 `asleep` with no Retry-After. A write, or a read with `?wake`,
 *  starts it. */
function asleepRead(pathname: string, message: string): Response {
	const normalized = pathname.replace(/\/+$/, "");
	if (
		(normalized === "/api/subgraphs" || normalized === "/v1/subgraphs") &&
		LIST_PATHS.has(normalized)
	) {
		return Response.json(
			{ data: [] },
			{ status: 200, headers: { [STACK_STATE_HEADER]: "stopped" } },
		);
	}
	return asleepResponse(message);
}

function asleepResponse(message: string): Response {
	return Response.json(
		{
			error: "asleep",
			code: ASLEEP_CODE,
			stack_state: "stopped",
			message,
		},
		{ status: 503, headers: { [STACK_STATE_HEADER]: "stopped" } },
	);
}

const STACK_STATE_HEADER = "X-Stack-State";
const ASLEEP_CODE = "STACK_ASLEEP";

const ASLEEP_MESSAGE =
	"This stack stopped because nothing uses it, and reads don't restart it because a running stack bills. To start it, add wake=1 to this read or send any write.";

const READ_ONLY_ASLEEP_MESSAGE =
	"This stack is stopped, and hosted MCP reads never start it because a running stack bills. To start it, send any write or a read with wake=1 using an account key.";

function withRetryAfter(res: Response, seconds: number): Response {
	res.headers.set("Retry-After", String(seconds));
	return res;
}
