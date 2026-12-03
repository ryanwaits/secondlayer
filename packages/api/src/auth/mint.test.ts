import { afterAll, describe, expect, test } from "bun:test";
import { getDb } from "@secondlayer/shared/db";
import { assertCanMint, mintApiKey, rotateApiKey } from "./mint.ts";
import { CreateKeySchema } from "./routes.ts";

describe("CreateKeySchema", () => {
	test("a bare create is an uncapped admin key", () => {
		expect(CreateKeySchema.parse({})).toMatchObject({
			scope: "admin",
			monthlyCapCents: null,
		});
	});

	test("takes a preset and a cap in cents", () => {
		expect(
			CreateKeySchema.parse({ scope: "read-only", monthlyCapCents: 2500 }),
		).toMatchObject({ scope: "read-only", monthlyCapCents: 2500 });
	});

	test("refuses an unknown preset, a raw scope list and a fractional cap", () => {
		expect(() => CreateKeySchema.parse({ scope: "owner" })).toThrow();
		expect(() => CreateKeySchema.parse({ scope: ["write"] })).toThrow();
		expect(() => CreateKeySchema.parse({ monthlyCapCents: 1.5 })).toThrow();
		expect(() => CreateKeySchema.parse({ monthlyCapCents: 0 })).toThrow();
	});
});

describe("assertCanMint", () => {
	test("a session and an uncapped account key may mint", () => {
		expect(() => assertCanMint({ isSession: true })).not.toThrow();
		expect(() =>
			assertCanMint({ isSession: false, apiKeyProduct: "account" }),
		).not.toThrow();
	});

	test("a capped account key may not mint", () => {
		expect(() =>
			assertCanMint({
				isSession: false,
				apiKeyProduct: "account",
				apiKeyCapCents: 100,
			}),
		).toThrow(/spend cap/);
	});
});

const HAS_DB = !!process.env.DATABASE_URL;

describe.skipIf(!HAS_DB)("rotating a scoped key (DB)", () => {
	const db = HAS_DB ? getDb() : (null as never);
	const accounts: string[] = [];

	afterAll(async () => {
		for (const id of accounts) {
			await db.deleteFrom("accounts").where("id", "=", id).execute();
		}
	});

	test("keeps the scope and the cap", async () => {
		const account = await db
			.insertInto("accounts")
			.values({ email: `mint-${crypto.randomUUID()}@test.local` })
			.returning("id")
			.executeTakeFirstOrThrow();
		accounts.push(account.id);
		const minted = await mintApiKey(db, {
			accountId: account.id,
			name: "agent",
			product: "account",
			ip: "127.0.0.1",
			scopes: ["read"],
			monthlyCapCents: 2500,
		});
		expect(minted.scopes).toEqual(["read"]);
		expect(minted.monthlyCapCents).toBe(2500);

		const rotated = await rotateApiKey(db, {
			accountId: account.id,
			id: minted.id,
			ip: "127.0.0.1",
		});
		if (!rotated.ok) throw new Error(rotated.error);
		expect(rotated.minted.scopes).toEqual(["read"]);
		expect(rotated.minted.monthlyCapCents).toBe(2500);
	});
});
