import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { closeDb, getDb } from "@secondlayer/shared/db";
import { pgSchemaNameForAccount } from "@secondlayer/shared/db/queries/subgraphs";
import postgres from "postgres";
import { runFileMigrations } from "../../packages/shared/src/db/migrate.ts";
import {
	dbUrlFromEnv,
	graduateSubgraph,
	inspectSchema,
	parseArgs,
	parseEnvText,
	rewriteDumpSchema,
	verifyParity,
} from "./graduate-subgraph.ts";

const HAS_DB = Boolean(process.env.DATABASE_URL);

describe("graduate-subgraph helpers", () => {
	test("parseArgs defaults to dry-run and requires --apply for --drop-source", () => {
		const accountId = randomUUID();
		expect(
			parseArgs(["--account", accountId, "--subgraph", "dex-swaps"]),
		).toEqual({
			accountId,
			subgraph: "dex-swaps",
			from: undefined,
			to: undefined,
			controlDb: undefined,
			apply: false,
			dropSource: false,
		});
		expect(
			parseArgs([
				"--account",
				accountId,
				"--subgraph",
				"dex-swaps",
				"--drop-source",
			]),
		).toBe("--drop-source requires --apply");
		expect(
			parseArgs([
				"--account",
				accountId,
				"--subgraph",
				"dex-swaps",
				"--apply",
				"--drop-source",
			]),
		).toMatchObject({ apply: true, dropSource: true });
		expect(parseArgs(["--subgraph", "dex-swaps"])).toBeString();
		expect(parseArgs(["--account", accountId])).toBeString();
	});

	test("dbUrlFromEnv resolves DATABASE_URL or TENANT_PG_IP", () => {
		expect(
			dbUrlFromEnv(
				parseEnvText("POSTGRES_PASSWORD=a/b\nTENANT_PG_IP=10.200.1.5\n"),
			),
		).toBe("postgres://secondlayer:a%2Fb@10.200.1.5:5432/secondlayer");
		expect(
			dbUrlFromEnv(parseEnvText("DATABASE_URL=postgres://u:p@host:5432/db\n")),
		).toBe("postgres://u:p@host:5432/db");
	});

	test("rewriteDumpSchema rewrites quoted and unquoted schema names", () => {
		const dump = [
			'CREATE SCHEMA "subgraph_a1b2c3d4_swaps";',
			"CREATE TABLE subgraph_a1b2c3d4_swaps.swaps (_id bigint DEFAULT nextval('subgraph_a1b2c3d4_swaps.swaps__id_seq'::regclass));",
			'CREATE INDEX idx_sender ON "subgraph_a1b2c3d4_swaps"."swaps" (sender);',
		].join("\n");
		const rewritten = rewriteDumpSchema(
			dump,
			"subgraph_a1b2c3d4_swaps",
			"subgraph_swaps",
		);
		expect(rewritten).not.toContain("subgraph_a1b2c3d4_swaps");
		expect(rewritten).toContain('CREATE SCHEMA "subgraph_swaps";');
		expect(rewritten).toContain(
			"nextval('subgraph_swaps.swaps__id_seq'::regclass)",
		);
		expect(rewritten).toContain('ON "subgraph_swaps"."swaps"');
	});

	test("verifyParity detects matching and mismatched table counts", () => {
		expect(
			verifyParity({ swaps: 10, pools: 2 }, { swaps: 10, pools: 2 }),
		).toEqual({ ok: true, mismatches: [] });
		const mismatch = verifyParity(
			{ swaps: 10, pools: 2 },
			{ swaps: 9, extra: 1 },
		);
		expect(mismatch.ok).toBe(false);
		expect(mismatch.mismatches).toHaveLength(3);
	});
});

async function adminExec(query: string): Promise<void> {
	const sql = postgres(process.env.DATABASE_URL ?? "", { max: 1 });
	try {
		await sql.unsafe(query);
	} finally {
		await sql.end();
	}
}

describe.skipIf(!HAS_DB)("graduateSubgraph live Postgres parity", () => {
	const suffix = `${Date.now().toString(36)}_${process.pid}`;
	const sourceDbName = `grad_src_${suffix}`;
	const targetDbName = `grad_dst_${suffix}`;
	const accountId = randomUUID();
	const subgraphName = "dex-swaps";
	const sourceSchema = pgSchemaNameForAccount(accountId, subgraphName);
	let sourceUrl = "";
	let targetUrl = "";
	let sourceSql: postgres.Sql;
	let targetSql: postgres.Sql;

	beforeAll(async () => {
		const base = new URL(process.env.DATABASE_URL ?? "");
		await adminExec(`CREATE DATABASE ${sourceDbName}`);
		await adminExec(`CREATE DATABASE ${targetDbName}`);

		const srcU = new URL(base.toString());
		srcU.pathname = `/${sourceDbName}`;
		sourceUrl = srcU.toString();

		const dstU = new URL(base.toString());
		dstU.pathname = `/${targetDbName}`;
		targetUrl = dstU.toString();

		const srcMig = await runFileMigrations(getDb(sourceUrl));
		if (srcMig.error) throw srcMig.error;
		const dstMig = await runFileMigrations(getDb(targetUrl));
		if (dstMig.error) throw dstMig.error;

		sourceSql = postgres(sourceUrl, { max: 2 });
		targetSql = postgres(targetUrl, { max: 2 });

		await sourceSql.unsafe(`CREATE SCHEMA "${sourceSchema}"`);
		await sourceSql.unsafe(`
			CREATE TABLE "${sourceSchema}"."swaps" (
				"_id" BIGSERIAL PRIMARY KEY,
				"_block_height" BIGINT NOT NULL,
				"_tx_id" TEXT NOT NULL,
				"sender" TEXT NOT NULL,
				"amount" NUMERIC NOT NULL,
				"meta" JSONB
			)
		`);
		await sourceSql.unsafe(
			`CREATE INDEX "idx_swaps_sender" ON "${sourceSchema}"."swaps" ("sender")`,
		);
		await sourceSql.unsafe(
			`INSERT INTO "${sourceSchema}"."swaps" ("_block_height", "_tx_id", "sender", "amount", "meta")
			 VALUES
			   (499998, '0xtx1', 'SP1AAA', 1000, '{"pool":"stx-usda"}'::jsonb),
			   (499999, '0xtx2', 'SP2BBB', 2500, '{"pool":"stx-sbtc"}'::jsonb),
			   (500000, '0xtx3', 'SP1AAA', 500, NULL)`,
		);

		await sourceSql`
			INSERT INTO subgraphs (
				name, version, status, definition, schema_hash, handler_path,
				schema_name, start_block, last_processed_block, last_processed_block_hash,
				total_processed, total_errors, account_id, handler_code, source_code
			) VALUES (
				${subgraphName},
				'1.0.0',
				'active',
				${sourceSql.json({ name: subgraphName, sources: {}, schema: { swaps: {} } })},
				'hash_abc',
				${`shared://${sourceSchema}`},
				${sourceSchema},
				499900,
				500000,
				'0xblock500000',
				3,
				0,
				${accountId},
				'export default { handlers: {} };',
				'export default defineSubgraph({});'
			)
		`;
	});

	afterAll(async () => {
		await sourceSql?.end();
		await targetSql?.end();
		await closeDb();
		await adminExec(`DROP DATABASE IF EXISTS ${sourceDbName} WITH (FORCE)`);
		await adminExec(`DROP DATABASE IF EXISTS ${targetDbName} WITH (FORCE)`);
	});

	test("dry-run reports size and counts without mutating target or source", async () => {
		const res = await graduateSubgraph({
			accountId,
			subgraphName,
			sourceSql,
			targetSql,
			sourceUrl,
			targetUrl,
			apply: false,
			dropSource: false,
			preferSqlCopy: true,
		});

		expect(res.mode).toBe("dry-run");
		expect(res.sourceSchema).toBe(sourceSchema);
		expect(res.targetSchema).toBe("subgraph_dex_swaps");
		expect(res.lastProcessedBlock).toBe(500000);
		expect(res.tables).toEqual({ swaps: 3 });
		expect(res.totalRows).toBe(3);
		expect(res.sizeBytes).toBeGreaterThan(0);
		expect(res.alreadyOnTarget).toBe(false);
		expect(res.copied).toBe(false);

		const targetRows = await targetSql`SELECT id FROM subgraphs`;
		expect(targetRows).toHaveLength(0);
	});

	test("--apply copies schema with row parity, pauses source, is idempotent, and --drop-source cleans up", async () => {
		const applied = await graduateSubgraph({
			accountId,
			subgraphName,
			sourceSql,
			targetSql,
			sourceUrl,
			targetUrl,
			apply: true,
			dropSource: false,
			preferSqlCopy: true,
		});

		expect(applied.mode).toBe("apply");
		expect(applied.copied).toBe(true);
		expect(applied.parityOk).toBe(true);
		expect(applied.droppedSource).toBe(false);
		expect(applied.tables).toEqual({ swaps: 3 });

		const [srcMeta] = await sourceSql<{ status: string }[]>`
			SELECT status FROM subgraphs WHERE account_id = ${accountId} AND name = ${subgraphName}
		`;
		expect(srcMeta?.status).toBe("error");

		const [dstMeta] = await targetSql<
			{
				account_id: string;
				status: string;
				schema_name: string;
				last_processed_block: string;
				last_processed_block_hash: string;
			}[]
		>`
			SELECT account_id, status, schema_name, last_processed_block, last_processed_block_hash
			FROM subgraphs
			WHERE name = ${subgraphName}
		`;
		expect(dstMeta).toEqual({
			account_id: "",
			status: "active",
			schema_name: "subgraph_dex_swaps",
			last_processed_block: "500000",
			last_processed_block_hash: "0xblock500000",
		});

		const dstRows = await targetSql.unsafe<
			{ sender: string; amount: string; meta: unknown }[]
		>(
			'SELECT sender, amount::text, meta FROM "subgraph_dex_swaps"."swaps" ORDER BY "_id"',
		);
		expect([...dstRows]).toEqual([
			{ sender: "SP1AAA", amount: "1000", meta: { pool: "stx-usda" } },
			{ sender: "SP2BBB", amount: "2500", meta: { pool: "stx-sbtc" } },
			{ sender: "SP1AAA", amount: "500", meta: null },
		]);

		const second = await graduateSubgraph({
			accountId,
			subgraphName,
			sourceSql,
			targetSql,
			sourceUrl,
			targetUrl,
			apply: true,
			dropSource: false,
			preferSqlCopy: true,
		});
		expect(second.alreadyOnTarget).toBe(true);
		expect(second.copied).toBe(false);
		expect(second.parityOk).toBe(true);

		const dropped = await graduateSubgraph({
			accountId,
			subgraphName,
			sourceSql,
			targetSql,
			sourceUrl,
			targetUrl,
			apply: true,
			dropSource: true,
			preferSqlCopy: true,
		});
		expect(dropped.droppedSource).toBe(true);
		expect(dropped.parityOk).toBe(true);

		const remainingSrc = await sourceSql`
			SELECT id FROM subgraphs WHERE account_id = ${accountId} AND name = ${subgraphName}
		`;
		expect(remainingSrc).toHaveLength(0);
		const afterDropSnap = await inspectSchema(sourceSql, sourceSchema);
		expect(afterDropSnap.tables).toEqual({});
	});
});
