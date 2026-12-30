/**
 * Read-only. Free. The caller sends a manifest URL, never chain bytes. Identity
 * digests only (`raw`); `--deep` / semantic replay is CLI. Signature failure is
 * HTTP 200 `unanchored`, never 500 and never `clean`.
 *
 * Raw tables live on SOURCE (`getSourceDb`). TARGET is the tenant/control plane
 * and is empty under the dual-DB split — digesting it would "verify" nothing.
 */

import { ARCHIVE_DATASETS } from "@secondlayer/shared/archive/datasets";
import {
	type RangeComparison,
	type RangeDigest,
	type RangeDigestDataset,
	compareRangeDigests,
	computeRangeDigest as defaultComputeRangeDigest,
} from "@secondlayer/shared/archive/range-digest";
import {
	type ArchiveManifest,
	type LoadReferenceOptions,
	OFFICIAL_ARCHIVE_HOST,
	checkSignature,
	loadReference,
	resolveArchivePublicKey,
} from "@secondlayer/shared/archive/reference";
import {
	type VerifyTarget,
	datasetMatchesTarget,
	parseVerifyTarget,
} from "@secondlayer/shared/coverage";
import { getSourceDb as defaultGetSourceDb } from "@secondlayer/shared/db";
import {
	AuthorizationError,
	RateLimitError,
	ValidationError,
} from "@secondlayer/shared/errors";
import { logger } from "@secondlayer/shared/logger";
import { isPlatformMode } from "@secondlayer/shared/mode";
import { Hono, type MiddlewareHandler } from "hono";
import { createApiKeyTokenStore } from "../auth/api-key-store.ts";
import { getClientIp, ipBucket } from "../auth/http.ts";
import { isKeyLive } from "../auth/key-state.ts";
import {
	TRIAL_KEY_READ_ONLY_DETAILS,
	TRIAL_KEY_READ_ONLY_MESSAGE,
} from "../auth/middleware.ts";
import { setRateLimitHeaders } from "../auth/rate-limit-headers.ts";
import { getRateLimitStore } from "../auth/rate-limit-store.ts";
import {
	DEFAULT_INDEX_TOKENS,
	INDEX_READ_SCOPE,
	type IndexEnv,
	type IndexTokenStore,
	indexBearerAuth,
} from "../index/auth.ts";
import { InvalidJSONError } from "../middleware/error.ts";

/** Cap on ranges digested per request, with or without a height window.
 *  CLI can still walk the full chain; HTTP must not hold a proxy open for 90s+. */
export const MAX_RANGES_PER_REQUEST = 40;

/** 40 ranges of 50k blocks: one request digests at most what it did before,
 *  window or not. Revisit if the archive partition size changes. */
export const MAX_HEIGHTS_PER_REQUEST = 2_000_000;

const MAX_MANIFEST_BYTES = 16 * 1024 * 1024;

/** Hosted fairness: each digest is a row_number() + md5 pass over the chain DB. */
export const ARCHIVE_VERIFY_RATE_LIMITS = {
	account: { limit: 6, windowMs: 60_000 },
	anonymous: { limit: 0, windowMs: 60_000 },
} as const;

const DEFAULT_ARCHIVE_VERIFY_TOKEN_STORE: IndexTokenStore =
	createApiKeyTokenStore({
		staticTokens: DEFAULT_INDEX_TOKENS,
		requiredScope: INDEX_READ_SCOPE,
		product: "sentinel",
		lookupApiKey: async (tokenHash, _product, getDb) => {
			if (!isPlatformMode()) return null;
			const row = await getDb()
				.selectFrom("api_keys")
				.select([
					"id",
					"account_id",
					"status",
					"expires_at",
					"tier",
					"product",
					"allowed_subgraph",
				])
				.where("key_hash", "=", tokenHash)
				.where("product", "in", ["account", "docs", "tenant"])
				.executeTakeFirst();
			if (!row) return null;
			if (!isKeyLive(row)) return null;
			if (row.product === "docs") {
				throw new AuthorizationError(
					TRIAL_KEY_READ_ONLY_MESSAGE,
					TRIAL_KEY_READ_ONLY_DETAILS,
				);
			}
			if (row.allowed_subgraph !== null) {
				throw new AuthorizationError(
					"Subgraph-scoped keys can only read their assigned subgraph.",
				);
			}
			return {
				id: row.id,
				account_id: row.account_id,
				status: row.status,
				expires_at: row.expires_at,
				tier: row.tier === "internal" ? "internal" : "free",
				allowed_subgraph: row.allowed_subgraph,
			};
		},
	});

function archiveVerifyRateLimit(): MiddlewareHandler<IndexEnv> {
	return async (c, next) => {
		if (!isPlatformMode()) return next();
		const tenant = c.get("indexTenant");
		if (tenant?.tier === "internal") return next();
		const { limit, windowMs } = tenant
			? ARCHIVE_VERIFY_RATE_LIMITS.account
			: ARCHIVE_VERIFY_RATE_LIMITS.anonymous;
		const key = tenant
			? `archive-verify:${tenant.tenant_id}`
			: `archive-verify:anon:${ipBucket(getClientIp(c))}`;
		const result = await getRateLimitStore().check(key, limit, windowMs, {
			failClosed: true,
		});
		setRateLimitHeaders(c, "archive-verify", limit, windowMs, result);
		if (!result.allowed) {
			throw new RateLimitError("Rate limit exceeded");
		}
		return next();
	};
}

const RAW_DATASETS = new Set<string>(ARCHIVE_DATASETS);

export type ArchiveVerifyRouterOptions = {
	fetchImpl?: LoadReferenceOptions["fetchImpl"];
	computeRangeDigest?: typeof defaultComputeRangeDigest;
	getSourceDb?: typeof defaultGetSourceDb;
	resolvePublicKey?: typeof resolveArchivePublicKey;
	tokens?: IndexTokenStore;
};

type VerifyRangeStatus =
	| "match"
	| "digest-mismatch"
	| "count-mismatch"
	| "missing";

type VerifyResponse = {
	status: "clean" | "diverged" | "unanchored";
	target: string;
	against: string;
	signature: { verified: boolean; reason?: string };
	coverage?: { from_block: number; to_block: number };
	ranges: Array<{
		dataset: string;
		from_block: number;
		to_block: number;
		status: VerifyRangeStatus;
		expected_digest: string | null;
		actual_digest: string | null;
	}>;
	reason?: string;
};

function isHttpsUrl(value: string): boolean {
	try {
		return new URL(value).protocol === "https:";
	} catch {
		return false;
	}
}

function isRangeDigestDataset(value: string): value is RangeDigestDataset {
	return RAW_DATASETS.has(value);
}

function parseHeight(value: unknown, field: string): number {
	if (!Number.isSafeInteger(value) || (value as number) < 0) {
		throw new ValidationError(`${field} must be a non-negative integer`);
	}
	return value as number;
}

function rangeStatus(status: RangeComparison["status"]): VerifyRangeStatus {
	return status === "missing-locally" ? "missing" : status;
}

function coverageOf(
	ranges: Array<{ from_block: number; to_block: number }>,
): { from_block: number; to_block: number } | undefined {
	if (ranges.length === 0) return undefined;
	return {
		from_block: Math.min(...ranges.map((r) => r.from_block)),
		to_block: Math.max(...ranges.map((r) => r.to_block)),
	};
}

function unanchored(
	against: string,
	target: string,
	signature: { verified: boolean; reason?: string },
	reason: string,
): VerifyResponse {
	return {
		status: "unanchored",
		target,
		against,
		signature,
		ranges: [],
		reason,
	};
}

type ParsedBody = {
	against: string;
	target: string;
	fromBlock?: number;
	toBlock?: number;
	insecure: boolean;
	publicKeyPem?: string;
};

function parseBody(raw: unknown): ParsedBody {
	if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
		throw new ValidationError("Body must be a JSON object");
	}
	const body = raw as Record<string, unknown>;
	if (typeof body.against !== "string" || body.against.length === 0) {
		throw new ValidationError("against is required");
	}
	if (!isHttpsUrl(body.against)) {
		throw new ValidationError(
			"against must be an https URL (local paths are not accepted)",
		);
	}
	if (body.target !== undefined && typeof body.target !== "string") {
		throw new ValidationError("target must be a string");
	}
	if (body.insecure !== undefined && typeof body.insecure !== "boolean") {
		throw new ValidationError("insecure must be a boolean");
	}
	if (
		body.public_key_pem !== undefined &&
		typeof body.public_key_pem !== "string"
	) {
		throw new ValidationError("public_key_pem must be a string");
	}
	const fromBlock =
		body.from_block === undefined
			? undefined
			: parseHeight(body.from_block, "from_block");
	const toBlock =
		body.to_block === undefined
			? undefined
			: parseHeight(body.to_block, "to_block");
	if (fromBlock !== undefined && toBlock !== undefined && toBlock < fromBlock) {
		throw new ValidationError("to_block must be >= from_block");
	}
	return {
		against: body.against,
		target: body.target ?? "raw",
		fromBlock,
		toBlock,
		insecure: body.insecure === true,
		publicKeyPem:
			typeof body.public_key_pem === "string" && body.public_key_pem.length > 0
				? body.public_key_pem
				: undefined,
	};
}

export function createArchiveVerifyRouter(
	opts: ArchiveVerifyRouterOptions = {},
): Hono<IndexEnv> {
	const fetchImpl = opts.fetchImpl;
	const computeRangeDigest =
		opts.computeRangeDigest ?? defaultComputeRangeDigest;
	const getSourceDb = opts.getSourceDb ?? defaultGetSourceDb;
	const resolvePublicKey = opts.resolvePublicKey ?? resolveArchivePublicKey;

	const app = new Hono<IndexEnv>();
	app.use(
		"*",
		indexBearerAuth({
			tokens: opts.tokens ?? DEFAULT_ARCHIVE_VERIFY_TOKEN_STORE,
		}),
	);

	app.post("/verify", archiveVerifyRateLimit(), async (c) => {
		const raw = await c.req.json().catch(() => {
			throw new InvalidJSONError();
		});
		const parsed = parseBody(raw);
		const hosted = isPlatformMode();
		if (hosted) {
			if (parsed.insecure) {
				throw new ValidationError(
					"insecure is not accepted on the hosted API; run `secondlayer verify --insecure` against your own instance",
				);
			}
			if (parsed.publicKeyPem) {
				throw new ValidationError(
					"public_key_pem is not accepted on the hosted API; the platform key is used",
				);
			}
			if (new URL(parsed.against).hostname !== OFFICIAL_ARCHIVE_HOST) {
				throw new ValidationError(
					`against must be on ${OFFICIAL_ARCHIVE_HOST} on the hosted API`,
				);
			}
		}
		let target: VerifyTarget;
		try {
			target = parseVerifyTarget(parsed.target);
		} catch (err) {
			throw new ValidationError(
				err instanceof Error ? err.message : "invalid target",
			);
		}
		const targetLabel =
			target.kind === "decode"
				? `decode:${target.name}`
				: target.kind === "subgraph"
					? `subgraph:${target.name}`
					: target.kind;

		let publicKey: string | undefined;
		try {
			publicKey = await resolvePublicKey({
				explicitPem: parsed.publicKeyPem,
				envPem:
					process.env.ARCHIVE_SIGNING_PUBLIC_KEY ??
					process.env.STREAMS_SIGNING_PUBLIC_KEY,
				allowHostedApi: hosted,
			});
		} catch {
			publicKey = parsed.publicKeyPem;
		}
		if (!publicKey) {
			return c.json(
				unanchored(
					parsed.against,
					targetLabel,
					{ verified: false, reason: "no public key" },
					"no public key",
				),
			);
		}

		let manifest: ArchiveManifest;
		try {
			({ manifest } = await loadReference(parsed.against, {
				publicKeyPem: publicKey,
				fetchImpl,
				redirect: "manual",
				maxBytes: MAX_MANIFEST_BYTES,
			}));
		} catch (err) {
			let reason = err instanceof Error ? err.message : "could not fetch";
			if (hosted) {
				// Fetch errors can carry internal addresses; the operator reads
				// the log, the caller gets a fixed string.
				logger.warn("archive_verify.fetch_failed", {
					against: parsed.against,
					error: reason,
				});
				reason = "could not fetch or read the manifest";
			}
			return c.json(
				unanchored(
					parsed.against,
					targetLabel,
					{ verified: false, reason },
					reason,
				),
			);
		}

		const signature = checkSignature(manifest, publicKey, parsed.insecure);
		if (!signature.verified && !parsed.insecure) {
			return c.json(
				unanchored(
					parsed.against,
					targetLabel,
					signature,
					signature.reason ?? "signature did not verify",
				),
			);
		}

		const reference = (manifest.range_digests ?? []).filter((d) => {
			if (!isRangeDigestDataset(d.dataset)) return false;
			if (!datasetMatchesTarget(d.dataset, target)) return false;
			if (parsed.fromBlock !== undefined && d.to_block < parsed.fromBlock)
				return false;
			if (parsed.toBlock !== undefined && d.from_block > parsed.toBlock)
				return false;
			return true;
		});
		if (reference.length === 0) {
			return c.json(
				unanchored(parsed.against, targetLabel, signature, "no digests"),
			);
		}

		const hasWindow =
			parsed.fromBlock !== undefined || parsed.toBlock !== undefined;
		if (reference.length > MAX_RANGES_PER_REQUEST) {
			throw new ValidationError(
				hasWindow
					? `Too many ranges in this window (max ${MAX_RANGES_PER_REQUEST}). Narrow from_block and to_block.`
					: `Too many ranges to verify without a height window (max ${MAX_RANGES_PER_REQUEST}). Pass from_block and to_block.`,
			);
		}
		let heights = 0;
		for (const range of reference) {
			if (range.to_block < range.from_block) {
				throw new ValidationError(
					"Manifest holds a range whose to_block is below its from_block",
				);
			}
			heights += range.to_block - range.from_block + 1;
		}
		if (heights > MAX_HEIGHTS_PER_REQUEST) {
			throw new ValidationError(
				`Too many heights in one request (max ${MAX_HEIGHTS_PER_REQUEST}). Narrow from_block and to_block.`,
			);
		}

		const db = getSourceDb();
		const local: RangeDigest[] = [];
		for (const range of reference) {
			local.push(
				await computeRangeDigest(
					db,
					range.dataset,
					range.from_block,
					range.to_block,
				),
			);
		}
		const comparisons = compareRangeDigests(local, reference);
		const ranges = comparisons.map((row) => ({
			dataset: row.dataset,
			from_block: row.from_block,
			to_block: row.to_block,
			status: rangeStatus(row.status),
			expected_digest: row.expected_digest,
			actual_digest: row.actual_digest,
		}));
		const diverged = ranges.some((row) => row.status !== "match");
		const body: VerifyResponse = {
			status: diverged ? "diverged" : "clean",
			target: targetLabel,
			against: parsed.against,
			signature,
			coverage: coverageOf(ranges),
			ranges,
		};
		return c.json(body);
	});

	return app;
}

export default createArchiveVerifyRouter();
