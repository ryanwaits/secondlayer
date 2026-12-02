import { describe, expect, it } from "bun:test";
import { type NonceStore, createNonceManager } from "../nonceManager.ts";
import {
	type RedisLike,
	type SqlLike,
	postgresStore,
	redisStore,
} from "../nonceStores.ts";

/**
 * In-memory Redis good enough for `GET`/`SET`/`INCR`/`DEL` and the two `EVAL`
 * scripts the store uses. Command bodies are synchronous (no `await` mid-body),
 * so — like a real single-threaded Redis — concurrent reservers serialize and
 * the atomic-reserve guarantee holds for real against this fake.
 */
function createFakeRedis(backing = new Map<string, string>()): {
	redis: RedisLike;
	backing: Map<string, string>;
} {
	const redis: RedisLike = {
		async send(command, args) {
			switch (command) {
				case "GET":
					return backing.get(args[0]) ?? null;
				case "DEL":
					backing.delete(args[0]);
					return 1;
				case "EVAL": {
					const [script, , key, arg, arg2] = args;
					let v = backing.get(key);
					if (script.includes("'DEL'")) {
						if (v !== undefined && v === arg) {
							backing.delete(key);
							return 1;
						}
						return 0;
					}
					if (script.includes("ARGV[2]")) {
						// RELEASE_IF_LATEST: roll back only when v == nonce + 1.
						if (v !== undefined && v === arg) backing.set(key, arg2);
						return v ?? null;
					}
					if (v === undefined) {
						// SEED_OR_TAKE seeds from ARGV[1]; TAKE_IF_PRESENT bails.
						if (!script.includes("SET")) return null;
						v = arg;
						backing.set(key, v);
					}
					backing.set(key, String(BigInt(v) + 1n));
					return v;
				}
				default:
					throw new Error(`fake redis: unhandled ${command}`);
			}
		},
	};
	return { redis, backing };
}

/**
 * In-memory Postgres for the exact query shapes `postgresStore` issues. Bodies
 * are synchronous up to the mutation, modelling the atomicity of an upsert /
 * `UPDATE ... RETURNING` under a row lock.
 */
function createFakeSql(backing = new Map<string, bigint>()): {
	sql: SqlLike;
	backing: Map<string, bigint>;
} {
	const sql: SqlLike = async (strings, ...values) => {
		const q = strings.join("?");
		if (q.includes("CREATE TABLE")) return [];
		if (q.includes("SELECT next FROM stacks_nonce_state")) {
			const cur = backing.get(values[0] as string);
			return cur === undefined ? [] : [{ next: cur.toString() }];
		}
		if (q.includes("SET next = ?")) {
			// Conditional release: UPDATE ... SET next = nonce WHERE key AND next = nonce + 1
			const [nonce, key, expected] = values as [string, string, string];
			const cur = backing.get(key);
			if (cur !== undefined && cur === BigInt(expected)) {
				backing.set(key, BigInt(nonce));
			}
			return [];
		}
		if (q.includes("UPDATE stacks_nonce_state")) {
			const key = values[0] as string;
			const cur = backing.get(key);
			if (cur === undefined) return [];
			backing.set(key, cur + 1n);
			return [{ nonce: cur.toString() }];
		}
		if (q.includes("INSERT INTO stacks_nonce_state")) {
			const key = values[0] as string;
			const seed = BigInt(values[1] as string);
			const cur = backing.get(key);
			if (cur === undefined) {
				backing.set(key, seed);
				return [{ nonce: (seed - 1n).toString() }];
			}
			backing.set(key, cur + 1n);
			return [{ nonce: cur.toString() }];
		}
		if (q.includes("DELETE FROM stacks_nonce_state WHERE key = ? AND next")) {
			const [key, expected] = values as [string, string];
			if (backing.get(key) !== BigInt(expected)) return [];
			backing.delete(key);
			return [{ key }];
		}
		if (q.includes("DELETE FROM stacks_nonce_state")) {
			backing.delete(values[0] as string);
			return [];
		}
		throw new Error(`fake sql: unhandled ${q}`);
	};
	return { sql, backing };
}

const KEY = "1:SPSENDER";

/**
 * Behavioural contract every persisted store must satisfy. `makeStore` builds a
 * store; `makeStoreSharing` builds a *fresh* store over the *same* backing (the
 * restart / second-worker case).
 */
function runStoreContract(
	name: string,
	makeStore: () => { store: NonceStore; sharing: () => NonceStore },
) {
	describe(name, () => {
		const floor = () => Promise.resolve(5n);

		it("seeds from the floor then increments", async () => {
			const { store } = makeStore();
			const out: bigint[] = [];
			for (let i = 0; i < 4; i++) out.push(await store.reserve(KEY, floor));
			expect(out).toEqual([5n, 6n, 7n, 8n]);
		});

		it("reserves are unique and strictly increasing under concurrency", async () => {
			const { store } = makeStore();
			const results = await Promise.all(
				Array.from({ length: 25 }, () => store.reserve(KEY, floor)),
			);
			expect(new Set(results).size).toBe(25);
			const sorted = [...results].sort((a, b) => Number(a - b));
			expect(sorted[0]).toBe(5n);
			expect(sorted[24]).toBe(29n);
		});

		it("a second worker over the same backing continues without collision (restart / multi-process)", async () => {
			const { store, sharing } = makeStore();
			const a = await store.reserve(KEY, floor); // 5
			const b = await store.reserve(KEY, floor); // 6

			const worker2 = sharing();
			const c = await worker2.reserve(KEY, floor); // 7 — NOT 5
			const d = await store.reserve(KEY, floor); // 8

			expect([a, b, c, d]).toEqual([5n, 6n, 7n, 8n]);
		});

		it("two cold workers racing on a fresh key never collide", async () => {
			const { store, sharing } = makeStore();
			const worker2 = sharing();
			const [a, b] = await Promise.all([
				store.reserve(KEY, floor),
				worker2.reserve(KEY, floor),
			]);
			expect(new Set([a, b]).size).toBe(2);
			expect([a, b].sort((x, y) => Number(x - y))).toEqual([5n, 6n]);
		});

		it("release hands back the latest issued nonce so the next reserve reuses it", async () => {
			const { store } = makeStore();
			expect(await store.reserve(KEY, floor)).toBe(5n);
			expect(await store.reserve(KEY, floor)).toBe(6n);
			await store.release?.(KEY, 6n);
			expect(await store.reserve(KEY, floor)).toBe(6n);
		});

		it("release of a stale nonce is a no-op so a newer reservation is never clobbered", async () => {
			const { store } = makeStore();
			expect(await store.reserve(KEY, floor)).toBe(5n);
			expect(await store.reserve(KEY, floor)).toBe(6n);
			// 5 failed after 6 was issued: rolling back would reissue 6.
			await store.release?.(KEY, 5n);
			expect(await store.reserve(KEY, floor)).toBe(7n);
		});

		it("release on an untracked key is a no-op", async () => {
			const { store } = makeStore();
			await store.release?.(KEY, 5n);
			expect(await store.reserve(KEY, floor)).toBe(5n);
		});

		it("resetIf forgets the key only while its next nonce is unchanged", async () => {
			const { store } = makeStore();
			expect(await store.reserve(KEY, floor)).toBe(5n);
			expect(await store.reserve(KEY, floor)).toBe(6n);

			expect(await store.resetIf?.(KEY, 6n)).toBe(false);
			expect(await store.peek?.(KEY)).toBe(7n);

			expect(await store.resetIf?.(KEY, 7n)).toBe(true);
			expect(await store.peek?.(KEY)).toBeUndefined();
		});

		it("reset re-syncs to the confirmed floor (dropped-tx / reorg recovery)", async () => {
			const { store } = makeStore();
			expect(await store.reserve(KEY, floor)).toBe(5n);
			expect(await store.reserve(KEY, floor)).toBe(6n);

			// A reserved tx was dropped from the mempool and GC'd; the counter
			// overshot. reset() forgets it so the next reserve re-reads the floor.
			await store.reset(KEY);
			expect(await store.reserve(KEY, () => Promise.resolve(6n))).toBe(6n);
		});
	});
}

runStoreContract("redisStore (fake)", () => {
	const { backing } = createFakeRedis();
	const shared = backing;
	return {
		store: redisStore({ redis: createFakeRedis(shared).redis }),
		sharing: () => redisStore({ redis: createFakeRedis(shared).redis }),
	};
});

runStoreContract("postgresStore (fake)", () => {
	const shared = new Map<string, bigint>();
	return {
		store: postgresStore({ sql: createFakeSql(shared).sql }),
		sharing: () => postgresStore({ sql: createFakeSql(shared).sql }),
	};
});

describe("createNonceManager with a persisted store", () => {
	it("threads the store through consume and reset", async () => {
		const { redis } = createFakeRedis();
		const manager = createNonceManager({
			source: { get: async () => 100n },
			store: redisStore({ redis }),
		});
		const client = { chain: { id: 1 } } as never;

		expect(await manager.consume({ client, address: "SP1" })).toBe(100n);
		expect(await manager.consume({ client, address: "SP1" })).toBe(101n);

		await manager.reset({ client, address: "SP1" });
		expect(await manager.consume({ client, address: "SP1" })).toBe(100n);
	});
});

// Live integration — opt-in ONLY, against a THROWAWAY datastore. Gated on
// dedicated env vars (NOT the ambient REDIS_URL/DATABASE_URL, which CI sets for
// the app — these tests CREATE a table and write rows, so they must never touch
// a shared/app DB). Run with:
//   STACKS_NONCE_TEST_REDIS_URL=redis://localhost:6379 \
//   STACKS_NONCE_TEST_DATABASE_URL=postgres://localhost/scratch bun test
const redisTestUrl = process.env.STACKS_NONCE_TEST_REDIS_URL;
const pgTestUrl = process.env.STACKS_NONCE_TEST_DATABASE_URL;

describe("live persisted stores", () => {
	it.skipIf(!redisTestUrl)("redisStore against real Redis", async () => {
		const { RedisClient } = await import("bun");
		// biome-ignore lint/style/noNonNullAssertion: guarded by skipIf(!redisTestUrl)
		const redis = new RedisClient(redisTestUrl!);
		const store = redisStore({ redis, prefix: `test:${Date.now()}:` });
		const key = "live";
		await store.reset(key);
		const results = await Promise.all(
			Array.from({ length: 20 }, () =>
				store.reserve(key, () => Promise.resolve(0n)),
			),
		);
		expect(new Set(results).size).toBe(20);
		await store.reset(key);
		redis.close();
	});

	it.skipIf(!pgTestUrl)("postgresStore against real Postgres", async () => {
		const { SQL } = await import("bun");
		// biome-ignore lint/style/noNonNullAssertion: guarded by skipIf(!pgTestUrl)
		const sql = new SQL(pgTestUrl!);
		const store = postgresStore({ sql: sql as unknown as SqlLike });
		const key = `live:${Date.now()}`;
		const results = await Promise.all(
			Array.from({ length: 20 }, () =>
				store.reserve(key, () => Promise.resolve(0n)),
			),
		);
		expect(new Set(results).size).toBe(20);
		await store.reset(key);
		await sql.end();
	});
});

describe("postgresStore ensureTable", () => {
	it("creates the table once for concurrent first reservers", async () => {
		let creates = 0;
		const backing = new Map<string, bigint>();
		const inner = createFakeSql(backing).sql;
		const sql: SqlLike = async (strings, ...values) => {
			if (strings.join("?").includes("CREATE TABLE")) {
				creates++;
				await new Promise((r) => setTimeout(r, 5));
				return [];
			}
			return inner(strings, ...values);
		};
		const store = postgresStore({ sql });
		await Promise.all([
			store.reserve(KEY, () => Promise.resolve(5n)),
			store.reserve(KEY, () => Promise.resolve(5n)),
			store.reserve(KEY, () => Promise.resolve(5n)),
		]);
		expect(creates).toBe(1);
	});

	it("treats duplicate_table and catalog unique violations as success", async () => {
		for (const code of ["42P07", "23505"]) {
			const inner = createFakeSql().sql;
			const sql: SqlLike = async (strings, ...values) => {
				if (strings.join("?").includes("CREATE TABLE")) {
					throw Object.assign(new Error("race"), { code });
				}
				return inner(strings, ...values);
			};
			const store = postgresStore({ sql });
			expect(await store.reserve(KEY, () => Promise.resolve(5n))).toBe(5n);
		}
	});

	it("rethrows other errors and retries on the next call", async () => {
		const inner = createFakeSql().sql;
		let fail = true;
		const sql: SqlLike = async (strings, ...values) => {
			if (strings.join("?").includes("CREATE TABLE") && fail) {
				fail = false;
				throw Object.assign(new Error("down"), { code: "08006" });
			}
			return inner(strings, ...values);
		};
		const store = postgresStore({ sql });
		await expect(store.reserve(KEY, () => Promise.resolve(5n))).rejects.toThrow(
			"down",
		);
		expect(await store.reserve(KEY, () => Promise.resolve(5n))).toBe(5n);
	});
});
