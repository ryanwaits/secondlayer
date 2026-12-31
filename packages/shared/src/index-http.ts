import {
	defaultInternalIndexApiKey,
	defaultInternalIndexBaseUrl,
	defaultInternalStreamsApiKey,
} from "./index-internal-auth.ts";
import type { RuneStreamsEvent } from "./streams-rows/events.ts";

const PAGE_LIMIT = 1000;

/** Ceiling on the Index long-poll `wait` param (seconds), shared by client and
 *  server so neither drifts from the other. Kept comfortably under app-server
 *  Caddy's `reverse_proxy` (no read/write timeout override, so this is a
 *  self-imposed ceiling, not one it's protecting against) and Bun's own
 *  90s idleTimeout on the api listener. */
export const MAX_INDEX_WAIT_SECONDS = 25;

// Transport resilience for the streams-index data plane. The api runs N>1
// replicas behind Caddy; during a rolling deploy one replica is briefly
// unreachable, surfacing as a thrown fetch (connection refused/reset) or a
// Caddy 502/503/504 while it fails over. Retrying a few times with backoff
// makes a single-replica recreate transparent to the subgraph-processor /
// decoder — closing the processors-depend-on-api coupling.
const MAX_ATTEMPTS = 4;
const MAX_RATE_LIMIT_ATTEMPTS = 5;
const RETRY_BASE_MS = 150;
const RATE_LIMIT_BASE_MS = 1000;
const RATE_LIMIT_MAX_DELAY_MS = 5000;
const RETRYABLE_STATUS = new Set([429, 502, 503, 504]);

const delay = (ms: number): Promise<void> =>
	new Promise((resolve) => setTimeout(resolve, ms));

function rateLimitDelayMs(res: Response, attempt: number): number {
	const header = res.headers.get("retry-after")?.trim();
	if (header) {
		const seconds = Number(header);
		if (Number.isFinite(seconds) && seconds >= 0) {
			return Math.min(Math.round(seconds * 1000), RATE_LIMIT_MAX_DELAY_MS);
		}
		const dateMs = Date.parse(header);
		if (Number.isFinite(dateMs)) {
			return Math.max(
				0,
				Math.min(dateMs - Date.now(), RATE_LIMIT_MAX_DELAY_MS),
			);
		}
	}
	return Math.min(RATE_LIMIT_BASE_MS * attempt, RATE_LIMIT_MAX_DELAY_MS);
}

/** A non-2xx Index/Streams response, carrying the status so a caller can
 *  distinguish "the server rejected this request" (e.g. a `wait`/`from_height`
 *  param an older server's `validateQueryParams` doesn't recognize, HTTP 400)
 *  from a transient outage — see `getIndexTipEnvelope`'s wait fallback. */
export class IndexHttpStatusError extends Error {
	constructor(
		readonly status: number,
		message: string,
	) {
		super(message);
		this.name = "IndexHttpStatusError";
	}
}

/** The refusals a metered read can get once an account is past what it may
 *  read (`checkRowsAllowance`): its free allowance with no credits or past its
 *  spend cap, a key past its own spend cap, or a signed-out docs key's 100k rows. All are deliberate billing
 *  states, not outages: retrying them in a storm only burns the request budget. */
export type BillingPausedCode =
	| "spend_cap_reached"
	| "key_spend_cap_reached"
	| "insufficient_credits"
	| "rows_limit_reached";

const BILLING_PAUSED_CODES: ReadonlySet<string> = new Set<BillingPausedCode>([
	"spend_cap_reached",
	"key_spend_cap_reached",
	"insufficient_credits",
	"rows_limit_reached",
]);

/** A read refused with `402` and `{ error: BillingPausedCode }`. Raised only
 *  on an exact body match, so an unmetered (self-host) server never produces
 *  it. */
export class BillingPausedError extends IndexHttpStatusError {
	constructor(
		readonly code: BillingPausedCode,
		message: string,
	) {
		super(402, message);
		this.name = "BillingPausedError";
	}
}

function billingPausedFrom(
	status: number,
	body: string,
	message: string,
): BillingPausedError | null {
	if (status !== 402) return null;
	try {
		const code = (JSON.parse(body) as { error?: unknown } | null)?.error;
		if (typeof code === "string" && BILLING_PAUSED_CODES.has(code)) {
			return new BillingPausedError(code as BillingPausedCode, message);
		}
	} catch {}
	return null;
}

type Envelope<K extends string, T> = {
	[P in K]: T[];
} & { next_cursor: string | null };

export type IndexBlockRow = {
	block_height: number;
	block_hash: string;
	parent_hash: string;
	burn_block_height: number;
	burn_block_hash: string | null;
	/** Nakamoto StacksBlockId. Absent from pre-2026-07 API deployments. */
	index_block_hash?: string | null;
	block_time: string | null;
};

type IndexEventCommon = {
	block_height: number;
	tx_id: string;
	tx_index?: number;
	event_index: number;
	contract_id: string | null;
	/** Submitting-tx context — present only when the read passed `tx_context=true`.
	 *  Lets a consumer build the tx for `ctx.tx` without a separate
	 *  walkTransactions (the ~37x reindex over-fetch; see indexing-speed plan). */
	tx_sender?: string | null;
	tx_type?: string | null;
	tx_status?: string | null;
	tx_contract_id?: string | null;
	tx_function_name?: string | null;
};

export type IndexEventRow = IndexEventCommon &
	(
		| {
				event_type: "ft_transfer" | "ft_mint" | "ft_burn";
				asset_identifier: string;
				sender?: string;
				recipient?: string;
				amount: string;
		  }
		| {
				event_type: "nft_transfer" | "nft_mint" | "nft_burn";
				asset_identifier: string;
				sender?: string;
				recipient?: string;
				value: string;
		  }
		| {
				event_type: "stx_transfer" | "stx_mint" | "stx_burn";
				sender?: string;
				recipient?: string;
				amount: string;
				memo?: string | null;
		  }
		| {
				event_type: "stx_lock";
				sender: string;
				amount: string;
				payload: { unlock_height: string | null };
		  }
		| {
				event_type: "print";
				payload: {
					topic: string | null;
					value: unknown;
					raw_value: string | null;
				};
		  }
		| {
				event_type: "nested_contract_call";
				sender?: string | null;
				caller: string;
				function_name: string;
				function_args?: unknown;
				raw_result?: string | null;
		  }
		| {
				event_type: "var_set";
				var_name: string;
				raw_value?: string | null;
		  }
		| {
				event_type: "map_set" | "map_insert";
				map: string;
				raw_key?: string | null;
				raw_value?: string | null;
		  }
		| {
				event_type: "map_delete";
				map: string;
				raw_key?: string | null;
		  }
	);

export type IndexTransactionRow = {
	tx_id: string;
	block_height: number;
	block_time?: string | null;
	burn_block_height?: number | null;
	tx_index: number;
	tx_type: string;
	sender: string;
	status: string;
	contract_call?: {
		contract_id: string;
		function_name: string;
		function_args_hex?: string[] | null;
		result_hex?: string | null;
	} | null;
	smart_contract?: { contract_id: string | null } | null;
};

/** A `/v1/index/state-writes` row read with `tx_context=true`. */
export type IndexStateWriteRow = {
	block_height: number;
	ordinal: number;
	/** Null for block-level writes. */
	tx_index: number | null;
	key: string;
	value_hex: string;
	tx_id?: string | null;
	tx_sender?: string | null;
	tx_type?: string | null;
	tx_status?: string | null;
	tx_contract_id?: string | null;
	tx_function_name?: string | null;
};

/** A `/v1/index/sbtc/events` row: one decoded sBTC protocol event. Numeric
 *  columns are JSON numbers here (the API normalizes them). */
export type IndexSbtcEventRow = {
	cursor: string;
	block_height: number;
	block_time?: string | null;
	tx_id: string;
	tx_index: number;
	event_index: number;
	topic: string;
	request_id: number | null;
	amount: string | null;
	sender: string | null;
	recipient: string | null;
	recipient_btc_version: number | null;
	recipient_btc_hashbytes: string | null;
	bitcoin_txid: string | null;
	output_index: number | null;
	sweep_txid: string | null;
	burn_hash: string | null;
	burn_height: number | null;
	signer_bitmap: string | null;
	max_fee: string | null;
	fee: string | null;
	governance_contract_type: number | null;
	governance_new_contract: string | null;
	signer_aggregate_pubkey: string | null;
	signer_threshold: number | null;
	signer_address: string | null;
	signer_keys_count: number | null;
};

/** A `/v1/contracts?trait=` row (ABI omitted). */
export type IndexContractRow = {
	contract_id: string;
	deployer: string;
	block_height: number;
	declared_traits: string[] | null;
	inferred_standards: string[] | null;
	abi_status: string;
	/** When the contract's traits were last set (server clock). */
	classified_at: string | null;
};

/** A `/v1/index/sbtc/withdrawals` row: one peg-out rolled up per request. */
export type IndexSbtcWithdrawalRow = {
	cursor: string;
	request_id: number;
	status: "REQUESTED" | "ACCEPTED" | "REJECTED";
	amount: string | null;
	sender: string | null;
	recipient_btc_version: number | null;
	recipient_btc_hashbytes: string | null;
	sweep_txid: string | null;
	settlement_confirmed: boolean | null;
	btc_confirmations: number | null;
	btc_block_height: number | null;
	confirmed_at: string | null;
	/** Monotonic stamp of the sweep's confirmation; the settlement scan's
	 *  watermark. Null while unsettled. */
	settlement_seq?: number | null;
	requested_at?: string | null;
	resolved_at?: string | null;
};

const CONTRACTS_PAGE_LIMIT = 500;

/** `to_height` meaning "through the tip": the server clamps it to its tip. */
const THROUGH_TIP = Number.MAX_SAFE_INTEGER;

export type StreamsReorgRow = {
	id: string;
	detected_at: string;
	fork_point_height: number;
	orphaned_range: { from: string; to: string };
	new_canonical_tip: string;
	/** Index block hash of the block orphaned at `fork_point_height`. */
	old_index_block_hash?: string | null;
	/** Header block hash of the block orphaned at `fork_point_height`. */
	old_block_hash?: string | null;
};

export type IndexHttpOptions = {
	/** Base URL for /v1/index (the decoded data plane). */
	indexBaseUrl: string;
	/** Bearer for /v1/index. Empty/unset omits the header. */
	indexApiKey?: string;
	/** Base URL for /v1/streams (the canonical clock). */
	streamsBaseUrl: string;
	/** Bearer for /v1/streams. Empty/unset omits the header. */
	streamsApiKey?: string;
};

/** `/v1/index/blocks?limit=1`'s envelope — read for its `tip`, not its rows. */
export type IndexTipEnvelope = {
	tip: {
		block_height: number;
		source_block_height?: number;
		/**
		 * Committed height per classic decoded event_type, e.g.
		 * `{ ft_transfer: 950, stx_transfer: 940 }`. `null` means that decoder
		 * has no checkpoint yet (fail-closed for a caller that references it,
		 * not "committed to height 0"); a missing key means an older server
		 * that doesn't send this field at all. Absent on an instance built
		 * before this field was added.
		 */
		decoded_heights?: Record<string, number | null>;
		/**
		 * Committed height per protocol decoder (`sbtc`, `pox5`), same null and
		 * absent semantics as `decoded_heights`.
		 */
		protocol_decoded_heights?: Record<string, number | null>;
		/**
		 * Highest height at which the contract registry has classified every
		 * deploy. `null` means the server cannot tell; absent means an older
		 * server that doesn't send the field.
		 */
		registry_classified_through?: number | null;
	};
};

export class IndexHttpClient {
	private readonly indexBaseUrl: string;
	private readonly indexApiKey: string | undefined;
	private readonly streamsBaseUrl: string;
	private readonly streamsApiKey: string | undefined;
	/** Populated by the last `getIndexTipEnvelope()` call (via `getIndexTip`/
	 *  `getIndexSourceTip`) so `getDecodedHeights()` can read the SAME response
	 *  synchronously instead of making a second request. */
	private lastTipEnvelope: IndexTipEnvelope | undefined;
	/** Flips false the first time a `wait` request 400s — see
	 *  `getIndexTipEnvelope`'s catch. Per-instance, not global: a fresh client
	 *  (e.g. against a different/upgraded server) always tries wait again. */
	private waitSupported = true;

	constructor(opts: IndexHttpOptions) {
		this.indexBaseUrl = opts.indexBaseUrl.replace(/\/+$/, "");
		this.indexApiKey = opts.indexApiKey ?? defaultInternalIndexApiKey();
		this.streamsBaseUrl = opts.streamsBaseUrl.replace(/\/+$/, "");
		this.streamsApiKey = opts.streamsApiKey;
	}

	private async get<T>(url: string, apiKey: string | undefined): Promise<T> {
		// Index reads are anon — omit the header entirely when no key is set, so
		// an empty key reads anonymously rather than 401-ing as an invalid bearer.
		const headers: Record<string, string> = apiKey
			? { authorization: `Bearer ${apiKey}` }
			: {};
		let lastErr: unknown;
		for (let attempt = 1; attempt <= MAX_RATE_LIMIT_ATTEMPTS; attempt++) {
			let res: Response;
			try {
				res = await fetch(url, { headers });
			} catch (err) {
				// An explicit abort/cancel is intentional — surface it immediately
				// rather than burning the retry budget masking it as transient.
				if (err instanceof Error && err.name === "AbortError") throw err;
				lastErr = err;
				if (attempt >= MAX_ATTEMPTS) break;
				await delay(RETRY_BASE_MS * 2 ** (attempt - 1));
				continue;
			}
			if (!res.ok) {
				const maxForStatus =
					res.status === 429 ? MAX_RATE_LIMIT_ATTEMPTS : MAX_ATTEMPTS;
				if (RETRYABLE_STATUS.has(res.status) && attempt < maxForStatus) {
					// Drain the body so the connection can be reused, then back off.
					await res.text().catch(() => {});
					const waitMs =
						res.status === 429
							? rateLimitDelayMs(res, attempt)
							: RETRY_BASE_MS * 2 ** (attempt - 1);
					await delay(waitMs);
					continue;
				}
				const body = await res.text();
				const message = `GET ${url} → ${res.status} ${body}`;
				throw (
					billingPausedFrom(res.status, body, message) ??
					new IndexHttpStatusError(res.status, message)
				);
			}
			return (await res.json()) as T;
		}
		throw (
			lastErr ?? new Error(`GET ${url} failed after ${MAX_ATTEMPTS} attempts`)
		);
	}

	/** Fetch a single cursor page of an Index collection. */
	private async getPage<K extends string, T>(
		path: string,
		key: K,
		params: URLSearchParams,
	): Promise<{ items: T[]; next_cursor: string | null }> {
		const env: Envelope<K, T> = await this.get(
			`${this.indexBaseUrl}${path}?${params}`,
			this.indexApiKey,
		);
		return { items: env[key], next_cursor: env.next_cursor };
	}

	/** Drain a cursor-paginated Index collection over [fromHeight, toHeight]. */
	private async walk<K extends string, T>(
		path: string,
		key: K,
		fromHeight: number,
		toHeight: number,
		extraParams: Record<string, string> = {},
	): Promise<T[]> {
		const out: T[] = [];
		let cursor: string | null = null;
		do {
			const params = new URLSearchParams({
				to_height: String(toHeight),
				limit: String(PAGE_LIMIT),
				...extraParams,
			});
			// from_height and cursor are mutually exclusive — anchor the first page
			// by height, then page forward by cursor only.
			if (cursor) params.set("cursor", cursor);
			else params.set("from_height", String(fromHeight));
			const { items, next_cursor } = await this.getPage<K, T>(
				path,
				key,
				params,
			);
			out.push(...items);
			cursor = next_cursor;
		} while (cursor);
		return out;
	}

	/**
	 * Fetch ONE page of contract-call transactions filtered to `contractId`.
	 * Unlike walk(), this does NOT drain — the caller pages by feeding back
	 * next_cursor — so a sparse high-volume filter (e.g. a single contract over
	 * all history) costs one request per batch, not O(all-history) per tick.
	 * `cursor` is exclusive (rows strictly after it); on the first call pass
	 * `fromHeight` to anchor the backfill start instead.
	 */
	async fetchContractCalls(
		contractId: string,
		opts: {
			toHeight: number;
			cursor?: string | null;
			fromHeight?: number;
			limit?: number;
		},
	): Promise<{
		transactions: IndexTransactionRow[];
		next_cursor: string | null;
	}> {
		const params = new URLSearchParams({
			to_height: String(opts.toHeight),
			limit: String(opts.limit ?? PAGE_LIMIT),
			contract_id: contractId,
		});
		if (opts.cursor) params.set("cursor", opts.cursor);
		else params.set("from_height", String(opts.fromHeight ?? 0));
		const { items, next_cursor } = await this.getPage<
			"transactions",
			IndexTransactionRow
		>("/v1/index/transactions", "transactions", params);
		return { transactions: items, next_cursor };
	}

	walkBlocks(fromHeight: number, toHeight: number): Promise<IndexBlockRow[]> {
		return this.walk<"blocks", IndexBlockRow>(
			"/v1/index/blocks",
			"blocks",
			fromHeight,
			toHeight,
		);
	}

	/** Lowest block height in [fromHeight, toHeight] with a matching event, or
	 *  null. One page, limit 1 — built for sparse-scan probes. */
	async firstEventHeight(
		eventType: string,
		fromHeight: number,
		toHeight: number,
		contractId?: string,
	): Promise<number | null> {
		const params = new URLSearchParams({
			event_type: eventType,
			from_height: String(fromHeight),
			to_height: String(toHeight),
			limit: "1",
			...(contractId ? { contract_id: contractId } : {}),
		});
		const { items } = await this.getPage<"events", IndexEventRow>(
			"/v1/index/events",
			"events",
			params,
		);
		return items[0]?.block_height ?? null;
	}

	walkEvents(
		eventType: string,
		fromHeight: number,
		toHeight: number,
		/** Join the submitting tx so each row carries `tx_*` — lets an event-only
		 *  subgraph skip walkTransactions and build `ctx.tx` from the event. */
		withTx = false,
		/** Scope the walk to one contract (what a filter pins), so the Index
		 *  returns, and meters, only that contract's rows. */
		contractId?: string,
	): Promise<IndexEventRow[]> {
		return this.walk<"events", IndexEventRow>(
			"/v1/index/events",
			"events",
			fromHeight,
			toHeight,
			{
				event_type: eventType,
				...(withTx ? { tx_context: "true" } : {}),
				...(contractId ? { contract_id: contractId } : {}),
			},
		);
	}

	/** Every node storage write over the range, each with its writing tx
	 *  (`tx_context=true`); scoped to one contract's keys when given. */
	walkStateWrites(
		fromHeight: number,
		toHeight: number,
		contractId?: string,
	): Promise<IndexStateWriteRow[]> {
		return this.walk<"state_writes", IndexStateWriteRow>(
			"/v1/index/state-writes",
			"state_writes",
			fromHeight,
			toHeight,
			{
				tx_context: "true",
				...(contractId ? { contract_id: contractId } : {}),
			},
		);
	}

	/** Lowest height the Index serves `state_writes` for, or null when it has
	 *  none (its node does not deliver them). One row. */
	async firstStateWriteHeight(): Promise<number | null> {
		const { items } = await this.getPage<"state_writes", IndexStateWriteRow>(
			"/v1/index/state-writes",
			"state_writes",
			new URLSearchParams({ from_height: "0", limit: "1" }),
		);
		return items[0]?.block_height ?? null;
	}

	/**
	 * Canonical sBTC protocol events over [fromHeight, toHeight] for `topics`,
	 * ordered by (block_height, event_index). One drained walk per topic (the
	 * endpoint filters on a single topic); `requestId` narrows each walk.
	 */
	async fetchSbtcEvents(
		fromHeight: number,
		toHeight: number,
		topics: readonly string[],
		opts?: { requestId?: number },
	): Promise<IndexSbtcEventRow[]> {
		const out: IndexSbtcEventRow[] = [];
		for (const topic of topics) {
			out.push(
				...(await this.walk<"events", IndexSbtcEventRow>(
					"/v1/index/sbtc/events",
					"events",
					fromHeight,
					toHeight,
					{
						topic,
						...(opts?.requestId !== undefined
							? { request_id: String(opts.requestId) }
							: {}),
					},
				)),
			);
		}
		return out.sort(
			(a, b) =>
				a.block_height - b.block_height || a.event_index - b.event_index,
		);
	}

	/** Every canonical contract conforming to `trait` (declared or inferred),
	 *  draining `/v1/contracts`'s `next_cursor`. `classifiedAfter` limits it to
	 *  contracts classified at or after that time. */
	async listContractsByTrait(
		trait: string,
		opts: { classifiedAfter?: Date } = {},
	): Promise<IndexContractRow[]> {
		const out: IndexContractRow[] = [];
		let cursor: string | null = null;
		do {
			const params = new URLSearchParams({
				trait,
				limit: String(CONTRACTS_PAGE_LIMIT),
			});
			if (opts.classifiedAfter) {
				params.set("classified_after", opts.classifiedAfter.toISOString());
			}
			if (cursor) params.set("cursor", cursor);
			const { items, next_cursor } = await this.getPage<
				"contracts",
				IndexContractRow
			>("/v1/contracts", "contracts", params);
			out.push(...items);
			cursor = next_cursor;
		} while (cursor);
		return out;
	}

	/** Withdrawals whose BTC sweep crossed the confirmation threshold past
	 *  `scan`, across all history: stamped after `afterSeq`, or confirmed
	 *  strictly after `confirmedAfter`. */
	fetchSettledWithdrawals(
		scan: { afterSeq: number } | { confirmedAfter: Date },
	): Promise<IndexSbtcWithdrawalRow[]> {
		return this.walk<"withdrawals", IndexSbtcWithdrawalRow>(
			"/v1/index/sbtc/withdrawals",
			"withdrawals",
			0,
			THROUGH_TIP,
			{
				settlement_confirmed: "true",
				...("afterSeq" in scan
					? { confirmed_after_seq: String(scan.afterSeq) }
					: { confirmed_after: scan.confirmedAfter.toISOString() }),
			},
		);
	}

	walkTransactions(
		fromHeight: number,
		toHeight: number,
	): Promise<IndexTransactionRow[]> {
		return this.walk<"transactions", IndexTransactionRow>(
			"/v1/index/transactions",
			"transactions",
			fromHeight,
			toHeight,
		);
	}

	/** Canonical tip height from the Streams clock. */
	async getStreamsTip(): Promise<number> {
		const tip = await this.get<{ block_height: number }>(
			`${this.streamsBaseUrl}/v1/streams/tip`,
			this.streamsApiKey,
		);
		return Number(tip.block_height) || 0;
	}

	/**
	 * Highest block height the Index data plane can serve (tip is inline in every
	 * envelope). This is the data-availability bound — a consumer must not
	 * process past it, even if the Streams clock is ahead.
	 *
	 * `opts.wait` (seconds, clamped to `MAX_INDEX_WAIT_SECONDS`) long-polls:
	 * the server holds the request until a fresher tip than `opts.knownHeight`
	 * is available or `wait` elapses. Pass `knownHeight` —
	 * the last tip THIS caller observed — or `wait` is a no-op (nothing to
	 * compare against). A caller that only wants the plain tip omits both.
	 */
	async getIndexTip(opts?: {
		wait?: number;
		knownHeight?: number;
		/**
		 * Event types this caller actually reads (e.g. a chain evaluator's
		 * `referencedEventTypes`). Narrows the returned tip — and, together with
		 * `wait`, what counts as "nothing new" — to the MIN committed height
		 * over just these types, instead of the global floor over EVERY classic
		 * decoder. Without it, an unrelated decoder committing (any of ~15,
		 * several times a block) moves the global floor and makes an unrelated
		 * `wait` return early — the exact busy-idle pattern this fixes. Omit
		 * when there's no meaningful subset (falls back to the global floor,
		 * unchanged from before this option existed).
		 */
		eventTypes?: readonly string[];
	}): Promise<number> {
		// `tip_only`: this method never reads `blocks[]`, only `tip`, so the
		// server can skip the row query. It ALSO fixes what `tip_only` exists
		// for: `blocks.length` is governed by the SOURCE tip (`/blocks` windows
		// to it), but `knownHeight` here is the DECODED tip this method itself
		// returns — comparing against raw rows made an idle `wait` return
		// almost instantly whenever ingest ran even slightly ahead of decode
		// (routes/index.ts's /blocks handler judges emptiness against
		// `tip.block_height` directly when `tip_only` is set, sidestepping the
		// mismatch). Do NOT set this on `getIndexSourceTip` below — its
		// `knownHeight` baseline is the source tip already, so the row-based
		// check is the CORRECT one there, not a bug to route around.
		const env = await this.getIndexTipEnvelope({
			...opts,
			tipOnly: true,
			eventTypes: opts?.eventTypes,
		});
		return Number(env.tip?.block_height) || 0;
	}

	/** Ingest tip. VM rows land with the block; decoded `block_height` can lag.
	 *  Same `wait`/`knownHeight` long-poll contract as {@link getIndexTip}. */
	async getIndexSourceTip(opts?: {
		wait?: number;
		knownHeight?: number;
	}): Promise<number> {
		const env = await this.getIndexTipEnvelope(opts);
		return Number(env.tip?.source_block_height ?? env.tip?.block_height) || 0;
	}

	/**
	 * Per-decoder committed heights from the last tip envelope fetched by
	 * `getIndexTip()`/`getIndexSourceTip()` — reads the cached response, no
	 * extra request. `undefined` before either has been called, or against an
	 * older server that doesn't send the field. A caller (the chain evaluator)
	 * uses this to bound itself by the decoders it actually reads instead of
	 * the conservative cross-decoder floor `block_height` itself carries. Keys
	 * are classic event types plus the protocol decoders (`sbtc`, `pox5`).
	 */
	getDecodedHeights(): Record<string, number | null> | undefined {
		const tip = this.lastTipEnvelope?.tip;
		if (!tip?.decoded_heights && !tip?.protocol_decoded_heights) {
			return undefined;
		}
		return { ...tip.decoded_heights, ...tip.protocol_decoded_heights };
	}

	/**
	 * The contract registry's classified-through height from the last tip
	 * envelope fetched by `getIndexTip()`/`getIndexSourceTip()` — reads the
	 * cached response, no extra request. `undefined` before either has been
	 * called, or against an older server that doesn't send the field; `null`
	 * when the server cannot tell.
	 */
	getRegistryClassifiedThrough(): number | null | undefined {
		return this.lastTipEnvelope?.tip.registry_classified_through;
	}

	/** False once a `wait`/`tip_only` request has 400'd on THIS client instance
	 *  (see the catch in `getIndexTipEnvelope`) — an older server that doesn't
	 *  recognize these params. A caller that reuses one client across many
	 *  calls (the chain evaluator) uses this to stop scheduling
	 *  itself as if `wait` actually blocked, instead of re-discovering the 400
	 *  on every single call. */
	waitIsSupported(): boolean {
		return this.waitSupported;
	}

	private async getIndexTipEnvelope(opts?: {
		wait?: number;
		knownHeight?: number;
		tipOnly?: boolean;
		eventTypes?: readonly string[];
	}): Promise<IndexTipEnvelope> {
		const wantsWait = this.waitSupported && (opts?.wait ?? 0) > 0;
		const wantsTipOnly = this.waitSupported && Boolean(opts?.tipOnly);
		const wantsEventTypes =
			this.waitSupported && wantsTipOnly && Boolean(opts?.eventTypes?.length);
		const params = new URLSearchParams({ limit: "1" });
		if (wantsTipOnly) params.set("tip_only", "true");
		// Only meaningful alongside tip_only — it narrows what the returned
		// (and wait-compared) tip means, and tip_only is what makes the server
		// return a tip at all instead of a page of rows.
		if (wantsEventTypes && opts?.eventTypes) {
			params.set("event_types", opts.eventTypes.join(","));
		}
		if (wantsWait) {
			params.set(
				"wait",
				String(Math.min(MAX_INDEX_WAIT_SECONDS, Math.max(0, opts?.wait ?? 0))),
			);
			// `from_height` is what makes the wait meaningful here: with no cursor,
			// `/v1/index/blocks?limit=1` always returns a row (the default window's
			// oldest block), so the server would never see "nothing new" to wait
			// on. Anchoring one past the last height THIS caller saw makes the page
			// empty until a fresher block lands — the same signal the endpoint
			// already uses for a normal forward walk.
			if (opts?.knownHeight !== undefined) {
				params.set("from_height", String(opts.knownHeight + 1));
			}
		}
		try {
			const env = await this.get<IndexTipEnvelope>(
				`${this.indexBaseUrl}/v1/index/blocks?${params}`,
				this.indexApiKey,
			);
			this.lastTipEnvelope = env;
			return env;
		} catch (err) {
			// An older server's `validateQueryParams` 400s on `wait`/`from_height`/
			// `tip_only`/`event_types` it doesn't recognize. Treat that ONE status
			// as "this server predates long-poll", not an outage: disable every
			// extension for the rest of this client's life (event_types is only
			// ever sent alongside tip_only, so gating on `wantsTipOnly` already
			// covers a server that knows `wait`/`tip_only` but not `event_types`
			// yet) and retry plainly, so `FallbackBlockSource` never mistakes a
			// version-skew 400 for the api being down and routes to the DB tap.
			// Gating on `wantsWait || wantsTipOnly` (not `wantsWait` alone)
			// matters mid-rollout: a server already upgraded for `wait` but not
			// yet for `tip_only` still 400s on the one it doesn't know, even on a
			// plain, non-waiting `getIndexTip()` call.
			if (
				(wantsWait || wantsTipOnly) &&
				err instanceof IndexHttpStatusError &&
				err.status === 400
			) {
				this.waitSupported = false;
				return this.getIndexTipEnvelope(opts);
			}
			throw err;
		}
	}

	/** Reorgs since a resume token (wall-clock `detected_at`-keyed). `chain`
	 *  defaults to `"stacks"` (unchanged); `"bitcoin"` reads Runes reorgs
	 *  (`btc_reorgs`, plan 060) instead — a separate feed, own resume tokens. */
	async listReorgs(
		since: string,
		chain: "stacks" | "bitcoin" = "stacks",
	): Promise<{ reorgs: StreamsReorgRow[]; next_since: string | null }> {
		const params = new URLSearchParams({ since });
		if (chain === "bitcoin") params.set("chain", "bitcoin");
		return this.get(
			`${this.streamsBaseUrl}/v1/streams/reorgs?${params}`,
			this.streamsApiKey,
		);
	}

	/** Bitcoin (Runes) Streams tip height — `chain=bitcoin`'s own clock,
	 *  unrelated to the Stacks tip (plan 060). */
	async getBitcoinStreamsTip(): Promise<number> {
		const tip = await this.get<{ block_height: number }>(
			`${this.streamsBaseUrl}/v1/streams/tip?chain=bitcoin`,
			this.streamsApiKey,
		);
		return Number(tip.block_height) || 0;
	}

	/**
	 * One page of `chain=bitcoin` Streams events (Runes activity, plan 060's
	 * evaluator source). Unlike `walkEvents`, this does NOT drain — the caller
	 * pages by feeding back `next_cursor` — so a tick bounds its own work
	 * instead of draining an unbounded backlog in one call. `afterCursor`
	 * (exclusive) takes precedence over `fromHeight` when both are given,
	 * mirroring the REST endpoint's own `cursor`/`from_height` exclusivity.
	 */
	async getBitcoinStreamsEventsPage(opts: {
		types: readonly string[];
		toHeight: number;
		afterCursor?: string;
		fromHeight?: number;
		limit?: number;
	}): Promise<{ events: RuneStreamsEvent[]; next_cursor: string | null }> {
		const params = new URLSearchParams({
			chain: "bitcoin",
			to_height: String(opts.toHeight),
			limit: String(opts.limit ?? PAGE_LIMIT),
			types: opts.types.join(","),
		});
		if (opts.afterCursor) params.set("from_cursor", opts.afterCursor);
		else params.set("from_height", String(opts.fromHeight ?? 0));
		return this.get(
			`${this.streamsBaseUrl}/v1/streams/events?${params}`,
			this.streamsApiKey,
		);
	}
}

/** Decoder + subgraph processor client. One env contract; omits bearer when no key. */
export function createInternalIndexHttpClient(): IndexHttpClient {
	const baseUrl = defaultInternalIndexBaseUrl();
	return new IndexHttpClient({
		indexBaseUrl: baseUrl,
		streamsBaseUrl: baseUrl,
		indexApiKey: defaultInternalIndexApiKey(),
		streamsApiKey: defaultInternalStreamsApiKey(),
	});
}
