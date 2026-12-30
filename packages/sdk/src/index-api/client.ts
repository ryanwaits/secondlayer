import type { Pox5EventTopic } from "@secondlayer/stacks/pox5";
import type { SbtcEventTopic } from "@secondlayer/stacks/sbtc";
import type { InferredTopicSchema } from "@secondlayer/subgraphs";
import { BaseClient, abortError, buildQuery, seg } from "../base.ts";
import type { SecondLayerOptions } from "../base.ts";
import { ValidationError } from "../errors.ts";
import type { TransactionProof } from "../proofs.ts";
import type { ConsumerSink } from "../sinks/types.ts";
import {
	type PageRetryOptions,
	assertCursorForward,
	assertNotStalled,
	defaultSleep,
	fetchPageWithRetry,
} from "../streams/consumer.ts";
import { type IndexConsumeOptions, consumeIndexFeed } from "./consumer.ts";

export type IndexTip = {
	block_height: number;
	/** Highest height treated as immutable (past the burn-confirmation
	 *  finality boundary). Rows at or below it never reorg — `finalizedOnly`
	 *  consumers gate on this, since Index rows carry no per-event flag. */
	finalized_height: number;
	lag_seconds: number;
};

/**
 * A chain reorg overlapping a returned page's height range. Height-keyed feeds
 * (`/transactions`, `/contract-calls`) populate this so a consumer
 * can reconcile: roll back every row at `block_height >= fork_point_height`
 * (the whole fork block is replaced, so the rollback is inclusive of the fork
 * height), then re-read the canonical run from the foot of `fork_point_height`.
 * The SDK consumers do exactly this — they rewind to `Cursor.atHeight(
 * fork_point_height)`, an exclusive cursor that re-reads from `fork:0`
 * inclusive. Empty when the page spans no reorg.
 */
export type IndexReorg = {
	id: string;
	detected_at: string;
	fork_point_height: number;
	old_index_block_hash: string | null;
	old_block_hash?: string | null;
	new_index_block_hash: string | null;
	/** Orphaned cursor span `<block_height>:<tx_index>`, inclusive. */
	orphaned_range: { from: string; to: string };
	/**
	 * First position of the new canonical chain at the fork, `fork:0`
	 * (INCLUSIVE). Not an exclusive resume token — resuming a `(bh,ei) > cursor`
	 * read directly from it would skip `fork:0`. To re-read the new run, rewind
	 * to the foot of `fork_point_height` (`Cursor.atHeight`), not to this value.
	 */
	new_canonical_tip: string;
};

/** A decoded fungible-token transfer: sender, recipient, asset, amount. */
export type FtTransfer = {
	cursor: string;
	block_height: number;
	block_time?: string | null;
	tx_id: string;
	tx_index: number;
	event_index: number;
	event_type: "ft_transfer";
	contract_id: string;
	asset_identifier: string;
	sender: string;
	recipient: string;
	amount: string;
};

/** One page of fungible-token transfers, with the cursor, tip, and reorgs. */
export type FtTransfersEnvelope<TRow = FtTransfer> = {
	events: TRow[];
	next_cursor: string | null;
	tip: IndexTip;
	reorgs: IndexReorg[];
};

/** Transfer columns that survive any projection — the consume contract
 *  (`cursor`, `block_height`) plus the `event_type` discriminant. */
export type FtTransferAlwaysFields = "cursor" | "block_height" | "event_type";

/** An ft-transfer row narrowed to the requested columns plus the always-present ones. */
export type FtTransferFields<F extends keyof FtTransfer & string> = Pick<
	FtTransfer,
	(F | FtTransferAlwaysFields) & keyof FtTransfer
>;

/**
 * Read direction for decoded-event lists. `"asc"` (default) reads oldest
 * first. `"desc"` reads newest first: with no height range, page one is the
 * newest rows of the last day, and `next_cursor` pages older. A cursor only
 * resumes under the order that issued it; the API refuses the other order.
 */
export type IndexOrder = "asc" | "desc";

/** Column selection, paging, and filters for listing token transfers. */
export type FtTransfersListParams = {
	/**
	 * Columns to return. The server projects the row, so an unrequested column
	 * is physically absent — and the narrowing overload on `list` makes reading
	 * one a compile error rather than `undefined` at runtime. Omitting
	 * `block_time` also lets the server skip the blocks join.
	 */
	fields?: readonly (keyof FtTransfer & string)[];
	cursor?: string | null;
	fromCursor?: string | null;
	limit?: number;
	contractId?: string;
	assetIdentifier?: string;
	sender?: string;
	recipient?: string;
	fromHeight?: number;
	toHeight?: number;
	/** `"desc"` reads newest first. See {@link IndexOrder}. */
	order?: IndexOrder;
};

/** Largest page any Index list route serves. The server clamps `limit` above
 *  this without saying so, so `walk` refuses a bigger `batchSize` up front
 *  rather than paging in silently smaller steps. */
export const INDEX_MAX_PAGE_SIZE = 1000;

/** Options every `walk*` feed shares on top of its list filters. Page fetches
 *  retry with the same `retryCount`/`retryDelay`/`onError` vocabulary as
 *  `consume()`; the tradeoff is that a walk can pause for the retry delays
 *  instead of failing fast on the first 429. */
export type WalkOptions = PageRetryOptions & {
	/** Rows per page request. Default 200, max `INDEX_MAX_PAGE_SIZE` (1000). */
	batchSize?: number;
	/** Stops the walk. The iterator always rejects with the signal's reason (an
	 *  `AbortError` by default), whether the abort lands during a page request
	 *  (which is cancelled) or between yields, so a caller can tell a finished
	 *  walk from a stopped one. */
	signal?: AbortSignal;
};

type RequestSignal = { signal?: AbortSignal };

/** `FtTransfersListParams` without `limit`, plus walk options. */
export type FtTransfersWalkParams = Omit<FtTransfersListParams, "limit"> &
	WalkOptions;

/** A decoded non-fungible-token transfer: sender, recipient, asset, value. */
export type NftTransfer = {
	cursor: string;
	block_height: number;
	block_time?: string | null;
	tx_id: string;
	tx_index: number;
	event_index: number;
	event_type: "nft_transfer";
	contract_id: string;
	asset_identifier: string;
	sender: string;
	recipient: string;
	value: string;
};

/** One page of non-fungible-token transfers, with the cursor, tip, and reorgs. */
export type NftTransfersEnvelope<TRow = NftTransfer> = {
	events: TRow[];
	next_cursor: string | null;
	tip: IndexTip;
	reorgs: IndexReorg[];
};

/** See {@link FtTransferAlwaysFields}. */
export type NftTransferAlwaysFields = "cursor" | "block_height" | "event_type";

/** An nft-transfer row narrowed to the requested columns plus the always-present ones. */
export type NftTransferFields<F extends keyof NftTransfer & string> = Pick<
	NftTransfer,
	(F | NftTransferAlwaysFields) & keyof NftTransfer
>;

/** Column selection, paging, and filters for listing NFT transfers. */
export type NftTransfersListParams = {
	/** Columns to return (see {@link FtTransfersListParams.fields}). */
	fields?: readonly (keyof NftTransfer & string)[];
	cursor?: string | null;
	fromCursor?: string | null;
	limit?: number;
	contractId?: string;
	assetIdentifier?: string;
	sender?: string;
	recipient?: string;
	fromHeight?: number;
	toHeight?: number;
	/** `"desc"` reads newest first. See {@link IndexOrder}. */
	order?: IndexOrder;
};

/** `NftTransfersListParams` without `limit`, plus walk options. */
export type NftTransfersWalkParams = Omit<NftTransfersListParams, "limit"> &
	WalkOptions;

type IndexEventBase = {
	cursor: string;
	block_height: number;
	block_time?: string | null;
	tx_id: string;
	tx_index: number;
	event_index: number;
	contract_id: string | null;
	/** Submitting-transaction context, present only when `txContext: true` was
	 *  requested. `tx_sender` is the real tx sender — distinct from a transfer's
	 *  asset `sender`, and the only place a `print` event's sender is available.
	 *  Lets a consumer build per-event tx context without a `/v1/index/transactions`
	 *  call per event. */
	tx_sender?: string | null;
	tx_type?: string | null;
	tx_status?: string | null;
	tx_contract_id?: string | null;
	tx_function_name?: string | null;
};

/** A fungible-token transfer event. */
export type IndexFtTransfer = IndexEventBase & {
	event_type: "ft_transfer";
	asset_identifier: string;
	sender: string;
	recipient: string;
	amount: string;
};
/** A non-fungible-token transfer event. */
export type IndexNftTransfer = IndexEventBase & {
	event_type: "nft_transfer";
	asset_identifier: string;
	sender: string;
	recipient: string;
	value: string;
};
/** An STX transfer event. */
export type IndexStxTransfer = IndexEventBase & {
	event_type: "stx_transfer";
	sender: string;
	recipient: string;
	amount: string;
	memo: string | null;
};
/** An STX mint event. */
export type IndexStxMint = IndexEventBase & {
	event_type: "stx_mint";
	recipient: string;
	amount: string;
};
/** An STX burn event. */
export type IndexStxBurn = IndexEventBase & {
	event_type: "stx_burn";
	sender: string;
	amount: string;
};
/** An STX lock event with its unlock height. */
export type IndexStxLock = IndexEventBase & {
	event_type: "stx_lock";
	sender: string;
	amount: string;
	payload: { unlock_height: string | null };
};
/** A fungible-token mint event. */
export type IndexFtMint = IndexEventBase & {
	event_type: "ft_mint";
	asset_identifier: string;
	recipient: string;
	amount: string;
};
/** A fungible-token burn event. */
export type IndexFtBurn = IndexEventBase & {
	event_type: "ft_burn";
	asset_identifier: string;
	sender: string;
	amount: string;
};
/** A non-fungible-token mint event. */
export type IndexNftMint = IndexEventBase & {
	event_type: "nft_mint";
	asset_identifier: string;
	recipient: string;
	value: string;
};
/** A non-fungible-token burn event. */
export type IndexNftBurn = IndexEventBase & {
	event_type: "nft_burn";
	asset_identifier: string;
	sender: string;
	value: string;
};
/** A contract `print` event with its topic and value. */
export type IndexPrint = IndexEventBase & {
	event_type: "print";
	payload: { topic: string | null; value: unknown; raw_value: string | null };
};

/** A contract call made from inside another contract call. */
export type IndexNestedContractCall = IndexEventBase & {
	event_type: "nested_contract_call";
	sender: string | null;
	caller: string;
	function_name: string;
	function_args: unknown;
	raw_result: string | null;
};
/** A contract data variable write. */
export type IndexVarSet = IndexEventBase & {
	event_type: "var_set";
	var_name: string;
	raw_value: string;
	/** The written value decoded to JSON. */
	decoded: { value: unknown };
};
/** A contract map entry overwrite. */
export type IndexMapSet = IndexEventBase & {
	event_type: "map_set";
	map: string;
	raw_key: string;
	raw_value: string;
	/** The map key and written value decoded to JSON. */
	decoded: { key: unknown; value: unknown };
};
/** A new contract map entry. */
export type IndexMapInsert = IndexEventBase & {
	event_type: "map_insert";
	map: string;
	raw_key: string;
	raw_value: string;
	/** The map key and written value decoded to JSON. */
	decoded: { key: unknown; value: unknown };
};
/** A contract map entry deletion. */
export type IndexMapDelete = IndexEventBase & {
	event_type: "map_delete";
	map: string;
	raw_key: string;
	/** The deleted map key decoded to JSON. */
	decoded: { key: unknown };
};

/** Decoded chain event, discriminated by `event_type`. */
export type IndexEvent =
	| IndexFtTransfer
	| IndexNftTransfer
	| IndexStxTransfer
	| IndexStxMint
	| IndexStxBurn
	| IndexStxLock
	| IndexFtMint
	| IndexFtBurn
	| IndexNftMint
	| IndexNftBurn
	| IndexPrint
	| IndexNestedContractCall
	| IndexVarSet
	| IndexMapSet
	| IndexMapInsert
	| IndexMapDelete;

export type IndexEventType = IndexEvent["event_type"];

/** Fields every read returns regardless of `fields` — the consume contract
 *  (`cursor`, `block_height`) plus the union discriminant. */
export type IndexAlwaysFields = "cursor" | "block_height" | "event_type";

/** An event row narrowed to a `fields` selection (plus what always ships). */
export type IndexEventFields<
	T extends IndexEventType,
	F extends keyof IndexEventOf<T> & string,
> = Pick<IndexEventOf<T>, (F | IndexAlwaysFields) & keyof IndexEventOf<T>>;

/** One page of decoded events, with the cursor, tip, and reorgs. */
export type EventsEnvelope<
	T extends IndexEventType = IndexEventType,
	TRow = IndexEventOf<T>,
> = {
	events: TRow[];
	next_cursor: string | null;
	tip: IndexTip;
	reorgs: IndexReorg[];
};

/** The single decoded-event member matching one `event_type` literal.
 *  `IndexEventOf<"ft_transfer">` is `IndexFtTransfer`. */
export type IndexEventOf<T extends IndexEventType> = Extract<
	IndexEvent,
	{ event_type: T }
>;

/** Event type, paging, and filters for listing decoded events. */
export type EventsListParams<T extends IndexEventType = IndexEventType> = {
	/** Decoded types or VM types (`nested_contract_call`, `map_set`, …). */
	eventType: T;
	cursor?: string | null;
	fromCursor?: string | null;
	limit?: number;
	/** One id, or several to scope the sweep to a set of contracts (max 20).
	 *  Mutually exclusive with `trait`. */
	contractId?: string | readonly string[];
	assetIdentifier?: string;
	sender?: string;
	recipient?: string;
	functionName?: string;
	caller?: string;
	map?: string;
	varName?: string;
	/** Restrict to one transaction. */
	txId?: string;
	fromHeight?: number;
	toHeight?: number;
	/** `"desc"` reads newest first. See {@link IndexOrder}. */
	order?: IndexOrder;
	/** Restrict to contracts conforming to a trait/standard (e.g. "sip-010").
	 *  Mutually exclusive with contractId; contract-keyed event types only. */
	trait?: string;
	/** Join the submitting transaction into each event — populates `tx_sender`,
	 *  `tx_type`, `tx_status`, `tx_contract_id`, `tx_function_name`. Off by default.
	 *  Avoids a `/v1/index/transactions` call per event; for `print` events it's
	 *  the only source of the submitting sender. */
	txContext?: boolean;
	/**
	 * Return only these columns. The server projects the SELECT, so an
	 * unrequested field is physically absent — and the returned row type
	 * narrows to match, making a read of one a compile error rather than
	 * `undefined`.
	 *
	 * `cursor`, `block_height`, and `event_type` come back regardless: the
	 * first two are the consume contract, the third carries the discriminant.
	 * Don't list them.
	 *
	 * Cost note: this does NOT change your bill — Index meters per row read,
	 * not per field. What it buys is wire bytes, plus skipping the `blocks`
	 * join when `block_time` is omitted.
	 */
	fields?: readonly (keyof IndexEventOf<T> & string)[];
};

/** `EventsListParams` without `limit`, plus walk options. */
export type EventsWalkParams<T extends IndexEventType = IndexEventType> = Omit<
	EventsListParams<T>,
	"limit"
> &
	WalkOptions;

export type EventsConsumeParams<
	T extends IndexEventType = IndexEventType,
	TTx = never,
	// `fields` is omitted deliberately: the consume loop builds its page
	// request field-by-field and never forwarded it, so accepting the option
	// meant it type-checked and was then silently dropped. Consuming a
	// projected row is a real want — it needs the loop to thread it AND the
	// handler's row type to narrow, which is a larger change than pretending
	// the option works.
	// `order` is omitted too: a consumer tails forward from its checkpoint.
> = Omit<
	EventsListParams<T>,
	"cursor" | "fromCursor" | "limit" | "fields" | "order"
> &
	IndexConsumeOptions<IndexEventOf<T>, EventsEnvelope<T>, TTx>;

/** A decoded contract call: contract, function, sender, arguments, result. */
export type IndexContractCall = {
	cursor: string;
	block_height: number;
	block_time?: string | null;
	tx_id: string;
	tx_index: number;
	contract_id: string;
	function_name: string;
	sender: string;
	status: string;
	args: unknown[];
	/** Decoded result. A response keeps its branch: `{ ok: value }` or `{ err: value }`. */
	result: unknown;
	result_hex: string | null;
};

/** One page of contract calls, with the cursor, tip, and reorgs. */
export type ContractCallsEnvelope = {
	contract_calls: IndexContractCall[];
	next_cursor: string | null;
	tip: IndexTip;
	reorgs: IndexReorg[];
};

/** Paging and contract filters for listing contract calls. */
export type ContractCallsListParams = {
	cursor?: string | null;
	fromCursor?: string | null;
	limit?: number;
	/** One id, or several to scope the sweep to a set of contracts (max 20).
	 *  Mutually exclusive with `trait`. */
	contractId?: string | readonly string[];
	functionName?: string;
	sender?: string;
	fromHeight?: number;
	toHeight?: number;
	/** Restrict to contracts conforming to a trait/standard (e.g. "sip-010").
	 *  Mutually exclusive with contractId. */
	trait?: string;
	order?: IndexOrder;
};

/** `ContractCallsListParams` without `limit`, plus walk options. */
export type ContractCallsWalkParams = Omit<ContractCallsListParams, "limit"> &
	WalkOptions;

export type ContractCallsConsumeParams<TTx = never> = Omit<
	ContractCallsListParams,
	"cursor" | "fromCursor" | "limit" | "order"
> &
	IndexConsumeOptions<IndexContractCall, ContractCallsEnvelope, TTx>;

/** One canonical block in the sync map. Lean by design — block + parent hash
 *  for chain linkage, burn anchor for Bitcoin confirmations. Use `blocks` for
 *  the full block resource. */
export type IndexCanonicalBlock = {
	cursor: string;
	block_height: number;
	block_hash: string;
	parent_hash: string;
	burn_block_height: number;
	burn_block_hash: string | null;
};

/** One page of canonical blocks, with the next cursor and chain tip. */
export type CanonicalEnvelope = {
	canonical: IndexCanonicalBlock[];
	next_cursor: string | null;
	tip: IndexTip;
};

/** Paging and height filters for listing canonical blocks. */
export type CanonicalListParams = {
	cursor?: string | null;
	fromCursor?: string | null;
	limit?: number;
	fromHeight?: number;
	toHeight?: number;
};

/** `CanonicalListParams` without `limit`, plus walk options. */
export type CanonicalWalkParams = Omit<CanonicalListParams, "limit"> &
	WalkOptions;

/** One MARF write a block committed, in the node's write order. Present only
 *  from the height the instance's node subscribed to `state_writes`. */
export type IndexStateWrite = {
	/** `<block_height>:<ordinal>`. */
	cursor: string;
	block_height: number;
	/** Position in the block's write order: a separate clock from
	 *  `event_index`. */
	ordinal: number;
	/** Null for block-level writes. */
	tx_index: number | null;
	/** Full MARF key, e.g. `vm::<contract>::0::map::<hex>`. */
	key: string;
	value_hex: string;
	/** The writing transaction, present only when `txContext: true` was
	 *  passed; null for block-level writes. */
	tx_id?: string | null;
	tx_sender?: string | null;
	tx_type?: string | null;
	tx_status?: string | null;
	tx_contract_id?: string | null;
	tx_function_name?: string | null;
};

/** One page of contract state writes, with the cursor, tip, and reorgs. */
export type StateWritesEnvelope = {
	state_writes: IndexStateWrite[];
	next_cursor: string | null;
	tip: IndexTip;
	reorgs: IndexReorg[];
};

/** Paging and filters for listing contract state writes. */
export type StateWritesListParams = {
	cursor?: string | null;
	fromCursor?: string | null;
	limit?: number;
	fromHeight?: number;
	toHeight?: number;
	/** One block. Excludes `fromHeight`/`toHeight`; a cursor must sit at it. */
	blockHeight?: number;
	/** One contract (`<address>.<name>`): only keys under `vm::<contractId>::`. */
	contractId?: string;
	/** One address or contract principal; needs `contractId`. Keeps that contract's data map keys that contain it and its token balance keys owned by it. Matches keys only, never values. */
	principal?: string;
	/** Join the writing transaction's `tx_*` fields onto each row. */
	txContext?: boolean;
};

/** `StateWritesListParams` without `limit`, plus walk options. */
export type StateWritesWalkParams = Omit<StateWritesListParams, "limit"> &
	WalkOptions;

/**
 * One contract key's latest write at or below `at_height`.
 *
 * The same fields as a state write, without the feed cursor.
 */
export type IndexContractStateRow = Omit<IndexStateWrite, "cursor">;

/** One page of a contract's current state. */
export type ContractStateEnvelope = {
	state: IndexContractStateRow[];
	/** The last row's key, base64url; null on the last page. */
	next_cursor: string | null;
	/** The block the state was read at. */
	at_height: number;
	tip: IndexTip;
};

/** Filters and paging for reading a contract's current state. */
export type ContractStateListParams = {
	/** One contract (`<address>.<name>`). */
	contractId: string;
	/** One address or contract principal: only the contract's keys naming it. */
	principal?: string;
	/** Read the state as of this block. Defaults to the tip. */
	atHeight?: number;
	cursor?: string | null;
	limit?: number;
	/** Join the latest writing transaction's `tx_*` fields onto each row. */
	txContext?: boolean;
};

/** `ContractStateListParams` without `limit`, plus walk options. */
export type ContractStateWalkParams = Omit<ContractStateListParams, "limit"> &
	WalkOptions;

/** One contract that stores state keyed by a principal. */
export type IndexPrincipalContract = {
	contract_id: string;
	/** First block that wrote one of the principal's keys here. */
	first_height: number;
	/** Latest block that wrote one of the principal's keys here. */
	last_height: number;
	/** Canonical writes to the principal's keys in this contract. */
	writes: number;
};

/** One page of the contracts holding a principal's state. */
export type PrincipalContractsEnvelope = {
	contracts: IndexPrincipalContract[];
	/** The last contract's id, base64url; null on the last page. */
	next_cursor: string | null;
	tip: IndexTip;
};

/** Paging for the contracts holding a principal's state. */
export type PrincipalContractsListParams = {
	cursor?: string | null;
	limit?: number;
};

/** A block resource. Metadata is intentionally thin — only chain-linkage and
 *  burn-anchor fields are persisted (no miner / tx_count / signer). */
export type IndexBlock = {
	cursor: string;
	block_height: number;
	block_hash: string;
	parent_hash: string;
	burn_block_height: number;
	burn_block_hash: string | null;
	block_time: string | null;
	canonical: boolean;
};

/** One page of blocks, with the next cursor and chain tip. */
export type BlocksEnvelope = {
	blocks: IndexBlock[];
	next_cursor: string | null;
	tip: IndexTip;
};

/** One block and the chain tip. */
export type BlockEnvelope = {
	block: IndexBlock;
	tip: IndexTip;
};

/** Paging and height filters for listing blocks. */
export type BlocksListParams = {
	cursor?: string | null;
	fromCursor?: string | null;
	limit?: number;
	fromHeight?: number;
	toHeight?: number;
};

/** `BlocksListParams` without `limit`, plus walk options. */
export type BlocksWalkParams = Omit<BlocksListParams, "limit"> & WalkOptions;

// Mirrors DecodedPostCondition in packages/api/src/index/transaction-decode.ts
// (source of truth) — this type is hand-maintained, not generated, so the two
// must move together.
export type IndexPostCondition =
	| {
			type: "stx";
			principal: string;
			condition_code: number;
			condition_code_name: string | null;
			amount: string;
	  }
	| {
			type: "ft";
			principal: string;
			asset_identifier: string;
			condition_code: number;
			condition_code_name: string | null;
			amount: string;
	  }
	| {
			type: "nft";
			principal: string;
			asset_identifier: string;
			asset_value: unknown;
			condition_code: number;
			condition_code_name: string | null;
	  }
	// SIP-045 (epoch 4.0 / pox-5): gates stake / register-for-bond / stake-update.
	| {
			type: "staking";
			principal: string;
			condition_code: number;
			condition_code_name: string | null;
			amount: string;
	  }
	// SIP-045 (epoch 4.0 / pox-5): gates non-locking PoX state changes, e.g.
	// unstake / announce-l1-early-exit. No amount — see PoxPostConditionWire.
	| {
			type: "pox";
			principal: string;
			condition_code: number;
			condition_code_name: string | null;
	  };

/** Full transaction document: columnar fields plus `raw_tx`-decoded enrichment.
 *  Payload sub-objects are present only for the matching `tx_type`; enrichment
 *  fields are null when `raw_tx` isn't decodable (e.g. burnchain ops). */
export type IndexTransaction = {
	cursor: string;
	tx_id: string;
	block_height: number;
	block_time?: string | null;
	tx_index: number;
	tx_type: string;
	sender: string;
	status: string;
	fee: string | null;
	nonce: string | null;
	sponsored: boolean | null;
	anchor_mode: string | null;
	post_condition_mode: string | null;
	post_conditions: IndexPostCondition[];
	contract_call?: {
		contract_id: string;
		function_name: string;
		function_args: unknown[];
		/** Raw hex-encoded ClarityValues; decode(function_args_hex[i]) === function_args[i]. */
		function_args_hex: string[];
		/** Decoded result. A response keeps its branch: `{ ok: value }` or `{ err: value }`. */
		result: unknown;
		result_hex: string | null;
	};
	token_transfer?: { recipient: string; amount: string; memo: string };
	smart_contract?: {
		contract_id: string | null;
		clarity_version: number | null;
	};
	coinbase?: { alt_recipient: string | null };
	tenure_change?: { cause: number };
};

/** One page of transactions, with the cursor, tip, and reorgs. */
export type TransactionsEnvelope<TRow = IndexTransaction> = {
	transactions: TRow[];
	next_cursor: string | null;
	tip: IndexTip;
	reorgs: IndexReorg[];
};

/** One transaction and the chain tip. */
export type TransactionEnvelope = {
	transaction: IndexTransaction;
	tip: IndexTip;
};

/** Transaction columns that survive any projection. */
export type TransactionAlwaysFields = "cursor" | "block_height" | "tx_id";

/** A Transaction row narrowed to the requested columns plus the always-present ones. */
export type TransactionFields<F extends keyof IndexTransaction & string> = Pick<
	IndexTransaction,
	(F | TransactionAlwaysFields) & keyof IndexTransaction
>;

/** Column selection, paging, and filters for listing transactions. */
export type TransactionsListParams = {
	/**
	 * Columns to return. The server projects the row, so an unrequested column
	 * is physically absent — and the narrowing overload on `list` makes reading
	 * one a compile error rather than `undefined` at runtime.
	 */
	fields?: readonly (keyof IndexTransaction & string)[];
	cursor?: string | null;
	fromCursor?: string | null;
	limit?: number;
	type?: string;
	sender?: string;
	contractId?: string;
	fromHeight?: number;
	toHeight?: number;
};

/** `TransactionsListParams` without `limit`, plus walk options. */
export type TransactionsWalkParams = Omit<TransactionsListParams, "limit"> &
	WalkOptions;

/** A pending (unconfirmed) transaction. Like a transaction document but
 *  pre-chain — no block_height/tx_index/result/events — with `received_at` and
 *  a sequence cursor instead of a block position. */
export type IndexMempoolTransaction = {
	cursor: string;
	tx_id: string;
	tx_type: string;
	sender: string;
	received_at?: string | null;
	fee: string | null;
	nonce: string | null;
	sponsored: boolean | null;
	anchor_mode: string | null;
	post_condition_mode: string | null;
	post_conditions: IndexPostCondition[];
	contract_call?: {
		contract_id: string;
		function_name: string;
		function_args: unknown[];
	};
	token_transfer?: { recipient: string; amount: string; memo: string };
	smart_contract?: { clarity_version: number | null };
	coinbase?: { alt_recipient: string | null };
	tenure_change?: { cause: number };
};

/** One page of pending transactions, with the next cursor and chain tip. */
export type MempoolEnvelope = {
	mempool: IndexMempoolTransaction[];
	next_cursor: string | null;
	tip: IndexTip;
};

/** One pending transaction and the chain tip. */
export type MempoolTransactionEnvelope = {
	transaction: IndexMempoolTransaction;
	tip: IndexTip;
};

/** Paging and sender filters for listing pending transactions. */
export type MempoolListParams = {
	cursor?: string | null;
	fromCursor?: string | null;
	limit?: number;
	sender?: string;
	type?: string;
	/** Filter to pending calls to a single contract (e.g. `SP….contract`). */
	contractId?: string;
	/** Filter to pending calls to a single function (composes with `contractId`). */
	functionName?: string;
};

/** `MempoolListParams` without `limit`, plus walk options. */
export type MempoolWalkParams = Omit<MempoolListParams, "limit"> & WalkOptions;

/**
 * Per-topic print payload schema for a contract, inferred from sampled events.
 *
 * `topics` is sorted by count desc; `sampled` is true when the contract has
 * more print events than the windows examined.
 */
export type PrintSchemaResponse = {
	contract_id: string;
	topics: InferredTopicSchema[];
	sampled: boolean;
	total_events: number;
	/** True when the count hit the server-side cap (total_events is the cap). */
	total_events_capped: boolean;
	sample: {
		size: number;
		newest_height: number | null;
		oldest_height: number | null;
	};
	tip: IndexTip;
};

/** The decoded `sbtc_events` topics — one source of truth in
 *  `@secondlayer/stacks/sbtc` (already a dependency), re-exported here. */
export type { SbtcEventTopic } from "@secondlayer/stacks/sbtc";

export type SbtcWithdrawalStatus = "REQUESTED" | "ACCEPTED" | "REJECTED";

/** A completed sBTC peg-in, keyed by `bitcoin_txid` (deposits carry no
 *  `request_id`). One terminal `completed-deposit` event per deposit. */
export type IndexSbtcDeposit = {
	cursor: string;
	block_height: number;
	block_time?: string | null;
	tx_id: string;
	tx_index: number;
	event_index: number;
	/** Sats minted: the deposited BTC minus `fee`. */
	amount: string | null;
	/** Stacks principal the deposit minted sBTC to (a wallet or contract). */
	recipient: string | null;
	bitcoin_txid: string | null;
	output_index: number | null;
	/** Sats the signers took to sweep the deposit. Null until read from Bitcoin. */
	fee: string | null;
	/** Most the depositor allowed the signers to take. */
	max_fee: string | null;
};

/** A deposit fetched by Bitcoin txid — always terminal, hence `status`. */
export type IndexSbtcDepositDetail = IndexSbtcDeposit & { status: "COMPLETED" };

/**
 * A peg-out as one row per request, with its latest status.
 *
 * Collapsed to one row per `request_id`, with lifecycle `status` derived from
 * the latest accept/reject.
 */
export type IndexSbtcWithdrawal = {
	cursor: string;
	request_id: number;
	status: SbtcWithdrawalStatus;
	amount: string | null;
	sender: string | null;
	recipient_btc_version: number | null;
	recipient_btc_hashbytes: string | null;
	sweep_txid: string | null;
	/** BTC L1 settlement of the committed sweep: true once confirmed, false while
	 *  pending, null when there is no sweep yet (REQUESTED). */
	settlement_confirmed: boolean | null;
	/** BTC confirmations on the sweep tx as of the current Bitcoin tip, null
	 *  when no settlement row yet. */
	btc_confirmations: number | null;
	/** Confirming BTC block height, null while unconfirmed / no sweep. */
	btc_block_height: number | null;
	/** When the sweep crossed the confirmation threshold (ISO), null otherwise. */
	confirmed_at: string | null;
	/** Monotonic stamp taken when the sweep became confirmed; resume a scan
	 *  from it with `confirmed_after_seq`. Null while unsettled. */
	settlement_seq: number | null;
	requested_at?: string | null;
	resolved_at?: string | null;
};

/** One phase of a withdrawal's lifecycle (the on-Stacks event that drove it). */
export type IndexSbtcWithdrawalPhase = {
	block_height: number;
	block_time: string | null;
	tx_id: string;
};

/** A single peg-out's full assembled lifecycle, fetched by `request_id`.
 *  `finalized` is true once terminal and past the reorg margin. */
export type IndexSbtcWithdrawalDetail = {
	request_id: number;
	status: SbtcWithdrawalStatus;
	amount: string | null;
	sender: string | null;
	recipient_btc_version: number | null;
	recipient_btc_hashbytes: string | null;
	requested: IndexSbtcWithdrawalPhase;
	accepted:
		| (IndexSbtcWithdrawalPhase & {
				sweep_txid: string | null;
				signer_bitmap: string | null;
		  })
		| null;
	rejected: IndexSbtcWithdrawalPhase | null;
	settlement: {
		sweep_txid: string | null;
		btc_confirmations: number | null;
		settlement_confirmed: boolean | null;
		/** Confirming Bitcoin block height; null until the sweep confirms. */
		btc_block_height: number | null;
		/** ISO timestamp the sweep first crossed the confirmation threshold. */
		confirmed_at: string | null;
	};
	finalized: boolean;
};

/**
 * A raw decoded sBTC protocol-state event, one per event.
 *
 * It is the full `sbtc_events` row, one per event across all topics.
 */
export type IndexSbtcEvent = {
	cursor: string;
	block_height: number;
	block_time?: string | null;
	tx_id: string;
	tx_index: number;
	event_index: number;
	topic: SbtcEventTopic;
	request_id: number | null;
	amount: string | null;
	sender: string | null;
	/** `completed-deposit` only: the principal the deposit minted sBTC to. */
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

/** The peg "scoreboard" — a single all-time canonical aggregate. */
export type IndexSbtcSummary = {
	total_deposits: number;
	total_withdrawals_requested: number;
	total_withdrawals_accepted: number;
	total_withdrawals_rejected: number;
	net_peg_flow_sats: string;
	total_locked_sats: string;
	sbtc_supply_sats: string | null;
};

/** One page of sBTC deposits, with the cursor, tip, and reorgs. */
export type SbtcDepositsEnvelope<TRow = IndexSbtcDeposit> = {
	deposits: TRow[];
	next_cursor: string | null;
	tip: IndexTip;
	reorgs: IndexReorg[];
	/** Present only when the sBTC decoder is disabled, explaining an empty feed. */
	notes?: string;
};

/** One sBTC deposit and the chain tip. */
export type SbtcDepositEnvelope = {
	deposit: IndexSbtcDepositDetail;
	tip: IndexTip;
};

/** One page of sBTC withdrawals, with the cursor, tip, and reorgs. */
export type SbtcWithdrawalsEnvelope<TRow = IndexSbtcWithdrawal> = {
	withdrawals: TRow[];
	next_cursor: string | null;
	tip: IndexTip;
	reorgs: IndexReorg[];
	notes?: string;
};

/** One sBTC withdrawal and the chain tip. */
export type SbtcWithdrawalEnvelope = {
	withdrawal: IndexSbtcWithdrawalDetail;
	tip: IndexTip;
};

/** One page of sBTC events, with the cursor, tip, and reorgs. */
export type SbtcEventsEnvelope = {
	events: IndexSbtcEvent[];
	next_cursor: string | null;
	tip: IndexTip;
	reorgs: IndexReorg[];
	notes?: string;
};

/** The sBTC totals and the chain tip. */
export type SbtcSummaryEnvelope = {
	summary: IndexSbtcSummary;
	tip: IndexTip;
	notes?: string;
};

/** Column selection, paging, and filters for listing sBTC deposits. */
export type SbtcDepositsListParams = {
	cursor?: string | null;
	fromCursor?: string | null;
	limit?: number;
	/** Clamp to the finality boundary — only settled deposits past the reorg margin. */
	confirmed?: boolean;
	recipient?: string;
	bitcoinTxid?: string;
	fromHeight?: number;
	toHeight?: number;
	/**
	 * Columns to return. The server projects the row, so an unrequested column
	 * is physically absent — and the narrowing overload on `list` makes reading
	 * one a compile error rather than `undefined` at runtime.
	 */
	fields?: readonly (keyof IndexSbtcDeposit & string)[];
};

/** Deposit columns that survive any projection — pagination needs them. */
export type SbtcDepositAlwaysFields = "cursor" | "block_height";

/** A deposit row narrowed to the requested columns plus the always-present ones. */
export type SbtcDepositFields<F extends keyof IndexSbtcDeposit & string> = Pick<
	IndexSbtcDeposit,
	(F | SbtcDepositAlwaysFields) & keyof IndexSbtcDeposit
>;

/** `SbtcDepositsListParams` without `limit`, plus walk options. */
export type SbtcDepositsWalkParams = Omit<SbtcDepositsListParams, "limit"> &
	WalkOptions;

/** SbtcWithdrawal columns that survive any projection. */
export type SbtcWithdrawalAlwaysFields = "cursor" | "request_id";

/** A SbtcWithdrawal row narrowed to the requested columns plus the always-present ones. */
export type SbtcWithdrawalFields<F extends keyof IndexSbtcWithdrawal & string> =
	Pick<
		IndexSbtcWithdrawal,
		(F | SbtcWithdrawalAlwaysFields) & keyof IndexSbtcWithdrawal
	>;

/** Column selection, paging, and filters for listing sBTC withdrawals. */
export type SbtcWithdrawalsListParams = {
	/**
	 * Columns to return. The server projects the row, so an unrequested column
	 * is physically absent — and the narrowing overload on `list` makes reading
	 * one a compile error rather than `undefined` at runtime.
	 */
	fields?: readonly (keyof IndexSbtcWithdrawal & string)[];
	cursor?: string | null;
	fromCursor?: string | null;
	limit?: number;
	confirmed?: boolean;
	status?: SbtcWithdrawalStatus;
	sender?: string;
	requestId?: number;
	/** Filter by BTC L1 settlement: true → only confirmed sweeps; false → not
	 *  yet confirmed (pending or no sweep). */
	settlementConfirmed?: boolean;
	fromHeight?: number;
	toHeight?: number;
};

/** `SbtcWithdrawalsListParams` without `limit`, plus walk options. */
export type SbtcWithdrawalsWalkParams = Omit<
	SbtcWithdrawalsListParams,
	"limit"
> &
	WalkOptions;

/** Paging and filters for listing sBTC events. */
export type SbtcEventsListParams = {
	cursor?: string | null;
	fromCursor?: string | null;
	limit?: number;
	confirmed?: boolean;
	topic?: SbtcEventTopic;
	sender?: string;
	recipient?: string;
	requestId?: number;
	bitcoinTxid?: string;
	fromHeight?: number;
	toHeight?: number;
};

/** `SbtcEventsListParams` without `limit`, plus walk options. */
export type SbtcEventsWalkParams = Omit<SbtcEventsListParams, "limit"> &
	WalkOptions;

export type SbtcEventsConsumeParams<TTx = never> = Omit<
	SbtcEventsListParams,
	"cursor" | "fromCursor" | "limit"
> &
	IndexConsumeOptions<IndexSbtcEvent, SbtcEventsEnvelope, TTx>;

export type SbtcDepositsConsumeParams<TTx = never> = Omit<
	SbtcDepositsListParams,
	// `fields` omitted for the same reason as EventsConsumeParams: the consume
	// loop never forwarded it, so accepting the option meant it type-checked
	// and was then silently dropped. Consuming a projected row needs the
	// handler's row type to narrow too — a larger change than pretending the
	// option works.
	"cursor" | "fromCursor" | "limit" | "fields"
> &
	IndexConsumeOptions<IndexSbtcDeposit, SbtcDepositsEnvelope, TTx>;

/** `index.sbtc` — the decoded sBTC peg surface (deposits, withdrawals, raw
 *  events, scoreboard). The only productized decoded sBTC peg feed on Stacks. */
export interface SbtcResource {
	deposits: {
		/**
		 * Read one page of completed sBTC deposits.
		 *
		 * Filter by `recipient`, `bitcoinTxid`, and a height range. `confirmed: true` keeps only deposits past the finality boundary. `fields` returns only those columns and narrows the row type; `cursor` and `block_height` always come back.
		 */
		list<const F extends keyof IndexSbtcDeposit & string>(
			params: SbtcDepositsListParams & { fields: readonly F[] },
		): Promise<SbtcDepositsEnvelope<SbtcDepositFields<F>>>;
		list(params?: SbtcDepositsListParams): Promise<SbtcDepositsEnvelope>;
		/**
		 * Iterate every completed sBTC deposit, paging for you.
		 *
		 * Takes the same filters as `list`. Not a live index: it does not checkpoint, ignores reorgs, and ends when it catches the tip. `batchSize` defaults to 200 (max 1000); page fetches retry on 429 and 5xx; aborting `signal` rejects the iterator.
		 */
		walk(params?: SbtcDepositsWalkParams): AsyncIterable<IndexSbtcDeposit>;
		/**
		 * Run a checkpointed, reorg-aware indexer over completed deposits.
		 *
		 * Deposits are append-only, so they are safe to mirror. See
		 * {@link IndexConsumeOptions}.
		 */
		consume<TTx = never>(
			params: SbtcDepositsConsumeParams<TTx> & { sink?: ConsumerSink<TTx> },
		): Promise<{
			cursor: string | null;
			pages: number;
			emptyPolls: number;
		}>;
		/** Fetch a completed deposit by Bitcoin txid; 404 → null. */
		get(bitcoinTxid: string): Promise<SbtcDepositEnvelope | null>;
	};
	withdrawals: {
		/**
		 * Read one page of sBTC withdrawals, each with its current status.
		 *
		 * Filter by `status` (`REQUESTED`, `ACCEPTED`, `REJECTED`), `sender`, `requestId`, `settlementConfirmed`, and a height range. A row changes as the peg-out moves along, which is why withdrawals have no `consume`. `fields` returns only those columns and narrows the row type; `cursor` and `request_id` always come back.
		 */
		list<const F extends keyof IndexSbtcWithdrawal & string>(
			params: SbtcWithdrawalsListParams & { fields: readonly F[] },
		): Promise<SbtcWithdrawalsEnvelope<SbtcWithdrawalFields<F>>>;
		list(params?: SbtcWithdrawalsListParams): Promise<SbtcWithdrawalsEnvelope>;
		/**
		 * Iterate every sBTC withdrawal, paging for you.
		 *
		 * Takes the same filters as `list`. Not a live index: it does not checkpoint, ignores reorgs, and ends when it catches the tip. `batchSize` defaults to 200 (max 1000); page fetches retry on 429 and 5xx; aborting `signal` rejects the iterator.
		 */
		walk(
			params?: SbtcWithdrawalsWalkParams,
		): AsyncIterable<IndexSbtcWithdrawal>;
		/** Fetch a withdrawal's full lifecycle by request id; 404 → null. */
		get(requestId: number): Promise<SbtcWithdrawalEnvelope | null>;
		// No `consume` by design: a withdrawal row is a lifecycle aggregate keyed
		// by `request_id`, and it MUTATES as the peg-out moves REQUESTED →
		// ACCEPTED/REJECTED → settled. A checkpointed cursor only ever moves
		// forward, so a consumer would commit a row as REQUESTED and never see it
		// transition. Mirror the append-only `events` feed and derive status from
		// the withdrawal-{create,accept,reject} topics instead.
	};
	events: {
		/**
		 * Read one page of the raw sBTC peg event log.
		 *
		 * Filter by `topic`, `sender`, `recipient`, `requestId`, `bitcoinTxid`, and a height range. `confirmed: true` keeps only events past the finality boundary.
		 */
		list(params?: SbtcEventsListParams): Promise<SbtcEventsEnvelope>;
		/**
		 * Iterate every sBTC peg event, paging for you.
		 *
		 * Takes the same filters as `list`. Not a live index: it does not checkpoint, ignores reorgs, and ends when it catches the tip. `batchSize` defaults to 200 (max 1000); page fetches retry on 429 and 5xx; aborting `signal` rejects the iterator.
		 */
		walk(params?: SbtcEventsWalkParams): AsyncIterable<IndexSbtcEvent>;
		/**
		 * Run a checkpointed, reorg-aware indexer over the raw peg event log.
		 *
		 * The log is append-only across all six topics. See
		 * {@link IndexConsumeOptions}.
		 */
		consume<TTx = never>(
			params: SbtcEventsConsumeParams<TTx> & { sink?: ConsumerSink<TTx> },
		): Promise<{
			cursor: string | null;
			pages: number;
			emptyPolls: number;
		}>;
	};
	/**
	 * Get the all-time sBTC peg scoreboard.
	 *
	 * A single aggregate, with no pagination.
	 */
	summary(): Promise<SbtcSummaryEnvelope>;
}

// ── PoX reward cycles (/v1/index/pox/cycles) ───────────────────────
// Reports the CURRENT PoX (PoX-5). PoX-4 history is final and not
// served here — read pox-4 calls via `index.contractCalls`. At the
// next PoX fork, `pox_version` flips and this shape changes again; the
// resource path stays `index.pox.cycles`.

/** One pox-5 reward cycle, exact to the node. */
export type IndexPoxCycle = {
	reward_cycle: number;
	/** Bitcoin block at which this cycle starts. */
	start_burn_height: number;
	/** Bitcoin block at which this cycle's totals froze (the prior cycle's prepare phase). */
	prepare_start_burn_height: number;
	/** Bitcoin block at which this cycle ends. */
	end_burn_height: number;
	/** STX + bond ustx delegated to signers this cycle (bigint-safe string). */
	total_stacked_ustx: string;
	/** STX actually counted toward rewards — signers below the 50k STX threshold don't count. */
	reward_eligible_ustx: string;
	/** Distinct stakers (STX and bond) with a position this cycle. */
	stakers: number;
	/** Signers that met the 50,000 STX delegation threshold this cycle. */
	signers_in_set: number;
	/** Bond index (as a string key) -> sats staked for this cycle. */
	bond_sats: Record<string, string>;
	bond_total_sats: string;
	/** sBTC currently custodied by pox-5 (non-L1 bonds only) — a running total,
	 *  not scoped to this cycle. Not in this endpoint: unclaimed/pending rewards. */
	sbtc_custodied_sats: string;
	rewards_allocated_stx: string;
	rewards_allocated_bond: string;
	reserve_deposit: string;
	/** Cumulative STX rewards per micro-STX for this cycle; `null` before the first distribution. */
	rewards_per_token_stx: string | null;
	/** Bond index (as a string key) -> cumulative rewards-per-sat for this cycle. */
	rewards_per_token_bond: Record<string, string>;
	/** Distributions run for this cycle so far (0, 1, or 2). */
	distributions: number;
	rewards_claimed: string;
	/** Stacks block height this rollup was last computed through. */
	computed_through_height: number;
	/** True for the cycle containing the tip's burn height. */
	is_current: boolean;
	/** True once totals can no longer change (the tip has reached
	 *  `prepare_start_burn_height`). Closed and current cycles are always
	 *  frozen; only a not-yet-started future cycle is open. */
	is_frozen: boolean;
};

/** One signer's share of a pox-5 reward cycle. */
export type IndexPoxCycleSigner = {
	signer: string;
	/** Total ustx delegated to this signer this cycle (STX + bond). */
	delegated_ustx: string;
	/** STX-only (non-bond) ustx delegated to this signer this cycle. */
	stx_only_ustx: string;
	/** STX shares counted toward rewards — 0 unless the signer met the 50k threshold. */
	reward_shares_ustx: string;
	in_set: boolean;
	rewards_claimed: string;
};

/** One page of reward cycles, newest first, with the next cursor. */
export type PoxCyclesEnvelope = {
	/** The PoX version this response reports. Currently 5. */
	pox_version: 5;
	cycles: IndexPoxCycle[];
	/** The next `reward_cycle` to page from (cycles descend), or null at the end. */
	next_cursor: number | null;
	tip: IndexTip;
};

/** One reward cycle with its signers and the chain tip. */
export type PoxCycleEnvelope = {
	pox_version: 5;
	cycle: IndexPoxCycle & { signers: IndexPoxCycleSigner[] };
	tip: IndexTip;
};

/** Paging for listing reward cycles. */
export type PoxCyclesListParams = {
	/** A `reward_cycle` to page from; the page returns cycles below it (descending). */
	cursor?: number | null;
	limit?: number;
};

/** `PoxCyclesListParams` without `limit`, plus walk options. */
export type PoxCyclesWalkParams = Omit<PoxCyclesListParams, "limit"> &
	WalkOptions;

/** `index.pox` — reward cycles of the current PoX (PoX-5). */
export interface PoxResource {
	cycles: {
		/**
		 * Read one page of PoX reward cycles, newest first.
		 *
		 * `cursor` is a `reward_cycle` number, and the page returns the cycles below it. `next_cursor` is the next cycle number to page from, or `null` at the end. This reports the current PoX (PoX-5); PoX-4 history is not served here, so read `stacking` for it.
		 */
		list(params?: PoxCyclesListParams): Promise<PoxCyclesEnvelope>;
		/**
		 * Iterate every reward cycle, paging for you.
		 *
		 * Takes the same filters as `list` (it pages by reward cycle number). Not a live index: it does not checkpoint, ignores reorgs, and ends when it catches the tip. `batchSize` defaults to 200 (max 1000); page fetches retry on 429 and 5xx; aborting `signal` rejects the iterator.
		 */
		walk(params?: PoxCyclesWalkParams): AsyncIterable<IndexPoxCycle>;
		/**
		 * Get one reward cycle by number, or `null`.
		 *
		 * Resolves to `null` on 404: an unknown cycle, or one below pox-5's first
		 * reward cycle (141), whose PoX-4 history is final and not served here.
		 */
		get(rewardCycle: number): Promise<PoxCycleEnvelope | null>;
	};
}

/** The decoded `pox-5` boot-contract print topics (SIP-045 Bitcoin Staking) —
 *  one source of truth in `@secondlayer/stacks/pox5` (already a dependency;
 *  the old "SDK owns its own dependency surface" rationale predated that). */
export type IndexPox5EventTopic = Pox5EventTopic;

/** A raw decoded PoX-5 print event. Promoted fields cover the hot query paths;
 *  `data` always carries the full decoded tuple, including nested shapes
 *  (`btc-lockup`, `bond-rewards`, `bond-periods`) that have no flat column. */
export type IndexPox5Event = {
	cursor: string;
	block_height: number;
	block_time: string | null;
	tx_id: string;
	tx_index: number;
	event_index: number;
	topic: IndexPox5EventTopic;
	staker: string | null;
	signer: string | null;
	signer_manager: string | null;
	bond_index: number | null;
	/** ustx, bigint-safe string. */
	amount_ustx: string | null;
	/** sats, bigint-safe string. */
	amount_sats: string | null;
	reward_cycle: number | null;
	first_reward_cycle: number | null;
	unlock_cycle: number | null;
	unlock_burn_height: number | null;
	is_l1_lock: boolean | null;
	signer_key: string | null;
	/** The full decoded print tuple as JSON. */
	data: unknown;
};

/** One page of PoX-5 events, with the cursor, tip, and reorgs. */
export type Pox5EventsEnvelope<TRow = IndexPox5Event> = {
	events: TRow[];
	next_cursor: string | null;
	tip: IndexTip;
	reorgs: IndexReorg[];
	/** Present only when the PoX-5 decoder is disabled, explaining an empty feed. */
	notes?: string;
};

/** Pox5Event columns that survive any projection. */
export type Pox5EventAlwaysFields = "cursor" | "block_height" | "topic";

/** A Pox5Event row narrowed to the requested columns plus the always-present ones. */
export type Pox5EventFields<F extends keyof IndexPox5Event & string> = Pick<
	IndexPox5Event,
	(F | Pox5EventAlwaysFields) & keyof IndexPox5Event
>;

/** Column selection, paging, and filters for listing PoX-5 events. */
export type Pox5EventsListParams = {
	/**
	 * Columns to return. The server projects the row, so an unrequested column
	 * is physically absent — and the narrowing overload on `list` makes reading
	 * one a compile error rather than `undefined` at runtime.
	 */
	fields?: readonly (keyof IndexPox5Event & string)[];
	cursor?: string | null;
	fromCursor?: string | null;
	limit?: number;
	/** Clamp to the finality boundary — only rows past the reorg margin. */
	confirmed?: boolean;
	topic?: IndexPox5EventTopic;
	staker?: string;
	signer?: string;
	signerManager?: string;
	bondIndex?: number;
	rewardCycle?: number;
	fromHeight?: number;
	toHeight?: number;
};

/** `Pox5EventsListParams` without `limit`, plus walk options. */
export type Pox5EventsWalkParams = Omit<Pox5EventsListParams, "limit"> &
	WalkOptions;

export type Pox5EventsConsumeParams<TTx = never> = Omit<
	Pox5EventsListParams,
	"cursor" | "fromCursor" | "limit"
> &
	IndexConsumeOptions<IndexPox5Event, Pox5EventsEnvelope, TTx>;

/** `index.pox5` — decoded PoX-5 print events, the staking primitive from the
 *  epoch 4.0 hard fork onward. */
export interface Pox5Resource {
	events: {
		/**
		 * Read one page of decoded PoX-5 staking events.
		 *
		 * Filter by `topic`, `staker`, `signer`, `signerManager`, `bondIndex`, `rewardCycle`, and a height range. `confirmed: true` keeps only rows past the finality boundary. `fields` returns only those columns and narrows the row type; `cursor`, `block_height`, and `topic` always come back.
		 */
		list<const F extends keyof IndexPox5Event & string>(
			params: Pox5EventsListParams & { fields: readonly F[] },
		): Promise<Pox5EventsEnvelope<Pox5EventFields<F>>>;
		list(params?: Pox5EventsListParams): Promise<Pox5EventsEnvelope>;
		/**
		 * Iterate every PoX-5 event, paging for you.
		 *
		 * Takes the same filters as `list`. Not a live index: it does not checkpoint, ignores reorgs, and ends when it catches the tip. `batchSize` defaults to 200 (max 1000); page fetches retry on 429 and 5xx; aborting `signal` rejects the iterator.
		 */
		walk(params?: Pox5EventsWalkParams): AsyncIterable<IndexPox5Event>;
		/**
		 * Run a checkpointed, reorg-aware indexer over PoX-5 events.
		 *
		 * The pox-5 print log is append-only across all 19 topics. See
		 * {@link IndexConsumeOptions}.
		 */
		consume<TTx = never>(
			params: Pox5EventsConsumeParams<TTx> & { sink?: ConsumerSink<TTx> },
		): Promise<{
			cursor: string | null;
			pages: number;
			emptyPolls: number;
		}>;
	};
}

/** A rune's `<block>:<tx>` id — the etch transaction's position, e.g. `840000:3`. */
export type RuneId = `${number}:${number}`;

/**
 * A rune id or name, in any case, with or without spacers.
 *
 * `DOG•GO•TO•THE•MOON`, `dog.go.to.the.moon` and `doggotothemoon` all resolve
 * to the same rune.
 *
 * Typing every rune name is a no: 178k runes and growing, so a generated union
 * would be huge and stale on day one. `list({ search })` covers discovery.
 */
export type RuneRef = RuneId | (string & {});

/** The Bitcoin chain tip a Runes read was served against — a separate clock
 *  from the Stacks {@link IndexTip}: Runes ingest tracks Bitcoin blocks, not
 *  Stacks ones. */
export type IndexBitcoinTip = {
	block_height: number;
	finalized_height: number;
	lag_seconds: number;
};

/** A Bitcoin fork the Runes indexer rolled back. Rows in
 *  `[orphaned_from, orphaned_to]` were replaced; undo anything you committed
 *  from them. Block-level only — a Bitcoin reorg has no Stacks-style
 *  event_index component. */
export type IndexBtcReorg = {
	id: string;
	detected_at: string;
	fork_point_height: number;
	old_hash: string;
	new_hash: string;
	orphaned_from: number;
	orphaned_to: number;
	new_tip_height: number;
};

/** The rune identity bundle every Runes response embeds, so a client never
 *  needs a second lookup just to show a name next to an event or a balance. */
export type IndexRuneRefSummary = {
	id: string;
	/** Spacers stripped, uppercase. */
	name: string;
	/** As etched, spacers (`•`) included. */
	spaced_name: string;
	symbol: string | null;
	divisibility: number;
};

/** Mint terms, or `null` for a premine-only rune that was never mintable. */
export type IndexRuneTerms = {
	amount: string | null;
	cap: string | null;
	height_start: string | null;
	height_end: string | null;
	offset_start: string | null;
	offset_end: string | null;
};

/**
 * One etched rune: identity, counters, supply, and mint terms.
 *
 * Counters cover premine, mint, and burn; supply is computed.
 */
export type IndexRuneEntry = IndexRuneRefSummary & {
	/** Etch sequence number (u128 decimal string) — 0 is genesis. */
	number: string;
	/** Premined amount, u128 decimal string. Never `Number()`. */
	premine: string;
	/** Computed: `premine + mints × terms.amount` (0 with no terms). u128
	 *  decimal string. */
	supply: string;
	burned: string;
	mints: string;
	turbo: boolean;
	etching_txid: string;
	etched_height: number;
	etched_tx_index: number;
	terms: IndexRuneTerms | null;
};

/** One page of runes, with the cursor and Bitcoin tip. */
export type RunesEnvelope<TRow = IndexRuneEntry> = {
	runes: TRow[];
	next_cursor: string | null;
	tip: IndexBitcoinTip;
	/** Always empty: `list` reads a reorg-corrected snapshot table, not an
	 *  append-only log — there is no stale page to reconcile. */
	reorgs: IndexBtcReorg[];
	/** Present only when Runes data is not configured on this instance. */
	notes?: string;
};

/** Name search, sort order, and paging for listing runes. */
export type RunesListParams = {
	/** Name prefix, spacers and case ignored (`dog` matches `DOG•GO•TO•THE•MOON`). */
	search?: string;
	/** `number` (etch order, oldest first — default) or `mints` (busiest first). */
	sort?: "number" | "mints";
	cursor?: string | null;
	limit?: number;
};

/** One rune and the Bitcoin tip. */
export type RuneEnvelope = {
	rune: IndexRuneEntry;
	tip: IndexBitcoinTip;
};

export type IndexRuneEventKind =
	| "rune_etch"
	| "rune_mint"
	| "rune_transfer"
	| "rune_burn";

/**
 * One rune etch, mint, transfer, or burn, with the rune's identity.
 *
 * The identity is embedded so an activity feed needs no second lookup to show a name.
 */
export type IndexRuneEvent = {
	cursor: string;
	block_height: number;
	tx_index: number;
	txid: string;
	event_index: number;
	kind: IndexRuneEventKind;
	/** u128 decimal string. Never `Number()`. */
	amount: string;
	vout: number | null;
	/** The output's mainnet address. Only ever set on a `rune_transfer` event. */
	address: string | null;
	rune: IndexRuneRefSummary;
};

/** One page of rune events, with the cursor, Bitcoin tip, and reorgs. */
export type RuneActivityEnvelope<TRow = IndexRuneEvent> = {
	events: TRow[];
	next_cursor: string | null;
	tip: IndexBitcoinTip;
	reorgs: IndexBtcReorg[];
	notes?: string;
};

/** Paging and height filters for listing rune events. */
export type RuneActivityListParams = {
	cursor?: string | null;
	fromCursor?: string | null;
	fromHeight?: number;
	toHeight?: number;
	limit?: number;
	rune?: RuneRef;
	address?: string;
	kind?: readonly IndexRuneEventKind[];
	txid?: string;
};

/** `RuneActivityListParams` without `limit`, plus walk options. */
export type RuneActivityWalkParams = Omit<RuneActivityListParams, "limit"> &
	WalkOptions;

/** A rune's balance on one unspent output, with the rune's identity embedded. */
export type IndexRuneBalance = {
	rune: IndexRuneRefSummary;
	/** The output's mainnet address, or `null` for a non-standard script. */
	address: string | null;
	txid: string;
	vout: number;
	/** u128 decimal string. Never `Number()`. */
	amount: string;
};

/** One page of rune balances, with the cursor and Bitcoin tip. */
export type RuneBalancesEnvelope<TRow = IndexRuneBalance> = {
	balances: TRow[];
	next_cursor: string | null;
	tip: IndexBitcoinTip;
	/** Always empty — see {@link RunesEnvelope.reorgs}. */
	reorgs: IndexBtcReorg[];
	notes?: string;
};

/**
 * Rune balance filters; exactly one of `address` or `outpoint`.
 *
 * Enforced at the type level, not just at runtime.
 */
export type RuneBalancesListParams = (
	| { address: string; outpoint?: never }
	| { outpoint: string; address?: never }
) & {
	/** Narrows the result to one rune. */
	rune?: RuneRef;
	cursor?: string | null;
	limit?: number;
};

/** A Bitcoin output that no transaction spends yet. */
export type BitcoinOutputUnspent = {
	txid: string;
	vout: number;
	spent: false;
};

/** A Bitcoin output that some transaction spends. The spend may
 *  still be in the mempool (`mempool: true`) or in a block. */
export type BitcoinOutputSpent = {
	txid: string;
	vout: number;
	spent: true;
	/** Null for a confirmed spend deeper than the blocks a lookup reads
	 *  (144 below the tip); `note` says so. Still spent. */
	spending_txid: string | null;
	/** The spending input's index in `spending_txid`. */
	spending_vin: number | null;
	/** In a block of the active chain. */
	confirmed: boolean;
	/** Only in the mempool so far. */
	mempool: boolean;
	/** Null in the mempool. */
	block_height: number | null;
	block_hash: string | null;
	/** Why the spender is not named, when it isn't. */
	note?: string;
};

/** `GET /v1/bitcoin/outspend/{txid}/{vout}`. Narrow on `spent`. */
export type BitcoinOutspend = BitcoinOutputUnspent | BitcoinOutputSpent;

/** `index.bitcoin`: reads answered live from the instance's Bitcoin node. */
export interface BitcoinResource {
	/**
	 * Whether a Bitcoin output is spent, and by which transaction.
	 *
	 * A mempool spend shows on the next read (`mempool: true`); a confirmed
	 * one names its block. Resolves to `null` on 404: no such transaction,
	 * no output at `vout`, or an OP_RETURN output.
	 */
	outspend(txid: string, vout: number): Promise<BitcoinOutspend | null>;
}

/** `index.runes` — the rune catalog, activity log, and balances. Runes is
 *  more data on the existing Index, not a new product. Live on hosted;
 *  self-host needs the `bitcoin` compose profile. When Runes isn't
 *  configured, every feed's `notes` says so. */
export interface RunesResource {
	/** The rune catalog. `search` prefix-matches the name; `sort` is etch
	 *  order (default) or busiest-first. */
	list(params?: RunesListParams): Promise<RunesEnvelope>;
	/**
	 * Get one rune by id or name, or `null`.
	 *
	 * Resolves to `null` on 404: no such rune, or Runes isn't configured on
	 * this instance.
	 */
	get(rune: RuneRef): Promise<RuneEnvelope | null>;
	/** Current per-outpoint rune balances by address or outpoint. */
	balances(params: RuneBalancesListParams): Promise<RuneBalancesEnvelope>;
	/** Etch/mint/transfer/burn events, cursor `<block_height>:<event_index>`. */
	activity: {
		/**
		 * Read one page of Rune etch, mint, transfer, and burn events.
		 *
		 * Filter by `rune` (an id or a name), `address`, `kind`, `txid`, and a height range. The cursor is `<block_height>:<event_index>`, and the envelope's tip is a Bitcoin tip. `notes` says so when Runes is not configured on the instance.
		 */
		list(params?: RuneActivityListParams): Promise<RuneActivityEnvelope>;
		/**
		 * Iterate every Rune event, paging for you.
		 *
		 * Takes the same filters as `list`. Not a live index: it does not checkpoint, ignores reorgs, and ends when it catches the tip. `batchSize` defaults to 200 (max 1000); page fetches retry on 429 and 5xx; aborting `signal` rejects the iterator.
		 */
		walk(params?: RuneActivityWalkParams): AsyncIterable<IndexRuneEvent>;
	};
}

/**
 * A consume call's feed filters: everything except the loop's own starting
 * checkpoint. `fromCursor` MUST be dropped — it is where the loop begins, not
 * a filter, and the API rejects `cursor` + `from_cursor` together, so
 * forwarding it would 400 every page after the first. `fromHeight`/`limit`
 * also appear in both, and the explicit page args at each call site override
 * them. The loop's non-wire options (onBatch, sink, signal, …) ride along
 * unread — `buildQuery` only reads the keys each list method names.
 */
function feedFilters<T extends { fromCursor?: string | null }>(params: T) {
	const { fromCursor: _checkpoint, ...filters } = params;
	return filters;
}

function firstWalkFromHeight(params: {
	cursor?: string | number | null;
	fromCursor?: string | null;
	fromHeight?: number;
}): number | undefined {
	if (params.fromHeight !== undefined) return params.fromHeight;
	if (params.cursor || params.fromCursor) return undefined;
	return 0;
}

function indexPageQuery(params: {
	cursor?: string | null;
	fromCursor?: string | null;
	limit?: number;
	fromHeight?: number;
	toHeight?: number;
	fields?: readonly string[];
	order?: IndexOrder;
}) {
	return {
		cursor: params.cursor,
		from_cursor: params.fromCursor,
		limit: params.limit,
		from_height: params.fromHeight,
		to_height: params.toHeight,
		fields: params.fields,
		order: params.order,
	};
}

type PageParams<C = string> = {
	limit: number;
	cursor?: C | null;
	fromCursor?: string | null;
	fromHeight?: number;
	signal?: AbortSignal;
};

/**
 * `index.ftTransfers` — callable shorthand for `.list()`, with `.list`/`.walk`
 * still available: `await sl.index.ftTransfers({ contractId })`.
 *
 * The API accepts `contract_id`/`sender`/`recipient` equality filters only —
 * no amount filtering and no asset-slug resolution on /v1/index/ft-transfers.
 */
export interface FtTransfersResource {
	/** Narrowing overload for the callable shorthand — same wire path as
	 *  `list`, so it must narrow identically. */
	<const F extends keyof FtTransfer & string>(
		params: FtTransfersListParams & { fields: readonly F[] },
	): Promise<FtTransfersEnvelope<FtTransferFields<F>>>;
	(params?: FtTransfersListParams): Promise<FtTransfersEnvelope>;
	/**
	 * Read one page of fungible-token transfers, plus the cursor for the next.
	 *
	 * Filter by `contractId`, `assetIdentifier`, `sender`, `recipient`, and a height range. Filters are equality only: there is no amount filter. `order: "desc"` reads newest first. Pass `next_cursor` back as `cursor` to continue. `fields` returns only those columns and narrows the row type; `cursor`, `block_height`, and `event_type` always come back. `reorgs` on the envelope lists forks that overlap the page.
	 */
	list<const F extends keyof FtTransfer & string>(
		params: FtTransfersListParams & { fields: readonly F[] },
	): Promise<FtTransfersEnvelope<FtTransferFields<F>>>;
	list(params?: FtTransfersListParams): Promise<FtTransfersEnvelope>;
	/**
	 * Iterate every fungible-token transfer, paging for you.
	 *
	 * Takes the same filters as `list`. Not a live index: it does not checkpoint, ignores reorgs, and ends when it catches the tip, or with `order: "desc"` when it reaches `fromHeight` (genesis by default). `batchSize` defaults to 200 (max 1000); page fetches retry on 429 and 5xx; aborting `signal` rejects the iterator.
	 */
	walk<const F extends keyof FtTransfer & string>(
		params: FtTransfersWalkParams & { fields: readonly F[] },
	): AsyncIterable<FtTransferFields<F>>;
	walk(params?: FtTransfersWalkParams): AsyncIterable<FtTransfer>;
}

/** `index.nftTransfers` — callable shorthand for `.list()` (see {@link FtTransfersResource}). */
export interface NftTransfersResource {
	/** Narrowing overload for the callable shorthand — same wire path as
	 *  `list`, so it must narrow identically. */
	<const F extends keyof NftTransfer & string>(
		params: NftTransfersListParams & { fields: readonly F[] },
	): Promise<NftTransfersEnvelope<NftTransferFields<F>>>;
	(params?: NftTransfersListParams): Promise<NftTransfersEnvelope>;
	/**
	 * Read one page of NFT transfers, plus the cursor for the next.
	 *
	 * Filter by `contractId`, `assetIdentifier`, `sender`, `recipient`, and a height range. `order: "desc"` reads newest first. Pass `next_cursor` back as `cursor` to continue. `fields` returns only those columns and narrows the row type; `cursor`, `block_height`, and `event_type` always come back.
	 */
	list<const F extends keyof NftTransfer & string>(
		params: NftTransfersListParams & { fields: readonly F[] },
	): Promise<NftTransfersEnvelope<NftTransferFields<F>>>;
	list(params?: NftTransfersListParams): Promise<NftTransfersEnvelope>;
	/**
	 * Iterate every NFT transfer, paging for you.
	 *
	 * Takes the same filters as `list`. Not a live index: it does not checkpoint, ignores reorgs, and ends when it catches the tip, or with `order: "desc"` when it reaches `fromHeight` (genesis by default). `batchSize` defaults to 200 (max 1000); page fetches retry on 429 and 5xx; aborting `signal` rejects the iterator.
	 */
	walk<const F extends keyof NftTransfer & string>(
		params: NftTransfersWalkParams & { fields: readonly F[] },
	): AsyncIterable<NftTransferFields<F>>;
	walk(params?: NftTransfersWalkParams): AsyncIterable<NftTransfer>;
}

/** `index.events` — callable shorthand for `.list()`; `eventType` is required. */
export interface IndexEventsResource {
	/** Narrowing overload for the callable shorthand — same wire path as
	 *  `list`, so it must narrow identically. */
	<T extends IndexEventType, const F extends keyof IndexEventOf<T> & string>(
		params: EventsListParams<T> & { fields: readonly F[] },
	): Promise<EventsEnvelope<T, IndexEventFields<T, F>>>;
	<T extends IndexEventType>(
		params: EventsListParams<T>,
	): Promise<EventsEnvelope<T>>;
	/**
	 * Read one page of decoded events of one type.
	 *
	 * `eventType` is required: a decoded type (`ft_transfer`, `print`, ...) or a VM type (`nested_contract_call`, `map_set`, ...), and a literal narrows the row type. Scope with `contractId` (one id or up to 20) or `trait`, never both, plus `assetIdentifier`, `sender`, `recipient`, `functionName`, `caller`, `map`, `varName`, `txId`, and a height range. `order: "desc"` reads newest first. `txContext: true` joins the submitting transaction onto each event. `fields` returns only those columns and narrows the row type; it saves wire bytes but does not change what you are billed, since rows are metered, not columns.
	 */
	list<
		T extends IndexEventType,
		const F extends keyof IndexEventOf<T> & string,
	>(
		params: EventsListParams<T> & { fields: readonly F[] },
	): Promise<EventsEnvelope<T, IndexEventFields<T, F>>>;
	list<T extends IndexEventType>(
		params: EventsListParams<T>,
	): Promise<EventsEnvelope<T>>;
	/**
	 * Iterate every decoded event of one type, paging for you.
	 *
	 * Takes the same filters as `list`, including `eventType`. Not a live index: it does not checkpoint, ignores reorgs, and ends when it catches the tip, or with `order: "desc"` when it reaches `fromHeight` (genesis by default). `batchSize` defaults to 200 (max 1000); page fetches retry on 429 and 5xx; aborting `signal` rejects the iterator.
	 */
	walk<
		T extends IndexEventType,
		const F extends keyof IndexEventOf<T> & string,
	>(
		params: EventsWalkParams<T> & { fields: readonly F[] },
	): AsyncIterable<IndexEventFields<T, F>>;
	walk<T extends IndexEventType>(
		params: EventsWalkParams<T>,
	): AsyncIterable<IndexEventOf<T>>;
	/**
	 * Run a checkpointed, reorg-aware indexer over decoded events.
	 *
	 * Write your rows in `onBatch` and commit `ctx.cursor` in the same transaction; resume with `fromCursor`. Without `fromCursor` or `fromHeight` the API serves only its recent default window, so pass `fromHeight: 0` for a full backfill. A reorg at or below your checkpoint calls `onReorg`, then the loop re-reads from the fork point. Delivery is at-least-once, so keep writes idempotent. With a `sink`, the checkpoint and rollback are handled for you. `finalizedOnly` holds delivery to finalized rows, so no reorg handling is needed. `mode: "tail"` (default) keeps polling at the tip; `mode: "bounded"` returns on the first empty page. Resolves to `{ cursor, pages, emptyPolls }`.
	 */
	consume<T extends IndexEventType, TTx = never>(
		// The redundant `sink` member gives TS a DIRECT inference site for TTx —
		// inference does not reliably traverse the params alias intersection.
		params: EventsConsumeParams<T, TTx> & {
			sink?: ConsumerSink<TTx>;
		},
	): Promise<{ cursor: string | null; pages: number; emptyPolls: number }>;
}

/** Per-event-type filter vocabulary in the {@link IndexDiscovery} doc. */
export type IndexEventTypeFilters = {
	columns?: string[];
	allowed_filters?: string[];
	equality_filters?: string[];
	required_non_null?: string[];
};

/**
 * The `GET /v1/index` discovery doc: live endpoints and filter vocabulary.
 *
 * Shape is intentionally open (the server may add fields); the agent-relevant
 * parts are the per-type filter rules.
 */
export type IndexDiscovery = {
	event_type_filters?: Record<string, IndexEventTypeFilters>;
	[key: string]: unknown;
};

export class Index extends BaseClient {
	constructor(options: Partial<SecondLayerOptions> = {}) {
		super(options);
	}

	/**
	 * Get the live vocabulary of what Index can query.
	 *
	 * The discovery doc lists every endpoint and each event type's columns,
	 * allowed and equality filters, and required-non-null fields. Read it to
	 * learn what's queryable (and which types accept `trait`) instead of
	 * hardcoding.
	 */
	discover(): Promise<IndexDiscovery> {
		return this.request<IndexDiscovery>("GET", "/v1/index");
	}

	/**
	 * Get the print payload schema a contract actually emits.
	 *
	 * Lists the topics it emits and each field's observed Clarity, TS, and
	 * column types. Keyless on a loopback self-host; hosted needs your account
	 * key. Resolves to `null` on 404.
	 */
	async printSchema(contractId: string): Promise<PrintSchemaResponse | null> {
		return this.requestOrNull<PrintSchemaResponse>(
			"GET",
			`/v1/index/contracts/${seg(contractId)}/print-schema`,
		);
	}

	/** Callable: `index.ftTransfers(params)` ≡ `index.ftTransfers.list(params)`. */
	readonly ftTransfers: FtTransfersResource = Object.assign(
		(params: FtTransfersListParams = {}): Promise<FtTransfersEnvelope> =>
			this.listFtTransfers(params),
		{
			list: (
				params: FtTransfersListParams = {},
			): Promise<FtTransfersEnvelope> => this.listFtTransfers(params),
			walk: (params: FtTransfersWalkParams = {}): AsyncIterable<FtTransfer> =>
				this.walkFtTransfers(params),
		},
	);

	/** Callable: `index.nftTransfers(params)` ≡ `index.nftTransfers.list(params)`. */
	readonly nftTransfers: NftTransfersResource = Object.assign(
		(params: NftTransfersListParams = {}): Promise<NftTransfersEnvelope> =>
			this.listNftTransfers(params),
		{
			list: (
				params: NftTransfersListParams = {},
			): Promise<NftTransfersEnvelope> => this.listNftTransfers(params),
			walk: (params: NftTransfersWalkParams = {}): AsyncIterable<NftTransfer> =>
				this.walkNftTransfers(params),
		},
	);

	/** Generic decoded events by `event_type` (the full /v1/index/events surface).
	 *  Callable: `index.events(params)` ≡ `index.events.list(params)`. */
	readonly events: IndexEventsResource = Object.assign(
		<T extends IndexEventType>(
			params: EventsListParams<T>,
		): Promise<EventsEnvelope<T>> => this.listEvents(params),
		{
			list: (<T extends IndexEventType>(
				params: EventsListParams<T>,
			): Promise<EventsEnvelope<T>> =>
				this.listEvents(params)) as IndexEventsResource["list"],
			walk: <T extends IndexEventType>(
				params: EventsWalkParams<T>,
			): AsyncIterable<IndexEventOf<T>> => this.walkEvents(params),
			consume: <T extends IndexEventType, TTx = never>(
				// The redundant `sink` member gives TS a DIRECT inference site for
				// TTx — inference does not traverse the Omit-intersection alias.
				params: EventsConsumeParams<T, TTx> & { sink?: ConsumerSink<TTx> },
			) =>
				consumeIndexFeed<IndexEventOf<T>, EventsEnvelope<T>, TTx>({
					...params,
					fetchPage: ({ cursor, fromHeight, limit }) =>
						this.listEvents({
							...feedFilters(params),
							cursor,
							fromHeight,
							limit,
							signal: params.signal,
						}),
					itemsOf: (envelope) => envelope.events,
				}),
		},
	);

	readonly contractCalls: {
		/**
		 * Read one page of decoded contract calls.
		 *
		 * Filter by `contractId` (one id or up to 20) or `trait`, never both, plus `functionName`, `sender`, and a height range. `order: "desc"` reads newest first. Each row has the function name, arguments, result, and status. Pass `next_cursor` back as `cursor` to continue.
		 */
		list: (params?: ContractCallsListParams) => Promise<ContractCallsEnvelope>;
		/**
		 * Iterate every decoded contract call, paging for you.
		 *
		 * Takes the same filters as `list`. Not a live index: it does not checkpoint, ignores reorgs, and ends when it catches the tip, or with `order: "desc"` when it reaches `fromHeight` (genesis by default). `batchSize` defaults to 200 (max 1000); page fetches retry on 429 and 5xx; aborting `signal` rejects the iterator.
		 */
		walk: (
			params?: ContractCallsWalkParams,
		) => AsyncIterable<IndexContractCall>;
		/**
		 * Run a checkpointed, reorg-aware indexer over contract calls.
		 *
		 * Write your rows in `onBatch` and commit `ctx.cursor` in the same transaction; resume with `fromCursor`. Without `fromCursor` or `fromHeight` the API serves only its recent default window, so pass `fromHeight: 0` for a full backfill. A reorg at or below your checkpoint calls `onReorg`, then the loop re-reads from the fork point. Delivery is at-least-once, so keep writes idempotent. With a `sink`, the checkpoint and rollback are handled for you. `finalizedOnly` holds delivery to finalized rows, so no reorg handling is needed. `mode: "tail"` (default) keeps polling at the tip; `mode: "bounded"` returns on the first empty page. Resolves to `{ cursor, pages, emptyPolls }`. Calls already carry `sender` and `function_name`, so there is no `txContext`.
		 */
		consume: <TTx = never>(
			params: ContractCallsConsumeParams<TTx> & { sink?: ConsumerSink<TTx> },
		) => Promise<{ cursor: string | null; pages: number; emptyPolls: number }>;
	} = {
		list: (
			params: ContractCallsListParams = {},
		): Promise<ContractCallsEnvelope> => this.listContractCalls(params),
		walk: (
			params: ContractCallsWalkParams = {},
		): AsyncIterable<IndexContractCall> => this.walkContractCalls(params),
		consume: <TTx = never>(
			params: ContractCallsConsumeParams<TTx> & { sink?: ConsumerSink<TTx> },
		) =>
			consumeIndexFeed<IndexContractCall, ContractCallsEnvelope, TTx>({
				...params,
				fetchPage: ({ cursor, fromHeight, limit }) =>
					this.listContractCalls({
						...feedFilters(params),
						cursor,
						fromHeight,
						limit,
						signal: params.signal,
					}),
				itemsOf: (envelope) => envelope.contract_calls,
			}),
	};

	/** Canonical block-hash map — sync only the current canonical chain. */
	readonly canonical: {
		/**
		 * Read one page of the canonical block-hash map.
		 *
		 * Each row is a block's hash, its parent hash, and its burn-chain anchor. Compare it with your own tables to confirm you follow the current chain.
		 */
		list: (params?: CanonicalListParams) => Promise<CanonicalEnvelope>;
		/**
		 * Iterate every canonical block hash, paging for you.
		 *
		 * Takes the same filters as `list`. Not a live index: it does not checkpoint, ignores reorgs, and ends when it catches the tip. `batchSize` defaults to 200 (max 1000); page fetches retry on 429 and 5xx; aborting `signal` rejects the iterator.
		 */
		walk: (params?: CanonicalWalkParams) => AsyncIterable<IndexCanonicalBlock>;
	} = {
		list: (params: CanonicalListParams = {}): Promise<CanonicalEnvelope> =>
			this.listCanonical(params),
		walk: (
			params: CanonicalWalkParams = {},
		): AsyncIterable<IndexCanonicalBlock> => this.walkCanonical(params),
	};

	/** Exact MARF writes per canonical block (`/v1/index/state-writes`). */
	readonly stateWrites: {
		/**
		 * Read one page of the contract-state writes each block committed.
		 *
		 * Rows are the exact key and value writes, in the node's write order (`ordinal`), so you can see which key a transaction changed when events alone do not show it. Filter by `blockHeight` (excludes `fromHeight` and `toHeight`) or `contractId`. `txContext: true` joins the writing transaction. Hosted mainnet serves them from block 1; a self-hosted instance from the height its node first subscribed to state writes.
		 */
		list: (params?: StateWritesListParams) => Promise<StateWritesEnvelope>;
		/**
		 * Iterate every state write, paging for you.
		 *
		 * Takes the same filters as `list`. Not a live index: it does not checkpoint, ignores reorgs, and ends when it catches the tip. `batchSize` defaults to 200 (max 1000); page fetches retry on 429 and 5xx; aborting `signal` rejects the iterator.
		 */
		walk: (params?: StateWritesWalkParams) => AsyncIterable<IndexStateWrite>;
	} = {
		list: (params: StateWritesListParams = {}): Promise<StateWritesEnvelope> =>
			this.listStateWrites(params),
		walk: (
			params: StateWritesWalkParams = {},
		): AsyncIterable<IndexStateWrite> => this.walkStateWrites(params),
	};

	/** A contract's current state (`/v1/index/state`). */
	readonly state: {
		/**
		 * Read one page of a contract's current state, ordered by key.
		 *
		 * Each row is a key's latest value. Map keys whose latest write is a delete are omitted. `principal` keeps one principal's keys; on contracts with very many writes, such as token contracts, pass it. `atHeight` reads an earlier block; pin it at or below `tip.finalized_height` for a stable snapshot.
		 */
		list: (params: ContractStateListParams) => Promise<ContractStateEnvelope>;
		/**
		 * Iterate a contract's whole current state, paging for you.
		 *
		 * Pins `atHeight` to the first page's `at_height`, so every page reads the same block. `batchSize` defaults to 200 (max 1000); page fetches retry on 429 and 5xx; aborting `signal` rejects the iterator.
		 */
		walk: (
			params: ContractStateWalkParams,
		) => AsyncIterable<IndexContractStateRow>;
	} = {
		list: (params: ContractStateListParams): Promise<ContractStateEnvelope> =>
			this.listContractState(params),
		walk: (
			params: ContractStateWalkParams,
		): AsyncIterable<IndexContractStateRow> => this.walkContractState(params),
	};

	/** What a principal holds across contracts (`/v1/index/principals`). */
	readonly principals: {
		/**
		 * List the contracts that store state keyed by a principal.
		 *
		 * One page, ordered by contract id. Matches keys only: data map keys that contain the principal and token balances it owns. STX balances, NFT ownership and principals inside values are not covered. Read one contract's rows next with `index.state.list({ contractId, principal })`.
		 */
		contracts: (
			principal: string,
			params?: PrincipalContractsListParams,
		) => Promise<PrincipalContractsEnvelope>;
	} = {
		contracts: (
			principal: string,
			params: PrincipalContractsListParams = {},
		): Promise<PrincipalContractsEnvelope> =>
			this.request<PrincipalContractsEnvelope>(
				"GET",
				`/v1/index/principals/${seg(principal)}/contracts${buildQuery({
					cursor: params.cursor,
					limit: params.limit,
				})}`,
			),
	};

	/** Canonical blocks: paginated `list`/`walk`, plus `get` by height or hash
	 *  (resolves to null on 404). */
	readonly blocks: {
		/**
		 * Read one page of canonical blocks.
		 *
		 * Each block has its hash, parent hash, burn-chain anchor, and `block_time`. Filter by a height range.
		 */
		list: (params?: BlocksListParams) => Promise<BlocksEnvelope>;
		/**
		 * Iterate every canonical block, paging for you.
		 *
		 * Takes the same filters as `list`. Not a live index: it does not checkpoint, ignores reorgs, and ends when it catches the tip. `batchSize` defaults to 200 (max 1000); page fetches retry on 429 and 5xx; aborting `signal` rejects the iterator.
		 */
		walk: (params?: BlocksWalkParams) => AsyncIterable<IndexBlock>;
		/**
		 * Get one block by height or hash, or `null`.
		 *
		 * Resolves to `null` when no such block exists (404).
		 */
		get: (ref: string | number) => Promise<BlockEnvelope | null>;
	} = {
		list: (params: BlocksListParams = {}): Promise<BlocksEnvelope> =>
			this.listBlocks(params),
		walk: (params: BlocksWalkParams = {}): AsyncIterable<IndexBlock> =>
			this.walkBlocks(params),
		get: (ref: string | number): Promise<BlockEnvelope | null> =>
			this.getBlock(ref),
	};

	/** Full transaction documents: paginated `list`/`walk`, plus `get` by tx_id
	 *  (resolves to null on 404). */
	readonly transactions: {
		/**
		 * Read one page of full transaction documents.
		 *
		 * Filter by `type`, `sender`, `contractId`, and a height range. Each document has the decoded post conditions and the payload for its `tx_type`; enrichment fields are null when the raw transaction cannot be decoded. `fields` returns only those columns and narrows the row type; `cursor`, `block_height`, and `tx_id` always come back.
		 */
		list: {
			<const F extends keyof IndexTransaction & string>(
				params: TransactionsListParams & { fields: readonly F[] },
			): Promise<TransactionsEnvelope<TransactionFields<F>>>;
			(params?: TransactionsListParams): Promise<TransactionsEnvelope>;
		};
		/**
		 * Iterate every transaction document, paging for you.
		 *
		 * Takes the same filters as `list`. Not a live index: it does not checkpoint, ignores reorgs, and ends when it catches the tip. `batchSize` defaults to 200 (max 1000); page fetches retry on 429 and 5xx; aborting `signal` rejects the iterator.
		 */
		walk: (params?: TransactionsWalkParams) => AsyncIterable<IndexTransaction>;
		/**
		 * Get one transaction by id, or `null`.
		 *
		 * Resolves to `null` when the transaction is not found (404).
		 */
		get: (txId: string) => Promise<TransactionEnvelope | null>;
		/**
		 * Get a transaction's inclusion proof, or `null`.
		 *
		 * The proof is the raw transaction, the Nakamoto block header, and the merkle path. Check it yourself with `verifyTransactionProof`; nothing in it needs to be trusted. Resolves to `null` on 404. A 503 (`PROOF_TX_SET_INCOMPLETE` or `PROOF_NODE_UNAVAILABLE`) throws an `ApiError`: the proof cannot be assembled on this deployment right now.
		 */
		getProof: (txId: string) => Promise<TransactionProof | null>;
	} = {
		list: (
			params: TransactionsListParams = {},
		): Promise<TransactionsEnvelope> => this.listTransactions(params),
		walk: (
			params: TransactionsWalkParams = {},
		): AsyncIterable<IndexTransaction> => this.walkTransactions(params),
		get: (txId: string): Promise<TransactionEnvelope | null> =>
			this.getTransaction(txId),
		getProof: (txId: string): Promise<TransactionProof | null> =>
			this.getTransactionProof(txId),
	};

	/** Pending (unconfirmed) transactions: paginated `list`/`walk`, plus `get` by
	 *  tx_id (resolves to null when the tx has confirmed or dropped). */
	readonly mempool: {
		/**
		 * Read one page of pending, unconfirmed transactions.
		 *
		 * Filter by `sender`, `type`, `contractId`, and `functionName`. There is no height filter: rows carry `received_at` and a sequence cursor instead of a block position.
		 */
		list: (params?: MempoolListParams) => Promise<MempoolEnvelope>;
		/**
		 * Iterate every pending transaction, paging for you.
		 *
		 * Takes the same filters as `list`. Not a live index: it does not checkpoint, ignores reorgs, and ends when it catches the tip. `batchSize` defaults to 200 (max 1000); page fetches retry on 429 and 5xx; aborting `signal` rejects the iterator.
		 */
		walk: (
			params?: MempoolWalkParams,
		) => AsyncIterable<IndexMempoolTransaction>;
		/**
		 * Get one pending transaction, or `null`.
		 *
		 * Resolves to `null` once the transaction has confirmed or dropped.
		 */
		get: (txId: string) => Promise<MempoolTransactionEnvelope | null>;
	} = {
		list: (params: MempoolListParams = {}): Promise<MempoolEnvelope> =>
			this.listMempool(params),
		walk: (
			params: MempoolWalkParams = {},
		): AsyncIterable<IndexMempoolTransaction> => this.walkMempool(params),
		get: (txId: string): Promise<MempoolTransactionEnvelope | null> =>
			this.getMempoolTx(txId),
	};

	/** Decoded sBTC peg surface — the only productized decoded sBTC peg feed on
	 *  Stacks. `deposits`/`withdrawals`/`events` paginate; `summary` is a scalar. */
	readonly sbtc: SbtcResource = {
		deposits: {
			list: (
				params: SbtcDepositsListParams = {},
			): Promise<SbtcDepositsEnvelope> => this.listSbtcDeposits(params),
			walk: (
				params: SbtcDepositsWalkParams = {},
			): AsyncIterable<IndexSbtcDeposit> => this.walkSbtcDeposits(params),
			consume: <TTx = never>(
				params: SbtcDepositsConsumeParams<TTx> & { sink?: ConsumerSink<TTx> },
			) =>
				consumeIndexFeed<IndexSbtcDeposit, SbtcDepositsEnvelope, TTx>({
					...params,
					fetchPage: ({ cursor, fromHeight, limit }) =>
						this.listSbtcDeposits({
							...feedFilters(params),
							cursor,
							fromHeight,
							limit,
							signal: params.signal,
						}),
					itemsOf: (envelope) => envelope.deposits,
				}),
			get: (bitcoinTxid: string): Promise<SbtcDepositEnvelope | null> =>
				this.getSbtcDeposit(bitcoinTxid),
		},
		withdrawals: {
			list: (
				params: SbtcWithdrawalsListParams = {},
			): Promise<SbtcWithdrawalsEnvelope> => this.listSbtcWithdrawals(params),
			walk: (
				params: SbtcWithdrawalsWalkParams = {},
			): AsyncIterable<IndexSbtcWithdrawal> => this.walkSbtcWithdrawals(params),
			get: (requestId: number): Promise<SbtcWithdrawalEnvelope | null> =>
				this.getSbtcWithdrawal(requestId),
		},
		events: {
			list: (params: SbtcEventsListParams = {}): Promise<SbtcEventsEnvelope> =>
				this.listSbtcEvents(params),
			walk: (
				params: SbtcEventsWalkParams = {},
			): AsyncIterable<IndexSbtcEvent> => this.walkSbtcEvents(params),
			consume: <TTx = never>(
				params: SbtcEventsConsumeParams<TTx> & { sink?: ConsumerSink<TTx> },
			) =>
				consumeIndexFeed<IndexSbtcEvent, SbtcEventsEnvelope, TTx>({
					...params,
					fetchPage: ({ cursor, fromHeight, limit }) =>
						this.listSbtcEvents({
							...feedFilters(params),
							cursor,
							fromHeight,
							limit,
							signal: params.signal,
						}),
					itemsOf: (envelope) => envelope.events,
				}),
		},
		summary: (): Promise<SbtcSummaryEnvelope> => this.getSbtcSummary(),
	};

	/** PoX reward-cycle aggregates: `cycles` is the reward-cycle rollup. */
	readonly pox: PoxResource = {
		cycles: {
			list: (params: PoxCyclesListParams = {}): Promise<PoxCyclesEnvelope> =>
				this.listPoxCycles(params),
			walk: (params: PoxCyclesWalkParams = {}): AsyncIterable<IndexPoxCycle> =>
				this.walkPoxCycles(params),
			get: (rewardCycle: number): Promise<PoxCycleEnvelope | null> =>
				this.getPoxCycle(rewardCycle),
		},
	};

	/** Decoded PoX-5 print events (SIP-045 Bitcoin Staking) — the raw pox-5
	 *  boot-contract log, all 19 topics. */
	readonly pox5: Pox5Resource = {
		events: {
			list: (params: Pox5EventsListParams = {}): Promise<Pox5EventsEnvelope> =>
				this.listPox5Events(params),
			walk: (
				params: Pox5EventsWalkParams = {},
			): AsyncIterable<IndexPox5Event> => this.walkPox5Events(params),
			consume: <TTx = never>(
				params: Pox5EventsConsumeParams<TTx> & { sink?: ConsumerSink<TTx> },
			) =>
				consumeIndexFeed<IndexPox5Event, Pox5EventsEnvelope, TTx>({
					...params,
					fetchPage: ({ cursor, fromHeight, limit }) =>
						this.listPox5Events({
							...feedFilters(params),
							cursor,
							fromHeight,
							limit,
							signal: params.signal,
						}),
					itemsOf: (envelope) => envelope.events,
				}),
		},
	};

	/** Rune catalog, activity and balances. Separate clock/reorg source from
	 *  the Stacks feeds above — see {@link RunesResource}. */
	readonly runes: RunesResource = {
		list: (params: RunesListParams = {}): Promise<RunesEnvelope> =>
			this.listRunes(params),
		get: (rune: RuneRef): Promise<RuneEnvelope | null> => this.getRune(rune),
		balances: (params: RuneBalancesListParams): Promise<RuneBalancesEnvelope> =>
			this.listRuneBalances(params),
		activity: {
			list: (
				params: RuneActivityListParams = {},
			): Promise<RuneActivityEnvelope> => this.listRuneActivity(params),
			walk: (
				params: RuneActivityWalkParams = {},
			): AsyncIterable<IndexRuneEvent> => this.walkRuneActivity(params),
		},
	};

	/** Spend status of Bitcoin outputs. See {@link BitcoinResource}. */
	readonly bitcoin: BitcoinResource = {
		outspend: (txid: string, vout: number): Promise<BitcoinOutspend | null> =>
			this.getBitcoinOutspend(txid, vout),
	};

	private async listFtTransfers(
		params: FtTransfersListParams & RequestSignal = {},
	): Promise<FtTransfersEnvelope> {
		return this.request<FtTransfersEnvelope>(
			"GET",
			`/v1/index/ft-transfers${buildQuery({
				...indexPageQuery(params),
				contract_id: params.contractId,
				asset_identifier: params.assetIdentifier,
				sender: params.sender,
				recipient: params.recipient,
			})}`,
			undefined,
			{ signal: params.signal },
		);
	}

	private async listNftTransfers(
		params: NftTransfersListParams & RequestSignal = {},
	): Promise<NftTransfersEnvelope> {
		return this.request<NftTransfersEnvelope>(
			"GET",
			`/v1/index/nft-transfers${buildQuery({
				...indexPageQuery(params),
				contract_id: params.contractId,
				asset_identifier: params.assetIdentifier,
				sender: params.sender,
				recipient: params.recipient,
			})}`,
			undefined,
			{ signal: params.signal },
		);
	}

	/** Shared keyset-pagination loop for every `walk*` feed: seed the cursor from
	 *  `cursor`/`fromCursor` (and `fromHeight` 0 on the first page), then page until
	 *  the server stops advancing the cursor (`next_cursor` null or unchanged). A
	 *  short page is not a tail signal: the server clamps oversized limits without
	 *  saying so, so trusting page length truncated backfills. The cost is one
	 *  extra empty fetch at the end of feeds that never return a null cursor.
	 *  `list` merges the resource's filter params; `itemsOf` selects the envelope's
	 *  item array. Each page fetch retries under `fetchPageWithRetry`; the cursor
	 *  is a string keyset for every feed except PoX cycles, which use a number. */
	private async *keysetWalk<
		E extends { next_cursor: C | null },
		T,
		C extends string | number = string,
	>(
		params: WalkOptions & {
			cursor?: C | null;
			fromCursor?: string | null;
			fromHeight?: number;
		},
		list: (page: PageParams<C>) => Promise<E>,
		itemsOf: (envelope: E) => T[],
	): AsyncGenerator<T> {
		const batchSize = params.batchSize ?? 200;
		if (
			!Number.isInteger(batchSize) ||
			batchSize < 1 ||
			batchSize > INDEX_MAX_PAGE_SIZE
		) {
			throw new ValidationError(
				`walk batchSize must be an integer from 1 to ${INDEX_MAX_PAGE_SIZE} (the largest page the Index serves); got ${batchSize}.`,
				400,
			);
		}
		// `fromCursor` is a string keyset on every feed that accepts it; PoX
		// cycles (numeric cursor) never pass one.
		let cursor: C | null =
			params.cursor ?? (params.fromCursor as C | null | undefined) ?? null;
		let firstPage = true;

		// Abort is a rejection at every boundary, never a clean return: a walk
		// that ends without throwing has reached the end of the feed.
		const throwIfAborted = () => {
			if (params.signal?.aborted) throw params.signal.reason ?? abortError();
		};

		for (;;) {
			throwIfAborted();
			const page: PageParams<C> = {
				limit: batchSize,
				cursor: firstPage ? params.cursor : cursor,
				fromCursor: firstPage ? params.fromCursor : undefined,
				fromHeight: firstPage ? firstWalkFromHeight(params) : undefined,
				signal: params.signal,
			};
			const envelope = await fetchPageWithRetry(() => list(page), {
				retryCount: params.retryCount,
				retryDelay: params.retryDelay,
				onError: params.onError,
				sleep: defaultSleep,
				signal: params.signal,
			});

			const items = itemsOf(envelope);
			for (const item of items) {
				throwIfAborted();
				yield item;
			}

			const nextCursor = envelope.next_cursor;
			if (nextCursor === null || nextCursor === undefined) return;
			if (nextCursor === cursor) {
				// Rows came back and the cursor stayed: ending here would pass for
				// the end of the feed.
				if (items.length > 0)
					assertNotStalled(
						{ cursor: String(cursor), emptyPolls: 0 },
						undefined,
					);
				return;
			}
			if (typeof nextCursor === "string" && typeof cursor === "string")
				assertCursorForward(cursor, nextCursor);

			cursor = nextCursor;
			firstPage = false;
		}
	}

	private walkFtTransfers(
		params: FtTransfersWalkParams = {},
	): AsyncGenerator<FtTransfer> {
		return this.keysetWalk(
			params,
			(page) => this.listFtTransfers({ ...params, ...page }),
			(e) => e.events,
		);
	}

	private walkNftTransfers(
		params: NftTransfersWalkParams = {},
	): AsyncGenerator<NftTransfer> {
		return this.keysetWalk(
			params,
			(page) => this.listNftTransfers({ ...params, ...page }),
			(e) => e.events,
		);
	}

	private async listEvents<T extends IndexEventType>(
		params: EventsListParams<T> & RequestSignal,
	): Promise<EventsEnvelope<T>> {
		return this.request<EventsEnvelope<T>>(
			"GET",
			`/v1/index/events${buildQuery({
				...indexPageQuery(params),
				event_type: params.eventType,
				contract_id: params.contractId,
				asset_identifier: params.assetIdentifier,
				sender: params.sender,
				recipient: params.recipient,
				function_name: params.functionName,
				caller: params.caller,
				map: params.map,
				var_name: params.varName,
				tx_id: params.txId,
				trait: params.trait,
				tx_context: params.txContext ? "true" : undefined,
			})}`,
			undefined,
			{ signal: params.signal },
		);
	}

	private walkEvents<T extends IndexEventType>(
		params: EventsWalkParams<T>,
	): AsyncGenerator<IndexEventOf<T>> {
		return this.keysetWalk(
			params,
			(page) => this.listEvents({ ...params, ...page }),
			(e) => e.events,
		);
	}

	private async listContractCalls(
		params: ContractCallsListParams & RequestSignal = {},
	): Promise<ContractCallsEnvelope> {
		return this.request<ContractCallsEnvelope>(
			"GET",
			`/v1/index/contract-calls${buildQuery({
				...indexPageQuery(params),
				contract_id: params.contractId,
				function_name: params.functionName,
				sender: params.sender,
				trait: params.trait,
			})}`,
			undefined,
			{ signal: params.signal },
		);
	}

	private walkContractCalls(
		params: ContractCallsWalkParams = {},
	): AsyncGenerator<IndexContractCall> {
		return this.keysetWalk(
			params,
			(page) => this.listContractCalls({ ...params, ...page }),
			(e) => e.contract_calls,
		);
	}

	private async listCanonical(
		params: CanonicalListParams & RequestSignal = {},
	): Promise<CanonicalEnvelope> {
		return this.request<CanonicalEnvelope>(
			"GET",
			`/v1/index/canonical${buildQuery(indexPageQuery(params))}`,
			undefined,
			{ signal: params.signal },
		);
	}

	private walkCanonical(
		params: CanonicalWalkParams = {},
	): AsyncGenerator<IndexCanonicalBlock> {
		return this.keysetWalk(
			params,
			(page) => this.listCanonical({ ...params, ...page }),
			(e) => e.canonical,
		);
	}

	private async listStateWrites(
		params: StateWritesListParams & RequestSignal = {},
	): Promise<StateWritesEnvelope> {
		return this.request<StateWritesEnvelope>(
			"GET",
			`/v1/index/state-writes${buildQuery({
				...indexPageQuery(params),
				block_height: params.blockHeight,
				contract_id: params.contractId,
				principal: params.principal,
				tx_context: params.txContext ? "true" : undefined,
			})}`,
			undefined,
			{ signal: params.signal },
		);
	}

	private walkStateWrites(
		params: StateWritesWalkParams = {},
	): AsyncGenerator<IndexStateWrite> {
		return this.keysetWalk(
			params,
			(page) =>
				this.listStateWrites({
					...params,
					...page,
					// `blockHeight` is the window; the walk's default from_height
					// would clash with it.
					fromHeight:
						params.blockHeight === undefined ? page.fromHeight : undefined,
				}),
			(e) => e.state_writes,
		);
	}

	private async listContractState(
		params: ContractStateListParams & RequestSignal,
	): Promise<ContractStateEnvelope> {
		return this.request<ContractStateEnvelope>(
			"GET",
			`/v1/index/state${buildQuery({
				contract_id: params.contractId,
				principal: params.principal,
				at_height: params.atHeight,
				cursor: params.cursor,
				limit: params.limit,
				tx_context: params.txContext ? "true" : undefined,
			})}`,
			undefined,
			{ signal: params.signal },
		);
	}

	private walkContractState(
		params: ContractStateWalkParams,
	): AsyncGenerator<IndexContractStateRow> {
		let atHeight = params.atHeight;
		return this.keysetWalk(
			params,
			async (page) => {
				const envelope = await this.listContractState({
					...params,
					atHeight,
					cursor: page.cursor,
					limit: page.limit,
					signal: page.signal,
				});
				atHeight ??= envelope.at_height;
				return envelope;
			},
			(e) => e.state,
		);
	}

	private async listBlocks(
		params: BlocksListParams & RequestSignal = {},
	): Promise<BlocksEnvelope> {
		return this.request<BlocksEnvelope>(
			"GET",
			`/v1/index/blocks${buildQuery(indexPageQuery(params))}`,
			undefined,
			{ signal: params.signal },
		);
	}

	private assertSafeIntegerSegment(value: number, name: string): number {
		if (!Number.isSafeInteger(value)) {
			throw new ValidationError(`${name} must be a safe integer`, 400);
		}
		return value;
	}

	private async getBlock(ref: string | number): Promise<BlockEnvelope | null> {
		if (typeof ref === "number") {
			this.assertSafeIntegerSegment(ref, "ref");
		}
		return this.requestOrNull<BlockEnvelope>(
			"GET",
			`/v1/index/blocks/${seg(ref)}`,
		);
	}

	private walkBlocks(
		params: BlocksWalkParams = {},
	): AsyncGenerator<IndexBlock> {
		return this.keysetWalk(
			params,
			(page) => this.listBlocks({ ...params, ...page }),
			(e) => e.blocks,
		);
	}

	private async listTransactions(
		params: TransactionsListParams & RequestSignal = {},
	): Promise<TransactionsEnvelope> {
		return this.request<TransactionsEnvelope>(
			"GET",
			`/v1/index/transactions${buildQuery({
				...indexPageQuery(params),
				type: params.type,
				sender: params.sender,
				contract_id: params.contractId,
			})}`,
			undefined,
			{ signal: params.signal },
		);
	}

	private async getTransaction(
		txId: string,
	): Promise<TransactionEnvelope | null> {
		return this.requestOrNull<TransactionEnvelope>(
			"GET",
			`/v1/index/transactions/${seg(txId)}`,
		);
	}

	/** Fetch the inclusion proof for a tx (raw tx + Nakamoto header + merkle path)
	 *  to verify client-side with `verifyTransactionProof`. 404 → null. A 503
	 *  (`PROOF_TX_SET_INCOMPLETE` / `PROOF_NODE_UNAVAILABLE`) surfaces as an
	 *  ApiError — the proof can't be assembled on this deployment right now. */
	private async getTransactionProof(
		txId: string,
	): Promise<TransactionProof | null> {
		return this.requestOrNull<TransactionProof>(
			"GET",
			`/v1/index/transactions/${seg(txId)}/proof`,
		);
	}

	private walkTransactions(
		params: TransactionsWalkParams = {},
	): AsyncGenerator<IndexTransaction> {
		return this.keysetWalk(
			params,
			(page) => this.listTransactions({ ...params, ...page }),
			(e) => e.transactions,
		);
	}

	private async listMempool(
		params: MempoolListParams & RequestSignal = {},
	): Promise<MempoolEnvelope> {
		return this.request<MempoolEnvelope>(
			"GET",
			`/v1/index/mempool${buildQuery({
				...indexPageQuery(params),
				sender: params.sender,
				type: params.type,
				contract_id: params.contractId,
				function_name: params.functionName,
			})}`,
			undefined,
			{ signal: params.signal },
		);
	}

	private async getMempoolTx(
		txId: string,
	): Promise<MempoolTransactionEnvelope | null> {
		return this.requestOrNull<MempoolTransactionEnvelope>(
			"GET",
			`/v1/index/mempool/${seg(txId)}`,
		);
	}

	private walkMempool(
		params: MempoolWalkParams = {},
	): AsyncGenerator<IndexMempoolTransaction> {
		return this.keysetWalk(
			params,
			(page) => this.listMempool({ ...params, ...page }),
			(e) => e.mempool,
		);
	}

	private async listSbtcDeposits(
		params: SbtcDepositsListParams & RequestSignal = {},
	): Promise<SbtcDepositsEnvelope> {
		return this.request<SbtcDepositsEnvelope>(
			"GET",
			`/v1/index/sbtc/deposits${buildQuery({
				...indexPageQuery(params),
				confirmed: params.confirmed,
				recipient: params.recipient,
				bitcoin_txid: params.bitcoinTxid,
			})}`,
			undefined,
			{ signal: params.signal },
		);
	}

	private walkSbtcDeposits(
		params: SbtcDepositsWalkParams = {},
	): AsyncGenerator<IndexSbtcDeposit> {
		return this.keysetWalk(
			params,
			(page) => this.listSbtcDeposits({ ...params, ...page }),
			(e) => e.deposits,
		);
	}

	private async getSbtcDeposit(
		bitcoinTxid: string,
	): Promise<SbtcDepositEnvelope | null> {
		return this.requestOrNull<SbtcDepositEnvelope>(
			"GET",
			`/v1/index/sbtc/deposits/${seg(bitcoinTxid)}`,
		);
	}

	private async listSbtcWithdrawals(
		params: SbtcWithdrawalsListParams & RequestSignal = {},
	): Promise<SbtcWithdrawalsEnvelope> {
		return this.request<SbtcWithdrawalsEnvelope>(
			"GET",
			`/v1/index/sbtc/withdrawals${buildQuery({
				...indexPageQuery(params),
				confirmed: params.confirmed,
				status: params.status,
				sender: params.sender,
				request_id: params.requestId,
				settlement_confirmed: params.settlementConfirmed,
			})}`,
			undefined,
			{ signal: params.signal },
		);
	}

	private walkSbtcWithdrawals(
		params: SbtcWithdrawalsWalkParams = {},
	): AsyncGenerator<IndexSbtcWithdrawal> {
		return this.keysetWalk(
			params,
			(page) => this.listSbtcWithdrawals({ ...params, ...page }),
			(e) => e.withdrawals,
		);
	}

	private async getSbtcWithdrawal(
		requestId: number,
	): Promise<SbtcWithdrawalEnvelope | null> {
		this.assertSafeIntegerSegment(requestId, "requestId");
		return this.requestOrNull<SbtcWithdrawalEnvelope>(
			"GET",
			`/v1/index/sbtc/withdrawals/${seg(requestId)}`,
		);
	}

	private async listSbtcEvents(
		params: SbtcEventsListParams & RequestSignal = {},
	): Promise<SbtcEventsEnvelope> {
		return this.request<SbtcEventsEnvelope>(
			"GET",
			`/v1/index/sbtc/events${buildQuery({
				...indexPageQuery(params),
				confirmed: params.confirmed,
				topic: params.topic,
				sender: params.sender,
				recipient: params.recipient,
				request_id: params.requestId,
				bitcoin_txid: params.bitcoinTxid,
			})}`,
			undefined,
			{ signal: params.signal },
		);
	}

	private walkSbtcEvents(
		params: SbtcEventsWalkParams = {},
	): AsyncGenerator<IndexSbtcEvent> {
		return this.keysetWalk(
			params,
			(page) => this.listSbtcEvents({ ...params, ...page }),
			(e) => e.events,
		);
	}

	private async getSbtcSummary(): Promise<SbtcSummaryEnvelope> {
		return this.request<SbtcSummaryEnvelope>("GET", "/v1/index/sbtc/summary");
	}

	private async listPox5Events(
		params: Pox5EventsListParams & RequestSignal = {},
	): Promise<Pox5EventsEnvelope> {
		return this.request<Pox5EventsEnvelope>(
			"GET",
			`/v1/index/pox5/events${buildQuery({
				...indexPageQuery(params),
				confirmed: params.confirmed,
				topic: params.topic,
				staker: params.staker,
				signer: params.signer,
				signer_manager: params.signerManager,
				bond_index: params.bondIndex,
				reward_cycle: params.rewardCycle,
			})}`,
			undefined,
			{ signal: params.signal },
		);
	}

	private walkPox5Events(
		params: Pox5EventsWalkParams = {},
	): AsyncGenerator<IndexPox5Event> {
		return this.keysetWalk(
			params,
			(page) => this.listPox5Events({ ...params, ...page }),
			(e) => e.events,
		);
	}

	private async listPoxCycles(
		params: PoxCyclesListParams & RequestSignal = {},
	): Promise<PoxCyclesEnvelope> {
		return this.request<PoxCyclesEnvelope>(
			"GET",
			`/v1/index/pox/cycles${buildQuery({
				cursor: params.cursor,
				limit: params.limit,
			})}`,
			undefined,
			{ signal: params.signal },
		);
	}

	// PoX cycles page by a numeric `reward_cycle` cursor (descending) with no
	// from_cursor/from_height; the shared loop only ever sends `cursor`+`limit`.
	private walkPoxCycles(
		params: PoxCyclesWalkParams = {},
	): AsyncGenerator<IndexPoxCycle> {
		return this.keysetWalk<PoxCyclesEnvelope, IndexPoxCycle, number>(
			params,
			(page) =>
				this.listPoxCycles({
					cursor: page.cursor,
					limit: page.limit,
					signal: page.signal,
				}),
			(e) => e.cycles,
		);
	}

	private async getPoxCycle(
		rewardCycle: number,
	): Promise<PoxCycleEnvelope | null> {
		this.assertSafeIntegerSegment(rewardCycle, "rewardCycle");
		return this.requestOrNull<PoxCycleEnvelope>(
			"GET",
			`/v1/index/pox/cycles/${seg(rewardCycle)}`,
		);
	}

	private async listRunes(
		params: RunesListParams & RequestSignal = {},
	): Promise<RunesEnvelope> {
		return this.request<RunesEnvelope>(
			"GET",
			`/v1/index/runes${buildQuery({
				search: params.search,
				sort: params.sort,
				cursor: params.cursor,
				limit: params.limit,
			})}`,
			undefined,
			{ signal: params.signal },
		);
	}

	private async getBitcoinOutspend(
		txid: string,
		vout: number,
	): Promise<BitcoinOutspend | null> {
		this.assertSafeIntegerSegment(vout, "vout");
		return this.requestOrNull<BitcoinOutspend>(
			"GET",
			`/v1/bitcoin/outspend/${seg(txid)}/${seg(vout)}`,
		);
	}

	private async getRune(rune: RuneRef): Promise<RuneEnvelope | null> {
		return this.requestOrNull<RuneEnvelope>(
			"GET",
			`/v1/index/runes/${seg(rune)}`,
		);
	}

	private async listRuneActivity(
		params: RuneActivityListParams & RequestSignal = {},
	): Promise<RuneActivityEnvelope> {
		return this.request<RuneActivityEnvelope>(
			"GET",
			`/v1/index/runes/activity${buildQuery({
				...indexPageQuery(params),
				rune: params.rune,
				address: params.address,
				kind: params.kind,
				txid: params.txid,
			})}`,
			undefined,
			{ signal: params.signal },
		);
	}

	private walkRuneActivity(
		params: RuneActivityWalkParams = {},
	): AsyncGenerator<IndexRuneEvent> {
		return this.keysetWalk(
			params,
			(page) => this.listRuneActivity({ ...params, ...page }),
			(e) => e.events,
		);
	}

	private async listRuneBalances(
		params: RuneBalancesListParams & RequestSignal,
	): Promise<RuneBalancesEnvelope> {
		return this.request<RuneBalancesEnvelope>(
			"GET",
			`/v1/index/runes/balances${buildQuery({
				address: params.address,
				outpoint: params.outpoint,
				rune: params.rune,
				cursor: params.cursor,
				limit: params.limit,
			})}`,
			undefined,
			{ signal: params.signal },
		);
	}
}
