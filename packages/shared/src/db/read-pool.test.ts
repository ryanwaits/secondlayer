import { afterAll, describe, expect, test } from "bun:test";
import { sql } from "kysely";
import postgres from "postgres";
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

	test("every pool ends transactions left idle for 10 minutes", async () => {
		for (const db of [getSourceDb(), getSourceReadDb()]) {
			const { rows } = await sql<{
				idle_in_transaction_session_timeout: string;
			}>`SHOW idle_in_transaction_session_timeout`.execute(db);
			expect(rows[0]?.idle_in_transaction_session_timeout).toBe("10min");
		}
		expect(await showTimeout(getSourceReadDb())).toBe("30s");
	});

	test("a transaction idle past the limit is ended by the server", async () => {
		const client = postgres(process.env.DATABASE_URL as string, {
			max: 1,
			connection: { idle_in_transaction_session_timeout: 200 },
		});
		try {
			await client.unsafe("BEGIN");
			const [{ pid }] = await client.unsafe("SELECT pg_backend_pid() AS pid");
			const alive = async () => {
				const { rows } = await sql<{ n: string }>`
					SELECT count(*)::text AS n FROM pg_stat_activity WHERE pid = ${pid}
				`.execute(getSourceDb());
				return rows[0]?.n === "1";
			};
			expect(await alive()).toBe(true);
			await new Promise((resolve) => setTimeout(resolve, 600));
			expect(await alive()).toBe(false);
		} finally {
			await client.end({ timeout: 1 }).catch(() => {});
		}
	});

	test("read pool is a distinct cached pool", () => {
		expect(getSourceReadDb()).toBe(getSourceReadDb());
		expect(getSourceReadDb()).not.toBe(getSourceDb());
	});
});
