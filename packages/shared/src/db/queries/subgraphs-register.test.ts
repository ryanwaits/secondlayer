import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { sql } from "kysely";
import { getDb } from "../index.ts";
import { deleteSubgraph, getSubgraph, registerSubgraph } from "./subgraphs.ts";

const SKIP = !process.env.DATABASE_URL;

describe.skipIf(SKIP)("local subgraph registration", () => {
	const previousMode = process.env.INSTANCE_MODE;
	const SG = `oss-register-${crypto.randomUUID().slice(0, 8)}`;
	const SCHEMA = `subgraph_${SG.replace(/-/g, "_")}`;
	const registration = (version: string) => ({
		name: SG,
		version,
		schemaName: SCHEMA,
		definition: { name: SG, sources: {}, schema: {}, handlers: {} },
		schemaHash: `${SG}-${version}`,
		handlerPath: `/tmp/${SG}.ts`,
		startBlock: 1,
	});

	beforeAll(() => {
		process.env.INSTANCE_MODE = "oss";
	});

	afterAll(async () => {
		await getDb().deleteFrom("subgraphs").where("name", "=", SG).execute();
		if (previousMode === undefined) process.env.INSTANCE_MODE = undefined;
		else process.env.INSTANCE_MODE = previousMode;
	});

	test("concurrent deploys of one name leave a single row", async () => {
		const db = getDb();
		const results = await Promise.all(
			Array.from({ length: 8 }, (_, i) =>
				registerSubgraph(db, registration(`1.0.${i}`)),
			),
		);

		expect(new Set(results.map((r) => r.id)).size).toBe(1);
		const rows = await db
			.selectFrom("subgraphs")
			.select("id")
			.where("name", "=", SG)
			.execute();
		expect(rows).toHaveLength(1);
	});

	test("a redeploy adopts a leftover row that carries an account id", async () => {
		const db = getDb();
		const [row] = await db
			.selectFrom("subgraphs")
			.select("id")
			.where("name", "=", SG)
			.execute();
		const accountId = crypto.randomUUID();
		await db
			.insertInto("accounts")
			.values({ id: accountId, email: `${accountId}@t.local` })
			.execute();
		try {
			await db
				.updateTable("subgraphs")
				.set({ account_id: accountId })
				.where("id", "=", row?.id as string)
				.execute();

			const registered = await registerSubgraph(db, registration("2.0.0"));

			expect(registered.id).toBe(row?.id as string);
			expect(registered.account_id).toBe("");
		} finally {
			await db.deleteFrom("subgraphs").where("name", "=", SG).execute();
			await db.deleteFrom("accounts").where("id", "=", accountId).execute();
		}
	});

	test("deleteSubgraph drops the quoted schema and the row together", async () => {
		const db = getDb();
		await registerSubgraph(db, registration("3.0.0"));
		await sql`CREATE SCHEMA IF NOT EXISTS ${sql.id(SCHEMA)}`.execute(db);

		await deleteSubgraph(db, SG);

		expect(await getSubgraph(db, SG)).toBeNull();
		const { rows } = await sql<{ exists: boolean }>`
			SELECT EXISTS (
				SELECT 1 FROM information_schema.schemata WHERE schema_name = ${SCHEMA}
			) AS exists
		`.execute(db);
		expect(rows[0]?.exists).toBe(false);
	});

	test("a schema name outside subgraph_[a-z0-9_]+ is rejected by the database", async () => {
		const db = getDb();
		for (const schemaName of [
			'subgraph_x"; DROP SCHEMA public; --',
			"sg_legacy",
			"Subgraph_Upper",
		]) {
			await expect(
				registerSubgraph(db, { ...registration("4.0.0"), schemaName }),
			).rejects.toThrow("subgraphs_schema_name_check");
		}
	});
});
