/**
 * Runway/level math mirrors `apps/web/src/lib/usage.ts` exactly (Design's
 * Definitions) via the shared `@secondlayer/platform/billing/runway`
 * helpers, so the email and the credits page never disagree.
 */

import { balanceLevel, runwayDays } from "@secondlayer/platform/billing/runway";
import {
	type BalanceAlertMark,
	claimBalanceAlert,
	clearSentBalanceAlerts,
	getBalanceAlerts,
	releaseBalanceAlert,
	upsertBalanceAlerts,
} from "@secondlayer/platform/db/queries/account-balance-alerts";
import { getCredits } from "@secondlayer/platform/db/queries/account-credits";
import {
	accountsToCheckForBalanceAlerts,
	burnRateUsdMicros,
	hostedStackSnapshot,
	spendByUnit,
} from "@secondlayer/platform/db/queries/usage-ledger";
import { getErrorMessage, logger } from "@secondlayer/shared";
import { getDb } from "@secondlayer/shared/db";
import {
	type EmailStatus,
	renderEmail,
	sendEmail,
} from "@secondlayer/shared/email";
import { getInstanceMode } from "@secondlayer/shared/mode";
import { claimThenSend } from "./claim-then-send.ts";
import { scheduleCron } from "./cron-schedule.ts";

const INTERVAL_MS = 60 * 60 * 1000;

const DASHBOARD_LINK = "https://secondlayer.tools/account/credits";
const SPIKE_CAP_LINK = `${DASHBOARD_LINK}#cap`;

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const BASELINE_HOURS = 168n;
const SPIKE_FLOOR_USD_MICROS = 1_000_000n;
const SPIKE_MULTIPLE = 10n;

export function startBalanceAlertCron(): () => void {
	if (getInstanceMode() !== "platform") {
		logger.info("Balance alert cron skipped (not platform mode)");
		return () => {};
	}

	const tick = async () => {
		try {
			await checkAllBalances();
		} catch (err) {
			logger.error("Balance alert cron error", {
				error: getErrorMessage(err),
			});
		}
	};

	// 10-minute offset, same as the spend-cap cron: gives compute/storage
	// metering a moment to settle after a fresh deploy.
	return scheduleCron(tick, 10 * 60_000, INTERVAL_MS);
}

interface AccountRow {
	id: string;
	email: string | null;
}

export type BalanceAlertDeps = { sendEmail?: typeof sendEmail };

export async function checkAllBalances(
	now: Date = new Date(),
	deps: BalanceAlertDeps = {},
): Promise<void> {
	const db = getDb();
	const accountIds = await accountsToCheckForBalanceAlerts(db, now);
	if (accountIds.length === 0) return;

	const rows = await db
		.selectFrom("accounts")
		.select(["id", "email"])
		.where("id", "in", accountIds)
		.execute();

	for (const row of rows) {
		try {
			await checkOneBalance(row, now, deps);
		} catch (err) {
			logger.warn("Failed to check balance alert for account", {
				accountId: row.id,
				error: getErrorMessage(err),
			});
		}
		try {
			await checkSpendSpike(row, now, deps);
		} catch (err) {
			logger.warn("Failed to check spend spike for account", {
				accountId: row.id,
				error: getErrorMessage(err),
			});
		}
	}
}

export async function checkOneBalance(
	row: AccountRow,
	now: Date = new Date(),
	deps: BalanceAlertDeps = {},
): Promise<void> {
	const db = getDb();
	const [balance, rateDayUsdMicros, service, alerts] = await Promise.all([
		getCredits(db, row.id),
		burnRateUsdMicros(db, row.id, now),
		hostedStackSnapshot(db, row.id, now),
		getBalanceAlerts(db, row.id),
	]);

	const runway = runwayDays(balance, rateDayUsdMicros);
	const level = balanceLevel({
		serviceState: service.state,
		balanceUsdMicros: balance,
		runwayDays: runway,
	});

	const notify7d = alerts?.notify_7d ?? true;
	const notify2d = alerts?.notify_2d ?? true;
	const hasSentMark = Boolean(
		alerts?.sent_7d_at || alerts?.sent_2d_at || alerts?.sent_stopped_at,
	);

	// Re-arm: a top-up pushed runway back over 7 days. Clear every debounce
	// mark so the next crossing alerts again, and skip sending this tick —
	// there's nothing to warn about right now.
	if (runway > 7 && hasSentMark) {
		await clearSentBalanceAlerts(db, row.id);
		return;
	}

	const ctx = { now, runway, rateDayUsdMicros, balance };

	const alert = (mark: BalanceAlertMark, kind: "low" | "crit" | "stopped") =>
		claimThenSend({
			claim: () => claimBalanceAlert(db, row.id, mark, now),
			send: () => sendBalanceAlert(row, kind, ctx, deps.sendEmail ?? sendEmail),
			release: () => releaseBalanceAlert(db, row.id, mark, now),
		});

	if (level === "stopped" && notify2d && !alerts?.sent_stopped_at) {
		await alert("sent_stopped_at", "stopped");
		return;
	}
	if (level === "crit" && notify2d && !alerts?.sent_2d_at) {
		await alert("sent_2d_at", "crit");
		return;
	}
	if (level === "low" && notify7d && !alerts?.sent_7d_at) {
		await alert("sent_7d_at", "low");
	}
}

export function isSpendSpike(
	lastHourUsdMicros: bigint,
	baselineHourlyUsdMicros: bigint,
): boolean {
	return (
		lastHourUsdMicros >= SPIKE_FLOOR_USD_MICROS &&
		lastHourUsdMicros >= SPIKE_MULTIPLE * baselineHourlyUsdMicros
	);
}

function sumValues(map: Map<string, bigint>): bigint {
	let total = 0n;
	for (const value of map.values()) total += value;
	return total;
}

export async function checkSpendSpike(
	row: AccountRow,
	now: Date = new Date(),
	deps: BalanceAlertDeps = {},
): Promise<void> {
	const db = getDb();
	const hourAgo = new Date(now.getTime() - HOUR_MS);
	const baselineFrom = new Date(now.getTime() - 7 * DAY_MS - HOUR_MS);
	const [lastHour, baseline, alerts] = await Promise.all([
		spendByUnit(db, row.id, hourAgo, now),
		spendByUnit(db, row.id, baselineFrom, hourAgo),
		getBalanceAlerts(db, row.id),
	]);
	const lastHourUsdMicros = sumValues(lastHour);
	const baselineHourlyUsdMicros = sumValues(baseline) / BASELINE_HOURS;

	if (!isSpendSpike(lastHourUsdMicros, baselineHourlyUsdMicros)) {
		const sentAt = alerts?.sent_spike_at;
		if (sentAt && now.getTime() - sentAt.getTime() > DAY_MS) {
			await upsertBalanceAlerts(db, row.id, { sent_spike_at: null });
		}
		return;
	}

	let topUnit = "";
	let topUsdMicros = 0n;
	for (const [unit, total] of lastHour) {
		if (total > topUsdMicros) {
			topUnit = unit;
			topUsdMicros = total;
		}
	}

	logger.warn("Account spend spiked", {
		event: "usage_spike",
		accountId: row.id,
		lastHourUsdMicros: lastHourUsdMicros.toString(),
		baselineHourlyUsdMicros: baselineHourlyUsdMicros.toString(),
		topUnit,
	});

	if (alerts?.sent_spike_at) return;

	await claimThenSend({
		claim: () => claimBalanceAlert(db, row.id, "sent_spike_at", now),
		send: () =>
			sendSpikeAlert(
				row,
				{ lastHourUsdMicros, baselineHourlyUsdMicros, topUnit, topUsdMicros },
				deps.sendEmail ?? sendEmail,
			),
		release: () => releaseBalanceAlert(db, row.id, "sent_spike_at", now),
	});
}

const UNIT_LABELS: Record<string, string> = {
	"webhook.event": "webhook events",
	"rows.delivered": "rows read",
	"subgraph.read": "subgraph reads",
	"memory.gb_hour": "stack memory",
	"storage.gb_day": "stack storage",
};

function unitLabel(unit: string): string {
	return UNIT_LABELS[unit] ?? unit;
}

async function sendSpikeAlert(
	account: AccountRow,
	ctx: {
		lastHourUsdMicros: bigint;
		baselineHourlyUsdMicros: bigint;
		topUnit: string;
		topUsdMicros: bigint;
	},
	send: typeof sendEmail,
): Promise<void> {
	if (!account.email) return;

	const subject = "Spending jumped in the last hour";
	const last = formatUsd(ctx.lastHourUsdMicros);
	const preheader =
		ctx.baselineHourlyUsdMicros > 0n
			? `${last} in the last hour, about ${Math.round(
					Number(ctx.lastHourUsdMicros) / Number(ctx.baselineHourlyUsdMicros),
				)}× your usual hour.`
			: `${last} in the last hour.`;

	const { html, text } = renderEmail({
		heading: subject,
		preheader,
		paragraphs: [
			`Most of it is ${unitLabel(ctx.topUnit)}. If you didn't expect this, check your webhook filters, or set a monthly spend cap so charges stop at a limit you choose.`,
		],
		facts: [
			{ label: "Last hour", value: last },
			{ label: "Usual hour", value: formatUsd(ctx.baselineHourlyUsdMicros) },
			{
				label: "Top meter",
				value: `${unitLabel(ctx.topUnit)}, ${formatUsd(ctx.topUsdMicros)}`,
			},
		],
		figure: "credits",
		status: { tone: "alarm", text: "Spending spike" },
		cta: { label: "Set a spend cap", url: SPIKE_CAP_LINK },
		footnote:
			"You get this when an hour's spend passes $1 and 10 times your usual hour.",
	});

	await send({ to: account.email, subject, html, text });
}

function formatUsdPerDay(usdMicros: bigint): string {
	return `$${(Number(usdMicros) / 1_000_000).toFixed(2)}/day`;
}

function formatUsd(usdMicros: bigint): string {
	return `$${(Number(usdMicros) / 1_000_000).toFixed(2)}`;
}

function runsOutDate(now: Date, runway: number): string {
	const at = new Date(
		Date.UTC(
			now.getUTCFullYear(),
			now.getUTCMonth(),
			now.getUTCDate() + Math.floor(runway),
		),
	);
	return at.toLocaleDateString("en-US", {
		month: "short",
		day: "numeric",
		timeZone: "UTC",
	});
}

function stoppedAtLabel(now: Date): string {
	const date = now.toLocaleDateString("en-US", {
		month: "short",
		day: "numeric",
		timeZone: "UTC",
	});
	const time = now.toLocaleTimeString("en-US", {
		hour: "2-digit",
		minute: "2-digit",
		hour12: false,
		timeZone: "UTC",
	});
	return `${date} ${time} UTC`;
}

async function sendBalanceAlert(
	account: AccountRow,
	kind: "low" | "crit" | "stopped",
	ctx: {
		now: Date;
		runway: number;
		rateDayUsdMicros: bigint;
		balance: bigint;
	},
	send: typeof sendEmail,
): Promise<void> {
	if (!account.email) return;

	let subject: string;
	let preheader: string;
	let paragraphs: string[];
	let facts: { label: string; value: string }[];
	let status: EmailStatus;

	if (kind === "stopped") {
		const stoppedAt = stoppedAtLabel(ctx.now);
		subject = "Your hosted stack stopped";
		preheader = "Balance reached $0. Events are held, nothing is lost.";
		paragraphs = [
			"Your balance reached $0. Webhook events are held and go out after you add credits. Subgraphs pick up where they left off.",
			"Everything restarts within 5 minutes of a top-up.",
		];
		facts = [
			{ label: "Balance", value: "$0.00" },
			{ label: "Stopped at", value: stoppedAt },
		];
		status = { tone: "alarm", text: "Stopped" };
	} else {
		const days = Math.floor(ctx.runway);
		const balance = formatUsd(ctx.balance);
		const rate = formatUsdPerDay(ctx.rateDayUsdMicros);
		const runsOut = runsOutDate(ctx.now, ctx.runway);
		subject =
			kind === "low"
				? `About ${days} days of credit left`
				: "Under 2 days of credit left";
		preheader = `${balance} left at ${rate}. Runs out around ${runsOut}.`;
		paragraphs = [
			"Your hosted stack stops at $0. Webhooks hold events instead of delivering, and subgraphs pause indexing, until you add credits.",
		];
		facts = [
			{ label: "Balance", value: balance },
			{ label: "Spending", value: rate },
			{ label: "Runs out around", value: runsOut },
		];
		if (kind === "crit" && ctx.runway < 1) {
			const hours = Math.max(1, Math.round(ctx.runway * 24));
			facts.push({ label: "Runs out in about", value: `${hours} hours` });
		}
		status = {
			tone: "neutral",
			text: kind === "low" ? "Low balance" : "Critical balance",
		};
	}

	const { html, text } = renderEmail({
		heading: subject,
		preheader,
		paragraphs,
		facts,
		figure: "credits",
		status,
		cta: { label: "Add credits", url: DASHBOARD_LINK },
		footnote:
			"You get this because balance alerts are on. Turn them off on your credits page.",
	});

	await send({ to: account.email, subject, html, text });
}
