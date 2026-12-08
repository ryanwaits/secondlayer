import { beforeEach, describe, expect, test } from "bun:test";
import {
	KEY_LAST_USED_WINDOW_MS,
	resetKeyLastUsedThrottle,
	touchApiKeyLastUsed,
	trackedKeyCount,
} from "./key-last-used.ts";

function fakeDb() {
	const writes: string[] = [];
	const db = {
		updateTable: () => ({
			set: () => ({
				where: (_col: string, _op: string, id: string) => ({
					execute: async () => {
						writes.push(id);
					},
				}),
			}),
		}),
	};
	return { db: db as never, writes };
}

describe("touchApiKeyLastUsed", () => {
	beforeEach(resetKeyLastUsedThrottle);

	test("the first use of a key writes", async () => {
		const { db, writes } = fakeDb();
		touchApiKeyLastUsed(db, "key-a", 1_000);
		await Promise.resolve();
		expect(writes).toEqual(["key-a"]);
	});

	test("a second use inside the window does not write again", async () => {
		const { db, writes } = fakeDb();
		touchApiKeyLastUsed(db, "key-a", 1_000);
		touchApiKeyLastUsed(db, "key-a", 1_000 + KEY_LAST_USED_WINDOW_MS);
		await Promise.resolve();
		expect(writes).toEqual(["key-a"]);
	});

	test("a use after the window writes again", async () => {
		const { db, writes } = fakeDb();
		touchApiKeyLastUsed(db, "key-a", 1_000);
		touchApiKeyLastUsed(db, "key-a", 1_001 + KEY_LAST_USED_WINDOW_MS);
		await Promise.resolve();
		expect(writes).toEqual(["key-a", "key-a"]);
	});

	test("different keys are throttled independently", async () => {
		const { db, writes } = fakeDb();
		touchApiKeyLastUsed(db, "key-a", 1_000);
		touchApiKeyLastUsed(db, "key-b", 1_000);
		await Promise.resolve();
		expect(writes.sort()).toEqual(["key-a", "key-b"]);
	});

	test("a failing write never throws into the read path", async () => {
		const db = {
			updateTable: () => ({
				set: () => ({
					where: () => ({ execute: () => Promise.reject(new Error("down")) }),
				}),
			}),
		} as never;
		expect(() => touchApiKeyLastUsed(db, "key-a", 1_000)).not.toThrow();
		await Promise.resolve();
	});

	test("stale entries are pruned once the map is full", () => {
		const { db } = fakeDb();
		for (let i = 0; i < 10_000; i++) touchApiKeyLastUsed(db, `old-${i}`, 0);
		expect(trackedKeyCount()).toBe(10_000);
		touchApiKeyLastUsed(db, "fresh", 2 * KEY_LAST_USED_WINDOW_MS);
		expect(trackedKeyCount()).toBe(1);
	});
});
