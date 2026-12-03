import { afterEach, describe, expect, test } from "bun:test";
import { getDb, sql } from "@secondlayer/shared/db";
import { startPlatformJobs } from "./start-jobs.ts";

const HAS_DB = !!process.env.DATABASE_URL;
const TEST_LOCK_KEY = 770_2098;

type Replica = {
	name: string;
	running: number;
	starts: number;
	stop: () => Promise<void>;
};

const replicas: Replica[] = [];

function startReplica(name: string): Replica {
	const replica: Replica = {
		name,
		running: 0,
		starts: 0,
		stop: async () => {},
	};
	replica.stop = startPlatformJobs({
		lockKey: TEST_LOCK_KEY,
		pollMs: 50,
		heartbeatMs: 50,
		jobs: [
			() => {
				replica.running++;
				replica.starts++;
				return () => {
					replica.running--;
				};
			},
		],
	});
	replicas.push(replica);
	return replica;
}

async function waitFor(cond: () => boolean, timeoutMs = 5_000) {
	const deadline = Date.now() + timeoutMs;
	while (!cond() && Date.now() < deadline) {
		await new Promise((resolve) => setTimeout(resolve, 20));
	}
	return cond();
}

const leaders = () => replicas.filter((replica) => replica.running > 0);

async function lockHolderPid(): Promise<number | undefined> {
	const { rows } = await sql<{ pid: number }>`
		SELECT pid FROM pg_locks
		WHERE locktype = 'advisory' AND granted AND objid = ${TEST_LOCK_KEY}
	`.execute(getDb());
	return rows[0]?.pid;
}

afterEach(async () => {
	await Promise.all(replicas.splice(0).map((replica) => replica.stop()));
});

describe.skipIf(!HAS_DB)("startPlatformJobs leader election", () => {
	test("two replicas elect exactly one job runner", async () => {
		const a = startReplica("a");
		const b = startReplica("b");

		expect(await waitFor(() => leaders().length === 1)).toBe(true);
		await new Promise((resolve) => setTimeout(resolve, 300));
		expect(leaders()).toHaveLength(1);
		expect(a.starts + b.starts).toBe(1);
	});

	test("the standby takes over when the leader shuts down", async () => {
		startReplica("a");
		startReplica("b");
		expect(await waitFor(() => leaders().length === 1)).toBe(true);
		const first = leaders()[0] as Replica;
		const standby = replicas.find((replica) => replica !== first) as Replica;

		await first.stop();

		expect(first.running).toBe(0);
		expect(await waitFor(() => standby.running === 1)).toBe(true);
		expect(leaders()).toEqual([standby]);
	});

	test("the standby takes over when the leader's connection dies", async () => {
		startReplica("a");
		startReplica("b");
		expect(await waitFor(() => leaders().length === 1)).toBe(true);
		const first = leaders()[0] as Replica;
		const standby = replicas.find((replica) => replica !== first) as Replica;

		const pid = await lockHolderPid();
		expect(pid).toBeDefined();
		await sql`SELECT pg_terminate_backend(${pid})`.execute(getDb());

		expect(await waitFor(() => first.running === 0)).toBe(true);
		expect(await waitFor(() => leaders().length === 1)).toBe(true);
		expect(standby.starts + first.starts).toBe(2);
		expect(leaders()).toHaveLength(1);
	});
});
