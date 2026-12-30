import type { FieldOp } from "./ops.ts";
import type { ErasedChainReadClient } from "./runtime/chain-read.ts";
import type {
	ColumnType,
	SubgraphColumn,
	SubgraphSchema,
	SubgraphTable,
	TxMeta,
} from "./types.ts";

/** Maps a ColumnType string literal to its TypeScript equivalent */
export type ColumnToTS<T extends string> = T extends "uint" | "int"
	? bigint
	: T extends "text" | "principal" | "timestamp"
		? string
		: T extends "boolean"
			? boolean
			: T extends "jsonb"
				? Record<string, unknown>
				: unknown;

/** Infer TS type for a single column definition, respecting nullable */
export type InferColumnType<C extends SubgraphColumn> =
	C["type"] extends ColumnType
		? C["nullable"] extends true
			? ColumnToTS<C["type"]> | null
			: ColumnToTS<C["type"]>
		: unknown;

/** Shape of system columns on every returned row (camelCase, underscore-prefixed) */
export interface SystemRow {
	_id: string;
	_blockHeight: bigint;
	_txId: string;
	_createdAt: string;
}

/** Infer the row shape for a single table definition */
export type InferTableRow<T extends SubgraphTable> = SystemRow & {
	[K in keyof T["columns"]]: InferColumnType<T["columns"][K]>;
};

/** Comparison operators for a scalar value */
export type ComparisonFilter<T> = {
	eq?: T;
	neq?: T;
	gt?: T;
	gte?: T;
	lt?: T;
	lte?: T;
	/** Match any value in the set. */
	in?: T[];
	/** Match none of the values in the set. */
	notIn?: T[];
	/** SQL ILIKE pattern (case-insensitive); `%`/`_` wildcards. Strings only. */
	like?: string;
};

/** Where clause — each column accepts a scalar (eq) or comparison object */
export type WhereInput<TRow> = {
	[K in keyof TRow]?: TRow[K] | ComparisonFilter<TRow[K]>;
};

/**
 * No-prefix aliases for system columns accepted in where/orderBy inputs.
 * Both `_blockHeight` and `blockHeight` are valid — serializer handles mapping.
 */
export type SystemWhereAliases = {
	blockHeight?: bigint | ComparisonFilter<bigint>;
	txId?: string | ComparisonFilter<string>;
	createdAt?: string | ComparisonFilter<string>;
	id?: string | ComparisonFilter<string>;
};

export type SystemOrderByAliases = {
	blockHeight?: "asc" | "desc";
	txId?: "asc" | "desc";
	createdAt?: "asc" | "desc";
	id?: "asc" | "desc";
};

export interface FindManyOptions<TRow> {
	where?: WhereInput<TRow> & SystemWhereAliases;
	/**
	 * Single-column object, e.g. `{ price: "desc" }`. `/v1` sorts by one
	 * column only (the keyset cursor pairs it with `_id` as a tiebreaker) —
	 * a second key throws at call time, since a plain object type can't
	 * reject "more than one key" at compile time.
	 */
	orderBy?: { [K in keyof TRow]?: "asc" | "desc" } & SystemOrderByAliases;
	limit?: number;
	/** Resume from a previous page's `nextCursor`. */
	cursor?: string;
	fields?: (keyof TRow & string)[];
}

/** Wire tip: chain height, subgraph's processed height, and the gap between
 *  them — same object on every `/v1` row/page response. */
export interface SubgraphTip {
	block_height: number;
	subgraph_height: number;
	blocks_behind: number;
}

/** A page of rows from `findMany`, keyset-paginated. `nextCursor` is set on
 *  every page that returned rows and `null` only on an empty page; pass it
 *  back as `cursor` to resume (tail with `cursor = nextCursor ?? cursor`). */
export interface FindManyPage<TRow> {
	rows: TRow[];
	nextCursor: string | null;
	tip: SubgraphTip;
}

/** Options for the realtime row stream (SSE). */
export interface SubscribeOptions<TRow> {
	/** Same column filters as `findMany`, applied server-side per row. */
	where?: WhereInput<TRow> & SystemWhereAliases;
	/** Replay rows from this block height, then tail live. Omit for go-forward only. */
	since?: number;
	/** Called on stream/connection errors. */
	onError?: (err: unknown) => void;
}

type NumericKeys<TRow> = {
	[K in keyof TRow]-?: NonNullable<TRow[K]> extends bigint ? K : never;
}[keyof TRow] &
	string;

type AnyKey<TRow> = keyof TRow & string;

/** Aggregate request spec. SUM/MIN/MAX restricted to numeric columns. */
export interface AggregateSpec<TRow> {
	count?: boolean;
	countDistinct?: AnyKey<TRow>[];
	sum?: NumericKeys<TRow>[];
	min?: NumericKeys<TRow>[];
	max?: NumericKeys<TRow>[];
	where?: WhereInput<TRow> & SystemWhereAliases;
}

type ColsOf<A, K extends keyof A> = A[K] extends readonly (infer C extends
	string)[]
	? C
	: never;

/**
 * Result shape inferred from an `AggregateSpec`. Each block is present only when
 * the corresponding spec key was provided. Counts are numbers; sum/min/max are
 * lossless strings (min/max nullable over an empty/all-null set).
 */
export type AggregateResult<
	TRow,
	A extends AggregateSpec<TRow>,
> = (A["count"] extends true ? { count: number } : unknown) &
	(A["countDistinct"] extends readonly string[]
		? { countDistinct: Record<ColsOf<A, "countDistinct">, number> }
		: unknown) &
	(A["sum"] extends readonly string[]
		? { sum: Record<ColsOf<A, "sum">, string> }
		: unknown) &
	(A["min"] extends readonly string[]
		? { min: Record<ColsOf<A, "min">, string | null> }
		: unknown) &
	(A["max"] extends readonly string[]
		? { max: Record<ColsOf<A, "max">, string | null> }
		: unknown);

export interface SubgraphTableClient<TRow> {
	/**
	 * List rows. `fields` narrows BOTH the wire payload and the return type:
	 * the server projects the SELECT to exactly those columns, so an
	 * unrequested field is physically absent — reading it is a compile error,
	 * not `undefined`. The `const` type parameter keeps the literal field
	 * names without `as const` at the call site (same pattern as `aggregate`).
	 */
	findMany<
		const F extends readonly (keyof TRow & string)[] = readonly (keyof TRow &
			string)[],
	>(
		options?: Omit<FindManyOptions<TRow>, "fields"> & { fields?: F },
	): Promise<FindManyPage<Pick<TRow, F[number]>>>;
	count(where?: WhereInput<TRow> & SystemWhereAliases): Promise<number>;
	/**
	 * Scalar aggregates over the filtered set. SUM/MIN/MAX accept numeric columns
	 * only (compile-time enforced). The result type is narrowed from the spec —
	 * no `as const` needed thanks to the `const` type parameter. SUM/MIN/MAX are
	 * lossless strings; counts are numbers.
	 */
	aggregate<const A extends AggregateSpec<TRow>>(
		spec: A,
	): Promise<AggregateResult<TRow, A>>;
	/**
	 * Stream rows as they're indexed over Server-Sent Events. `onRow` fires for
	 * each new row (block-cadence). Returns an unsubscribe function that closes
	 * the connection. Requires a global `EventSource` (browsers, Node >= 22).
	 */
	subscribe(
		onRow: (row: TRow) => void,
		options?: SubscribeOptions<TRow>,
	): () => void;
}

type IsGeneratedColumn<C> = C extends { generated: string } ? true : false;

type IsOptionalColumn<C> = C extends { nullable: true }
	? true
	: C extends { default: string | number | boolean }
		? true
		: false;

/**
 * Like `InferColumnType` but for WRITE inputs: numeric (`uint`/`int`) columns
 * also accept a plain `number` (the runtime coerces to bigint). Reads stay
 * strict `bigint` via `InferColumnType`, so handlers still get exact types back.
 */
export type WriteColumnType<C extends SubgraphColumn> = C["type"] extends
	| "uint"
	| "int"
	? C["nullable"] extends true
		? bigint | number | null
		: bigint | number
	: InferColumnType<C>;

/**
 * Row shape accepted by `ctx.insert`. System columns (`_id`, `_blockHeight`,
 * `_txId`, `_createdAt`) and generated columns are omitted — the runtime and
 * database populate them. Nullable and defaulted columns are optional; all
 * others required.
 */
export type WriteRow<T extends SubgraphTable> = {
	[K in keyof T["columns"] as IsGeneratedColumn<T["columns"][K]> extends true
		? never
		: IsOptionalColumn<T["columns"][K]> extends true
			? never
			: K]: WriteColumnType<T["columns"][K]>;
} & {
	[K in keyof T["columns"] as IsGeneratedColumn<T["columns"][K]> extends true
		? never
		: IsOptionalColumn<T["columns"][K]> extends true
			? K
			: never]?: WriteColumnType<T["columns"][K]>;
};

/** Value or field operation accepted for a column in upsert. */
export type UpsertColumnType<C extends SubgraphColumn> =
	| WriteColumnType<C>
	| FieldOp<"once", WriteColumnType<C>>
	| (C["type"] extends "uint" | "int"
			? FieldOp<"add" | "min" | "max", bigint | number>
			: C["type"] extends "text" | "timestamp"
				? FieldOp<"min" | "max", string>
				: never);

/** Partial row of values or field operations accepted by upsert. */
export type UpsertRow<T extends SubgraphTable> = {
	[K in keyof T["columns"] as IsGeneratedColumn<T["columns"][K]> extends true
		? never
		: K]?: UpsertColumnType<T["columns"][K]>;
};

type TableName<S extends SubgraphSchema> = keyof S & string;
type RowWhere<S extends SubgraphSchema, T extends TableName<S>> = WhereInput<
	InferTableRow<S[T]>
>;

/** Precomputed UTC calendar fields derived from a Unix timestamp in seconds. */
export interface BlockUtcFields {
	/** UTC calendar date formatted as `YYYY-MM-DD`. */
	utcDate: string;
	/** UTC calendar date and hour formatted as `YYYY-MM-DDTHH`. */
	utcHour: string;
	/** UTC midnight Unix timestamp in seconds for the block's day. */
	dayTimestamp: number;
}

/** Derives deterministic UTC date, hour, and midnight timestamp from Unix seconds. */
export function deriveBlockUtcFields(timestamp: number): BlockUtcFields {
	if (!Number.isFinite(timestamp) || timestamp <= 0) {
		return {
			utcDate: "1970-01-01",
			utcHour: "1970-01-01T00",
			dayTimestamp: 0,
		};
	}
	const sec = Math.floor(timestamp);
	const days = Math.floor(sec / 86_400);
	const dayTimestamp = days * 86_400;
	const hour = Math.floor((sec - dayTimestamp) / 3_600);

	const z = days + 719_468;
	const era = Math.floor((z >= 0 ? z : z - 146_096) / 146_097);
	const doe = z - era * 146_097;
	const yoe = Math.floor(
		(doe -
			Math.floor(doe / 1_460) +
			Math.floor(doe / 36_524) -
			Math.floor(doe / 146_096)) /
			365,
	);
	const y = yoe + era * 400;
	const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
	const mp = Math.floor((5 * doy + 2) / 153);
	const d = doy - Math.floor((153 * mp + 2) / 5) + 1;
	const m = mp + (mp < 10 ? 3 : -9);
	const year = y + (m <= 2 ? 1 : 0);

	const yyyy = String(year).padStart(4, "0");
	const mm = String(m).padStart(2, "0");
	const dd = String(d).padStart(2, "0");
	const hh = String(hour).padStart(2, "0");
	const utcDate = `${yyyy}-${mm}-${dd}`;
	return {
		utcDate,
		utcHour: `${utcDate}T${hh}`,
		dayTimestamp,
	};
}

/**
 * Schema-typed handler context. Mirrors the runtime `SubgraphContext` but
 * checks table names against `S` and row/where shapes against each table's
 * columns. The runtime passes the concrete (untyped) context — this facade is
 * type-level only.
 */
export interface TypedSubgraphContext<S extends SubgraphSchema> {
	block: {
		height: number;
		hash: string;
		timestamp: number;
		burnBlockHeight: number;
		/** Nakamoto StacksBlockId, when the block row carries one. */
		indexBlockHash?: string | null;
		/** UTC date string (`YYYY-MM-DD`) derived from `timestamp`. */
		utcDate: string;
		/** UTC hour string (`YYYY-MM-DDTHH`) derived from `timestamp`. */
		utcHour: string;
		/** UTC midnight Unix timestamp in seconds derived from `timestamp`. */
		dayTimestamp: number;
	};
	tx: TxMeta;
	/**
	 * Read-only contract calls pinned to this block. Erased here for the same
	 * reason as on `SubgraphContext`: an ABI-generic method on a structurally
	 * compared interface exceeds TS's instantiation budget. Wrap it with
	 * `readContractAt(ctx, id, abi)` for full ABI typing at the call site.
	 */
	client: ErasedChainReadClient;
	/**
	 * Queues a new row for a table.
	 *
	 * Writes are batched and applied together when the block commits.
	 * `_block_height` and `_tx_id` are filled in for you.
	 */
	insert<T extends TableName<S>>(table: T, row: WriteRow<S[T]>): void;
	/**
	 * Queues an update to the rows matching `where`.
	 *
	 * `set` holds only the columns to change.
	 */
	update<T extends TableName<S>>(
		table: T,
		where: RowWhere<S, T>,
		set: Partial<WriteRow<S[T]>>,
	): void;
	/**
	 * Inserts a row, or updates matching rows with values or field ops.
	 *
	 * `key` must match a unique constraint (`unique: true` or `uniqueKeys`) on
	 * the table. Omitted columns use their default on insert and preserve their
	 * existing value on conflict. Use `add()`, `min()`, `max()`, and `once()`
	 * for atomic conflict resolution.
	 */
	upsert<T extends TableName<S>>(
		table: T,
		key: Partial<WriteRow<S[T]>>,
		values: UpsertRow<S[T]>,
	): void;
	/** Queues deletion of the rows matching `where`. */
	delete<T extends TableName<S>>(table: T, where: RowWhere<S, T>): void;
	/**
	 * Returns the first row matching `where`, or `null`.
	 *
	 * Reads see the writes queued earlier in the same block, and rows come back
	 * in insertion order.
	 */
	findOne<T extends TableName<S>>(
		table: T,
		where: RowWhere<S, T>,
	): Promise<InferTableRow<S[T]> | null>;
	/**
	 * Returns every row matching `where`, in insertion order.
	 *
	 * Reads see the writes queued earlier in the same block.
	 */
	findMany<T extends TableName<S>>(
		table: T,
		where: RowWhere<S, T>,
	): Promise<InferTableRow<S[T]>[]>;
}

/** Infer a typed client object from a subgraph definition shape */
export type InferSubgraphClient<T> = T extends { schema: infer S }
	? {
			[K in keyof S]: S[K] extends SubgraphTable
				? SubgraphTableClient<InferTableRow<S[K]>>
				: never;
		}
	: never;
