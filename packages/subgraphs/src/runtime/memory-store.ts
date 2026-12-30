import type { AbiContract } from "@secondlayer/stacks/clarity";
import { normalizeAbi, toCamelCase } from "@secondlayer/stacks/clarity";
import { isFieldOp } from "../ops.ts";
import {
	type GeneratedExprNode,
	evaluateGeneratedExpr,
	parseAndValidateGeneratedExpr,
} from "../schema/generated-expr.ts";
import { effectiveUniqueKeys } from "../schema/generator.ts";
import type { ColumnType, SubgraphSchema } from "../types.ts";
import type { ChainReadClient } from "./chain-read.ts";
import {
	type BlockMetaInput,
	SubgraphContext,
	type TxMeta,
} from "./context.ts";

/**
 * Committed subgraph rows held in memory: what a flush would have persisted,
 * per table, in insertion order. Shared across the per-block contexts of a
 * multi-block run (replay), or owned by one context (handler unit tests).
 */
export class MemoryStore {
	readonly tables: Map<string, Record<string, unknown>[]> = new Map();
}

/**
 * The real {@link SubgraphContext} with its row store swapped for memory.
 * Read-your-writes, upsert merging, increment deltas, where-matching and
 * control-key handling all come from the one implementation, so the memory
 * model and the Postgres flush cannot drift apart in two copies.
 */
export class MemorySubgraphContext extends SubgraphContext {
	private readonly store: MemoryStore;
	private readonly tables: SubgraphSchema;
	private readonly compiledGenerated: Map<
		string,
		Array<{ name: string; type: ColumnType; ast: GeneratedExprNode }>
	> = new Map();

	constructor(
		store: MemoryStore,
		schema: SubgraphSchema,
		block: BlockMetaInput,
		tx: TxMeta,
	) {
		// `db` is never touched: `readRows` is overridden below, and a memory
		// context never flushes SQL.
		super(undefined as never, "memory", schema, block, tx, false);
		this.store = store;
		this.tables = schema;
		for (const [tableName, tableDef] of Object.entries(schema)) {
			const nonGenerated = new Set<string>();
			const generated = new Set<string>();
			for (const [colName, col] of Object.entries(tableDef.columns)) {
				if (col.generated !== undefined) generated.add(colName);
				else nonGenerated.add(colName);
			}
			if (generated.size === 0) continue;
			const compiled: Array<{
				name: string;
				type: ColumnType;
				ast: GeneratedExprNode;
			}> = [];
			for (const [colName, col] of Object.entries(tableDef.columns)) {
				if (col.generated === undefined) continue;
				const { ast } = parseAndValidateGeneratedExpr(
					col.generated,
					nonGenerated,
					{ generatedColumns: generated },
				);
				compiled.push({ name: colName, type: col.type, ast });
			}
			this.compiledGenerated.set(tableName, compiled);
		}
	}

	private applyGenerated(
		table: string,
		row: Record<string, unknown>,
	): Record<string, unknown> {
		const compiled = this.compiledGenerated.get(table);
		if (!compiled || compiled.length === 0) return row;
		const tableDef = this.tables[table];
		const next: Record<string, unknown> = { ...row };
		if (tableDef) {
			for (const [colName, colDef] of Object.entries(tableDef.columns)) {
				if (
					colDef.generated === undefined &&
					colDef.default !== undefined &&
					next[colName] === undefined
				) {
					next[colName] =
						colDef.type === "uint" || colDef.type === "int"
							? BigInt(colDef.default as number | string)
							: colDef.default;
				}
			}
		}
		for (const col of compiled) {
			next[col.name] = evaluateGeneratedExpr(col.ast, next, col.type);
		}
		return next;
	}

	/** The one seam: committed rows come from memory, not Postgres. */
	protected override async readRows(
		table: string,
		where: Record<string, unknown>,
		limit?: number,
	): Promise<Record<string, unknown>[]> {
		const rows = (this.store.tables.get(table) ?? []).filter((row) =>
			Object.entries(where).every(([k, v]) => sameValue(row[k], v)),
		);
		return limit === undefined ? rows : rows.slice(0, limit);
	}

	/**
	 * The first call whose outcome depends on rows committed before this
	 * store began (a read, an update/delete/increment, or an upsert that
	 * leaves a declared column to its prior value). Replay from mid-history
	 * is inconclusive once one runs: the store lacks those earlier rows.
	 */
	readDependent: string | null = null;

	private dependsOnPrior(what: string): void {
		this.readDependent ??= what;
	}

	override async findOne(
		table: string,
		where: Record<string, unknown>,
	): Promise<Record<string, unknown> | null> {
		this.dependsOnPrior(`findOne("${table}")`);
		if (this.compiledGenerated.has(table)) {
			const rows = await this.rowsOf(table);
			return (
				rows.find((row) =>
					Object.entries(where).every(([k, v]) => sameValue(row[k], v)),
				) ?? null
			);
		}
		return super.findOne(table, where);
	}

	override async findMany(
		table: string,
		where: Record<string, unknown>,
	): Promise<Record<string, unknown>[]> {
		this.dependsOnPrior(`findMany("${table}")`);
		if (this.compiledGenerated.has(table)) {
			const rows = await this.rowsOf(table);
			return rows.filter((row) =>
				Object.entries(where).every(([k, v]) => sameValue(row[k], v)),
			);
		}
		return super.findMany(table, where);
	}

	override update(
		table: string,
		where: Record<string, unknown>,
		set: Record<string, unknown>,
	): void {
		this.dependsOnPrior(`update("${table}")`);
		super.update(table, where, set);
	}

	override delete(table: string, where: Record<string, unknown>): void {
		this.dependsOnPrior(`delete("${table}")`);
		super.delete(table, where);
	}

	override increment(
		table: string,
		key: Record<string, unknown>,
		deltas: Record<string, bigint | number>,
	): void {
		this.dependsOnPrior(`increment("${table}")`);
		super.increment(table, key, deltas);
	}

	override upsert(
		table: string,
		key: Record<string, unknown>,
		row: Record<string, unknown>,
	): void {
		const def = this.tables[table];
		if (def) {
			const keyCols = Object.keys(key);
			const keyed = effectiveUniqueKeys(def).some(
				(uk) =>
					uk.length === keyCols.length && uk.every((c) => keyCols.includes(c)),
			);
			const omitted = Object.keys(def.columns).find(
				(c) =>
					def.columns[c]?.generated === undefined && !(c in key) && !(c in row),
			);
			const fieldOpEntry = Object.entries(row).find(([, v]) => isFieldOp(v));
			// Without a matching unique key the runtime reads to decide; with one,
			// an omitted column or field op depends on whatever the existing row held.
			if (!keyed)
				this.dependsOnPrior(`upsert("${table}") without a unique key`);
			else if (fieldOpEntry && isFieldOp(fieldOpEntry[1]))
				this.dependsOnPrior(
					`upsert("${table}") applies ${fieldOpEntry[1].__sl_op}() to "${fieldOpEntry[0]}"`,
				);
			else if (omitted)
				this.dependsOnPrior(`upsert("${table}") leaves "${omitted}" as it was`);
		}
		super.upsert(table, key, row);
	}

	/** Current rows of `table`, pending ops overlaid exactly as a read would. */
	async rowsOf(table: string): Promise<Record<string, unknown>[]> {
		const rows = this.overlayMany(table, {}, await this.readRows(table, {}));
		if (!this.compiledGenerated.has(table)) return rows;
		return rows.map((row) => this.applyGenerated(table, row));
	}

	/**
	 * Offline `ctx.client`. There is no node, so reads are stubbed by
	 * `<contractId>.<function-name>`; an unstubbed read throws naming the key,
	 * rather than silently returning undefined and failing somewhere else.
	 */
	setReads(reads: Record<string, unknown>): void {
		this._client = {
			contract(contractId: string, abi: AbiContract) {
				const camelToKebab = new Map<string, string>();
				for (const fn of normalizeAbi(abi).functions) {
					camelToKebab.set(toCamelCase(fn.name), fn.name);
				}
				const read = new Proxy(
					{},
					{
						get(_target, prop: string) {
							const fnName = camelToKebab.get(prop) ?? prop;
							const key = `${contractId}.${fnName}`;
							return async () => {
								if (!(key in reads)) {
									throw new Error(
										`No stubbed chain read for "${key}" — pass it via createTestContext(schema, { reads: { "${key}": … } }).`,
									);
								}
								return reads[key];
							};
						},
					},
				);
				return { read } as never;
			},
		} as ChainReadClient;
	}

	/** Materialize pending ops into the store (an end-of-block flush). */
	async commitOps(): Promise<void> {
		const tables = new Set<string>();
		for (const op of this.ops) tables.add(op.table);
		for (const table of tables) {
			this.store.tables.set(table, await this.rowsOf(table));
		}
		this.ops.length = 0;
	}

	/** Write ops (insert, upsert, update, increment) queued since `checkpoint`, for preview IN/OUT traces. */
	writesSince(checkpoint: number): Array<{
		op: "insert" | "upsert" | "update" | "increment";
		table: string;
		keys: string[];
		row: Record<string, unknown>;
	}> {
		const out: Array<{
			op: "insert" | "upsert" | "update" | "increment";
			table: string;
			keys: string[];
			row: Record<string, unknown>;
		}> = [];
		for (const op of this.ops.slice(Math.max(0, checkpoint))) {
			if (op.kind === "delete") continue;
			const kind: "insert" | "upsert" | "update" | "increment" =
				op.kind === "insert"
					? Array.isArray(op.data._upsert_keys)
						? "upsert"
						: "insert"
					: op.kind;
			const rawRow =
				op.kind === "update" || op.kind === "increment"
					? { ...op.data, ...(op.set ?? {}) }
					: { ...op.data };
			const row: Record<string, unknown> = {};
			for (const [k, v] of Object.entries(rawRow)) {
				row[k] = isFieldOp(v) ? v.value : v;
			}
			out.push({
				op: kind,
				table: op.table,
				keys: Object.keys(row).filter((k) => !k.startsWith("_")),
				row,
			});
		}
		return out;
	}

	/** Insert ops queued since `checkpoint`, for preview IN/OUT traces. */
	insertsSince(
		checkpoint: number,
	): Array<{ table: string; keys: string[]; row: Record<string, unknown> }> {
		return this.writesSince(checkpoint);
	}
}

function sameValue(a: unknown, b: unknown): boolean {
	if (a === b) return true;
	if (
		(typeof a === "bigint" || typeof a === "number") &&
		(typeof b === "bigint" || typeof b === "number")
	) {
		return BigInt(a) === BigInt(b);
	}
	return String(a) === String(b);
}
