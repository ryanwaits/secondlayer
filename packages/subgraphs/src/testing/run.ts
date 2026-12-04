import { toJsonSafe } from "@secondlayer/shared/streams-rows";
import { camelizeKeys } from "../print-schema.ts";
import {
	decodeFunctionArgs,
	decodeRawResult,
	decodeStateHex,
	mapAbiTypes,
} from "../runtime/runner.ts";
import { printFieldEquals } from "../runtime/source-matcher.ts";
import type { SubgraphFilter, SubgraphSchema } from "../types.ts";
import {
	type TxMeta,
	buildEvent,
	createTestContext,
	defaultTx,
} from "./harness.ts";

/**
 * Shared subgraph test run — payload map + in-memory handlers + fail-closed
 * EMPTY_MAPPING. CLI and MCP both call this; cassette/fetch/print stay in the
 * CLI, Index fetch stays in each caller.
 */

/** Structural Index event row (avoids an SDK dep on this package). */
export interface IndexEventRow {
	event_type: string;
	contract_id?: string | null;
	/** Print events carry `{ topic, value }`; other types vary. */
	payload?: unknown;
	sender?: unknown;
	recipient?: unknown;
	amount?: unknown;
	asset_identifier?: unknown;
	value?: unknown;
	cursor?: string;
	[key: string]: unknown;
}

/** Structural Index contract-call row. */
export interface IndexContractCallRow {
	sender: string;
	contract_id?: string | null;
	function_name?: string | null;
	args?: unknown;
	result?: unknown;
	result_hex?: unknown;
	tx_id: string;
	status: string;
	cursor?: string;
	[key: string]: unknown;
}

export type IndexTestRow = IndexEventRow | IndexContractCallRow;

export interface SubgraphTestSource {
	type: string;
	contractId?: string | readonly string[];
	topic?: string;
	where?: Record<string, string | readonly string[]>;
	functionName?: string;
	abi?: unknown;
	trait?: string;
	sender?: string;
	recipient?: string;
	assetIdentifier?: string;
	map?: string;
	varName?: string;
	caller?: string;
}

/** A handler exception captured during a test or probe run. */
export interface HandlerError {
	source: string;
	txId: string;
	blockHeight: number;
	error: string;
	stack?: string;
}

const MAX_HANDLER_ERRORS = 20;

function recordHandlerError(
	errors: HandlerError[],
	entry: Omit<HandlerError, "error" | "stack">,
	err: unknown,
): void {
	if (errors.length >= MAX_HANDLER_ERRORS) return;
	errors.push({
		...entry,
		error: err instanceof Error ? err.message : String(err),
		...(err instanceof Error && err.stack ? { stack: err.stack } : {}),
	});
}

function blockMetaFromRow(row: IndexTestRow): {
	height?: number;
	hash?: string;
	timestamp?: number;
} {
	const r = row as Record<string, unknown>;
	const time =
		typeof r.block_time === "string" ? Date.parse(r.block_time) : Number.NaN;
	return {
		...(typeof r.block_height === "number" ? { height: r.block_height } : {}),
		...(typeof r.block_hash === "string" ? { hash: r.block_hash } : {}),
		...(Number.isFinite(time) ? { timestamp: Math.floor(time / 1000) } : {}),
	};
}

/** Per-event IN/OUT trace for `subgraphs preview`. */
export interface EventTrace {
	source: string;
	blockHeight?: number;
	txId?: string;
	/** Camelized event.data keys (or contract-call field names). */
	inKeys: string[];
	/** Tables written by this event; empty when the mapping wrote nothing. */
	outs: Array<{ table: string; keys: string[] }>;
}

/** The outcome of a test run: matches, writes, and table rows. */
export interface SubgraphTestResult {
	ok: boolean;
	code?: "EMPTY_MAPPING" | "HANDLER_ERROR" | "NO_EVENTS" | "NO_SOURCES";
	matched: number;
	written: number;
	tables: Array<{
		name: string;
		rows: number;
		sampleRow?: Record<string, unknown>;
	}>;
	firstEvent?: { source: string; data?: unknown };
	hint?: string;
	/** Present when `trace: true`. */
	traces?: EventTrace[];
	/** Keys present on every matched IN and never written to any OUT column. */
	unusedInKeys?: string[];
	/** Handler exceptions (capped at 20); present whenever any handler threw. */
	errors?: HandlerError[];
}

/** A subgraph's schema, handlers, sources, and the events to run. */
export interface RunSubgraphTestInput {
	schema: SubgraphSchema;
	handlers: Record<string, unknown>;
	sources: Record<string, SubgraphTestSource>;
	events: Record<string, IndexTestRow[]>;
	/** Collect per-event IN/OUT traces (preview). */
	trace?: boolean;
}

function stringField(
	r: Record<string, unknown>,
	from: string,
	to: keyof TxMeta,
): Partial<TxMeta> {
	return typeof r[from] === "string" ? { [to]: r[from] } : {};
}

function isEventRow(row: IndexTestRow): row is IndexEventRow {
	return typeof (row as IndexEventRow).event_type === "string";
}

class MissingTxContextError extends Error {
	constructor(txId: string) {
		super(
			`Index row for tx ${txId || "(unknown)"} has no tx_sender, so ctx.tx can't be filled from the chain. Fetch events with txContext: true, or delete the cassette and run again with --from or --recent.`,
		);
		this.name = "MissingTxContextError";
	}
}

function txFromRow(row: IndexTestRow): Partial<TxMeta> {
	const r = row as Record<string, unknown>;
	if (!isEventRow(row)) {
		return {
			...stringField(r, "tx_id", "txId"),
			...stringField(r, "sender", "sender"),
			...stringField(r, "status", "status"),
			...stringField(r, "contract_id", "contractId"),
			...stringField(r, "function_name", "functionName"),
		};
	}
	return {
		...stringField(r, "tx_id", "txId"),
		...stringField(r, "tx_sender", "sender"),
		...stringField(r, "tx_type", "type"),
		...stringField(r, "tx_status", "status"),
		...stringField(r, "tx_contract_id", "contractId"),
		...stringField(r, "tx_function_name", "functionName"),
	};
}

function txFromChainRow(row: IndexTestRow): Partial<TxMeta> {
	const tx = txFromRow(row);
	if (isEventRow(row) && tx.sender === undefined) {
		throw new MissingTxContextError(tx.txId ?? "");
	}
	return tx;
}

function indexPrintWhereAllows(
	where: Record<string, string | readonly string[]> | undefined,
	row: IndexEventRow,
): boolean {
	if (!where) return true;
	const value = (row.payload as { value?: unknown } | null)?.value;
	if (!value || typeof value !== "object" || Array.isArray(value)) return false;
	return Object.entries(where).every(([key, expected]) =>
		printFieldEquals(value as Record<string, unknown>, key, expected),
	);
}

function abiOf(filter: { abi?: unknown } | undefined):
	| {
			variables?: Array<{ name: string; type: unknown }>;
	  }
	| undefined {
	return filter?.abi as never;
}

/** Map an Index event row onto the payload shape a handler expects. */
export function toHandlerPayload(
	filter: { type: string; abi?: unknown } | undefined,
	row: IndexEventRow,
): Record<string, unknown> {
	const tx = defaultTx(txFromRow(row));
	if (row.event_type === "print") {
		const payload = row.payload as { topic?: string | null; value?: unknown };
		// Mirrors runtime/runner.ts print_event: a tuple's own `topic` wins over
		// the row's generic top-level "print".
		const value = payload?.value;
		const tupleTopic =
			value && typeof value === "object" && !Array.isArray(value)
				? (value as Record<string, unknown>).topic
				: undefined;
		return {
			contractId: row.contract_id ?? "",
			topic: tupleTopic ? String(tupleTopic) : (payload?.topic ?? ""),
			data: (camelizeKeys(payload?.value) as Record<string, unknown>) ?? {},
			tx,
		};
	}
	const r = row as Record<string, unknown>;
	if (row.event_type === "var_set") {
		const rawValue = typeof r.raw_value === "string" ? r.raw_value : "";
		return {
			contractId: row.contract_id ?? "",
			varName: typeof r.var_name === "string" ? r.var_name : "",
			rawValue,
			value: decodeStateHex(
				rawValue,
				abiOf(filter)?.variables?.find(
					(v) => v.name === (typeof r.var_name === "string" ? r.var_name : ""),
				)?.type,
			),
			tx,
		};
	}
	if (row.event_type === "nested_contract_call") {
		const argsHex = Array.isArray(r.function_args)
			? r.function_args.filter((a): a is string => typeof a === "string")
			: [];
		return {
			contractId: row.contract_id ?? "",
			sender: typeof r.sender === "string" ? r.sender : null,
			caller: typeof r.caller === "string" ? r.caller : "",
			functionName: typeof r.function_name === "string" ? r.function_name : "",
			args: decodeFunctionArgs(argsHex),
			arguments: argsHex,
			rawResult: typeof r.raw_result === "string" ? r.raw_result : "",
			result: decodeRawResult(r.raw_result),
			tx,
		};
	}
	if (
		row.event_type === "map_set" ||
		row.event_type === "map_insert" ||
		row.event_type === "map_delete"
	) {
		const rawKey = typeof r.raw_key === "string" ? r.raw_key : "";
		const rawValue = typeof r.raw_value === "string" ? r.raw_value : "";
		const map = typeof r.map === "string" ? r.map : "";
		const [keyType, valueType] = mapAbiTypes(
			(filter ?? { type: row.event_type }) as SubgraphFilter,
			map,
		);
		return {
			contractId: row.contract_id ?? "",
			map,
			rawKey,
			key: decodeStateHex(rawKey, keyType),
			...(row.event_type === "map_delete"
				? {}
				: { rawValue, value: decodeStateHex(rawValue, valueType) }),
			tx,
		};
	}
	return {
		...(r.sender !== undefined ? { sender: r.sender } : {}),
		...(r.recipient !== undefined ? { recipient: r.recipient } : {}),
		...(r.amount !== undefined ? { amount: BigInt(String(r.amount)) } : {}),
		...(r.asset_identifier !== undefined
			? { assetIdentifier: r.asset_identifier }
			: {}),
		...(r.value !== undefined ? { tokenId: r.value } : {}),
		tx,
	};
}

/** Map an Index contract-call row onto the ContractCallEvent handler shape. */
export function toContractCallPayload(
	row: IndexContractCallRow,
): Record<string, unknown> {
	return {
		type: "contract_call",
		sender: row.sender,
		contractId: row.contract_id ?? "",
		functionName: row.function_name ?? "",
		args: Array.isArray(row.args) ? row.args : [],
		result: row.result ?? null,
		resultHex: row.result_hex ?? null,
		tx: {
			txId: row.tx_id,
			sender: row.sender,
			type: "contract_call",
			status: row.status,
			contractId: row.contract_id ?? null,
			functionName: row.function_name ?? null,
		},
	};
}

function dataKeysOf(data: unknown): string[] {
	if (data && typeof data === "object" && !Array.isArray(data)) {
		return Object.keys(data as Record<string, unknown>);
	}
	return [];
}

function rowMeta(row: IndexTestRow): {
	blockHeight?: number;
	txId?: string;
} {
	const r = row as Record<string, unknown>;
	return {
		...(typeof r.block_height === "number"
			? { blockHeight: r.block_height }
			: {}),
		...(typeof r.tx_id === "string" ? { txId: r.tx_id } : {}),
	};
}

function inKeysOf(
	filter: SubgraphTestSource | undefined,
	payload: Record<string, unknown>,
): string[] {
	if (filter?.type === "contract_call") {
		return ["functionName", "args", "sender", "contractId"].filter(
			(k) => payload[k] !== undefined,
		);
	}
	return dataKeysOf(payload.data);
}

function unusedInKeysAcross(traces: EventTrace[]): string[] | undefined {
	if (traces.length === 0) return undefined;
	const alwaysIn = new Set(traces[0]?.inKeys ?? []);
	for (const t of traces.slice(1)) {
		const keys = new Set(t.inKeys);
		for (const k of [...alwaysIn]) {
			if (!keys.has(k)) alwaysIn.delete(k);
		}
	}
	const outKeys = new Set<string>();
	for (const t of traces) {
		for (const o of t.outs) {
			for (const k of o.keys) outKeys.add(k);
		}
	}
	const outNormalized = new Set(
		[...outKeys].map((k) => k.replace(/_/g, "").toLowerCase()),
	);
	const unused = [...alwaysIn].filter(
		(k) => !outNormalized.has(k.replace(/_/g, "").toLowerCase()),
	);
	return unused.length > 0 ? unused : undefined;
}

/**
 * Apply local handlers to Index rows in memory. Fail-closed: matched events
 * with zero written rows is EMPTY_MAPPING (the bns-names field-mapping shape).
 */
export async function runSubgraphTest(
	input: RunSubgraphTestInput,
): Promise<SubgraphTestResult> {
	const { schema, handlers, sources, events, trace } = input;
	const sourceNames = Object.keys(sources);
	if (sourceNames.length === 0) {
		return {
			ok: false,
			code: "NO_SOURCES",
			matched: 0,
			written: 0,
			tables: [],
			hint: "No sources to test.",
		};
	}

	const ctx = createTestContext(schema);
	let matched = 0;
	let firstEvent: SubgraphTestResult["firstEvent"];
	const traces: EventTrace[] = [];
	const errors: HandlerError[] = [];

	for (const [name, rows] of Object.entries(events)) {
		const filter = sources[name];
		const handler = handlers[name];
		if (typeof handler !== "function") continue;

		for (const row of rows) {
			const payload =
				filter?.type === "contract_call"
					? toContractCallPayload(row as IndexContractCallRow)
					: toHandlerPayload(filter, row as IndexEventRow);
			if (
				filter?.type === "print_event" &&
				((filter.topic &&
					(payload as { topic?: string }).topic !== filter.topic) ||
					!indexPrintWhereAllows(filter.where, row as IndexEventRow))
			) {
				continue;
			}
			if (!firstEvent) {
				firstEvent = {
					source: name,
					data:
						filter?.type === "contract_call"
							? {
									functionName: (payload as { functionName?: string })
										.functionName,
									args: (payload as { args?: unknown }).args,
								}
							: (payload as { data?: unknown }).data,
				};
			}
			matched++;
			const tx = txFromChainRow(row);
			const checkpoint = ctx.opsCheckpoint();
			try {
				ctx.setBlock(blockMetaFromRow(row));
				ctx.setTx(tx);
				const event = buildEvent(
					filter as Parameters<typeof buildEvent>[0],
					payload as Record<string, unknown>,
					{ tx: ctx.tx },
				);
				await (handler as (e: unknown, c: unknown) => unknown)(event, ctx);
			} catch (err) {
				recordHandlerError(
					errors,
					{
						source: name,
						txId: rowMeta(row).txId ?? "",
						blockHeight: rowMeta(row).blockHeight ?? 0,
					},
					err,
				);
			}
			if (trace) {
				const inserts = ctx.pendingInsertsSince(checkpoint);
				traces.push({
					source: name,
					...rowMeta(row),
					inKeys: inKeysOf(filter, payload),
					outs: inserts.map((i) => ({ table: i.table, keys: i.keys })),
				});
			}
		}
	}

	const tableNames = Object.keys(schema);
	const tables: SubgraphTestResult["tables"] = [];
	let written = 0;
	for (const table of tableNames) {
		const tableRows = await ctx.rows(table as never);
		written += tableRows.length;
		const sample = tableRows[0];
		tables.push({
			name: table,
			rows: tableRows.length,
			...(sample
				? { sampleRow: toJsonSafe(sample) as Record<string, unknown> }
				: {}),
		});
	}

	const fetched = Object.values(events).reduce((n, r) => n + r.length, 0);
	const unusedInKeys = trace ? unusedInKeysAcross(traces) : undefined;
	const traceFields = {
		...(trace ? { traces } : {}),
		...(unusedInKeys ? { unusedInKeys } : {}),
		...(errors.length > 0 ? { errors } : {}),
	};

	if (fetched === 0) {
		return {
			ok: false,
			code: "NO_EVENTS",
			matched: 0,
			written,
			tables,
			hint: "No events matched these sources in the given range. Widen the range or check the source filters.",
			...traceFields,
		};
	}

	if (written === 0 && errors.length > 0) {
		const first = errors[0];
		return {
			ok: false,
			code: "HANDLER_ERROR",
			matched,
			written: 0,
			tables,
			firstEvent: firstEvent
				? { ...firstEvent, data: toJsonSafe(firstEvent.data) }
				: undefined,
			hint: `${errors.length} handler error${errors.length === 1 ? "" : "s"}, no rows written. First (${first?.source}): ${first?.error}`,
			...traceFields,
		};
	}

	if (written === 0) {
		const keys = dataKeysOf(firstEvent?.data);
		const keyPart =
			keys.length > 0
				? ` Observed event.data keys on first event (${firstEvent?.source}): ${keys.join(", ")}.`
				: firstEvent
					? ` First event source: ${firstEvent.source}.`
					: "";
		return {
			ok: false,
			code: "EMPTY_MAPPING",
			matched,
			written: 0,
			tables,
			firstEvent: firstEvent
				? { ...firstEvent, data: toJsonSafe(firstEvent.data) }
				: undefined,
			hint: `${matched} event${matched === 1 ? "" : "s"} matched, but NO rows were written — the shape of the field-mapping bug that ships a 0-row subgraph.${keyPart} Map only observed keys; do not invent fields.`,
			...traceFields,
		};
	}

	// Preview fail-closed: any matched event with 0 OUT rows is EMPTY_MAPPING
	// even when other events wrote (per-event empty mapping).
	if (trace && traces.some((t) => t.outs.length === 0)) {
		const empty = traces.find((t) => t.outs.length === 0);
		const keyPart =
			empty && empty.inKeys.length > 0
				? ` Empty event (${empty.source}) IN keys: ${empty.inKeys.join(", ")}.`
				: "";
		return {
			ok: false,
			code: "EMPTY_MAPPING",
			matched,
			written,
			tables,
			firstEvent: firstEvent
				? { ...firstEvent, data: toJsonSafe(firstEvent.data) }
				: undefined,
			hint: `At least one matched event wrote 0 rows.${keyPart}`,
			...traceFields,
		};
	}

	return {
		ok: true,
		matched,
		written,
		tables,
		firstEvent: firstEvent
			? { ...firstEvent, data: toJsonSafe(firstEvent.data) }
			: undefined,
		...traceFields,
	};
}

/** A subgraph's schema, sources, and handlers, for a probe run. */
export interface ProbeHandlersDef {
	schema: SubgraphSchema;
	sources: Record<string, { type: string; [key: string]: unknown }>;
	handlers: Record<string, unknown>;
}

/** How many events matched and rows a probe wrote. */
export interface ProbeHandlersResult {
	matched: number;
	written: number;
	tables: string[];
	firstEventKeys?: string[];
	code?: "HANDLER_ERROR";
	errors?: HandlerError[];
}

/**
 * Run handlers against pre-built sample payloads in memory (no Index, no
 * Postgres). Deploy uses this with print-schema dummy events to refuse
 * EMPTY_MAPPING before DDL apply.
 */
export async function probeHandlers(
	def: ProbeHandlersDef,
	samples: Array<{ source: string; event: Record<string, unknown> }>,
): Promise<ProbeHandlersResult> {
	const ctx = createTestContext(def.schema);
	let matched = 0;
	let firstEventKeys: string[] | undefined;
	const errors: HandlerError[] = [];

	for (const sample of samples) {
		const filter = def.sources[sample.source];
		if (!filter) continue;
		const handler = def.handlers[sample.source];
		if (typeof handler !== "function") continue;

		if (firstEventKeys === undefined) {
			firstEventKeys = dataKeysOf(sample.event.data);
		}

		matched++;
		try {
			const event = buildEvent(
				filter as Parameters<typeof buildEvent>[0],
				sample.event,
			);
			await (handler as (e: unknown, c: unknown) => unknown)(event, ctx);
		} catch (err) {
			recordHandlerError(
				errors,
				{ source: sample.source, txId: "", blockHeight: 0 },
				err,
			);
		}
	}

	const tables = Object.keys(def.schema);
	let written = 0;
	for (const table of tables) {
		written += (await ctx.rows(table as never)).length;
	}

	return {
		matched,
		written,
		tables,
		...(firstEventKeys !== undefined ? { firstEventKeys } : {}),
		...(written === 0 && errors.length > 0
			? { code: "HANDLER_ERROR" as const }
			: {}),
		...(errors.length > 0 ? { errors } : {}),
	};
}
