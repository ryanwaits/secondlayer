/**
 * Trusted-side meters (step 5, Design): the provisioner is the only thing
 * that measures a tenant's usage and the only thing that talks to
 * app-server's `POST /internal/meters` — a tenant's own containers never
 * see the workload host key.
 *
 * (A fourth, `subgraph.read`, is counted by the gateway, not a tenant
 * container; see `read-meter.ts`. It flushes with the events here.)
 *
 * Three meters:
 *  - `webhook.event`: one push per tenant per minute over a unix socket
 *    mounted ONLY into that tenant's `webhook-service` (never `api`, so
 *    046's customer-deployed handlers can't reach it or lower the count).
 *  - `memory.gb_hour`: `docker stats` (cgroup RSS) per tenant, sampled here
 *    and accumulated into GB-seconds, flushed hourly.
 *  - `storage.gb_day`: `pg_database_size`, sampled here as admin once a day.
 *
 * All three funnel through `flushMeterBatch`, batched. Memory and event keys
 * name the accumulation window they cover (`[start, end)`), so a re-sent
 * batch (a crashed flush retried) never double-charges, and two flushes in
 * the same hour or minute (a restart) never share a key and drop the second.
 */

import { rmSync } from "node:fs";
import {
	type MeterUnit,
	stackMemoryFloorGb,
} from "@secondlayer/platform/billing/prices";
import { logger } from "@secondlayer/shared";
import type { FetchLike } from "./fetch-like.ts";
import type { ReadCounter } from "./read-meter.ts";

export interface MeterBatchItem {
	accountId: string;
	unit: MeterUnit;
	quantity: number;
	/** Raw sampled quantity before any floor — `memory.gb_hour` only. Passed
	 *  through to `/internal/meters` and stored on the ledger row unchanged;
	 *  pricing never reads it. */
	observedQuantity?: number;
	idempotencyKey: string;
	occurredAt?: string;
	/** The account key that made the reads — `subgraph.read` only. Sent as-is
	 *  to `/internal/meters`, which checks it belongs to `accountId`. */
	apiKeyId?: string;
}

/** `storage:<account>:<yyyy-mm-dd>` (Design) — one row per tenant per day.
 *  Storage is a point-in-time sample, not an accumulation, so a second
 *  same-day sample being a no-op is intended. */
export function storageIdempotencyKey(accountId: string, at: Date): string {
	return `storage:${accountId}:${at.toISOString().slice(0, 10)}`;
}

export interface MeterWindow {
	start: Date;
	end: Date;
}

function windowKey(
	prefix: "mem" | "evt" | "read" | "rows",
	accountId: string,
	window: MeterWindow,
): string {
	return `${prefix}:${accountId}:${window.start.toISOString()}..${window.end.toISOString()}`;
}

/** `mem:<account>:<startISO>..<endISO>` — one row per tenant per
 *  accumulation window. Every window starts at process boot or the previous
 *  flush's end (ms precision), so two processes in the same hour never
 *  share a key, and none can equal an old `mem:<account>:<yyyy-mm-ddThh>`
 *  key (the `..` span never matches an hour string). */
export function memoryWindowKey(
	accountId: string,
	window: MeterWindow,
): string {
	return windowKey("mem", accountId, window);
}

export function eventsWindowKey(
	accountId: string,
	window: MeterWindow,
): string {
	return windowKey("evt", accountId, window);
}

export function rowsDeliveredWindowKey(
	accountId: string,
	window: MeterWindow,
): string {
	return windowKey("rows", accountId, window);
}

/** Tracks where the next accumulation window starts. Created at process
 *  boot, so a window never reaches back before this process's own
 *  measurements; `roll` closes the current window and opens the next one at
 *  the same instant, so consecutive windows tile with no gap or overlap. */
export class DrainWindow {
	private start: Date;

	constructor(startedAt: Date = new Date()) {
		this.start = startedAt;
	}

	roll(now: Date = new Date()): MeterWindow {
		const end = now.getTime() < this.start.getTime() ? this.start : now;
		const window = { start: this.start, end };
		this.start = end;
		return window;
	}
}

export class MemoryAccumulator {
	private readonly gbHours = new Map<string, number>();
	private readonly observedGbHours = new Map<string, number>();
	private readonly window: DrainWindow;

	constructor(startedAt: Date = new Date()) {
		this.window = new DrainWindow(startedAt);
	}

	add(accountId: string, gbHours: number, observedGbHours: number): void {
		this.gbHours.set(accountId, (this.gbHours.get(accountId) ?? 0) + gbHours);
		this.observedGbHours.set(
			accountId,
			(this.observedGbHours.get(accountId) ?? 0) + observedGbHours,
		);
	}

	drain(now: Date = new Date()): MeterBatchItem[] {
		const window = this.window.roll(now);
		const items: MeterBatchItem[] = [];
		for (const [accountId, gbHours] of this.gbHours) {
			if (gbHours <= 0) continue;
			items.push({
				accountId,
				unit: "memory.gb_hour",
				quantity: gbHours,
				observedQuantity: this.observedGbHours.get(accountId),
				idempotencyKey: memoryWindowKey(accountId, window),
				// Dated at the window end, so a retried item keeps the hour it
				// was measured in.
				occurredAt: window.end.toISOString(),
			});
		}
		this.gbHours.clear();
		this.observedGbHours.clear();
		return items;
	}
}

export interface MetersClientConfig {
	appServerUrl: string;
	workloadHostKey: string;
	fetchImpl?: FetchLike;
}

export interface MeterBatchOutcome {
	/** Transient failures: resend unchanged (same idempotency keys). */
	failed: MeterBatchItem[];
	/** Will never succeed as sent: report, don't resend. */
	rejected: { item: MeterBatchItem; error: string }[];
}

interface ItemResultLike {
	status?: unknown;
	idempotencyKey?: unknown;
	error?: unknown;
}

/** Sorts `/internal/meters`'s per-item results into failed and rejected. The
 *  route answers `results[i]` for `items[i]`, so match by position and
 *  cross-check the key. When the answer doesn't line up (wrong length, or a
 *  key at the wrong position) nothing positional can be trusted: every item
 *  not explicitly `ok` by key is resent, and a sent item with no result is
 *  never treated as ok. */
function sortItemResults(
	items: MeterBatchItem[],
	results: ItemResultLike[],
): MeterBatchOutcome {
	const outcome: MeterBatchOutcome = { failed: [], rejected: [] };
	const aligned =
		results.length === items.length &&
		results.every((result, i) => {
			const key = result.idempotencyKey;
			return typeof key !== "string" || key === items[i]?.idempotencyKey;
		});
	if (!aligned) {
		const ok = new Set(
			results.filter((r) => r.status === "ok").map((r) => r.idempotencyKey),
		);
		outcome.failed = items.filter((item) => !ok.has(item.idempotencyKey));
		return outcome;
	}
	items.forEach((item, i) => {
		const result = results[i] as ItemResultLike;
		if (result.status === "ok") return;
		if (result.status === "rejected") {
			outcome.rejected.push({ item, error: String(result.error ?? "") });
		} else {
			outcome.failed.push(item);
		}
	});
	return outcome;
}

export async function flushMeterBatch(
	cfg: MetersClientConfig,
	items: MeterBatchItem[],
): Promise<MeterBatchOutcome> {
	const none: MeterBatchOutcome = { failed: [], rejected: [] };
	if (items.length === 0) return none;
	const doFetch = cfg.fetchImpl ?? fetch;
	const res = await doFetch(
		`${cfg.appServerUrl.replace(/\/+$/, "")}/internal/meters`,
		{
			method: "POST",
			headers: {
				"content-type": "application/json",
				authorization: `Bearer ${cfg.workloadHostKey}`,
			},
			body: JSON.stringify({ items }),
		},
	);
	const text = await res.text().catch(() => "");
	const fail = () =>
		new Error(`meters flush failed: ${res.status} ${text.slice(0, 500)}`);
	if (res.status !== 200 && res.status !== 503) throw fail();
	let body: { results?: unknown };
	try {
		body = JSON.parse(text) as { results?: unknown };
	} catch {
		throw fail();
	}
	if (Array.isArray(body.results)) {
		return sortItemResults(items, body.results as ItemResultLike[]);
	}
	// A 503 with no per-item answer: nothing is known, so resend the page.
	if (res.status === 503) throw fail();
	return none;
}

/**
 * Per-tenant delivered-event counter, fed by a unix-socket HTTP server
 * (`Bun.serve({ unix })`) bind-mounted into that tenant's `webhook-service`
 * only (`docker/workload/tenant.compose.yml`'s `TENANT_SOCKET_DIR`). Counts
 * accumulate in memory here and are drained by the caller's flush loop —
 * they never touch the tenant's own Postgres, so customer code (once 046
 * lands) can't lower them.
 */
export class EventCounter {
	private count = 0;

	add(n: number): void {
		if (Number.isFinite(n) && n > 0) this.count += Math.floor(n);
	}

	peek(): number {
		return this.count;
	}

	drain(): number {
		const n = this.count;
		this.count = 0;
		return n;
	}
}

export interface MeterSocketServerHandle {
	stop: () => void;
}

/** One account's delivery limits as a shared stack's emitter reads them. */
export interface DeliveryLimitWire {
	held: boolean;
	in_flight: number;
	per_second: number;
}

export interface SubgraphAccountLimitWire {
	paused: boolean;
	pause_code: "spend_cap_reached" | "insufficient_credits" | null;
}

/** How a shared webhook stack's socket attributes per-account counts:
 *  `per_account` bills each account (mainnet), `stack` sums them into the
 *  stack's own account (testnet, free). */
export interface PerAccountSocketPolicy {
	attribution: "per_account" | "stack";
	counterFor: (accountId: string) => EventCounter;
	limitsFor: (accountIds: string[]) => Record<string, DeliveryLimitWire>;
	observe?: (accountIds: string[]) => void;
	allowRowsByAccount?: boolean;
	rowsCounterFor?: (accountId: string) => EventCounter;
	subgraphLimitsFor?: (
		accountIds: string[],
	) => Record<string, SubgraphAccountLimitWire>;
	observeSubgraphAccounts?: (accountIds: string[]) => void;
}

const MAX_ACCOUNT_ID_LENGTH = 200;

function parseAccountCountMap(
	raw: unknown,
	rawAccountIds: unknown,
): { counts: [string, number][]; accountIds: string[] } | null {
	if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
		return null;
	}
	const isAccountId = (id: unknown): id is string =>
		typeof id === "string" &&
		id.length > 0 &&
		id.length <= MAX_ACCOUNT_ID_LENGTH;
	const counts = Object.entries(raw).filter(
		(entry): entry is [string, number] =>
			isAccountId(entry[0]) && typeof entry[1] === "number",
	);
	const accountIds = Array.isArray(rawAccountIds)
		? rawAccountIds.filter(isAccountId)
		: [];
	return { counts, accountIds };
}

function parsePerAccountBody(body: {
	delivered_events_by_account?: unknown;
	account_ids?: unknown;
}): { counts: [string, number][]; accountIds: string[] } | null {
	return parseAccountCountMap(
		body.delivered_events_by_account,
		body.account_ids,
	);
}

/** Starts the unix-socket HTTP server for one tenant's event counter. Any
 *  POST body `{ "delivered_events": N }` adds `N` to `counter`. A body of
 *  per-account counts (`delivered_events_by_account`) is accepted only on a
 *  shared stack's socket (`policy`): any other tenant naming accounts is
 *  refused, so no stack can bill another account. Anything else (wrong
 *  method, bad body) is ignored, not fatal — a malformed push from a future
 *  webhook-service version should never crash the provisioner. */
export function startMeterSocketServer(
	socketPath: string,
	counter: EventCounter,
	policy?: PerAccountSocketPolicy,
): MeterSocketServerHandle {
	const server = Bun.serve({
		unix: socketPath,
		fetch: async (req) => {
			if (req.method !== "POST") {
				return new Response("method not allowed", { status: 405 });
			}
			const body = (await req.json().catch(() => null)) as {
				delivered_events?: number;
				delivered_events_by_account?: unknown;
				delivered_rows_by_account?: unknown;
				account_ids?: unknown;
			} | null;
			if (body?.delivered_rows_by_account !== undefined) {
				if (!policy || !policy.allowRowsByAccount || !policy.rowsCounterFor) {
					logger.warn("workload.meters.per_account_rows_refused", {
						socketPath,
					});
					return Response.json(
						{ error: "per_account_attribution_refused" },
						{ status: 403 },
					);
				}
				const parsed = parseAccountCountMap(
					body.delivered_rows_by_account,
					body.account_ids,
				);
				if (!parsed) {
					return Response.json({ error: "invalid_body" }, { status: 400 });
				}
				for (const [accountId, count] of parsed.counts) {
					policy.rowsCounterFor(accountId).add(count);
				}
				const accountIds = [
					...new Set([
						...parsed.accountIds,
						...parsed.counts.map(([accountId]) => accountId),
					]),
				];
				(policy.observeSubgraphAccounts ?? policy.observe)?.(accountIds);
				return Response.json({
					accepted: "rows_by_account",
					accounts: policy.subgraphLimitsFor?.(accountIds) ?? {},
				});
			}
			if (body?.delivered_events_by_account !== undefined) {
				if (!policy || policy.allowRowsByAccount) {
					logger.warn("workload.meters.per_account_refused", { socketPath });
					return Response.json(
						{ error: "per_account_attribution_refused" },
						{ status: 403 },
					);
				}
				const parsed = parsePerAccountBody(body);
				if (!parsed) {
					return Response.json({ error: "invalid_body" }, { status: 400 });
				}
				for (const [accountId, count] of parsed.counts) {
					if (policy.attribution === "per_account") {
						policy.counterFor(accountId).add(count);
					} else {
						counter.add(count);
					}
				}
				const accountIds = [
					...new Set([
						...parsed.accountIds,
						...parsed.counts.map(([accountId]) => accountId),
					]),
				];
				policy.observe?.(accountIds);
				return Response.json({
					accepted: "by_account",
					accounts: policy.limitsFor(accountIds),
				});
			}
			if (typeof body?.delivered_events === "number") {
				counter.add(body.delivered_events);
			}
			return new Response("ok");
		},
	});
	return { stop: () => server.stop(true) };
}

/** Which tenants' sockets take per-account counts, and the limits each
 *  account gets back. */
export interface SharedStackSockets {
	attributionFor: (
		stackAccountId: string,
	) => PerAccountSocketPolicy["attribution"] | null;
	limitsFor: (
		accountIds: string[],
		billed: boolean,
	) => Record<string, DeliveryLimitWire>;
	observe?: (accountIds: string[]) => void;
	subgraphAttributionFor?: (stackAccountId: string) => "per_account" | null;
	subgraphLimitsFor?: (
		accountIds: string[],
	) => Record<string, SubgraphAccountLimitWire>;
	observeSubgraphAccounts?: (accountIds: string[]) => void;
}

export interface MeterSocketRegistry {
	readonly counters: Map<string, EventCounter>;
	readonly rowsCounters: Map<string, EventCounter>;
	ensure(accountId: string): EventCounter | undefined;
	sync(runningAccountIds: readonly string[]): void;
	gauge(): { running: number; servers: number };
	stopAll(): void;
}

/** One EventCounter + socket server per tenant, keyed by account id. A tenant
 *  is cached only once its server is listening, so a failed start (socket dir
 *  not created yet) is retried by the next `ensure`/`sync` instead of leaving
 *  a counter nothing can ever push to. A leftover socket file from a previous
 *  process is unlinked before binding. */
export function createMeterSocketRegistry(opts: {
	socketPathFor: (accountId: string) => string;
	start?: typeof startMeterSocketServer;
	sharedStacks?: SharedStackSockets;
}): MeterSocketRegistry {
	const start = opts.start ?? startMeterSocketServer;
	const counters = new Map<string, EventCounter>();
	const rowsCounters = new Map<string, EventCounter>();
	const servers = new Map<string, MeterSocketServerHandle>();
	let running = new Set<string>();

	function counterFor(accountId: string): EventCounter {
		const existing = counters.get(accountId);
		if (existing) return existing;
		const counter = new EventCounter();
		counters.set(accountId, counter);
		return counter;
	}

	function rowsCounterFor(accountId: string): EventCounter {
		const existing = rowsCounters.get(accountId);
		if (existing) return existing;
		const counter = new EventCounter();
		rowsCounters.set(accountId, counter);
		return counter;
	}

	function policyFor(accountId: string): PerAccountSocketPolicy | undefined {
		const shared = opts.sharedStacks;
		if (!shared) return undefined;
		const subgraphAttribution = shared.subgraphAttributionFor?.(accountId);
		if (subgraphAttribution === "per_account") {
			return {
				attribution: "per_account",
				counterFor,
				limitsFor: (accountIds) => shared.limitsFor(accountIds, true),
				allowRowsByAccount: true,
				rowsCounterFor,
				subgraphLimitsFor: shared.subgraphLimitsFor
					? (accountIds) => shared.subgraphLimitsFor?.(accountIds) ?? {}
					: undefined,
				observeSubgraphAccounts:
					shared.observeSubgraphAccounts ?? shared.observe,
			};
		}
		const attribution = shared.attributionFor(accountId);
		if (!attribution) return undefined;
		return {
			attribution,
			counterFor,
			limitsFor: (accountIds) =>
				shared.limitsFor(accountIds, attribution === "per_account"),
			observe: attribution === "per_account" ? shared.observe : undefined,
		};
	}

	function ensure(accountId: string): EventCounter | undefined {
		if (servers.has(accountId)) return counters.get(accountId);
		const counter = counters.get(accountId) ?? new EventCounter();
		const socketPath = opts.socketPathFor(accountId);
		try {
			rmSync(socketPath, { force: true });
			servers.set(accountId, start(socketPath, counter, policyFor(accountId)));
		} catch (err) {
			logger.warn("workload.meters.socket_start_deferred", {
				accountId,
				error: err instanceof Error ? err.message : String(err),
			});
			return undefined;
		}
		counters.set(accountId, counter);
		return counter;
	}

	function gauge(): { running: number; servers: number } {
		let up = 0;
		for (const accountId of running) if (servers.has(accountId)) up++;
		return { running: running.size, servers: up };
	}

	return {
		counters,
		rowsCounters,
		ensure,
		sync(runningAccountIds) {
			running = new Set(runningAccountIds);
			for (const [accountId, server] of [...servers]) {
				if (running.has(accountId)) continue;
				try {
					server.stop();
				} catch (err) {
					logger.warn("workload.meters.socket_stop_failed", {
						accountId,
						error: err instanceof Error ? err.message : String(err),
					});
				}
				servers.delete(accountId);
				try {
					rmSync(opts.socketPathFor(accountId), { force: true });
				} catch {}
			}
			for (const [accountId, counter] of [...counters]) {
				if (running.has(accountId) || servers.has(accountId)) continue;
				if (counter.peek() === 0) counters.delete(accountId);
			}
			for (const [accountId, counter] of [...rowsCounters]) {
				if (running.has(accountId) || servers.has(accountId)) continue;
				if (counter.peek() === 0) rowsCounters.delete(accountId);
			}
			for (const accountId of running) ensure(accountId);
			const g = gauge();
			if (g.servers !== g.running) {
				logger.warn("workload.meters.socket_gauge_mismatch", g);
			}
		},
		gauge,
		stopAll() {
			// Counters stay: the shutdown flush still drains their last events.
			for (const s of servers.values()) s.stop();
			servers.clear();
		},
	};
}

export interface MemorySample {
	quantity: number;
	observedQuantity: number;
}

/** One tenant's memory sample: RSS summed across its containers, in GiB.
 *  `sampleCgroupBytes` is injected so tests never shell out to `docker
 *  stats`; the real implementation lives in `index.ts` (needs the compose
 *  project name → container list mapping). `quantity` is floored at the
 *  stack's dollar minimum expressed in GB (`stackMemoryFloorGb`), so a
 *  running stack always bills at least that, even idling near 0. Only running
 *  tenants with subgraphs are sampled, so a stopped or webhook-only stack is
 *  never floored. `observedQuantity` carries the raw, unfloored sample for the
 *  credits page's memory chart. Samples go into a `MemoryAccumulator`,
 *  which owns the idempotency key and date of what actually gets flushed. */
export async function sampleMemoryGbHour(
	accountId: string,
	sampleCgroupBytes: (accountId: string) => Promise<number>,
	intervalSeconds: number,
): Promise<MemorySample> {
	const bytes = await sampleCgroupBytes(accountId);
	const rawGb = bytes / 1024 ** 3;
	const gb = Math.max(rawGb, stackMemoryFloorGb());
	return {
		quantity: gb * (intervalSeconds / 3600),
		observedQuantity: rawGb * (intervalSeconds / 3600),
	};
}

/** One tenant's storage sample, in GB-days (one row per calendar day —
 *  the idempotency key already makes repeated same-day samples a no-op
 *  update, so this can run more than once a day without over-billing). */
export async function sampleStorageGbDay(
	accountId: string,
	sampleDatabaseBytes: (accountId: string) => Promise<number | null>,
): Promise<MeterBatchItem | null> {
	const bytes = await sampleDatabaseBytes(accountId);
	if (bytes === null) return null;
	const gb = bytes / 1024 ** 3;
	// Same fix as `sampleMemoryGbHour`: pin `occurredAt` to the sample time,
	// not whenever a retried flush happens to land.
	const now = new Date();
	return {
		accountId,
		unit: "storage.gb_day",
		quantity: gb,
		idempotencyKey: storageIdempotencyKey(accountId, now),
		occurredAt: now.toISOString(),
	};
}

export function eventsMeterItem(
	accountId: string,
	count: number,
	window: MeterWindow,
): MeterBatchItem | undefined {
	if (count <= 0) return undefined;
	return {
		accountId,
		unit: "webhook.event",
		quantity: count,
		idempotencyKey: eventsWindowKey(accountId, window),
		occurredAt: window.end.toISOString(),
	};
}

export function rowsDeliveredMeterItem(
	accountId: string,
	count: number,
	window: MeterWindow,
): MeterBatchItem | undefined {
	if (count <= 0) return undefined;
	return {
		accountId,
		unit: "rows.delivered",
		quantity: count,
		idempotencyKey: rowsDeliveredWindowKey(accountId, window),
		occurredAt: window.end.toISOString(),
	};
}

/** One account key's drained read count for `window`, keyed and dated by it.
 *  The key id is part of the idempotency key: one ledger row per key per
 *  window, so usage is attributable per key. */
export function readsMeterItem(
	accountId: string,
	apiKeyId: string | null,
	count: number,
	window: MeterWindow,
): MeterBatchItem | undefined {
	if (count <= 0) return undefined;
	return {
		accountId,
		unit: "subgraph.read",
		quantity: count,
		...(apiKeyId === null ? {} : { apiKeyId }),
		idempotencyKey: windowKey(
			"read",
			`${accountId}:${apiKeyId ?? "session"}`,
			window,
		),
		occurredAt: window.end.toISOString(),
	};
}

export function drainReadItems(
	counter: ReadCounter | undefined,
	window: MeterWindow,
): MeterBatchItem[] {
	if (!counter) return [];
	const items: MeterBatchItem[] = [];
	for (const { accountId, apiKeyId, count } of counter.drain()) {
		const item = readsMeterItem(accountId, apiKeyId, count, window);
		if (item) items.push(item);
	}
	return items;
}

export interface DockerResult {
	code: number;
	stdout: string;
	stderr: string;
}

export type RunDocker = (args: string[]) => Promise<DockerResult>;

export const spawnDocker: RunDocker = async (args) => {
	const proc = Bun.spawn(["docker", ...args], {
		stdout: "pipe",
		stderr: "pipe",
	});
	const [stdout, stderr, exitCode] = await Promise.all([
		new Response(proc.stdout).text(),
		new Response(proc.stderr).text(),
		proc.exited,
	]);
	return { code: exitCode, stdout, stderr };
};

/** Parse one `docker stats --format {{.MemUsage}}` value, e.g. `"239.3MiB"`
 *  or `"1.2GiB"`, to bytes. Docker's memory display is always binary units
 *  (Ki/Mi/Gi/Ti), confirmed against a live `docker stats` run (step 3's
 *  local two-tenant verify: `"42.45MiB / 15.66GiB"`). Returns 0 for
 *  anything unparseable rather than throwing — a format change upstream
 *  should degrade a sample to zero, not crash the meter loop. */
export function parseMemUsageToBytes(value: string): number {
	const match = value.trim().match(/^([\d.]+)\s*([KMGT]i?B)$/i);
	if (!match) return 0;
	const amount = Number(match[1]);
	const unit = (match[2] ?? "").toUpperCase();
	const multipliers: Record<string, number> = {
		B: 1,
		KB: 1000,
		MB: 1000 ** 2,
		GB: 1000 ** 3,
		TB: 1000 ** 4,
		KIB: 1024,
		MIB: 1024 ** 2,
		GIB: 1024 ** 3,
		TIB: 1024 ** 4,
	};
	const multiplier = multipliers[unit];
	if (!Number.isFinite(amount) || multiplier === undefined) return 0;
	return amount * multiplier;
}

export function parseDockerStatsMemUsageBytes(output: string): number {
	let total = 0;
	for (const line of output.split("\n")) {
		const used = line.split("/")[0]?.trim();
		if (!used) continue;
		total += parseMemUsageToBytes(used);
	}
	return total;
}

/** Real memory sample for one tenant: `docker ps` (by
 *  `com.docker.compose.project=tenant-<acct8>` — the label every compose
 *  container gets automatically) to find its containers, since `docker
 *  stats` itself has no `--filter` flag, then `docker stats --no-stream` on
 *  exactly those. Zero containers (tenant not up, or just destroyed mid-tick)
 *  → 0 bytes, not an error. */
export async function sampleTenantMemoryBytes(
	acct8: string,
	runDocker: RunDocker = spawnDocker,
): Promise<number> {
	const ps = await runDocker([
		"ps",
		"-q",
		"--filter",
		`label=com.docker.compose.project=tenant-${acct8}`,
	]);
	const ids = ps.stdout
		.split("\n")
		.map((s) => s.trim())
		.filter(Boolean);
	if (ids.length === 0) return 0;

	const stats = await runDocker([
		"stats",
		"--no-stream",
		"--format",
		"{{.MemUsage}}",
		...ids,
	]);
	return parseDockerStatsMemUsageBytes(stats.stdout);
}

const TENANT_PROJECT_PREFIX = "tenant-";

function nonEmptyLines(output: string): string[] {
	return output
		.split("\n")
		.map((line) => line.trim())
		.filter(Boolean);
}

function acct8ForContainerId(
	id: string,
	idToAcct8: Map<string, string>,
): string | undefined {
	const exact = idToAcct8.get(id);
	if (exact !== undefined) return exact;
	for (const [known, acct8] of idToAcct8) {
		if (known.startsWith(id) || id.startsWith(known)) return acct8;
	}
	return undefined;
}

export async function sampleAllTenantMemoryBytes(
	runDocker: RunDocker = spawnDocker,
): Promise<Map<string, number>> {
	const ps = await runDocker([
		"ps",
		"--filter",
		"label=com.docker.compose.project",
		"--format",
		'{{.ID}}\t{{.Label "com.docker.compose.project"}}',
	]);
	if (ps.code !== 0) {
		throw new Error(`docker ps exited ${ps.code}: ${ps.stderr.trim()}`);
	}
	const idToAcct8 = new Map<string, string>();
	for (const line of nonEmptyLines(ps.stdout)) {
		const [id, project] = line.split("\t").map((part) => part.trim());
		if (!id || !project?.startsWith(TENANT_PROJECT_PREFIX)) continue;
		const acct8 = project.slice(TENANT_PROJECT_PREFIX.length);
		if (acct8) idToAcct8.set(id, acct8);
	}
	const bytesByAcct8 = new Map<string, number>();
	if (idToAcct8.size === 0) return bytesByAcct8;

	const stats = await runDocker([
		"stats",
		"--no-stream",
		"--format",
		"{{.ID}}\t{{.MemUsage}}",
		...idToAcct8.keys(),
	]);
	if (stats.code !== 0) {
		throw new Error(
			`docker stats exited ${stats.code}: ${stats.stderr.trim()}`,
		);
	}
	for (const line of nonEmptyLines(stats.stdout)) {
		const [id, memUsage] = line.split("\t").map((part) => part.trim());
		if (!id || !memUsage) continue;
		const acct8 = acct8ForContainerId(id, idToAcct8);
		if (acct8 === undefined) continue;
		bytesByAcct8.set(
			acct8,
			(bytesByAcct8.get(acct8) ?? 0) + parseDockerStatsMemUsageBytes(memUsage),
		);
	}
	return bytesByAcct8;
}

export function parsePgDatabaseSizeOutput(output: string): number {
	const n = Number(output.trim());
	return Number.isFinite(n) ? n : 0;
}

/** Real storage sample for one tenant: `pg_database_size` via `docker exec`
 *  into that tenant's own `postgres` container — no network hop, no
 *  credential needed beyond `docker exec` access the provisioner already
 *  has as the container's operator. */
export async function sampleTenantDatabaseBytes(
	acct8: string,
	runDocker: RunDocker = spawnDocker,
): Promise<number | null> {
	const result = await runDocker([
		"exec",
		`tenant-${acct8}-postgres-1`,
		"psql",
		"-U",
		"secondlayer",
		"-d",
		"secondlayer",
		"-tAc",
		"SELECT pg_database_size('secondlayer')",
	]);
	if (result.code !== 0) return null;
	return parsePgDatabaseSizeOutput(result.stdout);
}

/** What keeps a stack worth running: active webhooks plus subgraphs (any
 *  status, since a halted subgraph's data is still served). Read via
 *  `docker exec` into the tenant's own postgres, same as the storage sample.
 *  `null` when the count can't be read: callers must never stop a tenant on
 *  an unreadable count. */
export async function countTenantWorkloads(
	acct8: string,
	runDocker: RunDocker = spawnDocker,
): Promise<number | null> {
	let result: DockerResult;
	try {
		result = await runDocker([
			"exec",
			`tenant-${acct8}-postgres-1`,
			"psql",
			"-U",
			"secondlayer",
			"-d",
			"secondlayer",
			"-tAc",
			"SELECT (SELECT count(*) FROM webhooks WHERE status = 'active') + (SELECT count(*) FROM subgraphs)",
		]);
	} catch {
		return null;
	}
	if (result.code !== 0) return null;
	const text = result.stdout.trim();
	if (!/^\d+$/.test(text)) return null;
	return Number(text);
}

/** Batches `items` at `MAX_METER_BATCH` (`/internal/meters`'s own cap) and
 *  flushes each page; a failed page, or the failed items of a partly-failed
 *  page, are returned so the caller can resend them (unchanged — same
 *  idempotency keys) on a later tick, rather than losing the whole run over
 *  one bad page. Rejected items are logged once and never resent. */
export async function flushAll(
	cfg: MetersClientConfig,
	items: MeterBatchItem[],
	maxBatch: number,
): Promise<MeterBatchItem[]> {
	const failed: MeterBatchItem[] = [];
	for (let i = 0; i < items.length; i += maxBatch) {
		const page = items.slice(i, i + maxBatch);
		try {
			const outcome = await flushMeterBatch(cfg, page);
			for (const { item, error } of outcome.rejected) {
				logger.warn("workload.meters.rejected", {
					idempotencyKey: item.idempotencyKey,
					unit: item.unit,
					error,
				});
			}
			failed.push(...outcome.failed);
		} catch (err) {
			logger.error("workload.meters.flush_failed", {
				count: page.length,
				error: err instanceof Error ? err.message : String(err),
			});
			failed.push(...page);
		}
	}
	return failed;
}

export interface ShutdownFlushState {
	eventCounters: Map<string, EventCounter>;
	rowsCounters?: Map<string, EventCounter>;
	eventWindow: DrainWindow;
	eventPending: MeterBatchItem[];
	memory: MemoryAccumulator;
	memoryPending: MeterBatchItem[];
	storagePending: MeterBatchItem[];
	readCounter?: ReadCounter;
}

export function collectShutdownFlushItems(
	state: ShutdownFlushState,
	now: Date = new Date(),
): MeterBatchItem[] {
	const items: MeterBatchItem[] = [
		...state.eventPending,
		...state.memoryPending,
		...state.storagePending,
	];

	const eventWindow = state.eventWindow.roll(now);
	for (const [accountId, counter] of state.eventCounters) {
		const item = eventsMeterItem(accountId, counter.drain(), eventWindow);
		if (item) items.push(item);
	}
	if (state.rowsCounters) {
		for (const [accountId, counter] of state.rowsCounters) {
			const item = rowsDeliveredMeterItem(
				accountId,
				counter.drain(),
				eventWindow,
			);
			if (item) items.push(item);
		}
	}
	items.push(...drainReadItems(state.readCounter, eventWindow));
	items.push(...state.memory.drain(now));

	return items;
}

export function logDroppedMeters(
	reason: string,
	dropped: MeterBatchItem[],
): void {
	if (dropped.length === 0) return;
	const byUnit: Record<string, number> = {};
	const byAccount = new Map<string, number>();
	for (const item of dropped) {
		byUnit[item.unit] = (byUnit[item.unit] ?? 0) + item.quantity;
		const k = `${item.accountId}:${item.unit}`;
		byAccount.set(k, (byAccount.get(k) ?? 0) + item.quantity);
	}
	const top = [...byAccount.entries()].sort((a, b) => b[1] - a[1]).slice(0, 50);
	logger.error("meter.dropped", {
		reason,
		count: dropped.length,
		byUnit,
		byAccount: Object.fromEntries(top),
	});
}

/**
 * Flushes shutdown items bounded by `timeoutMs` — a hung flush (e.g. a dead
 * app-server) must never delay process exit past the deadline. Pages that
 * fail outright are logged as dropped; on a timeout whatever hadn't landed
 * is lost this restart, and the timeout is logged.
 */
export async function flushOnShutdown(
	cfg: MetersClientConfig,
	items: MeterBatchItem[],
	maxBatch: number,
	timeoutMs: number,
): Promise<void> {
	if (items.length === 0) return;
	let timedOut = false;
	await Promise.race([
		flushAll(cfg, items, maxBatch).then((failed) => {
			logDroppedMeters("shutdown_flush_failed", failed);
		}),
		new Promise<void>((resolve) =>
			setTimeout(() => {
				timedOut = true;
				resolve();
			}, timeoutMs),
		),
	]);
	if (timedOut) {
		logger.error("meter.shutdown_flush_timeout", { count: items.length });
	}
}

/** Default cap for a caller's retry buffer (see `mergePending`) — generous
 *  enough to ride out a long app-server deploy without ever growing memory
 *  unbounded. */
export const DEFAULT_PENDING_CAP = 10_000;

/**
 * Combines a caller's unsent `pending` items (returned by a previous
 * `flushAll` failure) ahead of freshly-sampled `fresh` ones, then caps the
 * result at `cap` by dropping the OLDEST items — never the newest, and never
 * rebuilding an item, so a retried item keeps its original idempotency key
 * across ticks. Dropped items are returned so the caller can log them
 * (`logDroppedMeters`).
 */
export function mergePending(
	pending: MeterBatchItem[],
	fresh: MeterBatchItem[],
	cap: number = DEFAULT_PENDING_CAP,
): {
	items: MeterBatchItem[];
	droppedCount: number;
	dropped: MeterBatchItem[];
} {
	const merged = [...pending, ...fresh];
	if (merged.length <= cap) {
		return { items: merged, droppedCount: 0, dropped: [] };
	}
	const droppedCount = merged.length - cap;
	return {
		items: merged.slice(droppedCount),
		droppedCount,
		dropped: merged.slice(0, droppedCount),
	};
}
