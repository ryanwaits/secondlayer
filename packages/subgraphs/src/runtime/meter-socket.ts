import { logger } from "@secondlayer/shared";
import { getTargetDb } from "@secondlayer/shared/db";
import { isSharedWebhookStack } from "@secondlayer/shared/mode";
import {
	type AccountDeliveryLimit,
	type AccountGate,
	accountGate,
} from "./account-gate.ts";

const FLUSH_INTERVAL_MS = 60_000;

let pending = 0;
const pendingByAccount = new Map<string, number>();
let flushTimer: ReturnType<typeof setInterval> | undefined;

/** Socket path this process pushes to, or `undefined` when the meter is
 *  off (self-host, or hosted before this env is wired). Read once at
 *  `startMeterSocketReporter()` time, not per-call, so a mid-process env
 *  mutation (tests) can't half-apply. */
function socketPath(env: NodeJS.ProcessEnv = process.env): string | undefined {
	const path = env.WEBHOOK_METER_SOCKET?.trim();
	return path && path.length > 0 ? path : undefined;
}

/** Count one delivered event for the webhook's account (never a retry — call
 *  this only from the path that already excludes retries, `emitter.ts`'s
 *  `settleDelivered`). On a shared stack the count is kept per account; on
 *  an account's own stack the account is the stack's. A no-op with zero
 *  overhead when the meter is off. */
export function recordDelivery(accountId = ""): void {
	if (!socketPath()) return;
	if (isSharedWebhookStack()) {
		pendingByAccount.set(accountId, (pendingByAccount.get(accountId) ?? 0) + 1);
		return;
	}
	pending += 1;
}

let flushing = false;

/** Pushes the pending count. It leaves `pending` only once the provisioner
 *  accepted it, so a push that fails (socket not up yet, workload restarting)
 *  is retried on the next flush instead of dropping the events. Events
 *  recorded while a push is in flight stay in `pending` for the next one. */
async function flushStackCount(path: string): Promise<void> {
	const count = pending;
	if (count === 0) return;
	const res = await fetch("http://localhost/", {
		method: "POST",
		body: JSON.stringify({ delivered_events: count }),
		unix: path,
	});
	if (res.ok) {
		pending -= count;
	} else {
		logger.warn("webhook.meter_socket.push_rejected", {
			status: res.status,
			count,
		});
	}
}

/** Lists the accounts with an active webhook on this stack. */
export type ListActiveAccounts = () => Promise<string[]>;

async function listActiveAccounts(): Promise<string[]> {
	const rows = await getTargetDb()
		.selectFrom("webhooks")
		.select("account_id")
		.distinct()
		.where("status", "=", "active")
		.execute();
	return rows.map((row) => row.account_id);
}

function isLimit(value: unknown): value is AccountDeliveryLimit {
	const limit = value as Partial<AccountDeliveryLimit> | null;
	return (
		typeof limit?.held === "boolean" &&
		typeof limit.inFlight === "number" &&
		typeof limit.perSecond === "number" &&
		limit.inFlight > 0 &&
		limit.perSecond > 0
	);
}

function parseLimits(raw: unknown): Record<string, AccountDeliveryLimit> {
	const limits: Record<string, AccountDeliveryLimit> = {};
	if (typeof raw !== "object" || raw === null) return limits;
	for (const [accountId, value] of Object.entries(raw)) {
		const wire = value as {
			held?: unknown;
			in_flight?: unknown;
			per_second?: unknown;
		} | null;
		const limit = {
			held: wire?.held,
			inFlight: wire?.in_flight,
			perSecond: wire?.per_second,
		};
		if (isLimit(limit)) limits[accountId] = limit;
	}
	return limits;
}

/** Pushes per-account counts plus every active account, and takes back each
 *  account's delivery limits. Counts leave `pendingByAccount` only once the
 *  host acknowledged per-account attribution: a host that predates it answers
 *  a bare `ok`, and the counts wait for one that does. */
async function flushByAccount(
	path: string,
	listAccounts: ListActiveAccounts,
	gate: AccountGate,
): Promise<void> {
	const snapshot = new Map(pendingByAccount);
	const accountIds = [
		...new Set([...(await listAccounts()), ...snapshot.keys()]),
	];
	const res = await fetch("http://localhost/", {
		method: "POST",
		body: JSON.stringify({
			delivered_events_by_account: Object.fromEntries(snapshot),
			account_ids: accountIds,
		}),
		unix: path,
	});
	const body = (await res.json().catch(() => null)) as {
		accepted?: unknown;
		accounts?: unknown;
	} | null;
	if (!res.ok || body?.accepted !== "by_account") {
		logger.warn("webhook.meter_socket.by_account_unacknowledged", {
			status: res.status,
			accounts: snapshot.size,
		});
		return;
	}
	for (const [accountId, count] of snapshot) {
		const left = (pendingByAccount.get(accountId) ?? 0) - count;
		if (left > 0) pendingByAccount.set(accountId, left);
		else pendingByAccount.delete(accountId);
	}
	gate.setLimits(parseLimits(body.accounts));
}

async function flush(
	path: string,
	listAccounts: ListActiveAccounts,
	gate: AccountGate,
): Promise<void> {
	if (flushing) return;
	flushing = true;
	try {
		if (isSharedWebhookStack()) {
			await flushByAccount(path, listAccounts, gate);
		} else {
			await flushStackCount(path);
		}
	} catch (err) {
		// The provisioner's socket may not be listening yet (mid-provision) or
		// briefly restarting — never fatal to webhook delivery, which is this
		// process's actual job.
		logger.warn("webhook.meter_socket.push_failed", {
			error: err instanceof Error ? err.message : String(err),
			count: pending,
		});
	} finally {
		flushing = false;
	}
}

/** Starts the 60s flush loop when `WEBHOOK_METER_SOCKET` is set; a no-op
 *  (returns a no-op stop function) otherwise. A shared stack also pushes once
 *  at start, so its account limits arrive before the first minute is up.
 *  Idempotent — a second call while already running clears the previous
 *  interval first. */
export function startMeterSocketReporter(
	listAccounts: ListActiveAccounts = listActiveAccounts,
): () => void {
	const path = socketPath();
	if (!path) return () => {};

	if (flushTimer) clearInterval(flushTimer);
	if (isSharedWebhookStack()) {
		flush(path, listAccounts, accountGate).catch(() => {});
	}
	flushTimer = setInterval(() => {
		flush(path, listAccounts, accountGate).catch(() => {});
	}, FLUSH_INTERVAL_MS);

	return () => {
		if (flushTimer) {
			clearInterval(flushTimer);
			flushTimer = undefined;
		}
	};
}

/** Test-only: reset the module-level counters between test files. */
export function resetMeterSocketCounterForTests(): void {
	pending = 0;
	pendingByAccount.clear();
	flushing = false;
}

/** Test-only: run one flush against `path` now. */
export function flushMeterSocketForTests(
	path: string,
	listAccounts: ListActiveAccounts = async () => [],
	gate: AccountGate = accountGate,
): Promise<void> {
	return flush(path, listAccounts, gate);
}

/** Test-only: read the current unflushed count. */
export function pendingCountForTests(): number {
	return pending;
}

/** Test-only: read the current unflushed per-account counts. */
export function pendingByAccountForTests(): Record<string, number> {
	return Object.fromEntries(pendingByAccount);
}
