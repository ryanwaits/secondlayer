import { describe, expect, test } from "bun:test";
import { getDb, sql } from "@secondlayer/shared/db";
import {
	type ContractStateCoverageStore,
	type SavedCoverage,
	createContractStateCoverage,
	postgresContractStateCoverageStore,
} from "./contract-state-coverage.ts";
import {
	type EventsTotalStore,
	type SavedBaseline,
	createEventsTotalCounter,
	postgresEventsTotalStore,
} from "./events-total.ts";

describe("contract-state-coverage lease fencing and truncation recovery", () => {
	test("aborts scan loop and skips release when save() loses lease", async () => {
		let leaseSeq = 0;
		let activeLease: string | null = null;
		const savedStates: SavedCoverage[] = [];
		const releasedLeases: string[] = [];

		const store: ContractStateCoverageStore = {
			load: async () => null,
			claim: async () => {
				leaseSeq += 1;
				activeLease = `lease-${leaseSeq}`;
				return activeLease;
			},
			save: async (state, lease) => {
				if (lease !== activeLease) return null;
				savedStates.push(state);
				if (savedStates.length === 1) {
					activeLease = "stolen-by-peer";
					leaseSeq += 1;
					return `lease-${leaseSeq}`;
				}
				leaseSeq += 1;
				activeLease = `lease-${leaseSeq}`;
				return activeLease;
			},
			release: async (lease) => {
				releasedLeases.push(lease);
			},
		};

		let findCalls = 0;
		const scanner = createContractStateCoverage({
			store,
			chunkBlocks: 10,
			readBounds: async () => ({ tip: 50, finalized: 50 }),
			readFromHeight: async () => 1,
			findMissing: async () => {
				findCalls += 1;
				return [];
			},
		});

		await scanner.refresh();
		expect(savedStates).toHaveLength(1);
		expect(findCalls).toBe(2);
		expect(releasedLeases).toEqual([]);
	});

	test("clears truncatedHeights once stored gaps shrink below maxStoredRanges", async () => {
		let persisted: SavedCoverage = {
			fromHeight: 1,
			checkedThrough: 100,
			gaps: [
				{ from: 10, to: 10 },
				{ from: 20, to: 20 },
			],
			gapHeights: 7,
		};
		const store: ContractStateCoverageStore = {
			load: async () => persisted,
			claim: async () => "lease-1",
			save: async (state) => {
				persisted = state;
				return "lease-2";
			},
			release: async () => {},
		};

		const scanner = createContractStateCoverage({
			store,
			maxStoredRanges: 2,
			readBounds: async () => ({ tip: 100, finalized: 100 }),
			readFromHeight: async () => 1,
			findMissing: async (from) => (from === 10 ? [10] : []),
		});

		await scanner.refresh();
		expect(persisted.gaps).toEqual([{ from: 10, to: 10 }]);
		expect(persisted.gapHeights).toBe(1);
	});

	test("skips readFromHeight when stored coverage already has fromHeight", async () => {
		let persisted: SavedCoverage = {
			fromHeight: 42,
			checkedThrough: 100,
			gaps: [],
			gapHeights: 0,
		};
		let fromHeightReads = 0;
		const store: ContractStateCoverageStore = {
			load: async () => persisted,
			claim: async () => "lease-1",
			save: async (state) => {
				persisted = state;
				return "lease-2";
			},
			release: async () => {},
		};

		const scanner = createContractStateCoverage({
			store,
			readBounds: async () => ({ tip: 110, finalized: 110 }),
			readFromHeight: async () => {
				fromHeightReads += 1;
				return 1;
			},
			findMissing: async () => [],
		});

		await scanner.refresh();
		expect(fromHeightReads).toBe(0);
		expect(persisted.fromHeight).toBe(42);
		expect(persisted.checkedThrough).toBe(110);
	});

	test.skipIf(!process.env.DATABASE_URL)(
		"postgresContractStateCoverageStore fences save() and release() by claimed_at lease",
		async () => {
			const db = getDb();
			await sql`DELETE FROM contract_state_coverage`.execute(db);
			const store = postgresContractStateCoverageStore(db, 0);
			try {
				const leaseA = await store.claim();
				expect(leaseA).not.toBeNull();
				if (!leaseA) throw new Error("expected leaseA");

				await new Promise((r) => setTimeout(r, 10));
				const leaseB = await store.claim();
				expect(leaseB).not.toBeNull();
				expect(leaseB).not.toBe(leaseA);
				if (!leaseB) throw new Error("expected leaseB");

				const staleSave = await store.save(
					{ fromHeight: 1, checkedThrough: 10, gaps: [], gapHeights: 0 },
					leaseA,
				);
				expect(staleSave).toBeNull();

				await store.release(leaseA);
				const refreshedB = await store.save(
					{ fromHeight: 1, checkedThrough: 20, gaps: [], gapHeights: 0 },
					leaseB,
				);
				expect(refreshedB).not.toBeNull();
				if (!refreshedB) throw new Error("expected refreshedB");

				await store.release(refreshedB);
				const loaded = await store.load();
				expect(loaded?.checkedThrough).toBe(20);
			} finally {
				await sql`DELETE FROM contract_state_coverage`.execute(db);
			}
		},
	);
});

describe("events-total lease fencing", () => {
	test("stale rebaseline holder does not adopt its result when save() returns false", async () => {
		let persisted: SavedBaseline = { through: 90, count: 900, takenAt: 1000 };
		const store: EventsTotalStore = {
			load: async () => persisted,
			claimRebaseline: async () => "lease-stale",
			save: async () => {
				persisted = { through: 100, count: 1234, takenAt: 50_000 };
				return false;
			},
			extend: async () => {},
		};

		const counter = createEventsTotalCounter({
			store,
			now: () => 50_000,
			rebaselineMs: 1_000,
			readBounds: async () => ({ tip: 100, finalized: 100 }),
			countRange: async () => 9999,
		});

		await counter.refresh();
		expect(counter.read()).toBe(1234);
	});

	test.skipIf(!process.env.DATABASE_URL)(
		"postgresEventsTotalStore fences save() and release() by claimed_at lease",
		async () => {
			const db = getDb();
			await sql`DELETE FROM events_total_baseline`.execute(db);
			const store = postgresEventsTotalStore(db, 0);
			try {
				const leaseA = await store.claimRebaseline();
				expect(leaseA).not.toBeNull();
				if (!leaseA) throw new Error("expected leaseA");

				await new Promise((r) => setTimeout(r, 10));
				const leaseB = await store.claimRebaseline();
				expect(leaseB).not.toBeNull();
				expect(leaseB).not.toBe(leaseA);
				if (!leaseB) throw new Error("expected leaseB");

				const staleSaved = await store.save(
					{ through: 10, count: 111, takenAt: Date.now() },
					leaseA,
				);
				expect(staleSaved).toBe(false);

				await store.release?.(leaseA);
				const winnerSaved = await store.save(
					{ through: 20, count: 222, takenAt: Date.now() },
					leaseB,
				);
				expect(winnerSaved).toBe(true);

				const loaded = await store.load();
				expect(loaded?.through).toBe(20);
				expect(loaded?.count).toBe(222);
			} finally {
				await sql`DELETE FROM events_total_baseline`.execute(db);
			}
		},
	);
});
