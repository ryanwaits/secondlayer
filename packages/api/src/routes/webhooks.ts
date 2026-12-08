import { accountTierLimits } from "@secondlayer/platform/billing/account-tiers";
import { getErrorMessage, logger } from "@secondlayer/shared";
import { getSecondlayerWebhookSigner } from "@secondlayer/shared/crypto/secondlayer-webhook";
import { getDb } from "@secondlayer/shared/db";
import type { OutboxStatus, Webhook } from "@secondlayer/shared/db";
import {
	deadSince,
	knownEventsInRange,
	listReplays,
	listWebhookReplays,
	readReplay,
	restartReplay,
} from "@secondlayer/shared/db/queries/webhook-replays";
import {
	createWebhook,
	deleteWebhook,
	getWebhook,
	getWebhookByName,
	isWebhookId,
	listWebhooks,
	notReorgOrphaned,
	notifyWebhooksChanged,
	outboxMachine,
	pauseStateWebhooksForPlan,
	rotateWebhookSecret,
	toggleWebhookStatus,
	updateWebhook,
} from "@secondlayer/shared/db/queries/webhooks";
import { casTransition } from "@secondlayer/shared/db/transition";
import { ValidationError } from "@secondlayer/shared/errors";
import {
	isSharedWebhookStack,
	isTestnetWebhookStack,
} from "@secondlayer/shared/mode";
import { hasStateTrigger } from "@secondlayer/shared/schemas/chain-triggers";
import {
	type ChainTrigger,
	CreateWebhookRequestSchema,
	MANAGED_NAME_PREFIXES,
	type ReplayRanges,
	ReplayWebhookRequestSchema,
	RequeueDeadRequestSchema,
	UpdateWebhookRequestSchema,
	type WebhookActivityDay,
	type WebhookAuth,
	formatWebhookSchemaErrors,
	managedByForName,
} from "@secondlayer/shared/schemas/webhooks";
import { RUNE_EVENT_TYPES } from "@secondlayer/shared/streams-rows";
import { webhookHealth } from "@secondlayer/shared/webhooks/health";
import {
	checkWebhookUrlSyntaxEgress,
	deliverTestEvent,
} from "@secondlayer/subgraphs/runtime/emitter";
import {
	ReplayInProgressError,
	WebhookOutboxCapError,
	replayWebhook,
} from "@secondlayer/subgraphs/runtime/replay";
import { Hono } from "hono";
import { type RawBuilder, type SqlBool, sql } from "kysely";
import {
	refuseCustomerRequest,
	refuseWithoutContractStatePlan,
} from "../billing/contract-state-plan.ts";
import {
	type RuneEntryLookupDb,
	getBitcoinDb,
	isBitcoinConfigured,
	parseRuneRef,
	resolveRuneId,
} from "../bitcoin/db.ts";
import { getTenantScopedAccountId } from "../lib/request-scope.ts";
import { InvalidJSONError, isUniqueViolation } from "../middleware/error.ts";
import { ACCOUNT_TIER_HEADER } from "../middleware/shared-webhook-stack.ts";
import { clampLimit, clampOffset } from "../parse-query.ts";

/**
 * Webhook CRUD routes. Platform mode scopes by accountId from auth.
 * Tenant/OSS modes use the local tenant DB namespace, where webhooks are
 * stored with the empty account id.
 */
const app = new Hono();

// Known, user-facing errors `replayWebhook` throws (see
// packages/subgraphs/src/runtime/replay.ts). Anything else may carry raw
// DB/driver detail, so it's genericized before reaching the client — the
// "Webhook not found" sentinel is handled separately (-> 404).
const KNOWN_REPLAY_ERRORS = ["fromBlock must be <= toBlock"];
// "replay range exceeds Nk blocks" (round thousands) or "replay range exceeds
// N blocks" (a `WEBHOOK_REPLAY_MAX_BLOCKS` override that isn't a clean
// multiple of 1000) — see `formatBlockCount` in runtime/replay.ts.
const REPLAY_RANGE_TOO_LARGE_RE = /^replay range exceeds \d+k? blocks$/;
const UUID_RE =
	/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const REQUEUE_FIELDS = {
	dead_reason: null,
	attempt: 0,
	failed_at: null,
	locked_by: null,
	locked_until: null,
	is_replay: false,
} as const;

const REPLAY_PRESET_BLOCKS = [100, 1000, 10000] as const;

function isKnownReplayError(msg: string): boolean {
	return (
		KNOWN_REPLAY_ERRORS.includes(msg) || REPLAY_RANGE_TOO_LARGE_RE.test(msg)
	);
}

function toSummary(sub: Webhook) {
	return {
		id: sub.id,
		name: sub.name,
		status: sub.status,
		kind: sub.kind,
		format: sub.format,
		url: sub.url,
		lastDeliveryAt: sub.last_delivery_at?.toISOString() ?? null,
		lastSuccessAt: sub.last_success_at?.toISOString() ?? null,
		// Circuit-breaker state: list views derive a "circuit-paused" count from
		// this, so it must be present on the summary (not just toDetail).
		circuitOpenedAt: sub.circuit_opened_at?.toISOString() ?? null,
		pauseReason: sub.pause_reason,
		health: webhookHealth(
			{
				status: sub.status,
				pauseReason: sub.pause_reason,
				circuitFailures: sub.circuit_failures,
				lastSuccessAt: sub.last_success_at,
				createdAt: sub.created_at,
			},
			Date.now(),
		),
		circuitFailures: sub.circuit_failures,
		managedBy: managedByForName(sub.name),
		createdAt: sub.created_at.toISOString(),
		updatedAt: sub.updated_at.toISOString(),
	};
}

// The chain-trigger evaluator only runs when `SUBGRAPH_SOURCE=streams-index`
// (see `startWebhookPlane` in @secondlayer/subgraphs/runtime/webhook-plane).
// A webhook on any other instance is silently dead — no error,
// it just never fires — so surface it everywhere the webhook is read, not
// just at creation.
const CHAIN_EVALUATOR_IDLE_WARNING =
	"This instance's chain-trigger evaluator is not running (SUBGRAPH_SOURCE != \"streams-index\") — this webhook will never fire until that's set.";

function chainEvaluatorWarning(): string | null {
	if (process.env.SUBGRAPH_SOURCE === "streams-index") return null;
	return CHAIN_EVALUATOR_IDLE_WARNING;
}

/**
 * Turns a webhook's raw `auth_config` — the receiver's bearer token,
 * basic-auth string, or custom header values, stored as given — into what's
 * safe to hand back over the API: never the credential itself, just enough
 * to show what's set. `toDetail` is the one place every endpoint that
 * returns a webhook goes through, so this is the one place redaction has to
 * happen; a new endpoint returning a webhook should go through `toDetail`
 * too, not read `auth_config` directly.
 */
export function redactAuthConfig(
	authConfig: Record<string, unknown>,
): WebhookAuth {
	const cfg = authConfig as {
		authType?: "bearer" | "basic" | "none";
		token?: string;
		tokenEnc?: string;
		basicAuth?: string;
		headers?: Record<string, string>;
	};
	const type: WebhookAuth["type"] =
		cfg.authType ?? (cfg.token || cfg.tokenEnc ? "bearer" : "none");
	return {
		type,
		headerNames: cfg.headers ? Object.keys(cfg.headers) : [],
		hasSecret: Boolean(cfg.token || cfg.tokenEnc || cfg.basicAuth),
	};
}

function toDetail(sub: Webhook) {
	return {
		...toSummary(sub),
		triggers: sub.triggers as ChainTrigger[],
		auth: redactAuthConfig(sub.auth_config as Record<string, unknown>),
		maxRetries: sub.max_retries,
		timeoutMs: sub.timeout_ms,
		concurrency: sub.concurrency,
		lastError: sub.last_error,
		receiverCertExpiresAt: sub.receiver_cert_expires_at?.toISOString() ?? null,
		warning: chainEvaluatorWarning(),
	};
}

const SUBGRAPH_WEBHOOK_FIELDS = ["subgraphName", "tableName", "filter"];

function subgraphWebhooksRemoved(body: unknown): boolean {
	return (
		typeof body === "object" &&
		body !== null &&
		SUBGRAPH_WEBHOOK_FIELDS.some((field) => field in body)
	);
}

const SUBGRAPH_WEBHOOKS_REMOVED_RESPONSE = {
	error:
		"Subgraph webhooks were removed; webhooks fire on chain events only. React to your rows from your Postgres or the subgraph API: https://www.secondlayer.tools/docs/subgraphs#react-to-your-rows",
	code: "SUBGRAPH_WEBHOOKS_REMOVED",
} as const;

// One free stack serves every testnet account, so creation is allowlisted
// and capped. A trigger type added later is refused until listed here.

const TESTNET_TRIGGER_TYPES: ReadonlySet<string> = new Set([
	"stx_transfer",
	"stx_mint",
	"stx_burn",
	"stx_lock",
	"ft_transfer",
	"ft_mint",
	"ft_burn",
	"nft_transfer",
	"nft_mint",
	"nft_burn",
	"contract_call",
	"contract_deploy",
	"print_event",
]);
const MAX_TESTNET_WEBHOOKS_PER_ACCOUNT = 10;
const MAX_TESTNET_WEBHOOKS_TOTAL = 500;
const MAX_TESTNET_TRIGGERS = 5;
const MAX_TESTNET_CONCURRENCY = 5;

function testnetShapeError(input: {
	triggers?: ChainTrigger[];
	concurrency?: number;
}): { error: string; code: string } | null {
	const { triggers, concurrency } = input;
	if (triggers) {
		if (triggers.length > MAX_TESTNET_TRIGGERS) {
			return {
				error: `Testnet webhooks take at most ${MAX_TESTNET_TRIGGERS} triggers`,
				code: "TESTNET_TRIGGER_LIMIT",
			};
		}
		for (const [i, trigger] of triggers.entries()) {
			if (!TESTNET_TRIGGER_TYPES.has(trigger.type) || "trait" in trigger) {
				return {
					error: `triggers[${i}]: "${trigger.type}" triggers${"trait" in trigger ? " with a trait" : ""} aren't available on testnet`,
					code: "TESTNET_TRIGGER_UNAVAILABLE",
				};
			}
		}
	}
	if (concurrency !== undefined && concurrency > MAX_TESTNET_CONCURRENCY) {
		return {
			error: `Testnet webhooks take concurrency up to ${MAX_TESTNET_CONCURRENCY}`,
			code: "TESTNET_CONCURRENCY_LIMIT",
		};
	}
	return null;
}

const RUNE_TRIGGER_TYPE_SET = new Set<string>(RUNE_EVENT_TYPES);

/**
 * With no live Bitcoin data to resolve against (Bitcoin not configured on
 * this instance, or configured but the lazy singleton has no connection) an
 * id-form ref is still accepted (re-encoded to its canonical form — it IS the
 * key, no lookup needed), but a NAME-form ref is rejected: storing it raw
 * would silently never match once Runes data does land, since the evaluator
 * compares against `rune_id`, not a name. Rejecting up front (rather than
 * degrading to a no-op like other chain-trigger fields) is what actually
 * prevents a dead-on-arrival webhook here.
 */
export async function normalizeRuneTriggers(
	triggers: ChainTrigger[],
	opts?: { configured?: boolean; db?: RuneEntryLookupDb },
): Promise<ChainTrigger[]> {
	const configured = opts?.configured ?? isBitcoinConfigured();
	const db = configured ? (opts?.db ?? getBitcoinDb()) : undefined;
	const normalized: ChainTrigger[] = [];
	for (const trigger of triggers) {
		const rune = (trigger as { rune?: string }).rune;
		if (!RUNE_TRIGGER_TYPE_SET.has(trigger.type) || rune === undefined) {
			normalized.push(trigger);
			continue;
		}
		const ref = parseRuneRef(rune);
		if (!db) {
			if ("id" in ref) {
				// `RUNE_TRIGGER_TYPE_SET.has(trigger.type)` above proves `trigger` is
				// one of the rune-typed union members (every one of which has an
				// optional `rune?: string`) — TS can't narrow a union on a Set
				// membership check, hence the cast.
				normalized.push({ ...trigger, rune: ref.id } as ChainTrigger);
				continue;
			}
			throw new ValidationError(
				'rune names need Runes data on this instance; use the rune id instead (e.g. "840000:3")',
			);
		}
		const runeId = await resolveRuneId(ref, db);
		if (!runeId) {
			throw new ValidationError(
				`unknown rune on a "${trigger.type}" trigger: ${rune}`,
			);
		}
		normalized.push({ ...trigger, rune: runeId } as ChainTrigger);
	}
	return normalized;
}

app.get("/", async (c) => {
	const accountId = getTenantScopedAccountId(c);
	if (accountId === null) {
		return c.json({ error: "Unauthorized" }, 401);
	}
	const limit = clampLimit(c.req.query("_limit"), 50, 200);
	const offset = clampOffset(c.req.query("_offset"));
	const rows = await listWebhooks(getDb(), accountId, { limit, offset });
	return c.json({ data: rows.map(toSummary) });
});

app.post("/", async (c) => {
	const accountId = getTenantScopedAccountId(c);
	if (accountId === null) {
		return c.json({ error: "Unauthorized" }, 401);
	}

	let body: Record<string, unknown>;
	try {
		body = await c.req.json();
	} catch {
		throw new InvalidJSONError();
	}

	if (subgraphWebhooksRemoved(body)) {
		return c.json(SUBGRAPH_WEBHOOKS_REMOVED_RESPONSE, 400);
	}

	const parsed = CreateWebhookRequestSchema.safeParse(body);
	if (!parsed.success) {
		const details = formatWebhookSchemaErrors(parsed.error);
		return c.json({ error: details.join("; "), details }, 400);
	}
	const input = parsed.data;

	const egressRefusal = checkWebhookUrlSyntaxEgress(input.url);
	if (egressRefusal) {
		return c.json(
			{ error: egressRefusal, code: "PRIVATE_EGRESS_REFUSED" },
			400,
		);
	}

	const testnet = isTestnetWebhookStack();
	if (testnet) {
		const shapeError = testnetShapeError(input);
		if (shapeError) return c.json(shapeError, 400);
	}
	if (hasStateTrigger(input.triggers)) {
		const refusal = refuseWithoutContractStatePlan(c);
		if (refusal) return refusal;
	}
	const accountCap =
		isSharedWebhookStack() && !testnet
			? accountTierLimits(c.req.header(ACCOUNT_TIER_HEADER)).webhooks
			: null;

	// Outside the try/catch below: a bad/unknown rune is a client error
	// (ValidationError → 400 via the global handler), not an internal one.
	const triggers = await normalizeRuneTriggers(input.triggers);

	try {
		const outcome = await getDb()
			.transaction()
			.execute(async (trx) => {
				if (testnet) {
					await sql`SELECT pg_advisory_xact_lock(hashtext('testnet-webhooks-global'))`.execute(
						trx,
					);
					const counts = await trx
						.selectFrom("webhooks")
						.select([
							sql<string>`count(*)`.as("total"),
							sql<string>`count(*) filter (where account_id = ${accountId})`.as(
								"mine",
							),
						])
						.executeTakeFirstOrThrow();
					if (Number(counts.mine) >= MAX_TESTNET_WEBHOOKS_PER_ACCOUNT) {
						return {
							kind: "error" as const,
							status: 400 as const,
							body: {
								error: `Testnet accounts can have ${MAX_TESTNET_WEBHOOKS_PER_ACCOUNT} webhooks`,
								code: "TESTNET_WEBHOOK_LIMIT",
							},
						};
					}
					if (Number(counts.total) >= MAX_TESTNET_WEBHOOKS_TOTAL) {
						return {
							kind: "error" as const,
							status: 503 as const,
							body: {
								error: "Testnet webhooks are at capacity, try again later",
								code: "TESTNET_CAPACITY",
							},
						};
					}
				}
				if (accountCap !== null) {
					await sql`SELECT pg_advisory_xact_lock(hashtext(${`webhooks-account:${accountId}`}))`.execute(
						trx,
					);
					const mine = await trx
						.selectFrom("webhooks")
						.select(sql<string>`count(*)`.as("count"))
						.where("account_id", "=", accountId)
						.executeTakeFirstOrThrow();
					if (Number(mine.count) >= accountCap) {
						return {
							kind: "error" as const,
							status: 400 as const,
							body: {
								error: `This account has ${accountCap} webhooks, the most its tier allows. Delete one to add another.`,
								code: "WEBHOOK_LIMIT",
								limit: accountCap,
							},
						};
					}
				}

				const existing = await getWebhookByName(trx, accountId, input.name);
				if (existing) {
					return {
						kind: "error" as const,
						status: 409 as const,
						body: { error: `Webhook "${input.name}" already exists` },
					};
				}

				const created = await createWebhook(trx, {
					accountId,
					name: input.name,
					triggers,
					url: input.url,
					format: input.format,
					authConfig: input.authConfig ?? {},
					maxRetries: input.maxRetries,
					timeoutMs: input.timeoutMs,
					concurrency: input.concurrency,
				});
				return { kind: "created" as const, ...created };
			});
		if (outcome.kind === "error") {
			return c.json(outcome.body, outcome.status);
		}
		await notifyWebhooksChanged(getDb(), accountId);
		return c.json(
			{
				webhook: toDetail(outcome.webhook),
				signingSecret: outcome.signingSecret,
			},
			201,
		);
	} catch (err) {
		// A concurrent create with the same name: the global handler answers 409.
		if (isUniqueViolation(err)) throw err;
		logger.error("createWebhook failed", { error: getErrorMessage(err) });
		return c.json(
			{ error: "Internal Server Error", code: "INTERNAL_ERROR" },
			500,
		);
	}
});

// One call for the list page's heat strips. Registered before `/:id` so the
// literal path can never be read as an id (ids are UUIDs, but order is the
// contract). Delivered/failed are attempts from `webhook_delivery_hours`.

app.get("/activity", async (c) => {
	const accountId = getTenantScopedAccountId(c);
	if (accountId === null) return c.json({ error: "Unauthorized" }, 401);

	const db = getDb();
	const hours = hourBucketsUtc(new Date(), ACTIVITY_HOURS);
	const webhooks = await listWebhooks(db, accountId);
	const slots = new Map(
		webhooks.map((w) => [
			w.id,
			{
				id: w.id,
				delivered: new Array<number>(ACTIVITY_HOURS).fill(0),
				failed: new Array<number>(ACTIVITY_HOURS).fill(0),
			},
		]),
	);

	if (slots.size > 0) {
		const hourIndex = new Map(hours.map((hour, i) => [hour, i]));
		const rows = await db
			.selectFrom("webhook_delivery_hours")
			.select(["webhook_id", "hour", "delivered", "failed"])
			.where("webhook_id", "in", [...slots.keys()])
			.where("hour", ">=", new Date(hours[0] as string))
			.execute();
		for (const row of rows) {
			const i = hourIndex.get(row.hour.toISOString());
			const slot = slots.get(row.webhook_id);
			if (i === undefined || !slot) continue;
			slot.delivered[i] = Number(row.delivered);
			slot.failed[i] = Number(row.failed);
		}
	}

	return c.json({ hours, webhooks: [...slots.values()] });
});

// Replays in progress or started in the last 24h across the account. Registered
// before `/:id` for the same reason as `/activity`.

app.get("/replays", async (c) => {
	const accountId = getTenantScopedAccountId(c);
	if (accountId === null) return c.json({ error: "Unauthorized" }, 401);

	const db = getDb();
	const limit = clampLimit(c.req.query("_limit"), 20, 50);
	const webhooks = await listWebhooks(db, accountId);
	const data = await listReplays(db, {
		webhookIds: webhooks.map((w) => w.id),
		sinceHours: 24,
		limit,
	});
	return c.json({ data });
});

// The public half of the key this stack signs deliveries with. Hosted stacks
// each hold their own key, so `/public/streams/signing-key` can't verify them.
// Registered before `/:id` for the same reason as `/activity`.

app.get("/signing-key", (c) => {
	if (getTenantScopedAccountId(c) === null) {
		return c.json({ error: "Unauthorized" }, 401);
	}
	const signer = getSecondlayerWebhookSigner();
	if (!signer) {
		return c.json({ error: "Webhook signing is not enabled" }, 503);
	}
	c.header("Cache-Control", "private, max-age=300");
	return c.json({
		algorithm: "ed25519",
		key_id: signer.keyId,
		public_key_pem: signer.publicKeyPem,
	});
});

app.post("/plan-lapse", async (c) => {
	const refusal = refuseCustomerRequest(c);
	if (refusal) return refusal;
	const accountId = getTenantScopedAccountId(c);
	if (accountId === null) return c.json({ error: "Unauthorized" }, 401);
	const paused = await pauseStateWebhooksForPlan(getDb(), accountId);
	await notifyWebhooksChanged(getDb(), accountId);
	return c.json({ paused });
});

app.get("/:id", async (c) => {
	const accountId = getTenantScopedAccountId(c);
	if (accountId === null) {
		return c.json({ error: "Unauthorized" }, 401);
	}
	const id = c.req.param("id");
	const sub = await getWebhook(getDb(), accountId, id);
	if (!sub) return c.json({ error: "Webhook not found" }, 404);
	return c.json(toDetail(sub));
});

app.patch("/:id", async (c) => {
	const accountId = getTenantScopedAccountId(c);
	if (accountId === null) return c.json({ error: "Unauthorized" }, 401);
	const id = c.req.param("id");

	let body: Record<string, unknown>;
	try {
		body = await c.req.json();
	} catch {
		throw new InvalidJSONError();
	}

	if (subgraphWebhooksRemoved(body)) {
		return c.json(SUBGRAPH_WEBHOOKS_REMOVED_RESPONSE, 400);
	}

	const parsed = UpdateWebhookRequestSchema.safeParse(body);
	if (!parsed.success) {
		const details = formatWebhookSchemaErrors(parsed.error);
		return c.json({ error: details.join("; "), details }, 400);
	}
	const patch = parsed.data;

	if (patch.url !== undefined) {
		const egressRefusal = checkWebhookUrlSyntaxEgress(patch.url);
		if (egressRefusal) {
			return c.json(
				{ error: egressRefusal, code: "PRIVATE_EGRESS_REFUSED" },
				400,
			);
		}
	}

	if (isTestnetWebhookStack()) {
		const shapeError = testnetShapeError(patch);
		if (shapeError) return c.json(shapeError, 400);
	}

	if (patch.name !== undefined) {
		const current = await getWebhook(getDb(), accountId, id);
		if (!current) return c.json({ error: "Webhook not found" }, 404);
		if (patch.name !== current.name) {
			const owner = managedByForName(current.name);
			if (owner) {
				return c.json(
					{
						error: `${owner} finds this webhook by its name, so rename it in ${owner}`,
						code: "WEBHOOK_NAME_MANAGED",
					},
					409,
				);
			}
			const reserved = Object.keys(MANAGED_NAME_PREFIXES).find((prefix) =>
				patch.name?.startsWith(prefix),
			);
			if (reserved) {
				return c.json(
					{
						error: `Names starting with "${reserved}" are reserved for ${MANAGED_NAME_PREFIXES[reserved]}`,
						code: "WEBHOOK_NAME_MANAGED",
					},
					409,
				);
			}
			const taken = await getWebhookByName(getDb(), accountId, patch.name);
			if (taken && taken.id !== current.id) {
				return c.json({ error: `Webhook "${patch.name}" already exists` }, 409);
			}
		}
	}

	const updated = await updateWebhook(getDb(), accountId, id, {
		name: patch.name,
		url: patch.url,
		format: patch.format,
		authConfig: patch.authConfig,
		maxRetries: patch.maxRetries,
		timeoutMs: patch.timeoutMs,
		concurrency: patch.concurrency,
	});
	if (!updated) return c.json({ error: "Webhook not found" }, 404);
	await notifyWebhooksChanged(getDb(), accountId);
	return c.json(toDetail(updated));
});

app.post("/:id/pause", async (c) => {
	const accountId = getTenantScopedAccountId(c);
	if (accountId === null) return c.json({ error: "Unauthorized" }, 401);
	const sub = await toggleWebhookStatus(
		getDb(),
		accountId,
		c.req.param("id"),
		"paused",
	);
	if (!sub) return c.json({ error: "Webhook not found" }, 404);
	await notifyWebhooksChanged(getDb(), accountId);
	return c.json(toDetail(sub));
});

app.post("/:id/resume", async (c) => {
	const accountId = getTenantScopedAccountId(c);
	if (accountId === null) return c.json({ error: "Unauthorized" }, 401);
	const stored = await getWebhook(getDb(), accountId, c.req.param("id"));
	if (stored && hasStateTrigger(stored.triggers as ChainTrigger[])) {
		const refusal = refuseWithoutContractStatePlan(c);
		if (refusal) return refusal;
	}
	const sub = await toggleWebhookStatus(
		getDb(),
		accountId,
		c.req.param("id"),
		"active",
	);
	if (!sub) return c.json({ error: "Webhook not found" }, 404);
	await notifyWebhooksChanged(getDb(), accountId);
	return c.json(toDetail(sub));
});

app.post("/:id/rotate-secret", async (c) => {
	const accountId = getTenantScopedAccountId(c);
	if (accountId === null) return c.json({ error: "Unauthorized" }, 401);
	const result = await rotateWebhookSecret(
		getDb(),
		accountId,
		c.req.param("id"),
	);
	if (!result) return c.json({ error: "Webhook not found" }, 404);
	await notifyWebhooksChanged(getDb(), accountId);
	return c.json({
		webhook: toDetail(result.webhook),
		signingSecret: result.signingSecret,
	});
});

app.post("/:id/test", async (c) => {
	const accountId = getTenantScopedAccountId(c);
	if (accountId === null) return c.json({ error: "Unauthorized" }, 401);
	const sub = await getWebhook(getDb(), accountId, c.req.param("id"));
	if (!sub) return c.json({ error: "Webhook not found" }, 404);
	const result = await deliverTestEvent(getDb(), sub);
	return c.json(result);
});

const MAX_WINDOW_MS = 31 * 24 * 3_600_000;
const TX_ID_RE = /^(0x)?[0-9a-f]{64}$/i;
const CURSOR_TIME_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;

type DeliveriesQuery = {
	limit: number;
	cursor: { dispatchedAt: string; id: string } | null;
	txId: string | null;
	fromHeight: number | null;
	toHeight: number | null;
	window: { from: Date; to: Date } | null;
};

type QueryError = { error: string; code: string };

function parseHeight(value: string | undefined): number | null | undefined {
	if (value === undefined) return null;
	if (!/^\d+$/.test(value)) return undefined;
	const height = Number(value);
	return Number.isSafeInteger(height) ? height : undefined;
}

function decodeDeliveriesCursor(
	raw: string,
): { dispatchedAt: string; id: string } | null {
	const parts = Buffer.from(raw, "base64url").toString("utf8").split("|");
	if (parts.length !== 2) return null;
	const [dispatchedAt, id] = parts;
	if (!CURSOR_TIME_RE.test(dispatchedAt) || !UUID_RE.test(id)) return null;
	return { dispatchedAt, id };
}

function parseDeliveriesQuery(
	query: (key: string) => string | undefined,
): DeliveriesQuery | QueryError {
	const fromParam = query("from");
	const toParam = query("to");
	let window: DeliveriesQuery["window"] = null;
	if (fromParam !== undefined || toParam !== undefined) {
		const from = new Date(fromParam ?? Number.NaN);
		const to = new Date(toParam ?? Number.NaN);
		if (
			Number.isNaN(from.getTime()) ||
			Number.isNaN(to.getTime()) ||
			from >= to ||
			to.getTime() - from.getTime() > MAX_WINDOW_MS
		) {
			return {
				error:
					"from and to must be ISO timestamps, from < to, at most 31 days apart",
				code: "INVALID_WINDOW",
			};
		}
		window = { from, to };
	}

	const cursorParam = query("cursor");
	const cursor =
		cursorParam === undefined ? null : decodeDeliveriesCursor(cursorParam);
	if (cursorParam !== undefined && cursor === null) {
		return {
			error: "cursor must be a next_cursor from a previous page",
			code: "INVALID_CURSOR",
		};
	}

	const txParam = query("tx_id");
	if (txParam !== undefined && !TX_ID_RE.test(txParam)) {
		return {
			error:
				"tx_id must be a 64-character hex transaction id, with or without 0x",
			code: "INVALID_TX_ID",
		};
	}

	const fromHeight = parseHeight(query("from_height"));
	const toHeight = parseHeight(query("to_height"));
	if (
		fromHeight === undefined ||
		toHeight === undefined ||
		(fromHeight !== null && toHeight !== null && fromHeight > toHeight)
	) {
		return {
			error:
				"from_height and to_height must be block heights, from_height <= to_height",
			code: "INVALID_HEIGHT_RANGE",
		};
	}

	return {
		limit: clampLimit(query("_limit"), 100, 100),
		cursor,
		txId: txParam?.toLowerCase().replace(/^0x/, "") ?? null,
		fromHeight,
		toHeight,
		window,
	};
}

function deliveriesFilter(
	webhookId: string,
	q: DeliveriesQuery,
): RawBuilder<SqlBool> {
	const conditions = [sql`d.webhook_id = ${webhookId}`];
	if (q.window) {
		conditions.push(sql`d.dispatched_at >= ${q.window.from}`);
		conditions.push(sql`d.dispatched_at < ${q.window.to}`);
	}
	if (q.txId !== null)
		conditions.push(sql`d.tx_id IN (${`0x${q.txId}`}, ${q.txId})`);
	if (q.fromHeight !== null) {
		conditions.push(sql`d.block_height >= ${q.fromHeight}`);
	}
	if (q.toHeight !== null) {
		conditions.push(sql`d.block_height <= ${q.toHeight}`);
	}
	return sql<SqlBool>`${sql.join(conditions, sql` AND `)}`;
}

function cursorPosition(cursor: { dispatchedAt: string; id: string }) {
	return sql`((${cursor.dispatchedAt}::text)::timestamptz, (${cursor.id}::text)::uuid)`;
}

function olderThanCursor(cursor: {
	dispatchedAt: string;
	id: string;
}): RawBuilder<SqlBool> {
	return sql<SqlBool>`(d.dispatched_at, d.id) < ${cursorPosition(cursor)}`;
}

function cursorOrNewer(cursor: {
	dispatchedAt: string;
	id: string;
}): RawBuilder<SqlBool> {
	return sql<SqlBool>`(d.dispatched_at, d.id) >= ${cursorPosition(cursor)}`;
}

function encodeDeliveriesCursor(
	row: { id: string; dispatched_at_cursor: string } | undefined,
): string | null {
	if (!row) return null;
	return Buffer.from(`${row.dispatched_at_cursor}|${row.id}`).toString(
		"base64url",
	);
}

app.get("/:id/deliveries", async (c) => {
	const accountId = getTenantScopedAccountId(c);
	if (accountId === null) return c.json({ error: "Unauthorized" }, 401);
	const sub = await getWebhook(getDb(), accountId, c.req.param("id"));
	if (!sub) return c.json({ error: "Webhook not found" }, 404);

	const q = parseDeliveriesQuery((key) => c.req.query(key));
	if ("code" in q) return c.json(q, 400);

	const db = getDb();
	const filter = deliveriesFilter(sub.id, q);
	let rowsQuery = db
		.selectFrom("webhook_deliveries as d")
		.select([
			"d.id",
			"d.attempt",
			"d.status_code",
			"d.error_message",
			"d.duration_ms",
			sql<string | null>`left(d.response_body, 512)`.as("response_body"),
			"d.dispatched_at",
			"d.block_height",
			"d.block_time",
			"d.tx_id",
			"d.event_index",
			sql<string>`to_char(d.dispatched_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`.as(
				"dispatched_at_cursor",
			),
		])
		.where(filter);
	if (q.cursor !== null) rowsQuery = rowsQuery.where(olderThanCursor(q.cursor));
	const countWhere = (extra?: RawBuilder<SqlBool>) => {
		let query = db
			.selectFrom("webhook_deliveries as d")
			.select(db.fn.countAll<string>().as("n"))
			.where(filter);
		if (extra) query = query.where(extra);
		return query.executeTakeFirst();
	};
	const [page, totalRow, aheadRow] = await Promise.all([
		rowsQuery
			.orderBy("d.dispatched_at", "desc")
			.orderBy("d.id", "desc")
			.limit(q.limit + 1)
			.execute(),
		countWhere(),
		q.cursor === null ? null : countWhere(cursorOrNewer(q.cursor)),
	]);
	const rows = page.slice(0, q.limit);
	const total = Number(totalRow?.n ?? rows.length);
	const ahead = Number(aheadRow?.n ?? 0);
	return c.json({
		total,
		next_cursor:
			page.length > q.limit ? encodeDeliveriesCursor(rows.at(-1)) : null,
		data: rows.map((r, i) => ({
			id: r.id,
			seq: total - ahead - i,
			attempt: r.attempt,
			statusCode: r.status_code,
			blockHeight: r.block_height === null ? null : Number(r.block_height),
			blockTime: r.block_time === null ? null : r.block_time.toISOString(),
			errorMessage: r.error_message,
			durationMs: r.duration_ms,
			responseBody: r.response_body,
			dispatchedAt: r.dispatched_at.toISOString(),
			txId: r.tx_id,
			eventIndex: r.event_index,
		})),
	});
});

const ACTIVITY_HOURS = 168;
const ACTIVITY_KEY_BY_STATUS: Record<
	OutboxStatus,
	"delivered" | "waiting" | "gaveUp"
> = {
	delivered: "delivered",
	pending: "waiting",
	dead: "gaveUp",
};

const BAND_DAYS = 28;
/** Below this median attempts/hour, "usual" says nothing and the band hides. */
const BAND_MIN_MEDIAN = 1;

export function percentileNearestRank(values: number[], p: number): number {
	if (values.length === 0) return 0;
	const sorted = [...values].sort((a, b) => a - b);
	const rank = Math.max(1, Math.ceil(p * sorted.length));
	return sorted[Math.min(rank, sorted.length) - 1] as number;
}

export function usualBand(
	counts: Map<string, number>,
	now: Date,
): Array<{ lo: number; hi: number }> | null {
	// The current partial hour would drag the band down, so end at the last full one.
	const endMs = Math.floor(now.getTime() / 3_600_000) * 3_600_000;
	const byHourOfDay: number[][] = Array.from({ length: 24 }, () => []);
	for (let i = BAND_DAYS * 24; i >= 1; i--) {
		const start = new Date(endMs - i * 3_600_000);
		byHourOfDay[start.getUTCHours()]?.push(
			counts.get(start.toISOString()) ?? 0,
		);
	}
	if (percentileNearestRank(byHourOfDay.flat(), 0.5) < BAND_MIN_MEDIAN) {
		return null;
	}
	return byHourOfDay.map((daily) => ({
		lo: percentileNearestRank(daily, 0.1),
		hi: percentileNearestRank(daily, 0.9),
	}));
}

function hourBucketsUtc(now: Date, count: number): string[] {
	const currentHourMs = Math.floor(now.getTime() / 3_600_000) * 3_600_000;
	const buckets: string[] = [];
	for (let i = count - 1; i >= 0; i--) {
		buckets.push(new Date(currentHourMs - i * 3_600_000).toISOString());
	}
	return buckets;
}

app.get("/:id/activity", async (c) => {
	const accountId = getTenantScopedAccountId(c);
	if (accountId === null) return c.json({ error: "Unauthorized" }, 401);
	const sub = await getWebhook(getDb(), accountId, c.req.param("id"));
	if (!sub) return c.json({ error: "Webhook not found" }, 404);

	// `days=30` is still accepted for older SDKs; the 30 days are always sent.
	const daysParam = c.req.query("days");
	if (daysParam !== undefined && daysParam !== "30") {
		return c.json(
			{ error: "days must be 30 when given", code: "INVALID_DAYS" },
			400,
		);
	}

	const db = getDb();
	const now = new Date();
	const currentHourMs = Math.floor(now.getTime() / 3_600_000) * 3_600_000;
	const bandStart = new Date(currentHourMs - BAND_DAYS * 24 * 3_600_000);
	const todayMs = Math.floor(now.getTime() / 86_400_000) * 86_400_000;
	const daysStart = new Date(todayMs - 29 * 86_400_000);
	const [grouped, byEventTypeRows, waitingRow, nextAttemptRow, deliveryHours] =
		await Promise.all([
			db
				.selectFrom("webhook_outbox")
				.select([
					// `AT TIME ZONE 'UTC'` on both sides makes the truncation a UTC
					// hour boundary regardless of the session's timezone setting.
					sql<Date>`date_trunc('hour', created_at AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'`.as(
						"hour",
					),
					"status",
					db.fn.countAll<string>().as("n"),
				])
				.where("webhook_id", "=", sub.id)
				.where("created_at", ">=", sql<Date>`now() - interval '168 hours'`)
				.groupBy(
					sql`date_trunc('hour', created_at AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'`,
				)
				.groupBy("status")
				.execute(),
			db
				.selectFrom("webhook_outbox")
				.select(["event_type", db.fn.countAll<string>().as("n")])
				.where("webhook_id", "=", sub.id)
				.where("created_at", ">=", sql<Date>`now() - interval '168 hours'`)
				.groupBy("event_type")
				.execute(),
			db
				.selectFrom("webhook_outbox")
				.select(db.fn.countAll<string>().as("n"))
				.where("webhook_id", "=", sub.id)
				.where("status", "=", "pending")
				.executeTakeFirst(),
			db
				.selectFrom("webhook_outbox")
				.select(({ fn }) => fn.min("next_attempt_at").as("next_attempt_at"))
				.where("webhook_id", "=", sub.id)
				.where("status", "=", "pending")
				.executeTakeFirst(),
			// Delivered/failed attempts per UTC hour, counted when each attempt was
			// recorded: one primary-key range read feeds the failed series, the usual
			// band and the 30 daily totals.
			db
				.selectFrom("webhook_delivery_hours")
				.select(["hour", "delivered", "failed"])
				.where("webhook_id", "=", sub.id)
				.where("hour", ">=", daysStart)
				.orderBy("hour")
				.execute(),
		]);

	const byEventType: Record<string, number> = {};
	for (const row of byEventTypeRows) {
		byEventType[row.event_type] = Number(row.n);
	}

	const byHour = new Map<
		string,
		{ delivered: number; waiting: number; gaveUp: number }
	>();
	for (const row of grouped) {
		const hourIso = row.hour.toISOString();
		const key = ACTIVITY_KEY_BY_STATUS[row.status as OutboxStatus];
		const bucket = byHour.get(hourIso) ?? {
			delivered: 0,
			waiting: 0,
			gaveUp: 0,
		};
		bucket[key] += Number(row.n);
		byHour.set(hourIso, bucket);
	}

	const hourBuckets = hourBucketsUtc(now, ACTIVITY_HOURS);
	const firstHourMs = currentHourMs - (ACTIVITY_HOURS - 1) * 3_600_000;
	const failedPerHour = new Array<number>(ACTIVITY_HOURS).fill(0);
	const bandCounts = new Map<string, number>();
	const days: WebhookActivityDay[] = Array.from({ length: 30 }, (_, i) => ({
		day: new Date(daysStart.getTime() + i * 86_400_000)
			.toISOString()
			.slice(0, 10),
		delivered: 0,
		failed: 0,
	}));
	for (const row of deliveryHours) {
		const hourMs = row.hour.getTime();
		const dayBucket =
			days[Math.floor((hourMs - daysStart.getTime()) / 86_400_000)];
		if (dayBucket) {
			dayBucket.delivered += row.delivered;
			dayBucket.failed += row.failed;
		}
		if (hourMs >= bandStart.getTime() && hourMs < currentHourMs) {
			bandCounts.set(row.hour.toISOString(), row.delivered);
		}
		if (hourMs >= firstHourMs) {
			failedPerHour[(hourMs - firstHourMs) / 3_600_000] = row.failed;
		}
	}
	const hours = hourBuckets.map((hour, i) => ({
		hour,
		...(byHour.get(hour) ?? { delivered: 0, waiting: 0, gaveUp: 0 }),
		failed: failedPerHour[i] ?? 0,
	}));

	const usualByHourOfDay = usualBand(bandCounts, now);

	return c.json({
		hours,
		waiting: Number(waitingRow?.n ?? 0),
		nextAttemptAt: nextAttemptRow?.next_attempt_at
			? (nextAttemptRow.next_attempt_at as Date).toISOString()
			: null,
		lastSuccessAt: sub.last_success_at?.toISOString() ?? null,
		byEventType,
		usualByHourOfDay,
		days,
	});
});

app.get("/:id/deliveries/:deliveryId", async (c) => {
	const accountId = getTenantScopedAccountId(c);
	if (accountId === null) return c.json({ error: "Unauthorized" }, 401);
	const sub = await getWebhook(getDb(), accountId, c.req.param("id"));
	if (!sub) return c.json({ error: "Webhook not found" }, 404);

	const deliveryId = c.req.param("deliveryId");
	if (!UUID_RE.test(deliveryId)) {
		return c.json({ error: "deliveryId must be a UUID" }, 400);
	}

	const row = await getDb()
		.selectFrom("webhook_deliveries as d")
		.leftJoin("webhook_outbox as o", "o.id", "d.outbox_id")
		.select([
			"d.id",
			"d.attempt",
			"d.status_code",
			"d.duration_ms",
			"d.dispatched_at",
			"d.error_message",
			"d.response_body",
			"d.response_headers",
			"d.outbox_id",
			"d.tx_id",
			"d.block_height",
			"d.block_time",
			"d.event_index",
			"o.status",
			"o.event_type",
			"o.payload",
		])
		.where("d.id", "=", deliveryId)
		.where("d.webhook_id", "=", sub.id)
		.executeTakeFirst();
	if (!row) return c.json({ error: "Delivery not found" }, 404);

	return c.json({
		id: row.id,
		attempt: row.attempt,
		statusCode: row.status_code,
		durationMs: row.duration_ms,
		dispatchedAt: row.dispatched_at.toISOString(),
		errorMessage: row.error_message,
		responseBody: row.response_body,
		responseHeaders: row.response_headers,
		outboxId: row.outbox_id,
		outboxStatus: row.status ?? null,
		eventType: row.event_type,
		txId: row.tx_id,
		blockHeight: row.block_height === null ? null : Number(row.block_height),
		blockTime: row.block_time === null ? null : row.block_time.toISOString(),
		eventIndex: row.event_index,
		payload: row.payload ?? null,
	});
});

app.get("/:id/dead", async (c) => {
	const accountId = getTenantScopedAccountId(c);
	if (accountId === null) return c.json({ error: "Unauthorized" }, 401);
	const sub = await getWebhook(getDb(), accountId, c.req.param("id"));
	if (!sub) return c.json({ error: "Webhook not found" }, 404);

	// Rows a reorg orphaned stay dead (the event left the chain), so they are
	// counted apart instead of listed as requeueable.
	const db = getDb();
	const [rows, orphaned] = await Promise.all([
		db
			.selectFrom("webhook_outbox")
			.selectAll()
			.where("webhook_id", "=", sub.id)
			.where("status", "=", "dead")
			.where(notReorgOrphaned)
			.orderBy("failed_at", "desc")
			.limit(100)
			.execute(),
		db
			.selectFrom("webhook_outbox")
			.select(sql<string>`count(*)`.as("n"))
			.where("webhook_id", "=", sub.id)
			.where("status", "=", "dead")
			.where("dead_reason", "=", "orphaned")
			.executeTakeFirstOrThrow(),
	]);
	return c.json({
		orphanedByReorg: Number(orphaned.n),
		data: rows.map((r) => ({
			id: r.id,
			eventType: r.event_type,
			attempt: r.attempt,
			blockHeight: Number(r.block_height),
			txId: r.tx_id,
			payload: r.payload,
			failedAt: r.failed_at?.toISOString() ?? null,
			createdAt: r.created_at.toISOString(),
		})),
	});
});

app.post("/:id/dead/:outboxId/requeue", async (c) => {
	const accountId = getTenantScopedAccountId(c);
	if (accountId === null) return c.json({ error: "Unauthorized" }, 401);
	const outboxId = c.req.param("outboxId");
	if (!isWebhookId(outboxId)) {
		return c.json({ error: "Dead row not found" }, 404);
	}
	const sub = await getWebhook(getDb(), accountId, c.req.param("id"));
	if (!sub) return c.json({ error: "Webhook not found" }, 404);

	const updated = await casTransition<OutboxStatus, { id: string }>(getDb(), {
		table: "webhook_outbox",
		id: outboxId,
		from: ["dead"],
		to: "pending",
		stampUpdatedAt: false,
		set: { ...REQUEUE_FIELDS, next_attempt_at: new Date() },
		where: sql`webhook_id = ${sub.id} AND (dead_reason IS NULL OR dead_reason != 'orphaned')`,
		returning: ["id"],
	});
	if (!updated) return c.json({ error: "Dead row not found" }, 404);
	return c.json({ ok: true });
});

app.post("/:id/dead/requeue", async (c) => {
	const accountId = getTenantScopedAccountId(c);
	if (accountId === null) return c.json({ error: "Unauthorized" }, 401);

	const raw = await c.req.text();
	let body: unknown = {};
	if (raw.trim() !== "") {
		try {
			body = JSON.parse(raw);
		} catch {
			throw new InvalidJSONError();
		}
	}
	const parsed = RequeueDeadRequestSchema.safeParse(body);
	if (!parsed.success) {
		const details = formatWebhookSchemaErrors(parsed.error);
		return c.json({ error: details.join("; "), details }, 400);
	}
	const { replayId, since } = parsed.data;

	const db = getDb();
	const sub = await getWebhook(db, accountId, c.req.param("id"));
	if (!sub) return c.json({ error: "Webhook not found" }, 404);

	outboxMachine.assert("dead", "pending");
	let q = db
		.updateTable("webhook_outbox")
		.set({ status: "pending", ...REQUEUE_FIELDS, next_attempt_at: new Date() })
		.where("webhook_id", "=", sub.id)
		.where("status", "=", "dead")
		.where(notReorgOrphaned);
	if (replayId) q = q.where("replay_id", "=", replayId);
	if (since) q = q.where("failed_at", ">=", new Date(since));
	const requeued = Number((await q.executeTakeFirst()).numUpdatedRows ?? 0);

	if (replayId && requeued > 0) {
		const restarted = await restartReplay(db, sub.id, replayId);
		if (!restarted) {
			logger.info("Requeued dead rows of a replay that is not settled", {
				webhookId: sub.id,
				replayId,
			});
		}
	}
	return c.json({ requeued });
});

app.get("/:id/replays", async (c) => {
	const accountId = getTenantScopedAccountId(c);
	if (accountId === null) return c.json({ error: "Unauthorized" }, 401);
	const db = getDb();
	const sub = await getWebhook(db, accountId, c.req.param("id"));
	if (!sub) return c.json({ error: "Webhook not found" }, 404);

	const [data, state, deadCount] = await Promise.all([
		listWebhookReplays(db, sub.id, 10),
		db
			.selectFrom("trigger_evaluator_state")
			.select("last_processed_block")
			.executeTakeFirst(),
		deadSince(db, sub.id, sub.last_success_at),
	]);
	const tip = state ? Number(state.last_processed_block) : null;
	const presets =
		tip === null
			? []
			: await Promise.all(
					REPLAY_PRESET_BLOCKS.map(async (blocks) => {
						const fromBlock = Math.max(0, tip - blocks + 1);
						return {
							blocks,
							fromBlock,
							toBlock: tip,
							knownEvents: await knownEventsInRange(db, sub.id, fromBlock, tip),
						};
					}),
				);
	const ranges: ReplayRanges = {
		tip,
		presets,
		deadSinceFailing: {
			since: sub.last_success_at?.toISOString() ?? null,
			count: deadCount,
		},
	};
	return c.json({ data, ranges });
});

app.get("/:id/replays/:replayId", async (c) => {
	const accountId = getTenantScopedAccountId(c);
	if (accountId === null) return c.json({ error: "Unauthorized" }, 401);
	const db = getDb();
	const sub = await getWebhook(db, accountId, c.req.param("id"));
	if (!sub) return c.json({ error: "Webhook not found" }, 404);

	const progress = await readReplay(db, sub.id, c.req.param("replayId"));
	if (!progress) return c.json({ error: "Replay not found" }, 404);
	return c.json(progress);
});

app.post("/:id/replay", async (c) => {
	const accountId = getTenantScopedAccountId(c);
	if (accountId === null) return c.json({ error: "Unauthorized" }, 401);
	if (isTestnetWebhookStack()) {
		return c.json(
			{
				error: "Replay isn't available for testnet webhooks",
				code: "TESTNET_REPLAY_UNAVAILABLE",
			},
			400,
		);
	}

	let body: Record<string, unknown>;
	try {
		body = await c.req.json();
	} catch {
		throw new InvalidJSONError();
	}
	const parsed = ReplayWebhookRequestSchema.safeParse(body);
	if (!parsed.success) {
		const details = formatWebhookSchemaErrors(parsed.error);
		return c.json({ error: details.join("; "), details }, 400);
	}
	const { fromBlock, toBlock, force } = parsed.data;

	try {
		const result = await replayWebhook({
			accountId,
			webhookId: c.req.param("id"),
			fromBlock,
			toBlock,
			replayIdSuffix: force,
		});
		return c.json(result, 202);
	} catch (err) {
		if (err instanceof ReplayInProgressError) {
			return c.json({ error: err.message }, 409);
		}
		if (err instanceof WebhookOutboxCapError) {
			return c.json(
				{ error: err.message, code: "WEBHOOK_OUTBOX_CAP", limit: err.cap },
				429,
			);
		}
		const msg = getErrorMessage(err);
		if (msg === "Webhook not found") {
			return c.json({ error: msg }, 404);
		}
		if (isKnownReplayError(msg)) {
			return c.json({ error: msg }, 400);
		}
		logger.error("replayWebhook failed", { error: msg });
		return c.json(
			{ error: "Internal Server Error", code: "INTERNAL_ERROR" },
			500,
		);
	}
});

app.delete("/:id", async (c) => {
	const accountId = getTenantScopedAccountId(c);
	if (accountId === null) return c.json({ error: "Unauthorized" }, 401);
	const ok = await deleteWebhook(getDb(), accountId, c.req.param("id"));
	if (!ok) return c.json({ error: "Webhook not found" }, 404);
	await notifyWebhooksChanged(getDb(), accountId);
	return c.json({ ok: true });
});

export default app;
