import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { getDb } from "@secondlayer/shared/db";
import { beginStreamConnection } from "./stream-guard.ts";

const HAS_DB = !!process.env.DATABASE_URL;
const db = HAS_DB ? getDb() : (null as never);
const accounts: string[] = [];
let prevMode: string | undefined;

beforeAll(() => {
	prevMode = process.env.INSTANCE_MODE;
	process.env.INSTANCE_MODE = "platform";
});

afterAll(async () => {
	if (prevMode === undefined) delete process.env.INSTANCE_MODE;
	else process.env.INSTANCE_MODE = prevMode;
	if (!HAS_DB) return;
	for (const id of accounts) {
		await db.deleteFrom("accounts").where("id", "=", id).execute();
	}
});

async function account(
	tier: "standard" | "production",
	plan: "build" | "production" | "contract_state" = "build",
): Promise<string> {
	const row = await db
		.insertInto("accounts")
		.values({
			email: `streams-${crypto.randomUUID()}@test.local`,
			account_tier: tier,
			plan,
		})
		.returning("id")
		.executeTakeFirstOrThrow();
	accounts.push(row.id);
	return row.id;
}

async function openUntilBusy(accountId: string): Promise<number> {
	const tenant = { account_id: accountId, tier: "free" };
	for (let opened = 0; opened < 100; opened++) {
		const slot = await beginStreamConnection(tenant);
		if ("busy" in slot) {
			expect(slot.busy).toBe(opened);
			return opened;
		}
	}
	throw new Error("never busy");
}

describe.skipIf(!HAS_DB)("stream connections per account tier", () => {
	test("a standard account holds 3 live streams", async () => {
		expect(await openUntilBusy(await account("standard"))).toBe(3);
	});

	test("a production account holds 25 live streams", async () => {
		expect(await openUntilBusy(await account("production"))).toBe(25);
	});

	test("a contract state plan account holds 25 live streams", async () => {
		expect(
			await openUntilBusy(await account("standard", "contract_state")),
		).toBe(25);
	});
});
