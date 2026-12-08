import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { randomUUID } from "node:crypto";
import { stacksNetwork } from "@secondlayer/shared";
import { getDb } from "@secondlayer/shared/db";
import type { Database } from "@secondlayer/shared/db";
import type { LeaderBackend } from "@secondlayer/shared/leader";
import type { Kysely } from "kysely";
import type { SubgraphDefinition, SubgraphSchema } from "../types.ts";
import { startCatchUpLeader } from "./catchup-leader.ts";
import { catchUpSubgraph } from "./catchup.ts";
import { handleSubgraphReorg } from "./reorg.ts";

/**
 * f057: a catch-up walk's forward cursor write must never clobber a
 * concurrent reorg's backward rewind.
 *
 * `recordLiveProgress` (packages/shared/src/db/queries/subgraphs.ts) writes
 * `last_processed_block` unconditionally (no monotonic guard — the reorg
 * rewind must be able to move it backward). Pre-fix, `catchUpSubgraph`'s
 * ascending walk read the cursor once at the start and never re-checked it,
 * so if a reorg rewound the cursor to the fork height while a catch-up tick
 * was already walking blocks above that height, the catch-up's next commit
 * re-advanced `last_processed_block` past the fork — discarding the rewind.
 * Heights from the fork up to the pre-reorg cursor then never got
 * reprocessed against the new canonical chain.
 *
 * This subgraph has empty `sources`/`schema` on purpose: `matchSources`
 * always returns no matches, so `processBlock` takes its "no match" fast
 * path (block-processor.ts) — a plain `recordLiveProgress` write with no
 * per-subgraph data-plane schema needed. That isolates the race to exactly
 * the cursor column this plan is about.
 */

process.env.INSTANCE_MODE = process.env.INSTANCE_MODE ?? "oss";
process.env.DATABASE_URL =
	process.env.DATABASE_URL ??
	"postgresql://postgres:postgres@127.0.0.1:5440/secondlayer";

let db: Kysely<Database>;
const accountId = randomUUID();
const createdSubgraphNames: string[] = [];
const TOTAL_BLOCKS = 2000;
// Own height range, clear of the low heights other suites seed.
const BASE = 4_000_000;
const FIRST_HEIGHT = BASE + 1;
const LAST_HEIGHT = BASE + TOTAL_BLOCKS;
const FORK_HEIGHT = BASE + 5;
const STRAY_HASH = "0xf057-stray";
let previousSeen: number | null = null;

function makeDef(name: string): SubgraphDefinition {
	return {
		name,
		startBlock: FIRST_HEIGHT,
		sources: {},
		schema: {} as SubgraphSchema,
		handlers: {},
	};
}

async function registerSubgraph(name: string): Promise<string> {
	createdSubgraphNames.push(name);
	const row = await db
		.insertInto("subgraphs")
		.values({
			name,
			status: "active",
			definition: makeDef(name) as unknown as Record<string, unknown>,
			schema_hash: "test",
			handler_path: "test",
			schema_name: `subgraph_f057_${name.replace(/-/g, "_")}`,
			account_id: accountId,
			start_block: FIRST_HEIGHT,
		})
		.returning("id")
		.executeTakeFirstOrThrow();
	return row.id;
}

async function seedChain(): Promise<void> {
	// Rows other suites left in this range win the `doNothing` insert below
	// and stop the walk short of the tip. Clear everything that isn't ours.
	await db
		.deleteFrom("blocks")
		.where("height", ">=", FIRST_HEIGHT)
		.where("height", "<=", LAST_HEIGHT)
		.where("hash", "not like", "0xf057h%")
		.execute();
	const values = [];
	for (let h = FIRST_HEIGHT; h <= LAST_HEIGHT; h++) {
		values.push({
			height: h,
			hash: `0xf057h${h}`,
			parent_hash: `0xf057h${h - 1}`,
			burn_block_height: h + 900_000,
			burn_block_hash: null,
			timestamp: 1_700_000_000 + h,
			canonical: true,
		});
	}
	// Chunk inserts — a single 2000-row values() list is fine for Postgres but
	// keep it modest in case of parameter-count limits.
	const CHUNK = 500;
	for (let i = 0; i < values.length; i += CHUNK) {
		await db
			.insertInto("blocks")
			.values(values.slice(i, i + CHUNK))
			.onConflict((oc) => oc.column("height").doNothing())
			.execute();
	}
	const network = stacksNetwork();
	const prior = await db
		.selectFrom("index_progress")
		.select("highest_seen_block")
		.where("network", "=", network)
		.executeTakeFirst();
	previousSeen = prior ? Number(prior.highest_seen_block) : null;
	await db
		.insertInto("index_progress")
		.values({ network, highest_seen_block: LAST_HEIGHT })
		.onConflict((oc) =>
			oc.column("network").doUpdateSet({ highest_seen_block: LAST_HEIGHT }),
		)
		.execute();
}

async function cursorOf(name: string): Promise<number> {
	const row = await db
		.selectFrom("subgraphs")
		.select("last_processed_block")
		.where("name", "=", name)
		.executeTakeFirstOrThrow();
	return Number(row.last_processed_block);
}

/** f069 added a per-iteration `isCatchUpLeader()` check to the walk loop
 *  (catchup.ts) — `catchUpSubgraph` now bails immediately unless this
 *  process holds the catch-up leader lock. This test drives
 *  `catchUpSubgraph` directly (not through the leader-gated `runCatchUp`
 *  entry point it normally runs behind), so it needs to hold that lease
 *  itself via a fake always-succeeds backend — unrelated to the real
 *  Postgres advisory lock or the race this test actually exercises, which
 *  is entirely about the cursor column. */
let stopLeader: () => Promise<void>;

beforeAll(async () => {
	db = getDb();
	// A row another suite left behind: non-canonical, different hash, inside
	// the range this test seeds. The test must not depend on it being absent.
	await db
		.insertInto("blocks")
		.values({
			height: BASE + 3,
			hash: STRAY_HASH,
			parent_hash: "0xstray-parent",
			burn_block_height: 1,
			burn_block_hash: null,
			timestamp: 1_600_000_000,
			canonical: false,
		})
		.onConflict((oc) => oc.column("height").doNothing())
		.execute();
	await seedChain();
	const alwaysLeaderBackend = (): LeaderBackend => ({
		tryAcquire: async () => true,
		ping: async () => {},
		close: async () => {},
	});
	stopLeader = startCatchUpLeader({
		createBackend: alwaysLeaderBackend,
		pollMs: 10_000,
	});
	// Let the fire-and-forget initial tryAcquire() resolve before any test runs.
	await new Promise((resolve) => setTimeout(resolve, 0));
});

afterAll(async () => {
	await stopLeader();
	for (const name of createdSubgraphNames) {
		await db.deleteFrom("subgraphs").where("name", "=", name).execute();
	}
	await db.deleteFrom("blocks").where("hash", "like", "0xf057h%").execute();
	await db.deleteFrom("blocks").where("hash", "=", STRAY_HASH).execute();
	const network = stacksNetwork();
	if (previousSeen === null) {
		await db
			.deleteFrom("index_progress")
			.where("network", "=", network)
			.execute();
	} else {
		await db
			.updateTable("index_progress")
			.set({ highest_seen_block: previousSeen })
			.where("network", "=", network)
			.execute();
	}
});

describe("f057: reorg rewind vs in-flight catch-up walk", () => {
	it("does not let a catch-up write clobber a reorg rewind that lands mid-walk", async () => {
		const name = `f057-race-${randomUUID().slice(0, 8)}`;
		const id = await registerSubgraph(name);

		// Start a real catch-up walk over 2000 blocks (no preloaded fixtures —
		// this drives the actual PostgresBlockSource + processBlockWithRetry path
		// catch-up uses in production).
		const catchupPromise = catchUpSubgraph(makeDef(name), name, id);

		// Fire the reorg only once the walk has committed past the fork height
		// and is still mid-walk. A fixed head start was a guess: a slow CI runner
		// had only reached FORK_HEIGHT - 1 after 50ms.
		const deadline = Date.now() + 10_000;
		while ((await cursorOf(name)) <= FORK_HEIGHT) {
			if (Date.now() > deadline) throw new Error("walk never passed the fork");
			await new Promise((resolve) => setTimeout(resolve, 5));
		}
		await handleSubgraphReorg(FORK_HEIGHT, async () => makeDef(name));

		const processedThisTick = await catchupPromise;

		// The reorg's rewind must stand: the cursor must land at (not above) the
		// fork height. Pre-fix, the catch-up walk's already in-flight batch kept
		// committing forward after the rewind, leaving the cursor near its
		// pre-reorg (much higher) value instead.
		expect(await cursorOf(name)).toBe(FORK_HEIGHT);

		// The walk must have aborted well short of the full 2000 blocks — proof
		// it detected the reorg mid-flight rather than running to completion
		// and only incidentally landing on the right number.
		expect(processedThisTick).toBeLessThan(TOTAL_BLOCKS);
	});
});
