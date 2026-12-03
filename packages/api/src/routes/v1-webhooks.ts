import { getSourceDb } from "@secondlayer/shared/db";
import { ValidationError } from "@secondlayer/shared/errors";
import { isPlatformMode } from "@secondlayer/shared/mode";
import {
	type ChainTrigger,
	SIMULATE_DEFAULT_LIMIT,
	SIMULATE_MAX_BLOCKS,
	type SimulateWebhookRequest,
	SimulateWebhookRequestSchema,
	type SimulateWebhookResult,
} from "@secondlayer/shared/schemas/webhooks";
import {
	SIMULATE_UNSUPPORTED_TRIGGERS,
	type SimulateSources,
	databaseSimulateSources,
	simulateTriggers,
} from "@secondlayer/subgraphs/runtime/simulate";
import { type Context, Hono } from "hono";
import {
	DEFAULT_INDEX_TOKEN_STORE,
	type IndexEnv,
	type IndexTokenStore,
	indexBearerAuth,
} from "../index/auth.ts";
import { indexCreditsGate } from "../index/credits-gate.ts";
import { indexRateLimit } from "../index/rate-limit.ts";
import { type IndexTipProvider, getIndexTip } from "../index/tip.ts";
import { meterRowsDelivered } from "../lib/read-credits.ts";

const DEFAULT_RECENT_BLOCKS = 100;

export type WebhooksSimulateRouterOptions = {
	tokens?: IndexTokenStore;
	getTip?: IndexTipProvider;
	sources?: () => SimulateSources;
	meter?: typeof meterRowsDelivered;
};

export function resolveSimulateRange(
	request: SimulateWebhookRequest,
	tip: number,
): { fromHeight: number; toHeight: number } {
	const toHeight = Math.min(request.to_height ?? tip, tip);
	const fromHeight =
		request.from_height ??
		Math.max(
			0,
			toHeight - (request.recent_blocks ?? DEFAULT_RECENT_BLOCKS) + 1,
		);
	if (fromHeight > toHeight) {
		throw new ValidationError(
			`from_height ${fromHeight} is past the indexed tip ${tip}`,
		);
	}
	if (toHeight - fromHeight + 1 > SIMULATE_MAX_BLOCKS) {
		throw new ValidationError(
			`A simulation scans at most ${SIMULATE_MAX_BLOCKS.toLocaleString("en-US")} blocks`,
		);
	}
	return { fromHeight, toHeight };
}

function assertSimulatable(triggers: ChainTrigger[]): void {
	const unsupported = triggers.filter((t) =>
		SIMULATE_UNSUPPORTED_TRIGGERS.has(t.type),
	);
	if (unsupported.length > 0) {
		throw new ValidationError(
			`Not simulated: ${[...new Set(unsupported.map((t) => t.type))].join(", ")}. Settlement fires on a Bitcoin confirmation and Runes run on Bitcoin heights.`,
		);
	}
}

async function parseRequest(
	c: Context<IndexEnv>,
): Promise<SimulateWebhookRequest> {
	const body = await c.req.json().catch(() => null);
	const parsed = SimulateWebhookRequestSchema.safeParse(body);
	if (!parsed.success) {
		throw new ValidationError(
			parsed.error.issues
				.map((issue) => `${issue.path.join(".") || "body"}: ${issue.message}`)
				.join("; "),
		);
	}
	return parsed.data;
}

export function createWebhooksSimulateRouter(
	opts: WebhooksSimulateRouterOptions = {},
) {
	const getTip = opts.getTip ?? getIndexTip;
	const sources =
		opts.sources ?? (() => databaseSimulateSources(getSourceDb()));
	const meter = opts.meter ?? meterRowsDelivered;
	const router = new Hono<IndexEnv>();

	router.use(
		"*",
		indexBearerAuth({ tokens: opts.tokens ?? DEFAULT_INDEX_TOKEN_STORE }),
	);
	router.use("*", indexCreditsGate());
	router.use("*", indexRateLimit());

	router.post("/simulate", async (c) => {
		const request = await parseRequest(c);
		assertSimulatable(request.triggers);
		const tip = await getTip();
		const { fromHeight, toHeight } = resolveSimulateRange(
			request,
			tip.block_height,
		);
		const result = await simulateTriggers(
			{
				triggers: request.triggers,
				fromHeight,
				toHeight,
				limit: request.limit ?? SIMULATE_DEFAULT_LIMIT,
			},
			sources(),
		);
		const { classic, vm } = result.scanned_rows;
		c.set("rowsServed", classic + vm);
		const tenant = c.get("indexTenant");
		if (isPlatformMode() && tenant?.account_id && tenant.tier !== "internal") {
			const keyId = tenant.api_key_id ?? null;
			if (classic > 0) await meter(tenant.account_id, classic, "index", keyId);
			if (vm > 0) await meter(tenant.account_id, vm, "index:vm_events", keyId);
		}
		const response: SimulateWebhookResult = {
			from_height: result.from_height,
			to_height: result.to_height,
			scanned_blocks: result.scanned_blocks,
			scanned_rows: classic + vm,
			matched_count: result.matched_count,
			samples: result.samples,
		};
		c.header("Cache-Control", "no-store");
		return c.json(response);
	});

	return router;
}

export default createWebhooksSimulateRouter();
