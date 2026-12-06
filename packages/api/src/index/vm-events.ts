import { decodeClarityValue } from "@secondlayer/sdk";
import { VM_EVENT_TYPES, type VmEventType } from "@secondlayer/shared";
import { getSourceReadDb, sql } from "@secondlayer/shared/db";
import { resolveTraitContractIds } from "@secondlayer/shared/db/queries/contracts";
import type { RawBuilder } from "kysely";
import {
	encodeOrderedCursor,
	keysetOp,
	sortDirection,
	toIsoOrNull,
} from "./_shared.ts";
import type {
	IndexEvent,
	IndexEventConfig,
	ReadIndexEventsParams,
	ReadIndexEventsResult,
} from "./events.ts";

const PAGINATION_FILTERS = [
	"limit",
	"cursor",
	"from_cursor",
	"from_height",
	"to_height",
	"order",
] as const;

const VM_COMMON = [...PAGINATION_FILTERS, "contract_id", "tx_id"] as const;

export type VmIndexEqualityFilter =
	| "contract_id"
	| "function_name"
	| "map"
	| "var_name"
	| "sender"
	| "caller"
	| "tx_id";

export const VM_INDEX_EVENT_CONFIG = {
	nested_contract_call: {
		columns: [
			"sender",
			"caller",
			"function_name",
			"function_args",
			"raw_result",
		],
		requiredNonNull: ["contract_id", "caller", "function_name"],
		// Every allowed filter must also be an equality filter: the parser only
		// collects equalityFilters, so an allowed-but-not-equality key is accepted
		// and silently ignored (returns the unfiltered feed).
		equalityFilters: [
			"contract_id",
			"function_name",
			"caller",
			"sender",
			"tx_id",
		] as const satisfies readonly VmIndexEqualityFilter[],
		allowedFilters: [...VM_COMMON, "function_name", "caller", "sender"],
	},
	var_set: {
		columns: ["var_name", "raw_value", "decoded"],
		requiredNonNull: ["contract_id", "var_name"],
		equalityFilters: [
			"contract_id",
			"var_name",
			"tx_id",
		] as const satisfies readonly VmIndexEqualityFilter[],
		allowedFilters: [...VM_COMMON, "var_name"],
	},
	map_set: {
		columns: ["map", "raw_key", "raw_value", "decoded"],
		requiredNonNull: ["contract_id", "map"],
		equalityFilters: [
			"contract_id",
			"map",
			"tx_id",
		] as const satisfies readonly VmIndexEqualityFilter[],
		allowedFilters: [...VM_COMMON, "map"],
	},
	map_insert: {
		columns: ["map", "raw_key", "raw_value", "decoded"],
		requiredNonNull: ["contract_id", "map"],
		equalityFilters: [
			"contract_id",
			"map",
			"tx_id",
		] as const satisfies readonly VmIndexEqualityFilter[],
		allowedFilters: [...VM_COMMON, "map"],
	},
	map_delete: {
		columns: ["map", "raw_key", "decoded"],
		requiredNonNull: ["contract_id", "map"],
		equalityFilters: [
			"contract_id",
			"map",
			"tx_id",
		] as const satisfies readonly VmIndexEqualityFilter[],
		allowedFilters: [...VM_COMMON, "map"],
	},
} as const satisfies Record<VmEventType, IndexEventConfig>;

export const VM_INDEX_EVENT_TYPES = [...VM_EVENT_TYPES];

export function isVmIndexEventType(value: string): value is VmEventType {
	return (VM_EVENT_TYPES as readonly string[]).includes(value);
}

const FILTER_EXPR: Record<
	Exclude<VmIndexEqualityFilter, "tx_id">,
	RawBuilder<unknown>
> = {
	contract_id: sql`vm.data->>'contract_identifier'`,
	function_name: sql`vm.data->>'function_name'`,
	map: sql`vm.data->>'map_name'`,
	var_name: sql`vm.data->>'var_name'`,
	sender: sql`vm.data->>'sender'`,
	caller: sql`vm.data->>'caller'`,
};

const COLUMN_EXPR: Record<string, RawBuilder<unknown>> = {
	sender: sql`vm.data->>'sender' AS sender`,
	caller: sql`vm.data->>'caller' AS caller`,
	function_name: sql`vm.data->>'function_name' AS function_name`,
	function_args: sql`vm.data->'function_args' AS function_args`,
	raw_result: sql`vm.data->>'raw_result' AS raw_result`,
	map: sql`vm.data->>'map_name' AS map`,
	var_name: sql`vm.data->>'var_name' AS var_name`,
	raw_key: sql`vm.data->>'raw_key' AS raw_key`,
	raw_value: sql`vm.data->>'raw_value' AS raw_value`,
};

type VmIndexRow = {
	cursor: string;
	block_height: string | number;
	block_time: Date | string | null;
	tx_id: string;
	tx_index: string | number;
	event_index: string | number;
	event_type: VmEventType;
	contract_id: string | null;
	sender?: string | null;
	caller?: string | null;
	function_name?: string | null;
	function_args?: unknown;
	raw_result?: string | null;
	map?: string | null;
	var_name?: string | null;
	raw_key?: string | null;
	raw_value?: string | null;
	tx_sender?: string | null;
	tx_type?: string | null;
	tx_status?: string | null;
	tx_contract_id?: string | null;
	tx_function_name?: string | null;
};

const DECODED_SOURCE_COLUMNS = ["raw_key", "raw_value"] as const;

function buildDecoded(row: VmIndexRow, config: IndexEventConfig) {
	const decoded: { key?: unknown; value?: unknown } = {};
	if (config.columns.includes("raw_key") && row.raw_key != null) {
		decoded.key = decodeClarityValue(row.raw_key);
	}
	if (config.columns.includes("raw_value") && row.raw_value != null) {
		decoded.value = decodeClarityValue(row.raw_value);
	}
	return decoded;
}

function normalizeVmRow(
	row: VmIndexRow,
	config: IndexEventConfig,
	fields?: ReadonlySet<string>,
): IndexEvent {
	const event: IndexEvent = {
		cursor: row.cursor,
		block_height: Number(row.block_height),
		block_time: toIsoOrNull(row.block_time),
		tx_id: row.tx_id,
		tx_index: Number(row.tx_index),
		event_index: Number(row.event_index),
		event_type: row.event_type,
		contract_id: row.contract_id,
	};
	for (const column of config.columns) {
		if (column === "decoded") {
			event.decoded = buildDecoded(row, config);
			continue;
		}
		(event as Record<string, unknown>)[column] = (
			row as Record<string, unknown>
		)[column];
	}
	if (fields) {
		const always = new Set(["cursor", "block_height", "event_type"]);
		for (const key of Object.keys(event)) {
			if (!always.has(key) && !fields.has(key)) {
				delete (event as Record<string, unknown>)[key];
			}
		}
	}
	if (row.tx_sender !== undefined) {
		event.tx_sender = row.tx_sender;
		event.tx_type = row.tx_type;
		event.tx_status = row.tx_status;
		event.tx_contract_id = row.tx_contract_id;
		event.tx_function_name = row.tx_function_name;
	}
	return event;
}

function selectSqlColumns(
	config: IndexEventConfig,
	wanted: ReadonlySet<string> | undefined,
): string[] {
	const requested = wanted
		? config.columns.filter((column) => wanted.has(column))
		: [...config.columns];
	const columns = new Set<string>();
	for (const column of requested) {
		if (column === "decoded") {
			for (const source of DECODED_SOURCE_COLUMNS) {
				if (config.columns.includes(source)) columns.add(source);
			}
		} else {
			columns.add(column);
		}
	}
	return [...columns];
}

export async function readVmIndexEvents(
	params: ReadIndexEventsParams,
): Promise<ReadIndexEventsResult> {
	if (params.toHeight < params.fromHeight) {
		return { events: [], next_cursor: null };
	}
	if (!isVmIndexEventType(params.eventType)) {
		return { events: [], next_cursor: null };
	}

	const config = VM_INDEX_EVENT_CONFIG[params.eventType];
	const db = params.db ?? getSourceReadDb();
	const filters = params.filters ?? {};

	const predicates: RawBuilder<unknown>[] = [
		sql`b.canonical = true`,
		sql`vm.type = ${params.eventType}`,
		sql`vm.block_height >= ${params.fromHeight}`,
		sql`vm.block_height <= ${params.toHeight}`,
		...config.requiredNonNull.map(
			(column) =>
				sql`${FILTER_EXPR[column as keyof typeof FILTER_EXPR]} IS NOT NULL`,
		),
	];

	if (params.after) {
		predicates.push(
			sql`(vm.block_height, vm.ordinal) ${keysetOp(params.order)} (${params.after.block_height}, ${params.after.event_index})`,
		);
	}

	for (const filter of config.equalityFilters) {
		const value = filters[filter as keyof typeof filters];
		if (!value) continue;
		if (filter === "tx_id") {
			predicates.push(
				sql`(vm.block_height, vm.tx_index) = (SELECT block_height, tx_index FROM transactions WHERE tx_id = ${value})`,
			);
			continue;
		}
		const expr = FILTER_EXPR[filter as keyof typeof FILTER_EXPR];
		if (expr) predicates.push(sql`${expr} = ${value}`);
	}

	if (params.contractIds && params.contractIds.length > 0) {
		predicates.push(
			sql`vm.data->>'contract_identifier' IN (${sql.join(
				params.contractIds.map((id) => sql`${id}`),
				sql`, `,
			)})`,
		);
	}

	if (params.trait) {
		const ids = await resolveTraitContractIds(
			db,
			params.trait,
			params.toHeight,
		);
		if (ids.length === 0) return { events: [], next_cursor: null };
		predicates.push(
			sql`vm.data->>'contract_identifier' IN (${sql.join(
				ids.map((id) => sql`${id}`),
				sql`, `,
			)})`,
		);
	}

	const wanted = params.fields ? new Set(params.fields) : undefined;
	const selectedColumns = selectSqlColumns(config, wanted);
	const extraColumns =
		selectedColumns.length > 0
			? sql`, ${sql.join(
					selectedColumns.map((column) => COLUMN_EXPR[column]),
					sql`, `,
				)}`
			: sql``;

	const needsBlockTime = !wanted || wanted.has("block_time");
	const blockTimeSelect = needsBlockTime
		? sql`, to_timestamp(b.timestamp) AT TIME ZONE 'UTC' AS block_time`
		: sql``;

	const txSelect = params.withTx
		? sql`, t.sender AS tx_sender, t.type AS tx_type, t.status AS tx_status, t.contract_id AS tx_contract_id, t.function_name AS tx_function_name`
		: sql``;

	const { rows } = await sql<VmIndexRow>`
		SELECT
			vm.block_height::text || ':' || vm.ordinal::text AS cursor,
			vm.block_height,
			vm.ordinal AS event_index,
			vm.type AS event_type,
			COALESCE(t.tx_id, '') AS tx_id,
			vm.tx_index,
			vm.data->>'contract_identifier' AS contract_id
			${blockTimeSelect}${extraColumns}${txSelect}
		FROM vm_events vm
		INNER JOIN blocks b
			ON b.height = vm.block_height
		LEFT JOIN transactions t
			ON t.block_height = vm.block_height AND t.tx_index = vm.tx_index
		WHERE ${sql.join(predicates, sql` AND `)}
		ORDER BY vm.block_height ${sortDirection(params.order)}, vm.ordinal ${sortDirection(params.order)}
		LIMIT ${params.limit + 1}
	`.execute(db);

	const pageRows = rows.slice(0, params.limit);
	const firstRow = pageRows.at(0);
	const lastRow = pageRows.at(-1);
	const span =
		firstRow && lastRow
			? {
					from: {
						block_height: Number(firstRow.block_height),
						event_index: Number(firstRow.event_index),
					},
					to: {
						block_height: Number(lastRow.block_height),
						event_index: Number(lastRow.event_index),
					},
				}
			: undefined;

	return {
		events: pageRows.map((row) => normalizeVmRow(row, config, wanted)),
		next_cursor: lastRow
			? encodeOrderedCursor(
					{
						block_height: Number(lastRow.block_height),
						event_index: Number(lastRow.event_index),
					},
					params.order,
				)
			: null,
		span,
	};
}
