import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { meter } from "@secondlayer/platform/billing/meter";
import { ROWS_DELIVERED_MONTHLY_ALLOWANCE } from "@secondlayer/platform/billing/prices";
import { creditCredits } from "@secondlayer/platform/db/queries/account-credits";
import { getDb } from "@secondlayer/shared/db";
import { Hono } from "hono";
import { errorHandler } from "../middleware/error.ts";
import type { IndexEnv } from "./auth.ts";
import {
	debitCreditedRead,
	indexCreditsGate,
	isUnmeteredRead,
	resolveIndexLedgerSource,
} from "./credits-gate.ts";

const HAS_DB = !!process.env.DATABASE_URL;

const UNMETERED_PATHS = [
	"/v1/index/blocks",
	"/v1/index/blocks/123",
	"/v1/index/canonical",
	"/v1/index/transactions/0xabc",
	"/v1/index/transactions/0xabc/proof",
	"/v1/index/pox/cycles",
	"/v1/index/pox/cycles/90",
	"/v1/index/sbtc/summary",
	"/v1/index/sbtc/withdrawals/12",
	"/v1/index/sbtc/deposits/abcd",
	"/v1/index/runes/UNCOMMON%E2%80%A2GOODS",
	"/v1/index/mempool/0xabc",
	"/v1/index/contracts/SP123.token/print-schema",
];

const METERED_PATHS = [
	"/v1/index/events",
	"/v1/index/state",
	"/v1/index/principals/SP123/contracts",
	"/v1/index/transactions",
	"/v1/index/ft-transfers",
	"/v1/index/runes",
	"/v1/index/runes/activity",
	"/v1/index/sbtc/deposits",
	"/v1/index/mempool",
];

describe("isUnmeteredRead", () => {
	test("reference reads are unmetered", () => {
		for (const path of UNMETERED_PATHS) {
			expect(isUnmeteredRead(path), path).toBe(true);
		}
	});

	test("row-delivering lists stay metered", () => {
		for (const path of METERED_PATHS) {
			expect(isUnmeteredRead(path), path).toBe(false);
		}
	});
});

describe("resolveIndexLedgerSource", () => {
	test("state writes and vm events get their own ledger source", () => {
		expect(resolveIndexLedgerSource("/v1/index/state-writes", null)).toBe(
			"index:state_writes",
		);
		expect(resolveIndexLedgerSource("/v1/index/state", null)).toBe(
			"index:state_writes",
		);
		expect(
			resolveIndexLedgerSource("/v1/index/principals/SP123/contracts", null),
		).toBe("index:state_writes");
		for (const type of [
			"var_set",
			"map_set",
			"map_insert",
			"map_delete",
			"nested_contract_call",
		]) {
			expect(resolveIndexLedgerSource("/v1/index/events", type), type).toBe(
				"index:vm_events",
			);
		}
	});

	test("every other index read keeps the plain index source", () => {
		expect(resolveIndexLedgerSource("/v1/index/events", "ft_transfer")).toBe(
			"index",
		);
		expect(resolveIndexLedgerSource("/v1/index/events", null)).toBe("index");
		expect(resolveIndexLedgerSource("/v1/index/transactions", "map_set")).toBe(
			"index",
		);
	});
});

describe.skipIf(!HAS_DB)("index credits gate past the allowance (DB)", () => {
	const db = HAS_DB ? getDb() : (null as never);
	let prevMode: string | undefined;
	let accountId: string;

	beforeAll(async () => {
		prevMode = process.env.INSTANCE_MODE;
		process.env.INSTANCE_MODE = "platform";
		const row = await db
			.insertInto("accounts")
			.values({ email: `index-gate-${crypto.randomUUID()}@example.com` })
			.returning("id")
			.executeTakeFirstOrThrow();
		accountId = row.id;
		await meter(db, {
			accountId,
			unit: "rows.delivered",
			quantity: ROWS_DELIVERED_MONTHLY_ALLOWANCE,
			source: "test-seed",
			idempotencyKey: `seed-${accountId}`,
			occurredAt: new Date(),
		});
	});
	afterAll(async () => {
		if (prevMode === undefined)
			Reflect.deleteProperty(process.env, "INSTANCE_MODE");
		else process.env.INSTANCE_MODE = prevMode;
		await db.deleteFrom("accounts").where("id", "=", accountId).execute();
	});

	function app() {
		const a = new Hono<IndexEnv>();
		a.onError(errorHandler);
		a.use("*", async (c, next) => {
			c.set("indexTenant", {
				tenant_id: `account:${accountId}`,
				account_id: accountId,
				tier: "free",
				scopes: [],
			});
			await next();
		});
		a.use("*", indexCreditsGate());
		a.get("*", (c) => c.json({ ok: true }));
		return a;
	}

	test("reference reads still return 200 with the allowance used and no balance", async () => {
		const a = app();
		for (const path of UNMETERED_PATHS) {
			const res = await a.request(path);
			expect(res.status, path).toBe(200);
		}
	});

	test("row-delivering lists return 402 with the allowance used and no balance", async () => {
		const a = app();
		for (const path of METERED_PATHS) {
			const res = await a.request(path);
			expect(res.status, path).toBe(402);
		}
	});
});

describe.skipIf(!HAS_DB)("credited flag with a funded balance (DB)", () => {
	const db = HAS_DB ? getDb() : (null as never);
	let prevMode: string | undefined;
	let accountId: string;

	beforeAll(async () => {
		prevMode = process.env.INSTANCE_MODE;
		process.env.INSTANCE_MODE = "platform";
		const row = await db
			.insertInto("accounts")
			.values({ email: `index-credited-${crypto.randomUUID()}@example.com` })
			.returning("id")
			.executeTakeFirstOrThrow();
		accountId = row.id;
		await creditCredits(db, accountId, 10_000n);
	});
	afterAll(async () => {
		if (prevMode === undefined)
			Reflect.deleteProperty(process.env, "INSTANCE_MODE");
		else process.env.INSTANCE_MODE = prevMode;
		await db.deleteFrom("accounts").where("id", "=", accountId).execute();
	});

	function app() {
		const a = new Hono<IndexEnv>();
		a.onError(errorHandler);
		a.use("*", async (c, next) => {
			c.set("indexTenant", {
				tenant_id: `account:${accountId}`,
				account_id: accountId,
				tier: "free",
				scopes: [],
			});
			await next();
		});
		a.use("*", indexCreditsGate());
		a.get("*", (c) => c.json({ credited: c.get("credited") !== undefined }));
		return a;
	}

	test("unmetered reference reads are never credited", async () => {
		const a = app();
		for (const path of UNMETERED_PATHS) {
			const res = await a.request(path);
			expect(await res.json(), path).toEqual({ credited: false });
		}
	});

	test("metered reads with a funded balance are credited", async () => {
		const a = app();
		for (const path of METERED_PATHS) {
			const res = await a.request(path);
			expect(await res.json(), path).toEqual({ credited: true });
		}
	});
});

describe.skipIf(!HAS_DB)("debitCreditedRead ledger source (DB)", () => {
	const db = HAS_DB ? getDb() : (null as never);
	let prevMode: string | undefined;
	let accountId: string;

	beforeAll(async () => {
		prevMode = process.env.INSTANCE_MODE;
		process.env.INSTANCE_MODE = "platform";
		const row = await db
			.insertInto("accounts")
			.values({ email: `index-source-${crypto.randomUUID()}@example.com` })
			.returning("id")
			.executeTakeFirstOrThrow();
		accountId = row.id;
	});
	afterAll(async () => {
		if (prevMode === undefined)
			Reflect.deleteProperty(process.env, "INSTANCE_MODE");
		else process.env.INSTANCE_MODE = prevMode;
		await db.deleteFrom("accounts").where("id", "=", accountId).execute();
	});

	async function readAndGetSources(url: string): Promise<string[]> {
		const before = new Set(await sources());
		const a = new Hono<IndexEnv>();
		a.use("*", async (c, next) => {
			c.set("indexTenant", {
				tenant_id: `account:${accountId}`,
				account_id: accountId,
				tier: "free",
				scopes: [],
			});
			await next();
		});
		a.get("*", async (c) => {
			await debitCreditedRead(c, [{}]);
			return c.json({ ok: true });
		});
		await a.request(url);
		return (await sources()).filter((s) => !before.has(s));
	}

	async function sources(): Promise<string[]> {
		const rows = await db
			.selectFrom("usage_ledger")
			.select("source")
			.where("account_id", "=", accountId)
			.where("unit", "=", "rows.delivered")
			.execute();
		return rows.map((r) => r.source);
	}

	test("a state-writes read is recorded as index:state_writes", async () => {
		expect(await readAndGetSources("/v1/index/state-writes")).toEqual([
			"index:state_writes",
		]);
	});

	test("a vm event read is recorded as index:vm_events", async () => {
		expect(
			await readAndGetSources("/v1/index/events?event_type=map_set"),
		).toEqual(["index:vm_events"]);
	});

	test("a classic event read stays index", async () => {
		expect(
			await readAndGetSources("/v1/index/events?event_type=ft_transfer"),
		).toEqual(["index"]);
	});
});

describe.skipIf(!HAS_DB)("per-key monthly spend cap (DB)", () => {
	const db = HAS_DB ? getDb() : (null as never);
	let prevMode: string | undefined;
	let accountId: string;
	let cappedKeyId: string;
	let otherKeyId: string;

	async function insertKey(monthlyCapCents: number | null): Promise<string> {
		const row = await db
			.insertInto("api_keys")
			.values({
				key_hash: `cap-test-${crypto.randomUUID()}`,
				key_prefix: "sk-sl_cap",
				ip_address: "127.0.0.1",
				account_id: accountId,
				product: "account",
				tier: "free",
				monthly_cap_cents: monthlyCapCents,
			})
			.returning("id")
			.executeTakeFirstOrThrow();
		return row.id;
	}

	beforeAll(async () => {
		prevMode = process.env.INSTANCE_MODE;
		process.env.INSTANCE_MODE = "platform";
		const row = await db
			.insertInto("accounts")
			.values({ email: `index-keycap-${crypto.randomUUID()}@example.com` })
			.returning("id")
			.executeTakeFirstOrThrow();
		accountId = row.id;
		await creditCredits(db, accountId, 50_000_000n);
		cappedKeyId = await insertKey(100);
		otherKeyId = await insertKey(null);
		await db
			.insertInto("usage_ledger")
			.values({
				account_id: accountId,
				unit: "rows.delivered",
				quantity: 500_000,
				usd_micros: "1000000",
				debited: true,
				debited_usd_micros: "1000000",
				source: "test-seed",
				api_key_id: cappedKeyId,
				idempotency_key: `keycap-${accountId}`,
				occurred_at: new Date(),
			})
			.execute();
	});
	afterAll(async () => {
		if (prevMode === undefined)
			Reflect.deleteProperty(process.env, "INSTANCE_MODE");
		else process.env.INSTANCE_MODE = prevMode;
		await db.deleteFrom("accounts").where("id", "=", accountId).execute();
	});

	function app(apiKeyId: string, capCents: number | null) {
		const a = new Hono<IndexEnv>();
		a.onError(errorHandler);
		a.use("*", async (c, next) => {
			c.set("indexTenant", {
				tenant_id: `account:${accountId}`,
				account_id: accountId,
				tier: "free",
				api_key_id: apiKeyId,
				key_monthly_cap_cents: capCents,
				scopes: [],
			});
			await next();
		});
		a.use("*", indexCreditsGate());
		a.get("*", (c) => c.json({ ok: true }));
		return a;
	}

	test("a key at its cap gets 402 key_spend_cap_reached on a metered read", async () => {
		const res = await app(cappedKeyId, 100).request("/v1/index/events");
		expect(res.status).toBe(402);
		const body = (await res.json()) as { error: string };
		expect(body.error).toBe("key_spend_cap_reached");
	});

	test("a key at its cap still reads unmetered reference data", async () => {
		const res = await app(cappedKeyId, 100).request("/v1/index/blocks");
		expect(res.status).toBe(200);
	});

	test("another key on the same account keeps reading", async () => {
		const res = await app(otherKeyId, null).request("/v1/index/events");
		expect(res.status).toBe(200);
	});

	test("raising the cap lets the key read again", async () => {
		const res = await app(cappedKeyId, 101).request("/v1/index/events");
		expect(res.status).toBe(200);
	});
});
