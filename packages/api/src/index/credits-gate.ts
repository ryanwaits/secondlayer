import { VM_EVENT_TYPES } from "@secondlayer/shared";
import { RateLimitError } from "@secondlayer/shared/errors";
import type { Context, MiddlewareHandler } from "hono";
import {
	GHOST_READS_BUSY_MESSAGE,
	assertMeterableTenant,
	beginGhostRead,
	cappedKeyOf,
	meterRowsDelivered,
	prepareMeteredRead,
} from "../lib/read-credits.ts";
import type { IndexEnv } from "./auth.ts";

export { MIN_CREDITED_USD_MICROS } from "../lib/read-credits.ts";

/**
 * Index reads that deliver no metered rows: block headers, point-gets, the
 * canonical map, PoX cycles, the sBTC summary, proofs and print schemas are
 * reference data. They are never metered, so an exhausted allowance must not
 * refuse them. Matched on the path's tail so the mount prefix doesn't matter;
 * every other route keeps the pre-check.
 */
export const UNMETERED_ROUTES: readonly RegExp[] = [
	/\/blocks(\/[^/]+)?\/?$/,
	/\/canonical\/?$/,
	/\/transactions\/[^/]+(\/proof)?\/?$/,
	/\/pox\/cycles(\/[^/]+)?\/?$/,
	/\/sbtc\/summary\/?$/,
	/\/sbtc\/(withdrawals|deposits)\/[^/]+\/?$/,
	/\/runes\/(?!activity\/?$|balances\/?$)[^/]+\/?$/,
	/\/mempool\/[^/]+\/?$/,
	/\/contracts\/[^/]+\/print-schema\/?$/,
];

export function isUnmeteredRead(path: string): boolean {
	return UNMETERED_ROUTES.some((route) => route.test(path));
}

/**
 * Credits gate (Index): pre-check, then debit. A keyed account whose monthly
 * `rows.delivered` allowance is used up AND whose balance is short refuses
 * the read here with 402 `insufficient_credits`, before anything is served —
 * without this, deleting the old free-height window would make a $0-balance
 * key an unmetered feed of all history (every read served free, only
 * recorded as `debited: false`). An account still under the allowance, or
 * with enough balance, is served; a free-tier account with a topped-up
 * balance also goes unthrottled (sets `credited` for the rate limiter).
 */
export function indexCreditsGate(): MiddlewareHandler<IndexEnv> {
	return async (c, next) => {
		const tenant = c.get("indexTenant");
		assertMeterableTenant(tenant);
		const metered = !isUnmeteredRead(c.req.path);
		// A ghost's slot is held until the read is metered, so the row cap
		// below is checked against every read already served.
		const slot = metered
			? await beginGhostRead(tenant?.account_id, tenant?.tier)
			: { release: async () => {} };
		if (slot === "busy") {
			c.header("Retry-After", "1");
			throw new RateLimitError(GHOST_READS_BUSY_MESSAGE);
		}
		try {
			const { refusal, credited } = await prepareMeteredRead(
				tenant?.account_id,
				tenant?.tier,
				{ metered, key: cappedKeyOf(tenant) },
			);
			if (refusal) return c.json(refusal, 402);
			if (credited) c.set("credited", credited);
			return await next();
		} finally {
			await slot.release();
		}
	};
}

const STATE_WRITES_ROUTE =
	/\/(state(-writes)?|principals\/[^/]+\/contracts)\/?$/;
const EVENTS_ROUTE = /\/events\/?$/;

export function resolveIndexLedgerSource(
	path: string,
	eventType: string | null,
): string {
	if (STATE_WRITES_ROUTE.test(path)) return "index:state_writes";
	if (
		EVENTS_ROUTE.test(path) &&
		eventType !== null &&
		(VM_EVENT_TYPES as readonly string[]).includes(eventType)
	) {
		return "index:vm_events";
	}
	return "index";
}

/** Post-read meter for a keyed caller: no-op for anon and for the
 *  `internal` tier, including an account-bound first-party key (a hosted
 *  webhook evaluator's reads are ours, billed per webhook event instead). Meters every row, live or history; the monthly allowance
 *  and any debit happen inside `meter()`. The pre-check above already
 *  refused a read that couldn't start; this can only make an
 *  allowance-straddling read's overflow visible (`debited: false`) if the
 *  balance runs short mid-page. */
export async function debitCreditedRead(
	c: Context<IndexEnv>,
	rows: readonly unknown[],
): Promise<void> {
	const tenant = c.get("indexTenant");
	if (!tenant?.account_id || tenant.tier === "internal") return;
	if (isUnmeteredRead(c.req.path)) return;
	const accountId = tenant.account_id;
	const query = new URL(c.req.url).searchParams;
	await meterRowsDelivered(
		accountId,
		rows.length,
		resolveIndexLedgerSource(
			c.req.path,
			query.get("event_type") ?? query.get("types"),
		),
		tenant.api_key_id ?? null,
	);
}
