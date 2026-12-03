#!/usr/bin/env bun
/**
 * Moves one account's webhooks from its own tenant stack to the shared mainnet
 * webhook stack. Runs on the workload host, which reaches every tenant's
 * Postgres at `TENANT_PG_IP`.
 *
 * Usage:
 *   bun scripts/ops/move-webhooks-to-shared-stack.ts \
 *     --account <account uuid> \
 *     --from $TENANT_SECRETS_ROOT/<account acct8>/.env \
 *     --to $TENANT_SECRETS_ROOT/<shared stack acct8>/.env \
 *     [--apply]
 *
 * Dry run by default: prints what would move and changes nothing. `--apply`
 * copies, per webhook in one transaction: the webhook (owned by `--account`,
 * signing secret and any `auth_config.tokenEnc` re-sealed under the shared
 * stack's key in memory, never printed), its replays, outbox rows (pending
 * rows unlocked), delivery log and hourly counts. The shared stack's trigger
 * cursor rewinds to the source's when the source is behind, so no event
 * between the two is missed; `(webhook_id, dedup_key)` keeps every other
 * webhook from a second delivery.
 *
 * Idempotent: a webhook already on the shared stack is skipped whole. A
 * webhook whose name the account already uses there is reported and skipped.
 *
 * Order: stop the source stack's `webhook-service` first, so its cursor and
 * outbox hold still while they are read. Exit 0 moved or nothing to move, 1
 * refused or failed.
 */
import { resealSecret } from "@secondlayer/shared/crypto/secrets";
import postgres from "postgres";

type Sql = ReturnType<typeof postgres>;
type Row = Record<string, unknown>;

export interface StackEnd {
	sql: Sql;
	secretsKeyHex: string;
}

export interface MovePlan {
	webhooks: number;
	alreadyMoved: string[];
	nameConflicts: string[];
	toMove: string[];
	unfinishedReplays: number;
	sourceCursor: number;
	targetCursor: number;
}

export interface MoveResult extends MovePlan {
	moved: string[];
	cursorRewoundTo: number | null;
}

export function parseEnvText(text: string): Record<string, string> {
	const env: Record<string, string> = {};
	for (const line of text.split("\n")) {
		const match = line.match(/^\s*([A-Z0-9_]+)=(.*)$/);
		if (match?.[1]) env[match[1]] = match[2]?.trim() ?? "";
	}
	return env;
}

/** The stack's database URL and secrets key, from its tenant `.env`. A
 *  `DATABASE_URL` in the file wins over the derived `TENANT_PG_IP` URL. */
export function stackFromEnv(env: Record<string, string>): {
	url: string;
	secretsKeyHex: string;
	shared: boolean;
	network: string;
} {
	const secretsKeyHex = env.SECONDLAYER_SECRETS_KEY;
	if (!secretsKeyHex) throw new Error("SECONDLAYER_SECRETS_KEY missing");
	const url =
		env.DATABASE_URL ||
		(env.POSTGRES_PASSWORD && env.TENANT_PG_IP
			? `postgres://secondlayer:${encodeURIComponent(env.POSTGRES_PASSWORD)}@${env.TENANT_PG_IP}:5432/secondlayer`
			: "");
	if (!url) throw new Error("POSTGRES_PASSWORD and TENANT_PG_IP missing");
	return {
		url,
		secretsKeyHex,
		shared: env.SHARED_WEBHOOK_STACK === "true",
		network: env.STACKS_NETWORK || "mainnet",
	};
}

async function cursorOf(sql: Sql): Promise<number> {
	const [row] = await sql<{ last_processed_block: string }[]>`
		SELECT last_processed_block FROM trigger_evaluator_state WHERE id = true
	`;
	return row ? Number(row.last_processed_block) : 0;
}

export async function planMove(
	source: StackEnd,
	target: StackEnd,
	accountId: string,
): Promise<MovePlan> {
	const webhooks = await source.sql<{ id: string; name: string }[]>`
		SELECT id, name FROM webhooks ORDER BY created_at
	`;
	const ids = webhooks.map((w) => w.id);
	const onTarget = ids.length
		? await target.sql<{ id: string; account_id: string; name: string }[]>`
			SELECT id, account_id, name FROM webhooks
			WHERE id = ANY(${ids}::uuid[])
			   OR (account_id = ${accountId} AND name = ANY(${webhooks.map((w) => w.name)}))
		`
		: [];
	const movedIds = new Set(onTarget.map((w) => w.id));
	const takenNames = new Set(
		onTarget
			.filter((w) => w.account_id === accountId && !ids.includes(w.id))
			.map((w) => w.name),
	);
	const alreadyMoved = webhooks.filter((w) => movedIds.has(w.id));
	const nameConflicts = webhooks.filter(
		(w) => !movedIds.has(w.id) && takenNames.has(w.name),
	);
	const toMove = webhooks.filter(
		(w) => !movedIds.has(w.id) && !takenNames.has(w.name),
	);
	const [replays] = await source.sql<{ n: string }[]>`
		SELECT count(*) AS n FROM webhook_replays
		WHERE status IN ('scanning', 'running')
	`;
	return {
		webhooks: webhooks.length,
		alreadyMoved: alreadyMoved.map((w) => w.name),
		nameConflicts: nameConflicts.map((w) => w.name),
		toMove: toMove.map((w) => w.id),
		unfinishedReplays: Number(replays?.n ?? 0),
		sourceCursor: await cursorOf(source.sql),
		targetCursor: await cursorOf(target.sql),
	};
}

function resealAuthConfig(
	authConfig: unknown,
	fromKeyHex: string,
	toKeyHex: string,
): unknown {
	const cfg = authConfig as { tokenEnc?: unknown } | null;
	if (typeof cfg?.tokenEnc !== "string") return authConfig;
	const moved = resealSecret(
		Buffer.from(cfg.tokenEnc, "base64"),
		fromKeyHex,
		toKeyHex,
	);
	return { ...cfg, tokenEnc: moved.toString("base64") };
}

async function insertRows(trx: Sql, table: string, rows: Row[]): Promise<void> {
	if (rows.length === 0) return;
	const columns = Object.keys(rows[0] as Row);
	for (let i = 0; i < rows.length; i += 500) {
		await trx`
			INSERT INTO ${trx(table)} ${trx(rows.slice(i, i + 500), ...columns)}
			ON CONFLICT DO NOTHING
		`;
	}
}

function jsonColumns(rows: Row[], columns: string[], trx: Sql): Row[] {
	return rows.map((row) => {
		const next = { ...row };
		for (const column of columns) {
			if (next[column] !== null && next[column] !== undefined) {
				next[column] = trx.json(next[column] as postgres.JSONValue);
			}
		}
		return next;
	});
}

interface SourceWebhook {
	webhook: Row;
	replays: Row[];
	outbox: Row[];
	deliveries: Row[];
	hours: Row[];
}

async function readSourceWebhook(
	source: StackEnd,
	target: StackEnd,
	accountId: string,
	webhookId: string,
): Promise<SourceWebhook | null> {
	const [webhook] = await source.sql<Row[]>`
		SELECT * FROM webhooks WHERE id = ${webhookId}
	`;
	if (!webhook) return null;
	const outbox = await source.sql<Row[]>`
		SELECT * FROM webhook_outbox WHERE webhook_id = ${webhookId}
	`;
	return {
		webhook: {
			...webhook,
			account_id: accountId,
			signing_secret_enc: resealSecret(
				webhook.signing_secret_enc as Buffer,
				source.secretsKeyHex,
				target.secretsKeyHex,
			),
			auth_config: resealAuthConfig(
				webhook.auth_config,
				source.secretsKeyHex,
				target.secretsKeyHex,
			),
		},
		replays: await source.sql<Row[]>`
			SELECT * FROM webhook_replays WHERE webhook_id = ${webhookId}
		`,
		outbox: outbox.map((row) =>
			row.status === "pending"
				? { ...row, locked_by: null, locked_until: null }
				: row,
		),
		deliveries: await source.sql<Row[]>`
			SELECT * FROM webhook_deliveries WHERE webhook_id = ${webhookId}
		`,
		hours: await source.sql<Row[]>`
			SELECT * FROM webhook_delivery_hours WHERE webhook_id = ${webhookId}
		`,
	};
}

async function insertWebhook(trx: Sql, moved: SourceWebhook): Promise<boolean> {
	const inserted = await trx`
		INSERT INTO webhooks ${trx(jsonColumns([moved.webhook], ["triggers", "auth_config"], trx))}
		ON CONFLICT DO NOTHING
		RETURNING id
	`;
	if (inserted.length === 0) return false;
	await insertRows(trx, "webhook_replays", moved.replays);
	await insertRows(
		trx,
		"webhook_outbox",
		jsonColumns(moved.outbox, ["row_pk", "payload"], trx),
	);
	await insertRows(
		trx,
		"webhook_deliveries",
		jsonColumns(moved.deliveries, ["response_headers"], trx),
	);
	if (moved.hours.length > 0) {
		await trx`
			INSERT INTO webhook_delivery_hours ${trx(moved.hours)}
			ON CONFLICT (webhook_id, hour) DO UPDATE
			SET delivered = EXCLUDED.delivered, failed = EXCLUDED.failed
		`;
	}
	return true;
}

function earlierCursor(a: string | null, b: string | null): string | null {
	if (a === null || b === null) return a ?? b;
	const [ah = 0, ai = 0] = a.split(":").map(Number);
	const [bh = 0, bi = 0] = b.split(":").map(Number);
	return ah < bh || (ah === bh && ai <= bi) ? a : b;
}

function earlier<T extends Date | string>(a: T | null, b: T | null): T | null {
	if (a === null || b === null) return a ?? b;
	const value = (v: T) => (v instanceof Date ? v.getTime() : Number(v));
	return value(a) <= value(b) ? a : b;
}

/** Rewinds the shared stack's trigger cursors to the source's where the
 *  source is behind, with a generation bump so a batch the evaluator loaded
 *  before the rewind rolls back. `to` is the row the caller locked. Returns
 *  the block cursor it set, or null when the shared stack was not ahead. */
async function rewindTargetCursor(
	trx: Sql,
	from: Row,
	to: Row | undefined,
): Promise<number | null> {
	const fromBlock = Number(from.last_processed_block);
	const toBlock = Number(to?.last_processed_block ?? 0);
	if (to && toBlock > 0 && toBlock <= fromBlock) return null;
	const next = {
		last_processed_block: fromBlock,
		last_settlement_scan_at: earlier(
			from.last_settlement_scan_at as Date | null,
			(to?.last_settlement_scan_at ?? null) as Date | null,
		),
		last_settlement_scan_seq: earlier(
			from.last_settlement_scan_seq as string | null,
			(to?.last_settlement_scan_seq ?? null) as string | null,
		),
		bitcoin_last_cursor: earlierCursor(
			from.bitcoin_last_cursor as string | null,
			(to?.bitcoin_last_cursor ?? null) as string | null,
		),
	};
	if (!to) {
		await trx`INSERT INTO trigger_evaluator_state ${trx({ id: true, ...next })}`;
	} else {
		await trx`
			UPDATE trigger_evaluator_state
			SET ${trx(next)},
			    reorg_generation = reorg_generation + 1,
			    updated_at = now()
			WHERE id = true
		`;
	}
	return fromBlock;
}

/** Copies every webhook in the plan and rewinds the cursor in one target
 *  transaction that holds the evaluator's row lock throughout, so no batch
 *  can advance past the source cursor between the copy and the rewind. */
export async function moveWebhooks(
	source: StackEnd,
	target: StackEnd,
	accountId: string,
	apply: boolean,
): Promise<MoveResult> {
	const plan = await planMove(source, target, accountId);
	if (!apply || plan.toMove.length === 0) {
		return { ...plan, moved: [], cursorRewoundTo: null };
	}
	const read: SourceWebhook[] = [];
	for (const id of plan.toMove) {
		const webhook = await readSourceWebhook(source, target, accountId, id);
		if (webhook) read.push(webhook);
	}
	const [sourceState] = await source.sql<Row[]>`
		SELECT * FROM trigger_evaluator_state WHERE id = true
	`;
	return target.sql.begin(async (transaction) => {
		const trx = transaction as unknown as Sql;
		const [targetState] = await trx<Row[]>`
			SELECT * FROM trigger_evaluator_state WHERE id = true FOR UPDATE
		`;
		const moved: string[] = [];
		for (const webhook of read) {
			if (await insertWebhook(trx, webhook)) {
				moved.push(String(webhook.webhook.id));
			}
		}
		const cursorRewoundTo =
			moved.length > 0 && sourceState
				? await rewindTargetCursor(trx, sourceState, targetState)
				: null;
		return { ...plan, moved, cursorRewoundTo };
	});
}

export interface MoveArgs {
	accountId: string;
	from: string;
	to: string;
	apply: boolean;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function parseArgs(argv: string[]): MoveArgs | string {
	const value = (flag: string) => {
		const at = argv.indexOf(flag);
		return at >= 0 ? argv[at + 1] : undefined;
	};
	const accountId = value("--account");
	const from = value("--from");
	const to = value("--to");
	if (!accountId || !UUID.test(accountId)) return "--account <uuid> required";
	if (!from || !to) return "--from and --to <tenant .env> required";
	if (from === to) return "--from and --to must differ";
	return { accountId, from, to, apply: argv.includes("--apply") };
}

async function main(): Promise<number> {
	const args = parseArgs(process.argv.slice(2));
	if (typeof args === "string") {
		console.error(args);
		return 1;
	}
	const from = stackFromEnv(parseEnvText(await Bun.file(args.from).text()));
	const to = stackFromEnv(parseEnvText(await Bun.file(args.to).text()));
	if (!to.shared || to.network !== "mainnet") {
		console.error("--to is not the mainnet shared webhook stack");
		return 1;
	}
	if (from.shared) {
		console.error("--from is a shared webhook stack");
		return 1;
	}
	const source = {
		sql: postgres(from.url, { max: 1 }),
		secretsKeyHex: from.secretsKeyHex,
	};
	const target = {
		sql: postgres(to.url, { max: 1 }),
		secretsKeyHex: to.secretsKeyHex,
	};
	try {
		const result = await moveWebhooks(
			source,
			target,
			args.accountId,
			args.apply,
		);
		console.log(
			JSON.stringify(
				{
					mode: args.apply ? "apply" : "dry-run",
					webhooks: result.webhooks,
					to_move: result.toMove.length,
					moved: result.moved.length,
					already_moved: result.alreadyMoved,
					name_conflicts: result.nameConflicts,
					unfinished_replays: result.unfinishedReplays,
					source_cursor: result.sourceCursor,
					target_cursor: result.targetCursor,
					cursor_rewound_to: result.cursorRewoundTo,
				},
				null,
				2,
			),
		);
		return result.nameConflicts.length > 0 ? 1 : 0;
	} finally {
		await source.sql.end();
		await target.sql.end();
	}
}

if (import.meta.main) {
	main().then(
		(code) => process.exit(code),
		(err) => {
			console.error(err instanceof Error ? err.message : String(err));
			process.exit(1);
		},
	);
}
