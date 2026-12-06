import { afterAll, describe, expect, test } from "bun:test";
import { sql } from "kysely";
import { closeDb, getSourceDb, getSourceReadDb } from "./index.ts";

const SKIP = !process.env.DATABASE_URL;

async function showTimeout(db: ReturnType<typeof getSourceDb>) {
	const { rows } = await sql<{
		statement_timeout: string;
	}>`SHOW statement_timeout`.execute(db);
	return rows[0]?.statement_timeout;
}

describe.skipIf(SKIP)("source read pool", () => {
	afterAll(closeDb);

	test("caps statements at 30s on the read pool only", async () => {
		expect(await showTimeout(getSourceReadDb())).toBe("30s");
		expect(await showTimeout(getSourceDb())).toBe("0");
	});

	test("read pool is a distinct cached pool", () => {
		expect(getSourceReadDb()).toBe(getSourceReadDb());
		expect(getSourceReadDb()).not.toBe(getSourceDb());
	});
});
