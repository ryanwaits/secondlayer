import { logger } from "@secondlayer/shared/logger";
import { type Context, Hono } from "hono";
import { ipRateLimit } from "../auth/ip-rate-limit.ts";
import { getBitcoinTip } from "../bitcoin/db.ts";
import { etag, matchesIfNoneMatch } from "../http/cache.ts";
import {
	type Pox5Cycle,
	type Pox5CycleSigner,
	getPoxCyclesResponse,
	readPoxCycle,
	readTipBurnHeight,
} from "../index/pox-cycles.ts";
import {
	type PrintSchemaCache,
	type PrintSchemaReader,
	getPrintSchemaResponse,
	isEmptySchema,
	parsePrintSchemaContractId,
} from "../index/print-schema.ts";
import { type RuneEntry, readRunes } from "../index/runes.ts";
import {
	type SbtcSummaryResponse,
	getSbtcSummaryResponse,
} from "../index/sbtc-peg.ts";
import { type IndexTip, getIndexTip } from "../index/tip.ts";
import { createMemoizedReader } from "../lib/memoized-reader.ts";
import { validateQueryParams } from "../middleware/validation.ts";

/**
 * Aggregates only, never a filterable list of rows: the sBTC scoreboard, the
 * PoX-5 current and next cycle plus the current cycle's signers (tens of rows
 * from the materialized rollup), and the ten most-minted runes. The pages are public and indexed, so request
 * volume must never reach the database: each payload is read at most once per
 * `ttlMs` per process, concurrent requests share one read, and a failed read
 * is not cached.
 */
export type PublicDataTip = Pick<IndexTip, "block_height" | "lag_seconds">;

export type PublicSbtcData = {
	summary: SbtcSummaryResponse["summary"];
	tip: PublicDataTip;
	generated_at: string;
};

export type PublicPoxData = {
	current: Pox5Cycle | null;
	next: Pox5Cycle | null;
	signers: Pox5CycleSigner[];
	tip: PublicDataTip;
	generated_at: string;
};

/** The catalog fields the Runes page reads; the rest stay behind a key. */
export type PublicRune = Pick<
	RuneEntry,
	"id" | "spaced_name" | "symbol" | "mints" | "supply" | "divisibility"
>;

export type PublicRunesData = {
	most_minted: PublicRune[];
	tip: { block_height: number };
	generated_at: string;
};

export type PublicDataOptions = {
	readSbtc?: () => Promise<PublicSbtcData>;
	readPox?: () => Promise<PublicPoxData>;
	readRunes?: () => Promise<PublicRunesData>;
	readPrintSchema?: PrintSchemaReader;
	printSchemaCache?: PrintSchemaCache;
	getTip?: () => Promise<IndexTip>;
	now?: () => number;
	ttlMs?: number;
	staleMs?: number;
};

const TTL_MS = 60_000;
const STALE_MS = 10 * 60_000;
const WAIT_MS = 10_000;

export { createMemoizedReader } from "../lib/memoized-reader.ts";

function publicTip(tip: IndexTip): PublicDataTip {
	return { block_height: tip.block_height, lag_seconds: tip.lag_seconds };
}

async function readSbtcData(): Promise<PublicSbtcData> {
	const tip = await getIndexTip();
	const { summary } = await getSbtcSummaryResponse({ tip });
	return {
		summary,
		tip: publicTip(tip),
		generated_at: new Date().toISOString(),
	};
}

function byDelegationDesc(a: Pox5CycleSigner, b: Pox5CycleSigner): number {
	const diff = BigInt(b.delegated_ustx) - BigInt(a.delegated_ustx);
	if (diff !== 0n) return diff > 0n ? 1 : -1;
	return a.signer.localeCompare(b.signer);
}

async function readPoxData(): Promise<PublicPoxData> {
	const tip = await getIndexTip();
	const tipBurnHeight = await readTipBurnHeight(tip);
	// No cursor: the list starts at the next cycle, so limit 2 is next + current.
	const { cycles } = await getPoxCyclesResponse({
		query: new URLSearchParams({ limit: "2" }),
		tip,
		tipBurnHeight,
	});
	const current = cycles.find((cycle) => cycle.is_current) ?? null;
	const next = current
		? (cycles.find((c) => c.reward_cycle === current.reward_cycle + 1) ?? null)
		: null;
	const detail = current ? await readPoxCycle(current.reward_cycle) : null;
	return {
		current,
		next,
		signers: [...(detail?.signers ?? [])].sort(byDelegationDesc),
		tip: publicTip(tip),
		generated_at: new Date().toISOString(),
	};
}

const MOST_MINTED_LIMIT = 10;

async function readRunesData(): Promise<PublicRunesData> {
	const [tip, { runes }] = await Promise.all([
		getBitcoinTip(),
		readRunes({ sort: "mints", limit: MOST_MINTED_LIMIT }),
	]);
	// A bitcoin database that was never migrated reads as height 0: not data.
	if (tip.block_height === 0) throw new Error("runes not indexed");
	return {
		most_minted: runes.map(
			({ id, spaced_name, symbol, mints, supply, divisibility }) => ({
				id,
				spaced_name,
				symbol,
				mints,
				supply,
				divisibility,
			}),
		),
		tip: { block_height: tip.block_height },
		generated_at: new Date().toISOString(),
	};
}

export function createPublicDataRouter(opts: PublicDataOptions = {}) {
	const app = new Hono();
	const memoFor = (route: string) => ({
		now: opts.now,
		ttlMs: opts.ttlMs ?? TTL_MS,
		staleMs: opts.staleMs ?? STALE_MS,
		waitMs: WAIT_MS,
		onError: (error: unknown) =>
			logger.warn("public_data.read_failed", { route, error: String(error) }),
	});
	const sbtc = createMemoizedReader(
		opts.readSbtc ?? readSbtcData,
		memoFor("sbtc"),
	);
	const pox = createMemoizedReader(opts.readPox ?? readPoxData, memoFor("pox"));
	const runes = createMemoizedReader(
		opts.readRunes ?? readRunesData,
		memoFor("runes"),
	);

	const serve = (read: () => Promise<unknown>) => async (c: Context) => {
		const body = await read();
		if (!body) {
			c.header("Cache-Control", "no-store");
			return c.json({ error: "unavailable" }, 503);
		}
		c.header("Cache-Control", "public, max-age=60, s-maxage=60");
		return c.json(body);
	};

	app.get("/public/data/sbtc", serve(sbtc));
	app.get("/public/data/pox", serve(pox));
	app.get("/public/data/runes", serve(runes));
	app.get(
		"/public/contracts/:contract_id/print-schema",
		ipRateLimit(60, "public-print-schema"),
		async (c) => {
			validateQueryParams(new URL(c.req.url).searchParams, []);
			const contractId = parsePrintSchemaContractId(c.req.param("contract_id"));
			const tip = await (opts.getTip ?? getIndexTip)();
			const response = await getPrintSchemaResponse({
				contractId,
				tip,
				read: opts.readPrintSchema,
				cache: opts.printSchemaCache,
			});
			c.header(
				"Cache-Control",
				isEmptySchema(response) ? "no-store" : "public, max-age=300",
			);
			const { tip: _tip, ...stableSlice } = response;
			const tag = etag(JSON.stringify(stableSlice));
			c.header("ETag", tag);
			if (matchesIfNoneMatch(c.req.header("If-None-Match"), tag)) {
				return c.body(null, 304);
			}
			return c.json(response);
		},
	);
	return app;
}

export default createPublicDataRouter();
