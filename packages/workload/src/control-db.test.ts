import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import postgres from "postgres";
import {
	acct8For,
	deleteTenant,
	ensureControlSchema,
	insertProvisioningTenant,
	listTenantsDueStorageSample,
	markStorageSampled,
	setTenantHasSubgraphs,
} from "./control-db.ts";
import { createStorageSampleTick } from "./loops.ts";
import { forceTenantState } from "./tenant-fixture.ts";

const HAS_DB = !!process.env.DATABASE_URL;
const db = HAS_DB
	? postgres(process.env.DATABASE_URL as string)
	: (null as never);

describe.skipIf(!HAS_DB)("storage sampling covers stopped tenants", () => {
	const seeded: string[] = [];
	const now = new Date("2026-12-02T12:00:00Z");

	async function seed(
		state: "running" | "stopped" | "destroyed",
		hasSubgraphs = true,
	) {
		const accountId = crypto.randomUUID();
		await insertProvisioningTenant(db, accountId, acct8For(accountId));
		await forceTenantState(db, accountId, state);
		await setTenantHasSubgraphs(db, accountId, hasSubgraphs);
		seeded.push(accountId);
		return accountId;
	}

	beforeAll(async () => {
		await ensureControlSchema(db);
	});

	afterAll(async () => {
		for (const id of seeded) await deleteTenant(db, id);
		await db.end();
	});

	test("listTenantsDueStorageSample returns running and stopped tenants only", async () => {
		const running = await seed("running");
		const stopped = await seed("stopped");
		const destroyed = await seed("destroyed");
		const due = (await listTenantsDueStorageSample(db, now)).map(
			(t) => t.account_id,
		);
		expect(due).toContain(running);
		expect(due).toContain(stopped);
		expect(due).not.toContain(destroyed);
	});

	test("a stopped tenant already sampled today is not due", async () => {
		const stopped = await seed("stopped");
		await markStorageSampled(db, stopped, now);
		const due = (await listTenantsDueStorageSample(db, now)).map(
			(t) => t.account_id,
		);
		expect(due).not.toContain(stopped);
	});

	test("the tick bills a stopped tenant with subgraphs and skips a webhook-only one or one whose database is unreachable", async () => {
		const reachable = await seed("stopped");
		const unreachable = await seed("stopped");
		const webhookOnly = await seed("stopped", false);
		const flushed: string[] = [];
		const tick = createStorageSampleTick({
			db,
			now: () => now,
			sampleBytes: async (accountId) =>
				accountId === unreachable ? null : 2 * 1024 ** 3,
			flush: async (items) => {
				for (const item of items) flushed.push(item.accountId);
				return [];
			},
		});
		await tick.tick();
		expect(flushed).toContain(reachable);
		expect(flushed).not.toContain(unreachable);
		expect(flushed).not.toContain(webhookOnly);
		const due = (await listTenantsDueStorageSample(db, now)).map(
			(t) => t.account_id,
		);
		expect(due).toContain(unreachable);
		expect(due).not.toContain(reachable);
	});
});
