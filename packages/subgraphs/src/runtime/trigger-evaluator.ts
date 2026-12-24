import type {
	ChainApplyEnvelope,
	SbtcDepositEvent,
	SbtcWithdrawalEvent,
	SbtcWithdrawalSweptConfirmedEvent,
} from "@secondlayer/shared";
import { normalizeBtcTxid } from "@secondlayer/shared";
import type {
	Database,
	InsertWebhookOutbox,
	SbtcEventTopic,
	Webhook,
} from "@secondlayer/shared/db";
import type { ChainTrigger } from "@secondlayer/shared/schemas/webhooks";
import { type Kysely, sql } from "kysely";
import type { SubgraphFilter } from "../types.ts";
import type { BlockData } from "./batch-loader.ts";
import { indexEventTypesForFilterTypes } from "./block-source.ts";
import {
	type ChainDataReader,
	type SbtcEventRow,
	type SettlementScanRow,
	chainDataReader,
	databaseChainDataReader,
} from "./chain-data-reader.ts";
import { decoderNamesForIndexEventTypes } from "./decoder-bound.ts";
import {
	type MatchedTx,
	type TraitContracts,
	matchSources,
} from "./source-matcher.ts";

const TX_LEVEL_TRIGGER_TYPES = new Set(["contract_call", "contract_deploy"]);

/**
 * `BlockData.block.timestamp` → the `webhook_outbox.block_time` the emitters
 * below stamp on a row. Unix seconds on every real block source
 * (`PostgresBlockSource` reads it off `blocks`; `PublicApiBlockSource`
 * reconstructs it from the Index API's `block_time`). Undefined/NaN/non-
 * positive (a test's minimal block fixture, or the 0-timestamp bulk-import
 * artifact `decode/health.ts` also guards against) means "unknown" — leave
 * `block_time` null rather than writing an Invalid Date or a 1970 sentinel.
 */
export function blockTimeOf(block: { timestamp: number }): Date | undefined {
	return Number.isFinite(block.timestamp) && block.timestamp > 0
		? new Date(block.timestamp * 1000)
		: undefined;
}

/** Fired on a Bitcoin confirmation, async to Stacks blocks — handled by the
 *  scan-based `emitSbtcSettlementOutbox`, NOT the per-block path. Listed in
 *  SBTC_TRIGGER_TYPES so the per-block matcher skips it, but deliberately absent
 *  from SBTC_TRIGGER_TO_TOPIC (it has no `sbtc_events` topic). */
const SETTLEMENT_TRIGGER_TYPE = "sbtc_withdrawal_swept_confirmed";

/**
 * sBTC trigger types — matched via the `sbtc_events` table, NOT via
 * `decoded_events`. Excluded from the chain-event sources map so the
 * `matchSources` engine never sees them; `emitSbtcOutbox` handles them
 * with a dedicated query + match loop.
 */
const SBTC_TRIGGER_TYPES = new Set([
	"sbtc_deposit",
	"sbtc_withdrawal_create",
	"sbtc_withdrawal_accept",
	"sbtc_withdrawal_reject",
	SETTLEMENT_TRIGGER_TYPE,
]);

function isSbtcTriggerType(type: string): boolean {
	return SBTC_TRIGGER_TYPES.has(type);
}

const SBTC_TRIGGER_TO_TOPIC: Record<string, SbtcEventTopic> = {
	sbtc_deposit: "completed-deposit",
	sbtc_withdrawal_create: "withdrawal-create",
	sbtc_withdrawal_accept: "withdrawal-accept",
	sbtc_withdrawal_reject: "withdrawal-reject",
};

/**
 * Pure matching core for direct chain-level webhooks. A single evaluator
 * loop serves ALL chain webhooks: it reads canonical blocks off the public
 * Index/Streams clock (via `PublicApiBlockSource`), runs the same
 * `matchSources` engine the subgraph runtime uses, and routes matches back to
 * the originating webhook. Everything here is pure/sync (DB only for trait
 * resolution) so it's trivially testable.
 *
 * Source keys are `"{webhookId}#{triggerIndex}"` — `matchSources` echoes
 * the key as `MatchedTx.sourceName`, letting the emitter recover which
 * webhook (and which trigger) matched. `keyMeta` carries the readable
 * trigger type for the outbox `event_type` / payload.
 */

export interface TriggerKeyMeta {
	webhookId: string;
	triggerIndex: number;
	triggerType: ChainTrigger["type"];
}

export interface ChainSourcesMap {
	sources: Record<string, SubgraphFilter>;
	keyMeta: Map<string, TriggerKeyMeta>;
}

function sourceKey(webhookId: string, triggerIndex: number): string {
	return `${webhookId}#${triggerIndex}`;
}

function toAmount(v: string | number | undefined): bigint | undefined {
	return v === undefined ? undefined : BigInt(v);
}

/**
 * Convert a stored `ChainTrigger` (JSON; amounts as string/number) to the
 * runtime `SubgraphFilter` the matcher expects (amounts as bigint). Field names
 * are identical across the two shapes, so this is a copy plus amount coercion.
 */
export function chainTriggerToFilter(trigger: ChainTrigger): SubgraphFilter {
	const t = trigger as ChainTrigger & {
		minAmount?: string | number;
		maxAmount?: string | number;
	};
	const filter = { ...trigger } as Record<string, unknown>;
	const minAmount = toAmount(t.minAmount);
	const maxAmount = toAmount(t.maxAmount);
	if (minAmount !== undefined) filter.minAmount = minAmount;
	if (maxAmount !== undefined) filter.maxAmount = maxAmount;
	return filter as unknown as SubgraphFilter;
}

/** The two fields the matcher reads off a webhook row. */
export type TriggerOwner = Pick<Webhook, "id" | "triggers">;

function triggersOf(sub: TriggerOwner): ChainTrigger[] {
	return (sub.triggers ?? []) as ChainTrigger[];
}

/** Build the `matchSources` input from every active chain webhook. */
export function buildSourcesMap(chainSubs: TriggerOwner[]): ChainSourcesMap {
	const sources: Record<string, SubgraphFilter> = {};
	const keyMeta = new Map<string, TriggerKeyMeta>();
	for (const sub of chainSubs) {
		triggersOf(sub).forEach((trigger, triggerIndex) => {
			if (isSbtcTriggerType(trigger.type)) return;
			const key = sourceKey(sub.id, triggerIndex);
			sources[key] = chainTriggerToFilter(trigger);
			keyMeta.set(key, {
				webhookId: sub.id,
				triggerIndex,
				triggerType: trigger.type,
			});
		});
	}
	return { sources, keyMeta };
}

/** The Index event types the loader must fetch to satisfy all chain triggers. */
export function referencedEventTypes(chainSubs: TriggerOwner[]): string[] {
	const filterTypes = new Set<string>();
	for (const sub of chainSubs) {
		for (const trigger of triggersOf(sub)) {
			if (!isSbtcTriggerType(trigger.type)) filterTypes.add(trigger.type);
		}
	}
	return indexEventTypesForFilterTypes([...filterTypes]);
}

const SBTC_DECODER_NAME = "decode.sbtc.v1";

/** Decoder checkpoint names feeding the event types these chain subs read. */
export function referencedDecoderNames(chainSubs: TriggerOwner[]): string[] {
	const names = decoderNamesForIndexEventTypes(referencedEventTypes(chainSubs));
	const readsSbtcEvents = chainSubs.some((sub) =>
		triggersOf(sub).some((t) => t.type in SBTC_TRIGGER_TO_TOPIC),
	);
	return readsSbtcEvents ? [...names, SBTC_DECODER_NAME] : names;
}

/**
 * True when some active chain webhook has a tx-level trigger
 * (contract_call/contract_deploy) — the only trigger types whose match needs
 * a REAL transaction (`function_args`, `raw_result`, etc., read in
 * `emitChainOutbox`'s TX_LEVEL branch below). Every other trigger type matches
 * off decoded events, which the block source can synthesize a minimal tx for
 * from joined event context instead of fetching every transaction in the
 * range. Mirrors `needsTransactionData` in block-source.ts for subgraphs —
 * same rule, chain-webhook triggers instead of subgraph source filters.
 */
export function chainSubsNeedTransactions(chainSubs: TriggerOwner[]): boolean {
	return chainSubs.some((sub) =>
		triggersOf(sub).some((trigger) => TX_LEVEL_TRIGGER_TYPES.has(trigger.type)),
	);
}

/** Distinct traits referenced across all chain triggers. */
export function referencedTraits(chainSubs: TriggerOwner[]): string[] {
	const traits = new Set<string>();
	for (const sub of chainSubs) {
		for (const trigger of triggersOf(sub)) {
			const trait = (trigger as { trait?: string }).trait;
			if (trait) traits.add(trait);
		}
	}
	return [...traits];
}

function readerFor(opts?: {
	sourceDb?: Kysely<Database>;
	reader?: ChainDataReader;
}): ChainDataReader {
	if (opts?.reader) return opts.reader;
	if (opts?.sourceDb) return databaseChainDataReader(opts.sourceDb);
	return chainDataReader();
}

/**
 * Resolve each referenced trait to its conforming contract-id set as of
 * `asOfBlock`, from the contract registry (`CONTRACT_REGISTRY_ENABLED` populates
 * it). Empty map when no trigger is trait-scoped → no reads. Membership only
 * grows, so the evaluator resolves this once per batch, not per block.
 *
 * `contracts` is a SOURCE-plane table; the evaluator/replay run on the TARGET
 * handle (an empty same-named copy exists there post-split), so this never
 * reads `db` — see `ChainDataReader`.
 */
export async function buildTraitContracts(
	chainSubs: TriggerOwner[],
	asOfBlock: number,
	opts?: { sourceDb?: Kysely<Database>; reader?: ChainDataReader },
): Promise<TraitContracts> {
	const traits = referencedTraits(chainSubs);
	if (traits.length === 0) return new Map();
	const reader = readerFor(opts);
	const resolved: TraitContracts = new Map();
	for (const trait of traits) {
		const ids = await reader.traitContractIds(trait, asOfBlock);
		resolved.set(trait, new Set(ids));
	}
	return resolved;
}

/** Run the matcher for one block. Thin wrapper for symmetry/testability. */
export function evaluateBlock(
	block: BlockData,
	sources: Record<string, SubgraphFilter>,
	traitContracts: TraitContracts,
): MatchedTx[] {
	return matchSources(
		sources,
		block.txs,
		block.events,
		traitContracts,
		new Map(),
		block.vmEvents ?? [],
	);
}

/**
 * Stable dedup identity for a chain delivery — (webhook, tx, event,
 * block_hash). A tx-level match (contract_call/deploy) has no event, so
 * `eventIndex = -1`. `block_hash` is included so a tx that survives a reorg
 * (same tx_id, NEW canonical block) re-delivers an `apply` after its rollback,
 * instead of being suppressed forever; re-processing the SAME canonical block is
 * still idempotent (same hash → same key).
 */
function chainDedupKey(
	webhookId: string,
	txId: string,
	eventIndex: number,
	blockHash: string,
	replayId?: string,
	clock: DeliveryClock = "classic",
): string {
	// vm rows are keyed by ordinal — a second clock. Namespace them so
	// a print at event_index N and a map_set at ordinal N in the same
	// tx are two deliveries, not one suppressed by the dedup constraint.
	// Classic keys are byte-identical to before (existing rows stay idempotent).
	const ordinal = clock === "vm" ? `vm:${eventIndex}` : `${eventIndex}`;
	const base = `chain:${webhookId}:${txId}:${ordinal}:${blockHash}`;
	// Replay keys are namespaced so a re-delivery doesn't collide with the
	// already-emitted live apply row (whose outbox entry may be long gone), while
	// re-running the SAME replay range stays idempotent (same replayId → same key).
	return replayId ? `replay:${replayId}:${base}` : base;
}

type DeliveryClock = "classic" | "vm";

const VM_TRIGGER_TYPES = new Set<string>([
	"nested_contract_call",
	"var_set",
	"map_set",
	"map_insert",
	"map_delete",
]);

function clockFor(triggerType: string): DeliveryClock {
	return VM_TRIGGER_TYPES.has(triggerType) ? "vm" : "classic";
}

function applyRow(
	meta: TriggerKeyMeta,
	blockHeight: number,
	blockHash: string,
	txId: string,
	eventIndex: number,
	event: Record<string, unknown>,
	replayId?: string,
	blockTime?: Date,
): InsertWebhookOutbox {
	const clock = clockFor(meta.triggerType);
	const payload: ChainApplyEnvelope = {
		action: "apply",
		block_hash: blockHash,
		block_height: blockHeight,
		block_time: blockTime ? blockTime.toISOString() : null,
		tx_id: txId,
		canonical: true,
		trigger: meta.triggerType,
		event,
	};
	return {
		webhook_id: meta.webhookId,
		kind: "chain",
		block_height: blockHeight,
		block_hash: blockHash,
		tx_id: txId,
		row_pk:
			clock === "vm"
				? { tx_id: txId, event_index: eventIndex, clock }
				: { tx_id: txId, event_index: eventIndex },
		event_type: `chain.${meta.triggerType}.apply`,
		payload,
		dedup_key: chainDedupKey(
			meta.webhookId,
			txId,
			eventIndex,
			blockHash,
			replayId,
			clock,
		),
		...(replayId ? { is_replay: true, replay_id: replayId } : {}),
		...(blockTime ? { block_time: blockTime } : {}),
	};
}

/**
 * Turn one block's matches into `webhook_outbox` rows (apply envelope). For
 * tx-level triggers (contract_call/deploy) we emit ONE row per matched tx
 * (`event_index = -1`); for event-level triggers, one row per matched event.
 * The `(webhook_id, dedup_key)` unique constraint makes re-processing a
 * block idempotent, so the emitter never double-delivers. Returns rows written.
 */
export function chainApplyRows(
	matches: MatchedTx[],
	keyMeta: Map<string, TriggerKeyMeta>,
	blockHeight: number,
	blockHash: string,
	blockTime?: Date,
	opts?: { replayId?: string },
): InsertWebhookOutbox[] {
	const replayId = opts?.replayId;
	const rows: InsertWebhookOutbox[] = [];
	for (const match of matches) {
		const meta = keyMeta.get(match.sourceName);
		if (!meta) continue;
		const txId = match.tx.tx_id;
		if (TX_LEVEL_TRIGGER_TYPES.has(meta.triggerType)) {
			rows.push(
				applyRow(
					meta,
					blockHeight,
					blockHash,
					txId,
					-1,
					{
						tx_id: txId,
						type: match.tx.type,
						sender: match.tx.sender,
						status: match.tx.status,
						contract_id: match.tx.contract_id ?? null,
						function_name: match.tx.function_name ?? null,
						function_args: match.tx.function_args ?? null,
						result_hex: match.tx.raw_result ?? null,
					},
					replayId,
					blockTime,
				),
			);
		} else {
			for (const event of match.events) {
				rows.push(
					applyRow(
						meta,
						blockHeight,
						blockHash,
						txId,
						event.event_index,
						{
							tx_id: txId,
							type: event.type,
							event_index: event.event_index,
							data: event.data,
						},
						replayId,
						blockTime,
					),
				);
			}
		}
	}
	return rows;
}

export const WEBHOOK_MAX_PENDING_OUTBOX_DEFAULT = 50_000;

export function webhookMaxPendingOutbox(): number {
	const raw = process.env.WEBHOOK_MAX_PENDING_OUTBOX;
	if (raw === undefined) return WEBHOOK_MAX_PENDING_OUTBOX_DEFAULT;
	const parsed = Number.parseInt(raw, 10);
	return Number.isFinite(parsed) && parsed > 0
		? parsed
		: WEBHOOK_MAX_PENDING_OUTBOX_DEFAULT;
}

/** Thrown when a replay would push a webhook's pending outbox past its cap. */
export class WebhookOutboxCapError extends Error {
	constructor(
		readonly webhookId: string,
		readonly pending: number,
		readonly cap: number,
	) {
		super(`webhook pending outbox reached cap (${cap})`);
		this.name = "WebhookOutboxCapError";
	}
}

/** Webhooks whose pending outbox rows are at or above `cap`. The count per
 *  webhook stops at `cap` rows, so it stays cheap on a deep backlog. */
export async function findCappedWebhookIds(
	db: Kysely<Database>,
	webhookIds: string[],
	cap: number = webhookMaxPendingOutbox(),
): Promise<Set<string>> {
	if (webhookIds.length === 0) return new Set();
	const idList = sql.join(webhookIds.map((id) => sql`${id}::uuid`));
	const { rows } = await sql<{ webhook_id: string }>`
		SELECT w.id AS webhook_id
		FROM webhooks w
		WHERE w.id IN (${idList})
			AND (
				SELECT count(*) FROM (
					SELECT 1 FROM webhook_outbox o
					WHERE o.webhook_id = w.id AND o.status = 'pending'
					LIMIT ${sql.lit(cap)}
				) capped
			) >= ${sql.lit(cap)}
	`.execute(db);
	return new Set(rows.map((r) => r.webhook_id));
}

/** Pending outbox rows for one webhook, counted up to `cap`. */
export async function pendingOutboxCountCapped(
	db: Kysely<Database>,
	webhookId: string,
	cap: number = webhookMaxPendingOutbox(),
): Promise<number> {
	const { rows } = await sql<{ n: string }>`
		SELECT count(*) AS n FROM (
			SELECT 1 FROM webhook_outbox
			WHERE webhook_id = ${webhookId}::uuid AND status = 'pending'
			LIMIT ${sql.lit(cap)}
		) capped
	`.execute(db);
	return Number(rows[0]?.n ?? 0);
}

/** Pending outbox rows per webhook, each counted up to `cap`. */
export async function pendingOutboxCounts(
	db: Kysely<Database>,
	webhookIds: string[],
	cap: number = webhookMaxPendingOutbox(),
): Promise<Map<string, number>> {
	const counts = new Map<string, number>();
	if (webhookIds.length === 0) return counts;
	const idList = sql.join(webhookIds.map((id) => sql`${id}::uuid`));
	const { rows } = await sql<{ webhook_id: string; n: string }>`
		SELECT w.id AS webhook_id, (
			SELECT count(*) FROM (
				SELECT 1 FROM webhook_outbox o
				WHERE o.webhook_id = w.id AND o.status = 'pending'
				LIMIT ${sql.lit(cap)}
			) capped
		) AS n
		FROM webhooks w
		WHERE w.id IN (${idList})
	`.execute(db);
	for (const row of rows) counts.set(row.webhook_id, Number(row.n));
	return counts;
}

/** Widens each webhook's recorded outbox gap to cover `first`..`last`. */
export async function widenOutboxGap(
	db: Kysely<Database>,
	webhookIds: string[],
	first: number,
	last: number,
): Promise<void> {
	if (webhookIds.length === 0) return;
	const idList = sql.join(webhookIds.map((id) => sql`${id}::uuid`));
	await sql`
		UPDATE webhooks
		SET outbox_gap_from = LEAST(COALESCE(outbox_gap_from, ${first}::bigint), ${first}::bigint),
			outbox_gap_to = GREATEST(COALESCE(outbox_gap_to, ${last}::bigint), ${last}::bigint)
		WHERE id IN (${idList})
	`.execute(db);
}

export interface OutboxGap {
	id: string;
	from: number;
	to: number;
}

/** Recorded outbox gaps among the given webhooks. */
export async function listOutboxGaps(
	db: Kysely<Database>,
	webhookIds: string[],
): Promise<OutboxGap[]> {
	if (webhookIds.length === 0) return [];
	const rows = await db
		.selectFrom("webhooks")
		.select(["id", "outbox_gap_from", "outbox_gap_to"])
		.where("id", "in", webhookIds)
		.where("outbox_gap_from", "is not", null)
		.where("outbox_gap_to", "is not", null)
		.execute();
	return rows.map((row) => ({
		id: row.id,
		from: Number(row.outbox_gap_from),
		to: Number(row.outbox_gap_to),
	}));
}

/** Keeps each webhook's rows within its remaining budget, decrementing the
 *  budget in place. Webhooks absent from the map are unbounded. */
export function capRowsPerWebhook(
	rows: InsertWebhookOutbox[],
	remainingByWebhook: Map<string, number>,
): InsertWebhookOutbox[] {
	return rows.filter((row) => {
		const remaining = remainingByWebhook.get(row.webhook_id);
		if (remaining === undefined) return true;
		if (remaining <= 0) return false;
		remainingByWebhook.set(row.webhook_id, remaining - 1);
		return true;
	});
}

export const OUTBOX_INSERT_CHUNK_SIZE = 500;

export async function insertOutboxRows(
	db: Kysely<Database>,
	rows: InsertWebhookOutbox[],
	chunkSize: number = OUTBOX_INSERT_CHUNK_SIZE,
): Promise<number> {
	if (rows.length === 0) return 0;
	let inserted = 0;
	for (let i = 0; i < rows.length; i += chunkSize) {
		const chunk = rows.slice(i, i + chunkSize);
		const result = await db
			.insertInto("webhook_outbox")
			.values(chunk)
			.onConflict((oc) => oc.columns(["webhook_id", "dedup_key"]).doNothing())
			.executeTakeFirst();
		inserted += Number(result.numInsertedOrUpdatedRows ?? 0);
	}
	return inserted;
}

export async function emitChainOutbox(
	db: Kysely<Database>,
	matches: MatchedTx[],
	keyMeta: Map<string, TriggerKeyMeta>,
	blockHeight: number,
	blockHash: string,
	blockTime?: Date,
	opts?: { replayId?: string; budget?: Map<string, number> },
): Promise<number> {
	const built = chainApplyRows(
		matches,
		keyMeta,
		blockHeight,
		blockHash,
		blockTime,
		opts,
	);
	const rows = opts?.budget ? capRowsPerWebhook(built, opts.budget) : built;
	// Net-inserted (not built) so callers count genuinely new deliveries — a
	// re-processed block or a re-run replay returns 0.
	return insertOutboxRows(db, rows);
}

function sbtcSubsOf<T extends TriggerOwner>(chainSubs: T[]): T[] {
	return chainSubs.filter((sub) =>
		triggersOf(sub).some((t) => isSbtcTriggerType(t.type)),
	);
}

function sbtcTopicsOf(sbtcSubs: TriggerOwner[]): SbtcEventTopic[] {
	const topics = new Set<SbtcEventTopic>();
	for (const sub of sbtcSubs) {
		for (const trigger of triggersOf(sub)) {
			const topic = SBTC_TRIGGER_TO_TOPIC[trigger.type];
			if (topic) topics.add(topic);
		}
	}
	return [...topics];
}

/**
 * The sBTC rows every active sBTC trigger could match over [from, to], grouped
 * by height: one read per batch, not per block. Empty (no read) when no
 * webhook has an sBTC block trigger. Throws on a read failure so the caller
 * stops with its cursor before the batch instead of skipping deliveries.
 */
export async function loadSbtcEventsForRange(
	chainSubs: TriggerOwner[],
	fromHeight: number,
	toHeight: number,
	opts?: { sourceDb?: Kysely<Database>; reader?: ChainDataReader },
): Promise<Map<number, SbtcEventRow[]>> {
	const byHeight = new Map<number, SbtcEventRow[]>();
	const topics = sbtcTopicsOf(sbtcSubsOf(chainSubs));
	if (topics.length === 0) return byHeight;
	const rows = await readerFor(opts).sbtcEvents(fromHeight, toHeight, topics);
	for (const row of rows) {
		const height = Number(row.block_height);
		const list = byHeight.get(height);
		if (list) list.push(row);
		else byHeight.set(height, [row]);
	}
	return byHeight;
}

function toAmountBigInt(v: string | number | undefined): bigint | undefined {
	return v === undefined ? undefined : BigInt(v);
}

/** The schema normalizes txids on create; this also covers triggers stored
 *  before it did (bare or uppercase hex). */
function txidMatches(want: string, stored: string | null): boolean {
	return (normalizeBtcTxid(want) ?? want) === stored;
}

// `row` BIGINTs (`request_id`, `block_height`) are strings at runtime (see
// SbtcEventRow), so compare and deliver them as numbers.
export function matchSbtcTrigger(
	trigger: ChainTrigger,
	row: SbtcEventRow,
): boolean {
	const expectedTopic = SBTC_TRIGGER_TO_TOPIC[trigger.type];
	if (!expectedTopic || row.topic !== expectedTopic) return false;

	if (trigger.type === "sbtc_deposit") {
		if (trigger.recipient && row.recipient !== trigger.recipient) return false;
		if (
			trigger.bitcoinTxid &&
			!txidMatches(trigger.bitcoinTxid, row.bitcoin_txid)
		)
			return false;
		const min = toAmountBigInt(trigger.minAmount);
		const max = toAmountBigInt(trigger.maxAmount);
		if (min !== undefined || max !== undefined) {
			if (row.amount === null) return false;
			const amt = BigInt(row.amount);
			if (min !== undefined && amt < min) return false;
			if (max !== undefined && amt > max) return false;
		}
		return true;
	}

	if (trigger.type === "sbtc_withdrawal_create") {
		if (trigger.sender && row.sender !== trigger.sender) return false;
		if (
			trigger.requestId !== undefined &&
			Number(row.request_id) !== trigger.requestId
		)
			return false;
		const min = toAmountBigInt(trigger.minAmount);
		const max = toAmountBigInt(trigger.maxAmount);
		if (min !== undefined || max !== undefined) {
			if (row.amount === null) return false;
			const amt = BigInt(row.amount);
			if (min !== undefined && amt < min) return false;
			if (max !== undefined && amt > max) return false;
		}
		return true;
	}

	if (trigger.type === "sbtc_withdrawal_accept") {
		if (
			trigger.requestId !== undefined &&
			Number(row.request_id) !== trigger.requestId
		)
			return false;
		if (trigger.sweepTxid && !txidMatches(trigger.sweepTxid, row.sweep_txid))
			return false;
		return true;
	}

	if (trigger.type === "sbtc_withdrawal_reject") {
		if (
			trigger.requestId !== undefined &&
			Number(row.request_id) !== trigger.requestId
		)
			return false;
		return true;
	}

	return false;
}

function buildSbtcEventPayload(
	triggerType: ChainTrigger["type"],
	row: SbtcEventRow,
): SbtcDepositEvent | SbtcWithdrawalEvent {
	if (triggerType === "sbtc_deposit") {
		return {
			topic: "completed-deposit",
			recipient: row.recipient,
			amount: row.amount ?? "0",
			bitcoin_txid: row.bitcoin_txid,
			block_height: Number(row.block_height),
			tx_id: row.tx_id,
		} satisfies SbtcDepositEvent;
	}
	return {
		topic: row.topic as
			| "withdrawal-create"
			| "withdrawal-accept"
			| "withdrawal-reject",
		request_id: Number(row.request_id ?? 0),
		sender: row.sender,
		amount: row.amount,
		sweep_txid: row.sweep_txid,
		settlement_confirmed: false,
		block_height: Number(row.block_height),
		tx_id: row.tx_id,
	} satisfies SbtcWithdrawalEvent;
}

/**
 * Match active sBTC chain webhooks against `sbtc_events` for one block
 * and write apply-envelope rows to `webhook_outbox`. Runs alongside
 * `emitChainOutbox` (which handles decoded_events). Same dedup-key scheme —
 * re-processing the same block is idempotent.
 *
 * `opts.rows` is this block's slice of `loadSbtcEventsForRange` (the batched
 * read); without it the block is read on its own. `sbtc_events` is a
 * SOURCE-plane table and `db` is the TARGET handle (an empty same-named table
 * exists there post-split), so rows never come from `db`.
 */
export async function emitSbtcOutbox(
	db: Kysely<Database>,
	chainSubs: Webhook[],
	blockHeight: number,
	blockHash: string,
	blockTime?: Date,
	opts?: {
		replayId?: string;
		sourceDb?: Kysely<Database>;
		reader?: ChainDataReader;
		rows?: SbtcEventRow[];
		budget?: Map<string, number>;
	},
): Promise<number> {
	const sbtcSubs = sbtcSubsOf(chainSubs);
	if (sbtcSubs.length === 0) return 0;

	const sbtcRows =
		opts?.rows ??
		(
			await loadSbtcEventsForRange(sbtcSubs, blockHeight, blockHeight, opts)
		).get(blockHeight) ??
		[];
	if (sbtcRows.length === 0) return 0;

	const built = sbtcApplyRows(
		sbtcSubs,
		blockHeight,
		blockHash,
		sbtcRows,
		blockTime,
		opts,
	);
	const outboxRows = opts?.budget
		? capRowsPerWebhook(built, opts.budget)
		: built;
	return insertOutboxRows(db, outboxRows);
}

/** The apply rows one block's sBTC rows produce for these webhooks' sBTC triggers. */
export function sbtcApplyRows(
	chainSubs: TriggerOwner[],
	blockHeight: number,
	blockHash: string,
	sbtcRows: SbtcEventRow[],
	blockTime?: Date,
	opts?: { replayId?: string },
): InsertWebhookOutbox[] {
	const replayId = opts?.replayId;
	const outboxRows: InsertWebhookOutbox[] = [];

	for (const sub of sbtcSubsOf(chainSubs)) {
		triggersOf(sub).forEach((trigger, triggerIndex) => {
			if (!isSbtcTriggerType(trigger.type)) return;
			const meta: TriggerKeyMeta = {
				webhookId: sub.id,
				triggerIndex,
				triggerType: trigger.type,
			};
			for (const row of sbtcRows) {
				if (!matchSbtcTrigger(trigger, row)) continue;
				const event = buildSbtcEventPayload(trigger.type, row);
				outboxRows.push(
					applyRow(
						meta,
						blockHeight,
						blockHash,
						row.tx_id,
						row.event_index,
						event as unknown as Record<string, unknown>,
						replayId,
						blockTime,
					),
				);
			}
		});
	}
	return outboxRows;
}

/**
 * Emit the `sbtc_withdrawal_swept_confirmed` webhook. Unlike the per-block sBTC
 * path, this fires on a BITCOIN confirmation (async to Stacks blocks), so it
 * scans `sbtc_settlements` on its own cadence rather than per Stacks block.
 *
 * - Resumes from `last_settlement_scan_seq` on `db` (the target/control plane):
 *   `sbtc_settlements.seq` is stamped when a sweep becomes confirmed, so it
 *   follows commit order, which `confirmed_at` (a JS clock on insert, SQL
 *   `now()` on update) does not. Until the first row has been scanned there is
 *   no seq, and `last_settlement_scan_at` is the forward-only floor: null →
 *   set it to `now` and emit nothing (no historical backfill, mirroring the
 *   block cursor); set → scan `confirmed_at > floor`.
 * - Scans confirmed settlements past that point from the SOURCE plane
 *   (`sbtc_settlements` is source), joined to the Stacks accept event + block
 *   for the envelope anchor.
 * - Outbox rows and the watermark commit in one transaction. With
 *   `opts.generation`, a reorg since it was read rejects the commit (the
 *   rows anchor to Stacks blocks a reorg can orphan).
 * - Per-sub forward-only (`confirmed_at > sub.created_at`) + optional
 *   requestId/sweepTxid filters; dedup on `(webhook_id, sweep_txid)` so a
 *   reorg→un-confirm→re-confirm never double-fires.
 */
export async function emitSbtcSettlementOutbox(
	db: Kysely<Database>,
	chainSubs: Webhook[],
	opts?: {
		sourceDb?: Kysely<Database>;
		reader?: ChainDataReader;
		now?: Date;
		/** `reorg_generation` read before the scan; see `commitBatch`. */
		generation?: number;
	},
): Promise<number> {
	const settlementSubs = chainSubs.filter((sub) =>
		triggersOf(sub).some((t) => t.type === SETTLEMENT_TRIGGER_TYPE),
	);
	if (settlementSubs.length === 0) return 0;

	const now = opts?.now ?? new Date();
	const state = await db
		.selectFrom("trigger_evaluator_state")
		.select(["last_settlement_scan_at", "last_settlement_scan_seq"])
		.where("id", "=", true)
		.executeTakeFirst();

	const seqCursor =
		state?.last_settlement_scan_seq == null
			? null
			: Number(state.last_settlement_scan_seq);
	const floor = state?.last_settlement_scan_at ?? null;
	if (seqCursor === null && floor === null) {
		await db
			.updateTable("trigger_evaluator_state")
			.set({ last_settlement_scan_at: now })
			.where("id", "=", true)
			.execute();
		return 0;
	}

	const rows = await readerFor(opts).settlementsSince(
		seqCursor !== null
			? { afterSeq: seqCursor }
			: { confirmedAfter: floor as Date },
	);
	if (rows.length === 0) return 0;

	const outboxRows: InsertWebhookOutbox[] = [];
	let maxSeq = seqCursor ?? 0;
	for (const row of rows) {
		if (row.seq > maxSeq) maxSeq = row.seq;
		const confirmedAt = row.confirmed_at;
		if (!confirmedAt) continue;
		for (const sub of settlementSubs) {
			// Forward-only: a sub only receives settlements confirmed after it existed.
			if (confirmedAt <= sub.created_at) continue;
			const matched = triggersOf(sub).some(
				(trigger) =>
					trigger.type === SETTLEMENT_TRIGGER_TYPE &&
					(trigger.requestId === undefined ||
						trigger.requestId === Number(row.request_id)) &&
					(trigger.sweepTxid === undefined ||
						txidMatches(trigger.sweepTxid, row.sweep_txid)),
			);
			if (matched) outboxRows.push(settlementApplyRow(sub.id, row));
		}
	}

	// Advance the watermark past every settlement scanned this pass (even ones
	// filtered out per-sub — they're in the past for any future subscriber).
	return db.transaction().execute(async (trx) => {
		const cur = await trx
			.selectFrom("trigger_evaluator_state")
			.select("reorg_generation")
			.where("id", "=", true)
			.forUpdate()
			.executeTakeFirst();
		if (
			opts?.generation !== undefined &&
			Number(cur?.reorg_generation ?? 0) !== opts.generation
		) {
			// A reorg landed mid-tick: leave the watermark so the next tick rescans.
			return 0;
		}
		let inserted = 0;
		if (outboxRows.length > 0) {
			await trx
				.insertInto("webhook_outbox")
				.values(outboxRows)
				.onConflict((oc) => oc.columns(["webhook_id", "dedup_key"]).doNothing())
				.execute();
			inserted = outboxRows.length;
		}
		await trx
			.updateTable("trigger_evaluator_state")
			.set({ last_settlement_scan_seq: maxSeq })
			.where("id", "=", true)
			.execute();
		return inserted;
	});
}

function settlementApplyRow(
	webhookId: string,
	row: SettlementScanRow,
): InsertWebhookOutbox {
	const blockTime = blockTimeOf({ timestamp: Number(row.block_timestamp) });
	const event: SbtcWithdrawalSweptConfirmedEvent = {
		topic: "withdrawal-swept-confirmed",
		request_id: Number(row.request_id),
		sweep_txid: row.sweep_txid,
		btc_confirmations: row.btc_confirmations,
		btc_block_height: row.btc_block_height,
		confirmed_at: row.confirmed_at ? row.confirmed_at.toISOString() : null,
		amount: row.amount,
		sender: row.sender,
	};
	const payload: ChainApplyEnvelope = {
		action: "apply",
		block_hash: row.block_hash,
		block_height: Number(row.stacks_block_height),
		block_time: blockTime ? blockTime.toISOString() : null,
		tx_id: row.tx_id,
		canonical: true,
		trigger: SETTLEMENT_TRIGGER_TYPE,
		event,
	};
	return {
		webhook_id: webhookId,
		kind: "chain",
		block_height: Number(row.stacks_block_height),
		block_hash: row.block_hash,
		tx_id: row.tx_id,
		row_pk: { sweep_txid: row.sweep_txid },
		event_type: `chain.${SETTLEMENT_TRIGGER_TYPE}.apply`,
		payload,
		// Settlement fires on a Bitcoin confirmation, not a Stacks block — dedup on
		// the sweep so a reorg→un-confirm→re-confirm cycle never re-delivers.
		dedup_key: `settlement:${webhookId}:${row.sweep_txid}`,
		...(blockTime ? { block_time: blockTime } : {}),
	};
}
