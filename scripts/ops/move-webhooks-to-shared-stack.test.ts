import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
	createCipheriv,
	createDecipheriv,
	randomBytes,
	randomUUID,
} from "node:crypto";
import { generateSecretsKey } from "@secondlayer/shared/crypto/secrets";
import { getDb } from "@secondlayer/shared/db";
import postgres from "postgres";
import { runFileMigrations } from "../../packages/shared/src/db/migrate.ts";
import {
	type StackEnd,
	moveWebhooks,
	parseArgs,
	parseEnvText,
	stackFromEnv,
} from "./move-webhooks-to-shared-stack.ts";

const HAS_DB = !!process.env.DATABASE_URL;

function seal(keyHex: string, plaintext: string): Buffer {
	const iv = randomBytes(12);
	const cipher = createCipheriv("aes-256-gcm", Buffer.from(keyHex, "hex"), iv);
	const body = Buffer.concat([
		cipher.update(plaintext, "utf8"),
		cipher.final(),
	]);
	return Buffer.concat([iv, cipher.getAuthTag(), body]);
}

function open(keyHex: string, envelope: Buffer): string {
	const decipher = createDecipheriv(
		"aes-256-gcm",
		Buffer.from(keyHex, "hex"),
		envelope.subarray(0, 12),
	);
	decipher.setAuthTag(envelope.subarray(12, 28));
	return (
		decipher.update(envelope.subarray(28)).toString("utf8") +
		decipher.final("utf8")
	);
}

async function admin<T>(fn: (sql: postgres.Sql) => Promise<T>): Promise<T> {
	const sql = postgres(process.env.DATABASE_URL ?? "", { max: 1 });
	try {
		return await fn(sql);
	} finally {
		await sql.end();
	}
}

async function scratchStack(label: string): Promise<{
	url: string;
	end: StackEnd;
}> {
	const name = `move_webhooks_${label}_${Date.now().toString(36)}_${process.pid}`;
	await admin((sql) => sql.unsafe(`CREATE DATABASE ${name}`));
	const url = new URL(process.env.DATABASE_URL ?? "");
	url.pathname = `/${name}`;
	const migrated = await runFileMigrations(getDb(url.toString()));
	if (migrated.error) throw migrated.error;
	return {
		url: url.toString(),
		end: {
			sql: postgres(url.toString(), { max: 2 }),
			secretsKeyHex: generateSecretsKey(),
		},
	};
}

describe("parseArgs", () => {
	test("is a dry run unless --apply is passed", () => {
		const account = randomUUID();
		expect(
			parseArgs(["--account", account, "--from", "a/.env", "--to", "b/.env"]),
		).toEqual({
			accountId: account,
			from: "a/.env",
			to: "b/.env",
			apply: false,
		});
		expect(
			parseArgs(["--account", account, "--from", "a", "--to", "b", "--apply"]),
		).toMatchObject({ apply: true });
	});

	test("refuses a missing account, a missing stack or the same stack twice", () => {
		expect(parseArgs(["--from", "a", "--to", "b"])).toBeString();
		expect(parseArgs(["--account", randomUUID(), "--from", "a"])).toBeString();
		expect(
			parseArgs(["--account", randomUUID(), "--from", "a", "--to", "a"]),
		).toBeString();
	});

	test("a tenant .env resolves to its Postgres at TENANT_PG_IP", () => {
		const stack = stackFromEnv(
			parseEnvText(
				"POSTGRES_PASSWORD=p/w\nTENANT_PG_IP=10.200.3.10\nSECONDLAYER_SECRETS_KEY=ab\nSHARED_WEBHOOK_STACK=true\n",
			),
		);
		expect(stack).toEqual({
			url: "postgres://secondlayer:p%2Fw@10.200.3.10:5432/secondlayer",
			secretsKeyHex: "ab",
			shared: true,
			network: "mainnet",
		});
	});
});

describe.skipIf(!HAS_DB)("moving webhooks to the shared stack", () => {
	const account = randomUUID();
	const otherAccount = randomUUID();
	let source: { url: string; end: StackEnd };
	let target: { url: string; end: StackEnd };
	let hookA = "";
	let hookB = "";
	let otherHook = "";

	beforeAll(async () => {
		source = await scratchStack("src");
		target = await scratchStack("dst");
		const src = source.end.sql;
		const dst = target.end.sql;

		const [a] = await src<{ id: string }[]>`
			INSERT INTO webhooks (account_id, name, triggers, url, signing_secret_enc, auth_config)
			VALUES ('', 'a', ${src.json([{ type: "stx_transfer" }])}, 'https://a.example',
				${seal(source.end.secretsKeyHex, "whsec_a")},
				${src.json({ tokenEnc: seal(source.end.secretsKeyHex, "bearer-a").toString("base64") })})
			RETURNING id
		`;
		const [b] = await src<{ id: string }[]>`
			INSERT INTO webhooks (account_id, name, triggers, url, signing_secret_enc)
			VALUES ('', 'b', ${src.json([{ type: "stx_transfer" }])}, 'https://b.example',
				${seal(source.end.secretsKeyHex, "whsec_b")})
			RETURNING id
		`;
		hookA = a?.id ?? "";
		hookB = b?.id ?? "";
		const [pending] = await src<{ id: string }[]>`
			INSERT INTO webhook_outbox (webhook_id, block_height, row_pk, event_type, payload, dedup_key, locked_by, locked_until)
			VALUES (${hookA}, 100, ${src.json({ blockHeight: 100 })}, 'chain.stx_transfer.apply',
				${src.json({ amount: "1" })}, 'k-pending', 'worker-1', now() + interval '1 minute')
			RETURNING id
		`;
		const [delivered] = await src<{ id: string }[]>`
			INSERT INTO webhook_outbox (webhook_id, block_height, row_pk, event_type, payload, dedup_key, status, delivered_at)
			VALUES (${hookA}, 99, ${src.json({ blockHeight: 99 })}, 'chain.stx_transfer.apply',
				${src.json({ amount: "2" })}, 'k-delivered', 'delivered', now())
			RETURNING id
		`;
		await src`
			INSERT INTO webhook_deliveries (outbox_id, webhook_id, attempt, status_code, dispatched_at)
			VALUES (${delivered?.id ?? null}, ${hookA}, 1, 200, date_trunc('hour', now()))
		`;
		await src`
			UPDATE webhook_delivery_hours SET delivered = 41
			WHERE webhook_id = ${hookA}
		`;
		await src`
			INSERT INTO trigger_evaluator_state (id, last_processed_block)
			VALUES (true, 500)
			ON CONFLICT (id) DO UPDATE SET last_processed_block = 500
		`;
		expect(pending?.id).toBeString();

		const [other] = await dst<{ id: string }[]>`
			INSERT INTO webhooks (account_id, name, triggers, url, signing_secret_enc)
			VALUES (${otherAccount}, 'a', ${dst.json([{ type: "stx_transfer" }])}, 'https://other.example',
				${seal(target.end.secretsKeyHex, "whsec_other")})
			RETURNING id
		`;
		otherHook = other?.id ?? "";
		await dst`
			INSERT INTO trigger_evaluator_state (id, last_processed_block, reorg_generation)
			VALUES (true, 520, 3)
			ON CONFLICT (id) DO UPDATE SET last_processed_block = 520, reorg_generation = 3
		`;
	}, 120_000);

	afterAll(async () => {
		for (const stack of [source, target]) {
			if (!stack) continue;
			await stack.end.sql.end();
			const name = new URL(stack.url).pathname.slice(1);
			await admin((sql) =>
				sql.unsafe(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`),
			);
		}
	});

	test("a dry run reports the plan and changes nothing", async () => {
		const result = await moveWebhooks(source.end, target.end, account, false);
		expect(result.toMove).toHaveLength(2);
		expect(result.moved).toEqual([]);
		const [count] = await target.end.sql<{ n: string }[]>`
			SELECT count(*) AS n FROM webhooks WHERE account_id = ${account}
		`;
		expect(Number(count?.n)).toBe(0);
	});

	test("apply moves the account's webhooks with their secrets, outbox, log and hourly counts", async () => {
		const result = await moveWebhooks(source.end, target.end, account, true);
		expect(result.moved.sort()).toEqual([hookA, hookB].sort());
		expect(result.cursorRewoundTo).toBe(500);

		const dst = target.end.sql;
		const webhooks = await dst<
			{
				id: string;
				account_id: string;
				signing_secret_enc: Buffer;
				auth_config: { tokenEnc: string };
			}[]
		>`SELECT id, account_id, signing_secret_enc, auth_config FROM webhooks WHERE id = ${hookA}`;
		const moved = webhooks[0];
		expect(moved?.account_id).toBe(account);
		expect(
			open(target.end.secretsKeyHex, moved?.signing_secret_enc as Buffer),
		).toBe("whsec_a");
		expect(
			open(
				target.end.secretsKeyHex,
				Buffer.from(moved?.auth_config.tokenEnc ?? "", "base64"),
			),
		).toBe("bearer-a");

		const outbox = await dst<
			{ dedup_key: string; status: string; locked_by: string | null }[]
		>`SELECT dedup_key, status, locked_by FROM webhook_outbox WHERE webhook_id = ${hookA} ORDER BY dedup_key`;
		expect([...outbox]).toEqual([
			{ dedup_key: "k-delivered", status: "delivered", locked_by: null },
			{ dedup_key: "k-pending", status: "pending", locked_by: null },
		]);
		const [deliveries] = await dst<{ n: string }[]>`
			SELECT count(*) AS n FROM webhook_deliveries WHERE webhook_id = ${hookA}
		`;
		expect(Number(deliveries?.n)).toBe(1);
		const [hours] = await dst<{ delivered: number }[]>`
			SELECT delivered FROM webhook_delivery_hours WHERE webhook_id = ${hookA}
		`;
		expect(hours?.delivered).toBe(41);
	});

	test("the shared stack's cursor rewinds to the source's with a new reorg generation", async () => {
		const [state] = await target.end.sql<
			{ last_processed_block: string; reorg_generation: string }[]
		>`SELECT last_processed_block, reorg_generation FROM trigger_evaluator_state WHERE id = true`;
		expect(Number(state?.last_processed_block)).toBe(500);
		expect(Number(state?.reorg_generation)).toBe(4);
	});

	test("another account's webhook of the same name is untouched", async () => {
		const [other] = await target.end.sql<
			{ account_id: string; url: string }[]
		>`SELECT account_id, url FROM webhooks WHERE id = ${otherHook}`;
		expect(other).toEqual({
			account_id: otherAccount,
			url: "https://other.example",
		});
	});

	test("a second run moves nothing and leaves the cursor alone", async () => {
		await target.end.sql`
			UPDATE trigger_evaluator_state SET last_processed_block = 530 WHERE id = true
		`;
		const result = await moveWebhooks(source.end, target.end, account, true);
		expect(result.moved).toEqual([]);
		expect(result.alreadyMoved.sort()).toEqual(["a", "b"]);
		expect(result.cursorRewoundTo).toBeNull();
		const [state] = await target.end.sql<{ last_processed_block: string }[]>`
			SELECT last_processed_block FROM trigger_evaluator_state WHERE id = true
		`;
		expect(Number(state?.last_processed_block)).toBe(530);
	});

	test("a name the account already uses on the shared stack is reported, not overwritten", async () => {
		const src = source.end.sql;
		const [hook] = await src<{ id: string }[]>`
			INSERT INTO webhooks (account_id, name, triggers, url, signing_secret_enc)
			VALUES ('', 'taken', ${src.json([{ type: "stx_transfer" }])}, 'https://c.example',
				${seal(source.end.secretsKeyHex, "whsec_c")})
			RETURNING id
		`;
		const dst = target.end.sql;
		await dst`
			INSERT INTO webhooks (account_id, name, triggers, url, signing_secret_enc)
			VALUES (${account}, 'taken', ${dst.json([])}, 'https://kept.example',
				${seal(target.end.secretsKeyHex, "whsec_kept")})
		`;
		const result = await moveWebhooks(source.end, target.end, account, true);
		expect(result.nameConflicts).toEqual(["taken"]);
		expect(result.moved).toEqual([]);
		const [kept] = await dst<{ url: string }[]>`
			SELECT url FROM webhooks WHERE account_id = ${account} AND name = 'taken'
		`;
		expect(kept?.url).toBe("https://kept.example");
		await src`DELETE FROM webhooks WHERE id = ${hook?.id ?? ""}`;
	});
});
