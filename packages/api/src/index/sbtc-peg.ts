import { isSbtcDecoderEnabled } from "@secondlayer/shared";
import { getSourceReadDb, sql } from "@secondlayer/shared/db";
import type { SbtcEventTopic } from "@secondlayer/shared/db";
import type { Database } from "@secondlayer/shared/db/schema";
import { ValidationError } from "@secondlayer/shared/errors";
import { deserializeCVBytes } from "@secondlayer/stacks/clarity";
import { SBTC_EVENT_TOPICS } from "@secondlayer/stacks/sbtc";
import type { Kysely, RawBuilder } from "kysely";
import type { StreamsReorg, StreamsReorgsReader } from "../streams/reorgs.ts";
import {
	type IndexCursorInput,
	encodeIndexCursor,
	parseBtcTxidFilter,
	parseCursor,
	parseFilter,
	parseIndexBaseQuery,
	readReorgsForEvents,
	toIsoOrNull,
} from "./_shared.ts";
import { parseFields, projectRow } from "./field-projection.ts";
import {
	type PoxTipBurnHeightReader,
	readTipBurnHeight,
} from "./pox-cycles.ts";
import type { IndexTip } from "./tip.ts";

export { isSbtcDecoderEnabled };

const SBTC_DISABLED_NOTE =
	"sBTC decoding is disabled (SBTC_DECODER_ENABLED=false); the sBTC peg feed is empty until re-enabled.";

const DEPOSIT_TOPIC: SbtcEventTopic = "completed-deposit";

const SBTC_TOPICS: ReadonlySet<string> = new Set(SBTC_EVENT_TOPICS);

export const SBTC_EVENTS_FILTERS = [
	"limit",
	"cursor",
	"from_cursor",
	"from_height",
	"to_height",
	"confirmed",
	"topic",
	"sender",
	"recipient",
	"request_id",
	"bitcoin_txid",
] as const;

export const SBTC_DEPOSIT_FILTERS = [
	"limit",
	"cursor",
	"from_cursor",
	"from_height",
	"to_height",
	"confirmed",
	"recipient",
	"bitcoin_txid",
	"fields",
] as const;

/**
 * Projectable columns on a withdrawal row.
 *
 * A withdrawal is keyed by `request_id`, not by height — the normalized row
 * carries no `block_height` at all — so the always-kept set is `cursor` plus
 * the request id that identifies it.
 */
export const SBTC_WITHDRAWAL_FIELDS = [
	"status",
	"amount",
	"sender",
	"recipient_btc_version",
	"recipient_btc_hashbytes",
	"sweep_txid",
	"settlement_confirmed",
	"btc_confirmations",
	"btc_block_height",
	"confirmed_at",
	"settlement_seq",
	"requested_at",
	"resolved_at",
] as const;

export const SBTC_WITHDRAWAL_ALWAYS = ["cursor", "request_id"] as const;

export const SBTC_WITHDRAWAL_FILTERS = [
	"limit",
	"cursor",
	"from_cursor",
	"from_height",
	"to_height",
	"confirmed",
	"status",
	"sender",
	"request_id",
	// Parsed by parseSettlementConfirmedFilter and pushed into the SQL
	// predicate below; without it here the gate 400s before the parser runs.
	"settlement_confirmed",
	"confirmed_after",
	"confirmed_after_seq",
	"fields",
] as const;

export type SbtcWithdrawalStatus = "REQUESTED" | "ACCEPTED" | "REJECTED";

export type SbtcEvent = {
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

/** A completed peg-in. `completed-deposit` fires only after the signers confirm
 *  the BTC, so a deposit is a single terminal event. Keyed by `bitcoin_txid`
 *  (deposits carry no `request_id`). */
export type SbtcDeposit = {
	cursor: string;
	block_height: number;
	block_time?: string | null;
	tx_id: string;
	tx_index: number;
	event_index: number;
	amount: string | null;
	recipient: string | null;
	bitcoin_txid: string | null;
	output_index: number | null;
	/** Sats the signers took to sweep the deposit. Null until read from
	 *  Bitcoin, or when the stack has no Bitcoin RPC. */
	fee: string | null;
	max_fee: string | null;
};

/** A peg-out collapsed to one row per `request_id` (the withdrawal-create
 *  spine), with its current lifecycle status derived from the latest
 *  accept/reject. `sweep_txid` is the BTC sweep the signers committed to on
 *  accept — confirmed-on-Bitcoin status is filled later by the settlement
 *  confirmer. */
export type SbtcWithdrawalSummary = {
	cursor: string;
	request_id: number;
	status: SbtcWithdrawalStatus;
	amount: string | null;
	sender: string | null;
	recipient_btc_version: number | null;
	recipient_btc_hashbytes: string | null;
	sweep_txid: string | null;
	settlement_confirmed: boolean | null;
	btc_confirmations: number | null;
	btc_block_height: number | null;
	confirmed_at: string | null;
	/** Monotonic stamp taken when the sweep became confirmed. Unlike
	 *  `confirmed_at` it follows commit order, so it is safe to resume a scan
	 *  from. Null while unsettled. */
	settlement_seq: number | null;
	requested_at?: string | null;
	resolved_at?: string | null;
};

export type SbtcEventsResponse = {
	events: SbtcEvent[];
	next_cursor: string | null;
	tip: IndexTip;
	reorgs: StreamsReorg[];
	notes?: string;
};

export type SbtcDepositsResponse = {
	deposits: SbtcDeposit[];
	next_cursor: string | null;
	tip: IndexTip;
	reorgs: StreamsReorg[];
	notes?: string;
};

export type SbtcWithdrawalsResponse = {
	withdrawals: SbtcWithdrawalSummary[];
	next_cursor: string | null;
	tip: IndexTip;
	reorgs: StreamsReorg[];
	notes?: string;
};

type SbtcBaseQuery = {
	cursor?: IndexCursorInput;
	cursorRaw?: string;
	fromHeight: number;
	toHeight: number;
	limit: number;
	cursorPastTip: boolean;
};

function parseSbtcBaseQuery(
	query: URLSearchParams,
	tip: IndexTip,
): SbtcBaseQuery {
	const base = parseIndexBaseQuery(query, tip);
	const confirmed = query.get("confirmed");
	if (confirmed !== null && confirmed !== "true" && confirmed !== "false") {
		throw new ValidationError("confirmed must be 'true' or 'false'");
	}
	if (confirmed === "true") {
		return { ...base, toHeight: Math.min(base.toHeight, tip.finalized_height) };
	}
	return base;
}

function parseRequestIdFilter(value: string | undefined): number | undefined {
	if (value === undefined) return undefined;
	if (!/^(0|[1-9]\d*)$/.test(value)) {
		throw new ValidationError("request_id must be a non-negative integer");
	}
	const parsed = Number(value);
	if (!Number.isSafeInteger(parsed)) {
		throw new ValidationError("request_id must be a non-negative integer");
	}
	return parsed;
}

function keysetPredicate(after: IndexCursorInput): RawBuilder<unknown> {
	return sql`(block_height, event_index) > (${after.block_height}, ${after.event_index})`;
}

const SBTC_EVENT_COLUMNS = sql`
	cursor,
	block_height,
	block_time,
	tx_id,
	tx_index,
	event_index,
	topic,
	request_id,
	amount,
	sender,
	recipient,
	recipient_btc_version,
	recipient_btc_hashbytes,
	bitcoin_txid,
	output_index,
	sweep_txid,
	burn_hash,
	burn_height,
	signer_bitmap,
	max_fee,
	fee,
	governance_contract_type,
	governance_new_contract,
	signer_aggregate_pubkey,
	signer_threshold,
	signer_address,
	signer_keys_count`;

type SbtcEventDbRow = {
	cursor: string;
	block_height: string | number;
	block_time: Date | string | null;
	tx_id: string;
	tx_index: string | number;
	event_index: string | number;
	topic: SbtcEventTopic;
	request_id: string | number | null;
	amount: string | null;
	sender: string | null;
	recipient: string | null;
	recipient_btc_version: number | null;
	recipient_btc_hashbytes: string | null;
	bitcoin_txid: string | null;
	output_index: number | null;
	sweep_txid: string | null;
	burn_hash: string | null;
	burn_height: string | number | null;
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

function normalizeSbtcEvent(row: SbtcEventDbRow): SbtcEvent {
	return {
		cursor: row.cursor,
		block_height: Number(row.block_height),
		block_time: toIsoOrNull(row.block_time),
		tx_id: row.tx_id,
		tx_index: Number(row.tx_index),
		event_index: Number(row.event_index),
		topic: row.topic,
		request_id: row.request_id === null ? null : Number(row.request_id),
		amount: row.amount,
		sender: row.sender,
		recipient: row.recipient,
		recipient_btc_version: row.recipient_btc_version,
		recipient_btc_hashbytes: row.recipient_btc_hashbytes,
		bitcoin_txid: row.bitcoin_txid,
		output_index: row.output_index,
		sweep_txid: row.sweep_txid,
		burn_hash: row.burn_hash,
		burn_height: row.burn_height === null ? null : Number(row.burn_height),
		signer_bitmap: row.signer_bitmap,
		max_fee: row.max_fee,
		fee: row.fee,
		governance_contract_type: row.governance_contract_type,
		governance_new_contract: row.governance_new_contract,
		signer_aggregate_pubkey: row.signer_aggregate_pubkey,
		signer_threshold: row.signer_threshold,
		signer_address: row.signer_address,
		signer_keys_count: row.signer_keys_count,
	};
}

export type ReadSbtcEventsParams = {
	after?: IndexCursorInput;
	fromHeight: number;
	toHeight: number;
	limit: number;
	topic?: SbtcEventTopic;
	sender?: string;
	recipient?: string;
	requestId?: number;
	bitcoinTxid?: string;
	db?: Kysely<Database>;
};

export type ReadSbtcEventsResult = {
	events: SbtcEvent[];
	next_cursor: string | null;
};

export type SbtcEventsReader = (
	params: ReadSbtcEventsParams,
) => Promise<ReadSbtcEventsResult>;

export async function readSbtcEvents(
	params: ReadSbtcEventsParams,
): Promise<ReadSbtcEventsResult> {
	if (params.toHeight < params.fromHeight) {
		return { events: [], next_cursor: null };
	}
	const db = params.db ?? getSourceReadDb();
	const predicates: RawBuilder<unknown>[] = [
		sql`canonical = true`,
		sql`block_height >= ${params.fromHeight}`,
		sql`block_height <= ${params.toHeight}`,
	];
	if (params.topic) predicates.push(sql`topic = ${params.topic}`);
	if (params.sender) predicates.push(sql`sender = ${params.sender}`);
	if (params.recipient) predicates.push(sql`recipient = ${params.recipient}`);
	if (params.requestId !== undefined) {
		predicates.push(sql`request_id = ${params.requestId}`);
	}
	if (params.bitcoinTxid) {
		predicates.push(sql`bitcoin_txid = ${params.bitcoinTxid}`);
	}
	if (params.after) predicates.push(keysetPredicate(params.after));

	const { rows } = await sql<SbtcEventDbRow>`
		SELECT ${SBTC_EVENT_COLUMNS}
		FROM sbtc_events
		WHERE ${sql.join(predicates, sql` AND `)}
		ORDER BY block_height ASC, event_index ASC
		LIMIT ${params.limit + 1}
	`.execute(db);

	const events = rows.slice(0, params.limit).map(normalizeSbtcEvent);
	const last = events.at(-1);
	return {
		events,
		next_cursor: last
			? encodeIndexCursor({
					block_height: last.block_height,
					event_index: last.event_index,
				})
			: null,
	};
}

function isSbtcTopic(value: string): value is SbtcEventTopic {
	return SBTC_TOPICS.has(value);
}

export async function getSbtcEventsResponse(opts: {
	query: URLSearchParams;
	tip: IndexTip;
	readSbtcEvents?: SbtcEventsReader;
	readReorgs?: StreamsReorgsReader;
	decoderEnabled?: boolean;
}): Promise<SbtcEventsResponse> {
	const base = parseSbtcBaseQuery(opts.query, opts.tip);
	const note =
		(opts.decoderEnabled ?? isSbtcDecoderEnabled())
			? undefined
			: SBTC_DISABLED_NOTE;

	const topicRaw = opts.query.get("topic") ?? undefined;
	if (topicRaw !== undefined && !isSbtcTopic(topicRaw)) {
		throw new ValidationError(`unknown topic: ${topicRaw}`);
	}

	if (base.cursorPastTip) {
		return {
			events: [],
			next_cursor: base.cursorRaw ?? null,
			tip: opts.tip,
			reorgs: [],
			...(note ? { notes: note } : {}),
		};
	}

	const reader = opts.readSbtcEvents ?? readSbtcEvents;
	const result = await reader({
		after: base.cursor,
		fromHeight: base.fromHeight,
		toHeight: base.toHeight,
		limit: base.limit,
		topic: topicRaw as SbtcEventTopic | undefined,
		sender: parseFilter(opts.query.get("sender") ?? undefined, "sender"),
		recipient: parseFilter(
			opts.query.get("recipient") ?? undefined,
			"recipient",
		),
		requestId: parseRequestIdFilter(opts.query.get("request_id") ?? undefined),
		bitcoinTxid: parseBtcTxidFilter(
			opts.query.get("bitcoin_txid") ?? undefined,
			"bitcoin_txid",
		),
	});
	const reorgs = await readReorgsForEvents(result.events, opts.readReorgs);
	return {
		events: result.events,
		next_cursor: result.next_cursor,
		tip: opts.tip,
		reorgs,
		...(note ? { notes: note } : {}),
	};
}

export const SBTC_DEPOSIT_FIELDS = [
	"block_time",
	"tx_id",
	"tx_index",
	"event_index",
	"amount",
	"recipient",
	"bitcoin_txid",
	"output_index",
	"fee",
	"max_fee",
] as const;

function normalizeSbtcDeposit(row: SbtcEventDbRow): SbtcDeposit {
	return {
		cursor: row.cursor,
		block_height: Number(row.block_height),
		block_time: toIsoOrNull(row.block_time),
		tx_id: row.tx_id,
		tx_index: Number(row.tx_index),
		event_index: Number(row.event_index),
		amount: row.amount,
		recipient: row.recipient,
		bitcoin_txid: row.bitcoin_txid,
		output_index: row.output_index,
		fee: row.fee,
		max_fee: row.max_fee,
	};
}

export type ReadSbtcDepositsParams = {
	fields?: readonly string[];
	after?: IndexCursorInput;
	fromHeight: number;
	toHeight: number;
	limit: number;
	recipient?: string;
	bitcoinTxid?: string;
	db?: Kysely<Database>;
};

export type ReadSbtcDepositsResult = {
	deposits: SbtcDeposit[];
	next_cursor: string | null;
};

export type SbtcDepositsReader = (
	params: ReadSbtcDepositsParams,
) => Promise<ReadSbtcDepositsResult>;

export async function readSbtcDeposits(
	params: ReadSbtcDepositsParams,
): Promise<ReadSbtcDepositsResult> {
	if (params.toHeight < params.fromHeight) {
		return { deposits: [], next_cursor: null };
	}
	const db = params.db ?? getSourceReadDb();
	const predicates: RawBuilder<unknown>[] = [
		sql`canonical = true`,
		sql`topic = ${DEPOSIT_TOPIC}`,
		sql`block_height >= ${params.fromHeight}`,
		sql`block_height <= ${params.toHeight}`,
	];
	if (params.recipient) predicates.push(sql`recipient = ${params.recipient}`);
	if (params.bitcoinTxid) {
		predicates.push(sql`bitcoin_txid = ${params.bitcoinTxid}`);
	}
	if (params.after) predicates.push(keysetPredicate(params.after));

	const { rows } = await sql<SbtcEventDbRow>`
		SELECT ${SBTC_EVENT_COLUMNS}
		FROM sbtc_events
		WHERE ${sql.join(predicates, sql` AND `)}
		ORDER BY block_height ASC, event_index ASC
		LIMIT ${params.limit + 1}
	`.execute(db);

	const page = rows.slice(0, params.limit);
	// Cursor comes from the RAW rows: `event_index` is a projectable column, so
	// computing the cursor after the strip would break pagination for anyone
	// who omitted it.
	const lastRow = page.at(-1);
	const fieldSet = params.fields ? new Set(params.fields) : undefined;
	const deposits = page.map((row) =>
		projectRow(normalizeSbtcDeposit(row) as Record<string, unknown>, fieldSet),
	) as SbtcDeposit[];
	return {
		deposits,
		next_cursor: lastRow
			? encodeIndexCursor({
					block_height: Number(lastRow.block_height),
					event_index: Number(lastRow.event_index),
				})
			: null,
	};
}

export async function getSbtcDepositsResponse(opts: {
	query: URLSearchParams;
	tip: IndexTip;
	readSbtcDeposits?: SbtcDepositsReader;
	readReorgs?: StreamsReorgsReader;
	decoderEnabled?: boolean;
}): Promise<SbtcDepositsResponse> {
	const base = parseSbtcBaseQuery(opts.query, opts.tip);
	const note =
		(opts.decoderEnabled ?? isSbtcDecoderEnabled())
			? undefined
			: SBTC_DISABLED_NOTE;

	if (base.cursorPastTip) {
		return {
			deposits: [],
			next_cursor: base.cursorRaw ?? null,
			tip: opts.tip,
			reorgs: [],
			...(note ? { notes: note } : {}),
		};
	}

	const reader = opts.readSbtcDeposits ?? readSbtcDeposits;
	const result = await reader({
		fields: parseFields(opts.query.get("fields"), SBTC_DEPOSIT_FIELDS),
		after: base.cursor,
		fromHeight: base.fromHeight,
		toHeight: base.toHeight,
		limit: base.limit,
		recipient: parseFilter(
			opts.query.get("recipient") ?? undefined,
			"recipient",
		),
		bitcoinTxid: parseBtcTxidFilter(
			opts.query.get("bitcoin_txid") ?? undefined,
			"bitcoin_txid",
		),
	});
	// Reorg span parsed from `cursor`, which always survives projection — the
	// projected rows may carry no `event_index` at all.
	const reorgs = await readReorgsForEvents(
		result.deposits.map((deposit) => parseCursor(deposit.cursor)),
		opts.readReorgs,
	);
	return {
		deposits: result.deposits,
		next_cursor: result.next_cursor,
		tip: opts.tip,
		reorgs,
		...(note ? { notes: note } : {}),
	};
}

type SbtcWithdrawalSummaryDbRow = {
	cursor: string;
	block_height: string | number;
	event_index: string | number;
	request_id: string | number;
	amount: string | null;
	sender: string | null;
	recipient_btc_version: number | null;
	recipient_btc_hashbytes: string | null;
	requested_at: Date | string | null;
	resolution_topic: SbtcEventTopic | null;
	sweep_txid: string | null;
	resolved_at: Date | string | null;
	settlement_confirmed: boolean | null;
	btc_confirmations: number | string | null;
	btc_block_height: number | string | null;
	confirmed_at: Date | string | null;
	settlement_seq: number | string | null;
};

function deriveStatus(
	resolutionTopic: SbtcEventTopic | null,
): SbtcWithdrawalStatus {
	if (resolutionTopic === "withdrawal-accept") return "ACCEPTED";
	if (resolutionTopic === "withdrawal-reject") return "REJECTED";
	return "REQUESTED";
}

/**
 * Confirmations as of the current Bitcoin tip. The settlement confirmer stops
 * updating `btc_confirmations` once a sweep passes its reorg-watch depth, so
 * the stored count freezes; derive it from the confirming block instead. Never
 * below the stored count (the Stacks tip's burn height can trail bitcoind by a
 * block). Unknown tip or block: the stored value.
 */
export function liveBtcConfirmations(
	stored: number | null,
	btcBlockHeight: number | null,
	btcTipHeight: number | undefined,
): number | null {
	if (btcBlockHeight === null || !btcTipHeight) return stored;
	const live = btcTipHeight - btcBlockHeight + 1;
	return stored === null ? Math.max(live, 0) : Math.max(stored, live);
}

function normalizeSbtcWithdrawalSummary(
	row: SbtcWithdrawalSummaryDbRow,
	btcTipHeight: number | undefined,
): SbtcWithdrawalSummary {
	const btcBlockHeight =
		row.btc_block_height === null ? null : Number(row.btc_block_height);
	return {
		cursor: row.cursor,
		request_id: Number(row.request_id),
		status: deriveStatus(row.resolution_topic),
		amount: row.amount,
		sender: row.sender,
		recipient_btc_version: row.recipient_btc_version,
		recipient_btc_hashbytes: row.recipient_btc_hashbytes,
		sweep_txid: row.sweep_txid,
		settlement_confirmed: row.settlement_confirmed,
		btc_confirmations: liveBtcConfirmations(
			row.btc_confirmations === null ? null : Number(row.btc_confirmations),
			btcBlockHeight,
			btcTipHeight,
		),
		btc_block_height: btcBlockHeight,
		confirmed_at: toIsoOrNull(row.confirmed_at),
		settlement_seq:
			row.settlement_seq === null ? null : Number(row.settlement_seq),
		requested_at: toIsoOrNull(row.requested_at),
		resolved_at: toIsoOrNull(row.resolved_at),
	};
}

export type ReadSbtcWithdrawalsParams = {
	fields?: readonly string[];
	after?: IndexCursorInput;
	fromHeight: number;
	toHeight: number;
	limit: number;
	status?: SbtcWithdrawalStatus;
	sender?: string;
	requestId?: number;
	settlementConfirmed?: boolean;
	confirmedAfter?: Date;
	confirmedAfterSeq?: number;
	btcTipHeight?: number;
	db?: Kysely<Database>;
};

export type ReadSbtcWithdrawalsResult = {
	withdrawals: SbtcWithdrawalSummary[];
	next_cursor: string | null;
};

export type SbtcWithdrawalsReader = (
	params: ReadSbtcWithdrawalsParams,
) => Promise<ReadSbtcWithdrawalsResult>;

export async function readSbtcWithdrawals(
	params: ReadSbtcWithdrawalsParams,
): Promise<ReadSbtcWithdrawalsResult> {
	if (params.toHeight < params.fromHeight) {
		return { withdrawals: [], next_cursor: null };
	}
	const db = params.db ?? getSourceReadDb();

	const createPredicates: RawBuilder<unknown>[] = [
		sql`c.canonical = true`,
		sql`c.topic = 'withdrawal-create'`,
		sql`c.block_height >= ${params.fromHeight}`,
		sql`c.block_height <= ${params.toHeight}`,
	];
	if (params.sender) createPredicates.push(sql`c.sender = ${params.sender}`);
	if (params.requestId !== undefined) {
		createPredicates.push(sql`c.request_id = ${params.requestId}`);
	}
	if (params.after) {
		createPredicates.push(
			sql`(c.block_height, c.event_index) > (${params.after.block_height}, ${params.after.event_index})`,
		);
	}

	const statusPredicate =
		params.status === "ACCEPTED"
			? sql`res.resolution_topic = 'withdrawal-accept'`
			: params.status === "REJECTED"
				? sql`res.resolution_topic = 'withdrawal-reject'`
				: params.status === "REQUESTED"
					? sql`res.resolution_topic IS NULL`
					: sql`true`;

	const settlementPredicate =
		params.settlementConfirmed === true
			? sql`st.settlement_confirmed IS TRUE`
			: params.settlementConfirmed === false
				? sql`st.settlement_confirmed IS DISTINCT FROM true`
				: sql`true`;

	const confirmedAfterPredicate = params.confirmedAfter
		? sql`st.confirmed_at > ${params.confirmedAfter}`
		: sql`true`;

	const confirmedAfterSeqPredicate =
		params.confirmedAfterSeq !== undefined
			? sql`st.seq > ${params.confirmedAfterSeq}`
			: sql`true`;

	const { rows } = await sql<SbtcWithdrawalSummaryDbRow>`
		SELECT
			c.cursor,
			c.block_height,
			c.event_index,
			c.request_id,
			c.amount,
			c.sender,
			c.recipient_btc_version,
			c.recipient_btc_hashbytes,
			c.block_time AS requested_at,
			res.resolution_topic,
			res.sweep_txid,
			res.resolved_at,
			st.settlement_confirmed,
			st.btc_confirmations,
			st.block_height AS btc_block_height,
			st.confirmed_at,
			st.seq AS settlement_seq
		FROM sbtc_events c
		LEFT JOIN LATERAL (
			SELECT r.topic AS resolution_topic, r.sweep_txid,
				r.block_time AS resolved_at
			FROM sbtc_events r
			WHERE r.canonical = true
				AND r.request_id = c.request_id
				AND r.topic IN ('withdrawal-accept', 'withdrawal-reject')
			ORDER BY r.block_height DESC, r.event_index DESC
			LIMIT 1
		) res ON true
		LEFT JOIN sbtc_settlements st ON st.sweep_txid = res.sweep_txid
		WHERE ${sql.join(createPredicates, sql` AND `)}
			AND NOT EXISTS (
				SELECT 1
				FROM sbtc_events dup
				WHERE dup.canonical = true
					AND dup.topic = 'withdrawal-create'
					AND dup.request_id = c.request_id
					AND (
						dup.block_height < c.block_height
						OR (dup.block_height = c.block_height AND dup.event_index < c.event_index)
					)
			)
			AND ${statusPredicate} AND ${settlementPredicate} AND ${confirmedAfterPredicate}
			AND ${confirmedAfterSeqPredicate}
		ORDER BY c.block_height ASC, c.event_index ASC
		LIMIT ${params.limit + 1}
	`.execute(db);

	const pageRows = rows.slice(0, params.limit);
	const fieldSet = params.fields ? new Set(params.fields) : undefined;
	const withdrawals = pageRows.map(
		(row) =>
			projectRow(
				normalizeSbtcWithdrawalSummary(row, params.btcTipHeight) as Record<
					string,
					unknown
				>,
				fieldSet,
				SBTC_WITHDRAWAL_ALWAYS,
			) as unknown as SbtcWithdrawalSummary,
	);
	const last = pageRows.at(-1);
	return {
		withdrawals,
		next_cursor: last
			? encodeIndexCursor({
					block_height: Number(last.block_height),
					event_index: Number(last.event_index),
				})
			: null,
	};
}

function parseStatusFilter(
	value: string | undefined,
): SbtcWithdrawalStatus | undefined {
	if (value === undefined) return undefined;
	if (value !== "REQUESTED" && value !== "ACCEPTED" && value !== "REJECTED") {
		throw new ValidationError(
			"status must be one of REQUESTED, ACCEPTED, REJECTED",
		);
	}
	return value;
}

function parseSettlementConfirmedFilter(
	value: string | undefined,
): boolean | undefined {
	if (value === undefined) return undefined;
	if (value !== "true" && value !== "false") {
		throw new ValidationError("settlement_confirmed must be true or false");
	}
	return value === "true";
}

function parseConfirmedAfterSeqFilter(
	value: string | undefined,
): number | undefined {
	if (value === undefined) return undefined;
	const seq = Number(value);
	if (!Number.isSafeInteger(seq) || seq < 0) {
		throw new ValidationError(
			"confirmed_after_seq must be a non-negative integer",
		);
	}
	return seq;
}

function parseConfirmedAfterFilter(
	value: string | undefined,
): Date | undefined {
	if (value === undefined) return undefined;
	const at = new Date(value);
	if (Number.isNaN(at.getTime())) {
		throw new ValidationError("confirmed_after must be an ISO 8601 timestamp");
	}
	return at;
}

export async function getSbtcWithdrawalsResponse(opts: {
	query: URLSearchParams;
	tip: IndexTip;
	readSbtcWithdrawals?: SbtcWithdrawalsReader;
	readReorgs?: StreamsReorgsReader;
	readTipBurnHeight?: PoxTipBurnHeightReader;
	decoderEnabled?: boolean;
}): Promise<SbtcWithdrawalsResponse> {
	const base = parseSbtcBaseQuery(opts.query, opts.tip);
	const note =
		(opts.decoderEnabled ?? isSbtcDecoderEnabled())
			? undefined
			: SBTC_DISABLED_NOTE;

	if (base.cursorPastTip) {
		return {
			withdrawals: [],
			next_cursor: base.cursorRaw ?? null,
			tip: opts.tip,
			reorgs: [],
			...(note ? { notes: note } : {}),
		};
	}

	const reader = opts.readSbtcWithdrawals ?? readSbtcWithdrawals;
	const result = await reader({
		fields: parseFields(
			opts.query.get("fields"),
			SBTC_WITHDRAWAL_FIELDS,
			SBTC_WITHDRAWAL_ALWAYS,
		),
		after: base.cursor,
		fromHeight: base.fromHeight,
		toHeight: base.toHeight,
		limit: base.limit,
		status: parseStatusFilter(opts.query.get("status") ?? undefined),
		sender: parseFilter(opts.query.get("sender") ?? undefined, "sender"),
		requestId: parseRequestIdFilter(opts.query.get("request_id") ?? undefined),
		settlementConfirmed: parseSettlementConfirmedFilter(
			opts.query.get("settlement_confirmed") ?? undefined,
		),
		confirmedAfter: parseConfirmedAfterFilter(
			opts.query.get("confirmed_after") ?? undefined,
		),
		confirmedAfterSeq: parseConfirmedAfterSeqFilter(
			opts.query.get("confirmed_after_seq") ?? undefined,
		),
		btcTipHeight: await (opts.readTipBurnHeight ?? readTipBurnHeight)(opts.tip),
	});

	// Reorg reconciliation over the create-event range (the summary cursor keys on
	// the create event); decode each via the canonical cursor parser.
	const reorgs = await readReorgsForEvents(
		result.withdrawals.map((w) => parseCursor(w.cursor)),
		opts.readReorgs,
	);
	return {
		withdrawals: result.withdrawals,
		next_cursor: result.next_cursor,
		tip: opts.tip,
		reorgs,
		...(note ? { notes: note } : {}),
	};
}

export type SbtcWithdrawalPhase = {
	block_height: number;
	block_time: string | null;
	tx_id: string;
};

export type SbtcWithdrawalLifecycle = {
	request_id: number;
	status: SbtcWithdrawalStatus;
	amount: string | null;
	sender: string | null;
	recipient_btc_version: number | null;
	recipient_btc_hashbytes: string | null;
	requested: SbtcWithdrawalPhase;
	accepted:
		| (SbtcWithdrawalPhase & {
				sweep_txid: string | null;
				signer_bitmap: string | null;
		  })
		| null;
	rejected: SbtcWithdrawalPhase | null;
	settlement: {
		sweep_txid: string | null;
		btc_confirmations: number | null;
		settlement_confirmed: boolean | null;
		btc_block_height: number | null;
		confirmed_at: string | null;
	};
	latest_height: number;
};

export type SbtcDepositDetail = SbtcDeposit & { status: "COMPLETED" };

type SbtcLifecycleDbRow = {
	block_height: string | number;
	block_time: Date | string | null;
	event_index: string | number;
	tx_id: string;
	topic: SbtcEventTopic;
	amount: string | null;
	sender: string | null;
	recipient_btc_version: number | null;
	recipient_btc_hashbytes: string | null;
	sweep_txid: string | null;
	signer_bitmap: string | null;
};

function phaseOf(row: SbtcLifecycleDbRow): SbtcWithdrawalPhase {
	return {
		block_height: Number(row.block_height),
		block_time: toIsoOrNull(row.block_time),
		tx_id: row.tx_id,
	};
}

export async function readSbtcWithdrawalById(
	requestId: number,
	opts?: { db?: Kysely<Database>; btcTipHeight?: number },
): Promise<SbtcWithdrawalLifecycle | null> {
	const db = opts?.db ?? getSourceReadDb();
	const { rows } = await sql<SbtcLifecycleDbRow>`
		SELECT
			block_height, block_time, event_index, tx_id, topic,
			amount, sender, recipient_btc_version, recipient_btc_hashbytes,
			sweep_txid, signer_bitmap
		FROM sbtc_events
		WHERE canonical = true
			AND request_id = ${requestId}
			AND topic IN ('withdrawal-create', 'withdrawal-accept', 'withdrawal-reject')
		ORDER BY block_height ASC, event_index ASC
	`.execute(db);

	const createRow = rows.find((r) => r.topic === "withdrawal-create");
	// Without a create event there is no withdrawal to report (orphan accept/reject).
	if (!createRow) return null;

	// Latest resolution wins (canonical chain yields at most one, but be defensive).
	const acceptRow = rows.filter((r) => r.topic === "withdrawal-accept").at(-1);
	const rejectRow = rows.filter((r) => r.topic === "withdrawal-reject").at(-1);
	const resolution =
		acceptRow && rejectRow
			? Number(acceptRow.block_height) >= Number(rejectRow.block_height)
				? acceptRow
				: rejectRow
			: (acceptRow ?? rejectRow);

	const status: SbtcWithdrawalStatus =
		resolution?.topic === "withdrawal-accept"
			? "ACCEPTED"
			: resolution?.topic === "withdrawal-reject"
				? "REJECTED"
				: "REQUESTED";

	const latestHeight = rows.reduce(
		(max, r) => Math.max(max, Number(r.block_height)),
		0,
	);

	const sweepTxid = acceptRow?.sweep_txid ?? null;
	const settlementRow = await readSettlementForSweep(db, sweepTxid);

	return {
		request_id: requestId,
		status,
		amount: createRow.amount,
		sender: createRow.sender,
		recipient_btc_version: createRow.recipient_btc_version,
		recipient_btc_hashbytes: createRow.recipient_btc_hashbytes,
		requested: phaseOf(createRow),
		accepted: acceptRow
			? {
					...phaseOf(acceptRow),
					sweep_txid: acceptRow.sweep_txid,
					signer_bitmap: acceptRow.signer_bitmap,
				}
			: null,
		rejected: rejectRow ? phaseOf(rejectRow) : null,
		settlement: {
			sweep_txid: sweepTxid,
			btc_confirmations: settlementRow
				? liveBtcConfirmations(
						Number(settlementRow.btc_confirmations),
						settlementRow.block_height === null
							? null
							: Number(settlementRow.block_height),
						opts?.btcTipHeight,
					)
				: null,
			settlement_confirmed: settlementRow?.settlement_confirmed ?? null,
			btc_block_height: settlementRow?.block_height ?? null,
			confirmed_at: settlementRow
				? toIsoOrNull(settlementRow.confirmed_at)
				: null,
		},
		latest_height: latestHeight,
	};
}

async function readSettlementForSweep(
	db: Kysely<Database>,
	sweepTxid: string | null,
): Promise<{
	btc_confirmations: number;
	settlement_confirmed: boolean;
	block_height: number | null;
	confirmed_at: Date | null;
} | null> {
	if (!sweepTxid) return null;
	const row = await db
		.selectFrom("sbtc_settlements")
		.select([
			"btc_confirmations",
			"settlement_confirmed",
			"block_height",
			"confirmed_at",
		])
		.where("sweep_txid", "=", sweepTxid)
		.executeTakeFirst();
	return row ?? null;
}

export type SbtcWithdrawalByIdReader = (
	requestId: number,
	opts?: { btcTipHeight?: number },
) => Promise<SbtcWithdrawalLifecycle | null>;

export async function readSbtcDepositByBitcoinTxid(
	bitcoinTxid: string,
	opts?: { db?: Kysely<Database> },
): Promise<SbtcDepositDetail | null> {
	const db = opts?.db ?? getSourceReadDb();
	const { rows } = await sql<SbtcEventDbRow>`
		SELECT ${SBTC_EVENT_COLUMNS}
		FROM sbtc_events
		WHERE canonical = true
			AND topic = ${DEPOSIT_TOPIC}
			AND bitcoin_txid = ${bitcoinTxid}
		ORDER BY block_height ASC, event_index ASC
		LIMIT 1
	`.execute(db);

	const row = rows[0];
	if (!row) return null;
	return { ...normalizeSbtcDeposit(row), status: "COMPLETED" };
}

export type SbtcDepositByTxidReader = (
	bitcoinTxid: string,
) => Promise<SbtcDepositDetail | null>;

export type SbtcSummary = {
	total_deposits: number;
	total_withdrawals_requested: number;
	total_withdrawals_accepted: number;
	total_withdrawals_rejected: number;
	/**
	 * BTC that should still sit in the peg, in sats (bigint-safe string):
	 *
	 *   SUM(completed-deposit.amount)
	 *   − SUM(withdrawal-create.amount + withdrawal-accept.fee)
	 *       over canonical request_ids that have a canonical withdrawal-accept.
	 *
	 * A `withdrawal-accept` print carries no `amount`, so the amount comes from the
	 * `withdrawal-create` of the same request_id. The contract locks `amount +
	 * max_fee` at create and, on accept, burns it all and mints `max_fee − fee`
	 * back: the supply drops by `amount + fee`, and the peg pays `amount` to the
	 * user and `fee` to Bitcoin miners. Pending requests (created, not yet accepted)
	 * and rejected ones stay in the peg and are not subtracted. Accepts with no
	 * matching create are not subtracted; they are counted in
	 * `unmatched_withdrawal_accepts`. Tracks `sbtc_supply_sats` to within deposit
	 * fees and unmatched accepts.
	 */
	net_peg_flow_sats: string;
	total_locked_sats: string;
	/** `withdrawal-accept` events with no canonical `withdrawal-create` for their
	 *  request_id. Their amounts are unknown, so they are left out of
	 *  net_peg_flow_sats. 0 when the data is complete. */
	unmatched_withdrawal_accepts: number;
	/** Circulating sBTC supply in sats, read authoritatively from the sbtc-token
	 *  `get-total-supply` contract function via our own node; null when the node is
	 *  unset/unreachable. Never reconstructed from decoded event deltas. */
	sbtc_supply_sats: string | null;
};

export type SbtcSummaryResponse = {
	summary: SbtcSummary;
	tip: IndexTip;
	notes?: string;
};

export type SbtcSummaryReader = (opts?: {
	db?: Kysely<Database>;
}) => Promise<SbtcSummary>;

type SbtcSummaryDbRow = {
	total_deposits: string | number;
	total_withdrawals_requested: string | number;
	total_withdrawals_accepted: string | number;
	total_withdrawals_rejected: string | number;
	sum_deposits_sats: string;
	sum_settled_sats: string;
	matched_accepts: string | number;
};

export type SbtcSupplyReader = () => Promise<string | null>;

const SBTC_TOKEN_CONTRACT =
	"SM3VDXK3WZZSA84XXFKAFAF15NNZX32CTSG82JFQ4.sbtc-token";

/**
 * Authoritative circulating sBTC supply (sats), read from sbtc-token
 * `get-total-supply` on our own Stacks node (`STACKS_NODE_RPC_URL`). Returns null
 * — never throws and never a wrong number — when the node is unset/unreachable or
 * the response is unexpected, so a node hiccup degrades to "unknown", not a 500.
 */
export async function readSbtcTokenSupply(opts?: {
	rpcUrl?: string;
	fetchImpl?: typeof fetch;
}): Promise<string | null> {
	const rpcUrl = opts?.rpcUrl ?? process.env.STACKS_NODE_RPC_URL;
	if (!rpcUrl) return null;
	const [address, name] = SBTC_TOKEN_CONTRACT.split(".");
	const doFetch = opts?.fetchImpl ?? fetch;
	try {
		const res = await doFetch(
			`${rpcUrl.replace(/\/+$/, "")}/v2/contracts/call-read/${address}/${name}/get-total-supply`,
			{
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ sender: address, arguments: [] }),
				signal: AbortSignal.timeout(5000),
			},
		);
		if (!res.ok) return null;
		const data = (await res.json()) as { okay?: boolean; result?: string };
		if (!data.okay || !data.result) return null;
		const cv = deserializeCVBytes(data.result);
		if (cv.type === "ok" && cv.value.type === "uint") {
			return cv.value.value.toString();
		}
		return null;
	} catch {
		return null;
	}
}

export async function readSbtcSummary(opts?: {
	db?: Kysely<Database>;
}): Promise<SbtcSummary> {
	const db = opts?.db ?? getSourceReadDb();

	// One scan of canonical peg events (the CTE is materialized once; the table is
	// tens of thousands of rows, so no extra index is needed beyond the existing
	// partial sbtc_events_request_id_idx). withdrawal-accept rows carry no amount,
	// so each canonical accept is joined to its canonical withdrawal-create on
	// request_id. DISTINCT ON keeps the join one-to-one if a request_id repeats.
	// amount/fee are text; cast to numeric for SUM and return as text.
	const { rows } = await sql<SbtcSummaryDbRow>`
		WITH peg AS (
			SELECT topic, request_id, amount, fee
			FROM sbtc_events
			WHERE canonical = true
				AND topic IN ('completed-deposit', 'withdrawal-create', 'withdrawal-accept', 'withdrawal-reject')
		),
		creates AS (
			SELECT DISTINCT ON (request_id) request_id, amount
			FROM peg
			WHERE topic = 'withdrawal-create' AND request_id IS NOT NULL
			ORDER BY request_id
		),
		settled AS (
			SELECT
				c.amount::numeric + COALESCE(a.fee, '0')::numeric AS out_sats
			FROM (
				SELECT DISTINCT ON (request_id) request_id, fee
				FROM peg
				WHERE topic = 'withdrawal-accept' AND request_id IS NOT NULL
				ORDER BY request_id
			) a
			JOIN creates c USING (request_id)
			WHERE c.amount IS NOT NULL
		)
		SELECT
			COUNT(*) FILTER (WHERE topic = 'completed-deposit')::int AS total_deposits,
			COUNT(*) FILTER (WHERE topic = 'withdrawal-create')::int AS total_withdrawals_requested,
			COUNT(*) FILTER (WHERE topic = 'withdrawal-accept')::int AS total_withdrawals_accepted,
			COUNT(*) FILTER (WHERE topic = 'withdrawal-reject')::int AS total_withdrawals_rejected,
			COALESCE(SUM(COALESCE(amount, '0')::numeric) FILTER (WHERE topic = 'completed-deposit'), 0)::text AS sum_deposits_sats,
			(SELECT COALESCE(SUM(out_sats), 0)::text FROM settled) AS sum_settled_sats,
			(SELECT COUNT(*) FROM settled)::int AS matched_accepts
		FROM peg
	`.execute(db);
	// Single-row aggregate over zero rows still returns one all-zero row.
	const row = rows[0] as SbtcSummaryDbRow;

	const netFlow = BigInt(row.sum_deposits_sats) - BigInt(row.sum_settled_sats);
	const accepted = Number(row.total_withdrawals_accepted);

	return {
		total_deposits: Number(row.total_deposits),
		total_withdrawals_requested: Number(row.total_withdrawals_requested),
		total_withdrawals_accepted: Number(row.total_withdrawals_accepted),
		total_withdrawals_rejected: Number(row.total_withdrawals_rejected),
		net_peg_flow_sats: netFlow.toString(),
		total_locked_sats: netFlow.toString(),
		unmatched_withdrawal_accepts: accepted - Number(row.matched_accepts),
		// Circulating supply is authoritative on-chain, not reconstructed from
		// decoded event deltas (token mint/burn coverage is incomplete + the
		// withdrawal-request burn/mint pairing inflates burns). getSbtcSummaryResponse
		// fills this from the sbtc-token get-total-supply node read.
		sbtc_supply_sats: null,
	};
}

export const SBTC_SUMMARY_CACHE_TTL_MS = 60_000;
export const SBTC_SUMMARY_CACHE_STALE_MS = 10 * 60_000;

type SbtcSummaryCacheValue = readonly [SbtcSummary, string | null];

let summaryCacheEntry: {
	value: SbtcSummaryCacheValue;
	expiresAt: number;
	staleUntil: number;
} | null = null;
let summaryCacheInflight: Promise<SbtcSummaryCacheValue> | null = null;

export function resetSbtcSummaryCache(): void {
	summaryCacheEntry = null;
	summaryCacheInflight = null;
}

function startSbtcSummaryRefresh(
	reader: SbtcSummaryReader,
	readSupply: SbtcSupplyReader,
	now: () => number,
): Promise<SbtcSummaryCacheValue> {
	if (!summaryCacheInflight) {
		const pending = Promise.all([reader(), readSupply()]).then(
			(value) => {
				if (summaryCacheInflight === pending) {
					const settledAt = now();
					summaryCacheEntry = {
						value,
						expiresAt: settledAt + SBTC_SUMMARY_CACHE_TTL_MS,
						staleUntil: settledAt + SBTC_SUMMARY_CACHE_STALE_MS,
					};
					summaryCacheInflight = null;
				}
				return value;
			},
			(err) => {
				if (summaryCacheInflight === pending) {
					summaryCacheInflight = null;
				}
				throw err;
			},
		);
		summaryCacheInflight = pending;
	}
	return summaryCacheInflight;
}

async function loadSbtcSummaryPair(
	reader: SbtcSummaryReader,
	readSupply: SbtcSupplyReader,
	useCache: boolean,
	now: () => number,
): Promise<SbtcSummaryCacheValue> {
	if (!useCache) {
		return Promise.all([reader(), readSupply()]);
	}
	const ts = now();
	if (summaryCacheEntry && ts < summaryCacheEntry.expiresAt) {
		return summaryCacheEntry.value;
	}
	const inflight = startSbtcSummaryRefresh(reader, readSupply, now);
	if (summaryCacheEntry && ts < summaryCacheEntry.staleUntil) {
		inflight.catch(() => {});
		return summaryCacheEntry.value;
	}
	return inflight;
}

export async function getSbtcSummaryResponse(opts: {
	tip: IndexTip;
	readSbtcSummary?: SbtcSummaryReader;
	readSbtcSupply?: SbtcSupplyReader;
	decoderEnabled?: boolean;
	cache?: boolean;
	now?: () => number;
}): Promise<SbtcSummaryResponse> {
	const note =
		(opts.decoderEnabled ?? isSbtcDecoderEnabled())
			? undefined
			: SBTC_DISABLED_NOTE;
	const reader = opts.readSbtcSummary ?? readSbtcSummary;
	const readSupply = opts.readSbtcSupply ?? readSbtcTokenSupply;
	const useCache =
		opts.cache ??
		(opts.readSbtcSummary === undefined && opts.readSbtcSupply === undefined);
	const [summary, sbtcSupply] = await loadSbtcSummaryPair(
		reader,
		readSupply,
		useCache,
		opts.now ?? Date.now,
	);
	const unmatched = summary.unmatched_withdrawal_accepts;
	const notes = [
		note,
		unmatched > 0
			? `${unmatched} withdrawal-accept event${unmatched === 1 ? " has" : "s have"} no withdrawal-create for their request_id, so ${unmatched === 1 ? "its amount is" : "their amounts are"} not subtracted from net_peg_flow_sats.`
			: undefined,
	]
		.filter(Boolean)
		.join(" ");
	return {
		summary: { ...summary, sbtc_supply_sats: sbtcSupply },
		tip: opts.tip,
		...(notes ? { notes } : {}),
	};
}
