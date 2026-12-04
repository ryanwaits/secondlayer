import {
	type ExpressionBuilder,
	type ExpressionWrapper,
	type Kysely,
	type SqlBool,
	sql,
} from "kysely";
import { generateSecret } from "../../crypto/hmac.ts";
import { decryptSecret, encryptSecret } from "../../crypto/secrets.ts";
import { isWebhookAccountScoped } from "../../mode.ts";
import { hasStateTrigger } from "../../schemas/chain-triggers.ts";
import { type Machine, casTransition, defineMachine } from "../transition.ts";
import type {
	Database,
	InsertWebhook,
	OutboxStatus,
	UpdateWebhook,
	Webhook,
	WebhookFormat,
	WebhookStatus,
} from "../types.ts";

/**
 * Webhook CRUD. `signing_secret_enc` is transparently encrypted via
 * `encryptSecret`/`decryptSecret`. Plaintext secrets only leave via the
 * return value of `create` (one-time display) and `rotateSecret`.
 */

export interface CreateWebhookInput {
	accountId: string;
	projectId?: string | null;
	name: string;
	/** Chain-trigger filter array. */
	triggers: unknown;
	format?: WebhookFormat;
	url: string;
	authConfig?: unknown;
	maxRetries?: number;
	timeoutMs?: number;
	concurrency?: number;
}

export interface CreateWebhookResult {
	webhook: Webhook;
	/** Plaintext signing secret — surfaced once, never stored decrypted. */
	signingSecret: string;
}

export async function createWebhook(
	db: Kysely<Database>,
	input: CreateWebhookInput,
): Promise<CreateWebhookResult> {
	const signingSecret = generateSecret();
	const row: InsertWebhook = {
		account_id: isWebhookAccountScoped() ? input.accountId : "",
		project_id: input.projectId ?? null,
		name: input.name,
		status: "active",
		kind: "chain",
		triggers: input.triggers,
		format: input.format ?? "standard-webhooks",
		url: input.url,
		signing_secret_enc: encryptSecret(signingSecret),
		auth_config: input.authConfig ?? {},
		...(input.maxRetries !== undefined
			? { max_retries: input.maxRetries }
			: {}),
		...(input.timeoutMs !== undefined ? { timeout_ms: input.timeoutMs } : {}),
		...(input.concurrency !== undefined
			? { concurrency: input.concurrency }
			: {}),
	};
	const webhook = await db
		.insertInto("webhooks")
		.values(row)
		.returningAll()
		.executeTakeFirstOrThrow();
	return { webhook, signingSecret };
}

export async function listWebhooks(
	db: Kysely<Database>,
	accountId: string,
	opts?: { limit?: number; offset?: number },
): Promise<Webhook[]> {
	let q = db
		.selectFrom("webhooks")
		.selectAll()
		.orderBy("created_at", "desc")
		.orderBy("id", "desc");
	if (isWebhookAccountScoped()) q = q.where("account_id", "=", accountId);
	if (opts?.limit !== undefined) q = q.limit(opts.limit);
	if (opts?.offset !== undefined) q = q.offset(opts.offset);
	return q.execute();
}

/**
 * All active chain webhooks across every account — the input to the global
 * trigger evaluator (one loop serves them all).
 */
export async function listActiveChainWebhooks(
	db: Kysely<Database>,
): Promise<Webhook[]> {
	return db
		.selectFrom("webhooks")
		.selectAll()
		.where("kind", "=", "chain")
		.where("status", "=", "active")
		.execute();
}

/** Webhook ids are UUIDs. Any other string names no webhook, and passing it
 *  to the uuid column would make Postgres throw (a 500 for a typo'd URL). */
const WEBHOOK_ID_RE =
	/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isWebhookId = (id: string): boolean => WEBHOOK_ID_RE.test(id);

/** `last_error` prefix a reorg writes next to `dead_reason = 'orphaned'`, for
 *  humans reading the row. Code reads `dead_reason`, never this text. */
export const REORG_ORPHANED_ERROR_PREFIX = "orphaned by reorg at ";

/** `where` predicate keeping only outbox rows a reorg did NOT orphan. An
 *  orphaned row must stay dead: resending it would deliver an event the chain
 *  no longer contains. */
export function notReorgOrphaned(
	eb: ExpressionBuilder<Database, "webhook_outbox">,
): ExpressionWrapper<Database, "webhook_outbox", SqlBool> {
	return eb.or([
		eb("dead_reason", "is", null),
		eb("dead_reason", "!=", "orphaned"),
	]);
}

export async function getWebhook(
	db: Kysely<Database>,
	accountId: string,
	id: string,
): Promise<Webhook | null> {
	if (!isWebhookId(id)) return null;
	let q = db.selectFrom("webhooks").selectAll().where("id", "=", id);
	if (isWebhookAccountScoped()) q = q.where("account_id", "=", accountId);
	return (await q.executeTakeFirst()) ?? null;
}

export async function getWebhookByName(
	db: Kysely<Database>,
	accountId: string,
	name: string,
): Promise<Webhook | null> {
	let q = db.selectFrom("webhooks").selectAll().where("name", "=", name);
	if (isWebhookAccountScoped()) q = q.where("account_id", "=", accountId);
	return (await q.executeTakeFirst()) ?? null;
}

export interface UpdateWebhookInput {
	name?: string;
	format?: WebhookFormat;
	url?: string;
	authConfig?: unknown;
	maxRetries?: number;
	timeoutMs?: number;
	concurrency?: number;
}

export async function updateWebhook(
	db: Kysely<Database>,
	accountId: string,
	id: string,
	patch: UpdateWebhookInput,
): Promise<Webhook | null> {
	if (!isWebhookId(id)) return null;
	const update: UpdateWebhook = { updated_at: new Date() };
	if (patch.name !== undefined) update.name = patch.name;
	if (patch.format !== undefined) update.format = patch.format;
	if (patch.url !== undefined) update.url = patch.url;
	if (patch.authConfig !== undefined) update.auth_config = patch.authConfig;
	if (patch.maxRetries !== undefined) update.max_retries = patch.maxRetries;
	if (patch.timeoutMs !== undefined) update.timeout_ms = patch.timeoutMs;
	if (patch.concurrency !== undefined) update.concurrency = patch.concurrency;

	let q = db.updateTable("webhooks").set(update).where("id", "=", id);
	if (isWebhookAccountScoped()) q = q.where("account_id", "=", accountId);
	return (await q.returningAll().executeTakeFirst()) ?? null;
}

/** Webhook status machine. Both moves are idempotent so a repeated pause or
 *  resume call succeeds; the circuit breaker only trips an `active` row. */
export const webhookMachine: Machine<WebhookStatus> =
	defineMachine<WebhookStatus>({
		states: ["active", "paused"],
		transitions: { active: ["active", "paused"], paused: ["active", "paused"] },
	});

export const OUTBOX_STATES = [
	"pending",
	"delivered",
	"dead",
] as const satisfies readonly OutboxStatus[];

/** Outbox row machine. A failed attempt that will retry stays `pending`; requeue moves a `dead` row back. */
export const outboxMachine: Machine<OutboxStatus> = defineMachine<OutboxStatus>(
	{
		states: OUTBOX_STATES,
		transitions: {
			pending: ["pending", "delivered", "dead"],
			dead: ["pending"],
		},
	},
);

/** Pause (always as the customer: `pause_reason = 'user'`, even over a circuit
 *  pause) or resume. Either ends any circuit incident. */
export async function toggleWebhookStatus(
	db: Kysely<Database>,
	accountId: string,
	id: string,
	status: WebhookStatus,
): Promise<Webhook | null> {
	if (!(await getWebhook(db, accountId, id))) return null;
	return casTransition<WebhookStatus, Webhook>(db, {
		table: "webhooks",
		id,
		from: webhookMachine.states,
		to: status,
		set: {
			pause_reason: status === "paused" ? "user" : null,
			circuit_failures: 0,
			circuit_opened_at: null,
		},
	});
}

/** Pause the account's active webhooks that read contract state, with
 *  `pause_reason = 'plan'`: its Contract state plan ended. Returns every
 *  webhook of the account now paused for that reason, so a repeated call
 *  reports the same set. */
export async function pauseStateWebhooksForPlan(
	db: Kysely<Database>,
	accountId: string,
): Promise<{ id: string; name: string }[]> {
	const readsState = (w: Webhook) =>
		Array.isArray(w.triggers) &&
		hasStateTrigger(
			(w.triggers as unknown[]).filter(
				(t): t is { type: string } =>
					typeof (t as { type?: unknown } | null)?.type === "string",
			),
		);
	for (const webhook of await listWebhooks(db, accountId)) {
		if (webhook.status !== "active" || !readsState(webhook)) continue;
		await casTransition<WebhookStatus, Webhook>(db, {
			table: "webhooks",
			id: webhook.id,
			from: ["active"],
			to: "paused",
			set: { pause_reason: "plan" },
		});
	}
	return (await listWebhooks(db, accountId))
		.filter((w) => w.status === "paused" && w.pause_reason === "plan")
		.map((w) => ({ id: w.id, name: w.name }));
}

/** Rows removed per statement. Small enough that one batch stays well
 *  under the API idle timeout, and each batch commits on its own so a
 *  client that gives up keeps the rows already removed. */
const WEBHOOK_DELETE_BATCH = 5_000;

/** Delete a webhook's deliveries, then its outbox, in batches.
 *
 *  Deliveries go first. The outbox FK is `ON DELETE SET NULL`, so deleting
 *  an outbox row updates every delivery that points at it. Doing that for
 *  a high-volume chain webhook (on the order of 1e5 `stx_transfer` rows)
 *  sequential-scans `webhook_deliveries` once per outbox row unless
 *  `webhook_deliveries_outbox_id_idx` (migration 0149) is present, and the
 *  scan still reads dead tuples until vacuum. That single cascaded
 *  `DELETE FROM webhooks` runs past the API's 90s idle timeout: the socket
 *  closes, the gateway returns 502, and a retry queues on the same lock.
 *
 *  Batches are separate statements. A timed-out request leaves a smaller
 *  webhook, and the next delete finishes it. */
async function deleteWebhookChildren(
	db: Kysely<Database>,
	webhookId: string,
): Promise<void> {
	for (const table of ["webhook_deliveries", "webhook_outbox"] as const) {
		for (;;) {
			const result = await sql`
				DELETE FROM ${sql.table(table)}
				WHERE id IN (
					SELECT id FROM ${sql.table(table)}
					WHERE webhook_id = ${webhookId}
					LIMIT ${WEBHOOK_DELETE_BATCH}
				)
			`.execute(db);
			if (Number(result.numAffectedRows ?? 0n) === 0) break;
		}
	}
}

export async function deleteWebhook(
	db: Kysely<Database>,
	accountId: string,
	id: string,
): Promise<boolean> {
	if (!isWebhookId(id)) return false;
	let owned = db.selectFrom("webhooks").select("id").where("id", "=", id);
	if (isWebhookAccountScoped())
		owned = owned.where("account_id", "=", accountId);
	const row = await owned.executeTakeFirst();
	if (!row) return false;

	// Stop the emitter claiming new rows before the children go.
	await casTransition(db, {
		table: "webhooks",
		id,
		from: ["active"],
		to: "paused",
		set: { pause_reason: "user" },
	});
	await deleteWebhookChildren(db, id);

	let q = db.deleteFrom("webhooks").where("id", "=", id);
	if (isWebhookAccountScoped()) q = q.where("account_id", "=", accountId);
	const res = await q.executeTakeFirst();
	return Number(res.numDeletedRows ?? 0) > 0;
}

export interface RotateSecretResult {
	webhook: Webhook;
	signingSecret: string;
}

export async function rotateWebhookSecret(
	db: Kysely<Database>,
	accountId: string,
	id: string,
): Promise<RotateSecretResult | null> {
	if (!isWebhookId(id)) return null;
	const signingSecret = generateSecret();
	let q = db
		.updateTable("webhooks")
		.set({
			signing_secret_enc: encryptSecret(signingSecret),
			updated_at: new Date(),
		})
		.where("id", "=", id);
	if (isWebhookAccountScoped()) q = q.where("account_id", "=", accountId);
	const row = await q.returningAll().executeTakeFirst();
	if (!row) return null;
	return { webhook: row, signingSecret };
}

/** Decrypt a webhook's signing secret for HMAC signing at emit time. */
export function getWebhookSigningSecret(webhook: Webhook): string {
	return decryptSecret(webhook.signing_secret_enc);
}

/** Fire `webhooks:changed` notify so the emitter hot-reloads its cache. */
export async function notifyWebhooksChanged(
	db: Kysely<Database>,
	accountId: string,
): Promise<void> {
	await sql`SELECT pg_notify('webhooks:changed', ${accountId})`.execute(db);
}
