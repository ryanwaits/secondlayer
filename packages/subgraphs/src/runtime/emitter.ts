import { randomUUID } from "node:crypto";
import { lookup as dnsLookup } from "node:dns/promises";
import {
	type Database,
	type OutboxStatus,
	type Webhook,
	type WebhookOutbox,
	describeDbUrl,
	getTargetDb,
} from "@secondlayer/shared/db";
import { finalizeReplays } from "@secondlayer/shared/db/queries/webhook-replays";
import {
	getWebhookSigningSecret,
	outboxMachine,
} from "@secondlayer/shared/db/queries/webhooks";
import { casTransition } from "@secondlayer/shared/db/transition";
import { logger } from "@secondlayer/shared/logger";
import { isSharedWebhookStack } from "@secondlayer/shared/mode";
import { listen, targetListenerUrl } from "@secondlayer/shared/queue/listener";
import {
	type WebhookTestResult,
	webhookTimeoutMsCeiling,
} from "@secondlayer/shared/schemas/webhooks";
import { type Kysely, sql } from "kysely";
import { type AccountGate, accountGate } from "./account-gate.ts";
import { buildForFormat } from "./formats/index.ts";
import { recordDelivery } from "./meter-socket.ts";
import { refreshReceiverCerts } from "./receiver-cert.ts";

const BATCH_SIZE = 50;
const LIVE_SHARE = 0.9;
const BACKOFF_SECONDS = [30, 120, 600, 3600, 21600, 86400, 259200];
const CIRCUIT_THRESHOLD = 20;
const HELD_RETRY_MS = 60_000;
const DEFAULT_MAX_SUB_QUEUE_DEPTH = 200;
const DEFAULT_MAX_BUFFERED_ROWS = 1_000;
/**
 * When a batch is claimed the outbox row's `next_attempt_at` is pushed
 * `LOCK_WINDOW_MS` into the future. Any crash between claim + settle
 * leaves the row re-claimable after this window expires — the SSOT for
 * double-dispatch prevention.
 *
 * Must exceed the maximum possible in-flight delivery time so a slow-but-alive
 * receiver's row is never re-claimed mid-delivery (duplicate dispatch). Derived
 * from the configurable timeout ceiling (`WEBHOOK_TIMEOUT_MS_CEILING`, default
 * 300_000ms — see `webhookTimeoutMsCeiling` in shared/schemas/webhooks.ts) so a
 * raised ceiling can never create a delivery window shorter than a webhook's
 * own timeout.
 */
export const MAX_WEBHOOK_TIMEOUT_MS: number = webhookTimeoutMsCeiling();
export const LOCK_WINDOW_MS: number = MAX_WEBHOOK_TIMEOUT_MS + 60_000;

/** A sub's persistent delivery queue + in-flight counter. Lives for as long
 *  as the sub has (or recently had) work — see `enqueueForSub`/`pumpSub`.
 *  `sub` is refreshed on every enqueue so a status/concurrency change (a
 *  pause, a resume, a config edit) is picked up by the next batch of rows
 *  without waiting for anything to expire. */
interface SubQueue {
	sub: Webhook;
	queue: WebhookOutbox[];
	inFlight: number;
	repumpAt: number | null;
}

interface RunningState {
	running: boolean;
	/** Per-webhook queue + concurrency counter — see `SubQueue`. Replaces a
	 *  bare in-flight counter so dispatch can be decoupled from the claim
	 *  transaction (see `claimAndDispatchOnce`): claiming a batch no longer
	 *  waits for a sub's HTTP calls to finish before the NEXT claim can run,
	 *  it just hands rows to that sub's queue and returns. */
	subQueues: Map<string, SubQueue>;
	claimInFlight: boolean;
	/** Set when a wake (NOTIFY) arrives while a claim cycle is already
	 *  running. The in-flight cycle checks this before releasing the lock —
	 *  see `claimAndDrain`'s "drain-loop" pass — so rows that land mid-drain
	 *  aren't stranded until an unrelated future wake or the safety poll. */
	claimPending: boolean;
	/** The promise of whichever `claimAndDrain` call currently owns
	 *  `claimInFlight` (assigned by that call itself, before its first
	 *  `await`, so there is no race with a concurrent caller that just sets
	 *  `claimPending` and returns). `stopEmitter`'s clean-stop path awaits
	 *  this so shutdown doesn't race a claim pass that's mid-dispatch. */
	currentClaim: Promise<number> | null;
	/** Every `runOne` promise currently dispatching, added by `pumpSub` at
	 *  start and removed on settle. `stopEmitter` awaits this set (bounded)
	 *  so it never reports "stopped" while a delivery is still mid-flight. */
	inFlightRuns: Set<Promise<void>>;
	emitterId: string;
	/** Global cap on rows buffered in memory across every sub's queue. */
	maxBufferedRows: number;
	/** Explicit per-sub queue cap; derived from the sub's concurrency when unset. */
	maxSubQueueDepth: number | undefined;
	/** True while a cap held back claims, so a draining queue wakes a refill claim. */
	backpressureActive: boolean;
}

function subQueueCap(sub: Webhook, state: RunningState): number {
	return (
		state.maxSubQueueDepth ??
		Math.max((sub.concurrency || 4) * 8, DEFAULT_MAX_SUB_QUEUE_DEPTH)
	);
}

function totalBuffered(state: RunningState): number {
	let total = 0;
	for (const sq of state.subQueues.values()) total += sq.queue.length;
	return total;
}

function saturatedSubIds(state: RunningState): string[] {
	const ids: string[] = [];
	for (const [id, sq] of state.subQueues) {
		if (sq.queue.length >= subQueueCap(sq.sub, state)) ids.push(id);
	}
	return ids;
}

function shouldRefill(state: RunningState, sq: SubQueue): boolean {
	if (!state.backpressureActive) return false;
	return (
		sq.queue.length <= Math.floor(subQueueCap(sq.sub, state) / 2) ||
		totalBuffered(state) <= Math.floor(state.maxBufferedRows / 2)
	);
}

function triggerRefill(db: Kysely<Database>, state: RunningState): void {
	void claimAndDrain(db, state, state.emitterId, "refill").catch((err) =>
		logger.error("[emitter] refill claim failed", {
			error: err instanceof Error ? err.message : String(err),
		}),
	);
}

function nextDelaySeconds(attempt: number): number {
	// biome-ignore lint/style/noNonNullAssertion: value is non-null after preceding check or by construction; TS narrowing limitation
	return BACKOFF_SECONDS[Math.min(attempt, BACKOFF_SECONDS.length - 1)]!;
}

const PRIVATE_V4_PATTERNS = [
	/^127\./,
	/^10\./,
	/^172\.(1[6-9]|2\d|3[01])\./,
	/^192\.168\./,
	/^169\.254\./,
	/^0\./,
	/^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./,
	/^198\.(1[89])\./,
	/^(22[4-9]|23[0-9])\./,
	/^(24[0-9]|25[0-5])\./,
];

function isPrivateV4(address: string): boolean {
	for (const p of PRIVATE_V4_PATTERNS) if (p.test(address)) return true;
	return false;
}

function v4FromGroups(hi: number, lo: number): string {
	return `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
}

function parseIpv6Groups(address: string): number[] | null {
	let text = address;
	const zone = text.indexOf("%");
	if (zone !== -1) text = text.slice(0, zone);

	const dotted = text.match(/^(.*:)(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
	if (dotted) {
		const octets = [dotted[2], dotted[3], dotted[4], dotted[5]].map((o) =>
			Number.parseInt(o as string, 10),
		);
		if (octets.some((o) => o > 255)) return null;
		const [a, b, c, d] = octets as [number, number, number, number];
		text = `${dotted[1]}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
	}

	const halves = text.split("::");
	if (halves.length > 2) return null;
	const parse = (part: string): number[] | null => {
		if (part === "") return [];
		const groups: number[] = [];
		for (const g of part.split(":")) {
			if (!/^[0-9a-f]{1,4}$/.test(g)) return null;
			groups.push(Number.parseInt(g, 16));
		}
		return groups;
	};

	const head = parse(halves[0] as string);
	if (!head) return null;
	if (halves.length === 1) return head.length === 8 ? head : null;
	const tail = parse(halves[1] as string);
	if (!tail) return null;
	const fill = 8 - head.length - tail.length;
	if (fill < 1) return null;
	return [...head, ...new Array<number>(fill).fill(0), ...tail];
}

function isPrivateIp(address: string): boolean {
	const host = address.toLowerCase();

	if (!host.includes(":")) return host === "0.0.0.0" || isPrivateV4(host);

	const g = parseIpv6Groups(host);
	if (!g) return true;
	const [g0, g1, g2, g3, g4, g5, g6, g7] = g as [
		number,
		number,
		number,
		number,
		number,
		number,
		number,
		number,
	];

	if ((g0 & 0xfe00) === 0xfc00) return true;
	if ((g0 & 0xffc0) === 0xfe80) return true;
	if ((g0 & 0xff00) === 0xff00) return true;
	if (g0 === 0x0100 && g1 === 0 && g2 === 0 && g3 === 0) return true;
	if (g0 === 0x0064 && g1 === 0xff9b && g2 === 0x0001) return true;
	if (
		g0 === 0x0064 &&
		g1 === 0xff9b &&
		g2 === 0 &&
		g3 === 0 &&
		g4 === 0 &&
		g5 === 0
	) {
		return isPrivateV4(v4FromGroups(g6, g7));
	}
	if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0) {
		if (g5 === 0xffff) return isPrivateV4(v4FromGroups(g6, g7));
		if (g5 === 0) return true;
	}
	if (
		g0 === 0 &&
		g1 === 0 &&
		g2 === 0 &&
		g3 === 0 &&
		g4 === 0xffff &&
		g5 === 0
	) {
		return isPrivateV4(v4FromGroups(g6, g7));
	}
	if (g0 === 0x2002) return isPrivateV4(v4FromGroups(g1, g2));
	return false;
}

/**
 * Reject hostnames spelled as private IPs (cheap, synchronous, no I/O — a
 * fast-fail pre-filter). DNS-level rebinding (hostname that *resolves* to a
 * private IP at egress time) is NOT caught here — see `checkEgressAllowed`,
 * which resolves DNS and validates every returned address.
 */
export function isPrivateEgress(url: string): boolean {
	let parsed: URL;
	try {
		parsed = new URL(url);
	} catch {
		return true;
	}
	if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
		return true;
	}

	const raw = parsed.hostname.toLowerCase();
	const bracketed = raw.startsWith("[") && raw.endsWith("]");
	const host = (bracketed ? raw.slice(1, -1) : raw).replace(/\.+$/, "");

	if (
		host.length === 0 ||
		host === "localhost" ||
		host.endsWith(".localhost")
	) {
		return true;
	}
	return isPrivateIp(host);
}

const RECEIVER_CERT_INTERVAL_MS = 30 * 60_000;

export function allowPrivateEgress(): boolean {
	return process.env.SECONDLAYER_ALLOW_PRIVATE_EGRESS === "true";
}

interface ResolvedAddress {
	address: string;
	family: number;
}

type DnsLookupFn = (hostname: string) => Promise<ResolvedAddress[]>;

async function defaultDnsLookup(hostname: string): Promise<ResolvedAddress[]> {
	return dnsLookup(hostname, { all: true });
}

let dnsLookupImpl: DnsLookupFn = defaultDnsLookup;

/**
 * Test-only seam: inject a fake DNS resolver so tests can simulate a hostname
 * resolving to a private/metadata IP without depending on real DNS or
 * network access. Pass `null` to restore the real `dns.lookup`-backed
 * resolver. Production code never calls this — only `ssrf.test.ts` does.
 */
export function __setDnsLookupForTest(fn: DnsLookupFn | null): void {
	dnsLookupImpl = fn ?? defaultDnsLookup;
}

const ALLOW_HINT = "(set SECONDLAYER_ALLOW_PRIVATE_EGRESS=true to allow)";

/**
 * Synchronous, DNS-free write-time check for webhook URLs: refuses literal
 * private addresses and single-label internal hostnames. Returns a refusal
 * message or `null`. Delivery-time DNS and redirect checks stay in
 * `checkEgressAllowed`.
 */
export function checkWebhookUrlSyntaxEgress(url: string): string | null {
	if (allowPrivateEgress()) return null;
	if (isPrivateEgress(url)) {
		return `refused private egress: literal address ${ALLOW_HINT}`;
	}
	const hostname = new URL(url).hostname;
	if (!hostname.startsWith("[") && !hostname.includes(".")) {
		return `refused private egress: internal hostname ${ALLOW_HINT}`;
	}
	return null;
}

/**
 * Full egress check: literal fast-fail, then resolve DNS and reject if *any*
 * returned address (not just the first) is private/loopback/link-local —
 * a single private answer among several is enough for an attacker to abuse.
 *
 * Residual TOCTOU: this resolves-and-validates *immediately before* `fetch()`
 * but does not pin the actual connection to the validated address. True
 * pinning (resolve once, connect to that literal IP, keep the original `Host`
 * header/SNI) was attempted per plan f053 via a custom undici `Agent` with
 * `connect.lookup` passed as `fetch()`'s `dispatcher` — the standard Node
 * ecosystem pattern for this. Empirically, under Bun 1.3.10, that hook was
 * silently never invoked (confirmed with a throwaway smoke test hitting a
 * real local HTTP server: `lookupCalled` stayed `false` and the connection
 * failed even though the dispatcher was passed) — Bun's `fetch()` does not
 * implement undici's `connect.lookup` dispatcher hook, whether reached via
 * the global `fetch` or `import { fetch } from "undici"` (Bun overrides
 * "undici"'s `fetch` export with its own native implementation regardless of
 * an installed real `undici` package). Re-tested under Bun 1.4.2 (plan 043):
 * identical result — `lookupCalled` still stays `false` via both the global
 * `fetch` and `import { fetch } from "undici"`, so the gap remains unfixed at
 * this version too. So a second DNS answer between this check and `fetch()`'s
 * own resolution (true rebinding, not just a one-time private answer) could
 * in theory still slip through. This closes the practical rebinding gap
 * (attacker's hostname resolves private at delivery time) without adding a
 * dependency; a network-level egress allowlist/proxy is the recommended
 * defense-in-depth for the remaining TOCTOU sliver.
 */
export async function checkEgressAllowed(url: string): Promise<string | null> {
	if (isPrivateEgress(url)) {
		return `refused private egress: literal address ${ALLOW_HINT}`;
	}

	let parsed: URL;
	try {
		parsed = new URL(url);
	} catch {
		return `refused private egress: malformed URL ${ALLOW_HINT}`;
	}
	if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
		return `refused private egress: unsupported protocol ${ALLOW_HINT}`;
	}

	const raw = parsed.hostname.toLowerCase();
	const hostname =
		raw.startsWith("[") && raw.endsWith("]") ? raw.slice(1, -1) : raw;

	let resolved: ResolvedAddress[];
	try {
		resolved = await dnsLookupImpl(hostname);
	} catch (err) {
		const msg = err instanceof Error ? err.message : String(err);
		return `refused private egress: DNS resolution failed (${msg}) ${ALLOW_HINT}`;
	}
	if (resolved.length === 0) {
		return `refused private egress: DNS resolution returned no addresses ${ALLOW_HINT}`;
	}
	for (const { address } of resolved) {
		if (isPrivateIp(address)) {
			return `refused private egress: hostname resolves to private address ${address} ${ALLOW_HINT}`;
		}
	}
	return null;
}

interface PostResult {
	ok: boolean;
	statusCode: number | null;
	error: string | null;
	durationMs: number;
	responseBody: string | null;
	responseHeaders: Record<string, string> | null;
}

/**
 * Bound on redirect hops honored while delivering a webhook. `fetch` is
 * called with `redirect: "manual"` so a 3xx never auto-follows — each hop's
 * target is re-validated through `checkEgressAllowed` before it is fetched
 * (see `postToWebhook`), otherwise a `Location` header pointing at a
 * private/metadata address would bypass the egress guard entirely. Counts
 * every fetch issued (the initial request plus each redirect), so this is
 * also the max number of `fetch` calls one delivery attempt can make.
 */
export const MAX_REDIRECT_HOPS: number = 3;

const MAX_RESPONSE_BODY_BYTES = 8192;

const CROSS_ORIGIN_SAFE_HEADERS = new Set([
	"content-type",
	"user-agent",
	"webhook-id",
	"webhook-timestamp",
	"webhook-signature",
]);

const SENSITIVE_HEADER_RE = /(auth|token|secret|key|cookie)/i;

function stripSensitiveHeaders(
	headers: Record<string, string>,
): Record<string, string> {
	const next: Record<string, string> = {};
	for (const [k, v] of Object.entries(headers)) {
		const lower = k.toLowerCase();
		if (
			!CROSS_ORIGIN_SAFE_HEADERS.has(lower) &&
			SENSITIVE_HEADER_RE.test(lower)
		) {
			continue;
		}
		next[k] = v;
	}
	return next;
}

async function readResponseBodyCapped(
	res: Response,
	maxBytes = MAX_RESPONSE_BODY_BYTES,
): Promise<string> {
	if (!res.body) return "";
	const reader = res.body.getReader();
	const chunks: Uint8Array[] = [];
	let total = 0;
	try {
		while (total < maxBytes) {
			const { done, value } = await reader.read();
			if (done) break;
			if (!value || value.byteLength === 0) continue;
			const remaining = maxBytes - total;
			if (value.byteLength >= remaining) {
				chunks.push(
					value.byteLength > remaining ? value.subarray(0, remaining) : value,
				);
				total = maxBytes;
				await reader.cancel().catch(() => {});
				break;
			}
			chunks.push(value);
			total += value.byteLength;
		}
	} finally {
		reader.releaseLock();
	}
	return Buffer.concat(chunks).toString("utf8");
}

/** POST a pre-built body to a webhook URL with the SSRF guard + timeout.
 *  Pure transport: returns the attempt result; the caller logs the delivery row.
 *  Follows redirects manually (up to `MAX_REDIRECT_HOPS`), re-running the
 *  egress guard against every hop's target — the guard only protects the
 *  first request otherwise, and a webhook target can redirect to a private/
 *  metadata address to read back the response after f053 pinned the guard to
 *  just the original URL. */
async function postToWebhook(
	url: string,
	body: string,
	headers: Record<string, string>,
	timeoutMs: number,
): Promise<PostResult> {
	const start = performance.now();
	let target = url;
	let currentHeaders: Record<string, string> = { ...headers };
	let statusCode: number | null = null;
	let error: string | null = null;
	let ok = false;
	let responseBody = "";
	let responseHeaders: Record<string, string> | null = null;
	try {
		for (let hop = 0; ; hop++) {
			if (!allowPrivateEgress()) {
				const refusal = await checkEgressAllowed(target);
				if (refusal) {
					logger.warn("[emitter] refused private egress", {
						url: target,
						reason: refusal,
					});
					return {
						ok: false,
						statusCode: null,
						error: refusal,
						durationMs: Math.round(performance.now() - start),
						responseBody: null,
						responseHeaders: null,
					};
				}
			}
			if (hop >= MAX_REDIRECT_HOPS) {
				return {
					ok: false,
					statusCode,
					error: `too many redirects (exceeded ${MAX_REDIRECT_HOPS} hops)`,
					durationMs: Math.round(performance.now() - start),
					responseBody: null,
					responseHeaders: null,
				};
			}

			const res = await fetch(target, {
				method: "POST",
				headers: currentHeaders,
				body,
				redirect: "manual",
				signal: AbortSignal.timeout(timeoutMs),
			});
			statusCode = res.status;

			const location = res.headers.get("location");
			if (res.status >= 300 && res.status < 400 && location) {
				const prevUrl = new URL(target);
				const nextUrl = new URL(location, target);
				await res.body?.cancel().catch(() => {});
				if (prevUrl.protocol === "https:" && nextUrl.protocol === "http:") {
					return {
						ok: false,
						statusCode,
						error: "redirect refused: https to http downgrade",
						durationMs: Math.round(performance.now() - start),
						responseBody: null,
						responseHeaders: null,
					};
				}
				if (nextUrl.origin !== prevUrl.origin) {
					currentHeaders = stripSensitiveHeaders(currentHeaders);
				}
				target = nextUrl.toString();
				continue;
			}

			ok = res.ok;
			responseBody = await readResponseBodyCapped(res, MAX_RESPONSE_BODY_BYTES);
			responseHeaders = Object.fromEntries(res.headers.entries());
			break;
		}
	} catch (err) {
		error = err instanceof Error ? err.message : String(err);
	}
	return {
		ok,
		statusCode,
		error,
		durationMs: Math.round(performance.now() - start),
		responseBody: responseBody || null,
		responseHeaders,
	};
}

/**
 * Test-only seam: exposes `postToWebhook` (otherwise module-private) so
 * redirect/egress behavior can be exercised directly against a stubbed
 * `fetch` + injected DNS lookup, without standing up the DB-backed emitter
 * loop. Production code never calls this — only tests do.
 */
export const __postToWebhookForTest: (
	url: string,
	body: string,
	headers: Record<string, string>,
	timeoutMs: number,
) => Promise<PostResult> = postToWebhook;

function eventIndexOf(rowPk: unknown): number | null {
	if (!rowPk || typeof rowPk !== "object") return null;
	const eventIndex = (rowPk as Record<string, unknown>).event_index;
	return typeof eventIndex === "number" ? eventIndex : null;
}

async function dispatchOne(
	db: Kysely<Database>,
	outboxRow: WebhookOutbox,
	sub: Webhook,
): Promise<{
	ok: boolean;
	statusCode: number | null;
	error: string | null;
	durationMs: number;
}> {
	const { body, headers } = buildForFormat(
		outboxRow,
		sub,
		getWebhookSigningSecret(sub),
	);
	const r = await postToWebhook(sub.url, body, headers, sub.timeout_ms);

	const attempt = outboxRow.attempt + 1;
	await db
		.insertInto("webhook_deliveries")
		.values({
			outbox_id: outboxRow.id,
			webhook_id: outboxRow.webhook_id,
			attempt,
			tx_id: outboxRow.tx_id,
			block_height: outboxRow.block_height,
			block_time: outboxRow.block_time,
			event_index: eventIndexOf(outboxRow.row_pk),
			status_code: r.statusCode,
			response_headers: r.responseHeaders,
			response_body: r.responseBody,
			error_message: r.error,
			duration_ms: r.durationMs,
		})
		.execute();

	return {
		ok: r.ok,
		statusCode: r.statusCode,
		error: r.error,
		durationMs: r.durationMs,
	};
}

function buildTestOutboxRow(sub: Webhook): WebhookOutbox {
	const now = new Date();
	return {
		id: randomUUID(),
		webhook_id: sub.id,
		kind: sub.kind,
		block_height: 0,
		tx_id: null,
		row_pk: null,
		event_type: "chain.test.apply",
		payload: {
			test: true,
			message: "Secondlayer test delivery",
			webhook_id: sub.id,
			sent_at: now.toISOString(),
		},
		dedup_key: `test:${sub.id}:${now.getTime()}`,
		attempt: 0,
		next_attempt_at: now,
		status: "pending",
		is_replay: false,
		block_time: null,
		delivered_at: null,
		failed_at: null,
		locked_by: null,
		locked_until: null,
		last_error: null,
		dead_reason: null,
		block_hash: null,
		rolled_back_at: null,
		created_at: now,
	};
}

/**
 * Build a representative webhook for `sub`'s configured format, POST it (same
 * SSRF guard + timeout + signing as a real delivery), and log a delivery row
 * with a null `outbox_id` so it appears under the webhook's deliveries
 * without being tied to a queued event. Powers `POST /:id/test`.
 */
export async function deliverTestEvent(
	db: Kysely<Database>,
	sub: Webhook,
): Promise<WebhookTestResult> {
	const testRow = buildTestOutboxRow(sub);
	const { body, headers } = buildForFormat(
		testRow,
		sub,
		getWebhookSigningSecret(sub),
	);
	const r = await postToWebhook(sub.url, body, headers, sub.timeout_ms);
	const inserted = await db
		.insertInto("webhook_deliveries")
		.values({
			outbox_id: null,
			webhook_id: sub.id,
			attempt: 1,
			status_code: r.statusCode,
			response_headers: r.responseHeaders,
			response_body: r.responseBody,
			error_message: r.error,
			duration_ms: r.durationMs,
		})
		.returning("id")
		.executeTakeFirstOrThrow();
	return {
		ok: r.ok,
		statusCode: r.statusCode,
		error: r.error,
		durationMs: r.durationMs,
		deliveryId: inserted.id,
	};
}

/** The claim token a claimed row was handed to the queue with. Unique per
 *  claim pass, so a settle can prove it still holds the row. */
function claimOf(row: WebhookOutbox): string {
	if (!row.locked_by) throw new Error(`outbox row ${row.id} has no claim`);
	return row.locked_by;
}

/** Push a queued row's lock out a full window from now, but only if this claim
 *  still holds it. A row can wait in memory behind a slow receiver for longer
 *  than the lock window it was claimed under; extending at dequeue keeps it
 *  from being re-claimed mid-delivery. False = the row was killed (reorg),
 *  settled, or re-claimed meanwhile and must not be sent. */
async function extendLease(
	db: Kysely<Database>,
	row: WebhookOutbox,
): Promise<boolean> {
	const lockUntil = new Date(Date.now() + LOCK_WINDOW_MS);
	const result = await db
		.updateTable("webhook_outbox")
		.set({ locked_until: lockUntil, next_attempt_at: lockUntil })
		.where("id", "=", row.id)
		.where("status", "=", "pending")
		.where("locked_by", "=", claimOf(row))
		.executeTakeFirst();
	return Number(result.numUpdatedRows ?? 0) > 0;
}

async function settleDelivered(
	db: Kysely<Database>,
	outboxRow: WebhookOutbox,
	accountId = "",
): Promise<void> {
	await db.transaction().execute(async (tx) => {
		outboxMachine.assert("pending", "delivered");
		const settled = await casTransition<OutboxStatus>(tx, {
			table: "webhook_outbox",
			id: outboxRow.id,
			from: ["pending"],
			to: "delivered",
			set: {
				delivered_at: new Date(),
				attempt: outboxRow.attempt + 1,
				locked_by: null,
				locked_until: null,
			},
			where: sql`locked_by = ${claimOf(outboxRow)}`,
			stampUpdatedAt: false,
			returning: ["id"],
		});
		if (settled === null) {
			logger.info("webhook.settle.orphaned", {
				outboxId: outboxRow.id,
				webhookId: outboxRow.webhook_id,
				outcome: "delivered",
			});
			return;
		}
		await tx
			.updateTable("webhooks")
			.set({
				last_delivery_at: new Date(),
				last_success_at: new Date(),
				circuit_failures: 0,
				last_error: null,
				updated_at: new Date(),
			})
			.where("id", "=", outboxRow.webhook_id)
			.execute();

		// Hosted-stack event meter (plan 044, step 5): counts a real delivery,
		// never a retry (this function only runs on the successful outcome) and
		// never a test delivery (`deliverTestEvent` never calls this). A no-op
		// on self-host (WEBHOOK_METER_SOCKET unset).
		recordDelivery(accountId);
	});
}

async function settleFailed(
	db: Kysely<Database>,
	outboxRow: WebhookOutbox,
	sub: Webhook,
	errText: string,
): Promise<void> {
	const attempt = outboxRow.attempt + 1;
	const isDead = attempt >= sub.max_retries;
	const nextAt = isDead
		? null
		: new Date(Date.now() + nextDelaySeconds(outboxRow.attempt) * 1000);

	await db.transaction().execute(async (tx) => {
		const to: OutboxStatus = isDead ? "dead" : "pending";
		outboxMachine.assert("pending", to);
		const settled = await casTransition<OutboxStatus>(tx, {
			table: "webhook_outbox",
			id: outboxRow.id,
			from: ["pending"],
			to,
			set: {
				attempt,
				next_attempt_at: nextAt ?? new Date(),
				dead_reason: isDead ? "exhausted" : null,
				failed_at: isDead ? new Date() : null,
				locked_by: null,
				locked_until: null,
			},
			where: sql`locked_by = ${claimOf(outboxRow)}`,
			stampUpdatedAt: false,
			returning: ["id"],
		});
		if (settled === null) {
			logger.info("webhook.settle.orphaned", {
				outboxId: outboxRow.id,
				webhookId: outboxRow.webhook_id,
				outcome: "failed",
			});
			return;
		}

		// Atomic increment — concurrent failures must not clobber each other.
		// `RETURNING circuit_failures` gives us the post-increment value to
		// decide whether this failure tripped the circuit.
		const incResult = await sql<{ circuit_failures: number }>`
			UPDATE webhooks
			SET circuit_failures = circuit_failures + 1,
				last_delivery_at = NOW(),
				last_error = ${errText.slice(0, 500)},
				updated_at = NOW()
			WHERE id = ${sub.id}
			RETURNING circuit_failures
		`.execute(tx);
		const newFailures =
			incResult.rows[0]?.circuit_failures ?? sub.circuit_failures + 1;
		const shouldTripCircuit = newFailures >= CIRCUIT_THRESHOLD;

		if (shouldTripCircuit) {
			// Transition to paused only on the first failure that crossed
			// the threshold. Guarded on `active` so an in-flight failure never
			// stamps a circuit incident on a webhook the customer paused (or
			// re-stamps one already tripped).
			const tripped = await casTransition(tx, {
				table: "webhooks",
				id: sub.id,
				from: ["active"],
				to: "paused",
				set: { pause_reason: "circuit", circuit_opened_at: new Date() },
			});
			if (!tripped) return;
			logger.warn(
				"Webhook circuit tripped — paused after consecutive failures",
				{
					webhook: sub.name,
					failures: newFailures,
				},
			);
		}
	});
}

type ClaimTrigger =
	| "notify"
	| "poll"
	| "startup"
	| "changed"
	| "drain-loop"
	| "refill";

/**
 * The regression this closes: a NOTIFY that arrives while a claim cycle is
 * ALREADY running used to be dropped on the floor (the `claimInFlight` guard
 * below just returned 0), and nothing re-checked once that cycle finished.
 * Rows inserted mid-cycle — a normal burst of ~6 chain-webhook matches per
 * block — sat `pending` until an UNRELATED future wake happened to fire, or
 * the 2-minute safety poll.
 *
 * The holder of `claimInFlight` now keeps looping (`claimPending`, set by any
 * caller that finds the lock held) until a pass claims nothing NEW and no one
 * asked for a recheck while it ran — so a burst drains fully off one wake
 * instead of needing one wake per claim-sized chunk. Critically, this lock
 * wraps ONLY `claimAndDispatchOnce`'s DB claim query, never dispatch (see its
 * doc) — a slow or hanging receiver must never hold up the next claim.
 */
async function claimAndDrain(
	db: Kysely<Database>,
	state: RunningState,
	emitterId: string,
	trigger: ClaimTrigger,
): Promise<number> {
	if (state.claimInFlight) {
		state.claimPending = true;
		return 0;
	}
	state.claimInFlight = true;
	// Assigned synchronously (before any `await` in `runClaimLoop` yields back
	// to the event loop) so `stopEmitter` can always await the pass that
	// actually owns the lock, never a concurrent caller's already-resolved
	// `claimPending` short-circuit above.
	const drainPromise = runClaimLoop(db, state, emitterId, trigger);
	state.currentClaim = drainPromise;
	try {
		return await drainPromise;
	} finally {
		if (state.currentClaim === drainPromise) state.currentClaim = null;
	}
}

async function runClaimLoop(
	db: Kysely<Database>,
	state: RunningState,
	emitterId: string,
	trigger: ClaimTrigger,
): Promise<number> {
	let totalClaimed = 0;
	try {
		let currentTrigger = trigger;
		for (;;) {
			// Stop requested: claim no new rows. Anything already claimed by an
			// in-flight `claimAndDispatchOnce` call still gets handed to its
			// sub's queue, but `pumpSub`'s own `state.running` check means it
			// won't dispatch — those rows just keep their lock until the next
			// emitter re-claims them after LOCK_WINDOW_MS.
			if (!state.running) break;
			state.claimPending = false;
			const result = await claimAndDispatchOnce(
				db,
				state,
				emitterId,
				currentTrigger,
			);
			totalClaimed += result.claimed;
			// Keep going while either: a wake landed mid-pass (claimPending —
			// set by the guard above, from another caller), or either lane
			// (live/replay) came back full, meaning more may be waiting behind
			// it. Comparing against the LANE limits, not the combined batch
			// size, matters: live traffic alone is capped at `liveLimit` (90%
			// of BATCH_SIZE) and would never reach the full BATCH_SIZE on its
			// own, so that comparison never re-looped on a live-only backlog.
			if (!state.claimPending && !result.mayHaveMore) {
				if (
					totalBuffered(state) < state.maxBufferedRows &&
					saturatedSubIds(state).length === 0
				) {
					state.backpressureActive = false;
				}
				break;
			}
			currentTrigger = "drain-loop";
		}
	} finally {
		state.claimInFlight = false;
	}
	return totalClaimed;
}

interface ClaimResult {
	claimed: number;
	dispatched: number;
	released: number;
	mayHaveMore: boolean;
}

async function releaseClaimedRows(
	db: Kysely<Database>,
	ids: string[],
	claimToken: string,
	retryAt: Date = new Date(),
): Promise<void> {
	await db
		.updateTable("webhook_outbox")
		.set({ next_attempt_at: retryAt, locked_by: null, locked_until: null })
		.where("id", "in", ids)
		.where("status", "=", "pending")
		.where("locked_by", "=", claimToken)
		.execute();
}

/**
 * Test-only seam: exposes `releaseClaimedRows` (otherwise module-private) so
 * its pending-status and lock-owner fencing can be exercised directly.
 */
export const __releaseClaimedRowsForTest: (
	db: Kysely<Database>,
	ids: string[],
	claimToken: string,
) => Promise<void> = releaseClaimedRows;

export const __settleDeliveredForTest: (
	db: Kysely<Database>,
	outboxRow: WebhookOutbox,
	accountId?: string,
) => Promise<void> = settleDelivered;

export const __settleFailedForTest: (
	db: Kysely<Database>,
	outboxRow: WebhookOutbox,
	sub: Webhook,
	errText: string,
) => Promise<void> = settleFailed;

/**
 * One claim pass: SELECT a batch, mark it locked, then hand each sub's slice
 * to its persistent queue and return — WITHOUT waiting for any of it to
 * dispatch. Caller (`claimAndDrain`) owns the re-loop and the `claimInFlight`
 * lock, which now covers only this function's DB work.
 *
 * This decoupling is the fix for the emitter-wide latency regression: the
 * previous version awaited `Promise.all(subIds.map(drainForSub))` — every
 * sub's FULL dispatch — before returning, so the slowest receiver in a batch
 * (a hung connection, a multi-second response) held the process-wide claim
 * lock for as long as IT took, starving every other sub's claims (including
 * a fast sub's own fresh rows) for that whole time. Claiming is now a single
 * short transaction; delivery happens on each sub's own independent
 * queue/semaphore (`enqueueForSub`/`pumpSub`), so one sub's pace never
 * gates another's.
 *
 * Also fixes the "stuck rows" bug: a row claimed for a sub that turns out to
 * be `paused` (status read fresh here, after the claim) is released
 * IMMEDIATELY — `next_attempt_at` reset to now, lock cleared — instead of
 * being silently abandoned with its lock held for the full `LOCK_WINDOW_MS`.
 * The old code's `if (sub.status !== "active") return;` left the row
 * claimed-but-untouched: locked, `next_attempt_at` pushed far into the
 * future, never dispatched, never settled — a resumed webhook's backlog
 * then only drained once each row's stale lock happened to expire.
 */
async function claimAndDispatchOnce(
	db: Kysely<Database>,
	state: RunningState,
	emitterId: string,
	trigger: ClaimTrigger,
): Promise<ClaimResult> {
	// FOR UPDATE SKIP LOCKED — multiple emitters split the batch.
	// 90/10 live vs replay so a big replay doesn't starve live emits.
	const remainingGlobal = state.maxBufferedRows - totalBuffered(state);
	if (remainingGlobal <= 0) {
		state.backpressureActive = true;
		return { claimed: 0, dispatched: 0, released: 0, mayHaveMore: false };
	}
	const effectiveBatch = Math.min(BATCH_SIZE, remainingGlobal);
	const liveLimit = Math.min(
		effectiveBatch,
		Math.max(1, Math.round(effectiveBatch * LIVE_SHARE)),
	);
	const replayLimit = effectiveBatch - liveLimit;
	const saturated = saturatedSubIds(state);
	const excludeClause =
		saturated.length > 0
			? sql`AND o.webhook_id NOT IN (${sql.join(saturated.map((id) => sql`${id}::uuid`))})`
			: sql``;
	// One token per claim pass, not per emitter: a row re-claimed after its lock
	// lapsed must not look like the same claim to the stale worker still holding it.
	const claimToken = `${emitterId}:${randomUUID()}`;
	const { combined, liveCount, replayCount } = await db
		.transaction()
		.execute(async (tx) => {
			const live = await sql<WebhookOutbox>`
					SELECT o.* FROM webhook_outbox o
					INNER JOIN webhooks w ON w.id = o.webhook_id
					WHERE o.status = 'pending'
						AND o.next_attempt_at <= NOW()
						AND o.is_replay = FALSE
						AND w.status = 'active'
						${excludeClause}
					ORDER BY o.next_attempt_at ASC
					FOR UPDATE OF o SKIP LOCKED
					LIMIT ${sql.lit(liveLimit)}
				`.execute(tx);
			const replay =
				replayLimit > 0
					? await sql<WebhookOutbox>`
					SELECT o.* FROM webhook_outbox o
					INNER JOIN webhooks w ON w.id = o.webhook_id
					WHERE o.status = 'pending'
						AND o.next_attempt_at <= NOW()
						AND o.is_replay = TRUE
						AND w.status = 'active'
						${excludeClause}
					ORDER BY o.next_attempt_at ASC
					FOR UPDATE OF o SKIP LOCKED
					LIMIT ${sql.lit(replayLimit)}
				`.execute(tx)
					: { rows: [] as WebhookOutbox[] };

			const rows = [...live.rows, ...replay.rows];
			if (rows.length === 0) {
				return { combined: rows, liveCount: 0, replayCount: 0 };
			}

			// Push `next_attempt_at` forward by the lock window. This is
			// the only defense against double-dispatch if the emitter
			// process crashes mid-HTTP-call: the row won't be re-claimable
			// until `LOCK_WINDOW_MS` elapses, giving us a stale-lock
			// recovery window. `settleDelivered`/`settleFailed` overrides
			// this on the success/failure path (and the paused-sub release
			// below overrides it on the "never got dispatched" path).
			const now = new Date();
			const lockUntil = new Date(now.getTime() + LOCK_WINDOW_MS);
			await tx
				.updateTable("webhook_outbox")
				.set({
					locked_by: claimToken,
					locked_until: lockUntil,
					next_attempt_at: lockUntil,
				})
				.where(
					"id",
					"in",
					rows.map((r) => r.id),
				)
				.execute();
			return {
				combined: rows.map((r) => ({ ...r, locked_by: claimToken })),
				liveCount: live.rows.length,
				replayCount: replay.rows.length,
			};
		});

	if (combined.length === 0) {
		return { claimed: 0, dispatched: 0, released: 0, mayHaveMore: false };
	}

	const bySubId = new Map<string, WebhookOutbox[]>();
	for (const row of combined) {
		const arr = bySubId.get(row.webhook_id);
		if (arr) arr.push(row);
		else bySubId.set(row.webhook_id, [row]);
	}

	const subIds = Array.from(bySubId.keys());
	const subs = await db
		.selectFrom("webhooks")
		.selectAll()
		.where("id", "in", subIds)
		.execute();
	const subById = new Map(subs.map((s) => [s.id, s]));

	let dispatched = 0;
	let released = 0;
	const releasedIds: string[] = [];
	const heldIds: string[] = [];
	const gate = sharedGate();
	for (const subId of subIds) {
		const sub = subById.get(subId);
		// biome-ignore lint/style/noNonNullAssertion: key came from bySubId itself
		const rows = bySubId.get(subId)!;
		if (!sub || sub.status !== "active") {
			released += rows.length;
			releasedIds.push(...rows.map((r) => r.id));
			continue;
		}
		if (gate?.isHeld(sub.account_id)) {
			released += rows.length;
			heldIds.push(...rows.map((r) => r.id));
			continue;
		}
		dispatched += rows.length;
		enqueueForSub(db, state, sub, rows);
	}

	if (releasedIds.length > 0) {
		// Claimable again immediately: a webhook that's already resumed by the
		// time we notice the release loses nothing waiting for LOCK_WINDOW_MS
		// (up to several minutes) to expire on its own.
		await releaseClaimedRows(db, releasedIds, claimToken);
	}
	if (heldIds.length > 0) {
		await releaseClaimedRows(db, heldIds, claimToken, heldRetryAt());
	}

	const oldestCreatedAtMs = Math.min(
		...combined.map((r) => new Date(r.created_at).getTime()),
	);
	const inFlight = subIds.reduce(
		(sum, id) => sum + (state.subQueues.get(id)?.inFlight ?? 0),
		0,
	);
	const concurrency = subIds.reduce(
		(sum, id) => sum + (subById.get(id)?.concurrency || 4),
		0,
	);
	logger.info("emitter claim cycle", {
		event: "emitter_claim",
		trigger,
		claimed: combined.length,
		dispatched,
		released,
		oldest_created_at_age_ms: Date.now() - oldestCreatedAtMs,
		in_flight: inFlight,
		concurrency,
	});

	const bufferedAfter = totalBuffered(state);
	if (
		bufferedAfter >= state.maxBufferedRows ||
		saturatedSubIds(state).length > 0
	) {
		state.backpressureActive = true;
	}
	const madeForwardProgress = releasedIds.length < combined.length;
	return {
		claimed: combined.length,
		dispatched,
		released,
		mayHaveMore:
			madeForwardProgress &&
			bufferedAfter < state.maxBufferedRows &&
			(liveCount >= liveLimit ||
				(replayLimit > 0 && replayCount >= replayLimit)),
	};
}

/**
 * Hand `rows` to `sub`'s persistent queue and try to start dispatching
 * immediately. Decoupled from the claim transaction on purpose (see
 * `claimAndDispatchOnce`'s doc) — a slow or hanging sub's in-flight HTTP
 * calls must never hold up the next claim, for this sub or any other.
 *
 * `sub` is refreshed here on every call (not just on first creation) so a
 * status/concurrency change since the last batch — most importantly a
 * pause — is picked up by `pumpSub` without waiting for anything to expire.
 */
function enqueueForSub(
	db: Kysely<Database>,
	state: RunningState,
	sub: Webhook,
	rows: WebhookOutbox[],
): void {
	let sq = state.subQueues.get(sub.id);
	if (!sq) {
		sq = { sub, queue: [], inFlight: 0, repumpAt: null };
		state.subQueues.set(sub.id, sq);
	} else {
		sq.sub = sub;
	}
	sq.queue.push(...rows);
	pumpSub(db, state, sub.id);
}

/**
 * Start as many workers as the sub's remaining concurrency allows, pulling
 * from its queue. Reentrant-safe without an explicit lock: every branch here
 * is synchronous (the only `await` lives in `runOne`, called but not
 * awaited), so JS's single-threaded execution means two calls — one from
 * `enqueueForSub`, one from a just-finished worker's `finally` — can never
 * interleave mid-loop; each runs to completion before the other starts.
 */
function pumpSub(
	db: Kysely<Database>,
	state: RunningState,
	subId: string,
): void {
	const sq = state.subQueues.get(subId);
	if (!sq) return;
	const cap = sq.sub.concurrency || 4;
	const gate = sharedGate();
	while (
		state.running &&
		sq.sub.status === "active" &&
		sq.inFlight < cap &&
		sq.queue.length > 0
	) {
		if (gate) {
			const admission = gate.admit(sq.sub.account_id);
			if (admission.kind === "held") {
				releaseHeldQueue(db, state, sq);
				break;
			}
			if (admission.kind === "full") break;
			if (admission.kind === "wait") {
				repumpLater(db, state, sq, admission.ms);
				break;
			}
		}
		const row = sq.queue.shift();
		if (!row) {
			gate?.release(sq.sub.account_id);
			break;
		}
		sq.inFlight++;
		const runPromise = runOne(db, state, sq, row);
		state.inFlightRuns.add(runPromise);
		void runPromise.finally(() => {
			state.inFlightRuns.delete(runPromise);
		});
	}
}

function sharedGate(): AccountGate | null {
	return isSharedWebhookStack() ? accountGate : null;
}

function heldRetryAt(): Date {
	return new Date(Date.now() + HELD_RETRY_MS);
}

/** Hands a held account's queued rows back to the outbox, due again after
 *  `HELD_RETRY_MS`, so they wait in Postgres rather than in memory. */
function releaseHeldQueue(
	db: Kysely<Database>,
	state: RunningState,
	sq: SubQueue,
): void {
	const rows = sq.queue.splice(0);
	const byClaim = new Map<string, string[]>();
	for (const row of rows) {
		const token = claimOf(row);
		byClaim.set(token, [...(byClaim.get(token) ?? []), row.id]);
	}
	const retryAt = heldRetryAt();
	if (
		state.backpressureActive &&
		state.running &&
		totalBuffered(state) <= Math.floor(state.maxBufferedRows / 2)
	) {
		triggerRefill(db, state);
	}
	for (const [token, ids] of byClaim) {
		void releaseClaimedRows(db, ids, token, retryAt).catch((err) =>
			logger.error("[emitter] held release failed", {
				webhookId: sq.sub.id,
				error: err instanceof Error ? err.message : String(err),
			}),
		);
	}
}

function repumpLater(
	db: Kysely<Database>,
	state: RunningState,
	sq: SubQueue,
	ms: number,
): void {
	if (sq.repumpAt !== null) return;
	sq.repumpAt = Date.now() + ms;
	setTimeout(() => {
		sq.repumpAt = null;
		pumpSub(db, state, sq.sub.id);
	}, ms);
}

/** After an account's delivery settles, its other webhooks may have room. */
function pumpAccount(
	db: Kysely<Database>,
	state: RunningState,
	accountId: string,
): void {
	for (const [subId, other] of state.subQueues) {
		if (other.sub.account_id === accountId && other.queue.length > 0) {
			pumpSub(db, state, subId);
		}
	}
}

async function runOne(
	db: Kysely<Database>,
	state: RunningState,
	sq: SubQueue,
	row: WebhookOutbox,
): Promise<void> {
	try {
		if (!(await extendLease(db, row))) {
			logger.info("webhook.dispatch.lost_claim", {
				outboxId: row.id,
				webhookId: row.webhook_id,
			});
			return;
		}
		const result = await dispatchOne(db, row, sq.sub);
		if (result.ok) {
			await settleDelivered(db, row, sq.sub.account_id);
		} else {
			const err = result.error ?? `HTTP ${result.statusCode ?? "?"}`;
			await settleFailed(db, row, sq.sub, err);
		}
	} catch (err) {
		logger.error("Emitter dispatch crashed", {
			outboxId: row.id,
			error: err instanceof Error ? err.message : String(err),
		});
		await settleFailed(
			db,
			row,
			sq.sub,
			err instanceof Error ? err.message : String(err),
		);
	} finally {
		sq.inFlight--;
		const gate = sharedGate();
		if (gate) {
			gate.release(sq.sub.account_id);
			pumpAccount(db, state, sq.sub.account_id);
		} else {
			pumpSub(db, state, sq.sub.id);
		}
		const needsRefill = shouldRefill(state, sq);
		if (sq.queue.length === 0 && sq.inFlight === 0 && sq.repumpAt === null) {
			if (state.subQueues.get(sq.sub.id) === sq) {
				state.subQueues.delete(sq.sub.id);
			}
		}
		if (needsRefill && state.running) triggerRefill(db, state);
	}
}

export interface StartEmitterOptions {
	/** Interval for the background poll (ms). Defaults to 2 minutes. */
	pollIntervalMs?: number;
	/** Retention sweep interval (ms). Defaults to 1 hour. */
	retentionIntervalMs?: number;
	/** Bound for the returned stop function's clean-shutdown drain — how long
	 *  it waits for the current claim pass + in-flight dispatches before
	 *  giving up and reporting them abandoned. Defaults to
	 *  `MAX_WEBHOOK_TIMEOUT_MS + 5_000` (a dispatch can't legitimately run
	 *  longer than the webhook timeout ceiling). `MAX_WEBHOOK_TIMEOUT_MS` is
	 *  fixed at module load from `WEBHOOK_TIMEOUT_MS_CEILING`, so this exists
	 *  mainly for tests that need a short bound without a 5-minute wait. */
	stopDrainDeadlineMs?: number;
	/** Cap on rows buffered in memory across all webhooks. Defaults to
	 *  `EMITTER_MAX_BUFFERED_ROWS`, then 1,000. */
	maxBufferedRows?: number;
	/** Cap on rows buffered in memory per webhook. Defaults to the larger of
	 *  200 and eight times the webhook's concurrency. */
	maxSubQueueDepth?: number;
}

async function runRetention(db: Kysely<Database>): Promise<void> {
	// Replays first: their final counts come from outbox rows the deletes below
	// remove. Then delivered outbox >7d, deliveries >30d, dead outbox >90d,
	// finished replay records >90d.
	await finalizeReplays(db);
	await sql`
		DELETE FROM webhook_outbox
		WHERE status = 'delivered' AND delivered_at < NOW() - interval '7 days'
	`.execute(db);
	await sql`
		DELETE FROM webhook_deliveries
		WHERE dispatched_at < NOW() - interval '30 days'
	`.execute(db);
	// The hourly counts outlive the attempts they summarise (30 d) by five
	// days; deleting deliveries above never decrements them.
	await sql`
		DELETE FROM webhook_delivery_hours
		WHERE hour < NOW() - interval '35 days'
	`.execute(db);
	await sql`
		DELETE FROM webhook_outbox
		WHERE status = 'dead' AND failed_at < NOW() - interval '90 days'
	`.execute(db);
	await sql`
		DELETE FROM webhook_replays
		WHERE finished_at < NOW() - interval '90 days'
	`.execute(db);
}

export async function startEmitter(
	opts?: StartEmitterOptions,
): Promise<() => Promise<void>> {
	const emitterId = `emitter-${Math.random().toString(36).slice(2, 10)}`;
	const db = getTargetDb();
	const state: RunningState = {
		running: true,
		subQueues: new Map(),
		claimInFlight: false,
		claimPending: false,
		currentClaim: null,
		inFlightRuns: new Set(),
		emitterId,
		maxBufferedRows:
			opts?.maxBufferedRows ??
			(Number(process.env.EMITTER_MAX_BUFFERED_ROWS) ||
				DEFAULT_MAX_BUFFERED_ROWS),
		maxSubQueueDepth: opts?.maxSubQueueDepth,
		backpressureActive: false,
	};
	const pollIntervalMs = opts?.pollIntervalMs ?? 120_000;
	const retentionIntervalMs = opts?.retentionIntervalMs ?? 60 * 60_000;

	logger.info("[emitter] started", { id: emitterId });

	// LISTEN on new outbox + sub changes. Both channels fire on the TARGET DB
	// (webhook_outbox + webhooks are control-plane tables), so bind the
	// listener there — under the split it is NOT `DATABASE_URL`.
	const listenUrl = targetListenerUrl();
	const stopNew = await listen(
		"webhooks:new_outbox",
		() => {
			if (!state.running) return;
			void claimAndDrain(db, state, emitterId, "notify").catch((err) =>
				logger.error("[emitter] claim failed", {
					error: err instanceof Error ? err.message : String(err),
				}),
			);
		},
		{ connectionString: listenUrl },
	);
	const stopChanged = await listen(
		"webhooks:changed",
		() => {
			if (!state.running) return;
			// A resume is exactly `webhooks:changed` — its rows were already
			// released back to claimable (see claimAndDispatchOnce's paused-sub
			// branch) as soon as we noticed the pause, so a resumed webhook's
			// backlog drains on the SAME event that flips it active again,
			// instead of waiting for an unrelated future notify or the poll.
			void claimAndDrain(db, state, emitterId, "changed").catch((err) =>
				logger.error("[emitter] claim failed", {
					error: err instanceof Error ? err.message : String(err),
				}),
			);
		},
		{ connectionString: listenUrl },
	);
	logger.info("[emitter] wake listeners connected", {
		channels: ["webhooks:new_outbox", "webhooks:changed"],
		db: describeDbUrl(listenUrl),
	});

	const poll = setInterval(() => {
		if (!state.running) return;
		void claimAndDrain(db, state, emitterId, "poll").catch((err) =>
			logger.error("[emitter] poll claim failed", {
				error: err instanceof Error ? err.message : String(err),
			}),
		);
	}, pollIntervalMs);

	void claimAndDrain(db, state, emitterId, "startup");

	const retention = setInterval(() => {
		if (!state.running) return;
		void runRetention(db).catch((err) =>
			logger.error("[emitter] retention failed", {
				error: err instanceof Error ? err.message : String(err),
			}),
		);
	}, retentionIntervalMs);

	// Receiver TLS expiry probe: Bun's fetch can't read peer certificates.
	const receiverCerts = setInterval(() => {
		if (!state.running) return;
		void refreshReceiverCerts(db).catch((err) =>
			logger.error("[emitter] receiver cert refresh failed", {
				error: err instanceof Error ? err.message : String(err),
			}),
		);
	}, RECEIVER_CERT_INTERVAL_MS);

	return async () => {
		// No new claims start (`runClaimLoop`'s own check) and no new
		// dispatches start (`pumpSub`'s own check) from this point on — the
		// two sets we're about to await can only shrink from here.
		state.running = false;
		clearInterval(poll);
		clearInterval(retention);
		clearInterval(receiverCerts);
		await stopNew();
		await stopChanged();

		const pendingRuns = new Set(state.inFlightRuns);
		const drainTarget = pendingRuns.size;
		// `runOne` never rejects (it catches into `settleFailed`), but a claim
		// pass could — swallow that here rather than let it crash shutdown; the
		// call site that kicked off the claim already logs its own errors.
		const claimSettled = (state.currentClaim ?? Promise.resolve()).catch(
			() => {},
		);
		const waitAll = Promise.all([claimSettled, ...pendingRuns]);
		// A dispatch can't legitimately run longer than the webhook timeout
		// ceiling — bound the wait so a hung receiver can't hold up shutdown
		// forever. Rows still claimed/locked at the deadline keep their lock
		// and are re-claimed by the next emitter after LOCK_WINDOW_MS.
		const deadlineMs =
			opts?.stopDrainDeadlineMs ?? MAX_WEBHOOK_TIMEOUT_MS + 5_000;
		let timedOut = false;
		let timer: ReturnType<typeof setTimeout> | undefined;
		const timeout = new Promise<void>((resolve) => {
			timer = setTimeout(() => {
				timedOut = true;
				resolve();
			}, deadlineMs);
		});
		await Promise.race([waitAll, timeout]);
		clearTimeout(timer);

		const abandoned = timedOut ? state.inFlightRuns.size : 0;
		const drained = drainTarget - abandoned;
		logger.info("[emitter] stopped", {
			id: emitterId,
			event: "emitter_stopped",
			drained,
			abandoned,
		});
	};
}
