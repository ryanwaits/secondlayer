import {
	DECODED_EVENT_TYPES,
	type DecodedEventType,
	VM_EVENT_TYPES,
	type VmEventType,
} from "@secondlayer/stacks/filters";
import type { IndexTestRow, SubgraphTestSource } from "./run.ts";

const RECENT_CALL_WINDOW_BLOCKS = 2000;
const RECENT_CALL_MAX_PAGES = 5;
const CALL_PAGE_LIMIT = 200;

/** A source filter as the test fetcher reads it. */
export type FetchEventsSource = SubgraphTestSource;

/** The slice of the Index SDK client the fetcher calls. */
export interface TestIndexClient {
	events: {
		list(params: Record<string, unknown>): Promise<{ events: unknown[] }>;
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

/** Index event type for a subgraph source, or null when Index cannot list it. */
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
 * Read the Index rows each subgraph source would match, for a test or preview
 * run. Covers decoded and VM event types, forwards each source's narrow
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
		try {
			const envelope = await index.events.list({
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
				...(recent ? { order: "desc", limit: recent } : { ...range, limit }),
				txContext: true,
			});
			events[name] = (
				recent ? [...envelope.events].reverse() : envelope.events
			) as IndexTestRow[];
		} catch (err) {
			throw new SourceReadError(name, err);
		}
	}

	return { events, skipped, sourcesTested };
}
