import type { VmEventType } from "@secondlayer/shared";
import { readChainReorgsForHeightRange } from "@secondlayer/shared/db/queries/chain-reorgs";
import { RateLimitError, ValidationError } from "@secondlayer/shared/errors";
import { isPlatformMode } from "@secondlayer/shared/mode";
import { type Context, Hono } from "hono";
import { getClientIp, ipBucket } from "../auth/http.ts";
import {
	type BitcoinTipProvider,
	type BtcReorgsReader,
	getBitcoinTip,
	parseRuneRef,
	readBtcReorgs,
} from "../bitcoin/db.ts";
import {
	MUTABLE_CACHE_CONTROL,
	cacheControl,
	etag,
	matchesIfNoneMatch,
} from "../http/cache.ts";
import { parseBtcTxidFilter } from "../index/_shared.ts";
import {
	DEFAULT_INDEX_TOKEN_STORE,
	type IndexEnv,
	type IndexTokenStore,
	indexBearerAuth,
} from "../index/auth.ts";
import {
	BLOCKS_FILTERS,
	type BlockByRefReader,
	type BlocksReader,
	getBlocksResponse,
	readBlockByRef,
} from "../index/blocks.ts";
import { type IndexCachePlan, indexCachePlan } from "../index/cache.ts";
import {
	CANONICAL_FILTERS,
	type CanonicalRangeReader,
	getCanonicalResponse,
} from "../index/canonical.ts";
import {
	CONTRACT_CALLS_FILTERS,
	type ContractCallsReader,
	getContractCallsResponse,
} from "../index/contract-calls.ts";
import {
	CONTRACT_STATE_FILTERS,
	type ContractStateReader,
	getContractStateResponse,
} from "../index/contract-state.ts";
import { debitCreditedRead, indexCreditsGate } from "../index/credits-gate.ts";
import {
	ALL_INDEX_EVENT_TYPES,
	INDEX_EVENT_CONFIG,
	type IndexEventType,
	type IndexEventsReader,
	getIndexEventsResponse,
	indexReadTip,
} from "../index/events.ts";
import {
	type FtTransfersReader,
	getFtTransfersResponse,
} from "../index/ft-transfers.ts";
import {
	MEMPOOL_FILTERS,
	type MempoolByIdReader,
	type MempoolReader,
	getMempoolResponse,
	readMempoolByTxId,
} from "../index/mempool.ts";
import {
	type NftTransfersReader,
	getNftTransfersResponse,
} from "../index/nft-transfers.ts";
import {
	POX4_NOT_SERVED_NOTE,
	POX_CYCLES_FILTERS,
	type PoxCycleReader,
	type PoxCyclesReader,
	type PoxTipBurnHeightReader,
	getPoxCycleResponse,
	getPoxCyclesResponse,
	readTipBurnHeight,
} from "../index/pox-cycles.ts";
import {
	POX5_EVENTS_FILTERS,
	type Pox5EventsReader,
	getPox5EventsResponse,
} from "../index/pox5-events.ts";
import {
	PRINCIPAL_CONTRACTS_FILTERS,
	type PrincipalContractsReader,
	getPrincipalContractsResponse,
} from "../index/principal-contracts.ts";
import {
	type PrintSchemaCache,
	type PrintSchemaReader,
	getPrintSchemaResponse,
	isEmptySchema,
	parsePrintSchemaContractId,
} from "../index/print-schema.ts";
import { indexRateLimit } from "../index/rate-limit.ts";
import {
	RUNES_LIST_FILTERS,
	RUNE_ACTIVITY_FILTERS,
	RUNE_BALANCES_FILTERS,
	type RuneActivityReader,
	type RuneBalancesReader,
	type RuneReader,
	type RunesReader,
	getRuneActivityResponse,
	getRuneBalancesResponse,
	getRuneResponse,
	getRunesResponse,
} from "../index/runes.ts";
import {
	SBTC_DEPOSIT_FILTERS,
	SBTC_EVENTS_FILTERS,
	SBTC_WITHDRAWAL_FILTERS,
	type SbtcDepositByTxidReader,
	type SbtcDepositsReader,
	type SbtcEventsReader,
	type SbtcSummaryReader,
	type SbtcWithdrawalByIdReader,
	type SbtcWithdrawalsReader,
	getSbtcDepositsResponse,
	getSbtcEventsResponse,
	getSbtcSummaryResponse,
	getSbtcWithdrawalsResponse,
	readSbtcDepositByBitcoinTxid,
	readSbtcWithdrawalById,
} from "../index/sbtc-peg.ts";
import {
	STATE_WRITES_FILTERS,
	type StateWritesReader,
	getStateWritesResponse,
	resolveStateWritesQuery,
} from "../index/state-writes.ts";
import {
	type IndexTip,
	type IndexTipProvider,
	getIndexTip,
	indexSourceWindowTip,
	protocolReadTip,
} from "../index/tip.ts";
import {
	type TransactionProofReader,
	serveTransactionProof,
} from "../index/transaction-proof.ts";
import {
	TRANSACTIONS_FILTERS,
	type TransactionByIdReader,
	type TransactionsReader,
	getTransactionsResponse,
	readTransactionById,
} from "../index/transactions.ts";
import {
	VM_INDEX_EVENT_CONFIG,
	VM_INDEX_EVENT_TYPES,
} from "../index/vm-events.ts";
import {
	INDEX_LONG_POLL_BUSY_MESSAGE,
	acquireLongPollSlot,
	longPollIndex,
	parseWaitSeconds,
} from "../index/wait.ts";
import { contractStateCoverage } from "../lib/contract-state-coverage.ts";
import { validateQueryParams } from "../middleware/validation.ts";
import {
	DEFAULT_STREAMS_REORGS_READER,
	type StreamsReorgsReader,
} from "../streams/reorgs.ts";
import { STREAMS_BLOCKS_PER_DAY } from "../streams/tiers.ts";

const INDEX_COMMON = [
	"limit",
	"cursor",
	"from_cursor",
	"from_height",
	"to_height",
	"order",
	"contract_id",
	"sender",
	"recipient",
] as const;
const FT_ALLOWED = [...INDEX_COMMON, "asset_identifier", "fields"] as const;
const NFT_ALLOWED = [...INDEX_COMMON, "asset_identifier", "fields"] as const;
const EVENTS_ALLOWED = [
	...INDEX_COMMON,
	"event_type",
	"asset_identifier",
	"function_name",
	"map",
	"var_name",
	"caller",
	"tx_id",
	"wait",
];

export type IndexRouterOptions = {
	tokens?: IndexTokenStore;
	getTip?: IndexTipProvider;
	readEvents?: IndexEventsReader;
	readContractCalls?: ContractCallsReader;
	readFtTransfers?: FtTransfersReader;
	readNftTransfers?: NftTransfersReader;
	readCanonical?: CanonicalRangeReader;
	readStateWrites?: StateWritesReader;
	readContractState?: ContractStateReader;
	readPrincipalContracts?: PrincipalContractsReader;
	readBlocks?: BlocksReader;
	readBlockByRef?: BlockByRefReader;
	readTransactions?: TransactionsReader;
	readTransactionById?: TransactionByIdReader;
	readPoxCycles?: PoxCyclesReader;
	readPoxCycle?: PoxCycleReader;
	readPoxTipBurnHeight?: PoxTipBurnHeightReader;
	readTransactionProof?: TransactionProofReader;
	readPox5Events?: Pox5EventsReader;
	/** Separate clock from `getTip` above — Runes ingest tracks the Bitcoin
	 *  chain, not Stacks blocks (`../bitcoin/db.ts`). */
	getBitcoinTip?: BitcoinTipProvider;
	readRunes?: RunesReader;
	readRune?: RuneReader;
	readRuneActivity?: RuneActivityReader;
	readRuneBalances?: RuneBalancesReader;
	readBtcReorgs?: BtcReorgsReader;
	readSbtcEvents?: SbtcEventsReader;
	readSbtcDeposits?: SbtcDepositsReader;
	readSbtcWithdrawals?: SbtcWithdrawalsReader;
	readSbtcWithdrawalById?: SbtcWithdrawalByIdReader;
	readSbtcDepositByTxid?: SbtcDepositByTxidReader;
	readSbtcSummary?: SbtcSummaryReader;
	readMempool?: MempoolReader;
	readMempoolByTxId?: MempoolByIdReader;
	readReorgs?: StreamsReorgsReader;
	readPrintSchema?: PrintSchemaReader;
	printSchemaCache?: PrintSchemaCache;
};

/**
 * Apply Index caching to a read response. Sets `Cache-Control` from the finality
 * plan, and for immutable (fully-finalized) pages attaches an ETag over the
 * stable slice — everything except the moving `tip`, so it survives tip
 * movement — and short-circuits to 304 on a matching `If-None-Match` BEFORE
 * metering, since the client already holds the data. Returns the 304 Response to
 * return early, or null to continue. Mirrors the Streams route wiring.
 */
const INT4_MAX = 2_147_483_647;

function longPollSlotKey(c: Context<IndexEnv>): string | null {
	const tenant = c.get("indexTenant");
	if (tenant?.tier === "internal") return null;
	if (tenant?.account_id) return `account:${tenant.account_id}`;
	if (tenant?.tenant_id) return `tenant:${tenant.tenant_id}`;
	return `ip:${ipBucket(getClientIp(c))}`;
}

function parseOptionalToHeight(query: URLSearchParams): number | undefined {
	const raw = query.get("to_height");
	if (raw === null) return undefined;
	const n = Number(raw);
	return Number.isSafeInteger(n) && n >= 0 ? n : undefined;
}

const FINALIZED_CACHE_MAX_ENTRIES = 256;
const FINALIZED_CACHE_MAX_ENTRY_BYTES = 512_000;

type CachedFinalizedPage = {
	slice: Record<string, unknown>;
	rows: readonly unknown[];
	etag: string;
};

class FinalizedIndexCache {
	private readonly store = new Map<string, CachedFinalizedPage>();

	constructor(
		private readonly maxEntries: number = FINALIZED_CACHE_MAX_ENTRIES,
		private readonly maxEntryBytes: number = FINALIZED_CACHE_MAX_ENTRY_BYTES,
	) {}

	get(key: string): CachedFinalizedPage | undefined {
		const hit = this.store.get(key);
		if (hit === undefined) return undefined;
		this.store.delete(key);
		this.store.set(key, hit);
		return hit;
	}

	set(
		key: string,
		slice: Record<string, unknown>,
		rows: readonly unknown[],
	): string {
		const serialized = JSON.stringify(slice);
		const tag = etag(serialized);
		if (Buffer.byteLength(serialized, "utf8") <= this.maxEntryBytes) {
			if (this.store.has(key)) this.store.delete(key);
			this.store.set(key, { slice, rows, etag: tag });
			while (this.store.size > this.maxEntries) {
				const oldest = this.store.keys().next().value;
				if (oldest === undefined) break;
				this.store.delete(oldest);
			}
		}
		return tag;
	}
}

function finalizedCacheKey(
	route: string,
	query: URLSearchParams,
	tip: IndexTip,
): string {
	const entries = [...query.entries()].sort(
		([ka, va], [kb, vb]) => ka.localeCompare(kb) || va.localeCompare(vb),
	);
	const sorted = new URLSearchParams(entries);
	const base = `${route}?${sorted.toString()}`;
	if (
		!sorted.has("from_height") &&
		!sorted.has("cursor") &&
		!sorted.has("from_cursor")
	) {
		const defaultFrom = Math.max(0, tip.block_height - STREAMS_BLOCKS_PER_DAY);
		return `${base}|from=${defaultFrom}`;
	}
	return base;
}

function safeIndexCachePlan(
	query: URLSearchParams,
	tip: IndexTip,
	opts?: { tipOnly?: boolean },
): IndexCachePlan | null {
	try {
		return indexCachePlan(query, tip, opts);
	} catch {
		return null;
	}
}

function applyIndexCache(
	c: Context<IndexEnv>,
	query: URLSearchParams,
	tip: IndexTip,
	stableSlice: unknown,
	opts?: { tipOnly?: boolean },
): Response | null {
	const plan = indexCachePlan(query, tip, opts);
	c.header("Cache-Control", plan.cacheControl);
	if (!plan.fullyFinalized) return null;
	const tag = etag(JSON.stringify(stableSlice));
	c.header("ETag", tag);
	if (matchesIfNoneMatch(c.req.header("If-None-Match"), tag)) {
		return c.body(null, 304);
	}
	return null;
}

export function createIndexRouter(opts: IndexRouterOptions = {}) {
	const getTip = opts.getTip ?? getIndexTip;
	const readReorgs = opts.readReorgs ?? DEFAULT_STREAMS_REORGS_READER;
	const getRunesTip = opts.getBitcoinTip ?? getBitcoinTip;
	const readRuneReorgs = opts.readBtcReorgs ?? readBtcReorgs;
	const finalizedCache = new FinalizedIndexCache();

	const applyFinalizedCacheStore = (
		c: Context<IndexEnv>,
		query: URLSearchParams,
		tip: IndexTip,
		slice: Record<string, unknown>,
		rows: readonly unknown[],
		cacheKey: string,
		cacheOpts?: { tipOnly?: boolean },
	): Response | null => {
		const plan = indexCachePlan(query, tip, cacheOpts);
		c.header("Cache-Control", plan.cacheControl);
		if (!plan.fullyFinalized) return null;
		const tag = finalizedCache.set(cacheKey, slice, rows);
		c.header("ETag", tag);
		if (matchesIfNoneMatch(c.req.header("If-None-Match"), tag)) {
			return c.body(null, 304);
		}
		return null;
	};

	const meterRows = async (c: Context<IndexEnv>, rows: readonly unknown[]) => {
		c.set("rowsServed", rows.length);
		if (!isPlatformMode()) return;
		const accountId = c.get("indexTenant")?.account_id;
		if (!accountId || rows.length === 0) return;
		await debitCreditedRead(c, rows);
	};

	const router = new Hono<IndexEnv>();

	router.get("/", (c) =>
		c.json({
			routes: [
				{
					path: "/v1/index/events",
					method: "GET",
					description:
						"Decoded chain events for a chosen event_type, filterable + cursor-paginated. Returns events[], next_cursor, tip, reorgs[]. `wait` (seconds, max 25) long-polls: holds the response until a new event lands or `wait` elapses, instead of a poll loop.",
					required: ["event_type"],
					event_types: ALL_INDEX_EVENT_TYPES,
					// Opt-in node traces: not in `*`, not in old archives. A
					// self-hosted instance has them only from its own subscription.
					vm_event_types: {
						types: VM_INDEX_EVENT_TYPES,
						note: "Contract state: what changed in a contract, when, and who changed it. Hosted mainnet serves them from block 1. A self-hosted instance has them from the height its node subscribed to the storage / contract_calls observer keys. Cursor second component is ordinal. `coverage` lists canonical blocks without contract state rows; `gaps` empty means every block from `from_height` through `checked_through` is covered.",
						coverage: contractStateCoverage.read(),
					},
					filters: EVENTS_ALLOWED,
					event_type_filters: Object.fromEntries(
						ALL_INDEX_EVENT_TYPES.map((t) => {
							const cfg =
								t in INDEX_EVENT_CONFIG
									? INDEX_EVENT_CONFIG[t as keyof typeof INDEX_EVENT_CONFIG]
									: VM_INDEX_EVENT_CONFIG[
											t as keyof typeof VM_INDEX_EVENT_CONFIG
										];
							const traitSupported = (
								cfg.equalityFilters as readonly string[]
							).includes("contract_id");
							return [
								t,
								{
									columns: cfg.columns,
									allowed_filters: traitSupported
										? [...cfg.allowedFilters, "trait"]
										: cfg.allowedFilters,
									equality_filters: cfg.equalityFilters,
									required_non_null: cfg.requiredNonNull,
								},
							];
						}),
					),
				},
				{
					path: "/v1/index/ft-transfers",
					method: "GET",
					description:
						"Alias for /events?event_type=ft_transfer. Fungible token transfers, decoded + filterable.",
					filters: FT_ALLOWED,
				},
				{
					path: "/v1/index/nft-transfers",
					method: "GET",
					description:
						"Alias for /events?event_type=nft_transfer. NFT transfers, decoded + filterable.",
					filters: NFT_ALLOWED,
				},
				{
					path: "/v1/index/contract-calls",
					method: "GET",
					description:
						"Decoded contract-call transactions (function args + result), filterable + cursor-paginated. Returns contract_calls[], next_cursor, tip, reorgs[]. Cursor: <block_height>:<tx_index>.",
					filters: CONTRACT_CALLS_FILTERS,
				},
				{
					path: "/v1/index/canonical",
					method: "GET",
					description:
						"Canonical block-hash map over a height range — one row per height (orphaned blocks excluded) so clients sync only the canonical chain. Returns canonical[] ({block_height, block_hash, parent_hash, burn_block_height, burn_block_hash}), next_cursor, tip.",
					filters: CANONICAL_FILTERS,
				},
				{
					path: "/v1/index/state-writes",
					method: "GET",
					description:
						"The exact MARF writes each canonical block committed, in node order: {block_height, ordinal, tx_index, key, value_hex}. `block_height` reads one block. Hosted mainnet serves them from genesis. A self-hosted instance has them from the height its node subscribed to the state_writes observer key. Cursor: <block_height>:<ordinal>.",
					filters: STATE_WRITES_FILTERS,
				},
				{
					path: "/v1/index/state",
					method: "GET",
					description:
						"A contract's current state: the latest write of every key under vm::<contract_id>:: at or below `at_height` (default the ingest tip), ordered by key: {key, block_height, ordinal, tx_index, value_hex}. Map keys whose latest write is a delete are omitted. `principal` keeps one principal's keys. Returns state[], next_cursor, at_height, tip. Pin `at_height` at or below `tip.finalized_height` for a stable snapshot.",
					required: ["contract_id"],
					filters: CONTRACT_STATE_FILTERS,
				},
				{
					path: "/v1/index/principals/:principal/contracts",
					method: "GET",
					description:
						"Every contract that stores state keyed by a principal, ordered by contract_id: {contract_id, first_height, last_height, writes} over canonical writes. Keys only: map keys that contain the principal and fungible token balances it owns. STX balances, NFT ownership and principals inside values are not covered. Returns contracts[], next_cursor, tip.",
					filters: PRINCIPAL_CONTRACTS_FILTERS,
				},
				{
					path: "/v1/index/blocks",
					method: "GET",
					description:
						"Canonical blocks, cursor-paginated. Returns blocks[] ({block_height, block_hash, parent_hash, burn_block_height, burn_block_hash, block_time, canonical}), next_cursor, tip. `wait` (seconds, max 25) long-polls when `from_height`/`cursor` is already at the tip, instead of a poll loop.",
					filters: BLOCKS_FILTERS,
				},
				{
					path: "/v1/index/blocks/:height_or_hash",
					method: "GET",
					description:
						"A single block by height (canonical) or by hash (any; check the canonical flag). 404 when absent.",
				},
				{
					path: "/v1/index/transactions",
					method: "GET",
					description:
						"Full transaction documents (fee, nonce, post-conditions, payload detail decoded from raw_tx), filterable by type/sender/contract_id + cursor-paginated. Returns transactions[], next_cursor, tip, reorgs[]. Cursor: <block_height>:<tx_index>.",
					filters: TRANSACTIONS_FILTERS,
				},
				{
					path: "/v1/index/transactions/:tx_id",
					method: "GET",
					description:
						"A single transaction document by tx_id (canonical). 404 when absent.",
				},
				{
					path: "/v1/index/pox/cycles",
					method: "GET",
					description:
						"Reward cycles of the current PoX (PoX-5), exact to the node: total_stacked_ustx, reward_eligible_ustx, bond sats, sBTC custodied, rewards allocated/claimed, rewards-per-token, is_current, is_frozen. pox_version marks the era. Newest cycle first. Cursor-paginated by reward_cycle. Frozen cycles are immutably cached; the still-open current cycle is short-cached.",
					filters: POX_CYCLES_FILTERS,
				},
				{
					path: "/v1/index/pox/cycles/:reward_cycle",
					method: "GET",
					description:
						"A single PoX-5 reward cycle by cycle number, with its per-signer breakdown. 404 when the cycle doesn't exist yet; a cycle number below 141 (the last PoX-4 cycle) 404s with a note that PoX-4 history is final and not served here.",
				},
				{
					path: "/v1/index/pox5/events",
					method: "GET",
					description:
						"Decoded PoX-5 (SIP-045 Bitcoin Staking) print events from the pox-5 boot contract — all 19 topics with the full decoded tuple in data. Filterable by topic/staker/signer/signer_manager/bond_index/reward_cycle + cursor-paginated; ?confirmed=true returns only rows past the reorg margin. Returns events[], next_cursor, tip, reorgs[]. Cursor: <block_height>:<event_index>.",
					filters: POX5_EVENTS_FILTERS,
				},
				{
					path: "/v1/index/runes",
					method: "GET",
					description:
						"Rune catalog: id, name, spaced_name, symbol, divisibility, premine, computed supply, burned, mints, terms. `search` prefix-matches the name (spacers/case ignored); `sort` is `number` (etch order, default) or `mints` (a live counter: a rune minted between pages can be skipped or repeated, so use `number` for a complete walk). Returns runes[], next_cursor, tip.",
					filters: RUNES_LIST_FILTERS,
				},
				{
					path: "/v1/index/runes/:rune",
					method: "GET",
					description:
						"A single rune's full entry by id (<block>:<tx>, e.g. 840000:3) or name (spacers/case ignored — DOG•GO•TO•THE•MOON, dog.go.to.the.moon, and doggotothemoon are the same rune). 404 when absent.",
				},
				{
					path: "/v1/index/runes/activity",
					method: "GET",
					description:
						"Etch/mint/transfer/burn events, filterable by rune/address/kind/txid + cursor-paginated. Returns events[], next_cursor, tip, reorgs[]. Cursor: <block_height>:<event_index>.",
					filters: RUNE_ACTIVITY_FILTERS,
				},
				{
					path: "/v1/index/runes/balances",
					method: "GET",
					description:
						"Current per-outpoint rune balances, looked up by exactly one of address or outpoint (<txid>:<vout>); optional rune filter. Returns balances[], next_cursor, tip.",
					filters: RUNE_BALANCES_FILTERS,
				},
				{
					path: "/v1/index/sbtc/events",
					method: "GET",
					description:
						"Decoded sBTC peg protocol-state events (completed-deposit, withdrawal-create/accept/reject, key-rotation, update-protocol-contract) — the data Hiro declined (SBA #1709). Filterable by topic/sender/recipient/request_id/bitcoin_txid + cursor-paginated; ?confirmed=true returns only rows past the reorg margin. Returns events[], next_cursor, tip, reorgs[]. Cursor: <block_height>:<event_index>.",
					filters: SBTC_EVENTS_FILTERS,
				},
				{
					path: "/v1/index/sbtc/deposits",
					method: "GET",
					description:
						"Completed sBTC peg-ins (topic completed-deposit) with recipient, fee and max_fee, filterable by recipient/bitcoin_txid + cursor-paginated. ?confirmed=true gates to finalized. Returns deposits[], next_cursor, tip, reorgs[]. Cursor: <block_height>:<event_index>.",
					filters: SBTC_DEPOSIT_FILTERS,
				},
				{
					path: "/v1/index/sbtc/withdrawals",
					method: "GET",
					description:
						"sBTC peg-outs rolled up to one row per request_id with derived lifecycle status (REQUESTED→ACCEPTED|REJECTED) + the committed BTC sweep_txid. Filterable by status/sender/request_id + cursor-paginated. Status can change as later events land, so responses are never immutably cached. Returns withdrawals[], next_cursor, tip, reorgs[]. Cursor: the create event's <block_height>:<event_index>.",
					filters: SBTC_WITHDRAWAL_FILTERS,
				},
				{
					path: "/v1/index/sbtc/withdrawals/:request_id",
					method: "GET",
					description:
						"A single peg-out's full assembled lifecycle by request_id (requested/accepted/rejected events + settlement placeholder). 404 when absent.",
				},
				{
					path: "/v1/index/sbtc/deposits/:bitcoin_txid",
					method: "GET",
					description:
						"A single completed peg-in by its Bitcoin txid (deposits carry no request_id). 404 when absent.",
				},
				{
					path: "/v1/index/sbtc/summary",
					method: "GET",
					description:
						"sBTC peg scoreboard — one scalar aggregate over the whole bridge: total_deposits, total_withdrawals_{requested,accepted,rejected}, net_peg_flow_sats, total_locked_sats, unmatched_withdrawal_accepts, and circulating sbtc_supply_sats (from get-total-supply, null if the node is unreachable). All-time canonical totals, no params. Short-cached. Returns summary, tip.",
				},
				{
					path: "/v1/index/mempool",
					method: "GET",
					description:
						"Pending (unconfirmed) transaction documents, filterable by sender/type/contract_id + cursor-paginated. Pre-chain: no block_height/result/events, plus received_at. Never cacheable (volatile). Cursor: opaque (base64url envelope, not a block position) — pass back unchanged.",
					filters: MEMPOOL_FILTERS,
				},
				{
					path: "/v1/index/mempool/:tx_id",
					method: "GET",
					description:
						"A single pending transaction by tx_id. 404 when absent (confirmed/dropped txs leave the mempool).",
				},
				{
					path: "/v1/index/contracts/:contract_id/print-schema",
					method: "GET",
					description:
						"Empirical per-topic print payload schemas for a contract, inferred from sampled canonical print events. Returns contract_id, topics[] ({topic, count, first_height, last_height, non_tuple, fields[] with name/camel_name/clarity_type/ts_type/column_type/always_present}), sample, tip. Bearer required like every Index read, but not metered.",
				},
			],
			auth: "bearer required (account key sk-sl_*); discovery GET / is open",
			cursor: {
				format: "<block_height>:<event_index>",
				semantics:
					"opaque resume token; pass back unchanged to continue. Equals last event's cursor (inclusive on output, exclusive on input). Under order=desc it carries a `desc:` prefix and resumes only under order=desc.",
			},
		}),
	);

	router.use(
		"*",
		indexBearerAuth({ tokens: opts.tokens ?? DEFAULT_INDEX_TOKEN_STORE }),
	);
	// Credits gate: a free account with a prepaid balance goes unthrottled —
	// flags the request so the rate limiter lets it through; the post-read
	// step meters every row (allowance + any debit inside `meter()`). Runs
	// after auth, before the rate limiter.
	router.use("*", indexCreditsGate());
	router.use("*", indexRateLimit());
	// No free-height window: every keyed account reads full
	// history. Rows past the monthly allowance are a paid read, not a
	// blocked one.

	router.get("/events", async (c) => {
		const query = new URL(c.req.url).searchParams;
		const waitSeconds = parseWaitSeconds(query.get("wait") ?? undefined);
		const requestedToHeight = parseOptionalToHeight(query);
		const rawEventType =
			waitSeconds === undefined
				? (query.get("event_type") ?? query.get("types"))
				: null;
		const validEventType =
			rawEventType !== null &&
			!(query.has("event_type") && query.has("types")) &&
			(ALL_INDEX_EVENT_TYPES as readonly string[]).includes(rawEventType)
				? (rawEventType as IndexEventType | VmEventType)
				: null;
		let prefetchedTip: IndexTip | undefined;
		let cacheKey: string | null = null;
		if (validEventType !== null) {
			prefetchedTip = await getTip();
			const effectiveTip = indexReadTip(prefetchedTip, validEventType);
			const plan = safeIndexCachePlan(query, effectiveTip);
			if (plan?.fullyFinalized) {
				cacheKey = finalizedCacheKey("/events", query, effectiveTip);
				const cached = finalizedCache.get(cacheKey);
				if (cached) {
					c.set("indexTip", effectiveTip);
					c.header("Cache-Control", plan.cacheControl);
					c.header("ETag", cached.etag);
					if (matchesIfNoneMatch(c.req.header("If-None-Match"), cached.etag)) {
						return c.body(null, 304);
					}
					await meterRows(c, cached.rows);
					return c.json({ ...cached.slice, tip: effectiveTip });
				}
			}
		}
		let releaseSlot: (() => Promise<void>) | null = null;
		if (waitSeconds !== undefined && waitSeconds > 0) {
			const slotKey = longPollSlotKey(c);
			if (slotKey !== null) {
				releaseSlot = await acquireLongPollSlot(slotKey);
				if (!releaseSlot) {
					c.header("Retry-After", "1");
					throw new RateLimitError(INDEX_LONG_POLL_BUSY_MESSAGE);
				}
			}
		}
		let response: Awaited<ReturnType<typeof getIndexEventsResponse>>;
		try {
			response = await longPollIndex({
				waitSeconds,
				signal: c.req.raw.signal,
				isEmpty: (r) => r.events.length === 0,
				canWait: (r) =>
					query.get("order") !== "desc" &&
					(requestedToHeight === undefined ||
						requestedToHeight >= r.tip.block_height),
				// Re-fetches the tip fresh every attempt — a stale tip would report
				// "still empty" forever regardless of what actually committed.
				build: async () => {
					const tip = prefetchedTip ?? (await getTip());
					prefetchedTip = undefined;
					return getIndexEventsResponse({
						query,
						tip,
						readEvents: opts.readEvents,
						readReorgs,
					});
				},
			});
		} finally {
			await releaseSlot?.();
		}
		c.set("indexTip", response.tip);
		const slice = {
			events: response.events,
			next_cursor: response.next_cursor,
			reorgs: response.reorgs,
		};
		const notModified = cacheKey
			? applyFinalizedCacheStore(
					c,
					query,
					response.tip,
					slice,
					response.events,
					cacheKey,
				)
			: applyIndexCache(c, query, response.tip, slice);
		if (notModified) return notModified;
		await meterRows(c, response.events);
		return c.json(response);
	});

	router.get("/contract-calls", async (c) => {
		const query = new URL(c.req.url).searchParams;
		validateQueryParams(query, CONTRACT_CALLS_FILTERS);
		const tip = await getTip();
		c.set("indexTip", tip);
		const plan = safeIndexCachePlan(query, tip);
		let cacheKey: string | null = null;
		if (plan?.fullyFinalized) {
			cacheKey = finalizedCacheKey("/contract-calls", query, tip);
			const cached = finalizedCache.get(cacheKey);
			if (cached) {
				c.header("Cache-Control", plan.cacheControl);
				c.header("ETag", cached.etag);
				if (matchesIfNoneMatch(c.req.header("If-None-Match"), cached.etag)) {
					return c.body(null, 304);
				}
				await meterRows(c, cached.rows);
				return c.json({ ...cached.slice, tip });
			}
		}
		const response = await getContractCallsResponse({
			query,
			tip,
			readContractCalls: opts.readContractCalls,
			readReorgs: (range) => readChainReorgsForHeightRange(range),
		});
		const slice = {
			contract_calls: response.contract_calls,
			next_cursor: response.next_cursor,
			reorgs: response.reorgs,
		};
		const notModified = cacheKey
			? applyFinalizedCacheStore(
					c,
					query,
					tip,
					slice,
					response.contract_calls,
					cacheKey,
				)
			: applyIndexCache(c, query, tip, slice);
		if (notModified) return notModified;
		await meterRows(c, response.contract_calls);
		return c.json(response);
	});

	router.get("/canonical", async (c) => {
		const query = new URL(c.req.url).searchParams;
		validateQueryParams(query, CANONICAL_FILTERS);
		const tip = await getTip();
		c.set("indexTip", tip);
		const response = await getCanonicalResponse({
			query,
			tip,
			readCanonical: opts.readCanonical,
		});
		// The canonical map is cheap sync metadata — served but deliberately not
		// metered as decoded events.
		const notModified = applyIndexCache(c, query, tip, {
			canonical: response.canonical,
			next_cursor: response.next_cursor,
		});
		if (notModified) return notModified;
		return c.json(response);
	});

	router.get("/state-writes", async (c) => {
		const raw = new URL(c.req.url).searchParams;
		validateQueryParams(raw, STATE_WRITES_FILTERS);
		const query = resolveStateWritesQuery(raw);
		const response = await getStateWritesResponse({
			query,
			tip: await getTip(),
			readStateWrites: opts.readStateWrites,
			readReorgs,
		});
		c.set("indexTip", response.tip);
		const notModified = applyIndexCache(c, query, response.tip, {
			state_writes: response.state_writes,
			next_cursor: response.next_cursor,
			reorgs: response.reorgs,
		});
		if (notModified) return notModified;
		await meterRows(c, response.state_writes);
		return c.json(response);
	});

	router.get("/state", async (c) => {
		const query = new URL(c.req.url).searchParams;
		validateQueryParams(query, CONTRACT_STATE_FILTERS);
		const response = await getContractStateResponse({
			query,
			tip: await getTip(),
			readContractState: opts.readContractState,
		});
		c.set("indexTip", response.tip);
		const pinned = new URLSearchParams();
		if (query.has("at_height")) {
			pinned.set("to_height", String(response.at_height));
		}
		const notModified = applyIndexCache(c, pinned, response.tip, {
			state: response.state,
			next_cursor: response.next_cursor,
			at_height: response.at_height,
		});
		if (notModified) return notModified;
		await meterRows(c, response.state);
		return c.json(response);
	});

	router.get("/principals/:principal/contracts", async (c) => {
		const query = new URL(c.req.url).searchParams;
		validateQueryParams(query, PRINCIPAL_CONTRACTS_FILTERS);
		const response = await getPrincipalContractsResponse({
			principal: c.req.param("principal"),
			query,
			tip: await getTip(),
			readPrincipalContracts: opts.readPrincipalContracts,
		});
		c.set("indexTip", response.tip);
		const notModified = applyIndexCache(
			c,
			new URLSearchParams(),
			response.tip,
			{ contracts: response.contracts, next_cursor: response.next_cursor },
		);
		if (notModified) return notModified;
		await meterRows(c, response.contracts);
		return c.json(response);
	});

	router.get("/blocks", async (c) => {
		const query = new URL(c.req.url).searchParams;
		validateQueryParams(query, BLOCKS_FILTERS);
		const waitSeconds = parseWaitSeconds(query.get("wait") ?? undefined);
		// `tip_only` (IndexHttpClient.getIndexTip's wait) cares about the
		// DECODED tip (`response.tip.block_height`), not raw rows — `blocks[]`
		// is always empty in that mode (see getBlocksResponse), and the SOURCE
		// tip `blocks.length` would otherwise be governed by moves independently
		// of decode, making a decoded-tip-based `from_height` baseline never
		// register as "still nothing new". Compare the tip field directly instead.
		const tipOnly = query.get("tip_only") === "true";
		let prefetchedTip: IndexTip | undefined;
		let cacheKey: string | null = null;
		if (waitSeconds === undefined && !tipOnly) {
			prefetchedTip = await getTip();
			const sourceTip = indexSourceWindowTip(prefetchedTip);
			const plan = safeIndexCachePlan(query, sourceTip, { tipOnly });
			if (plan?.fullyFinalized) {
				cacheKey = finalizedCacheKey("/blocks", query, sourceTip);
				const cached = finalizedCache.get(cacheKey);
				if (cached) {
					c.set("indexTip", prefetchedTip);
					c.header("Cache-Control", plan.cacheControl);
					c.header("ETag", cached.etag);
					if (matchesIfNoneMatch(c.req.header("If-None-Match"), cached.etag)) {
						return c.body(null, 304);
					}
					return c.json({ ...cached.slice, tip: prefetchedTip });
				}
			}
		}
		const fromHeightParam = query.get("from_height");
		const parsedFromHeight =
			fromHeightParam !== null ? Number(fromHeightParam) : undefined;
		const knownHeight =
			parsedFromHeight !== undefined && Number.isFinite(parsedFromHeight)
				? parsedFromHeight - 1
				: undefined;
		const requestedToHeight = parseOptionalToHeight(query);
		let releaseSlot: (() => Promise<void>) | null = null;
		if (waitSeconds !== undefined && waitSeconds > 0) {
			const slotKey = longPollSlotKey(c);
			if (slotKey !== null) {
				releaseSlot = await acquireLongPollSlot(slotKey);
				if (!releaseSlot) {
					c.header("Retry-After", "1");
					throw new RateLimitError(INDEX_LONG_POLL_BUSY_MESSAGE);
				}
			}
		}
		let response: Awaited<ReturnType<typeof getBlocksResponse>>;
		try {
			response = await longPollIndex({
				waitSeconds,
				signal: c.req.raw.signal,
				isEmpty: tipOnly
					? (r) =>
							knownHeight === undefined || r.tip.block_height <= knownHeight
					: (r) => r.blocks.length === 0,
				canWait: (r) =>
					tipOnly ||
					requestedToHeight === undefined ||
					requestedToHeight >= indexSourceWindowTip(r.tip).block_height,
				// Re-fetches the tip fresh every attempt — see the /events handler.
				// This is also the shape `IndexHttpClient.getIndexTip({ wait,
				// knownHeight })` uses to learn the tip: an empty page here (nothing
				// past `knownHeight + 1`) is exactly what makes waiting meaningful.
				build: async () => {
					const tip = prefetchedTip ?? (await getTip());
					prefetchedTip = undefined;
					return getBlocksResponse({ query, tip, readBlocks: opts.readBlocks });
				},
			});
		} finally {
			await releaseSlot?.();
		}
		c.set("indexTip", response.tip);
		const slice = {
			blocks: response.blocks,
			next_cursor: response.next_cursor,
		};
		const sourceTip = indexSourceWindowTip(response.tip);
		const notModified = cacheKey
			? applyFinalizedCacheStore(
					c,
					query,
					sourceTip,
					slice,
					response.blocks,
					cacheKey,
					{ tipOnly },
				)
			: applyIndexCache(c, query, sourceTip, slice, { tipOnly });
		if (notModified) return notModified;
		// Block headers are reference data — served but not metered (and exempt
		// from the allowance 402 in `indexCreditsGate`).
		return c.json(response);
	});

	router.get("/blocks/:heightOrHash", async (c) => {
		const heightOrHash = c.req.param("heightOrHash");
		if (
			/^(0|[1-9]\d*)$/.test(heightOrHash) &&
			!Number.isSafeInteger(Number(heightOrHash))
		) {
			throw new ValidationError(
				"block height must be a safe non-negative integer",
			);
		}
		const tip = await getTip();
		c.set("indexTip", tip);
		const read = opts.readBlockByRef ?? readBlockByRef;
		const block = await read(heightOrHash);
		if (!block) return c.json({ error: "Block not found" }, 404);
		// A point-get is cheap reference data — served but not metered. Immutable
		// once the block is canonical and past finality.
		const finalized =
			block.canonical && block.block_height <= tip.finalized_height;
		c.header("Cache-Control", cacheControl(finalized));
		if (finalized) {
			const tag = etag(JSON.stringify(block));
			c.header("ETag", tag);
			if (matchesIfNoneMatch(c.req.header("If-None-Match"), tag)) {
				return c.body(null, 304);
			}
		}
		return c.json({ block, tip });
	});

	router.get("/transactions", async (c) => {
		const query = new URL(c.req.url).searchParams;
		validateQueryParams(query, TRANSACTIONS_FILTERS);
		const tip = await getTip();
		c.set("indexTip", tip);
		const response = await getTransactionsResponse({
			query,
			tip,
			readTransactions: opts.readTransactions,
			readReorgs: (range) => readChainReorgsForHeightRange(range),
		});
		const notModified = applyIndexCache(c, query, indexSourceWindowTip(tip), {
			transactions: response.transactions,
			next_cursor: response.next_cursor,
			reorgs: response.reorgs,
		});
		if (notModified) return notModified;
		await meterRows(c, response.transactions);
		return c.json(response);
	});

	router.get("/transactions/:tx_id", async (c) => {
		const tip = await getTip();
		c.set("indexTip", tip);
		const read = opts.readTransactionById ?? readTransactionById;
		const transaction = await read(c.req.param("tx_id"));
		if (!transaction) return c.json({ error: "Transaction not found" }, 404);
		// Point-get: cheap reference data, served but not metered. Immutable once
		// past finality (the reader only returns canonical transactions).
		const finalized = transaction.block_height <= tip.finalized_height;
		c.header("Cache-Control", cacheControl(finalized));
		if (finalized) {
			const tag = etag(JSON.stringify(transaction));
			c.header("ETag", tag);
			if (matchesIfNoneMatch(c.req.header("If-None-Match"), tag)) {
				return c.body(null, 304);
			}
		}
		return c.json({ transaction, tip });
	});

	router.get("/transactions/:tx_id/proof", (c) =>
		serveTransactionProof(c, {
			read: opts.readTransactionProof,
			getTip,
		}),
	);

	// PoX cycle aggregates — reports the CURRENT PoX (PoX-5). Completed cycles
	// are long-cached (frozen, no new actions land); the current cycle is
	// short-cached (still accumulating). The list caches per page — short only
	// if some cycle on it is current; the single-cycle route caches the same way.
	router.get("/pox/cycles", async (c) => {
		const query = new URL(c.req.url).searchParams;
		validateQueryParams(query, POX_CYCLES_FILTERS);
		const tip = await getTip();
		c.set("indexTip", tip);
		const response = await getPoxCyclesResponse({
			query,
			tip,
			readPoxCycles: opts.readPoxCycles,
			readTipBurnHeight: opts.readPoxTipBurnHeight,
		});
		const anyOpen = response.cycles.some((cycle) => !cycle.is_frozen);
		c.header(
			"Cache-Control",
			anyOpen
				? "public, max-age=30, stale-while-revalidate=60"
				: "public, max-age=3600, stale-while-revalidate=120",
		);
		return c.json(response);
	});

	router.get("/pox/cycles/:reward_cycle", async (c) => {
		const raw = c.req.param("reward_cycle");
		const rewardCycle = Number(raw);
		if (
			!/^(0|[1-9]\d*)$/.test(raw) ||
			!Number.isSafeInteger(rewardCycle) ||
			rewardCycle > INT4_MAX
		) {
			return c.json(
				{ error: "reward_cycle must be a non-negative integer" },
				400,
			);
		}
		const tip = await getTip();
		c.set("indexTip", tip);
		const result = await getPoxCycleResponse({
			rewardCycle,
			tip,
			readPoxCycle: opts.readPoxCycle,
			readTipBurnHeight: opts.readPoxTipBurnHeight,
		});
		if (result.kind === "pox4_not_served") {
			return c.json({ error: "not_found", notes: POX4_NOT_SERVED_NOTE }, 404);
		}
		if (result.kind === "not_found") return c.json({ error: "not_found" }, 404);
		const maxAge = result.response.cycle.is_frozen ? 3600 : 30;
		c.header(
			"Cache-Control",
			`public, max-age=${maxAge}, stale-while-revalidate=120`,
		);
		return c.json(result.response);
	});

	router.get("/pox5/events", async (c) => {
		const query = new URL(c.req.url).searchParams;
		validateQueryParams(query, POX5_EVENTS_FILTERS);
		const tip = protocolReadTip(await getTip(), "pox5");
		c.set("indexTip", tip);
		const response = await getPox5EventsResponse({
			query,
			tip,
			readPox5Events: opts.readPox5Events,
			readReorgs,
		});
		const notModified = applyIndexCache(c, query, tip, {
			events: response.events,
			next_cursor: response.next_cursor,
			reorgs: response.reorgs,
		});
		if (notModified) return notModified;
		await meterRows(c, response.events);
		return c.json(response);
	});

	// Static list routes first, `/runes/:rune` registered later (with the
	// other point-gets) so it doesn't shadow `/runes/activity` or
	// `/runes/balances` — same ordering rule as `/sbtc/*` below.
	router.get("/runes", async (c) => {
		const query = new URL(c.req.url).searchParams;
		validateQueryParams(query, RUNES_LIST_FILTERS);
		const tip = await getRunesTip();
		const response = await getRunesResponse({
			query,
			tip,
			readRunes: opts.readRunes,
		});
		// The catalog changes slowly (new etchings, mint/burn counters ticking
		// up) and carries no height window to hang a finality ETag off of —
		// short public cache, no ETag/304 (same idea as `/pox/cycles`).
		c.header("Cache-Control", "public, max-age=30, stale-while-revalidate=60");
		await meterRows(c, response.runes);
		return c.json(response);
	});

	router.get("/runes/activity", async (c) => {
		const query = new URL(c.req.url).searchParams;
		validateQueryParams(query, RUNE_ACTIVITY_FILTERS);
		const tip = await getRunesTip();
		const response = await getRuneActivityResponse({
			query,
			tip,
			readRuneActivity: opts.readRuneActivity,
			readReorgs: readRuneReorgs,
		});
		const notModified = applyIndexCache(c, query, tip, {
			events: response.events,
			next_cursor: response.next_cursor,
			reorgs: response.reorgs,
		});
		if (notModified) return notModified;
		await meterRows(c, response.events);
		return c.json(response);
	});

	router.get("/runes/balances", async (c) => {
		const query = new URL(c.req.url).searchParams;
		validateQueryParams(query, RUNE_BALANCES_FILTERS);
		const tip = await getRunesTip();
		const response = await getRuneBalancesResponse({
			query,
			tip,
			readRuneBalances: opts.readRuneBalances,
		});
		// A balance can move with the next block's transfer — most volatile of
		// the four Runes reads, same as mempool: short private TTL, no ETag.
		c.header("Cache-Control", MUTABLE_CACHE_CONTROL);
		await meterRows(c, response.balances);
		return c.json(response);
	});

	router.get("/sbtc/events", async (c) => {
		const query = new URL(c.req.url).searchParams;
		validateQueryParams(query, SBTC_EVENTS_FILTERS);
		const tip = protocolReadTip(await getTip(), "sbtc");
		c.set("indexTip", tip);
		const response = await getSbtcEventsResponse({
			query,
			tip,
			readSbtcEvents: opts.readSbtcEvents,
			readReorgs,
		});
		const notModified = applyIndexCache(c, query, tip, {
			events: response.events,
			next_cursor: response.next_cursor,
			reorgs: response.reorgs,
		});
		if (notModified) return notModified;
		await meterRows(c, response.events);
		return c.json(response);
	});

	router.get("/sbtc/deposits", async (c) => {
		const query = new URL(c.req.url).searchParams;
		validateQueryParams(query, SBTC_DEPOSIT_FILTERS);
		const tip = protocolReadTip(await getTip(), "sbtc");
		c.set("indexTip", tip);
		const response = await getSbtcDepositsResponse({
			query,
			tip,
			readSbtcDeposits: opts.readSbtcDeposits,
			readReorgs,
		});
		const notModified = applyIndexCache(c, query, tip, {
			deposits: response.deposits,
			next_cursor: response.next_cursor,
			reorgs: response.reorgs,
		});
		if (notModified) return notModified;
		await meterRows(c, response.deposits);
		return c.json(response);
	});

	router.get("/sbtc/withdrawals", async (c) => {
		const query = new URL(c.req.url).searchParams;
		validateQueryParams(query, SBTC_WITHDRAWAL_FILTERS);
		const tip = protocolReadTip(await getTip(), "sbtc");
		c.set("indexTip", tip);
		const response = await getSbtcWithdrawalsResponse({
			query,
			tip,
			readSbtcWithdrawals: opts.readSbtcWithdrawals,
			readReorgs,
			readTipBurnHeight: opts.readPoxTipBurnHeight,
		});
		// The rolled-up status is mutable: a withdrawal created at/below to_height
		// can be accepted at a *later* height, so a row is never safely immutable
		// even when finalized. Short private TTL only — no ETag/304.
		c.header("Cache-Control", MUTABLE_CACHE_CONTROL);
		await meterRows(c, response.withdrawals);
		return c.json(response);
	});

	// Peg scoreboard — a single scalar aggregate (lifecycle counts, net peg flow,
	// locked sats, circulating supply) capping the sBTC read surface. Reference
	// data: served but not metered, like the point-gets. Short-cached — every new
	// peg event moves the totals.
	router.get("/sbtc/summary", async (c) => {
		const tip = await getTip();
		c.set("indexTip", tip);
		const response = await getSbtcSummaryResponse({
			tip,
			readSbtcSummary: opts.readSbtcSummary,
		});
		c.header("Cache-Control", "public, max-age=30, stale-while-revalidate=60");
		return c.json(response);
	});

	// Point-gets (registered after the static list routes so they don't shadow
	// them). Cheap reference data — served but not metered, like blocks/:id.
	router.get("/runes/:rune", async (c) => {
		const ref = parseRuneRef(c.req.param("rune"));
		const tip = await getRunesTip();
		const result = await getRuneResponse({
			runeRef: ref,
			tip,
			readRune: opts.readRune,
		});
		if (!result.found) {
			return c.json(
				{
					error: "Rune not found",
					code: "NOT_FOUND",
					...(result.notes ? { details: { notes: result.notes } } : {}),
				},
				404,
			);
		}
		// Mint/burn counters keep moving for as long as a rune stays mintable —
		// unlike a block or tx, there is no height past which this row is
		// provably done changing, so no immutable ETag/304 here either.
		c.header("Cache-Control", "public, max-age=30, stale-while-revalidate=60");
		return c.json({ rune: result.rune, tip: result.tip });
	});

	router.get("/sbtc/withdrawals/:request_id", async (c) => {
		const raw = c.req.param("request_id");
		const requestId = Number(raw);
		if (!/^(0|[1-9]\d*)$/.test(raw) || !Number.isSafeInteger(requestId)) {
			return c.json(
				{ error: "request_id must be a non-negative integer" },
				400,
			);
		}
		const tip = await getTip();
		c.set("indexTip", tip);
		const read = opts.readSbtcWithdrawalById ?? readSbtcWithdrawalById;
		const btcTipHeight = await (opts.readPoxTipBurnHeight ?? readTipBurnHeight)(
			tip,
		);
		const lifecycle = await read(requestId, { btcTipHeight });
		if (!lifecycle) return c.json({ error: "Withdrawal not found" }, 404);
		// `finalized`: terminal AND past finality — a still-REQUESTED withdrawal
		// can still be accepted/rejected later, even if its create event is
		// finalized.
		const { latest_height, ...withdrawal } = lifecycle;
		const finalized =
			lifecycle.status !== "REQUESTED" && latest_height <= tip.finalized_height;
		const body = { withdrawal: { ...withdrawal, finalized }, tip };
		// Immutable only with no sweep: an accepted withdrawal's settlement fills
		// in later and its btc_confirmations grows with every Bitcoin block.
		const immutable = finalized && lifecycle.settlement.sweep_txid === null;
		c.header("Cache-Control", cacheControl(immutable));
		if (immutable) {
			const tag = etag(JSON.stringify(body.withdrawal));
			c.header("ETag", tag);
			if (matchesIfNoneMatch(c.req.header("If-None-Match"), tag)) {
				return c.body(null, 304);
			}
		}
		return c.json(body);
	});

	router.get("/sbtc/deposits/:bitcoin_txid", async (c) => {
		const tip = await getTip();
		c.set("indexTip", tip);
		const read = opts.readSbtcDepositByTxid ?? readSbtcDepositByBitcoinTxid;
		const txid = parseBtcTxidFilter(
			c.req.param("bitcoin_txid"),
			"bitcoin_txid",
		);
		const deposit = txid ? await read(txid) : null;
		if (!deposit) return c.json({ error: "Deposit not found" }, 404);
		const finalized = deposit.block_height <= tip.finalized_height;
		c.header("Cache-Control", cacheControl(finalized));
		if (finalized) {
			const tag = etag(JSON.stringify(deposit));
			c.header("ETag", tag);
			if (matchesIfNoneMatch(c.req.header("If-None-Match"), tag)) {
				return c.body(null, 304);
			}
		}
		return c.json({ deposit, tip });
	});

	router.get("/mempool", async (c) => {
		const query = new URL(c.req.url).searchParams;
		validateQueryParams(query, MEMPOOL_FILTERS);
		const tip = await getTip();
		c.set("indexTip", tip);
		const response = await getMempoolResponse({
			query,
			tip,
			readMempool: opts.readMempool,
		});
		// Mempool is permanently volatile — never finalized, so no immutable cache
		// or ETag/304. Short private TTL only.
		c.header("Cache-Control", MUTABLE_CACHE_CONTROL);
		await meterRows(c, response.mempool);
		return c.json(response);
	});

	router.get("/mempool/:tx_id", async (c) => {
		const tip = await getTip();
		c.set("indexTip", tip);
		const read = opts.readMempoolByTxId ?? readMempoolByTxId;
		const transaction = await read(c.req.param("tx_id"));
		if (!transaction) {
			return c.json({ error: "Pending transaction not found" }, 404);
		}
		c.header("Cache-Control", MUTABLE_CACHE_CONTROL);
		return c.json({ transaction, tip });
	});

	// Empirical print-payload schema for a contract. Cheap reference data —
	// served but not metered (point-get precedent). The body is memoized
	// in-process per contract; tip is attached fresh, so the ETag covers only
	// the stable slice and survives tip movement.
	router.get("/contracts/:contract_id/print-schema", async (c) => {
		validateQueryParams(new URL(c.req.url).searchParams, []);
		const contractId = parsePrintSchemaContractId(c.req.param("contract_id"));
		const tip = await getTip();
		c.set("indexTip", tip);
		const response = await getPrintSchemaResponse({
			contractId,
			tip,
			read: opts.readPrintSchema,
			cache: opts.printSchemaCache,
		});
		c.header(
			"Cache-Control",
			isEmptySchema(response) ? "no-store" : "public, max-age=300",
		);
		const { tip: _tip, ...stableSlice } = response;
		const tag = etag(JSON.stringify(stableSlice));
		c.header("ETag", tag);
		if (matchesIfNoneMatch(c.req.header("If-None-Match"), tag)) {
			return c.body(null, 304);
		}
		return c.json(response);
	});

	router.get("/ft-transfers", async (c) => {
		const query = new URL(c.req.url).searchParams;
		validateQueryParams(query, FT_ALLOWED);
		const tip = await getTip();
		c.set("indexTip", tip);
		const response = await getFtTransfersResponse({
			query,
			tip,
			readTransfers: opts.readFtTransfers,
			readReorgs,
		});
		const notModified = applyIndexCache(c, query, tip, {
			events: response.events,
			next_cursor: response.next_cursor,
			reorgs: response.reorgs,
		});
		if (notModified) return notModified;
		await meterRows(c, response.events);
		return c.json(response);
	});

	router.get("/nft-transfers", async (c) => {
		const query = new URL(c.req.url).searchParams;
		validateQueryParams(query, NFT_ALLOWED);
		const tip = await getTip();
		c.set("indexTip", tip);
		const response = await getNftTransfersResponse({
			query,
			tip,
			readTransfers: opts.readNftTransfers,
			readReorgs,
		});
		const notModified = applyIndexCache(c, query, tip, {
			events: response.events,
			next_cursor: response.next_cursor,
			reorgs: response.reorgs,
		});
		if (notModified) return notModified;
		await meterRows(c, response.events);
		return c.json(response);
	});

	return router;
}

export default createIndexRouter({});
