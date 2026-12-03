import type { LoadedReference } from "@secondlayer/shared/archive/reference";
import {
	CliHttpError,
	httpArchiveOpsAnon,
	resolveArchiveOpsBearer,
} from "./http.ts";
import { note } from "./output.ts";

/**
 * The official hosted archive's host. Exported so the predicate is testable
 * against a real string and so the constant has exactly one definition.
 */
export const OFFICIAL_ARCHIVE_HOST = "archive.secondlayer.tools";

/**
 * True only when `reference` is a remote manifest served from the official
 * archive host. Everything else — mirrors, localhost, local file paths — is
 * free and must never reach this module's HTTP seam.
 */
export function isOfficialArchive(reference: {
	isRemote: boolean;
	origin: string;
}): boolean {
	if (!reference.isRemote) return false;
	try {
		return new URL(reference.origin).hostname === OFFICIAL_ARCHIVE_HOST;
	} catch {
		return false;
	}
}

/** Whether an archive fetch is a bootstrap or a repair. */
export type ArchiveFlow = "bootstrap" | "repair";

type FetchResponseBody = {
	urls: Array<{ path: string; url: string; expires_at: string }>;
};

const PLAN_REQUIRED_CODE = "contract_state_plan_required";

export const STATE_WRITES_SKIPPED_NOTE =
	"State writes need the Contract state plan: https://www.secondlayer.tools/pricing#plans. Skipped.";

export const ARCHIVE_GATE_NOT_CONFIGURED_MESSAGE =
	"the archive gate is not configured on the server; contact the operator";

export function confirmationRequiredPayload(): {
	code: "CONFIRMATION_REQUIRED";
	message: string;
} {
	return {
		code: "CONFIRMATION_REQUIRED",
		message:
			"Nothing was fetched. Re-run with -y to approve this fetch; --json never stands in for -y.",
	};
}

export type ArchiveGateDeps = {
	postArchiveFetch: (body: {
		paths: string[];
		flow: ArchiveFlow;
	}) => Promise<FetchResponseBody>;
};

async function postArchiveFetch(body: {
	paths: string[];
	flow: ArchiveFlow;
}): Promise<FetchResponseBody> {
	const { bearer } = await resolveArchiveOpsBearer();
	const request = (token: string | undefined) =>
		httpArchiveOpsAnon<FetchResponseBody>("/api/archive/fetch", {
			method: "POST",
			body,
			headers: token ? { authorization: `Bearer ${token}` } : {},
		});
	try {
		return await request(bearer);
	} catch (err) {
		if (bearer && err instanceof CliHttpError && err.status === 401) {
			return request(undefined);
		}
		throw err;
	}
}

const defaultDeps: ArchiveGateDeps = { postArchiveFetch };

export function isStateWritesPlanRefusal(err: unknown): boolean {
	return (
		err instanceof CliHttpError &&
		err.status === 402 &&
		err.body.error === PLAN_REQUIRED_CODE
	);
}

export async function withoutStateWritesUnlessPlan(
	reference: LoadedReference,
	deps: ArchiveGateDeps = defaultDeps,
): Promise<LoadedReference> {
	const probe = (reference.manifest.partitions ?? []).find(
		(p) => p.dataset === "state_writes",
	);
	if (!isOfficialArchive(reference) || !probe) return reference;
	try {
		await deps.postArchiveFetch({ paths: [probe.path], flow: "bootstrap" });
		return reference;
	} catch (err) {
		if (!isStateWritesPlanRefusal(err)) throw err;
	}
	note(STATE_WRITES_SKIPPED_NOTE);
	const { partitions, zero_record_ranges, ...rest } = reference.manifest;
	return {
		...reference,
		manifest: {
			...rest,
			partitions: (partitions ?? []).filter(
				(p) => p.dataset !== "state_writes",
			),
			zero_record_ranges: (
				(zero_record_ranges as Array<{ dataset: string }> | undefined) ?? []
			).filter((z) => z.dataset !== "state_writes"),
		},
	};
}

/**
 * `fetchVerifiedPartition`'s gate parameter shape — kept structural (no
 * import from `archive-reference.ts`) so the two modules stay decoupled.
 * `forceRefresh` backs expiry recovery: the caller sets it after a
 * downstream 403 on a previously-returned URL, to bypass this fetcher's
 * cache and force a fresh presign.
 */
export type ArchiveGate = {
	getUrl(path: string, opts?: { forceRefresh?: boolean }): Promise<string>;
};

/** URLs page in batches of 16, not the server's max of 64: presigned URLs
 *  expire in 900s (`ARCHIVE_PRESIGN_TTL_SECONDS`) and events partitions COPY
 *  slowly, so a batch must be fully consumable within the TTL. */
const FETCH_BATCH_SIZE = 16;

/** A cached URL with less than this long to live is re-issued before it is
 *  handed out, so a slow COPY never starts a download on a URL that expires
 *  mid-transfer. Re-issue is free. */
export const PRESIGN_REFRESH_MARGIN_MS = 60_000;

type CachedUrl = { url: string; expiresAt: number | null };

/**
 * Build a lazy, paged URL source over `paths`: the first `getUrl` for an
 * un-fetched batch of 16 triggers that batch's presign; every other
 * path in the batch is then served from cache with no further network call.
 *
 * `paths` must be in consumption order. The batches are contiguous slices,
 * so a caller that lists paths the way it loads them gets each batch presigned
 * right before its bytes are used, and no URL sits expiring behind a
 * long-running earlier batch.
 */
export function createGatedFetcher(
	paths: string[],
	flow: ArchiveFlow,
	deps: ArchiveGateDeps = defaultDeps,
	now: () => number = Date.now,
): ArchiveGate {
	const cache = new Map<string, CachedUrl>();
	const batchOf = new Map<string, number>();
	for (const [index, path] of paths.entries()) {
		batchOf.set(path, Math.floor(index / FETCH_BATCH_SIZE));
	}
	const fetchedBatches = new Set<number>();
	const inFlight = new Map<number, Promise<void>>();

	async function fetchAndCache(batchPaths: string[]): Promise<void> {
		const body = await deps.postArchiveFetch({ paths: batchPaths, flow });
		for (const u of body.urls) {
			const parsed = Date.parse(u.expires_at);
			cache.set(u.path, {
				url: u.url,
				expiresAt: Number.isFinite(parsed) ? parsed : null,
			});
		}
	}

	async function reissue(path: string, why: string): Promise<string> {
		if (process.env.DEBUG) {
			console.error(`[archive-gate] re-issuing ${why} URL for ${path}`);
		}
		await fetchAndCache([path]);
		const fresh = cache.get(path);
		if (!fresh) {
			throw new Error(`archive gate: no URL returned for ${path}`);
		}
		return fresh.url;
	}

	return {
		async getUrl(path, opts) {
			if (opts?.forceRefresh) {
				return reissue(path, "expired");
			}

			const batchIndex = batchOf.get(path);
			if (batchIndex === undefined) {
				throw new Error(`archive gate: ${path} was not in the requested batch`);
			}
			if (!fetchedBatches.has(batchIndex)) {
				let inflight = inFlight.get(batchIndex);
				if (!inflight) {
					const batchPaths = paths.filter((p) => batchOf.get(p) === batchIndex);
					inflight = fetchAndCache(batchPaths).then(() => {
						fetchedBatches.add(batchIndex);
					});
					inFlight.set(batchIndex, inflight);
				}
				await inflight;
			}
			const cached = cache.get(path);
			if (!cached) {
				throw new Error(`archive gate: no URL returned for ${path}`);
			}
			if (
				cached.expiresAt !== null &&
				cached.expiresAt - now() < PRESIGN_REFRESH_MARGIN_MS
			) {
				return reissue(path, "expiring");
			}
			return cached.url;
		},
	};
}
