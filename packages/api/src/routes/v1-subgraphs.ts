import { getDb } from "@secondlayer/shared/db";
import type { Subgraph } from "@secondlayer/shared/db";
import {
	getSubgraph,
	listSubgraphs,
} from "@secondlayer/shared/db/queries/subgraphs";
import { ForbiddenError, ValidationError } from "@secondlayer/shared/errors";
import { isSharedSubgraphStack } from "@secondlayer/shared/mode";
import { TYPE_MAP } from "@secondlayer/subgraphs/schema";
import { Hono } from "hono";
import type { Context } from "hono";
import { sql } from "kysely";
import {
	allowsAnonymousRead,
	bearerToken,
	invalidCredentialError,
	missingCredentialError,
} from "../auth/read-plane.ts";
import { instanceTokenMatches } from "../instance-bind.ts";
import { getChainTip } from "../lib/chain-tip.ts";
import { getTenantScopedAccountId } from "../lib/request-scope.ts";
import {
	SubgraphNotFoundError,
	handleRowById,
	handleTableAggregate,
	handleTableCount,
	handleTableStream,
	querySubgraph,
} from "../subgraphs/read-core.ts";
import {
	InvalidColumnError,
	MAX_LIMIT,
	buildWhereConditions,
	getSubgraphSchema,
	getValidColumns,
	ident,
	parseQueryParams,
	subgraphSchemaName,
} from "./subgraph-query-helpers.ts";
import {
	buildSubgraphDetailFromRow,
	cache,
	readSpecOptions,
} from "./subgraphs.ts";
import {
	type SortDir,
	decodeSortedCursor,
	encodeSortedCursor,
} from "./v1-cursor.ts";

// System columns aren't in a table's SubgraphColumn map (they're emitted
// directly in DDL — see emitTableDDL), so their SQL types for cursor casting
// are hardcoded here rather than looked up through TYPE_MAP.
const SYSTEM_COLUMN_SQL_TYPES: Record<string, string> = {
	_id: "BIGINT",
	_block_height: "BIGINT",
	_tx_id: "TEXT",
	_created_at: "TIMESTAMPTZ",
};

/** SQL type to cast a `_sort` column's cursor value to, so the keyset
 *  predicate compares apples to apples (a NUMERIC compared as TEXT sorts
 *  "9" > "10"). Derived from the table's declared column type — never
 *  guessed from the value's shape. */
function sortColumnSqlType(
	column: string,
	tableDef: { columns: Record<string, { type: keyof typeof TYPE_MAP }> },
): string {
	const system = SYSTEM_COLUMN_SQL_TYPES[column];
	if (system) return system;
	const col = tableDef.columns[column];
	return col ? TYPE_MAP[col.type] : "TEXT";
}

/** Cursor values round-trip as strings (NUMERIC can exceed
 *  Number.MAX_SAFE_INTEGER). The postgres.js driver returns TIMESTAMPTZ as a
 *  JS Date, not a string — `.toISOString()` keeps it parseable by Postgres
 *  on the way back in; a bare `String(date)` would not be. */
function stringifySortValue(value: unknown): string {
	return value instanceof Date ? value.toISOString() : String(value);
}

/**
 * Composite keyset predicate for `(sortColumn, _id)` pagination, both sorted
 * the SAME direction so the comparison is monotonic. NULLs are pinned to
 * Postgres's own default placement per direction (ASC → NULLS LAST, DESC →
 * NULLS FIRST — see the ORDER BY this pairs with), so a plain index on the
 * column already matches the on-disk order and needs no NULLS-order override.
 *
 * SQL row comparison short-circuits to NULL (not true) when the sort column
 * is NULL, which would silently drop rows — so the NULL partition is paged
 * separately, by `_id` alone, and the two partitions are stitched so the
 * transition never skips or repeats a row:
 *   - ASC (non-NULL values first, NULLs last): while the cursor's sort value
 *     is non-NULL, take every remaining non-NULL row past the cursor PLUS
 *     every NULL row unconditionally (they always sort after any non-NULL
 *     value). Once the cursor itself is in the NULL partition, only page
 *     the NULLs, by `_id`.
 *   - DESC (NULLs first, non-NULL values last): while the cursor is in the
 *     NULL partition, take the remaining NULLs (by `_id`) PLUS every
 *     non-NULL row unconditionally (they always sort after the NULLs).
 *     Once the cursor's sort value is non-NULL, only page the non-NULL rows.
 */
const INT8_MAX = 9_223_372_036_854_775_807n;

function buildSortedKeysetPredicate(
	sortColumn: string,
	sqlType: string,
	dir: "ASC" | "DESC",
	position: { value: string | null; id: string },
	params: unknown[],
): string {
	if (!/^\d+$/.test(position.id) || BigInt(position.id) > INT8_MAX) {
		throw new ValidationError(`invalid cursor id: ${position.id}`);
	}
	const col = ident(sortColumn);
	const pushIdParam = () => {
		params.push(position.id);
		return `$${params.length}::BIGINT`;
	};
	const pushValueParam = (value: string) => {
		params.push(value);
		const ref = `$${params.length}`;
		return sqlType === "TIMESTAMPTZ"
			? `(${ref}::TEXT)::TIMESTAMPTZ`
			: `${ref}::${sqlType}`;
	};
	if (dir === "ASC") {
		if (position.value !== null) {
			const vRef = pushValueParam(position.value);
			const idRef = pushIdParam();
			return `((${col} IS NOT NULL AND (${col}, "_id") > (${vRef}, ${idRef})) OR ${col} IS NULL)`;
		}
		const idRef = pushIdParam();
		return `(${col} IS NULL AND "_id" > ${idRef})`;
	}
	if (position.value !== null) {
		const vRef = pushValueParam(position.value);
		const idRef = pushIdParam();
		return `(${col} IS NOT NULL AND (${col}, "_id") < (${vRef}, ${idRef}))`;
	}
	const idRef = pushIdParam();
	return `((${col} IS NULL AND "_id" < ${idRef}) OR ${col} IS NOT NULL)`;
}

const app = new Hono();

app.use("*", async (c, next) => {
	const raw = bearerToken(c);
	if (raw !== null && instanceTokenMatches(raw)) {
		await next();
		return;
	}
	if (!allowsAnonymousRead()) {
		throw raw === null ? missingCredentialError() : invalidCredentialError();
	}
	await next();
});

async function requireReadableSubgraph(
	c: Context,
	name: string,
): Promise<Subgraph> {
	if (isSharedSubgraphStack()) {
		const accountId = getTenantScopedAccountId(c);
		if (!accountId) throw new ForbiddenError("Missing account scope header");
		const subgraph = await getSubgraph(getDb(), name, accountId);
		if (!subgraph) throw new SubgraphNotFoundError(name);
		return subgraph;
	}
	const subgraph = cache.get(name);
	if (!subgraph) throw new SubgraphNotFoundError(name);
	return subgraph;
}

function extractSources(v: Subgraph): string[] {
	const sources = (v.definition as { sources?: Record<string, unknown> })
		.sources;
	if (!sources) return [];
	const out = new Set<string>();
	for (const filter of Object.values(sources)) {
		const f = filter as { contractId?: unknown; assetIdentifier?: unknown };
		if (typeof f.contractId === "string") out.add(f.contractId);
		if (typeof f.assetIdentifier === "string") {
			const principal = f.assetIdentifier.split("::")[0];
			if (principal) out.add(principal);
		}
	}
	return [...out];
}

function summarize(
	v: Subgraph,
	chainTip: number,
	rowCounts: Map<string, number>,
) {
	const lastProcessed = Number(v.last_processed_block) || 0;
	return {
		name: v.name,
		description:
			typeof (v.definition as { description?: unknown }).description ===
			"string"
				? ((v.definition as { description: string }).description ?? null)
				: null,
		status: v.status,
		version: v.version,
		created_at: v.created_at.toISOString(),
		total_rows: rowCounts.get(subgraphSchemaName(v)) ?? 0,
		sources: extractSources(v),
		last_processed_block: lastProcessed,
		blocks_behind: Math.max(0, chainTip - lastProcessed),
		tables: Object.keys(getSubgraphSchema(v)),
		url: `/v1/subgraphs/${v.name}`,
	};
}

async function getRowCounts(): Promise<Map<string, number>> {
	const counts = new Map<string, number>();
	try {
		const { rows } = await sql
			.raw(
				`SELECT schemaname, SUM(n_live_tup)::bigint AS total_rows FROM pg_stat_user_tables WHERE schemaname LIKE 'subgraph_%' GROUP BY schemaname`,
			)
			.execute(getDb());
		for (const r of rows as { schemaname: string; total_rows: string }[]) {
			counts.set(r.schemaname, Number(r.total_rows));
		}
	} catch {}
	return counts;
}

const ANON_DIRECTORY_TTL_MS = 10_000;

let anonDirectoryCache: {
	body: string;
	etag: string;
	computedAt: number;
} | null = null;

export function resetAnonDirectoryCache(): void {
	anonDirectoryCache = null;
}

app.get("/", async (c) => {
	if (isSharedSubgraphStack()) {
		const accountId = getTenantScopedAccountId(c);
		if (!accountId) throw new ForbiddenError("Missing account scope header");
		const [subgraphs, chainTip, rowCounts] = await Promise.all([
			listSubgraphs(getDb(), accountId),
			getChainTip(),
			getRowCounts(),
		]);
		c.header("Cache-Control", "private, no-store");
		return c.json({
			subgraphs: subgraphs.map((v) => summarize(v, chainTip, rowCounts)),
			tip: { block_height: chainTip },
			envelope: {
				rows: "GET /v1/subgraphs/:name/:table → { rows, next_cursor, tip }",
				cursor:
					"_id keyset by default, or ?_sort=<column>&_order=asc|desc for a composite keyset; pass ?cursor=<next_cursor> to resume",
			},
		});
	}

	// The directory does not vary on the bearer, so it is cacheable (the
	// directory is the hot path). Short TTL memoization skips the row-count
	// aggregate + tip lookup + summarize pass (and the ETag hash) on repeat
	// hits, including 304 revalidations.
	const now = Date.now();
	if (
		anonDirectoryCache &&
		now - anonDirectoryCache.computedAt < ANON_DIRECTORY_TTL_MS
	) {
		c.header("Cache-Control", "public, max-age=30");
		c.header("ETag", anonDirectoryCache.etag);
		if (c.req.header("if-none-match") === anonDirectoryCache.etag) {
			return c.body(null, 304);
		}
		c.header("Content-Type", "application/json");
		return c.body(anonDirectoryCache.body, 200);
	}

	const [chainTip, rowCounts] = await Promise.all([
		getChainTip(),
		getRowCounts(),
	]);
	const out = cache.getAll().map((v) => summarize(v, chainTip, rowCounts));
	const body = {
		subgraphs: out,
		tip: { block_height: chainTip },
		envelope: {
			rows: "GET /v1/subgraphs/:name/:table → { rows, next_cursor, tip }",
			cursor:
				"_id keyset by default, or ?_sort=<column>&_order=asc|desc for a composite keyset; pass ?cursor=<next_cursor> to resume",
		},
	};
	const bodyString = JSON.stringify(body);
	const etag = `"${Bun.hash(bodyString).toString(16)}"`;
	anonDirectoryCache = { body: bodyString, etag, computedAt: Date.now() };
	c.header("Cache-Control", "public, max-age=30");
	c.header("ETag", etag);
	if (c.req.header("if-none-match") === etag) {
		return c.body(null, 304);
	}
	return c.json(body);
});

app.get("/:subgraphName", async (c) => {
	const { subgraphName } = c.req.param();
	const subgraph = await requireReadableSubgraph(c, subgraphName);
	const schema = getSubgraphSchema(subgraph);
	const chainTip = await getChainTip();
	const lastProcessed = Number(subgraph.last_processed_block) || 0;
	return c.json({
		name: subgraph.name,
		description:
			typeof (subgraph.definition as { description?: unknown }).description ===
			"string"
				? (subgraph.definition as { description: string }).description
				: null,
		version: subgraph.version,
		status: subgraph.status,
		created_at: subgraph.created_at.toISOString(),
		sources: extractSources(subgraph),
		start_block: Number(subgraph.start_block) || 0,
		tables: Object.fromEntries(
			Object.entries(schema).map(([table, def]) => {
				const columns = (def as { columns: Record<string, { type?: string }> })
					.columns;
				return [
					table,
					{
						endpoint: `/v1/subgraphs/${subgraph.name}/${table}`,
						columns: Object.keys(columns),
						column_types: Object.fromEntries(
							Object.entries(columns).map(([n, col]) => [
								n,
								col.type ?? "text",
							]),
						),
					},
				];
			}),
		),
		tip: {
			block_height: chainTip,
			subgraph_height: lastProcessed,
			blocks_behind: Math.max(0, chainTip - lastProcessed),
		},
		docs: {
			openapi: `/v1/subgraphs/${subgraph.name}/openapi.json`,
			schema: `/v1/subgraphs/${subgraph.name}/schema.json`,
			markdown: `/v1/subgraphs/${subgraph.name}/docs.md`,
		},
	});
});

// Same generators as /api/subgraphs. Registered before
// /:subgraphName/:tableName so the static segments win.

app.get("/:subgraphName/openapi.json", async (c) => {
	const { subgraphName } = c.req.param();
	const subgraph = await requireReadableSubgraph(c, subgraphName);
	const detail = await buildSubgraphDetailFromRow(subgraph);
	const { generateSubgraphOpenApi } = await import(
		"@secondlayer/shared/subgraphs/spec"
	);
	return c.json(generateSubgraphOpenApi(detail, readSpecOptions(c)));
});

app.get("/:subgraphName/schema.json", async (c) => {
	const { subgraphName } = c.req.param();
	const subgraph = await requireReadableSubgraph(c, subgraphName);
	const detail = await buildSubgraphDetailFromRow(subgraph);
	const { generateSubgraphAgentSchema } = await import(
		"@secondlayer/shared/subgraphs/spec"
	);
	return c.json(generateSubgraphAgentSchema(detail, readSpecOptions(c)));
});

app.get("/:subgraphName/docs.md", async (c) => {
	const { subgraphName } = c.req.param();
	const subgraph = await requireReadableSubgraph(c, subgraphName);
	const detail = await buildSubgraphDetailFromRow(subgraph);
	const { generateSubgraphMarkdown } = await import(
		"@secondlayer/shared/subgraphs/spec"
	);
	return c.text(generateSubgraphMarkdown(detail, readSpecOptions(c)), 200, {
		"Content-Type": "text/markdown; charset=utf-8",
	});
});

app.get("/:subgraphName/:tableName/count", async (c) => {
	const { subgraphName, tableName } = c.req.param();
	const subgraph = await requireReadableSubgraph(c, subgraphName);
	return handleTableCount(c, subgraph, tableName);
});

app.get("/:subgraphName/:tableName/aggregate", async (c) => {
	const { subgraphName, tableName } = c.req.param();
	const subgraph = await requireReadableSubgraph(c, subgraphName);
	return handleTableAggregate(c, subgraph, tableName);
});

app.get("/:subgraphName/:tableName/stream", async (c) => {
	const { subgraphName, tableName } = c.req.param();
	const subgraph = await requireReadableSubgraph(c, subgraphName);
	return await handleTableStream(c, subgraph, tableName);
});

app.get("/:subgraphName/:tableName/:id", async (c) => {
	const { subgraphName, tableName, id } = c.req.param();
	if (id === "count" || id === "stream" || id === "aggregate") return;
	const subgraph = await requireReadableSubgraph(c, subgraphName);
	return handleRowById(c, subgraph, tableName, id);
});

// /v1 envelope: { rows, next_cursor, tip } with keyset pagination — by `_id`
// by default, or by `?_sort=<column>&_order=asc|desc` (single column; the
// cursor becomes a composite `(sort_value, _id)` pair, opaque either way).
// No offset (deep OFFSET scans hurt on big tables). Filters/_fields/_limit
// work as on /api.
app.get("/:subgraphName/:tableName", async (c) => {
	const { subgraphName, tableName } = c.req.param();
	const subgraph = await requireReadableSubgraph(c, subgraphName);

	const tableDef = getSubgraphSchema(subgraph)[tableName];
	if (!tableDef) {
		return c.json({ error: "Table not found", code: "TABLE_NOT_FOUND" }, 404);
	}
	const validColumns = getValidColumns(tableDef);

	const { cursor: cursorRaw, ...query } = c.req.query();
	if ("_offset" in query) {
		throw new ValidationError(
			"/v1 uses cursor pagination ordered by _id (or _sort, if given): pass ?cursor=<next_cursor> to resume, _order=asc|desc for direction (no _offset — deep OFFSET scans hurt on big tables)",
		);
	}
	// /v1 sorting is single-column only: the keyset cursor is a composite
	// (sort_column, _id) pair, and there's no single well-ordered tiebreaker
	// structure for a multi-column sort to build a stable cursor from.
	// jsonb is excluded too — it has no meaningful ordering.
	if ("_sort" in query) {
		const sortValue = query._sort ?? "";
		if (sortValue.split(",").length > 1) {
			throw new ValidationError(
				`_sort=${sortValue} is not valid: /v1 sorts by a single column only (composite keyset pagination pairs it with the _id tiebreaker, which only works for one column)`,
			);
		}
		const sortType = tableDef.columns[sortValue.trim()]?.type;
		if (sortType === "jsonb") {
			throw new ValidationError(
				`_sort=${sortValue} is not valid: jsonb columns have no meaningful ordering`,
			);
		}
	}
	// /v1 has no _offset, so _order means direction — of the implicit _id
	// scan, or of the _sort column when _sort is present. Either way it's a
	// single asc|desc, never a column name or a multi-value list. (The shared
	// parser also rejects non-asc|desc elements, but with a message written
	// for the legacy _sort=a,b&_order=desc,asc shape; this one teaches /v1's.)
	if ("_order" in query) {
		const orderValue = query._order ?? "";
		const dirs = orderValue.split(",").map((s) => s.trim().toLowerCase());
		if (dirs.length !== 1 || (dirs[0] !== "asc" && dirs[0] !== "desc")) {
			throw new ValidationError(
				`_order=${orderValue} is not valid: /v1 takes a single asc|desc value — direction of the _id scan, or of the _sort column when _sort is present.`,
			);
		}
	}
	// /v1 is the documented public surface — malformed/out-of-range _limit is a
	// caller error, not a hint to silently substitute the default or clamp.
	if ("_limit" in query) {
		const limitValue = query._limit ?? "";
		const n = Number.parseInt(limitValue, 10);
		if (!/^\d+$/.test(limitValue) || n < 1 || n > MAX_LIMIT) {
			throw new ValidationError(
				`_limit=${limitValue} is not valid: /v1 requires an integer between 1 and ${MAX_LIMIT}`,
			);
		}
	}

	try {
		const parsed = parseQueryParams(query, validColumns, tableDef, tableName);
		const sortSpec = parsed.sorts[0];
		// The sort column's direction doubles as the _id tiebreaker's direction
		// (composite keyset comparisons must be monotonic). Without _sort,
		// _order applies to the implicit _id ordering — unchanged. (parsed.sorts
		// can only hold this same single entry — see sortSpec above — so there's
		// no other case to fold in here.)
		const order = sortSpec
			? sortSpec.order
			: c.req.query("_order")?.toLowerCase() === "desc"
				? "DESC"
				: "ASC";

		const sn = subgraphSchemaName(subgraph);
		const params: unknown[] = [];
		const conditions = buildWhereConditions(parsed, params);
		const sortSqlType = sortSpec
			? sortColumnSqlType(sortSpec.column, tableDef)
			: null;
		const isTimestamptzSort = sortSpec != null && sortSqlType === "TIMESTAMPTZ";

		if (sortSpec && sortSqlType) {
			const dir = sortSpec.order.toLowerCase() as SortDir;
			if (cursorRaw != null) {
				const position = decodeSortedCursor(cursorRaw, {
					column: sortSpec.column,
					order: dir,
				});
				conditions.push(
					buildSortedKeysetPredicate(
						sortSpec.column,
						sortSqlType,
						sortSpec.order,
						position,
						params,
					),
				);
			}
		} else {
			// Unchanged legacy path: a bare `_id` cursor, exactly as before —
			// every pre-`_sort` client keeps working byte-for-byte.
			const cursor =
				cursorRaw != null &&
				/^(0|[1-9]\d*)$/.test(cursorRaw) &&
				Number.isSafeInteger(Number(cursorRaw))
					? Number(cursorRaw)
					: null;
			if (cursorRaw != null && cursor == null) {
				throw new ValidationError(`invalid cursor: ${cursorRaw}`);
			}
			if (cursor != null) {
				params.push(cursor);
				conditions.push(
					`"_id" ${order === "ASC" ? ">" : "<"} $${params.length}`,
				);
			}
		}

		// `_id` is the keyset cursor — not the caller's to omit (the Index
		// ALWAYS_PROJECTED rule, applied here). Select it regardless of `_fields`,
		// build the cursor from the raw value, and strip it from the emitted rows
		// when it wasn't requested — otherwise a full page with `_fields` set
		// returns next_cursor: null and silently truncates the result set. The
		// `_sort` column gets the identical treatment when present: the cursor
		// needs its value even if the caller only asked for other fields.
		const wantsId = !parsed.fields || parsed.fields.includes("_id");
		const wantsSortColumn =
			!sortSpec || !parsed.fields || parsed.fields.includes(sortSpec.column);
		const forcedColumns = sortSpec ? ["_id", sortSpec.column] : ["_id"];
		const baseSelectFields = parsed.fields
			? [...new Set([...forcedColumns, ...parsed.fields])]
					.map((f) => ident(f))
					.join(", ")
			: "*";
		const selectFields =
			isTimestamptzSort && sortSpec
				? `${baseSelectFields}, to_char(${ident(sortSpec.column)} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "__sl_sort_cursor"`
				: baseSelectFields;
		let text = `SELECT ${selectFields} FROM ${ident(sn)}.${ident(tableName)}`;
		if (conditions.length > 0) text += ` WHERE ${conditions.join(" AND ")}`;
		if (sortSpec) {
			// NULLS LAST/FIRST is Postgres's own default for ASC/DESC respectively
			// (verified: `ORDER BY x ASC` already puts NULLs last, `DESC` already
			// puts them first) — spelled out explicitly so the ordering doesn't
			// silently change if that default is ever revisited, while staying
			// exactly what a plain index on the column already produces.
			const nulls = sortSpec.order === "ASC" ? "NULLS LAST" : "NULLS FIRST";
			text += ` ORDER BY ${ident(sortSpec.column)} ${sortSpec.order} ${nulls}, "_id" ${sortSpec.order}`;
		} else {
			text += ` ORDER BY "_id" ${order}`;
		}
		text += ` LIMIT ${parsed.limit}`;

		const [rows, chainTip] = await Promise.all([
			querySubgraph(subgraph, text, params),
			getChainTip(),
		]);

		const lastRow = rows[rows.length - 1] as
			| Record<string, unknown>
			| undefined;
		let nextCursor: string | null = null;
		// Set on every page that returned rows, so a tailing poller resumes with
		// `cursor = next_cursor ?? cursor`; an empty page has no position to give.
		if (lastRow?._id != null) {
			if (sortSpec) {
				const rawSortValue = lastRow[sortSpec.column];
				const cursorSortVal = isTimestamptzSort
					? ((lastRow.__sl_sort_cursor as string | null) ?? null)
					: rawSortValue == null
						? null
						: stringifySortValue(rawSortValue);
				nextCursor = encodeSortedCursor(
					sortSpec.column,
					sortSpec.order.toLowerCase() as SortDir,
					cursorSortVal,
					String(lastRow._id),
				);
			} else {
				nextCursor = String(lastRow._id);
			}
		}
		const stripKeys: string[] = [];
		if (!wantsId) stripKeys.push("_id");
		if (sortSpec && !wantsSortColumn) stripKeys.push(sortSpec.column);
		if (isTimestamptzSort) stripKeys.push("__sl_sort_cursor");
		const emitted =
			stripKeys.length === 0
				? Array.from(rows)
				: Array.from(rows, (row) => {
						const rest = { ...(row as Record<string, unknown>) };
						for (const k of stripKeys) delete rest[k];
						return rest;
					});
		const lastProcessed = Number(subgraph.last_processed_block) || 0;

		return c.json({
			rows: emitted,
			next_cursor: nextCursor,
			tip: {
				block_height: chainTip,
				subgraph_height: lastProcessed,
				blocks_behind: Math.max(0, chainTip - lastProcessed),
			},
		});
	} catch (e) {
		if (e instanceof InvalidColumnError) {
			return c.json({ error: e.message, code: "INVALID_COLUMN" }, 400);
		}
		throw e;
	}
});

export default app;
