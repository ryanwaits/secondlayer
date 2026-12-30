import type { Database } from "@secondlayer/shared/db";
import { type Kysely, type Transaction, sql } from "kysely";
import { type BlockUtcFields, deriveBlockUtcFields } from "../infer.ts";
import { type FieldOpKind, isFieldOp } from "../ops.ts";
import {
	TYPE_MAP,
	effectiveUniqueKeys,
	emitJournalDDL,
} from "../schema/generator.ts";
import type { SubgraphSchema, SubgraphTable } from "../types.ts";

type AnyDb = Kysely<Database> | Transaction<Database>;

/** Reorg journal entries older than this many blocks are prunable — far past
 *  Stacks finality (observed reorg depth is single digits). */
export const JOURNAL_RETENTION_BLOCKS = 300;

/** Schemas whose `_journal` table existence has been ensured this process.
 *  Populated only after a successful flush (a rolled-back CREATE must retry). */
const journalEnsured = new Set<string>();

export interface WriteOp {
	kind: "insert" | "update" | "delete" | "increment";
	table: string;
	data: Record<string, unknown>;
	/** For update: SET clause. For increment: column → signed delta. */
	set?: Record<string, unknown>;
	/** Per-column conflict op kind for keyed upsert writes. */
	fieldOps?: Record<string, FieldOpKind>;
}

const INCREMENT_BATCH_CHUNK_SIZE = 500;
const INC_ROW_IDX_COL = "__sl_idx";

interface IncrementBatchRow {
	idx: number;
	keyPred: string;
	keyLiterals: string[];
	deltaLiterals: string[];
	blockHeightLiteral: string;
	txIdLiteral: string;
}

/**
 * One step of a flush. Most writes are a plain SQL string executed in order.
 * An increment is a PAIR the executor branches on, because closing its
 * lost-update race needs a per-statement rowcount — see
 * {@link SubgraphContext.execStatements} and the rationale on the increment
 * batch in `buildStatements`.
 */
type FlushStatement =
	| string
	| {
			kind: "increment";
			/** `UPDATE … SET c = COALESCE(c,0) + δ WHERE <key>` */
			update: string;
			/** `INSERT … SELECT … WHERE NOT EXISTS (<key>)` */
			insert: string;
			/** Key predicate, for the (unreachable-by-design) error message. */
			keyPred: string;
			table: string;
	  }
	| {
			kind: "increment_batch";
			table: string;
			qualifiedTable: string;
			keyCols: string[];
			deltaCols: string[];
			rows: IncrementBatchRow[];
	  };

export interface FlushWrite {
	op: "insert" | "update" | "delete";
	table: string;
	/** Full row data (for inserts) or where+set merged (for updates). Bigints stringified. */
	row: Record<string, unknown>;
	/** Stable identifier for dedup — `{blockHeight, txId, rowIndex}` */
	pk: { blockHeight: number; txId: string; rowIndex: number };
}

export interface FlushManifest {
	count: number;
	writes: FlushWrite[];
}

import { type ChainReadClient, createChainReadClient } from "./chain-read.ts";

export { deriveBlockUtcFields, type BlockUtcFields };

export interface BlockMetaInput {
	height: number;
	hash: string;
	timestamp: number;
	burnBlockHeight: number;
	/**
	 * Nakamoto StacksBlockId — the identifier `?tip=` accepts, and the only way
	 * to pin a read-only call to THIS block. Null on rows ingested before it
	 * was persisted; `ctx.client.readOnly` refuses to run rather than silently
	 * reading at the node's tip.
	 */
	indexBlockHash?: string | null;
	utcDate?: string;
	utcHour?: string;
	dayTimestamp?: number;
}

export interface BlockMeta extends BlockUtcFields {
	height: number;
	hash: string;
	timestamp: number;
	burnBlockHeight: number;
	/**
	 * Nakamoto StacksBlockId — the identifier `?tip=` accepts, and the only way
	 * to pin a read-only call to THIS block. Null on rows ingested before it
	 * was persisted; `ctx.client.readOnly` refuses to run rather than silently
	 * reading at the node's tip.
	 */
	indexBlockHash?: string | null;
}

export function withBlockUtcFields(block: BlockMetaInput): BlockMeta {
	const derived = deriveBlockUtcFields(block.timestamp);
	return {
		...block,
		utcDate: block.utcDate ?? derived.utcDate,
		utcHour: block.utcHour ?? derived.utcHour,
		dayTimestamp: block.dayTimestamp ?? derived.dayTimestamp,
	};
}

export interface TxMeta {
	txId: string;
	sender: string;
	type: string;
	status: string;
	contractId?: string | null;
	functionName?: string | null;
}

function validateColumnName(name: string): void {
	if (!/^[a-z_][a-z0-9_]*$/i.test(name)) {
		throw new Error(`Invalid column name: ${name}`);
	}
}

/**
 * Runtime context passed to subgraph handlers.
 * Batches writes and flushes them atomically at the end of a block.
 *
 * Row reads (findOne/findMany) are read-your-writes: they overlay the pending
 * ops queue on the DB state, so a handler observes every write queued earlier
 * in the same block. Without this, accumulator patterns (balance = f(existing))
 * silently lose all but the last same-block delta per row (fix-f040 B1).
 */
export class SubgraphContext {
	readonly block: BlockMeta;
	private _tx: TxMeta;
	private readonly db: AnyDb;
	private readonly pgSchemaName: string;
	private readonly subgraphSchema: SubgraphSchema;
	/** Pending writes for this block. `protected` so the in-memory test
	 *  context (`@secondlayer/subgraphs/testing`) can materialize them through
	 *  the SAME overlay this class uses — never a second implementation. */
	protected readonly ops: WriteOp[] = [];
	/**
	 * Record pre-images of keyed mutations into the schema's `_journal` so a
	 * reorg can restore prior row states (fix-f040 B2). Enabled on the live
	 * path only — deep reindex/backfill heights are past finality, and the
	 * journal would just be churn the pruner deletes.
	 */
	private readonly journal: boolean;

	/** Memoized per block; see the `client` getter. */
	protected _client?: ChainReadClient;

	constructor(
		db: AnyDb,
		pgSchemaName: string,
		subgraphSchema: SubgraphSchema,
		block: BlockMetaInput,
		tx: TxMeta,
		journal = false,
	) {
		this.db = db;
		this.pgSchemaName = pgSchemaName;
		this.subgraphSchema = subgraphSchema;
		this.block = withBlockUtcFields(block);
		this._tx = tx;
		this.journal = journal;
	}

	/**
	 * Chain reads pinned to THIS block. Lazily built so a handler that never
	 * reads never touches the node config, and so the in-memory test context
	 * can override it without a node.
	 */
	get client(): ChainReadClient {
		this._client ??= createChainReadClient({
			blockHeight: this.block.height,
			indexBlockHash: this.block.indexBlockHash,
		});
		return this._client;
	}

	get tx(): TxMeta {
		return this._tx;
	}

	/** Update the current transaction context (used by runner between events) */
	setTx(tx: TxMeta): void {
		this._tx = tx;
	}

	insert(table: string, row: Record<string, unknown>): void {
		this.validateTable(table);
		rejectGeneratedColumns(
			"insert",
			table,
			this.subgraphSchema[table],
			Object.keys(row),
		);
		this.ops.push({
			kind: "insert",
			table,
			data: { ...row, _block_height: this.block.height, _tx_id: this._tx.txId },
		});
	}

	update(
		table: string,
		where: Record<string, unknown>,
		set: Record<string, unknown>,
	): void {
		this.validateTable(table);
		rejectGeneratedColumns(
			"update",
			table,
			this.subgraphSchema[table],
			Object.keys(set),
		);
		this.ops.push({ kind: "update", table, data: where, set });
	}

	upsert(
		table: string,
		key: Record<string, unknown>,
		row: Record<string, unknown>,
	): void {
		this.validateTable(table);
		const tableDef = this.subgraphSchema[table];
		if (!tableDef) return;
		const normalized = normalizeUpsertFields(table, tableDef, key, row);
		this.ops.push({
			kind: "insert",
			table,
			data: {
				...normalized.data,
				_block_height: this.block.height,
				_tx_id: this._tx.txId,
				_upsert_keys: normalized.keyColumns,
			},
			...(normalized.fieldOps ? { fieldOps: normalized.fieldOps } : {}),
		});
	}

	delete(table: string, where: Record<string, unknown>): void {
		this.validateTable(table);
		this.ops.push({ kind: "delete", table, data: where });
	}

	/**
	 * Atomic counter update — the blessed accumulator primitive. Compiles to
	 * `INSERT ... ON CONFLICT (key) DO UPDATE SET col = COALESCE(t.col,0) + delta`,
	 * so deltas commute: same-block, replayed-in-order, and concurrent updates
	 * all land correctly without read-modify-write. Missing row inserts the
	 * delta as the initial value. Requires a uniqueKeys constraint matching
	 * `key`; deltas may be negative.
	 */
	increment(
		table: string,
		key: Record<string, unknown>,
		deltas: Record<string, bigint | number>,
	): void {
		this.validateTable(table);
		const tableDef = this.subgraphSchema[table];
		const keyColumns = Object.keys(key);
		rejectGeneratedColumns("increment", table, tableDef, keyColumns);
		rejectGeneratedColumns("increment", table, tableDef, Object.keys(deltas));
		const hasUniqueConstraint = (
			tableDef ? effectiveUniqueKeys(tableDef) : []
		).some(
			(uk) =>
				uk.length === keyColumns.length &&
				uk.every((c) => keyColumns.includes(c)),
		);
		if (!hasUniqueConstraint) {
			throw new Error(
				`increment("${table}") requires a uniqueKeys constraint on [${keyColumns.join(", ")}]`,
			);
		}
		for (const [col, v] of Object.entries(deltas)) {
			validateColumnName(col);
			if (keyColumns.includes(col)) {
				throw new Error(`increment("${table}"): "${col}" is a key column`);
			}
			if (typeof v !== "bigint" && typeof v !== "number") {
				throw new Error(
					`increment("${table}"): delta for "${col}" must be bigint or number`,
				);
			}
		}
		this.ops.push({
			kind: "increment",
			table,
			data: {
				...key,
				_block_height: this.block.height,
				_tx_id: this._tx.txId,
				_upsert_keys: keyColumns,
			},
			set: { ...deltas },
		});
	}

	/** Current length of the pending-ops queue. Pair with {@link rollbackTo}. */
	opsCheckpoint(): number {
		return this.ops.length;
	}

	/**
	 * Discard ops queued after a checkpoint. The runner wraps each handler
	 * invocation so a thrown handler contributes nothing — without this, a
	 * transfer handler that debited then threw flushes a one-sided debit
	 * (fix-f040 B6).
	 */
	rollbackTo(checkpoint: number): void {
		if (checkpoint < 0 || checkpoint > this.ops.length) return;
		this.ops.length = checkpoint;
	}

	enqueueOps(ops: readonly WriteOp[]): void {
		for (const op of ops) {
			this.validateTable(op.table);
			if (
				op.kind !== "insert" &&
				op.kind !== "update" &&
				op.kind !== "delete" &&
				op.kind !== "increment"
			) {
				throw new Error(`Invalid WriteOp kind: ${String(op.kind)}`);
			}
			if (!op.data || typeof op.data !== "object" || Array.isArray(op.data)) {
				throw new Error(`Invalid WriteOp data for table "${op.table}"`);
			}
			for (const col of Object.keys(op.data)) {
				validateColumnName(col);
			}
			if (op.kind === "insert") {
				const rawUpsertKeys = op.data._upsert_keys;
				const tableDef = this.subgraphSchema[op.table];
				rejectGeneratedColumns(
					rawUpsertKeys !== undefined ? "upsert" : "insert",
					op.table,
					tableDef,
					Object.keys(op.data).filter((k) => !isSystemColumn(k)),
				);
				let resolvedFieldOps: Record<string, FieldOpKind> | undefined;
				const nextData: Record<string, unknown> = {};
				if (rawUpsertKeys !== undefined) {
					if (
						!Array.isArray(rawUpsertKeys) ||
						!rawUpsertKeys.every((k): k is string => typeof k === "string")
					) {
						throw new Error(`Invalid _upsert_keys for table "${op.table}"`);
					}
					for (const k of rawUpsertKeys) validateColumnName(k);
					rejectGeneratedColumns("upsert", op.table, tableDef, rawUpsertKeys);
					const hasUnique = (
						tableDef ? effectiveUniqueKeys(tableDef) : []
					).some(
						(uk) =>
							uk.length === rawUpsertKeys.length &&
							uk.every((c) => rawUpsertKeys.includes(c)),
					);
					if (!hasUnique) {
						throw new Error(
							`upsert("${op.table}") requires a uniqueKeys constraint on [${rawUpsertKeys.join(", ")}]`,
						);
					}
					if (op.fieldOps !== undefined) {
						if (
							typeof op.fieldOps !== "object" ||
							op.fieldOps === null ||
							Array.isArray(op.fieldOps)
						) {
							throw new Error(`Invalid fieldOps for table "${op.table}"`);
						}
						resolvedFieldOps = {};
						for (const [col, kind] of Object.entries(op.fieldOps)) {
							validateColumnName(col);
							if (
								kind !== "add" &&
								kind !== "min" &&
								kind !== "max" &&
								kind !== "once"
							) {
								throw new Error(
									`Invalid fieldOp kind "${String(kind)}" for "${op.table}.${col}"`,
								);
							}
							if (rawUpsertKeys.includes(col)) {
								throw new Error(
									`upsert("${op.table}"): "${col}" is a key column and cannot use ${kind}()`,
								);
							}
							resolvedFieldOps[col] = kind;
						}
					}
					for (const [col, raw] of Object.entries(op.data)) {
						if (isFieldOp(raw)) {
							if (rawUpsertKeys.includes(col)) {
								throw new Error(
									`upsert("${op.table}"): "${col}" is a key column and cannot use ${raw.__sl_op}()`,
								);
							}
							resolvedFieldOps ??= {};
							resolvedFieldOps[col] = raw.__sl_op;
							nextData[col] = raw.value;
						} else {
							nextData[col] = raw;
						}
					}
					if (resolvedFieldOps && tableDef) {
						for (const [col, kind] of Object.entries(resolvedFieldOps)) {
							validateFieldOpValue(
								op.table,
								tableDef,
								col,
								kind,
								nextData[col],
							);
						}
					}
				} else {
					Object.assign(nextData, op.data);
				}
				this.ops.push({
					kind: "insert",
					table: op.table,
					data: {
						...nextData,
						_block_height: nextData._block_height ?? this.block.height,
						_tx_id: nextData._tx_id ?? this._tx.txId,
					},
					...(resolvedFieldOps && Object.keys(resolvedFieldOps).length > 0
						? { fieldOps: resolvedFieldOps }
						: {}),
				});
			} else if (op.kind === "increment") {
				const rawUpsertKeys = op.data._upsert_keys;
				if (
					!Array.isArray(rawUpsertKeys) ||
					rawUpsertKeys.length === 0 ||
					!rawUpsertKeys.every((k): k is string => typeof k === "string")
				) {
					throw new Error(
						`increment("${op.table}") requires _upsert_keys on WriteOp`,
					);
				}
				for (const k of rawUpsertKeys) validateColumnName(k);
				const tableDef = this.subgraphSchema[op.table];
				rejectGeneratedColumns("increment", op.table, tableDef, rawUpsertKeys);
				const hasUnique = (tableDef ? effectiveUniqueKeys(tableDef) : []).some(
					(uk) =>
						uk.length === rawUpsertKeys.length &&
						uk.every((c) => rawUpsertKeys.includes(c)),
				);
				if (!hasUnique) {
					throw new Error(
						`increment("${op.table}") requires a uniqueKeys constraint on [${rawUpsertKeys.join(", ")}]`,
					);
				}
				if (!op.set || typeof op.set !== "object" || Array.isArray(op.set)) {
					throw new Error(`increment("${op.table}") requires delta set`);
				}
				rejectGeneratedColumns(
					"increment",
					op.table,
					tableDef,
					Object.keys(op.set),
				);
				for (const [col, v] of Object.entries(op.set)) {
					validateColumnName(col);
					if (rawUpsertKeys.includes(col)) {
						throw new Error(
							`increment("${op.table}"): "${col}" is a key column`,
						);
					}
					if (typeof v !== "bigint" && typeof v !== "number") {
						throw new Error(
							`increment("${op.table}"): delta for "${col}" must be bigint or number`,
						);
					}
				}
				this.ops.push({
					kind: "increment",
					table: op.table,
					data: {
						...op.data,
						_block_height: op.data._block_height ?? this.block.height,
						_tx_id: op.data._tx_id ?? this._tx.txId,
						_upsert_keys: [...rawUpsertKeys],
					},
					set: { ...op.set },
				});
			} else if (op.kind === "update") {
				if (
					!op.set ||
					typeof op.set !== "object" ||
					Array.isArray(op.set) ||
					Object.keys(op.set).length === 0
				) {
					throw new Error(`update("${op.table}") requires non-empty set`);
				}
				for (const col of Object.keys(op.set)) validateColumnName(col);
				rejectGeneratedColumns(
					"update",
					op.table,
					this.subgraphSchema[op.table],
					Object.keys(op.set),
				);
				this.ops.push({
					kind: "update",
					table: op.table,
					data: { ...op.data },
					set: { ...op.set },
				});
			} else {
				this.ops.push({
					kind: "delete",
					table: op.table,
					data: { ...op.data },
				});
			}
		}
	}

	static async flushWriteOps(
		db: Kysely<Database> | Transaction<Database>,
		pgSchemaName: string,
		subgraphSchema: SubgraphSchema,
		block: BlockMetaInput,
		tx: TxMeta,
		ops: readonly WriteOp[],
		journal = true,
	): Promise<FlushManifest> {
		const ctx = new SubgraphContext(
			db,
			pgSchemaName,
			subgraphSchema,
			block,
			tx,
			journal,
		);
		ctx.enqueueOps(ops);
		return ctx.flush();
	}

	/**
	 * Committed rows matching `where`, BEFORE the pending-ops overlay. The one
	 * seam a different backing store replaces (the in-memory test context);
	 * everything above it — validation, overlay, op queueing, flush semantics
	 * — stays here so the two can't diverge.
	 */
	protected async readRows(
		table: string,
		where: Record<string, unknown>,
		limit?: number,
	): Promise<Record<string, unknown>[]> {
		const qualifiedTable = `"${this.pgSchemaName}"."${table}"`;
		const { clause } = buildWhereClause(where);
		// Insertion order (`_id`, every table's primary key), which the memory
		// store also returns. Without it Postgres picks any matching row for
		// findOne and any order for findMany, so the same handler over the same
		// blocks could write different rows.
		const query = `SELECT * FROM ${qualifiedTable} WHERE ${clause} ORDER BY "_id"${
			limit !== undefined ? ` LIMIT ${limit}` : ""
		}`;
		const { rows } = await sql.raw(query).execute(this.db);
		return (rows as Record<string, unknown>[]).map((r) =>
			this.coerceRow(table, r),
		);
	}

	async findOne(
		table: string,
		where: Record<string, unknown>,
	): Promise<Record<string, unknown> | null> {
		this.validateTable(table);
		const row = (await this.readRows(table, where, 1))[0] ?? null;
		return this.overlayOne(table, where, row);
	}

	async findMany(
		table: string,
		where: Record<string, unknown>,
	): Promise<Record<string, unknown>[]> {
		this.validateTable(table);
		return this.overlayMany(table, where, await this.readRows(table, where));
	}

	/**
	 * Replay pending ops for `table` over a single DB-read result so reads
	 * observe earlier same-block writes. Mirrors flush semantics: upserts
	 * merge non-key/non-meta columns, increments add deltas, updates/deletes
	 * apply by where-match. Overlaid rows synthesized from pending inserts
	 * lack DB-generated columns (_id, _created_at).
	 */
	protected overlayOne(
		table: string,
		where: Record<string, unknown>,
		dbRow: Record<string, unknown> | null,
	): Record<string, unknown> | null {
		if (this.ops.length === 0) return dbRow;
		let row = dbRow;
		for (const op of this.ops) {
			if (op.table !== table) continue;
			row = this.applyOpToRow(op, row, where);
		}
		return row;
	}

	protected overlayMany(
		table: string,
		where: Record<string, unknown>,
		dbRows: Record<string, unknown>[],
	): Record<string, unknown>[] {
		if (this.ops.length === 0) return [...dbRows];
		let result = [...dbRows];
		for (const op of this.ops) {
			if (op.table !== table) continue;
			if (op.kind === "update") {
				for (let i = 0; i < result.length; i++) {
					// biome-ignore lint/style/noNonNullAssertion: idx bounds-checked by loop condition
					if (rowMatches(result[i]!, op.data))
						result[i] = { ...result[i], ...(op.set ?? {}) };
				}
			} else if (op.kind === "delete") {
				result = result.filter((r) => !rowMatches(r, op.data));
			} else {
				const upsertKeys = op.data._upsert_keys as string[] | undefined;
				const clean = stripControlKeys(op.data);
				const idx = upsertKeys
					? result.findIndex((r) =>
							upsertKeys.every((k) => valEq(r[k], clean[k])),
						)
					: -1;
				if (idx >= 0) {
					// biome-ignore lint/style/noNonNullAssertion: idx bounds-checked above
					const existing = result[idx]!;
					result[idx] = this.applyOpToRow(op, existing, where) ?? existing;
				} else {
					const created = this.applyOpToRow(op, null, where);
					if (created) result.push(created);
				}
			}
		}
		return result;
	}

	/** Apply one pending op to a candidate row state (null = row absent). */
	protected applyOpToRow(
		op: WriteOp,
		row: Record<string, unknown> | null,
		where: Record<string, unknown>,
	): Record<string, unknown> | null {
		return applyWriteOpToRow(op, row, where);
	}

	/** Coerce string values from Postgres back to BigInt for uint/int columns */
	private coerceRow(
		table: string,
		row: Record<string, unknown>,
	): Record<string, unknown> {
		const tableDef = this.subgraphSchema[table];
		if (!tableDef) return row;
		const result = { ...row };
		for (const [col, def] of Object.entries(tableDef.columns)) {
			if (
				(def.type === "uint" || def.type === "int") &&
				typeof result[col] === "string"
			) {
				result[col] = BigInt(result[col] as string);
			}
		}
		return result;
	}

	/** Number of pending write operations */
	get pendingOps(): number {
		return this.ops.length;
	}

	/**
	 * Execute all batched writes in a single transaction.
	 * Auto-populates _block_height, _tx_id, _created_at on inserts.
	 *
	 * Returns a {@link FlushManifest} describing every write.
	 */
	async flush(): Promise<FlushManifest> {
		if (this.ops.length === 0) return { count: 0, writes: [] };

		await this.ensureJournalTable();

		const opsToFlush = [...this.ops];
		this.ops.length = 0;

		const statements = this.buildStatements(opsToFlush);

		if ("isTransaction" in this.db) {
			await this.execStatements(this.db, statements);
		} else {
			await (this.db as Kysely<Database>).transaction().execute(async (tx) => {
				await this.execStatements(tx, statements);
			});
		}

		const writes: FlushWrite[] = opsToFlush.map((op, rowIndex) => {
			const blockHeight =
				(op.data._block_height as number | undefined) ?? this.block.height;
			const txId = (op.data._tx_id as string | undefined) ?? this._tx.txId;
			const baseRow =
				op.kind === "update" || op.kind === "increment"
					? { ...op.data, ...(op.set ?? {}) }
					: { ...op.data };
			(baseRow as Record<string, unknown>)._upsert_keys = undefined;
			return {
				// Increments surface as "updated" to subscribers — the row payload
				// carries the key + the applied delta, not the absolute value.
				op: op.kind === "increment" ? "update" : op.kind,
				table: op.table,
				row: jsonSafe(baseRow),
				pk: { blockHeight, txId, rowIndex },
			};
		});

		return { count: opsToFlush.length, writes };
	}

	/**
	 * Run a built statement list on an open transaction.
	 *
	 * Plain statements run in order. An increment runs UPDATE-first and then,
	 * ONLY if that matched nothing, the guarded INSERT — and if the INSERT also
	 * wrote nothing, the UPDATE again.
	 *
	 * That last step is the whole point. Under READ COMMITTED, two block
	 * transactions flushing the same key while the row is absent both see
	 * `UPDATE → 0 rows`; the first commits its INSERT, and the second's
	 * `WHERE NOT EXISTS` then sees that committed row and inserts nothing. No
	 * error, no constraint violation — the second delta was simply dropped.
	 * Re-running the UPDATE takes a fresh snapshot that DOES see the winner's
	 * row and applies the delta onto it.
	 *
	 * It cannot double-apply: the retry is reached only when the first UPDATE
	 * matched no row AND the INSERT wrote no row, so the delta has not been
	 * applied by either.
	 */
	private async execStatements(
		executor: AnyDb,
		statements: FlushStatement[],
	): Promise<void> {
		const affected = (r: { numAffectedRows?: bigint }): bigint =>
			r.numAffectedRows ?? 0n;

		for (const stmt of statements) {
			if (typeof stmt === "string") {
				await sql.raw(stmt).execute(executor);
				continue;
			}
			if (stmt.kind === "increment_batch") {
				const updated = await sql
					.raw(
						buildIncrementBatchUpdateSQL(
							stmt.qualifiedTable,
							stmt.keyCols,
							stmt.deltaCols,
							stmt.rows,
						),
					)
					.execute(executor);
				const updatedSet = extractRowIndices(updated.rows);
				const missing = stmt.rows.filter((r) => !updatedSet.has(r.idx));
				if (missing.length === 0) continue;

				const inserted = await sql
					.raw(
						buildIncrementBatchInsertSQL(
							stmt.qualifiedTable,
							stmt.keyCols,
							stmt.deltaCols,
							missing,
						),
					)
					.execute(executor);
				const insertedSet = extractRowIndices(inserted.rows);
				const stillMissing = missing.filter((r) => !insertedSet.has(r.idx));
				if (stillMissing.length === 0) continue;

				const retried = await sql
					.raw(
						buildIncrementBatchUpdateSQL(
							stmt.qualifiedTable,
							stmt.keyCols,
							stmt.deltaCols,
							stillMissing,
						),
					)
					.execute(executor);
				const retriedSet = extractRowIndices(retried.rows);
				const failed = stillMissing.find((r) => !retriedSet.has(r.idx));
				if (failed) {
					throw new Error(
						`increment could not be applied to ${this.pgSchemaName}.${stmt.table} where ${failed.keyPred}: row neither updated nor inserted`,
					);
				}
				continue;
			}
			const updated = await sql.raw(stmt.update).execute(executor);
			if (affected(updated) > 0n) continue;

			const inserted = await sql.raw(stmt.insert).execute(executor);
			if (affected(inserted) > 0n) continue;

			const retried = await sql.raw(stmt.update).execute(executor);
			if (affected(retried) === 0n) {
				// Neither wrote: the row a concurrent writer created was gone again
				// by the retry (a delete raced in). Fail loudly — silently dropping
				// the delta is the bug this whole path exists to prevent. The block
				// transaction rolls back and the walk re-processes it.
				throw new Error(
					`increment could not be applied to ${this.pgSchemaName}.${stmt.table} where ${stmt.keyPred}: row neither updated nor inserted`,
				);
			}
		}
	}

	/** Prepare a single insert row, returning its data, columns, upsert key for batching. */
	private prepareInsert(op: WriteOp): {
		data: Record<string, unknown>;
		cols: string[];
		upsertKeys: string[] | undefined;
		fieldOps: Record<string, FieldOpKind> | undefined;
		batchKey: string;
	} {
		const upsertKeys = op.data._upsert_keys as string[] | undefined;
		const fieldOps = op.fieldOps;
		const data = { ...op.data };
		// biome-ignore lint/performance/noDelete: must remove key, not set undefined — Object.keys must not include these
		delete data._upsert_keys;

		// _block_height and _tx_id are captured at insert/upsert time (not flush time)
		// to ensure correct tx attribution when multiple txs are batched per block
		if (!data._block_height) data._block_height = this.block.height;
		if (!data._tx_id) data._tx_id = this._tx.txId;
		data._created_at = "NOW()";

		const cols = Object.keys(data);
		cols.forEach(validateColumnName);
		const colSig = [...cols]
			.sort()
			.map((c) => `${c}:${fieldOps?.[c] ?? "set"}`)
			.join(",");
		const batchKey = `${op.table}:${colSig}:${upsertKeys ? [...upsertKeys].sort().join(",") : ""}`;

		return { data, cols, upsertKeys, fieldOps, batchKey };
	}

	/**
	 * Lazily create `_journal` for schemas deployed before it existed. Cached
	 * per process only once CONFIRMED present (to_regclass) — a CREATE issued
	 * inside a block tx could roll back with it, so self-created tables are
	 * re-verified on the next flush instead of trusted.
	 */
	private async ensureJournalTable(): Promise<void> {
		if (!this.journal || journalEnsured.has(this.pgSchemaName)) return;
		const { rows } = await sql
			.raw(`SELECT to_regclass('"${this.pgSchemaName}"."_journal"') AS r`)
			.execute(this.db);
		if ((rows as { r: unknown }[])[0]?.r) {
			journalEnsured.add(this.pgSchemaName);
			return;
		}
		// Schema names are generator-produced lowercase identifiers, so the
		// unquoted form emitJournalDDL emits is safe.
		for (const stmt of emitJournalDDL(this.pgSchemaName)) {
			await sql.raw(stmt).execute(this.db);
		}
	}

	/** SQL type of a user column (for casting journal key VALUES), if known. */
	private columnSqlType(table: string, col: string): string | undefined {
		const def = this.subgraphSchema[table]?.columns?.[col];
		return def ? TYPE_MAP[def.type] : undefined;
	}

	/**
	 * Journal pre-images for a keyed batch: one `_journal` row per key with the
	 * row's current state (`prev_row`), or NULL when the key doesn't exist yet
	 * (the mutation will create it — a revert deletes it). Emitted BEFORE the
	 * mutation statement, same transaction.
	 */
	private journalCaptureSQL(
		table: string,
		keyCols: string[],
		/** One escaped-literal tuple per key, ordered like keyCols. */
		keyLiteralRows: string[][],
	): string {
		const cast = (col: string, expr: string) => {
			const t = this.columnSqlType(table, col);
			return t ? `CAST(${expr} AS ${t})` : expr;
		};
		const keyObj = keyCols
			.map((k) => `'${k}', ${cast(k, `v."${k}"`)}`)
			.join(", ");
		const joinCond = keyCols
			.map((k) => `t."${k}" = ${cast(k, `v."${k}"`)}`)
			.join(" AND ");
		const valuesList = keyLiteralRows
			.map((r) => `(${r.join(", ")})`)
			.join(", ");
		return (
			`INSERT INTO "${this.pgSchemaName}"."_journal" ("block_height", "table_name", "row_key", "prev_row") ` +
			`SELECT ${this.block.height}, '${table}', jsonb_build_object(${keyObj}), to_jsonb(t.*) ` +
			`FROM (VALUES ${valuesList}) AS v(${keyCols.map((k) => `"${k}"`).join(", ")}) ` +
			`LEFT JOIN "${this.pgSchemaName}"."${table}" t ON ${joinCond}`
		);
	}

	/** Journal pre-images of rows a where-clause mutation will touch, keyed by `_id`. */
	private journalCaptureByWhereSQL(table: string, clause: string): string {
		return (
			`INSERT INTO "${this.pgSchemaName}"."_journal" ("block_height", "table_name", "row_key", "prev_row") ` +
			`SELECT ${this.block.height}, '${table}', jsonb_build_object('_id', t."_id"), to_jsonb(t.*) ` +
			`FROM "${this.pgSchemaName}"."${table}" t WHERE ${clause}`
		);
	}

	/** Build SQL statements from write ops, batching compatible INSERTs. */
	private buildStatements(ops: WriteOp[]): FlushStatement[] {
		const statements: FlushStatement[] = [];

		type InsertBatch = {
			table: string;
			cols: string[];
			rows: Record<string, unknown>[];
			upsertKeys: string[] | undefined;
			fieldOps: Record<string, FieldOpKind> | undefined;
		};

		// Consecutive increments on the same (table, key cols, delta cols)
		// coalesce: same-key deltas SUM (they commute), then compile to one
		// multi-row INSERT ... ON CONFLICT DO UPDATE SET c = COALESCE(c,0)+EXCLUDED.c.
		type IncrementBatch = {
			table: string;
			keyCols: string[];
			deltaCols: string[];
			/** key signature → { key values, summed deltas, insert-time meta } */
			rows: Map<
				string,
				{
					keys: Record<string, unknown>;
					deltas: Record<string, bigint>;
					meta: { blockHeight: unknown; txId: unknown };
				}
			>;
		};

		let currentBatch: InsertBatch | null = null;
		let currentBatchKey = "";
		let incBatch: IncrementBatch | null = null;
		let incBatchKey = "";

		const flushIncrementBatch = () => {
			if (!incBatch) return;
			const batch = incBatch;
			const qualifiedTable = `"${this.pgSchemaName}"."${batch.table}"`;
			const cols = [
				...batch.keyCols,
				...batch.deltaCols,
				"_block_height",
				"_tx_id",
				"_created_at",
			];
			if (this.journal) {
				statements.push(
					this.journalCaptureSQL(
						batch.table,
						batch.keyCols,
						Array.from(batch.rows.values()).map((r) =>
							batch.keyCols.map((k) => escapeLiteral(r.keys[k])),
						),
					),
				);
			}
			// NOT insert-on-conflict: Postgres validates the PROPOSED insert
			// tuple against CHECK constraints BEFORE conflict arbitration, so a
			// negative delta against an EXISTING row (every debit on a uint
			// balance) errors even though DO UPDATE would produce a legal value
			// (prod halts at sbtc 341445 / usdcx 5269728; empirically verified).
			// UPDATE-first lets the CHECK see the FINAL value; the guarded
			// INSERT covers missing rows — where a negative delta is a GENUINE
			// violation and must still fail loudly.
			//
			// The pair is emitted as ONE step rather than two statements because
			// the executor must branch on their rowcounts: an INSERT that wrote
			// nothing means a concurrent transaction created the row after our
			// UPDATE missed it, and the delta has to be re-applied instead of
			// silently dropped. See `execStatements`.
			const keyTypes = batch.keyCols.map((k) =>
				this.columnSqlType(batch.table, k),
			);
			const deltaTypes = batch.deltaCols.map((c) =>
				this.columnSqlType(batch.table, c),
			);
			const canBatch =
				batch.rows.size > 1 &&
				!batch.keyCols.includes(INC_ROW_IDX_COL) &&
				!batch.deltaCols.includes(INC_ROW_IDX_COL) &&
				keyTypes.every((t): t is string => t !== undefined) &&
				deltaTypes.every((t): t is string => t !== undefined);

			if (canBatch) {
				const resolvedKeyTypes = keyTypes as string[];
				const resolvedDeltaTypes = deltaTypes as string[];
				const batchEntries = Array.from(batch.rows.values());
				for (
					let offset = 0;
					offset < batchEntries.length;
					offset += INCREMENT_BATCH_CHUNK_SIZE
				) {
					const slice = batchEntries.slice(
						offset,
						offset + INCREMENT_BATCH_CHUNK_SIZE,
					);
					const batchRows: IncrementBatchRow[] = slice.map((r, idx) => ({
						idx,
						keyPred: batch.keyCols
							.map((k) => `"${k}" = ${escapeLiteral(r.keys[k])}`)
							.join(" AND "),
						keyLiterals: batch.keyCols.map(
							(k, ki) =>
								`CAST(${escapeLiteral(r.keys[k])} AS ${resolvedKeyTypes[ki]})`,
						),
						deltaLiterals: batch.deltaCols.map(
							(c, ci) =>
								`CAST(${String(r.deltas[c] ?? 0n)} AS ${resolvedDeltaTypes[ci]})`,
						),
						blockHeightLiteral: `CAST(${escapeLiteral(r.meta.blockHeight)} AS BIGINT)`,
						txIdLiteral: `CAST(${escapeLiteral(r.meta.txId)} AS TEXT)`,
					}));
					statements.push({
						kind: "increment_batch",
						table: batch.table,
						qualifiedTable,
						keyCols: batch.keyCols,
						deltaCols: batch.deltaCols,
						rows: batchRows,
					});
				}
			} else {
				for (const r of batch.rows.values()) {
					const keyPred = batch.keyCols
						.map((k) => `"${k}" = ${escapeLiteral(r.keys[k])}`)
						.join(" AND ");
					const updSet = batch.deltaCols
						.map(
							(c) =>
								`"${c}" = COALESCE("${c}", 0) + (${String(r.deltas[c] ?? 0n)})`,
						)
						.join(", ");
					const insertVals = [
						...batch.keyCols.map((k) => escapeLiteral(r.keys[k])),
						...batch.deltaCols.map((c) => String(r.deltas[c] ?? 0n)),
						escapeLiteral(r.meta.blockHeight),
						escapeLiteral(r.meta.txId),
						"NOW()",
					];
					statements.push({
						kind: "increment",
						table: batch.table,
						keyPred,
						update: `UPDATE ${qualifiedTable} SET ${updSet} WHERE ${keyPred}`,
						insert:
							`INSERT INTO ${qualifiedTable} (${cols.map((c) => `"${c}"`).join(", ")}) ` +
							`SELECT ${insertVals.join(", ")} ` +
							`WHERE NOT EXISTS (SELECT 1 FROM ${qualifiedTable} WHERE ${keyPred})`,
					});
				}
			}
			incBatch = null;
			incBatchKey = "";
		};

		const flushInsertBatch = () => {
			if (!currentBatch) return;
			const batch = currentBatch;
			const qualifiedTable = `"${this.pgSchemaName}"."${batch.table}"`;
			const colList = batch.cols.map((c) => `"${c}"`).join(", ");

			// Collapse same-key rows (Postgres rejects duplicate keys in one
			// INSERT) the way separate statements' ON CONFLICT would: user
			// columns merge per field op, system columns keep the first.
			let rows = batch.rows;
			if (batch.upsertKeys && batch.upsertKeys.length > 0) {
				const uKeys = batch.upsertKeys;
				const byKey = new Map<string, Record<string, unknown>>();
				for (const row of rows) {
					const key = uKeys.map((k) => escapeLiteral(row[k])).join("\0");
					const first = byKey.get(key);
					if (!first) {
						byKey.set(key, { ...row });
						continue;
					}
					for (const c of batch.cols) {
						if (uKeys.includes(c) || isSystemColumn(c)) continue;
						const opKind = batch.fieldOps?.[c];
						if (opKind === "add") {
							first[c] = toBigIntOr0(first[c]) + toBigIntOr0(row[c]);
						} else if (opKind === "min") {
							first[c] = applyMin(first[c], row[c]);
						} else if (opKind === "max") {
							first[c] = applyMax(first[c], row[c]);
						} else if (opKind !== "once") {
							first[c] = row[c];
						}
					}
				}
				rows = [...byKey.values()];
			}

			// Plain inserts are append-only (revert = delete by _block_height);
			// only keyed upserts can overwrite state worth journaling.
			if (this.journal && batch.upsertKeys && batch.upsertKeys.length > 0) {
				const uKeys = batch.upsertKeys;
				statements.push(
					this.journalCaptureSQL(
						batch.table,
						uKeys,
						rows.map((r) => uKeys.map((k) => escapeLiteral(r[k]))),
					),
				);
			}

			const hasNegativeUintAdd =
				Boolean(batch.upsertKeys && batch.upsertKeys.length > 0) &&
				batch.cols.some((c) => {
					if (batch.fieldOps?.[c] !== "add") return false;
					const colDef = this.subgraphSchema[batch.table]?.columns?.[c];
					if (colDef?.type !== "uint") return false;
					return rows.some((r) => toBigIntOr0(r[c]) < 0n);
				});

			if (hasNegativeUintAdd && batch.upsertKeys) {
				const uKeys = batch.upsertKeys;
				const updateCols = batch.cols.filter(
					(c) =>
						!uKeys.includes(c) &&
						!isSystemColumn(c) &&
						batch.fieldOps?.[c] !== "once",
				);
				for (const r of rows) {
					const keyPred = uKeys
						.map((k) => `"${k}" = ${escapeLiteral(r[k])}`)
						.join(" AND ");
					const updSet = updateCols
						.map((c) => {
							const opKind = batch.fieldOps?.[c];
							if (opKind === "add") {
								return `"${c}" = COALESCE("${c}", 0) + (${String(toBigIntOr0(r[c]))})`;
							}
							if (opKind === "min") {
								return `"${c}" = LEAST("${c}", ${escapeLiteral(r[c])})`;
							}
							if (opKind === "max") {
								return `"${c}" = GREATEST("${c}", ${escapeLiteral(r[c])})`;
							}
							return `"${c}" = ${escapeLiteral(r[c])}`;
						})
						.join(", ");
					const insertVals = batch.cols.map((c) =>
						r[c] === "NOW()"
							? "NOW()"
							: batch.fieldOps?.[c] === "add"
								? String(toBigIntOr0(r[c]))
								: escapeLiteral(r[c]),
					);
					statements.push({
						kind: "increment",
						table: batch.table,
						keyPred,
						update: `UPDATE ${qualifiedTable} SET ${updSet} WHERE ${keyPred}`,
						insert:
							`INSERT INTO ${qualifiedTable} (${colList}) ` +
							`SELECT ${insertVals.join(", ")} ` +
							`WHERE NOT EXISTS (SELECT 1 FROM ${qualifiedTable} WHERE ${keyPred})`,
					});
				}
				currentBatch = null;
				currentBatchKey = "";
				return;
			}

			const valuesList = rows
				.map(
					(r) =>
						`(${batch.cols
							.map((c) => (r[c] === "NOW()" ? "NOW()" : escapeLiteral(r[c])))
							.join(", ")})`,
				)
				.join(", ");

			if (batch.upsertKeys && batch.upsertKeys.length > 0) {
				const batchKeys = batch.upsertKeys;
				const updateCols = batch.cols.filter(
					(c) =>
						!batchKeys.includes(c) &&
						!isSystemColumn(c) &&
						batch.fieldOps?.[c] !== "once",
				);
				const needsAlias = updateCols.some((c) => {
					const k = batch.fieldOps?.[c];
					return k === "add" || k === "min" || k === "max";
				});
				const target = needsAlias ? `${qualifiedTable} AS t` : qualifiedTable;
				let stmt = `INSERT INTO ${target} (${colList}) VALUES ${valuesList}`;
				if (updateCols.length > 0) {
					const setClauses = updateCols.map((c) => {
						const opKind = batch.fieldOps?.[c];
						if (opKind === "add") {
							return `"${c}" = COALESCE(t."${c}", 0) + EXCLUDED."${c}"`;
						}
						if (opKind === "min") {
							return `"${c}" = LEAST(t."${c}", EXCLUDED."${c}")`;
						}
						if (opKind === "max") {
							return `"${c}" = GREATEST(t."${c}", EXCLUDED."${c}")`;
						}
						return `"${c}" = EXCLUDED."${c}"`;
					});
					stmt += ` ON CONFLICT (${batchKeys.map((k) => `"${k}"`).join(", ")}) DO UPDATE SET ${setClauses.join(", ")}`;
				} else {
					stmt += ` ON CONFLICT (${batchKeys.map((k) => `"${k}"`).join(", ")}) DO NOTHING`;
				}
				statements.push(stmt);
			} else {
				statements.push(
					`INSERT INTO ${qualifiedTable} (${colList}) VALUES ${valuesList}`,
				);
			}

			currentBatch = null;
			currentBatchKey = "";
		};

		for (const op of ops) {
			const qualifiedTable = `"${this.pgSchemaName}"."${op.table}"`;

			if (op.kind === "insert") {
				flushIncrementBatch();
				const { data, cols, upsertKeys, fieldOps, batchKey } =
					this.prepareInsert(op);

				if (batchKey === currentBatchKey && currentBatch) {
					currentBatch.rows.push(data);
				} else {
					flushInsertBatch();
					currentBatch = {
						table: op.table,
						cols,
						rows: [data],
						upsertKeys,
						fieldOps,
					};
					currentBatchKey = batchKey;
				}
			} else if (op.kind === "increment") {
				flushInsertBatch();
				const keyCols = [...(op.data._upsert_keys as string[])].sort();
				const deltaCols = Object.keys(op.set ?? {}).sort();
				const batchKey = `inc:${op.table}:${keyCols.join(",")}:${deltaCols.join(",")}`;
				if (batchKey !== incBatchKey || !incBatch) {
					flushIncrementBatch();
					incBatch = { table: op.table, keyCols, deltaCols, rows: new Map() };
					incBatchKey = batchKey;
				}
				const clean = stripControlKeys(op.data);
				const keySig = keyCols.map((k) => escapeLiteral(clean[k])).join("\0");
				const existing = incBatch.rows.get(keySig);
				if (existing) {
					for (const c of deltaCols) {
						existing.deltas[c] =
							(existing.deltas[c] ?? 0n) + toBigIntOr0(op.set?.[c]);
					}
				} else {
					const deltas: Record<string, bigint> = {};
					for (const c of deltaCols) deltas[c] = toBigIntOr0(op.set?.[c]);
					incBatch.rows.set(keySig, {
						keys: clean,
						deltas,
						meta: {
							blockHeight: op.data._block_height ?? this.block.height,
							txId: op.data._tx_id ?? this._tx.txId,
						},
					});
				}
			} else {
				flushInsertBatch();
				flushIncrementBatch();

				if (op.kind === "update") {
					const setEntries = Object.entries(op.set ?? {});
					for (const [k] of setEntries) validateColumnName(k);
					const setClauses = setEntries.map(
						([k, v]) => `"${k}" = ${escapeLiteral(v)}`,
					);
					const { clause } = buildWhereClause(op.data);
					if (this.journal) {
						statements.push(this.journalCaptureByWhereSQL(op.table, clause));
					}
					statements.push(
						`UPDATE ${qualifiedTable} SET ${setClauses.join(", ")} WHERE ${clause}`,
					);
				} else if (op.kind === "delete") {
					const { clause } = buildWhereClause(op.data);
					if (this.journal) {
						statements.push(this.journalCaptureByWhereSQL(op.table, clause));
					}
					statements.push(`DELETE FROM ${qualifiedTable} WHERE ${clause}`);
				}
			}
		}

		flushInsertBatch();
		flushIncrementBatch();

		return statements;
	}

	private validateTable(table: string): void {
		if (!this.subgraphSchema[table]) {
			throw new Error(
				`Table "${table}" not found in subgraph schema. Available: [${Object.keys(this.subgraphSchema).join(", ")}]`,
			);
		}
	}
}

/**
 * System columns (`_block_height`, `_tx_id`, `_created_at`, `_id`) record a
 * row's creation. The write that creates a key sets them; a later upsert or
 * increment on that key, earlier in the same block or in any later block,
 * changes only user columns (last write wins) and never moves them. A key
 * deleted and written again is a new row, so its new writer sets them.
 */
function isSystemColumn(col: string): boolean {
	return col.startsWith("_");
}

function stripControlKeys(
	data: Record<string, unknown>,
): Record<string, unknown> {
	const { _upsert_keys: _a, ...clean } = data;
	return clean;
}

function valEq(a: unknown, b: unknown): boolean {
	if (a === b) return true;
	if (a == null || b == null) return false;
	return String(a) === String(b);
}

function rowMatches(
	row: Record<string, unknown>,
	where: Record<string, unknown>,
): boolean {
	return Object.entries(where).every(([k, v]) => valEq(row[k], v));
}

function toBigIntOr0(v: unknown): bigint {
	if (typeof v === "bigint") return v;
	if (v == null) return 0n;
	try {
		return BigInt(String(v));
	} catch {
		return 0n;
	}
}

function compareOrderedValues(a: unknown, b: unknown): number {
	if (
		(typeof a === "bigint" || typeof a === "number") &&
		(typeof b === "bigint" || typeof b === "number")
	) {
		const ba = BigInt(a);
		const bb = BigInt(b);
		return ba < bb ? -1 : ba > bb ? 1 : 0;
	}
	if (a instanceof Date && b instanceof Date) {
		return a.getTime() - b.getTime();
	}
	const sa = String(a);
	const sb = String(b);
	return sa < sb ? -1 : sa > sb ? 1 : 0;
}

function applyMin(existing: unknown, incoming: unknown): unknown {
	if (existing == null) return incoming;
	if (incoming == null) return existing;
	return compareOrderedValues(incoming, existing) < 0 ? incoming : existing;
}

function applyMax(existing: unknown, incoming: unknown): unknown {
	if (existing == null) return incoming;
	if (incoming == null) return existing;
	return compareOrderedValues(incoming, existing) > 0 ? incoming : existing;
}

function validateFieldOpValue(
	table: string,
	tableDef: SubgraphTable,
	col: string,
	kind: FieldOpKind,
	value: unknown,
): void {
	const colDef = tableDef.columns[col];
	if (kind === "add") {
		if (colDef && colDef.type !== "uint" && colDef.type !== "int") {
			throw new Error(
				`upsert("${table}"): add() on "${col}" requires a uint or int column`,
			);
		}
		if (
			typeof value !== "bigint" &&
			(typeof value !== "number" || !Number.isSafeInteger(value))
		) {
			throw new Error(
				`upsert("${table}"): add() delta for "${col}" must be bigint or safe integer`,
			);
		}
		return;
	}
	if (kind === "min" || kind === "max") {
		if (
			colDef &&
			colDef.type !== "uint" &&
			colDef.type !== "int" &&
			colDef.type !== "text" &&
			colDef.type !== "timestamp"
		) {
			throw new Error(
				`upsert("${table}"): ${kind}() on "${col}" requires an ordered column`,
			);
		}
		if (typeof value === "number" && !Number.isSafeInteger(value)) {
			throw new Error(
				`upsert("${table}"): ${kind}() value for "${col}" must be a safe integer`,
			);
		}
	}
}

/** Throw when a write attempts to set a generated column directly. */
export function rejectGeneratedColumns(
	opName: string,
	table: string,
	tableDef: SubgraphTable | undefined,
	cols: Iterable<string>,
): void {
	if (!tableDef) return;
	for (const col of cols) {
		if (tableDef.columns[col]?.generated !== undefined) {
			throw new Error(
				`${opName}("${table}"): cannot write to generated column "${col}"`,
			);
		}
	}
}

export function normalizeUpsertFields(
	table: string,
	tableDef: SubgraphTable,
	key: Record<string, unknown>,
	row: Record<string, unknown>,
): {
	keyColumns: string[];
	data: Record<string, unknown>;
	fieldOps?: Record<string, FieldOpKind>;
} {
	const keyColumns = Object.keys(key);
	rejectGeneratedColumns("upsert", table, tableDef, keyColumns);
	rejectGeneratedColumns("upsert", table, tableDef, Object.keys(row));
	for (const k of keyColumns) {
		validateColumnName(k);
		if (isFieldOp(key[k])) {
			throw new Error(
				`upsert("${table}"): "${k}" is a key column and cannot use ${key[k].__sl_op}()`,
			);
		}
	}
	const hasUniqueConstraint = effectiveUniqueKeys(tableDef).some(
		(uk) =>
			uk.length === keyColumns.length &&
			uk.every((c) => keyColumns.includes(c)),
	);
	if (!hasUniqueConstraint) {
		throw new Error(
			`upsert("${table}") requires a uniqueKeys constraint on [${keyColumns.join(", ")}]`,
		);
	}

	const cleanValues: Record<string, unknown> = {};
	const fieldOps: Record<string, FieldOpKind> = {};
	for (const [col, raw] of Object.entries(row)) {
		validateColumnName(col);
		if (raw === undefined) continue;
		if (isFieldOp(raw)) {
			if (keyColumns.includes(col)) {
				throw new Error(
					`upsert("${table}"): "${col}" is a key column and cannot use ${raw.__sl_op}()`,
				);
			}
			validateFieldOpValue(table, tableDef, col, raw.__sl_op, raw.value);
			fieldOps[col] = raw.__sl_op;
			cleanValues[col] = raw.value;
		} else {
			cleanValues[col] = raw;
		}
	}
	return {
		keyColumns,
		data: { ...key, ...cleanValues },
		...(Object.keys(fieldOps).length > 0 ? { fieldOps } : {}),
	};
}

export function applyWriteOpToRow(
	op: WriteOp,
	row: Record<string, unknown> | null,
	where: Record<string, unknown>,
): Record<string, unknown> | null {
	const upsertKeys = op.data._upsert_keys as string[] | undefined;
	const clean = stripControlKeys(op.data);

	switch (op.kind) {
		case "insert": {
			const fieldOps = op.fieldOps;
			if (row) {
				if (upsertKeys?.every((k) => valEq(row[k], clean[k]))) {
					const merged = { ...row };
					for (const [k, raw] of Object.entries(clean)) {
						if (upsertKeys.includes(k) || isSystemColumn(k)) continue;
						const opKind = isFieldOp(raw) ? raw.__sl_op : fieldOps?.[k];
						const v = isFieldOp(raw) ? raw.value : raw;
						if (opKind === "add") {
							merged[k] = toBigIntOr0(merged[k]) + toBigIntOr0(v);
						} else if (opKind === "min") {
							merged[k] = applyMin(merged[k], v);
						} else if (opKind === "max") {
							merged[k] = applyMax(merged[k], v);
						} else if (opKind !== "once") {
							merged[k] = v;
						}
					}
					return merged;
				}
				return row;
			}
			const created: Record<string, unknown> = {};
			for (const [k, raw] of Object.entries(clean)) {
				const opKind = isFieldOp(raw) ? raw.__sl_op : fieldOps?.[k];
				const v = isFieldOp(raw) ? raw.value : raw;
				created[k] = opKind === "add" ? toBigIntOr0(v) : v;
			}
			return rowMatches(created, where) ? created : null;
		}
		case "increment": {
			const deltas = op.set ?? {};
			if (row) {
				if (upsertKeys?.every((k) => valEq(row[k], clean[k]))) {
					const merged = { ...row };
					for (const [col, d] of Object.entries(deltas)) {
						merged[col] = toBigIntOr0(merged[col]) + toBigIntOr0(d);
					}
					return merged;
				}
				return row;
			}
			if (!rowMatches(clean, where)) return null;
			const created: Record<string, unknown> = { ...clean };
			for (const [col, d] of Object.entries(deltas)) {
				created[col] = toBigIntOr0(d);
			}
			return created;
		}
		case "update":
			return row && rowMatches(row, op.data)
				? { ...row, ...(op.set ?? {}) }
				: row;
		case "delete":
			return row && rowMatches(row, op.data) ? null : row;
	}
}

function jsonSafe(row: Record<string, unknown>): Record<string, unknown> {
	const out: Record<string, unknown> = {};
	for (const [k, v] of Object.entries(row)) {
		out[k] = typeof v === "bigint" ? v.toString() : v;
	}
	return out;
}

function escapeLiteral(value: unknown): string {
	if (value === null || value === undefined) return "NULL";
	if (typeof value === "number" || typeof value === "bigint")
		return String(value);
	if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
	if (typeof value === "object")
		return `'${JSON.stringify(value, (_k, v) => (typeof v === "bigint" ? v.toString() : v)).replace(/'/g, "''")}'::jsonb`;
	return `'${String(value).replace(/'/g, "''")}'`;
}

function buildWhereClause(where: Record<string, unknown>): {
	clause: string;
	values: unknown[];
} {
	const entries = Object.entries(where);
	if (entries.length === 0) return { clause: "TRUE", values: [] };

	for (const [k] of entries) validateColumnName(k);
	const parts = entries.map(([k, v]) =>
		v === null || v === undefined
			? `"${k}" IS NULL`
			: `"${k}" = ${escapeLiteral(v)}`,
	);
	return { clause: parts.join(" AND "), values: [] };
}

function extractRowIndices(rows: unknown[]): Set<number> {
	const out = new Set<number>();
	for (const row of rows) {
		const raw = (row as Record<string, unknown>)[INC_ROW_IDX_COL];
		if (raw !== undefined && raw !== null) {
			out.add(Number(raw));
		}
	}
	return out;
}

function buildIncrementBatchUpdateSQL(
	qualifiedTable: string,
	keyCols: string[],
	deltaCols: string[],
	rows: IncrementBatchRow[],
): string {
	const valueCols = [INC_ROW_IDX_COL, ...keyCols, ...deltaCols]
		.map((c) => `"${c}"`)
		.join(", ");
	const valuesList = rows
		.map(
			(r) => `(${r.idx}, ${[...r.keyLiterals, ...r.deltaLiterals].join(", ")})`,
		)
		.join(", ");
	const setClauses = deltaCols
		.map((c) => `"${c}" = COALESCE(t."${c}", 0) + v."${c}"`)
		.join(", ");
	const whereClauses = keyCols.map((k) => `t."${k}" = v."${k}"`).join(" AND ");
	return (
		`UPDATE ${qualifiedTable} AS t SET ${setClauses} ` +
		`FROM (VALUES ${valuesList}) AS v(${valueCols}) ` +
		`WHERE ${whereClauses} ` +
		`RETURNING v."${INC_ROW_IDX_COL}" AS "${INC_ROW_IDX_COL}"`
	);
}

function buildIncrementBatchInsertSQL(
	qualifiedTable: string,
	keyCols: string[],
	deltaCols: string[],
	rows: IncrementBatchRow[],
): string {
	const insertCols = [
		...keyCols,
		...deltaCols,
		"_block_height",
		"_tx_id",
		"_created_at",
	];
	const valCols = [
		INC_ROW_IDX_COL,
		...keyCols,
		...deltaCols,
		"_block_height",
		"_tx_id",
	];
	const valuesList = rows
		.map(
			(r) =>
				`(${r.idx}, ${[
					...r.keyLiterals,
					...r.deltaLiterals,
					r.blockHeightLiteral,
					r.txIdLiteral,
				].join(", ")})`,
		)
		.join(", ");
	const selectExprs = [
		...keyCols.map((k) => `v."${k}"`),
		...deltaCols.map((c) => `v."${c}"`),
		`v."_block_height"`,
		`v."_tx_id"`,
		"NOW()",
	].join(", ");
	const notExistsCond = keyCols.map((k) => `t."${k}" = v."${k}"`).join(" AND ");
	const returningKeys = keyCols.map((k) => `"${k}"`).join(", ");
	const joinCond = keyCols.map((k) => `i."${k}" = v."${k}"`).join(" AND ");
	const valColList = valCols.map((c) => `"${c}"`).join(", ");
	const insertColList = insertCols.map((c) => `"${c}"`).join(", ");
	return [
		`WITH "_sl_vals"(${valColList}) AS (VALUES ${valuesList}),`,
		`"_sl_ins" AS (`,
		`INSERT INTO ${qualifiedTable} (${insertColList})`,
		`SELECT ${selectExprs} FROM "_sl_vals" v`,
		`WHERE NOT EXISTS (SELECT 1 FROM ${qualifiedTable} t WHERE ${notExistsCond})`,
		`RETURNING ${returningKeys}`,
		")",
		`SELECT v."${INC_ROW_IDX_COL}" AS "${INC_ROW_IDX_COL}"`,
		`FROM "_sl_vals" v JOIN "_sl_ins" i ON ${joinCond}`,
	].join(" ");
}
