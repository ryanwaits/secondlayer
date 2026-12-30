const DOCS_BASE = "https://www.secondlayer.tools";

/** Options accepted by every error in the family. */
export interface SecondLayerErrorOptions {
	cause?: Error;
	details?: string;
	/** Stable machine-readable code (e.g. `UPGRADE_REQUIRED`). */
	code?: string;
	/** Docs page that explains this failure and its fix. */
	docsUrl?: string;
	/** Extra context lines appended to the message (DDL to run, next steps). */
	metaMessages?: string[];
	/** Whether retrying the SAME request can succeed (429/5xx/network). */
	retryable?: boolean;
	/** Parsed `Retry-After`, in seconds — set on rate limits that carry it. */
	retryAfterSeconds?: number;
}

/**
 * Root of the SDK error family. Implements the same protocol as `BaseError`
 * in `@secondlayer/stacks` (`shortMessage`, `cause`, `toJSON`) so a failed
 * chain read and a failed platform read serialize and introspect identically.
 * It intentionally does NOT extend that class: cross-package `instanceof` is
 * unreliable under per-package bundling anyway (match on `code`/`name` across
 * packages).
 *
 * `retryable` is the signal the consume loops act on: 429/5xx/network are
 * retryable, 4xx and body-serialization failures are not.
 */
export class SecondLayerError extends Error {
	override name = "SecondLayerError";
	/** The one-line failure, without the appended context blocks. */
	shortMessage: string;
	code?: string;
	docsUrl?: string;
	metaMessages?: string[];
	retryable: boolean;
	retryAfterSeconds?: number;

	constructor(shortMessage: string, options: SecondLayerErrorOptions = {}) {
		const detailBlocks = [
			...(options.metaMessages ?? []),
			...(options.details ? [options.details] : []),
			...(options.docsUrl ? [`Docs: ${options.docsUrl}`] : []),
		];
		const message = [
			shortMessage,
			detailBlocks.length > 0 ? `\n${detailBlocks.join("\n")}` : "",
		].join("");
		super(message, options.cause ? { cause: options.cause } : undefined);
		this.shortMessage = shortMessage;
		this.code = options.code;
		this.docsUrl = options.docsUrl;
		this.metaMessages = options.metaMessages;
		this.retryable = options.retryable ?? false;
		this.retryAfterSeconds = options.retryAfterSeconds;
	}

	/**
	 * Walk the cause chain. With a predicate, returns the first error matching
	 * it (or `null`); without one, returns the deepest cause. Mirrors viem's
	 * `error.walk()` so cross-library error handling reads the same.
	 */
	walk(fn?: (err: unknown) => boolean): unknown {
		// biome-ignore lint/suspicious/noExplicitAny: cause chains are untyped by nature
		let err: any = this;
		let last: unknown = this;
		while (err != null) {
			if (fn?.(err)) return err;
			last = err;
			err = err.cause;
		}
		return fn ? null : last;
	}

	toJSON(): {
		name: string;
		message: string;
		shortMessage: string;
		cause: string | undefined;
		code: string | undefined;
		docsUrl: string | undefined;
		retryable: boolean;
		retryAfterSeconds: number | undefined;
	} {
		return {
			name: this.name,
			message: this.message,
			shortMessage: this.shortMessage,
			cause: this.cause instanceof Error ? this.cause.message : undefined,
			code: this.code,
			docsUrl: this.docsUrl,
			retryable: this.retryable,
			retryAfterSeconds: this.retryAfterSeconds,
		};
	}
}

/** Retryability of an HTTP status: 429 and 5xx are transient. An asleep stack
 *  is not: retrying the same read never starts it. */
function statusRetryable(status: number, code?: string): boolean {
	if (code === "STACK_ASLEEP") return false;
	return status === 429 || status >= 500;
}

function docsFor(status: number, code?: string): string | undefined {
	if (code === "UPGRADE_REQUIRED" || status === 402)
		return `${DOCS_BASE}/docs/authentication#what-it-costs`;
	if (status === 429 || status === 401)
		return `${DOCS_BASE}/docs/authentication`;
	return undefined;
}

/**
 * Error thrown by {@link SecondLayer} when an API request fails.
 * Includes the HTTP status code for programmatic error handling.
 *
 * @example
 * ```ts
 * try {
 *   await client.subgraphs.status("my-subgraph");
 * } catch (err) {
 *   if (err instanceof ApiError && err.status === 404) {
 *     console.log("Subgraph not found");
 *   }
 * }
 * ```
 */
export class ApiError extends SecondLayerError {
	constructor(
		/** HTTP status code (0 for network errors). */
		public status: number,
		message: string,
		/** Raw response body (parsed JSON if possible) — preserved for callers that need error details. */
		public body?: unknown,
		/** Stable machine-readable code from the API's `{error, code}` error envelope. */
		code?: string,
		options: SecondLayerErrorOptions = {},
	) {
		super(message, {
			code,
			retryable: options.retryable ?? statusRetryable(status, code),
			docsUrl: options.docsUrl ?? docsFor(status, code),
			...(options.cause ? { cause: options.cause } : {}),
			...(options.details ? { details: options.details } : {}),
			...(options.metaMessages ? { metaMessages: options.metaMessages } : {}),
			...(options.retryAfterSeconds !== undefined
				? { retryAfterSeconds: options.retryAfterSeconds }
				: {}),
		});
		this.name = "ApiError";
	}

	/** The API's `request_id` for this failure (from the error body), when sent.
	 *  Quote it when reporting a failed call. */
	get requestId(): string | undefined {
		const b = this.body;
		return b &&
			typeof b === "object" &&
			typeof (b as { request_id?: unknown }).request_id === "string"
			? (b as { request_id: string }).request_id
			: undefined;
	}

	override toJSON(): ReturnType<SecondLayerError["toJSON"]> & {
		status: number;
		requestId: string | undefined;
	} {
		return {
			...super.toJSON(),
			status: this.status,
			requestId: this.requestId,
		};
	}
}

function extractErrorHint(body: unknown): string | undefined {
	if (!body || typeof body !== "object") return undefined;
	const details = (body as { details?: unknown }).details;
	if (!details || typeof details !== "object") return undefined;
	const hint = (details as { hint?: unknown }).hint;
	return typeof hint === "string" && hint.trim().length > 0
		? hint.trim()
		: undefined;
}

function appendErrorHint(message: string, body: unknown): string {
	const hint = extractErrorHint(body);
	if (!hint || message.includes(hint)) return message;
	return `${message} ${hint}`;
}

/** Thrown on a 401 by both the instance clients and Streams. Carries the
 *  server's `{error, code}` envelope when it sent one, so a revoked token reads
 *  differently from a missing one. */
export class AuthError extends ApiError {
	override readonly status = 401 as const;

	constructor(
		message = "API key invalid or expired.",
		body?: unknown,
		code?: string,
	) {
		super(401, appendErrorHint(message, body), body, code);
		this.name = "AuthError";
	}
}

/** Thrown on a 429 by both the instance clients and Streams. `retryable`,
 *  with `retryAfterSeconds` parsed from the `Retry-After` header when sent. */
export class RateLimitError extends ApiError {
	override readonly status = 429 as const;

	constructor(
		message = "Rate limited. Try again later.",
		/** Raw `Retry-After` header value (seconds or HTTP-date). */
		readonly retryAfter?: string,
		body?: unknown,
		code?: string,
	) {
		super(429, message, body, code, {
			retryable: true,
			retryAfterSeconds: parseRetryAfter(retryAfter),
		});
		this.name = "RateLimitError";
	}
}

/** Thrown on a 4xx the caller can fix (bad cursor, bad params). Never retried.
 *  `code` is the server's machine-readable code when the envelope carried one. */
export class ValidationError extends ApiError {
	constructor(message: string, status: number, body?: unknown, code?: string) {
		super(status, message, body, code, { retryable: false });
		this.name = "ValidationError";
	}
}

/** Thrown when an archive manifest signature is missing or does not verify. */
export class ArchiveSignatureError extends SecondLayerError {
	constructor(message = "Archive manifest signature is missing or invalid.") {
		super(message, { code: "ARCHIVE_SIGNATURE", retryable: false });
		this.name = "ArchiveSignatureError";
	}
}

/** Thrown on a 401 from the archive ops host (quote/fetch/credits). */
export class ArchiveAuthError extends SecondLayerError {
	constructor(message = "Archive ops request was not authenticated.") {
		super(message, { code: "ARCHIVE_AUTH", retryable: false });
		this.name = "ArchiveAuthError";
	}
}

/** Thrown on a 402 `contract_state_plan_required`: archive `state_writes` partitions, and hosted webhooks or subgraphs on contract state, need the Contract state plan. Reading and simulating contract state do not. */
export class ContractStatePlanRequiredError extends SecondLayerError {
	upgradeUrl?: string;
	constructor(
		message = "State writes need the Contract state plan.",
		upgradeUrl?: string,
	) {
		super(message, {
			code: "CONTRACT_STATE_PLAN_REQUIRED",
			retryable: false,
		});
		this.name = "ContractStatePlanRequiredError";
		this.upgradeUrl = upgradeUrl;
	}
}

export function contractStatePlanRequiredFrom(
	status: number,
	body: unknown,
	message: string | undefined,
): ContractStatePlanRequiredError | null {
	if (
		status !== 402 ||
		!body ||
		typeof body !== "object" ||
		(body as { error?: unknown }).error !== "contract_state_plan_required"
	) {
		return null;
	}
	const upgradeUrl = (body as { upgrade_url?: unknown }).upgrade_url;
	return new ContractStatePlanRequiredError(
		message,
		typeof upgradeUrl === "string" ? upgradeUrl : undefined,
	);
}

/** Thrown on a 503 when the archive fetch gate is unconfigured. */
export class ArchiveGateNotConfiguredError extends SecondLayerError {
	constructor(message = "The archive gate is not configured on the server.") {
		super(message, { code: "ARCHIVE_GATE_NOT_CONFIGURED", retryable: false });
		this.name = "ArchiveGateNotConfiguredError";
	}
}

/** Parse a `Retry-After` header: delta-seconds or an HTTP-date. */
export function parseRetryAfter(value?: string | null): number | undefined {
	if (!value) return undefined;
	const seconds = Number(value);
	if (Number.isFinite(seconds) && seconds >= 0) return seconds;
	const date = Date.parse(value);
	if (!Number.isNaN(date)) return Math.max(0, (date - Date.now()) / 1000);
	return undefined;
}
