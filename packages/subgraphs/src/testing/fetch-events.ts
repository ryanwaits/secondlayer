import {
	DECODED_EVENT_TYPES,
	type DecodedEventType,
	VM_EVENT_TYPES,
	type VmEventType,
} from "@secondlayer/stacks/filters";
import { decodeClarityValue } from "../runtime/clarity.ts";
import { printFieldEquals } from "../runtime/source-matcher.ts";
import type { IndexEventRow, IndexTestRow, SubgraphTestSource } from "./run.ts";

const RECENT_CALL_WINDOW_BLOCKS = 2000;
const RECENT_CALL_MAX_PAGES = 5;
const CALL_PAGE_LIMIT = 200;
const RECENT_PRINT_MAX_PAGES = 5;
const RECENT_PRINT_PAGE_LIMIT = 100;

/** A source filter as the test fetcher reads it. */
export type FetchEventsSource = SubgraphTestSource;

/** The slice of the Index SDK client the fetcher calls. */
export interface TestIndexClient {
	events: {
		list(params: Record<string, unknown>): Promise<{
			events: unknown[];
			next_cursor?: string | null;
		}>;
	};
	contractCalls: {
		list(params: Record<string, unknown>): Promise<{
			contract_calls: unknown[];
			next_cursor?: string | null;
			tip?: { block_height: number };
		}>;
	};
}

/** A source the fetcher did not read, with the reason. */
export interface SkippedSource {
	source: string;
	reason: string;
}

/** Input for {@link fetchSubgraphTestEvents}. */
export interface FetchSubgraphTestEventsInput {
	index: TestIndexClient;
	sources: Record<string, FetchEventsSource>;
	fromHeight?: number;
	toHeight?: number;
	/** Rows per source. */
	limit: number;
	/** Read the newest `recent` rows per source instead of a height range. */
	recent?: number;
	/** Called before each source read. */
	onFetch?(source: string, label: string): void;
}

/** Events per source in chain order, plus the sources that were skipped. */
export interface FetchSubgraphTestEventsResult {
	events: Record<string, IndexTestRow[]>;
	skipped: SkippedSource[];
	sourcesTested: number;
}

/** A source read failed; `cause` is the SDK error. */
export class SourceReadError extends Error {
	constructor(
		readonly source: string,
		override readonly cause: unknown,
	) {
		super(cause instanceof Error ? cause.message : String(cause));
		this.name = "SourceReadError";
	}
}

/** Index event type for a source, or null when unlistable. */
export function indexEventTypeFor(filter: {
	type: string;
}): DecodedEventType | VmEventType | null {
	if (filter.type === "contract_deploy") return null;
	const candidate = filter.type === "print_event" ? "print" : filter.type;
	if (DECODED_EVENT_TYPES.includes(candidate as DecodedEventType)) {
		return candidate as DecodedEventType;
	}
	if (VM_EVENT_TYPES.includes(candidate as VmEventType)) {
		return candidate as VmEventType;
	}
	return null;
}

/** Why a source cannot be read from Index. */
export function skipReason(name: string, filter: { type: string }): string {
	return filter.type === "contract_deploy"
		? `source "${name}" (contract_deploy) has no Index list endpoint — skipped.`
		: `source "${name}" (${filter.type}) is not readable from Index — skipped.`;
}

function narrowFilters(
	filter: FetchEventsSource,
	keys: readonly (keyof FetchEventsSource)[],
): Record<string, unknown> {
	const out: Record<string, unknown> = {};
	for (const key of keys) {
		const value = filter[key];
		if (typeof value === "string") out[key] = value;
	}
	return out;
}

function eventQueryCacheKey(query: Record<string, unknown>): string {
	return JSON.stringify(
		Object.keys(query)
			.sort()
			.map((k) => [k, query[k]]),
	);
}

function matchesPrintFilter(
	filter: FetchEventsSource,
	row: IndexTestRow,
): boolean {
	const payload = (row as IndexEventRow).payload as
		| { topic?: string | null; value?: unknown; raw_value?: unknown }
		| null
		| undefined;
	let value: unknown = payload?.value;
	if (value === undefined) {
		const rawHex =
			typeof payload?.raw_value === "string"
				? payload.raw_value
				: typeof (row as Record<string, unknown>).raw_value === "string"
					? ((row as Record<string, unknown>).raw_value as string)
					: undefined;
		if (rawHex?.startsWith("0x") && rawHex.length > 2) {
			const decoded = decodeClarityValue(rawHex);
			if (decoded !== rawHex) value = decoded;
		}
	}
	const obj =
		value && typeof value === "object" && !Array.isArray(value)
			? (value as Record<string, unknown>)
			: null;
	const actualTopic = obj?.topic ? String(obj.topic) : (payload?.topic ?? "");
	if (filter.topic && actualTopic !== filter.topic) return false;
	if (filter.where) {
		if (!obj) return false;
		for (const [k, expected] of Object.entries(filter.where)) {
			if (!printFieldEquals(obj, k, expected)) return false;
		}
	}
	return true;
}

interface CachedEventStream {
	rows: IndexTestRow[];
	nextCursor: string | null | undefined;
	pagesFetched: number;
	exhausted: boolean;
}

async function recentContractCalls(
	index: TestIndexClient,
	base: Record<string, unknown>,
	recent: number,
): Promise<unknown[]> {
	const probe = await index.contractCalls.list({ ...base, limit: 1 });
	const tip = probe.tip?.block_height;
	if (tip === undefined) return probe.contract_calls;
	const fromHeight = Math.max(0, tip - RECENT_CALL_WINDOW_BLOCKS);
	let rows: unknown[] = [];
	let cursor: string | null | undefined;
	for (let page = 0; page < RECENT_CALL_MAX_PAGES; page++) {
		const envelope = await index.contractCalls.list({
			...base,
			fromHeight,
			toHeight: tip,
			limit: CALL_PAGE_LIMIT,
			...(cursor ? { cursor } : {}),
		});
		rows = rows.concat(envelope.contract_calls).slice(-recent);
		cursor = envelope.next_cursor;
		if (!cursor) break;
	}
	return rows;
}

/**
 * Read the Index rows each subgraph source would match.
 *
 * Covers decoded and VM event types, forwards each source's narrow
 * filters, and joins the submitting transaction. With `recent`, reads the
 * newest rows without a height range; contract calls have no newest-first
 * order, so they read the last {@link RECENT_CALL_WINDOW_BLOCKS} blocks and
 * keep the tail.
 */
export async function fetchSubgraphTestEvents(
	input: FetchSubgraphTestEventsInput,
): Promise<FetchSubgraphTestEventsResult> {
	const { index, sources, fromHeight, toHeight, limit, recent, onFetch } =
		input;
	const events: Record<string, IndexTestRow[]> = {};
	const skipped: SkippedSource[] = [];
	let sourcesTested = 0;
	const range =
		fromHeight !== undefined && toHeight !== undefined
			? { fromHeight, toHeight }
			: {};
	const label = recent
		? `newest ${recent}`
		: `blocks ${fromHeight}–${toHeight}`;
	const rangeCache = new Map<string, IndexTestRow[]>();
	const recentStreams = new Map<string, CachedEventStream>();

	for (const [name, filter] of Object.entries(sources)) {
		if (filter.type === "contract_call") {
			sourcesTested++;
			onFetch?.(name, `contract_call ${label}`);
			const base = {
				...(filter.contractId ? { contractId: filter.contractId } : {}),
				...narrowFilters(filter, ["trait", "functionName", "sender"]),
			};
			try {
				events[name] = (
					recent
						? await recentContractCalls(index, base, recent)
						: (await index.contractCalls.list({ ...base, ...range, limit }))
								.contract_calls
				) as IndexTestRow[];
			} catch (err) {
				throw new SourceReadError(name, err);
			}
			continue;
		}

		const eventType = indexEventTypeFor(filter);
		if (eventType === null) {
			skipped.push({ source: name, reason: skipReason(name, filter) });
			continue;
		}
		sourcesTested++;
		onFetch?.(name, `${eventType} ${label}`);
		const queryParams: Record<string, unknown> = {
			eventType,
			...(filter.contractId ? { contractId: filter.contractId } : {}),
			...narrowFilters(filter, [
				"trait",
				"functionName",
				"sender",
				"recipient",
				"assetIdentifier",
				"map",
				"varName",
				"caller",
			]),
		};
		const cacheKey = eventQueryCacheKey(queryParams);
		try {
			if (recent !== undefined) {
				let stream = recentStreams.get(cacheKey);
				if (!stream) {
					stream = {
						rows: [],
						nextCursor: undefined,
						pagesFetched: 0,
						exhausted: false,
					};
					recentStreams.set(cacheKey, stream);
				}
				const needsPrintFilter =
					filter.type === "print_event" &&
					(Boolean(filter.topic) || Boolean(filter.where));
				if (needsPrintFilter) {
					const pageLimit = Math.min(
						500,
						Math.max(recent, RECENT_PRINT_PAGE_LIMIT),
					);
					const matched = stream.rows.filter((r) =>
						matchesPrintFilter(filter, r),
					);
					while (
						matched.length < recent &&
						!stream.exhausted &&
						stream.pagesFetched < RECENT_PRINT_MAX_PAGES
					) {
						const envelope = await index.events.list({
							...queryParams,
							order: "desc",
							limit: pageLimit,
							...(stream.nextCursor ? { cursor: stream.nextCursor } : {}),
							txContext: true,
						});
						stream.pagesFetched++;
						const pageRows = envelope.events as IndexTestRow[];
						stream.rows.push(...pageRows);
						stream.nextCursor = envelope.next_cursor ?? null;
						if (!stream.nextCursor || pageRows.length === 0) {
							stream.exhausted = true;
						}
						for (const row of pageRows) {
							if (matchesPrintFilter(filter, row)) matched.push(row);
						}
					}
					events[name] = matched.slice(0, recent).reverse();
				} else {
					if (
						stream.rows.length < recent &&
						!stream.exhausted &&
						stream.pagesFetched === 0
					) {
						const envelope = await index.events.list({
							...queryParams,
							order: "desc",
							limit: recent,
							txContext: true,
						});
						stream.pagesFetched++;
						const pageRows = envelope.events as IndexTestRow[];
						stream.rows.push(...pageRows);
						stream.nextCursor = envelope.next_cursor ?? null;
						if (!stream.nextCursor || pageRows.length === 0) {
							stream.exhausted = true;
						}
					}
					events[name] = stream.rows.slice(0, recent).reverse();
				}
			} else {
				let cachedRows = rangeCache.get(cacheKey);
				if (!cachedRows) {
					const envelope = await index.events.list({
						...queryParams,
						...range,
						limit,
						txContext: true,
					});
					cachedRows = envelope.events as IndexTestRow[];
					rangeCache.set(cacheKey, cachedRows);
				}
				events[name] = cachedRows;
			}
		} catch (err) {
			throw new SourceReadError(name, err);
		}
	}

	return { events, skipped, sourcesTested };
}
