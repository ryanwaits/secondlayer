import { logger } from "@secondlayer/shared";
import {
	getRedisClient,
	redisSendWithTimeout,
} from "../auth/rate-limit-store.ts";

/**
 * Bounded in-flight slots per key (a ghost's reads, an account's SSE
 * connections, an account's contract reads). Redis-backed when `REDIS_URL`
 * is set so the bound holds across API replicas; process-local otherwise
 * (self-host, dev). `ttlMs` is a safety net: a slot whose holder crashed
 * without releasing expires instead of leaking, so it must outlast the
 * longest legitimate hold.
 *
 * A Redis outage fails OPEN (the slot is granted, nothing is counted), the
 * same as the data-read rate limiters: a blip must not refuse reads.
 */
export interface SlotCounter {
	acquire(
		key: string,
		limit: number,
		ttlMs: number,
	): Promise<(() => Promise<void>) | null>;
}

const NOOP_RELEASE = async () => {};

export class InProcSlotCounter implements SlotCounter {
	private readonly held = new Map<string, number>();

	// No TTL: a process-local slot dies with the process, so nothing can leak.
	async acquire(key: string, limit: number, _ttlMs?: number) {
		const n = this.held.get(key) ?? 0;
		if (n >= limit) return null;
		this.held.set(key, n + 1);
		let released = false;
		return async () => {
			if (released) return;
			released = true;
			const left = (this.held.get(key) ?? 1) - 1;
			if (left <= 0) this.held.delete(key);
			else this.held.set(key, left);
		};
	}
}

export const ACQUIRE_SLOT_LUA = `
local key = KEYS[1]
local now = tonumber(ARGV[1])
local limit = tonumber(ARGV[2])
local ttlMs = tonumber(ARGV[3])
local member = ARGV[4]
redis.call('ZREMRANGEBYSCORE', key, '-inf', now)
if redis.call('ZCARD', key) >= limit then
  return 0
end
redis.call('ZADD', key, now + ttlMs, member)
local pttl = redis.call('PTTL', key)
if pttl < ttlMs then
  redis.call('PEXPIRE', key, ttlMs)
end
return 1
`;

export const RELEASE_SLOT_LUA = `
local key = KEYS[1]
local member = ARGV[1]
redis.call('ZREM', key, member)
if redis.call('ZCARD', key) == 0 then
  redis.call('DEL', key)
end
return 1
`;

export type SlotRedisClient = Pick<ReturnType<typeof getRedisClient>, "send">;

export class RedisSlotCounter implements SlotCounter {
	private readonly redis: SlotRedisClient;
	private readonly now: () => number;

	constructor(
		url: string,
		opts?: { redis?: SlotRedisClient; now?: () => number },
	) {
		this.redis = opts?.redis ?? getRedisClient(url);
		this.now = opts?.now ?? Date.now;
	}

	async acquire(key: string, limit: number, ttlMs: number) {
		const redisKey = `slots:${key}`;
		const member = crypto.randomUUID();
		const nowMs = this.now();
		try {
			const taken = await redisSendWithTimeout(
				this.redis as ReturnType<typeof getRedisClient>,
				"EVAL",
				[
					ACQUIRE_SLOT_LUA,
					"1",
					redisKey,
					String(nowMs),
					String(limit),
					String(ttlMs),
					member,
				],
			);
			if (Number(taken) !== 1) return null;
		} catch {
			logSlotFailure();
			return NOOP_RELEASE;
		}
		let released = false;
		return async () => {
			if (released) return;
			released = true;
			try {
				await redisSendWithTimeout(
					this.redis as ReturnType<typeof getRedisClient>,
					"EVAL",
					[RELEASE_SLOT_LUA, "1", redisKey, member],
				);
			} catch {}
		};
	}

	async clear(): Promise<void> {
		let cursor = "0";
		do {
			const [next, keys] = (await this.redis.send("SCAN", [
				cursor,
				"MATCH",
				"slots:*",
				"COUNT",
				"100",
			])) as [string, string[]];
			if (keys.length > 0) await this.redis.send("DEL", keys);
			cursor = next;
		} while (cursor !== "0");
	}
}

let lastFailLogMs = 0;
function logSlotFailure(): void {
	const now = Date.now();
	if (now - lastFailLogMs < 60_000) return;
	lastFailLogMs = now;
	logger.warn(
		"Slot counter: Redis unavailable — in-flight bounds are not enforced until it recovers",
	);
}

let cached: SlotCounter | null = null;

export function getSlotCounter(): SlotCounter {
	if (cached) return cached;
	cached = process.env.REDIS_URL
		? new RedisSlotCounter(process.env.REDIS_URL)
		: new InProcSlotCounter();
	return cached;
}

export async function _resetSlotCounterForTests(): Promise<void> {
	if (cached instanceof RedisSlotCounter) await cached.clear();
	cached = null;
}
