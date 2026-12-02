import { afterAll, describe, expect, test } from "bun:test";
import { getDb } from "@secondlayer/shared/db";
import { retryUnnotifiedContacts } from "./contact-notify-retry.ts";

const db = getDb();
const insertedIds: string[] = [];

const NOW = new Date("2026-12-02T12:00:00.000Z");
const OLD_ENOUGH = new Date(NOW.getTime() - 10 * 60 * 1000);

async function makeContact(name: string): Promise<string> {
	const row = await db
		.insertInto("contact_requests")
		.values({
			name,
			email: `${crypto.randomUUID().slice(0, 8)}@test.invalid`,
			company: null,
			volume: null,
			message: "hello",
			source_page: "/contact",
			account_id: null,
			ip_hash: null,
			notified_at: null,
			created_at: OLD_ENOUGH,
		})
		.returning("id")
		.executeTakeFirstOrThrow();
	insertedIds.push(row.id);
	return row.id;
}

afterAll(async () => {
	if (insertedIds.length > 0) {
		await db
			.deleteFrom("contact_requests")
			.where("id", "in", insertedIds)
			.execute();
	}
});

describe("retryUnnotifiedContacts", () => {
	test("concurrent calls claim atomically and send each contact once", async () => {
		const id = await makeContact("concurrent-claim");
		const notifiedIds: string[] = [];

		const notify = async (contactId: string) => {
			if (contactId === id) {
				await Bun.sleep(25);
				notifiedIds.push(contactId);
			}
			return true;
		};

		const [a, b] = await Promise.all([
			retryUnnotifiedContacts(NOW, notify),
			retryUnnotifiedContacts(NOW, notify),
		]);

		expect(notifiedIds).toEqual([id]);
		expect(a + b).toBeGreaterThanOrEqual(1);
		const row = await db
			.selectFrom("contact_requests")
			.select("notified_at")
			.where("id", "=", id)
			.executeTakeFirstOrThrow();
		expect(row.notified_at).not.toBeNull();
	});

	test("throwing notify releases the claim so a subsequent retry sends it", async () => {
		const id = await makeContact("throw-release");
		let attempts = 0;

		await expect(
			retryUnnotifiedContacts(NOW, async (contactId) => {
				if (contactId !== id) return false;
				attempts++;
				throw new Error("smtp down");
			}),
		).rejects.toThrow("smtp down");

		expect(attempts).toBe(1);
		const afterFail = await db
			.selectFrom("contact_requests")
			.select("notified_at")
			.where("id", "=", id)
			.executeTakeFirstOrThrow();
		expect(afterFail.notified_at).toBeNull();

		const sent = await retryUnnotifiedContacts(NOW, async (contactId) => {
			if (contactId !== id) return false;
			attempts++;
			return true;
		});
		expect(sent).toBe(1);
		expect(attempts).toBe(2);
		const afterSuccess = await db
			.selectFrom("contact_requests")
			.select("notified_at")
			.where("id", "=", id)
			.executeTakeFirstOrThrow();
		expect(afterSuccess.notified_at).not.toBeNull();
	});

	test("returning false from notify releases the claim so a subsequent retry sends it", async () => {
		const id = await makeContact("false-release");
		const first = await retryUnnotifiedContacts(NOW, async (contactId) => {
			if (contactId === id) return false;
			return false;
		});
		expect(first).toBe(0);

		const afterSkip = await db
			.selectFrom("contact_requests")
			.select("notified_at")
			.where("id", "=", id)
			.executeTakeFirstOrThrow();
		expect(afterSkip.notified_at).toBeNull();

		const second = await retryUnnotifiedContacts(
			NOW,
			async (contactId) => contactId === id,
		);
		expect(second).toBe(1);
		const afterSend = await db
			.selectFrom("contact_requests")
			.select("notified_at")
			.where("id", "=", id)
			.executeTakeFirstOrThrow();
		expect(afterSend.notified_at).not.toBeNull();
	});
});
