import { afterAll, describe, expect, test } from "bun:test";
import { getDb } from "@secondlayer/shared/db";
import { Hono } from "hono";
import { errorHandler } from "../middleware/error.ts";
import { assertCanMint, mintApiKey, rotateApiKey } from "./mint.ts";
import keysRouter, { CreateKeySchema } from "./routes.ts";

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
		).toMatchObject({
			scope: "read-only",
			monthlyCapCents: 2500,
			allowedSubgraph: null,
		});
	});

	test("accepts valid allowedSubgraph and rejects invalid names", () => {
		expect(
			CreateKeySchema.parse({
				scope: "read-only",
				allowedSubgraph: "my-app_1",
			}),
		).toMatchObject({ scope: "read-only", allowedSubgraph: "my-app_1" });
		expect(() =>
			CreateKeySchema.parse({ allowedSubgraph: "Bad/Name" }),
		).toThrow();
		expect(() =>
			CreateKeySchema.parse({ allowedSubgraph: "../escape" }),
		).toThrow();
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
			allowedSubgraph: "my-app",
		});
		expect(minted.scopes).toEqual(["read"]);
		expect(minted.monthlyCapCents).toBe(2500);
		expect(minted.allowedSubgraph).toBe("my-app");

		const rotated = await rotateApiKey(db, {
			accountId: account.id,
			id: minted.id,
			ip: "127.0.0.1",
		});
		if (!rotated.ok) throw new Error(rotated.error);
		expect(rotated.minted.scopes).toEqual(["read"]);
		expect(rotated.minted.monthlyCapCents).toBe(2500);
		expect(rotated.minted.allowedSubgraph).toBe("my-app");
	});

	test("POST /api/keys rejects allowedSubgraph on non-read-only scopes and returns it on create and list", async () => {
		const account = await db
			.insertInto("accounts")
			.values({ email: `mint-route-${crypto.randomUUID()}@test.local` })
			.returning("id")
			.executeTakeFirstOrThrow();
		accounts.push(account.id);
		const admin = await mintApiKey(db, {
			accountId: account.id,
			name: "admin",
			product: "account",
			ip: "127.0.0.1",
			scopes: ["read", "write", "keys"],
		});

		const app = new Hono();
		app.onError(errorHandler);
		app.route("/api/keys", keysRouter);

		for (const scope of ["builder", "admin"] as const) {
			const bad = await app.request("/api/keys", {
				method: "POST",
				headers: {
					authorization: `Bearer ${admin.key}`,
					"content-type": "application/json",
				},
				body: JSON.stringify({ scope, allowedSubgraph: "my-app" }),
			});
			expect(bad.status, scope).toBe(400);
		}

		const created = await app.request("/api/keys", {
			method: "POST",
			headers: {
				authorization: `Bearer ${admin.key}`,
				"content-type": "application/json",
			},
			body: JSON.stringify({
				name: "widget",
				scope: "read-only",
				monthlyCapCents: 100,
				allowedSubgraph: "my-app",
			}),
		});
		expect(created.status).toBe(201);
		const createdBody = (await created.json()) as {
			id: string;
			allowedSubgraph: string | null;
			monthlyCapCents: number | null;
		};
		expect(createdBody.allowedSubgraph).toBe("my-app");
		expect(createdBody.monthlyCapCents).toBe(100);

		const listed = await app.request("/api/keys", {
			headers: { authorization: `Bearer ${admin.key}` },
		});
		expect(listed.status).toBe(200);
		const listedBody = (await listed.json()) as {
			keys: Array<{ id: string; allowedSubgraph: string | null }>;
		};
		const found = listedBody.keys.find((k) => k.id === createdBody.id);
		expect(found?.allowedSubgraph).toBe("my-app");
	});
});
