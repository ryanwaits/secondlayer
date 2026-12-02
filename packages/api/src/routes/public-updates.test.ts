import { afterAll, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { getDb } from "@secondlayer/shared/db";
import { createUpdatesRouter } from "./public-updates.ts";

const HAS_DB = !!process.env.DATABASE_URL;
const db = HAS_DB ? getDb() : (null as never);
const ids: string[] = [];

async function seedPending(confirmSentAt: Date) {
	const token = randomBytes(16).toString("base64url");
	const row = await db
		.insertInto("update_subscribers")
		.values({
			email: `confirm-${token}@updates.test`,
			token,
			confirm_sent_at: confirmSentAt,
		})
		.returning("id")
		.executeTakeFirstOrThrow();
	ids.push(row.id);
	return { id: row.id, token };
}

function confirm(token: string) {
	return createUpdatesRouter().request("/confirm", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ token }),
	});
}

async function statusOf(id: string) {
	const row = await db
		.selectFrom("update_subscribers")
		.select(["status", "confirmed_at"])
		.where("id", "=", id)
		.executeTakeFirstOrThrow();
	return row;
}

afterAll(async () => {
	if (HAS_DB && ids.length) {
		await db.deleteFrom("update_subscribers").where("id", "in", ids).execute();
	}
});

describe.skipIf(!HAS_DB)("confirming an updates subscription", () => {
	test("a pending row inside the window becomes confirmed", async () => {
		const { id, token } = await seedPending(new Date());
		const res = await confirm(token);
		expect(res.status).toBe(200);
		expect(await res.json()).toMatchObject({ status: "confirmed" });
		const row = await statusOf(id);
		expect(row.status).toBe("confirmed");
		expect(row.confirmed_at).not.toBeNull();
	});

	test("a link past the window expires and the row stays pending", async () => {
		const { id, token } = await seedPending(
			new Date(Date.now() - 8 * 24 * 3_600_000),
		);
		const res = await confirm(token);
		expect(res.status).toBe(410);
		expect((await statusOf(id)).status).toBe("pending");
	});
});
