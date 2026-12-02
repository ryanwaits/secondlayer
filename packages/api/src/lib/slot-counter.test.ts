import { describe, expect, test } from "bun:test";
import {
	ACQUIRE_SLOT_LUA,
	InProcSlotCounter,
	RELEASE_SLOT_LUA,
	RedisSlotCounter,
	type SlotRedisClient,
} from "./slot-counter.ts";

function makeFakeZsetRedis(): {
	redis: SlotRedisClient;
	zsets: Map<string, Map<string, number>>;
} {
	const zsets = new Map<string, Map<string, number>>();
	const redis: SlotRedisClient = {
		send: async (cmd: string, args: string[]) => {
			if (cmd !== "EVAL") throw new Error(`unexpected cmd: ${cmd}`);
			const [script, _numKeys, key, ...rest] = args;
			if (!key) throw new Error("missing key");
			if (script === ACQUIRE_SLOT_LUA) {
				const now = Number(rest[0]);
				const limit = Number(rest[1]);
				const ttlMs = Number(rest[2]);
				const member = rest[3];
				if (!member) throw new Error("missing member");
				const set = zsets.get(key) ?? new Map<string, number>();
				for (const [m, score] of set) {
					if (score <= now) set.delete(m);
				}
				if (set.size >= limit) return 0;
				set.set(member, now + ttlMs);
				zsets.set(key, set);
				return 1;
			}
			if (script === RELEASE_SLOT_LUA) {
				const member = rest[0];
				const set = zsets.get(key);
				if (set && member) {
					set.delete(member);
					if (set.size === 0) zsets.delete(key);
				}
				return 1;
			}
			throw new Error("unexpected lua script");
		},
	};
	return { redis, zsets };
}

describe("InProcSlotCounter", () => {
	test("enforces limit and releases idempotently", async () => {
		const counter = new InProcSlotCounter();
		const r1 = await counter.acquire("k", 2, 1000);
		const r2 = await counter.acquire("k", 2, 1000);
		const r3 = await counter.acquire("k", 2, 1000);
		expect(r1).not.toBeNull();
		expect(r2).not.toBeNull();
		expect(r3).toBeNull();

		await r1?.();
		await r1?.();
		const r4 = await counter.acquire("k", 2, 1000);
		expect(r4).not.toBeNull();
		expect(await counter.acquire("k", 2, 1000)).toBeNull();
		await r2?.();
		await r4?.();
	});
});

describe("RedisSlotCounter (ZSET)", () => {
	test("Lua scripts use ZSET per-member expiry and ZREM release", () => {
		expect(ACQUIRE_SLOT_LUA).toContain("ZREMRANGEBYSCORE");
		expect(ACQUIRE_SLOT_LUA).toContain("ZCARD");
		expect(ACQUIRE_SLOT_LUA).toContain("ZADD");
		expect(ACQUIRE_SLOT_LUA).toContain("PEXPIRE");
		expect(RELEASE_SLOT_LUA).toContain("ZREM");
	});

	test("a crashed holder's leaked slot expires after ttlMs even under continuous traffic", async () => {
		let nowMs = 1_000;
		const { redis, zsets } = makeFakeZsetRedis();
		const counter = new RedisSlotCounter("redis://unused", {
			redis,
			now: () => nowMs,
		});

		const leaked = await counter.acquire("acct:1", 2, 5_000);
		expect(leaked).not.toBeNull();

		for (let i = 0; i < 4; i++) {
			nowMs += 1_000;
			const healthy = await counter.acquire("acct:1", 2, 5_000);
			expect(healthy).not.toBeNull();
			expect(await counter.acquire("acct:1", 2, 5_000)).toBeNull();
			await healthy?.();
		}

		nowMs = 6_000;
		const s1 = await counter.acquire("acct:1", 2, 5_000);
		const s2 = await counter.acquire("acct:1", 2, 5_000);
		expect(s1).not.toBeNull();
		expect(s2).not.toBeNull();
		expect(await counter.acquire("acct:1", 2, 5_000)).toBeNull();

		await s1?.();
		await s2?.();
		expect(zsets.size).toBe(0);
	});

	test("fails open when Redis throws", async () => {
		const failingRedis: SlotRedisClient = {
			send: async () => {
				throw new Error("ECONNREFUSED");
			},
		};
		const counter = new RedisSlotCounter("redis://unused", {
			redis: failingRedis,
		});
		const release = await counter.acquire("acct:down", 1, 1000);
		expect(release).not.toBeNull();
		await release?.();
	});
});
