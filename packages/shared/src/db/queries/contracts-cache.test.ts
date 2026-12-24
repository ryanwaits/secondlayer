import { describe, expect, test } from "bun:test";
import {
	type CompiledQuery,
	type DatabaseConnection,
	type Driver,
	Kysely,
	PostgresAdapter,
	PostgresIntrospector,
	PostgresQueryCompiler,
	type QueryResult,
} from "kysely";
import type { Database } from "../types.ts";
import {
	forgetRegistryReading,
	recordContractDeploys,
	registryLagBlocks,
} from "./contracts.ts";

function makeRecordingDb(
	respond: (query: CompiledQuery) => unknown[] = () => [],
): { db: Kysely<Database>; queries: CompiledQuery[] } {
	const queries: CompiledQuery[] = [];
	const connection: DatabaseConnection = {
		async executeQuery<R>(
			compiledQuery: CompiledQuery,
		): Promise<QueryResult<R>> {
			queries.push(compiledQuery);
			return { rows: respond(compiledQuery) as R[] };
		},
		async *streamQuery<R>(): AsyncIterableIterator<QueryResult<R>> {},
	};
	const driver: Driver = {
		async init() {},
		async acquireConnection() {
			return connection;
		},
		async beginTransaction() {},
		async commitTransaction() {},
		async rollbackTransaction() {},
		async releaseConnection() {},
		async destroy() {},
	};
	const db = new Kysely<Database>({
		dialect: {
			createAdapter: () => new PostgresAdapter(),
			createDriver: () => driver,
			createIntrospector: (kysely) => new PostgresIntrospector(kysely),
			createQueryCompiler: () => new PostgresQueryCompiler(),
		},
	});
	return { db, queries };
}

describe("recordContractDeploys", () => {
	test("issues zero queries for an empty array", async () => {
		const { db, queries } = makeRecordingDb();
		await recordContractDeploys(db, []);
		expect(queries).toHaveLength(0);
	});

	test("deduplicates by contractId keeping the highest blockHeight in one batched upsert", async () => {
		const { db, queries } = makeRecordingDb();
		await recordContractDeploys(db, [
			{ contractId: "SP1.alpha", deployer: "SP1-old", blockHeight: 100 },
			{ contractId: "SP1.beta", deployer: "SP2", blockHeight: 150 },
			{ contractId: "SP1.alpha", deployer: "SP1-new", blockHeight: 200 },
			{ contractId: "SP1.alpha", deployer: "SP1-mid", blockHeight: 120 },
		]);

		expect(queries).toHaveLength(1);
		const query = queries[0];
		if (!query) throw new Error("expected query");
		expect(query.sql).toContain('insert into "contracts"');
		expect(query.sql).toContain('on conflict ("contract_id") do update set');
		expect(query.sql).toContain('"excluded"."deployer"');
		expect(query.sql).toContain('"excluded"."block_height"');
		expect(query.parameters).toEqual([
			"SP1.alpha",
			"SP1-new",
			200,
			"SP1.beta",
			"SP2",
			150,
			true,
		]);
	});

	test("chunks inputs larger than 500 rows into multiple batched inserts", async () => {
		const { db, queries } = makeRecordingDb();
		const rows = Array.from({ length: 1_125 }, (_, i) => ({
			contractId: `SP1.contract-${i}`,
			deployer: "SP1",
			blockHeight: 10_000 + i,
		}));

		await recordContractDeploys(db, rows);

		expect(queries).toHaveLength(3);
		expect(queries[0]?.parameters).toHaveLength(500 * 3 + 1);
		expect(queries[1]?.parameters).toHaveLength(500 * 3 + 1);
		expect(queries[2]?.parameters).toHaveLength(125 * 3 + 1);
	});
});

describe("registryLagBlocks", () => {
	test("reuses the cached classified height across calls within TTL", async () => {
		const { db, queries } = makeRecordingDb((q) => {
			if (q.sql.includes("FROM chain_reorgs")) return [{ id: "1" }];
			if (q.sql.includes("SELECT LEAST")) return [{ first_unclassified: 101 }];
			if (q.sql.includes('from "blocks"')) return [{ height: 110 }];
			return [];
		});

		try {
			expect(await registryLagBlocks(db)).toBe(10);
			expect(await registryLagBlocks(db)).toBe(10);
			const watermarkScans = queries.filter((q) =>
				q.sql.includes("SELECT LEAST"),
			);
			expect(watermarkScans).toHaveLength(1);
		} finally {
			forgetRegistryReading(db);
		}
	});
});
