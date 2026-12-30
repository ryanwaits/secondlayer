import { createHash } from "node:crypto";
import {
	ApiError,
	AuthError,
	RateLimitError,
	contractStatePlanRequiredFrom,
	parseRetryAfter,
} from "./errors.ts";

export type FetchLike = (
	input: string | URL | Request,
	init?: RequestInit,
) => Promise<Response>;

export interface SecondLayerOptions {
	/** Base URL of the instance API (trailing slashes are stripped). */
	baseUrl: string;
	/** Bearer token for authenticated requests. Defaults to
	 *  `SECONDLAYER_API_KEY` on `api.secondlayer.tools`, `INSTANCE_TOKEN`
	 *  elsewhere. */
	apiKey?: string;
	/** Hosted account key (`sk-sl_*`). Env `SECONDLAYER_API_KEY`. Used by
	 *  `sl.archive` quote/fetch/credits; reaches `/v1` and `/api` only through
	 *  `apiKey` when the base URL is the hosted API. */
	accountKey?: string;
	/** Fetch implementation. Tests and edge runtimes can provide their own. */
	fetchImpl?: FetchLike;
	/** Public base URL for Streams bulk parquet dumps (the cold backfill plane).
	 *  Required for `streams.dumps.*`; without it the dumps client falls back to
	 *  its built-in default. */
	dumpsBaseUrl?: string;
	/** Public base URL for the signed canonical archive tree. Defaults to
	 *  `https://archive.secondlayer.tools`. Reaches `sl.archive`. */
	archiveBaseUrl?: string;
	/** Credits and fetch-gate API. Defaults to `https://api.secondlayer.tools`,
	 *  not `baseUrl`. Reaches `sl.archive` quote/fetch/credits. */
	archiveOpsUrl?: string;
	/** Deploy origin label sent as `x-sl-origin` (telemetry). Defaults to `cli`. */
	origin?: "cli" | "mcp" | "session";
	/** Check the ed25519 signature on every Streams read. Omit for lenient
	 *  (verify when signed, pass through unsigned self-host responses), `true`
	 *  or `{ publicKey }` for strict, `false` for off. Reaches `sl.streams`. */
	verify?: boolean | { publicKey: string };
	/** Check the dumps manifest signature before trusting any file hash
	 *  (default on). Reaches `sl.streams.dumps`. */
	verifyDumpsManifest?: boolean;
	/** How long one request may take, headers and body, before it fails with a
	 *  retryable `ApiError` (default 30 000 ms). A hung socket then trips the
	 *  retry policy instead of stalling a walk or consume loop forever. `0`
	 *  disables the timeout. */
	requestTimeoutMs?: number;
	/** Where GET responses carrying an `ETag` are kept, so a repeat read sends
	 *  `If-None-Match` and a finalized page comes back as a free `304`.
	 *  Defaults to an in-memory store of the last 64 pages. Pass your own to
	 *  keep it across processes (a file, a KV), or `false` to turn it off. */
	etagCache?: EtagCache | false;
}

/** One cached GET response: its validator and the body it validated. */
export type EtagEntry = { etag: string; body: string };

/** Storage for `etagCache`. Keys are credential-scoped request URLs. Either method may be
 *  async, so a disk or KV store works as well as a Map. */
export interface EtagCache {
	get(key: string): EtagEntry | undefined | Promise<EtagEntry | undefined>;
	set(key: string, entry: EtagEntry): void | Promise<void>;
}

/** Bounded in-memory `EtagCache`. Evicts the least recently used page, so a
 *  long walk can't hold more than `limit` page bodies. */
export class MemoryEtagCache implements EtagCache {
	private entries = new Map<string, EtagEntry>();
	constructor(private readonly limit = 64) {}

	get(key: string): EtagEntry | undefined {
		const entry = this.entries.get(key);
		if (entry) {
			this.entries.delete(key);
			this.entries.set(key, entry);
		}
		return entry;
	}

	set(key: string, entry: EtagEntry): void {
		this.entries.delete(key);
		this.entries.set(key, entry);
		if (this.entries.size > this.limit) {
			const oldest = this.entries.keys().next().value;
			if (oldest !== undefined) this.entries.delete(oldest);
		}
	}
}

/** Default per-request budget. Long enough for a 1000-row filtered page on a
 *  cold cache, short enough that a half-open connection surfaces as a retry. */
export const DEFAULT_REQUEST_TIMEOUT_MS = 30_000;

/** Per-call options every `request*` method accepts. */
export type RequestOptions = {
	/** Cancels the in-flight request (and its body read). The rejection is the
	 *  signal's reason, an `AbortError` by default, never an `ApiError`. */
	signal?: AbortSignal;
};

/** The rejection a caller abort produces when the signal carries no reason. */
export function abortError(): Error {
	return new DOMException("This operation was aborted", "AbortError");
}

/** Reject as soon as `signal` aborts, even when `promise` is a fetch
 *  implementation that ignores its `signal` argument. */
function raceAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
	if (signal.aborted) return Promise.reject(signal.reason ?? abortError());
	return new Promise<T>((resolve, reject) => {
		const onAbort = () => reject(signal.reason ?? abortError());
		signal.addEventListener("abort", onAbort, { once: true });
		promise.then(resolve, reject).finally(() => {
			signal.removeEventListener("abort", onAbort);
		});
	});
}

/** Default when nothing points at the hosted API: the local one-box API.
 *  Override with `baseUrl` or `SECONDLAYER_API_URL`. */
export const LOCAL_API_URL = "http://127.0.0.1:3800";

const HOSTED_API_URL = "https://api.secondlayer.tools";

/** Instance credential. `secondlayer init` writes this. */
export const INSTANCE_TOKEN_ENV = "INSTANCE_TOKEN";

/** Hosted account key (`sk-sl_*`) for api.secondlayer.tools. */
export const ACCOUNT_KEY_ENV = "SECONDLAYER_API_KEY";

/** The API to call. A named URL wins (`explicit`, then `SECONDLAYER_API_URL`).
 *  Otherwise the key picks the host, so a credential never reaches the wrong
 *  one: `apiKey` if the caller passed one, else a lone account key in the env.
 *  Self-hosters often hold an account key for archive credits too, so an env
 *  instance token keeps them on their instance. */
export function resolveBaseUrl(explicit?: string, apiKey?: string): string {
	if (explicit && explicit.length > 0) return explicit.replace(/\/+$/, "");
	const env = typeof process !== "undefined" ? process.env : undefined;
	const primary = env?.SECONDLAYER_API_URL || undefined;
	if (primary) return primary.replace(/\/+$/, "");
	const key =
		apiKey ?? (env?.[INSTANCE_TOKEN_ENV] ? undefined : env?.[ACCOUNT_KEY_ENV]);
	return key?.startsWith("sk-sl_") ? HOSTED_API_URL : LOCAL_API_URL;
}

/** True when `url` is the hosted Secondlayer API (`api.secondlayer.tools`). */
export function isHostedApiUrl(url: string): boolean {
	try {
		return new URL(url).hostname === "api.secondlayer.tools";
	} catch {
		return false;
	}
}

export function isLoopbackUrl(url: string): boolean {
	try {
		const { hostname } = new URL(url);
		return (
			hostname === "localhost" ||
			hostname === "127.0.0.1" ||
			hostname === "::1" ||
			hostname === "[::1]" ||
			hostname.startsWith("127.")
		);
	} catch {
		return false;
	}
}

export function unreachableApiError(baseUrl: string, cause: unknown): ApiError {
	const hostedHint = isLoopbackUrl(baseUrl)
		? " For hosted api.secondlayer.tools, set SECONDLAYER_API_KEY or run `secondlayer login`."
		: "";
	return new ApiError(
		0,
		`Cannot reach API at ${baseUrl}. Check your connection or try again.${hostedHint}`,
		undefined,
		undefined,
		{ retryable: true, cause: cause instanceof Error ? cause : undefined },
	);
}

/** Resolve the bearer credential; the key follows the host. Precedence:
 *  explicit `apiKey` (including `""` for keyless) → on the hosted API,
 *  `SECONDLAYER_API_KEY`; anywhere else (or with no `baseUrl`),
 *  `INSTANCE_TOKEN`. Never crosses over: the instance token is not sent to the
 *  hosted API and the account key is not sent to an instance. Guarded for
 *  browsers and edge runtimes. */
export function resolveApiKey(
	apiKey?: string,
	baseUrl?: string,
): string | undefined {
	if (apiKey !== undefined) return apiKey;
	if (typeof process === "undefined") return undefined;
	const name =
		baseUrl !== undefined && isHostedApiUrl(baseUrl)
			? ACCOUNT_KEY_ENV
			: INSTANCE_TOKEN_ENV;
	return process.env?.[name] || undefined;
}

/** Resolve the hosted account key for archive fetch and credits.
 *  Precedence: explicit `accountKey` → `SECONDLAYER_API_KEY`. Does not read
 *  `INSTANCE_TOKEN`. */
export function resolveAccountKey(accountKey?: string): string | undefined {
	if (accountKey !== undefined) return accountKey;
	if (typeof process === "undefined") return undefined;
	return process.env?.SECONDLAYER_API_KEY || undefined;
}

/** Hosted account API for credits, archive fetches and login. Not the
 *  operator's loopback box. `SL_CREDITS_API_URL` (or the older
 *  `ARCHIVE_OPS_API_URL`) points it elsewhere, e.g. at a staging stack. */
export function resolveAccountUrl(): string {
	const env = typeof process !== "undefined" ? process.env : undefined;
	return (
		env?.SL_CREDITS_API_URL ||
		env?.ARCHIVE_OPS_API_URL ||
		HOSTED_API_URL
	).replace(/\/+$/, "");
}

/** Credentials your hosted account can validate: `sk-sl_` API keys and
 *  `ss-sl_` session tokens. An instance token is random hex the merchant
 *  cannot check; it must never leave the machine. */
const ACCOUNT_CREDENTIAL_RE = /^s[ks]-sl_/;

/** Where a resolved credential came from. `none` = nothing usable was found. */
export type IdentitySource = "env" | "session" | "none";

export interface Identity {
	source: IdentitySource;
	/** Bearer token, `undefined` when `source` is `none`. */
	token: string | undefined;
	/** The server this credential is for. */
	url: string;
}

/**
 * The one credential resolver the CLI and MCP share. One precedence, highest
 * first: an env key, then the stored login session (`session`, supplied by
 * callers that have one; the SDK itself never touches the filesystem).
 *
 *   target "account"  env = `SECONDLAYER_API_KEY` when it is an account
 *                     credential (`sk-sl_` / `ss-sl_`); url = {@link resolveAccountUrl}
 *   target "instance" env = `INSTANCE_TOKEN`; url = {@link resolveBaseUrl}
 *
 * An env key of the wrong kind is ignored rather than sent to the wrong host.
 */
export function resolveIdentity(
	target: "account" | "instance",
	options: { session?: string | null } = {},
): Identity {
	const url = target === "account" ? resolveAccountUrl() : resolveBaseUrl();
	const envKey =
		target === "account"
			? resolveAccountKey()
			: typeof process !== "undefined"
				? process.env?.[INSTANCE_TOKEN_ENV] || undefined
				: undefined;
	if (envKey && (target === "instance" || ACCOUNT_CREDENTIAL_RE.test(envKey))) {
		return { source: "env", token: envKey, url };
	}
	if (options.session) {
		return { source: "session", token: options.session, url };
	}
	return { source: "none", token: undefined, url };
}

/** Percent-encode one URL path segment. Every caller-supplied identifier
 *  (subgraph name, table, webhook id) goes through this before it is
 *  interpolated into a path, so `..`, `/`, `?` and `#` in an id cannot
 *  retarget the authenticated request at a different route. An empty segment
 *  or a dot segment (`.`, `..`) survives encoding and is collapsed by URL
 *  resolution into a different route (`requeue(id, ".")` would hit the bulk
 *  route), so those throw instead. */
export function seg(value: string | number): string {
	const text = String(value);
	if (text === "" || text === "." || text === "..") {
		throw new ApiError(400, "Invalid path segment");
	}
	return encodeURIComponent(text);
}

/** Build a query-string suffix from name→value pairs. Skips null/undefined and
 *  empty values; arrays are comma-joined. Returns "" (never a dangling "?") or
 *  "?a=1&b=2" — the one canonical builder every list endpoint shares, so the
 *  empty-query guard can't be forgotten per call site. */
export function buildQuery(
	params: Record<
		string,
		number | string | boolean | readonly string[] | null | undefined
	>,
): string {
	const search = new URLSearchParams();
	for (const [name, value] of Object.entries(params)) {
		if (value === undefined || value === null) continue;
		const serialized = Array.isArray(value) ? value.join(",") : String(value);
		if (serialized.length === 0) continue;
		search.set(name, serialized);
	}
	const query = search.toString();
	return query ? `?${query}` : "";
}

/** Pull the message and code out of an API error body. The API answers most
 *  failures with `{error, code}`, where `error` IS the human text (e.g.
 *  `{error: "Unauthorized"}`) — a proxy in front of it may answer with plain
 *  text or nothing, so the body is kept whichever shape it took and the
 *  message is left undefined when there is none worth surfacing. A few
 *  bodies (e.g. `spend_cap_reached`) instead use `error` as a machine code
 *  and carry the human text in its own `message` field — when both a string
 *  `error` and a string `message` are present, `message` wins. */
export function parseErrorEnvelope(text: string): {
	message?: string;
	code?: string;
	body: unknown;
} {
	if (text.length === 0) return { body: undefined };
	try {
		const json = JSON.parse(text);
		let message: string | undefined;
		let code: string | undefined;
		if (json && typeof json === "object") {
			const err = json.error ?? json.message;
			if (
				typeof err === "string" &&
				typeof json.message === "string" &&
				json.message.length > 0
			) {
				message = json.message;
			} else if (typeof err === "string" && err.length > 0) message = err;
			else if (err && typeof err === "object") message = JSON.stringify(err);
			if (typeof json.code === "string") code = json.code;
		}
		return { message, code, body: json };
	} catch {
		return { message: text, body: text };
	}
}

export abstract class BaseClient {
	protected baseUrl: string;
	protected apiKey?: string;
	protected origin: "cli" | "mcp" | "session";
	protected fetchImpl: FetchLike;
	protected requestTimeoutMs: number;
	protected etagCache: EtagCache | null;
	private readonly etagScope: string;

	constructor(options: Partial<SecondLayerOptions> = {}) {
		this.baseUrl = resolveBaseUrl(options.baseUrl, options.apiKey);
		this.apiKey = resolveApiKey(options.apiKey, this.baseUrl);
		this.origin = options.origin ?? "cli";
		this.etagScope = this.apiKey
			? createHash("sha256").update(this.apiKey).digest("hex").slice(0, 16)
			: "anon";
		this.requestTimeoutMs =
			options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
		// Bind the global so a bare `fetch` reference doesn't lose its Request
		// context on runtimes where fetch is a method (workerd, older Node).
		this.fetchImpl = options.fetchImpl ?? ((...args) => fetch(...args));
		this.etagCache =
			options.etagCache === false
				? null
				: (options.etagCache ?? new MemoryEtagCache());
	}

	static authHeaders(apiKey?: string): Record<string, string> {
		const headers: Record<string, string> = {
			"Content-Type": "application/json",
		};
		if (apiKey) {
			headers.Authorization = `Bearer ${apiKey}`;
		}
		return headers;
	}

	protected async request<T>(
		method: string,
		path: string,
		body?: unknown,
		opts: RequestOptions = {},
	): Promise<T> {
		return this.withRequestBudget(opts.signal, async (signal) => {
			const cacheKey =
				method === "GET" && this.etagCache
					? `${this.etagScope}:${this.baseUrl}${path}`
					: null;
			const cached = cacheKey ? await this.etagCache?.get(cacheKey) : undefined;
			const response = await this.fetchResponse(
				method,
				path,
				body,
				signal,
				cached ? { "If-None-Match": cached.etag } : undefined,
			);
			if (response.status === 204) {
				return undefined as T;
			}
			if (response.status === 304) {
				// The server only answers 304 to a validator we sent, and it meters
				// nothing for it. The page is the one we already hold; its `tip`
				// field is as of the first read, since the ETag excludes the tip.
				if (!cached) {
					throw new ApiError(304, "Not Modified without a cached copy");
				}
				return JSON.parse(cached.body) as T;
			}
			const etag = cacheKey ? response.headers.get("ETag") : null;
			if (!cacheKey || !etag) {
				return (await raceAbort(response.json(), signal)) as T;
			}
			const text = await raceAbort(response.text(), signal);
			await this.etagCache?.set(cacheKey, { etag, body: text });
			return JSON.parse(text) as T;
		});
	}

	/** Like `request`, but maps a 404 to `null` instead of throwing — the one
	 *  place that owns the "absent resource" rule for `get*` accessors. */
	protected async requestOrNull<T>(
		method: string,
		path: string,
		body?: unknown,
		opts: RequestOptions = {},
	): Promise<T | null> {
		try {
			return await this.request<T>(method, path, body, opts);
		} catch (err) {
			if (err instanceof ApiError && err.status === 404) return null;
			throw err;
		}
	}

	protected async requestText(
		method: string,
		path: string,
		body?: unknown,
		opts: RequestOptions = {},
	): Promise<string> {
		return this.withRequestBudget(opts.signal, async (signal) => {
			const response = await this.fetchResponse(method, path, body, signal);
			return raceAbort(response.text(), signal);
		});
	}

	/** Run one request under the caller's signal plus the per-request timeout.
	 *  One combined signal covers the fetch and the body read, so a socket that
	 *  stalls mid-body times out the same way one that never answers does. A
	 *  timeout rejects with a retryable `ApiError`; a caller abort rejects with
	 *  the signal's reason so loops can tell "stop" from "try again". */
	private async withRequestBudget<T>(
		callerSignal: AbortSignal | undefined,
		run: (signal: AbortSignal) => Promise<T>,
	): Promise<T> {
		const controller = new AbortController();
		let timedOut = false;
		const forward = () =>
			controller.abort(callerSignal?.reason ?? abortError());
		if (callerSignal?.aborted) forward();
		else callerSignal?.addEventListener("abort", forward, { once: true });
		const timer =
			this.requestTimeoutMs > 0
				? setTimeout(() => {
						timedOut = true;
						controller.abort(abortError());
					}, this.requestTimeoutMs)
				: undefined;
		try {
			return await run(controller.signal);
		} catch (err) {
			if (timedOut && !callerSignal?.aborted) {
				throw new ApiError(
					0,
					`No response from ${this.baseUrl} within ${this.requestTimeoutMs}ms. Retryable. Raise requestTimeoutMs for slow filtered reads.`,
					undefined,
					"REQUEST_TIMEOUT",
					{ retryable: true, cause: err instanceof Error ? err : undefined },
				);
			}
			throw err;
		} finally {
			if (timer !== undefined) clearTimeout(timer);
			callerSignal?.removeEventListener("abort", forward);
		}
	}

	/** Issue the HTTP request and map non-2xx statuses onto the error family.
	 *  `signal` is the combined caller-plus-timeout signal from `request*`;
	 *  subclasses that stream a body call this directly and read it themselves. */
	protected async fetchResponse(
		method: string,
		path: string,
		body?: unknown,
		signal?: AbortSignal,
		extraHeaders?: Record<string, string>,
	): Promise<Response> {
		const url = `${this.baseUrl}${path}`;
		const headers = {
			...BaseClient.authHeaders(this.apiKey),
			...extraHeaders,
		};
		headers["x-sl-origin"] = this.origin;

		// Serialize the body BEFORE the network try so a body-encoding error
		// (e.g. unsupported BigInt) isn't misreported as "Cannot reach API".
		// BigInts are stringified — server schemas accept jsonb so the value
		// reaches the server intact, and any field that needs an actual bigint
		// at runtime is rehydrated by the consuming module (subgraph handler
		// code preserves the literal). See packages/subgraphs source-matcher
		// for the post-load shape.
		let serializedBody: string | undefined;
		if (body !== undefined && body !== null) {
			try {
				serializedBody = JSON.stringify(body, (_key, value) =>
					typeof value === "bigint" ? value.toString() : value,
				);
			} catch (err) {
				const detail = err instanceof Error ? err.message : String(err);
				throw new ApiError(
					0,
					`Failed to serialize request body: ${detail}`,
					undefined,
					undefined,
					{ retryable: false },
				);
			}
		}

		let response: Response;
		try {
			const pending = this.fetchImpl(url, {
				method,
				headers,
				body: serializedBody,
				signal,
			});
			response = signal ? await raceAbort(pending, signal) : await pending;
		} catch (err) {
			if (signal?.aborted) throw err;
			throw unreachableApiError(this.baseUrl, err);
		}

		if (response.status === 304) return response;

		if (!response.ok) {
			// Read the envelope once for every failure status. The API answers
			// 401 and 503 with `{error, code}` too (a revoked token, an index
			// still catching up), and that code is what a caller branches on.
			const errorBody = signal
				? await raceAbort(response.text(), signal)
				: await response.text();
			const envelope = parseErrorEnvelope(errorBody);
			const retryAfter = response.headers.get("Retry-After") ?? undefined;

			if (response.status === 401) {
				throw new AuthError(
					envelope.message ?? "API key invalid or expired.",
					envelope.body,
					envelope.code,
				);
			}

			const planRefusal = contractStatePlanRequiredFrom(
				response.status,
				envelope.body,
				envelope.message,
			);
			if (planRefusal) throw planRefusal;

			if (response.status === 429) {
				const fallback = retryAfter
					? `Rate limited. Wait ${retryAfter} seconds.`
					: "Rate limited. Try again later.";
				throw new RateLimitError(
					envelope.message ?? fallback,
					retryAfter,
					envelope.body,
					envelope.code,
				);
			}

			if (response.status >= 500) {
				const retryAfterSeconds = parseRetryAfter(retryAfter);
				throw new ApiError(
					response.status,
					envelope.message ??
						`Server error. Try again or check status at ${this.baseUrl}/health`,
					envelope.body,
					envelope.code,
					retryAfterSeconds !== undefined ? { retryAfterSeconds } : {},
				);
			}

			throw new ApiError(
				response.status,
				envelope.message ?? `HTTP ${response.status}`,
				envelope.body,
				envelope.code,
			);
		}

		return response;
	}
}
