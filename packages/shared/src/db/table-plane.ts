import type { Database } from "./types.ts";

export type DbPlane = "source" | "target" | "both";

/**
 * Canonical table → DB-plane mapping for the source/target split.
 *
 * SOURCE = chain + decoded (the `postgres` instance); TARGET = control plane
 * (the `postgres-platform` instance). `both` = present/used on both planes
 * (`service_heartbeats`: the indexer writes its row on SOURCE, the
 * subgraph-processor writes its row on TARGET).
 *
 * `satisfies Record<keyof Database, DbPlane>` makes adding a table to `Database`
 * without classifying it here a COMPILE error. This is the single source of
 * truth for the split — `docs/ops/SCHEMA_SPLIT.md` and the cutover script's
 * `CONTROL_TABLES` mirror the `target` set (guarded by `table-plane.test.ts`).
 * Use it to decide which migration helper a table's DDL belongs in
 * (`onControlPlane` for `target`, `onChainPlane` for `source`).
 *
 * Note: `kysely_migration` / `kysely_migration_lock` are kysely-managed (not in
 * `Database`) and exist on both — they are intentionally not listed here.
 */
export const TABLE_TO_DB = {
	blocks: "source",
	transactions: "source",
	events: "source",
	vm_events: "source",
	state_writes: "source",
	transactions_archive: "source",
	events_archive: "source",
	vm_events_archive: "source",
	state_writes_archive: "source",
	dead_letter_events: "source",
	mempool_transactions: "source",
	index_progress: "source",
	contracts: "source",
	chain_reorgs: "source",
	// Chain-derived read memo — keyed on index_block_hash, lives with the
	// blocks it pins to.
	chain_read_cache: "source",
	events_total_baseline: "source",
	contract_state_coverage: "source",
	// Staged fork contenders — raw chain data, resolved during ingest.
	pending_fork_blocks: "source",
	// Exact observer callback receipts — the replay authority sits with chain data.
	observer_journal: "source",
	observer_journal_cold_ranges: "source",
	// Declared scope — belongs with the chain whose start it declares.
	sync_scopes: "source",
	// Coverage kernel — attests the chain it sits next to.
	stage_registry: "source",
	stage_failures: "source",
	decoded_events: "source",
	decoder_checkpoints: "source",
	pox5_events: "source",
	pox5_cycles: "source",
	pox5_cycle_signers: "source",
	burn_block_rewards: "source",
	burn_block_reward_slots: "source",
	sbtc_events: "source",
	sbtc_settlements: "source",
	bns_name_events: "source",
	bns_namespace_events: "source",
	bns_marketplace_events: "source",
	bns_names: "source",
	bns_namespaces: "source",
	instances: "target",
	accounts: "target",
	api_keys: "target",
	sessions: "target",
	magic_links: "target",
	cli_device_logins: "target",
	oauth_clients: "target",
	oauth_requests: "target",
	oauth_codes: "target",
	oauth_grants: "target",
	oauth_tokens: "target",
	oauth_refresh_retired: "target",
	account_spend_caps: "target",
	processed_stripe_events: "target",
	webhooks: "target",
	webhook_outbox: "target",
	webhook_deliveries: "target",
	webhook_delivery_hours: "target",
	webhook_replays: "target",
	trigger_evaluator_state: "target",
	subgraphs: "target",
	subgraph_operations: "target",
	subgraph_health_snapshots: "target",
	subgraph_gaps: "target",
	subgraph_violations: "target",
	subgraph_error_groups: "target",
	subgraph_processing_stats: "target",
	account_credits: "target",
	usage_ledger: "target",
	usage_monthly_totals: "target",
	account_balance_alerts: "target",
	hosted_stack_state: "target",
	webhook_incident_alerts: "target",
	sentinel_accounts: "target",
	sentinel_link_requests: "target",
	waitlists: "target",
	waitlist_signups: "target",
	contact_requests: "target",
	update_subscribers: "target",
	update_sends: "target",
	api_failed_requests: "target",
	api_request_log: "target",
	insights: "target",
	insight_mutes: "target",
	feedback_tickets: "target",
	push_subscriptions: "target",
	push_prefs: "target",
	push_sent: "target",
	service_heartbeats: "both",
} as const satisfies Record<keyof Database, DbPlane>;

/** Table names present on the SOURCE (chain + decoded) database plane. */
export type SourceTableName = {
	[K in keyof typeof TABLE_TO_DB]: (typeof TABLE_TO_DB)[K] extends
		| "source"
		| "both"
		? K
		: never;
}[keyof typeof TABLE_TO_DB];

/** Table names present on the TARGET (control) database plane. */
export type TargetTableName = {
	[K in keyof typeof TABLE_TO_DB]: (typeof TABLE_TO_DB)[K] extends
		| "target"
		| "both"
		? K
		: never;
}[keyof typeof TABLE_TO_DB];

/** Subset of `Database` tables hosted on the SOURCE (chain) plane. */
export type SourceDatabase = Pick<Database, SourceTableName>;

/** Subset of `Database` tables hosted on the TARGET (control) plane. */
export type TargetDatabase = Pick<Database, TargetTableName>;
