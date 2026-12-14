import type {
	ColumnType,
	Generated,
	Insertable,
	Selectable,
	Updateable,
} from "kysely";
import type {
	FailureClass,
	FailureUnit,
	NativeClock,
	RepairMode,
	RetryState,
	StageKind,
} from "../coverage/constraints.ts";
import type { BootstrapSource } from "../coverage/evaluate.ts";
import type {
	SubgraphStatus,
	SubgraphVerification,
} from "../schemas/subgraphs.ts";
import type { WebhookPauseReason } from "../webhooks/health.ts";

export type {
	FailureClass,
	FailureUnit,
	NativeClock,
	RepairMode,
	RetryState,
	RunStatus,
	StageKind,
} from "../coverage/constraints.ts";

export interface BlocksTable {
	height: number;
	hash: string;
	parent_hash: string;
	burn_block_height: number;
	burn_block_hash: ColumnType<
		string | null,
		string | null | undefined,
		string | null
	>;
	/** Nakamoto StacksBlockId. Null on rows ingested before it was persisted. */
	index_block_hash: ColumnType<
		string | null,
		string | null | undefined,
		string | null
	>;
	timestamp: number;
	canonical: Generated<boolean>;
	/** Tx count `persistBlock` was handed for this height. Null on rows
	 *  ingested before this column existed. */
	tx_count: ColumnType<number | null, number | null | undefined, number | null>;
	/** Event count `persistBlock` was handed for this height. Null on rows
	 *  ingested before this column existed. */
	event_count: ColumnType<
		number | null,
		number | null | undefined,
		number | null
	>;
	created_at: Generated<Date>;
}

export interface TransactionsTable {
	tx_id: string;
	block_height: number;
	tx_index: Generated<number>;
	type: string;
	sender: string;
	status: string;
	contract_id: string | null;
	function_name: string | null;
	function_args: Generated<unknown | null>;
	raw_result: Generated<string | null>;
	raw_tx: string;
	created_at: Generated<Date>;
}

export interface EventsTable {
	id: Generated<string>;
	tx_id: string;
	block_height: number;
	event_index: number;
	type: string;
	data: unknown;
	created_at: Generated<Date>;
}

export interface TransactionsArchiveTable {
	archive_id: Generated<string>;
	tx_id: string;
	block_height: number;
	tx_index: number;
	type: string;
	sender: string;
	status: string;
	contract_id: string | null;
	function_name: string | null;
	function_args: unknown | null;
	raw_result: string | null;
	raw_tx: string;
	created_at: Date;
	orphaned_block_hash: string | null;
	archived_at: Generated<Date>;
}

export interface EventsArchiveTable {
	archive_id: Generated<string>;
	id: string;
	tx_id: string;
	block_height: number;
	event_index: number;
	type: string;
	data: unknown;
	created_at: Date;
	orphaned_block_hash: string | null;
	archived_at: Generated<Date>;
}

// Opt-in VM traces (migration 0131). Second clock: `ordinal` (array position
// in `/new_block.vm_events`). Never mixed into `events.event_index`. Primary
// key `(block_height, ordinal)` (migration 0153).
export interface VmEventsTable {
	block_height: number;
	ordinal: number;
	tx_index: number;
	type: string;
	data: unknown;
}

export interface VmEventsArchiveTable {
	archive_id: Generated<string>;
	/** `block_height:ordinal`; rows archived before migration 0153 hold the old uuid. */
	id: string;
	tx_id: string;
	block_height: number;
	ordinal: number;
	type: string;
	data: unknown;
	created_at: Date;
	orphaned_block_hash: string | null;
	archived_at: Generated<Date>;
}

export interface StateWritesTable {
	block_height: number;
	ordinal: number;
	tx_index: number | null;
	key: string;
	value: ColumnType<Buffer, Buffer, Buffer>;
}

export interface StateWritePrincipalsTable {
	principal: string;
	contract_id: string;
	block_height: number;
	ordinal: number;
}

export interface StateWritesArchiveTable {
	archive_id: Generated<string>;
	/** `block_height:ordinal`. */
	id: string;
	block_height: number;
	ordinal: number;
	tx_index: number | null;
	key: string;
	value_hex: string;
	orphaned_block_hash: string | null;
	archived_at: Generated<Date>;
}

export interface DeadLetterEventsTable {
	id: Generated<string>;
	block_height: number;
	tx_id: string;
	event_index: number;
	event_type: string;
	data: unknown;
	reason: string;
	created_at: Generated<Date>;
}

export interface MempoolTransactionsTable {
	seq: Generated<string>;
	tx_id: string;
	raw_tx: string;
	type: string;
	sender: string;
	contract_id: string | null;
	function_name: string | null;
	function_args: unknown | null;
	received_at: Generated<Date>;
}

export interface IndexProgressTable {
	network: string;
	last_indexed_block: Generated<number>;
	last_contiguous_block: Generated<number>;
	highest_seen_block: Generated<number>;
	updated_at: Generated<Date>;
}

export interface SubgraphsTable {
	id: Generated<string>;
	name: string;
	version: Generated<string>;
	status: Generated<SubgraphStatus>;
	definition: Record<string, unknown>;
	schema_hash: string;
	handler_path: string;
	schema_name: string | null;
	start_block: Generated<number>;
	last_processed_block: Generated<number>;
	/** Hash of the block at `last_processed_block`; NULL = unknown (see 0197). */
	last_processed_block_hash: Generated<string | null>;
	reindex_from_block: number | null;
	reindex_to_block: number | null;
	last_error: string | null;
	last_error_at: Date | null;
	total_processed: Generated<number>;
	total_errors: Generated<number>;
	account_id: string;
	handler_code: string | null;
	source_code: string | null;
	project_id: string | null;
	/** Set while the account's metered reads are refused (spend cap, credits).
	 *  Both columns are set or both null; `last_error` stays for real errors. */
	billing_paused_at: Date | null;
	billing_paused_code: string | null;
	/** (event type, contract) probe pairs persisted at deploy for weight classification. */
	sparse_probe_targets: unknown | null;
	/** sha256 over everything that shapes rows (schema, handler bundle,
	 *  startBlock, network, runtime). NULL for unbundled or older deploys. */
	pin: string | null;
	/** The canonical JSON `pin` hashes, so a client can recompute it. NULL
	 *  wherever `pin` is, and for deploys before migration 0158. */
	pin_preimage: string | null;
	/** Level derived at deploy. NULL (older deploys) = not verifiable. */
	verification: SubgraphVerification | null;
	created_at: Generated<Date>;
	updated_at: Generated<Date>;
}

/** Mirrored by the CHECK on `contracts.abi_status`. */
export const ABI_STATUSES = [
	"pending",
	"fetched",
	"unparseable",
	"failed",
] as const;
export type AbiStatus = (typeof ABI_STATUSES)[number];

export interface ContractsTable {
	contract_id: string;
	deployer: string;
	block_height: number;
	canonical: Generated<boolean>;
	abi: unknown | null;
	declared_traits: Generated<string[]>;
	inferred_standards: Generated<string[]>;
	abi_status: Generated<AbiStatus>;
	abi_fetched_at: Date | null;
	/** Failed fetches so far; `failed` re-polls until the registry's attempt cap. */
	abi_attempts: Generated<number>;
	/** When a `failed` row is next due; NULL once attempts are exhausted. */
	abi_next_attempt_at: Date | null;
	created_at: Generated<Date>;
}

/** The only reasons the runtime records; mirrored by a CHECK on `subgraph_gaps.reason`. */
export type GapReason = "block_missing" | "processing_error";

export interface SubgraphGapsTable {
	id: Generated<string>;
	subgraph_id: string;
	subgraph_name: string;
	gap_start: number;
	gap_end: number;
	reason: GapReason;
	detected_at: Generated<Date>;
	resolved_at: Date | null;
}

/** Print-validate skips persisted for the authed violations GET. Cap 100/subgraph. */
export interface SubgraphViolationsTable {
	id: Generated<string>;
	subgraph_id: string;
	subgraph_name: string;
	source_name: string;
	block_height: number;
	tx_id: string;
	reason: string;
	sample_payload: Record<string, unknown>;
	seen_at: Generated<Date>;
}

export type SubgraphOperationKind = "reindex" | "backfill";
export type SubgraphOperationStatus =
	| "queued"
	| "running"
	| "completed"
	| "failed"
	| "cancelled";

export interface SubgraphOperationsTable {
	id: Generated<string>;
	subgraph_id: string;
	subgraph_name: string;
	account_id: string | null;
	kind: ColumnType<
		SubgraphOperationKind,
		SubgraphOperationKind,
		SubgraphOperationKind
	>;
	status: ColumnType<
		SubgraphOperationStatus,
		SubgraphOperationStatus | undefined,
		SubgraphOperationStatus
	>;
	from_block: number | null;
	to_block: number | null;
	cancel_requested: Generated<boolean>;
	locked_by: string | null;
	locked_until: Date | null;
	started_at: Date | null;
	finished_at: Date | null;
	processed_blocks: number | null;
	error: string | null;
	created_at: Generated<Date>;
	updated_at: Generated<Date>;
	/** 'light' (contract-scoped sparse) | 'heavy' (broad). Claim budgets heavy. */
	weight: Generated<string>;
	/** Candidate-event denominator computed at enqueue (sparse ops only). */
	estimated_events: string | number | bigint | null;
	/** Events processed so far — written by the progress flush. */
	processed_events: string | number | bigint | null;
	/** Backfill ops' own crash checkpoint — advanced conditionally in-tx with
	 *  each written block; replays skip at/below it. NULL for reindex ops
	 *  (those checkpoint on subgraphs.last_processed_block). */
	cursor_block: string | number | bigint | null;
}

export type ApiKeyStatus = "active" | "revoked";

export type ApiKeyScope = "read" | "write" | "keys";

export interface ApiKeysTable {
	id: Generated<string>;
	key_hash: string;
	key_prefix: string;
	name: string | null;
	status: Generated<ApiKeyStatus>;
	rate_limit: Generated<number>;
	ip_address: string;
	account_id: string;
	product: Generated<
		"account" | "streams" | "index" | "sentinel" | "docs" | "tenant"
	>;
	/** Sentinel permission areas; set only on `product = 'sentinel'` keys. */
	areas: unknown | null;
	tier: "free" | "internal" | null;
	last_used_at: Date | null;
	revoked_at: Date | null;
	/** Set only on `docs` keys (24h). A key past this instant never authenticates. */
	expires_at: Date | null;
	/** One of the presets in `KEY_SCOPE_PRESETS`, mirrored by `api_keys_scopes_check`. */
	scopes: Generated<ApiKeyScope[]>;
	/** Most this key may spend in a UTC month, in cents. Null: no key cap. */
	monthly_cap_cents: number | null;
	allowed_subgraph: Generated<string | null>;
	created_at: Generated<Date>;
}

/** Singleton self-host / publisher identity. Network is immutable. */
export interface InstancesTable {
	id: Generated<string>;
	network: string;
	/** `SECONDLAYER_SECRETS_KEY` sealed under itself; see `ensureSecretsKeyCanary`. */
	secrets_key_canary: ColumnType<
		string | null,
		string | null | undefined,
		string | null
	>;
	created_at: Generated<Date>;
}

/** Mirrored by the CHECK on `accounts.account_tier`. An ops override on top of
 *  the paid plan (`accounts.plan`), set by hand:
 *  `UPDATE accounts SET account_tier = 'production_xl' WHERE id = '<uuid>';`.
 *  `production` lifts gateway reads to 3,000/min, Streams to 25 connections
 *  and the hosted stack to the `large` memory profile; `production_xl` also
 *  takes the `xl` memory profile. The stack takes a new memory profile at its
 *  next start or rolling upgrade. */
export const ACCOUNT_TIERS = [
	"standard",
	"production",
	"production_xl",
] as const;
export type AccountTier = (typeof ACCOUNT_TIERS)[number];

/** Mirrored by the CHECK on `accounts.plan`. Set by the Stripe subscription
 *  webhook. */
export const ACCOUNT_PLANS = ["build", "production", "contract_state"] as const;
export type AccountPlan = (typeof ACCOUNT_PLANS)[number];

export interface AccountsTable {
	id: Generated<string>;
	/** NULL for unclaimed ghost accounts (anonymous self-serve keys). */
	email: string | null;
	/** True for anonymous self-serve accounts until claimed via magic link. */
	ghost: Generated<boolean>;
	/** First-party service account: usage priced at $0, never gated on
	 *  credits. Set by ops only. */
	internal: Generated<boolean>;
	/** Stacks principal owning a wallet-ghost account. */
	wallet_principal: string | null;
	display_name: string | null;
	bio: string | null;
	avatar_url: string | null;
	stripe_customer_id: string | null;
	/** Opt-out toggle for the subgraph reindex-completion email. Defaults true. */
	notify_reindex_complete: Generated<boolean>;
	account_tier: Generated<AccountTier>;
	plan: Generated<AccountPlan>;
	plan_subscription_id: string | null;
	plan_updated_at: Date | null;
	/** When the effective plan left `contract_state`; cleared once the
	 *  account's state webhooks and subgraphs are paused, or the plan returns. */
	plan_lapse_pending_at: Date | null;
	created_at: Generated<Date>;
}

/** Mirrored by the CHECK on `sessions.kind`. */
export const SESSION_KINDS = ["web", "cli"] as const;
export type SessionKind = (typeof SESSION_KINDS)[number];

export interface SessionsTable {
	id: Generated<string>;
	token_hash: string;
	token_prefix: string;
	account_id: string;
	ip_address: string;
	kind: Generated<SessionKind>;
	expires_at: Generated<Date>;
	revoked_at: Date | null;
	last_used_at: Date | null;
	created_at: Generated<Date>;
}

export interface MagicLinksTable {
	id: Generated<string>;
	email: string;
	token: string;
	code: string | null;
	expires_at: Date;
	used_at: Date | null;
	failed_attempts: Generated<number>;
	created_at: Generated<Date>;
}

export interface SubgraphProcessingStatsTable {
	id: Generated<string>;
	subgraph_id: string;
	subgraph_name: string;
	api_key_id: string | null;
	bucket_start: Date | null;
	bucket_end: Date | null;
	blocks_processed: number | null;
	total_time_ms: number | null;
	handler_time_ms: number | null;
	flush_time_ms: number | null;
	max_block_time_ms: number | null;
	max_handler_time_ms: number | null;
	avg_ops_per_block: number | null;
	is_catchup: Generated<boolean>;
	created_at: Generated<Date>;
}

export interface SubgraphHealthSnapshotsTable {
	id: Generated<string>;
	subgraph_id: string;
	total_processed: number;
	total_errors: number;
	last_processed_block: number | null;
	chain_tip: string | number | null;
	rows_written_total: string | number | null;
	storage_bytes: string | number | null;
	captured_at: Generated<Date>;
}

/** Handler errors grouped by fingerprint. Cap 50/subgraph. */
export interface SubgraphErrorGroupsTable {
	id: Generated<string>;
	subgraph_id: string;
	subgraph_name: string;
	fingerprint: string;
	source_name: string;
	event_type: string | null;
	message: string;
	frame: string | null;
	count: Generated<string | number>;
	sample_tx_id: string | null;
	sample_block_height: string | number | null;
	first_seen: Generated<Date>;
	last_seen: Generated<Date>;
}

/**
 * One ranked dashboard insight. `account_id` is NULL on tenant and self-host
 * databases. `severity` is never "recovered": that is derived on read from
 * `resolved_at`.
 */
export interface InsightsTable {
	id: Generated<string>;
	account_id: string | null;
	resource_kind: string;
	resource_id: string;
	rule: string;
	severity: string;
	impact: Generated<number>;
	/** resource, line, meta, lead, body, evidence, handoff, how. */
	payload: unknown;
	first_seen_at: Generated<Date>;
	last_seen_at: Generated<Date>;
	clear_streak: Generated<number>;
	resolved_at: Date | null;
	dismissed_at: Date | null;
	snoozed_until: Date | null;
}

/** "Expected": mutes one rule for one resource until removed. */
export interface InsightMutesTable {
	account_id: string | null;
	resource_kind: string;
	resource_id: string;
	rule: string;
	created_at: Generated<Date>;
}

export interface ProcessedStripeEventsTable {
	event_id: string;
	event_type: string;
	processed_at: Generated<Date>;
}

export interface DecodedEventsTable {
	cursor: string;
	block_height: number;
	tx_id: string;
	tx_index: number;
	event_index: number;
	event_type: string;
	canonical: Generated<boolean>;
	contract_id: string | null;
	sender: string | null;
	recipient: string | null;
	amount: string | null;
	asset_identifier: string | null;
	value: string | null;
	memo: string | null;
	/** Decoded payload for event types that don't fit the flat columns
	 *  (e.g. `print`: { topic, value, raw_value }). Null for transfer types. */
	payload: unknown | null;
	/** Canonical Clarity serialization of a `print` value; `payload` is NULL
	 *  for print rows that carry it. */
	raw_value: ColumnType<
		Buffer | null,
		Buffer | null | undefined,
		Buffer | null
	>;
	created_at: Generated<Date>;
}

export interface DecoderCheckpointsTable {
	decoder_name: string;
	last_cursor: string | null;
	updated_at: Generated<Date>;
	/** Last commit that wrote output rows; health's real-work signal. */
	last_output_at: Date | null;
}

export interface ChainReorgsTable {
	id: Generated<string>;
	detected_at: Generated<Date>;
	fork_point_height: number;
	old_index_block_hash: string | null;
	old_block_hash: string | null;
	new_index_block_hash: string | null;
	orphaned_from_height: number;
	orphaned_from_event_index: number;
	orphaned_to_height: number;
	orphaned_to_event_index: number;
	new_canonical_height: number;
	new_canonical_event_index: number;
	created_at: Generated<Date>;
}

export type Pox5EventTopic =
	| "set-bond-admin"
	| "set-pause-admin"
	| "pause-rewards"
	| "setup-bond"
	| "add-to-allowlist"
	| "register-for-bond"
	| "update-bond-registration"
	| "register-signer"
	| "stake"
	| "stake-update"
	| "announce-l1-early-exit"
	| "unstake-sbtc"
	| "unstake"
	| "calculate-rewards"
	| "bond-distribution"
	| "claim-rewards"
	| "claim-staker-rewards-for-signer"
	| "grant-signer-key"
	| "revoke-signer-grant";

export interface Pox5EventsTable {
	cursor: string;
	block_height: number;
	block_time: Date;
	tx_id: string;
	tx_index: number;
	event_index: number;
	topic: Pox5EventTopic;
	staker: string | null;
	signer: string | null;
	signer_manager: string | null;
	bond_index: number | null;
	amount_ustx: string | null;
	amount_sats: string | null;
	reward_cycle: number | null;
	first_reward_cycle: number | null;
	unlock_cycle: number | null;
	unlock_burn_height: number | null;
	is_l1_lock: boolean | null;
	signer_key: string | null;
	data: unknown;
	canonical: Generated<boolean>;
	source_cursor: string;
	created_at: Generated<Date>;
}

export interface Pox5CyclesTable {
	reward_cycle: number;
	start_burn_height: number;
	prepare_start_burn_height: number;
	end_burn_height: number;
	total_stacked_ustx: string;
	reward_eligible_ustx: string;
	stakers: number;
	signers_in_set: number;
	/** bond index (as string) -> sats staked for this cycle. */
	bond_sats: unknown;
	bond_total_sats: string;
	sbtc_custodied_sats: string;
	rewards_allocated_stx: string;
	rewards_allocated_bond: string;
	reserve_deposit: string;
	rewards_per_token_stx: string | null;
	/** bond index (as string) -> cumulative rewards-per-sat for this cycle. */
	rewards_per_token_bond: unknown;
	distributions: number;
	rewards_claimed: string;
	computed_through_height: number;
	updated_at: Generated<Date>;
}

export interface Pox5CycleSignersTable {
	reward_cycle: number;
	signer: string;
	delegated_ustx: string;
	stx_only_ustx: string;
	reward_shares_ustx: string;
	in_set: boolean;
	rewards_claimed: string;
}

export interface BurnBlockRewardsTable {
	cursor: string;
	burn_block_height: number;
	burn_block_hash: string;
	reward_index: number;
	recipient_btc: string;
	// sats; TEXT to match the dataset amount convention (BIGINT returns as string).
	amount_sats: string;
	burn_amount: Generated<string>;
	created_at: Generated<Date>;
}

export interface BurnBlockRewardSlotsTable {
	cursor: string;
	burn_block_height: number;
	burn_block_hash: string;
	slot_index: number;
	holder_btc: string;
	created_at: Generated<Date>;
}

export type SbtcEventTopic =
	| "completed-deposit"
	| "withdrawal-create"
	| "withdrawal-accept"
	| "withdrawal-reject"
	| "key-rotation"
	| "update-protocol-contract";

export interface SbtcEventsTable {
	cursor: string;
	block_height: number;
	block_time: Date;
	tx_id: string;
	tx_index: number;
	event_index: number;
	topic: SbtcEventTopic;
	request_id: number | null;
	amount: string | null;
	sender: string | null;
	/** Stacks principal a `completed-deposit` minted sBTC to. */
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
	block_height_at_request: number | null;
	governance_contract_type: number | null;
	governance_new_contract: string | null;
	signer_aggregate_pubkey: string | null;
	signer_threshold: number | null;
	signer_address: string | null;
	signer_keys_count: number | null;
	canonical: Generated<boolean>;
	source_cursor: string;
	created_at: Generated<Date>;
}

/**
 * BTC L1 settlement status for sBTC withdrawal sweeps. Filled by the indexer's
 * settlement-confirmer worker, which polls our own bitcoind for confirmations of
 * each `withdrawal-accept`'s `sweep_txid` and surfaces real settlement on the
 * withdrawal lifecycle (the API's `settlement.{btc_confirmations,
 * settlement_confirmed}` placeholder). Keyed on `sweep_txid` (not `request_id`):
 * a request can produce more than one sweep over its life (RBF/rebroadcast), so
 * each broadcast keeps its own confirmation history.
 */
export interface SbtcSettlementsTable {
	sweep_txid: string;
	request_id: number;
	btc_confirmations: Generated<number>;
	settlement_confirmed: Generated<boolean>;
	/** Confirming Bitcoin block — null while the sweep is unconfirmed. */
	block_hash: string | null;
	block_height: number | null;
	first_seen_at: Generated<Date>;
	last_checked_at: Generated<Date>;
	/** Set once, when `settlement_confirmed` first flips true. */
	confirmed_at: Date | null;
	/** Monotonic stamp from `sbtc_settlements_seq`, retaken each time the sweep
	 *  becomes confirmed. The webhook scan's watermark. BIGINT: a string at
	 *  runtime. */
	seq: Generated<number | string>;
	updated_at: Generated<Date>;
}

export type BnsNameEventTopic =
	| "new-name"
	| "transfer-name"
	| "renew-name"
	| "burn-name"
	| "new-airdrop";

export interface BnsNameEventsTable {
	cursor: string;
	block_height: number;
	block_time: Date;
	tx_id: string;
	tx_index: number;
	event_index: number;
	topic: BnsNameEventTopic;
	namespace: string;
	name: string;
	fqn: string;
	owner: string | null;
	bns_id: string;
	registered_at: number | null;
	imported_at: number | null;
	renewal_height: number | null;
	stx_burn: string | null;
	preordered_by: string | null;
	hashed_salted_fqn_preorder: string | null;
	canonical: Generated<boolean>;
	source_cursor: string;
	created_at: Generated<Date>;
}

export type BnsNamespaceEventStatus =
	| "launch"
	| "transfer-manager"
	| "freeze-manager"
	| "update-price-manager"
	| "freeze-price-manager"
	| "turn-off-manager-transfers";

export interface BnsNamespaceEventsTable {
	cursor: string;
	block_height: number;
	block_time: Date;
	tx_id: string;
	tx_index: number;
	event_index: number;
	status: BnsNamespaceEventStatus;
	namespace: string;
	manager: string | null;
	manager_frozen: boolean | null;
	manager_transfers_disabled: boolean | null;
	price_function: string | null;
	price_frozen: boolean | null;
	lifetime: number | null;
	revealed_at: number | null;
	launched_at: number | null;
	canonical: Generated<boolean>;
	source_cursor: string;
	created_at: Generated<Date>;
}

export type BnsMarketplaceAction =
	| "list-in-ustx"
	| "unlist-in-ustx"
	| "buy-in-ustx";

export interface BnsMarketplaceEventsTable {
	cursor: string;
	block_height: number;
	block_time: Date;
	tx_id: string;
	tx_index: number;
	event_index: number;
	action: BnsMarketplaceAction;
	bns_id: string;
	price_ustx: string | null;
	commission: string | null;
	canonical: Generated<boolean>;
	source_cursor: string;
	created_at: Generated<Date>;
}

export interface BnsNamesTable {
	fqn: string;
	namespace: string;
	name: string;
	owner: string;
	bns_id: string;
	registered_at: number | null;
	renewal_height: number | null;
	last_event_cursor: string;
	last_event_at: Date;
	updated_at: Generated<Date>;
}

export interface BnsNamespacesTable {
	namespace: string;
	manager: string | null;
	manager_frozen: Generated<boolean>;
	price_frozen: Generated<boolean>;
	lifetime: number | null;
	launched_at: number | null;
	last_event_cursor: string;
	last_event_at: Date;
	name_count: Generated<number>;
	updated_at: Generated<Date>;
}

/**
 * Memoized `ctx.client.readOnly()` results. Keyed on `index_block_hash` so a
 * reorg-replaced block never inherits the orphaned fork's answer; a NULL
 * `index_block_hash` marks a caller-declared contract-constant value, cached
 * once per contract+args instead of once per block.
 */
export interface EventsTotalBaselineTable {
	id: Generated<boolean>;
	through: ColumnType<number | null, number | null | undefined, number | null>;
	count: ColumnType<
		string | null,
		string | number | null | undefined,
		string | number | null
	>;
	taken_at: Date | null;
	claimed_at: Date | null;
}

export interface ContractStateCoverageTable {
	id: Generated<boolean>;
	from_height: ColumnType<
		string | null,
		string | number | null | undefined,
		string | number | null
	>;
	checked_through: ColumnType<
		string | null,
		string | number | null | undefined,
		string | number | null
	>;
	gaps: ColumnType<unknown, string | undefined, string>;
	gap_heights: ColumnType<string, string | number | undefined, string | number>;
	updated_at: Date | null;
	claimed_at: Date | null;
}

export const OBSERVER_JOURNAL_COLD_KINDS = [
	"new_block",
	"new_burn_block",
] as const;
export type ObserverJournalColdKind =
	(typeof OBSERVER_JOURNAL_COLD_KINDS)[number];

/** Mirrored by the CHECK on `observer_journal_cold_ranges.kind`. */
export interface ObserverJournalColdRangesTable {
	network: string;
	kind: ObserverJournalColdKind;
	from_height: ColumnType<string, string | number, string | number>;
	to_height: ColumnType<string, string | number, string | number>;
	rows: ColumnType<string, string | number, string | number>;
	min_sequence: ColumnType<string, string | number, string | number>;
	max_sequence: ColumnType<string, string | number, string | number>;
	object_key: string;
	file_sha256: string;
	manifest_key: string;
	verified_at: ColumnType<Date | null, Date | null | undefined, Date | null>;
}

export interface ChainReadCacheTable {
	id: Generated<number>;
	contract_id: string;
	function_name: string;
	args_hash: string;
	index_block_hash: string | null;
	block_height: ColumnType<
		number | null,
		number | null | undefined,
		number | null
	>;
	result_hex: string;
	created_at: Generated<Date>;
}

/**
 * A block that arrived for a height we already hold, staged until a later
 * block's `parent_hash` says which of the two the chain kept. See migration
 * 0112 — adopting on first sight picked the losing fork twice.
 */
export interface PendingForkBlocksTable {
	height: number;
	block_hash: string;
	parent_hash: string;
	/** The canonical hash we held at this height when the contender arrived. */
	incumbent_hash: string;
	/** The raw observer payload, replayed verbatim if this fork wins. */
	payload: ColumnType<unknown, unknown, unknown>;
	received_at: Generated<Date>;
}

/** Mirrored by the CHECK on `observer_journal.status`. */
export const OBSERVER_JOURNAL_STATUSES = [
	"received",
	"processed",
	"failed",
	"retried",
	"poisoned",
	"skipped",
] as const;
export type ObserverJournalStatus = (typeof OBSERVER_JOURNAL_STATUSES)[number];

/**
 * Exact observer callback receipt. `raw_body` is immutable evidence; the
 * processing columns are updated only after the current derived-state write
 * succeeds or fails.
 */
export interface ObserverJournalTable {
	sequence: Generated<string>;
	network: string;
	path: string;
	source: string | null;
	received_at: Generated<Date>;
	raw_body: ColumnType<Buffer, Buffer, Buffer>;
	raw_body_sha256: string;
	status: ColumnType<
		ObserverJournalStatus,
		ObserverJournalStatus | undefined,
		ObserverJournalStatus
	>;
	semantic_sha256: string | null;
	block_height: number | null;
	block_hash: string | null;
	burn_block_height: number | null;
	burn_block_hash: string | null;
	result: unknown | null;
	error: string | null;
	processed_at: Date | null;
}

/** Declared coverage stage. Identity is the `id` string (`raw`, `decode:stx`, …). */
export interface StageRegistryTable {
	id: string;
	kind: StageKind;
	depends_on: string | null;
	native_clock: NativeClock;
	producer_version: string;
	repair_mode: RepairMode;
	enabled: Generated<boolean>;
	created_at: Generated<Date>;
}

/** Exact unit or range that failed, plus retry/retention state. */
export interface StageFailuresTable {
	id: Generated<string>;
	stage_id: string;
	unit_kind: FailureUnit;
	from_height: number | null;
	to_height: number | null;
	class: FailureClass;
	retry_state: RetryState;
	retry_count: Generated<number>;
	last_error: string | null;
	created_at: Generated<Date>;
	resolved_at: Date | null;
	retain_until: Generated<Date>;
}

/**
 * The instance's declared scope — one row per network. `start_height` is what
 * makes missing history below it deliberate rather than a gap.
 */
export interface SyncScopesTable {
	network: string;
	start_height: number;
	target_height: number | null;
	bootstrap_source: BootstrapSource;
	bootstrap_manifest_digest: string | null;
	genesis_hash: string | null;
	created_at: Generated<Date>;
	updated_at: Generated<Date>;
}

export interface Database {
	blocks: BlocksTable;
	transactions: TransactionsTable;
	events: EventsTable;
	vm_events: VmEventsTable;
	state_writes: StateWritesTable;
	transactions_archive: TransactionsArchiveTable;
	events_archive: EventsArchiveTable;
	vm_events_archive: VmEventsArchiveTable;
	state_writes_archive: StateWritesArchiveTable;
	state_write_principals: StateWritePrincipalsTable;
	dead_letter_events: DeadLetterEventsTable;
	mempool_transactions: MempoolTransactionsTable;
	index_progress: IndexProgressTable;
	contracts: ContractsTable;
	subgraphs: SubgraphsTable;
	api_keys: ApiKeysTable;
	instances: InstancesTable;
	accounts: AccountsTable;
	sessions: SessionsTable;
	magic_links: MagicLinksTable;
	subgraph_health_snapshots: SubgraphHealthSnapshotsTable;
	subgraph_processing_stats: SubgraphProcessingStatsTable;
	subgraph_gaps: SubgraphGapsTable;
	subgraph_violations: SubgraphViolationsTable;
	subgraph_error_groups: SubgraphErrorGroupsTable;
	subgraph_operations: SubgraphOperationsTable;
	processed_stripe_events: ProcessedStripeEventsTable;
	account_spend_caps: AccountSpendCapsTable;
	account_credits: AccountCreditsTable;
	webhooks: WebhooksTable;
	webhook_outbox: WebhookOutboxTable;
	webhook_deliveries: WebhookDeliveriesTable;
	webhook_delivery_hours: WebhookDeliveryHoursTable;
	webhook_replays: WebhookReplaysTable;
	trigger_evaluator_state: TriggerEvaluatorStateTable;
	decoded_events: DecodedEventsTable;
	decoder_checkpoints: DecoderCheckpointsTable;
	chain_reorgs: ChainReorgsTable;
	pox5_events: Pox5EventsTable;
	pox5_cycles: Pox5CyclesTable;
	pox5_cycle_signers: Pox5CycleSignersTable;
	burn_block_rewards: BurnBlockRewardsTable;
	burn_block_reward_slots: BurnBlockRewardSlotsTable;
	sbtc_events: SbtcEventsTable;
	sbtc_settlements: SbtcSettlementsTable;
	bns_name_events: BnsNameEventsTable;
	bns_namespace_events: BnsNamespaceEventsTable;
	bns_marketplace_events: BnsMarketplaceEventsTable;
	bns_names: BnsNamesTable;
	bns_namespaces: BnsNamespacesTable;
	service_heartbeats: ServiceHeartbeatsTable;
	chain_read_cache: ChainReadCacheTable;
	events_total_baseline: EventsTotalBaselineTable;
	contract_state_coverage: ContractStateCoverageTable;
	pending_fork_blocks: PendingForkBlocksTable;
	observer_journal: ObserverJournalTable;
	observer_journal_cold_ranges: ObserverJournalColdRangesTable;
	sync_scopes: SyncScopesTable;
	stage_registry: StageRegistryTable;
	stage_failures: StageFailuresTable;
	usage_ledger: UsageLedgerTable;
	usage_monthly_totals: UsageMonthlyTotalsTable;
	account_balance_alerts: AccountBalanceAlertsTable;
	hosted_stack_state: HostedStackStateTable;
	webhook_incident_alerts: WebhookIncidentAlertsTable;
	cli_device_logins: CliDeviceLoginsTable;
	oauth_clients: OauthClientsTable;
	oauth_requests: OauthRequestsTable;
	oauth_codes: OauthCodesTable;
	oauth_grants: OauthGrantsTable;
	oauth_tokens: OauthTokensTable;
	oauth_refresh_retired: OauthRefreshRetiredTable;
	sentinel_accounts: SentinelAccountsTable;
	sentinel_link_requests: SentinelLinkRequestsTable;
	waitlists: WaitlistsTable;
	waitlist_signups: WaitlistSignupsTable;
	contact_requests: ContactRequestsTable;
	update_subscribers: UpdateSubscribersTable;
	update_sends: UpdateSendsTable;
	api_failed_requests: ApiFailedRequestsTable;
	api_request_log: ApiRequestLogTable;
	insights: InsightsTable;
	insight_mutes: InsightMutesTable;
	feedback_tickets: FeedbackTicketsTable;
	push_subscriptions: PushSubscriptionsTable;
	push_prefs: PushPrefsTable;
	push_sent: PushSentTable;
}

export interface ServiceHeartbeatsTable {
	name: string;
	updated_at: Generated<Date>;
}

// --- Account spend caps (soft cap + threshold alerts) ---
//
// One row per account. Null caps = "no cap" for that dimension.
// `monthly_cap_cents` caps this calendar month's pay-as-you-go credit spend.
// The hard stop is enforced in real time on the read path (read-credits.ts);
// `frozen_at` is a display/alert mirror set by the daily cron when the cap is
// hit, and cleared on month rollover, on invoice.paid, or when the cap is raised.

export interface AccountSpendCapsTable {
	account_id: string;
	monthly_cap_cents: number | null;
	compute_cap_cents: number | null;
	storage_cap_cents: number | null;
	alert_threshold_pct: Generated<number>;
	alert_sent_at: Date | null;
	frozen_at: Date | null;
	updated_at: Generated<Date>;
}

export type AccountSpendCap = Selectable<AccountSpendCapsTable>;
export type InsertAccountSpendCap = Insertable<AccountSpendCapsTable>;
export type UpdateAccountSpendCap = Updateable<AccountSpendCapsTable>;

/** Prepaid dev credits — card-funded balance per account. */
export interface AccountCreditsTable {
	account_id: string;
	balance_usd_micros: Generated<string | number | bigint>;
	/** Month bucket ("YYYY-MM") the spend counter applies to. */
	spent_month: string | null;
	spent_month_usd_micros: Generated<string | number | bigint>;
	/** Null = auto-refill off. */
	refill_below_usd_micros: string | number | bigint | null;
	refill_pack_usd: number | null;
	refill_last_at: Date | null;
	refill_pending_intent_id: string | null;
	/** First decline of the current refill attempt; the one retry waits on it. */
	refill_declined_at: Date | null;
	updated_at: Generated<Date>;
}

export type AccountCredits = Selectable<AccountCreditsTable>;
export type InsertAccountCredits = Insertable<AccountCreditsTable>;
export type UpdateAccountCredits = Updateable<AccountCreditsTable>;

/** Running `usage_ledger` quantity per account, unit and UTC month of
 *  `occurred_at` — kept in step by `claimLedgerEntry`. */
export interface UsageMonthlyTotalsTable {
	account_id: string;
	unit: string;
	/** `YYYY-MM`, UTC. */
	month: string;
	quantity: Generated<string | number | bigint>;
}

/**
 * One metered ledger for every billable unit (archive partitions, hosted
 * Index/Streams rows, and future hosted-stack meters). Append-only, written
 * only by `meter()`. `idempotency_key` is UNIQUE so a retried submission
 * no-ops instead of double-charging. `debited` is false when the balance
 * (or a spend cap) refused the charge — the row still exists so the gap is
 * visible, never silently dropped. `usd_micros` is negative for a Stripe
 * top-up (`unit: "topup"`).
 */
export interface UsageLedgerTable {
	id: Generated<string>;
	account_id: string;
	unit: string;
	quantity: string | number | bigint;
	/** Raw sampled quantity before any floor (e.g. `memory.gb_hour`'s actual
	 *  RAM, before the 0.5 GB minimum). NULL for every unit that has no
	 *  floor to observe past. */
	observed_quantity: string | number | null;
	usd_micros: string | number | bigint;
	/** True when the whole price was taken; derived from `debited_usd_micros`. */
	debited: Generated<boolean>;
	/** Amount actually taken from the balance, `0..usd_micros` (bounded the
	 *  other way for a negative top-up/grant row). Unpaid = price - this. */
	debited_usd_micros: Generated<string | number | bigint>;
	source: string;
	/** API key behind a metered read; null for non-read units and older rows. */
	api_key_id: string | null;
	idempotency_key: string;
	occurred_at: Generated<Date>;
	recorded_at: Generated<Date>;
}

export type UsageLedgerRow = Selectable<UsageLedgerTable>;
export type InsertUsageLedgerRow = Insertable<UsageLedgerTable>;
export type UpdateUsageLedgerRow = Updateable<UsageLedgerTable>;

/** Preferences + debounce state for the balance-runway email alerts. One
 *  row per account; a missing row means both alerts are on (defaults). */
export interface AccountBalanceAlertsTable {
	account_id: string;
	notify_7d: Generated<boolean>;
	notify_2d: Generated<boolean>;
	sent_7d_at: Date | null;
	sent_2d_at: Date | null;
	sent_stopped_at: Date | null;
	sent_spike_at: Date | null;
}

/** The workload host's report of one account's hosted stack. Written only by
 *  `POST /internal/stack-state`; `reported_at` is the host's observation time. */
export interface HostedStackStateTable {
	account_id: string;
	state: "provisioning" | "running" | "stopped" | "destroyed";
	stop_reason: "credits" | "cap" | "idle" | null;
	reported_at: Date;
}

/** Debounce state for the webhook-down email: one row per incident, open
 *  while `resolved_at` is null. No preference columns by design. */
export interface WebhookIncidentAlertsTable {
	id: Generated<string>;
	account_id: string;
	webhook_id: string;
	webhook_name: string;
	failing_since: Date;
	opened_at: Generated<Date>;
	emailed_at: Date | null;
	email_attempts: Generated<number>;
	resolved_at: Date | null;
}

export type WebhookIncidentAlert = Selectable<WebhookIncidentAlertsTable>;

/** One browser/device push subscription; the endpoint is unique. */
export interface PushSubscriptionsTable {
	id: Generated<string>;
	account_id: string;
	endpoint: string;
	p256dh: string;
	auth: string;
	user_agent: string | null;
	created_at: Generated<Date>;
	last_success_at: Date | null;
	failed_count: Generated<number>;
}

export type PushSubscription = Selectable<PushSubscriptionsTable>;

/** Per-account push toggles. A missing row means the column defaults. */
export interface PushPrefsTable {
	account_id: string;
	webhook_failing: Generated<boolean>;
	subgraph_stopped: Generated<boolean>;
	subgraph_not_serving: Generated<boolean>;
	replay_done: Generated<boolean>;
	spend_cap: Generated<boolean>;
	key_repeat: Generated<boolean>;
	updated_at: Generated<Date>;
}

export type PushPrefs = Selectable<PushPrefsTable>;

/** A push already sent, keyed by what it was about; debounces repeat signals. */
export interface PushSentTable {
	account_id: string;
	key: string;
	kind: string;
	sent_at: Generated<Date>;
}

/** Mirrored by the CHECK on `cli_device_logins.status`. */
export const CLI_DEVICE_LOGIN_STATUSES = [
	"pending",
	"approved",
	"denied",
	"consumed",
] as const;
export type CliDeviceLoginStatus = (typeof CLI_DEVICE_LOGIN_STATUSES)[number];

/** The product that started a CLI sign-in; null is `sl login`. */
export type CliDeviceProduct = "sentinel";

/** One browser sign-in attempt from `sl login` (or `sentinel login`). Only the
 *  hash of the CLI's device code is stored; the session is opened when the CLI
 *  polls after approval. */
export interface CliDeviceLoginsTable {
	id: Generated<string>;
	device_code_hash: string;
	user_code: string;
	client_name: string;
	product: CliDeviceProduct | null;
	status: Generated<CliDeviceLoginStatus>;
	account_id: string | null;
	key_name: string | null;
	created_at: Generated<Date>;
	expires_at: Date;
	approved_at: Date | null;
	consumed_at: Date | null;
}

export type CliDeviceLogin = Selectable<CliDeviceLoginsTable>;

// --- OAuth for the hosted MCP endpoint ---
//
// Codes and tokens are stored as SHA-256 hashes only. See migration
// `0177_oauth_mcp` and `@secondlayer/platform/db/queries/oauth`.

/** An app that registered itself (RFC 7591). Public clients only: no secret. */
export interface OauthClientsTable {
	id: string;
	/** The app's own claim, validated at registration; shown quoted. */
	name: string;
	redirect_uris: string[];
	created_ip: string | null;
	created_at: Generated<Date>;
	/** Set when it first gets tokens; never-used clients are purged. */
	last_used_at: Date | null;
}

export type OauthRequestStatus = "pending" | "approved" | "denied";

/** One authorize request waiting for (or answered on) the consent page. */
export interface OauthRequestsTable {
	id: string;
	client_id: string;
	redirect_uri: string;
	state: string | null;
	code_challenge: string;
	resource: string;
	status: Generated<OauthRequestStatus>;
	account_id: string | null;
	created_at: Generated<Date>;
	expires_at: Date;
	answered_at: Date | null;
}

/** A one-time authorization code, bound to its client, redirect, PKCE
 *  challenge, resource and account. */
export interface OauthCodesTable {
	code_hash: string;
	client_id: string;
	account_id: string;
	redirect_uri: string;
	code_challenge: string;
	resource: string;
	/** The grant its one use made, so a replay can revoke it. */
	grant_id: string | null;
	created_at: Generated<Date>;
	expires_at: Date;
	used_at: Date | null;
}

/** What a person allowed one app to do: use the hosted MCP as them. */
export interface OauthGrantsTable {
	id: Generated<string>;
	account_id: string;
	client_id: string;
	scope: Generated<string>;
	resource: string;
	created_at: Generated<Date>;
	last_used_at: Date | null;
	revoked_at: Date | null;
}

export type OauthTokenKind = "access" | "refresh";

export interface OauthTokensTable {
	token_hash: string;
	grant_id: string;
	kind: OauthTokenKind;
	created_at: Generated<Date>;
	expires_at: Date;
}

/** A refresh token a rotation replaced: presented again, it revokes the grant. */
export interface OauthRefreshRetiredTable {
	token_hash: string;
	grant_id: string;
	retired_at: Generated<Date>;
}

export type OauthClient = Selectable<OauthClientsTable>;
export type OauthGrant = Selectable<OauthGrantsTable>;

/** Accounts Sentinel's service key may touch: created by Sentinel, or the
 *  owner opted in. */
export interface SentinelAccountsTable {
	account_id: string;
	linked_at: Generated<Date>;
	via: "created" | "consent";
}

export type SentinelAccount = Selectable<SentinelAccountsTable>;

/** An owner-consent request to link an existing account to Sentinel. Only the
 *  sha256 of the emailed token is stored. */
export interface SentinelLinkRequestsTable {
	id: Generated<string>;
	account_id: string;
	token_hash: string;
	requester_ip: string | null;
	created_at: Generated<Date>;
	expires_at: Date;
	confirmed_at: Date | null;
	declined_at: Date | null;
}

export type SentinelLinkRequest = Selectable<SentinelLinkRequestsTable>;

export type AccountBalanceAlerts = Selectable<AccountBalanceAlertsTable>;
export type InsertAccountBalanceAlerts = Insertable<AccountBalanceAlertsTable>;
export type UpdateAccountBalanceAlerts = Updateable<AccountBalanceAlertsTable>;

export type Block = Selectable<BlocksTable>;
export type InsertBlock = Insertable<BlocksTable>;
export type UpdateBlock = Updateable<BlocksTable>;

export type Transaction = Selectable<TransactionsTable>;
export type InsertTransaction = Insertable<TransactionsTable>;
export type UpdateTransaction = Updateable<TransactionsTable>;

export type MempoolTransaction = Selectable<MempoolTransactionsTable>;
export type InsertMempoolTransaction = Insertable<MempoolTransactionsTable>;

export type Event = Selectable<EventsTable>;
export type InsertEvent = Insertable<EventsTable>;
export type UpdateEvent = Updateable<EventsTable>;

export type VmEvent = Selectable<VmEventsTable>;
export type InsertVmEvent = Insertable<VmEventsTable>;
export type UpdateVmEvent = Updateable<VmEventsTable>;
export type StateWrite = Selectable<StateWritesTable>;
export type InsertStateWrite = Insertable<StateWritesTable>;

export type IndexProgress = Selectable<IndexProgressTable>;
export type InsertIndexProgress = Insertable<IndexProgressTable>;
export type UpdateIndexProgress = Updateable<IndexProgressTable>;

export type Subgraph = Selectable<SubgraphsTable>;
export type InsertSubgraph = Insertable<SubgraphsTable>;
export type UpdateSubgraph = Updateable<SubgraphsTable>;

export type Contract = Selectable<ContractsTable>;
export type InsertContract = Insertable<ContractsTable>;
export type UpdateContract = Updateable<ContractsTable>;

export type SubgraphOperation = Selectable<SubgraphOperationsTable>;
export type InsertSubgraphOperation = Insertable<SubgraphOperationsTable>;
export type UpdateSubgraphOperation = Updateable<SubgraphOperationsTable>;

export type ApiKey = Selectable<ApiKeysTable>;
export type InsertApiKey = Insertable<ApiKeysTable>;
export type UpdateApiKey = Updateable<ApiKeysTable>;

export type Account = Selectable<AccountsTable>;
export type InsertAccount = Insertable<AccountsTable>;

export type MagicLink = Selectable<MagicLinksTable>;
export type InsertMagicLink = Insertable<MagicLinksTable>;

export type Session = Selectable<SessionsTable>;
export type InsertSession = Insertable<SessionsTable>;

export type SubgraphHealthSnapshot = Selectable<SubgraphHealthSnapshotsTable>;
export type InsertSubgraphHealthSnapshot =
	Insertable<SubgraphHealthSnapshotsTable>;

export type SubgraphGap = Selectable<SubgraphGapsTable>;
export type InsertSubgraphGap = Insertable<SubgraphGapsTable>;

export type WebhookStatus = "active" | "paused";
export type { WebhookPauseReason };

/** Webhooks react to raw chain events matched directly off the Index/Streams
 *  clock. `chain` is the only kind since migration 0159 removed subgraph-row
 *  webhooks; the column stays as the discriminator. */
export type WebhookKind = "chain";
export type WebhookFormat =
	| "standard-webhooks"
	| "inngest"
	| "trigger"
	| "cloudflare"
	| "cloudevents"
	| "raw";

export interface WebhooksTable {
	id: Generated<string>;
	account_id: string;
	project_id: string | null;
	name: string;
	status: ColumnType<WebhookStatus, WebhookStatus | undefined, WebhookStatus>;
	kind: ColumnType<WebhookKind, WebhookKind | undefined, WebhookKind>;
	/** Chain-trigger filter array (the `SubgraphFilter` shape, JSON). Typed
	 *  loosely here to avoid a shared→subgraphs import cycle; the Zod schema in
	 *  schemas/webhooks.ts owns the shape. */
	triggers: unknown;
	format: ColumnType<WebhookFormat, WebhookFormat | undefined, WebhookFormat>;
	url: string;
	signing_secret_enc: Buffer;
	auth_config: Generated<unknown>;
	max_retries: Generated<number>;
	timeout_ms: Generated<number>;
	concurrency: Generated<number>;
	circuit_failures: Generated<number>;
	circuit_opened_at: Date | null;
	/** Why a paused webhook is paused. Set exactly while `status` is `paused`. */
	pause_reason: WebhookPauseReason | null;
	last_delivery_at: Date | null;
	last_success_at: Date | null;
	last_error: string | null;
	/** Receiver TLS leaf certificate expiry, from the emitter's periodic probe. */
	receiver_cert_expires_at: Date | null;
	receiver_cert_checked_at: Date | null;
	/** Inclusive block range whose matches may be missing from the outbox
	 *  because the webhook was at its pending cap. Null when there is no gap. */
	outbox_gap_from: number | null;
	outbox_gap_to: number | null;
	created_at: Generated<Date>;
	updated_at: Generated<Date>;
}

export type Webhook = Selectable<WebhooksTable>;
export type InsertWebhook = Insertable<WebhooksTable>;
export type UpdateWebhook = Updateable<WebhooksTable>;

export type OutboxStatus = "pending" | "delivered" | "dead";
/** Why a row is dead: retries ran out, or a reorg removed its event. An
 *  orphaned row stays dead; requeueing it would resend an event the chain no
 *  longer contains. */
export type DeadReason = "exhausted" | "orphaned";

export interface WebhookOutboxTable {
	id: Generated<string>;
	webhook_id: string;
	kind: ColumnType<WebhookKind, WebhookKind | undefined, WebhookKind>;
	block_height: number | bigint;
	tx_id: string | null;
	row_pk: unknown;
	event_type: string;
	payload: unknown;
	dedup_key: string;
	attempt: Generated<number>;
	next_attempt_at: Generated<Date>;
	status: ColumnType<OutboxStatus, OutboxStatus | undefined, OutboxStatus>;
	is_replay: Generated<boolean>;
	/** The replay that created this row; null for live rows. */
	replay_id: string | null;
	/** The chain block_time of the matched event/tx. Null for rows written
	 *  before this column existed, and for the settlement scan path (not yet
	 *  wired). Lets `delivered_at - block_time` measure end-to-end webhook
	 *  latency without a join to SOURCE-plane `blocks`. */
	block_time: Date | null;
	delivered_at: Date | null;
	failed_at: Date | null;
	locked_by: string | null;
	locked_until: Date | null;
	/** Set when a reorg marks an in-flight row `dead` instead of retrying it
	 *  into an orphaned fork. Null otherwise — delivery failures track their
	 *  history on `webhooks.last_error`, not per-row. */
	last_error: string | null;
	/** Set exactly while `status` is `dead`. */
	dead_reason: DeadReason | null;
	/** Hash of the block a chain apply row was emitted for. Null on rows
	 *  written before the column existed (the payload carries it too). */
	block_hash: string | null;
	/** Set when a reorg rollback recalled this delivered apply row, so a
	 *  later rollback for the same reorg skips it. */
	rolled_back_at: Date | null;
	created_at: Generated<Date>;
}

/** Mirrored by the CHECK on `webhook_replays.status`. */
export const WEBHOOK_REPLAY_STATUSES = [
	"scanning",
	"running",
	"done",
	"failed",
] as const;
export type WebhookReplayStatus = (typeof WEBHOOK_REPLAY_STATUSES)[number];

export interface WebhookReplaysTable {
	id: string;
	webhook_id: string;
	from_block: number | bigint;
	to_block: number | bigint;
	status: WebhookReplayStatus;
	scanned_count: Generated<number>;
	enqueued_count: Generated<number>;
	total: number | null;
	delivered: number | null;
	gave_up: number | null;
	error: string | null;
	started_at: Generated<Date>;
	finished_at: Date | null;
}
export type WebhookReplay = Selectable<WebhookReplaysTable>;

/** `replay_id` is optional on the row type so hand-built rows (the test
 *  delivery, fixtures) need not carry it; reads still return it. */
export type WebhookOutbox = Omit<
	Selectable<WebhookOutboxTable>,
	"replay_id"
> & {
	replay_id?: string | null;
};
export type InsertWebhookOutbox = Insertable<WebhookOutboxTable>;
export type UpdateWebhookOutbox = Updateable<WebhookOutboxTable>;

export interface WebhookDeliveriesTable {
	id: Generated<string>;
	/** Nullable after migration 0077 — outbox row may be cleaned up while
	 *  delivery telemetry is retained. */
	outbox_id: string | null;
	webhook_id: string;
	attempt: number;
	status_code: number | null;
	response_headers: unknown | null;
	response_body: string | null;
	error_message: string | null;
	duration_ms: number | null;
	dispatched_at: Generated<Date>;
	/** The delivered event, copied from its outbox row at dispatch so it
	 *  outlives the outbox's 7-day retention. Null for test deliveries. */
	tx_id: string | null;
	block_height: number | bigint | null;
	block_time: Date | null;
	event_index: number | null;
}

/** Attempts per UTC hour, counted by a trigger on `webhook_deliveries`. */
export interface WebhookDeliveryHoursTable {
	webhook_id: string;
	hour: Date;
	/** 2xx attempts. */
	delivered: Generated<number>;
	/** Every other attempt. */
	failed: Generated<number>;
}

export type WebhookDelivery = Selectable<WebhookDeliveriesTable>;
export type InsertWebhookDelivery = Insertable<WebhookDeliveriesTable>;

/** Single-row (id always TRUE) high-water mark for the chain-trigger evaluator.
 *  One loop serves all chain webhooks, so the cursor is global. */
export interface TriggerEvaluatorStateTable {
	id: Generated<boolean>;
	last_processed_block: ColumnType<
		bigint,
		bigint | number | undefined,
		bigint | number
	>;
	/** Watermark for the async sBTC settlement-confirmed webhook scan; null until
	 *  the evaluator fast-forwards it on first run. */
	last_settlement_scan_at: ColumnType<
		Date | null,
		Date | null | undefined,
		Date | null
	>;
	/** `sbtc_settlements.seq` watermark. Null until the first settlement row is
	 *  scanned; `last_settlement_scan_at` is the forward-only floor until then. */
	last_settlement_scan_seq: ColumnType<
		bigint | null,
		bigint | number | null | undefined,
		bigint | number | null
	>;
	/** Counts reorg rewinds. The evaluator checks it under the row lock in the
	 *  transaction that emits a batch and advances the cursor, so a reorg that
	 *  lands mid-tick rolls the batch back. */
	reorg_generation: ColumnType<
		bigint,
		bigint | number | undefined,
		bigint | number
	>;
	/** Streams cursor (`<block_height>:<event_index>`) for the Bitcoin (Runes)
	 *  chain-trigger evaluator (plan 060) — a separate clock from
	 *  `last_processed_block` (Stacks). Null until the evaluator fast-forwards
	 *  it to the Bitcoin Streams tip on first run. */
	bitcoin_last_cursor: ColumnType<
		string | null,
		string | null | undefined,
		string | null
	>;
	updated_at: Generated<Date>;
}

export type TriggerEvaluatorState = Selectable<TriggerEvaluatorStateTable>;

/** A public waitlist page: what it is for and whether it takes signups. */
export interface WaitlistsTable {
	slug: string;
	title: string;
	description: string;
	url: string;
	opened_at: Generated<Date>;
	/** Null while the list is open. */
	closed_at: Date | null;
}

/**
 * One signup per (list, contact, token). `answers` holds the list's own
 * questions, validated per list by the API before insert.
 */
export interface WaitlistSignupsTable {
	id: Generated<string>;
	list: string;
	contact: string;
	answers: Record<string, unknown>;
	created_at: Generated<Date>;
}

/**
 * A "Talk to us" message. Stored before the operator is emailed;
 * `notified_at` stays null until the email goes out.
 */
export interface ContactRequestsTable {
	id: Generated<string>;
	name: string;
	email: string;
	company: string | null;
	volume: "lt10m" | "10m-100m" | "100m-1b" | "gt1b" | "unsure" | null;
	message: string;
	source_page: string | null;
	account_id: string | null;
	/** Hex sha256 of the client IP, never the address. */
	ip_hash: string | null;
	notified_at: Date | null;
	created_at: Generated<Date>;
}

/** Mirrored by the CHECK on `update_subscribers.status`. */
export const UPDATE_SUBSCRIBER_STATUSES = [
	"pending",
	"confirmed",
	"unsubscribed",
] as const;
export type UpdateSubscriberStatus =
	(typeof UPDATE_SUBSCRIBER_STATUSES)[number];

/**
 * A member of the email updates list. `pending` until the emailed link is
 * confirmed (`confirm_sent_at` starts the 7-day window), `confirmed` while
 * subscribed, `unsubscribed` after an opt-out. `token` is the secret in
 * confirm and unsubscribe links.
 */
export interface UpdateSubscribersTable {
	id: Generated<string>;
	email: string;
	status: Generated<UpdateSubscriberStatus>;
	token: string;
	source_page: string | null;
	/** Hex sha256 of the client IP, never the address. */
	ip_hash: string | null;
	confirm_sent_at: Date | null;
	confirmed_at: Date | null;
	unsubscribed_at: Date | null;
	created_at: Generated<Date>;
}

/** One broadcast (`send_key`) delivered to one subscriber. */
export interface UpdateSendsTable {
	send_key: string;
	subscriber_id: string;
	sent_at: Generated<Date>;
}

/**
 * 24h hosted record of a failed API request, keyed by `request_id` and
 * scoped to the account that made it. `query` is redacted before insert.
 */
export interface ApiFailedRequestsTable {
	request_id: string;
	account_id: string;
	method: string;
	path: string;
	status: number;
	code: string;
	message: Generated<string>;
	query: Record<string, unknown>;
	origin: string | null;
	/** Revoked account key the request presented (`KEY_REVOKED` only). */
	api_key_id: string | null;
	created_at: Generated<Date>;
}

export type ApiFailedRequest = Selectable<ApiFailedRequestsTable>;
export type InsertApiFailedRequest = Insertable<ApiFailedRequestsTable>;

/**
 * 7-day hosted log of account-attributed Index/Streams reads. Query values
 * are stored only as hashes; never bodies, headers or tokens.
 */
export interface ApiRequestLogTable {
	id: Generated<string>;
	request_id: string | null;
	account_id: string;
	api_key_id: string | null;
	method: string;
	path: string;
	path_template: string;
	params_hash: string | null;
	cursor_hash: string | null;
	page_size: number | null;
	rows: number | null;
	status: number;
	duration_ms: number;
	created_at: Generated<Date>;
}

export type ApiRequestLogRow = Selectable<ApiRequestLogTable>;
export type InsertApiRequestLogRow = Insertable<ApiRequestLogTable>;

/** Mirrored by the CHECK on `feedback_tickets.status`. */
export const FEEDBACK_TICKET_STATUSES = ["new", "classified"] as const;
export type FeedbackTicketStatus = (typeof FEEDBACK_TICKET_STATUSES)[number];

/**
 * Hosted problem report. `attempted` is the server's own copy of the failed
 * request (never caller-supplied); `status` starts `new` until classified.
 */
export interface FeedbackTicketsTable {
	id: Generated<string>;
	account_id: string;
	idempotency_key: string | null;
	request_id: string | null;
	intent: string;
	/** Any JSON value the caller sent: a sentence or a shape. */
	expected: unknown;
	kind_hint: string | null;
	evidence: Record<string, unknown> | null;
	attempted: Record<string, unknown> | null;
	origin: string;
	status: Generated<FeedbackTicketStatus>;
	route: string | null;
	classification: Record<string, unknown> | null;
	classified_at: Date | null;
	created_at: Generated<Date>;
}

export type FeedbackTicket = Selectable<FeedbackTicketsTable>;
export type InsertFeedbackTicket = Insertable<FeedbackTicketsTable>;

export type Waitlist = Selectable<WaitlistsTable>;
export type WaitlistSignup = Selectable<WaitlistSignupsTable>;
export type InsertWaitlistSignup = Insertable<WaitlistSignupsTable>;

export type ContactRequest = Selectable<ContactRequestsTable>;
export type InsertContactRequest = Insertable<ContactRequestsTable>;

export type UpdateSubscriber = Selectable<UpdateSubscribersTable>;
export type InsertUpdateSubscriber = Insertable<UpdateSubscribersTable>;
