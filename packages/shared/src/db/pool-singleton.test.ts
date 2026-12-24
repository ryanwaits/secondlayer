import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
	closeDb as closeDbFromIndex,
	getRawClient as getRawClientFromIndex,
	getSourceDb as getSourceDbFromIndex,
	getSourceReadDb as getSourceReadDbFromIndex,
	getTargetDb as getTargetDbFromIndex,
} from "@secondlayer/shared";
import {
	closeDb as closeDbFromDb,
	getRawClient as getRawClientFromDb,
	getSourceDb as getSourceDbFromDb,
	getSourceReadDb as getSourceReadDbFromDb,
	getTargetDb as getTargetDbFromDb,
} from "@secondlayer/shared/db";

const ENV_KEYS = [
	"DATABASE_URL",
	"SOURCE_DATABASE_URL",
	"TARGET_DATABASE_URL",
	"INSTANCE_MODE",
] as const;

const saved: Record<string, string | undefined> = {};

beforeEach(() => {
	for (const k of ENV_KEYS) saved[k] = process.env[k];
});

afterEach(async () => {
	await closeDbFromDb();
	for (const k of ENV_KEYS) {
		if (saved[k] === undefined) {
			delete process.env[k];
		} else {
			process.env[k] = saved[k];
		}
	}
});

describe("bundled DB pool singleton across entrypoints", () => {
	test("single-DB mode shares one pool registry between @secondlayer/shared and @secondlayer/shared/db", () => {
		delete process.env.SOURCE_DATABASE_URL;
		delete process.env.TARGET_DATABASE_URL;
		delete process.env.INSTANCE_MODE;
		process.env.DATABASE_URL = "postgres://postgres:x@127.0.0.1:5432/singleton";

		expect(getSourceDbFromIndex()).toBe(getSourceDbFromDb());
		expect(getSourceReadDbFromIndex()).toBe(getSourceReadDbFromDb());
		expect(getTargetDbFromIndex()).toBe(getTargetDbFromDb());
		expect(getSourceDbFromIndex()).toBe(getTargetDbFromDb());
		expect(getRawClientFromIndex("source")).toBe(getRawClientFromDb("source"));
		expect(getRawClientFromIndex("target")).toBe(getRawClientFromDb("target"));
	});

	test("dual-DB platform mode shares source, sourceRead, and target pools across entrypoints", () => {
		process.env.INSTANCE_MODE = "platform";
		delete process.env.DATABASE_URL;
		process.env.SOURCE_DATABASE_URL =
			"postgres://postgres:x@127.0.0.1:5432/chain";
		process.env.TARGET_DATABASE_URL =
			"postgres://postgres:x@127.0.0.1:5432/control";

		expect(getSourceDbFromIndex()).toBe(getSourceDbFromDb());
		expect(getSourceReadDbFromIndex()).toBe(getSourceReadDbFromDb());
		expect(getTargetDbFromIndex()).toBe(getTargetDbFromDb());
		expect(getSourceDbFromIndex()).not.toBe(getTargetDbFromDb());
		expect(getSourceDbFromIndex()).not.toBe(getSourceReadDbFromDb());
		expect(getRawClientFromIndex("source")).toBe(getRawClientFromDb("source"));
		expect(getRawClientFromIndex("target")).toBe(getRawClientFromDb("target"));
	});

	test("closeDb from one entrypoint clears pools seen by the other", async () => {
		delete process.env.SOURCE_DATABASE_URL;
		delete process.env.TARGET_DATABASE_URL;
		delete process.env.INSTANCE_MODE;
		process.env.DATABASE_URL = "postgres://postgres:x@127.0.0.1:5432/close";

		const before = getSourceDbFromDb();
		expect(getSourceDbFromIndex()).toBe(before);

		await closeDbFromIndex();

		const after = getSourceDbFromDb();
		expect(after).not.toBe(before);
		expect(getSourceDbFromIndex()).toBe(after);
	});
});
