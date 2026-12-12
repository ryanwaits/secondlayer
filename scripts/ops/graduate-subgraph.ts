#!/usr/bin/env bun
import { getDb } from "@secondlayer/shared/db";
import {
	pgSchemaName,
	pgSchemaNameForAccount,
	transitionSubgraph,
} from "@secondlayer/shared/db/queries/subgraphs";
import postgres from "postgres";

type Sql = ReturnType<typeof postgres>;
type Row = Record<string, unknown>;

const UUID_RE =
	/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SUBGRAPH_NAME_RE = /^[a-z0-9-]+$/;
const IDENT_RE = /^[a-z_][a-z0-9_]*$/i;

function assertIdent(name: string): string {
	if (!IDENT_RE.test(name)) {
		throw new Error(`Invalid SQL identifier: ${name}`);
	}
	return name;
}

export interface GraduateArgs {
	accountId: string;
	subgraph: string;
	from?: string;
	to?: string;
	controlDb?: string;
	apply: boolean;
	dropSource: boolean;
}

export function parseArgs(argv: string[]): GraduateArgs | string {
	const value = (flag: string) => {
		const at = argv.indexOf(flag);
		return at >= 0 ? argv[at + 1] : undefined;
	};
	const accountId = value("--account");
	const subgraph = value("--subgraph");
	if (!accountId || !UUID_RE.test(accountId)) {
		return "--account <uuid> required";
	}
	if (!subgraph || !SUBGRAPH_NAME_RE.test(subgraph)) {
		return "--subgraph <name> required (lowercase alphanumeric + hyphens)";
	}
	const apply = argv.includes("--apply");
	const dropSource = argv.includes("--drop-source");
	if (dropSource && !apply) {
		return "--drop-source requires --apply";
	}
	return {
		accountId,
		subgraph,
		from: value("--from"),
		to: value("--to"),
		controlDb: value("--control-db"),
		apply,
		dropSource,
	};
}

export function parseEnvText(text: string): Record<string, string> {
	const env: Record<string, string> = {};
	for (const line of text.split("\n")) {
		const match = line.match(/^\s*([A-Z0-9_]+)=(.*)$/);
		if (match?.[1]) env[match[1]] = match[2]?.trim() ?? "";
	}
	return env;
}

export function dbUrlFromEnv(env: Record<string, string>): string {
	if (env.DATABASE_URL) return env.DATABASE_URL;
	if (env.POSTGRES_PASSWORD && env.TENANT_PG_IP) {
		return `postgres://secondlayer:${encodeURIComponent(env.POSTGRES_PASSWORD)}@${env.TENANT_PG_IP}:5432/secondlayer`;
	}
	throw new Error("DATABASE_URL or POSTGRES_PASSWORD + TENANT_PG_IP missing");
}

export async function resolveDbSpec(spec: string): Promise<string> {
	if (spec.startsWith("postgres://") || spec.startsWith("postgresql://")) {
		return spec;
	}
	const text = await Bun.file(spec).text();
	return dbUrlFromEnv(parseEnvText(text));
}

export function rewriteDumpSchema(
	dumpSql: string,
	sourceSchema: string,
	targetSchema: string,
): string {
	assertIdent(sourceSchema);
	assertIdent(targetSchema);
	const escaped = sourceSchema.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	return dumpSql
		.replace(new RegExp(`"${escaped}"`, "g"), `"${targetSchema}"`)
		.replace(new RegExp(`\\b${escaped}\\b`, "g"), targetSchema);
}

export interface SchemaSnapshot {
	schemaName: string;
	sizeBytes: number;
	tables: Record<string, number>;
	totalRows: number;
}

export async function inspectSchema(
	sql: Sql,
	schemaName: string,
): Promise<SchemaSnapshot> {
	assertIdent(schemaName);
	const sizeRows = await sql<{ bytes: string }[]>`
		SELECT COALESCE(SUM(pg_total_relation_size(c.oid)), 0)::bigint AS bytes
		FROM pg_class c
		JOIN pg_namespace n ON n.oid = c.relnamespace
		WHERE n.nspname = ${schemaName}
	`;
	const sizeBytes = Number(sizeRows[0]?.bytes ?? 0);

	const tableRows = await sql<{ tablename: string }[]>`
		SELECT tablename
		FROM pg_tables
		WHERE schemaname = ${schemaName}
		ORDER BY tablename
	`;
	const tables: Record<string, number> = {};
	let totalRows = 0;
	for (const row of tableRows) {
		const table = assertIdent(row.tablename);
		const countRows = await sql.unsafe<{ count: string }[]>(
			`SELECT COUNT(*)::bigint AS count FROM "${schemaName}"."${table}"`,
		);
		const count = Number(countRows[0]?.count ?? 0);
		tables[table] = count;
		totalRows += count;
	}
	return { schemaName, sizeBytes, tables, totalRows };
}

export function verifyParity(
	sourceTables: Record<string, number>,
	targetTables: Record<string, number>,
): { ok: boolean; mismatches: string[] } {
	const mismatches: string[] = [];
	const allNames = new Set([
		...Object.keys(sourceTables),
		...Object.keys(targetTables),
	]);
	for (const table of [...allNames].sort()) {
		const src = sourceTables[table];
		const dst = targetTables[table];
		if (src === undefined) {
			mismatches.push(`unexpected target table ${table} (${dst} rows)`);
		} else if (dst === undefined) {
			mismatches.push(`missing target table ${table} (source has ${src} rows)`);
		} else if (src !== dst) {
			mismatches.push(`table ${table}: source=${src} target=${dst}`);
		}
	}
	return { ok: mismatches.length === 0, mismatches };
}

export async function copySchemaViaPgDump(
	sourceUrl: string,
	targetUrl: string,
	sourceSchema: string,
	targetSchema: string,
): Promise<void> {
	assertIdent(sourceSchema);
	assertIdent(targetSchema);
	const dumpProc = Bun.spawn(
		["pg_dump", "--no-owner", "--no-privileges", "-n", sourceSchema, sourceUrl],
		{ stdout: "pipe", stderr: "pipe" },
	);
	const [dumpOut, dumpErr, dumpCode] = await Promise.all([
		new Response(dumpProc.stdout).text(),
		new Response(dumpProc.stderr).text(),
		dumpProc.exited,
	]);
	if (dumpCode !== 0) {
		throw new Error(`pg_dump failed (${dumpCode}): ${dumpErr.trim()}`);
	}

	const rewritten = rewriteDumpSchema(dumpOut, sourceSchema, targetSchema);
	const restoreProc = Bun.spawn(["psql", "-v", "ON_ERROR_STOP=1", targetUrl], {
		stdin: new Blob([rewritten]),
		stdout: "pipe",
		stderr: "pipe",
	});
	const [restoreErr, restoreCode] = await Promise.all([
		new Response(restoreProc.stderr).text(),
		restoreProc.exited,
	]);
	if (restoreCode !== 0) {
		throw new Error(
			`psql restore failed (${restoreCode}): ${restoreErr.trim()}`,
		);
	}
}

interface ColumnDefRow {
	column_name: string;
	data_type: string;
	not_null: boolean;
	default_expr: string | null;
}

interface SequenceInfoRow {
	sequence_name: string;
	data_type: string;
}

export async function copySchemaViaSql(
	sourceSql: Sql,
	targetSql: Sql,
	sourceSchema: string,
	targetSchema: string,
): Promise<void> {
	assertIdent(sourceSchema);
	assertIdent(targetSchema);

	await targetSql.unsafe(`CREATE SCHEMA IF NOT EXISTS "${targetSchema}"`);

	const sequences = await sourceSql<SequenceInfoRow[]>`
		SELECT c.relname AS sequence_name, format_type(s.seqtypid, NULL) AS data_type
		FROM pg_class c
		JOIN pg_namespace n ON n.oid = c.relnamespace
		JOIN pg_sequence s ON s.seqrelid = c.oid
		WHERE n.nspname = ${sourceSchema} AND c.relkind = 'S'
		ORDER BY c.relname
	`;
	for (const seq of sequences) {
		const seqName = assertIdent(seq.sequence_name);
		await targetSql.unsafe(
			`CREATE SEQUENCE IF NOT EXISTS "${targetSchema}"."${seqName}" AS ${seq.data_type}`,
		);
	}

	const tables = await sourceSql<{ tablename: string }[]>`
		SELECT tablename
		FROM pg_tables
		WHERE schemaname = ${sourceSchema}
		ORDER BY tablename
	`;

	for (const { tablename } of tables) {
		const table = assertIdent(tablename);
		const cols = await sourceSql<ColumnDefRow[]>`
			SELECT
				a.attname AS column_name,
				format_type(a.atttypid, a.atttypmod) AS data_type,
				a.attnotnull AS not_null,
				pg_get_expr(ad.adbin, ad.adrelid) AS default_expr
			FROM pg_attribute a
			JOIN pg_class c ON c.oid = a.attrelid
			JOIN pg_namespace n ON n.oid = c.relnamespace
			LEFT JOIN pg_attrdef ad ON ad.adrelid = a.attrelid AND ad.adnum = a.attnum
			WHERE n.nspname = ${sourceSchema}
				AND c.relname = ${table}
				AND a.attnum > 0
				AND NOT a.attisdropped
			ORDER BY a.attnum
		`;

		const pkRows = await sourceSql<{ condef: string; conname: string }[]>`
			SELECT conname, pg_get_constraintdef(c.oid) AS condef
			FROM pg_constraint c
			JOIN pg_class t ON t.oid = c.conrelid
			JOIN pg_namespace n ON n.oid = t.relnamespace
			WHERE n.nspname = ${sourceSchema}
				AND t.relname = ${table}
				AND c.contype IN ('p', 'u')
			ORDER BY c.contype, c.conname
		`;

		const colDefs = cols.map((col) => {
			const name = assertIdent(col.column_name);
			const parts = [`"${name}"`, col.data_type];
			if (col.default_expr) {
				parts.push(
					`DEFAULT ${rewriteDumpSchema(col.default_expr, sourceSchema, targetSchema)}`,
				);
			}
			if (col.not_null) parts.push("NOT NULL");
			return parts.join(" ");
		});
		const constraintDefs = pkRows.map(
			(c) => `CONSTRAINT "${assertIdent(c.conname)}" ${c.condef}`,
		);

		await targetSql.unsafe(
			`CREATE TABLE IF NOT EXISTS "${targetSchema}"."${table}" (${[...colDefs, ...constraintDefs].join(", ")})`,
		);

		const colNames = cols.map((c) => assertIdent(c.column_name));
		const quotedCols = colNames.map((c) => `"${c}"`).join(", ");
		const jsonbCols = new Set(
			cols
				.filter((c) => c.data_type === "jsonb" || c.data_type === "json")
				.map((c) => c.column_name),
		);
		const rows = await sourceSql.unsafe<Row[]>(
			`SELECT ${quotedCols} FROM "${sourceSchema}"."${table}"`,
		);
		for (let i = 0; i < rows.length; i += 500) {
			const batch = rows.slice(i, i + 500).map((row) => {
				const out: Row = {};
				for (const col of colNames) {
					const val = row[col];
					out[col] =
						jsonbCols.has(col) && val !== null && val !== undefined
							? targetSql.json(val as postgres.JSONValue)
							: val;
				}
				return out;
			});
			await targetSql`
				INSERT INTO ${targetSql(`${targetSchema}.${table}`)} ${targetSql(batch, ...colNames)}
				ON CONFLICT DO NOTHING
			`;
		}

		const indexes = await sourceSql<{ indexname: string; indexdef: string }[]>`
			SELECT i.indexname, i.indexdef
			FROM pg_indexes i
			LEFT JOIN pg_constraint con
				ON con.conname = i.indexname
				AND con.connamespace = (SELECT oid FROM pg_namespace WHERE nspname = ${sourceSchema})
			WHERE i.schemaname = ${sourceSchema}
				AND i.tablename = ${table}
				AND con.oid IS NULL
			ORDER BY i.indexname
		`;
		for (const idx of indexes) {
			const ddl = rewriteDumpSchema(
				idx.indexdef,
				sourceSchema,
				targetSchema,
			).replace(/^CREATE (UNIQUE )?INDEX /, "CREATE $1INDEX IF NOT EXISTS ");
			await targetSql.unsafe(ddl);
		}
	}

	for (const seq of sequences) {
		const seqName = assertIdent(seq.sequence_name);
		const [state] = await sourceSql.unsafe<
			{ last_value: string; is_called: boolean }[]
		>(`SELECT last_value::text, is_called FROM "${sourceSchema}"."${seqName}"`);
		if (state) {
			await targetSql.unsafe(
				`SELECT setval('"${targetSchema}"."${seqName}"', $1::bigint, $2)`,
				[state.last_value, state.is_called],
			);
		}
	}
}

export interface GraduateOptions {
	accountId: string;
	subgraphName: string;
	sourceSql: Sql;
	targetSql: Sql;
	sourceUrl?: string;
	targetUrl?: string;
	controlSql?: Sql;
	apply: boolean;
	dropSource: boolean;
	preferSqlCopy?: boolean;
}

export interface GraduateResult {
	mode: "dry-run" | "apply";
	accountId: string;
	subgraphName: string;
	sourceSchema: string;
	targetSchema: string;
	lastProcessedBlock: number;
	sizeBytes: number;
	tables: Record<string, number>;
	totalRows: number;
	alreadyOnTarget: boolean;
	copied: boolean;
	parityOk: boolean | null;
	controlDbUpdated: boolean;
	droppedSource: boolean;
}

function jsonValue(sql: Sql, value: unknown): ReturnType<Sql["json"]> | null {
	if (value === null || value === undefined) return null;
	return sql.json(value as postgres.JSONValue);
}

export async function graduateSubgraph(
	opts: GraduateOptions,
): Promise<GraduateResult> {
	const [sourceRow] = await opts.sourceSql<Row[]>`
		SELECT * FROM subgraphs
		WHERE account_id = ${opts.accountId} AND name = ${opts.subgraphName}
		LIMIT 1
	`;
	if (!sourceRow) {
		throw new Error(
			`Subgraph "${opts.subgraphName}" for account ${opts.accountId} not found on shared stack`,
		);
	}

	const sourceSchema =
		(typeof sourceRow.schema_name === "string" && sourceRow.schema_name) ||
		pgSchemaNameForAccount(opts.accountId, opts.subgraphName);
	const targetSchema = pgSchemaName(opts.subgraphName);

	const initialSnapshot = await inspectSchema(opts.sourceSql, sourceSchema);
	const [existingTarget] = await opts.targetSql<{ id: string }[]>`
		SELECT id FROM subgraphs
		WHERE account_id = '' AND name = ${opts.subgraphName}
		LIMIT 1
	`;
	const alreadyOnTarget = Boolean(existingTarget);

	if (!opts.apply) {
		return {
			mode: "dry-run",
			accountId: opts.accountId,
			subgraphName: opts.subgraphName,
			sourceSchema,
			targetSchema,
			lastProcessedBlock: Number(sourceRow.last_processed_block ?? 0),
			sizeBytes: initialSnapshot.sizeBytes,
			tables: initialSnapshot.tables,
			totalRows: initialSnapshot.totalRows,
			alreadyOnTarget,
			copied: false,
			parityOk: null,
			controlDbUpdated: false,
			droppedSource: false,
		};
	}

	if (opts.controlSql) {
		const [tenant] = await opts.controlSql<
			{ account_id: string; state: string; has_subgraphs: boolean }[]
		>`
			SELECT account_id, state, has_subgraphs
			FROM tenants
			WHERE account_id = ${opts.accountId}
		`;
		if (!tenant || tenant.state === "destroyed") {
			throw new Error(
				`Dedicated tenant for account ${opts.accountId} is not provisioned (state=${tenant?.state ?? "missing"})`,
			);
		}
	}

	if (
		(sourceRow.status === "active" || sourceRow.status === "reindexing") &&
		opts.sourceUrl
	) {
		const sourceKysely = getDb(opts.sourceUrl);
		await transitionSubgraph(
			sourceKysely,
			String(sourceRow.id),
			["active", "reindexing"],
			"error",
			{
				last_error: "Graduated to dedicated stack",
				last_error_at: new Date(),
			},
		);
	}

	const [pausedRow] = await opts.sourceSql<Row[]>`
		SELECT * FROM subgraphs WHERE id = ${String(sourceRow.id)} LIMIT 1
	`;
	const effectiveRow = pausedRow ?? sourceRow;
	const sourceSnapshot = await inspectSchema(opts.sourceSql, sourceSchema);

	let copied = false;
	if (!alreadyOnTarget) {
		const canUsePgDump =
			!opts.preferSqlCopy &&
			Boolean(opts.sourceUrl && opts.targetUrl) &&
			Boolean(Bun.which("pg_dump") && Bun.which("psql"));

		if (canUsePgDump && opts.sourceUrl && opts.targetUrl) {
			await copySchemaViaPgDump(
				opts.sourceUrl,
				opts.targetUrl,
				sourceSchema,
				targetSchema,
			);
		} else {
			await copySchemaViaSql(
				opts.sourceSql,
				opts.targetSql,
				sourceSchema,
				targetSchema,
			);
		}

		const targetRecord = {
			name: String(effectiveRow.name),
			version: String(effectiveRow.version ?? "1.0.0"),
			status: "active",
			definition: jsonValue(opts.targetSql, effectiveRow.definition),
			schema_hash: String(effectiveRow.schema_hash),
			handler_path: `/data/subgraphs/${opts.subgraphName}.js`,
			schema_name: targetSchema,
			start_block: Number(effectiveRow.start_block ?? 0),
			last_processed_block: Number(effectiveRow.last_processed_block ?? 0),
			last_processed_block_hash:
				(effectiveRow.last_processed_block_hash as string | null) ?? null,
			reindex_from_block: null,
			reindex_to_block: null,
			last_error: null,
			last_error_at: null,
			total_processed: Number(effectiveRow.total_processed ?? 0),
			total_errors: Number(effectiveRow.total_errors ?? 0),
			account_id: "",
			handler_code: (effectiveRow.handler_code as string | null) ?? null,
			source_code: (effectiveRow.source_code as string | null) ?? null,
			project_id: (effectiveRow.project_id as string | null) ?? null,
			billing_paused_at: null,
			billing_paused_code: null,
			sparse_probe_targets: jsonValue(
				opts.targetSql,
				effectiveRow.sparse_probe_targets,
			),
			pin: (effectiveRow.pin as string | null) ?? null,
			pin_preimage: (effectiveRow.pin_preimage as string | null) ?? null,
			verification: jsonValue(opts.targetSql, effectiveRow.verification),
		};

		await opts.targetSql`
			INSERT INTO subgraphs ${opts.targetSql(targetRecord)}
			ON CONFLICT DO NOTHING
		`;
		copied = true;
	}

	const targetSnapshot = await inspectSchema(opts.targetSql, targetSchema);
	const parity = verifyParity(sourceSnapshot.tables, targetSnapshot.tables);
	if (!parity.ok) {
		throw new Error(
			`Row count parity check failed: ${parity.mismatches.join("; ")}`,
		);
	}

	let controlDbUpdated = false;
	if (opts.controlSql) {
		await opts.controlSql`
			UPDATE tenants
			SET has_subgraphs = true
			WHERE account_id = ${opts.accountId}
		`;
		controlDbUpdated = true;
	}

	let droppedSource = false;
	if (opts.dropSource) {
		await opts.sourceSql.unsafe(
			`DROP SCHEMA IF EXISTS "${assertIdent(sourceSchema)}" CASCADE`,
		);
		await opts.sourceSql`
			DELETE FROM subgraphs WHERE id = ${String(sourceRow.id)}
		`;
		droppedSource = true;
	}

	return {
		mode: "apply",
		accountId: opts.accountId,
		subgraphName: opts.subgraphName,
		sourceSchema,
		targetSchema,
		lastProcessedBlock: Number(effectiveRow.last_processed_block ?? 0),
		sizeBytes: sourceSnapshot.sizeBytes,
		tables: targetSnapshot.tables,
		totalRows: targetSnapshot.totalRows,
		alreadyOnTarget,
		copied,
		parityOk: true,
		controlDbUpdated,
		droppedSource,
	};
}

async function main(): Promise<number> {
	const args = parseArgs(process.argv.slice(2));
	if (typeof args === "string") {
		console.error(args);
		return 1;
	}

	const acct8 = args.accountId.replace(/-/g, "").slice(0, 8).toLowerCase();
	const secretsRoot =
		process.env.TENANT_SECRETS_ROOT ?? "/opt/secondlayer-workload";
	const fromSpec =
		args.from ??
		process.env.SHARED_SUBGRAPH_DATABASE_URL ??
		`${secretsRoot}/shared-subgraphs/.env`;
	const toSpec =
		args.to ??
		process.env.DEDICATED_DATABASE_URL ??
		`${secretsRoot}/${acct8}/.env`;
	const controlSpec = args.controlDb ?? process.env.CONTROL_DATABASE_URL;

	const sourceUrl = await resolveDbSpec(fromSpec);
	const targetUrl = await resolveDbSpec(toSpec);
	const controlUrl = controlSpec ? await resolveDbSpec(controlSpec) : undefined;

	const sourceSql = postgres(sourceUrl, { max: 2 });
	const targetSql = postgres(targetUrl, { max: 2 });
	const controlSql = controlUrl ? postgres(controlUrl, { max: 1 }) : undefined;

	try {
		const result = await graduateSubgraph({
			accountId: args.accountId,
			subgraphName: args.subgraph,
			sourceSql,
			targetSql,
			sourceUrl,
			targetUrl,
			controlSql,
			apply: args.apply,
			dropSource: args.dropSource,
		});
		console.log(JSON.stringify(result, null, 2));
		return 0;
	} finally {
		await sourceSql.end();
		await targetSql.end();
		if (controlSql) await controlSql.end();
	}
}

if (import.meta.main) {
	main().then(
		(code) => process.exit(code),
		(err) => {
			console.error(err instanceof Error ? err.message : String(err));
			process.exit(1);
		},
	);
}
