import {
	afterAll,
	afterEach,
	beforeAll,
	describe,
	expect,
	test,
} from "bun:test";
import { getDb } from "@secondlayer/shared/db";
import {
	pgRoleNameForAccount,
	pgSchemaNameForAccount,
} from "@secondlayer/shared/db/queries/subgraphs";
import { Hono } from "hono";
import { sql } from "kysely";
import { resetChainTipCache } from "../src/lib/chain-tip.ts";
import { errorHandler } from "../src/middleware/error.ts";
import {
	ACCOUNT_SCOPE_HEADER,
	sharedWebhookStackGuard,
} from "../src/middleware/shared-webhook-stack.ts";
import subgraphsRouter from "../src/routes/subgraphs.ts";
import v1SubgraphsRouter from "../src/routes/v1-subgraphs.ts";
import { querySubgraph } from "../src/subgraphs/read-core.ts";

const SKIP = !process.env.DATABASE_URL;
const ACCOUNT_A = "aaaa1111-0000-0000-0000-000000000001";
const ACCOUNT_B = "bbbb2222-0000-0000-0000-000000000002";
const ENV_KEYS = [
	"INSTANCE_MODE",
	"SHARED_SUBGRAPH_STACK",
	"SHARED_WEBHOOK_STACK",
	"INSTANCE_TOKEN",
] as const;

function buildApp(): Hono {
	const app = new Hono();
	app.use("*", sharedWebhookStackGuard());
	app.get("/health", (c) => c.json({ ok: true }));
	app.get("/api/webhooks", (c) => c.json({ data: [] }));
	app.get("/v1/index/blocks", (c) => c.json({ data: [] }));
	app.route("/api/subgraphs", subgraphsRouter);
	app.route("/v1/subgraphs", v1SubgraphsRouter);
	app.onError(errorHandler);
	return app;
}

function asAccount(
	accountId: string | null,
	init: RequestInit = {},
): RequestInit {
	const headers = new Headers(init.headers);
	headers.set("content-type", "application/json");
	if (accountId !== null) headers.set(ACCOUNT_SCOPE_HEADER, accountId);
	return { ...init, headers };
}

function makePureHandlerCode(
	name: string,
	opts: {
		startBlock?: number;
		sourceType?: "stx_transfer" | "map_set";
		bodyExtra?: string;
	} = {},
): string {
	const sourceLine =
		opts.sourceType === "map_set"
			? `transfers: { type: "map_set", contractId: "SP000000000000000000002Q6VF78.pox-4", map: "reward-cycle-total-stacked" }`
			: `transfers: { type: "stx_transfer" }`;
	const startLine =
		opts.startBlock !== undefined ? `startBlock: ${opts.startBlock},` : "";
	const body =
		opts.bodyExtra ??
		`ctx.insert("transfers", { sender: String(event.sender), amount: BigInt(event.amount) });`;
	return `
function defineSubgraph(def) { return def; }
export default defineSubgraph({
	name: ${JSON.stringify(name)},
	${startLine}
	sources: {
		${sourceLine}
	},
	schema: {
		transfers: {
			columns: {
				sender: { type: "principal" },
				amount: { type: "uint" }
			}
		}
	},
	handlers: {
		transfers: async (event, ctx) => {
			${body}
		}
	}
});
`;
}

function deployPayload(
	name: string,
	opts: {
		startBlock?: number;
		defStartBlock?: number;
		sourceType?: "stx_transfer" | "map_set";
		bodyExtra?: string;
	} = {},
): string {
	const sources =
		opts.sourceType === "map_set"
			? {
					transfers: {
						type: "map_set",
						contractId: "SP000000000000000000002Q6VF78.pox-4",
						map: "reward-cycle-total-stacked",
					},
				}
			: { transfers: { type: "stx_transfer" } };
	return JSON.stringify({
		name,
		sources,
		schema: {
			transfers: {
				columns: {
					sender: { type: "principal" },
					amount: { type: "uint" },
				},
			},
		},
		...(opts.startBlock !== undefined ? { startBlock: opts.startBlock } : {}),
		handlerCode: makePureHandlerCode(name, {
			startBlock: opts.defStartBlock,
			sourceType: opts.sourceType,
			bodyExtra: opts.bodyExtra,
		}),
	});
}

async function cleanupTestData() {
	const db = getDb();
	const rows = await db
		.selectFrom("subgraphs")
		.select(["id", "schema_name"])
		.where("account_id", "in", [ACCOUNT_A, ACCOUNT_B])
		.execute();
	for (const row of rows) {
		if (row.schema_name) {
			await sql
				.raw(`DROP SCHEMA IF EXISTS "${row.schema_name}" CASCADE`)
				.execute(db);
		}
	}
	await db
		.deleteFrom("subgraphs")
		.where("account_id", "in", [ACCOUNT_A, ACCOUNT_B])
		.execute();
	for (const acct of [ACCOUNT_A, ACCOUNT_B]) {
		const role = pgRoleNameForAccount(acct);
		const exists = await sql<{ exists: boolean }>`
			SELECT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = ${role}) AS "exists"
		`
			.execute(db)
			.then((r) => r.rows[0]?.exists ?? false);
		if (exists) {
			await sql.raw(`DROP OWNED BY "${role}"`).execute(db);
			await sql.raw(`DROP ROLE "${role}"`).execute(db);
		}
	}
}

describe.skipIf(SKIP)("shared subgraph stack", () => {
	const saved = new Map<string, string | undefined>();
	const app = buildApp();
	let priorIndexProgress: {
		highest_seen_block: string | number;
		last_contiguous_block: string | number;
	} | null = null;
	const SYNTHETIC_TIP = 50_000;

	beforeAll(async () => {
		for (const key of ENV_KEYS) saved.set(key, process.env[key]);
		process.env.INSTANCE_MODE = "oss";
		process.env.SHARED_SUBGRAPH_STACK = "true";
		delete process.env.SHARED_WEBHOOK_STACK;
		delete process.env.INSTANCE_TOKEN;
		const db = getDb();
		const existingProgress = await db
			.selectFrom("index_progress")
			.select(["highest_seen_block", "last_contiguous_block"])
			.where("network", "=", "mainnet")
			.executeTakeFirst();
		priorIndexProgress = existingProgress ?? null;
		if (Number(existingProgress?.highest_seen_block ?? 0) < SYNTHETIC_TIP) {
			await db
				.insertInto("index_progress")
				.values({
					network: "mainnet",
					highest_seen_block: SYNTHETIC_TIP,
					last_contiguous_block: SYNTHETIC_TIP,
				})
				.onConflict((oc) =>
					oc.column("network").doUpdateSet({
						highest_seen_block: SYNTHETIC_TIP,
						last_contiguous_block: SYNTHETIC_TIP,
					}),
				)
				.execute();
		}
		resetChainTipCache();
		await cleanupTestData();
	});

	afterEach(async () => {
		process.env.INSTANCE_MODE = "oss";
		process.env.SHARED_SUBGRAPH_STACK = "true";
		delete process.env.SHARED_WEBHOOK_STACK;
		await cleanupTestData();
	});

	afterAll(async () => {
		await cleanupTestData();
		const db = getDb();
		if (priorIndexProgress) {
			await db
				.updateTable("index_progress")
				.set({
					highest_seen_block: Number(priorIndexProgress.highest_seen_block),
					last_contiguous_block: Number(
						priorIndexProgress.last_contiguous_block,
					),
				})
				.where("network", "=", "mainnet")
				.execute();
		} else {
			await db
				.deleteFrom("index_progress")
				.where("network", "=", "mainnet")
				.execute();
		}
		resetChainTipCache();
		for (const key of ENV_KEYS) {
			const val = saved.get(key);
			if (val === undefined) delete process.env[key];
			else process.env[key] = val;
		}
	});

	test("guard enforces path allowlist, header presence, and mutual exclusion", async () => {
		expect((await app.request("/health")).status).toBe(200);
		expect((await app.request("/api/subgraphs")).status).toBe(403);
		expect((await app.request("/v1/subgraphs")).status).toBe(403);
		expect(
			(await app.request("/api/webhooks", asAccount(ACCOUNT_A))).status,
		).toBe(403);
		expect(
			(await app.request("/v1/index/blocks", asAccount(ACCOUNT_A))).status,
		).toBe(403);

		process.env.SHARED_WEBHOOK_STACK = "true";
		expect(
			(await app.request("/api/subgraphs", asAccount(ACCOUNT_A))).status,
		).toBe(403);
		delete process.env.SHARED_WEBHOOK_STACK;

		delete process.env.SHARED_SUBGRAPH_STACK;
		expect(
			(await app.request("/api/subgraphs", asAccount(ACCOUNT_A))).status,
		).toBe(403);
	});

	test("two accounts deploy, read, and delete the same subgraph name with full schema and role isolation", async () => {
		const resA = await app.request(
			"/api/subgraphs",
			asAccount(ACCOUNT_A, {
				method: "POST",
				body: deployPayload("transfers"),
			}),
		);
		expect(resA.status).toBe(201);
		const bodyA = (await resA.json()) as {
			subgraphId: string;
			start_block: number;
		};
		expect(bodyA.start_block).toBeGreaterThanOrEqual(SYNTHETIC_TIP - 100);

		const resB = await app.request(
			"/api/subgraphs",
			asAccount(ACCOUNT_B, {
				method: "POST",
				body: deployPayload("transfers"),
			}),
		);
		expect(resB.status).toBe(201);
		const bodyB = (await resB.json()) as { subgraphId: string };
		expect(bodyB.subgraphId).not.toBe(bodyA.subgraphId);

		const schemaA = pgSchemaNameForAccount(ACCOUNT_A, "transfers");
		const schemaB = pgSchemaNameForAccount(ACCOUNT_B, "transfers");
		const db = getDb();

		await sql
			.raw(
				`INSERT INTO "${schemaA}"."transfers" (_block_height, _tx_id, sender, amount) VALUES (50000, '0xaa', 'SP_A', 100)`,
			)
			.execute(db);
		await sql
			.raw(
				`INSERT INTO "${schemaB}"."transfers" (_block_height, _tx_id, sender, amount) VALUES (50000, '0xbb', 'SP_B', 200)`,
			)
			.execute(db);

		const listA = await app.request("/api/subgraphs", asAccount(ACCOUNT_A));
		expect(listA.status).toBe(200);
		expect(
			((await listA.json()) as { data: { name: string }[] }).data.map(
				(s) => s.name,
			),
		).toEqual(["transfers"]);

		const v1DirA = await app.request("/v1/subgraphs", asAccount(ACCOUNT_A));
		expect(v1DirA.status).toBe(200);
		expect(v1DirA.headers.get("cache-control")).toBe("private, no-store");
		const v1DirB = await app.request("/v1/subgraphs", asAccount(ACCOUNT_B));
		expect(v1DirB.status).toBe(200);

		const rowsA = await app.request(
			"/v1/subgraphs/transfers/transfers",
			asAccount(ACCOUNT_A),
		);
		expect(rowsA.status).toBe(200);
		const rowsABody = (await rowsA.json()) as {
			rows: { sender: string; amount: string }[];
		};
		expect(rowsABody.rows).toHaveLength(1);
		expect(rowsABody.rows[0]?.sender).toBe("SP_A");

		const rowsB = await app.request(
			"/v1/subgraphs/transfers/transfers",
			asAccount(ACCOUNT_B),
		);
		expect(rowsB.status).toBe(200);
		const rowsBBody = (await rowsB.json()) as {
			rows: { sender: string; amount: string }[];
		};
		expect(rowsBBody.rows).toHaveLength(1);
		expect(rowsBBody.rows[0]?.sender).toBe("SP_B");

		const sgRowA = await db
			.selectFrom("subgraphs")
			.selectAll()
			.where("id", "=", bodyA.subgraphId)
			.executeTakeFirstOrThrow();

		const roleCheck = await querySubgraph(
			sgRowA,
			"SELECT current_user AS role, current_setting('statement_timeout') AS st, current_setting('lock_timeout') AS lt",
		);
		expect(roleCheck[0]?.role).toBe(pgRoleNameForAccount(ACCOUNT_A));
		expect(roleCheck[0]?.st).toBe("5s");
		expect(roleCheck[0]?.lt).toBe("2s");

		await expect(
			querySubgraph(sgRowA, `SELECT * FROM "${schemaB}"."transfers"`),
		).rejects.toMatchObject({ code: "42501" });

		await expect(
			querySubgraph(sgRowA, "SELECT * FROM public.subgraphs"),
		).rejects.toMatchObject({ code: "42501" });

		await expect(
			querySubgraph(
				sgRowA,
				`INSERT INTO "${schemaA}"."transfers" (_block_height, _tx_id, sender, amount) VALUES (50001, '0xcc', 'SP_X', 1)`,
			),
		).rejects.toMatchObject({ code: "42501" });

		await expect(
			querySubgraph(sgRowA, `DROP TABLE "${schemaA}"."transfers"`),
		).rejects.toMatchObject({ code: "42501" });

		const delA = await app.request(
			"/api/subgraphs/transfers",
			asAccount(ACCOUNT_A, { method: "DELETE" }),
		);
		expect(delA.status).toBe(200);

		const getAAfter = await app.request(
			"/api/subgraphs/transfers",
			asAccount(ACCOUNT_A),
		);
		expect(getAAfter.status).toBe(404);

		const rowsBAfter = await app.request(
			"/v1/subgraphs/transfers/transfers",
			asAccount(ACCOUNT_B),
		);
		expect(rowsBAfter.status).toBe(200);
		expect(
			((await rowsBAfter.json()) as { rows: { sender: string }[] }).rows[0]
				?.sender,
		).toBe("SP_B");
	});

	test("enforces 3-subgraph cap, backfill cap, handler purity, and contract state refusal", async () => {
		for (const n of ["sg-one", "sg-two", "sg-three"]) {
			const res = await app.request(
				"/api/subgraphs",
				asAccount(ACCOUNT_A, {
					method: "POST",
					body: deployPayload(n),
				}),
			);
			expect(res.status).toBe(201);
		}

		const fourth = await app.request(
			"/api/subgraphs",
			asAccount(ACCOUNT_A, {
				method: "POST",
				body: deployPayload("sg-four"),
			}),
		);
		expect(fourth.status).toBe(409);
		expect(await fourth.json()).toMatchObject({
			code: "SHARED_SUBGRAPH_LIMIT",
		});

		const redeploy = await app.request(
			"/api/subgraphs",
			asAccount(ACCOUNT_A, {
				method: "POST",
				body: deployPayload("sg-one"),
			}),
		);
		expect(redeploy.status).toBe(200);

		const otherAcct = await app.request(
			"/api/subgraphs",
			asAccount(ACCOUNT_B, {
				method: "POST",
				body: deployPayload("sg-four"),
			}),
		);
		expect(otherAcct.status).toBe(201);

		const deepBackfill = await app.request(
			"/api/subgraphs",
			asAccount(ACCOUNT_B, {
				method: "POST",
				body: deployPayload("too-deep", { startBlock: 1 }),
			}),
		);
		expect(deepBackfill.status).toBe(422);
		expect(await deepBackfill.json()).toMatchObject({
			code: "SHARED_BACKFILL_LIMIT",
		});

		const rangeBackfill = await app.request(
			"/api/subgraphs/sg-four/backfill",
			asAccount(ACCOUNT_B, {
				method: "POST",
				body: JSON.stringify({ fromBlock: 100, toBlock: 20_000 }),
			}),
		);
		expect(rangeBackfill.status).toBe(422);
		expect(await rangeBackfill.json()).toMatchObject({
			code: "SHARED_BACKFILL_LIMIT",
		});

		await getDb()
			.updateTable("subgraphs")
			.set({ start_block: 1 })
			.where("account_id", "=", ACCOUNT_B)
			.where("name", "=", "sg-four")
			.execute();
		const deepReindex = await app.request(
			"/api/subgraphs/sg-four/reindex",
			asAccount(ACCOUNT_B, {
				method: "POST",
				body: JSON.stringify({}),
			}),
		);
		expect(deepReindex.status).toBe(422);
		expect(await deepReindex.json()).toMatchObject({
			code: "SHARED_BACKFILL_LIMIT",
		});

		const impureDate = await app.request(
			"/api/subgraphs",
			asAccount(ACCOUNT_B, {
				method: "POST",
				body: deployPayload("impure-date", {
					bodyExtra: `const t = Date.now(); ctx.insert("transfers", { sender: String(t), amount: 1n });`,
				}),
			}),
		);
		expect(impureDate.status).toBe(422);
		expect(await impureDate.json()).toMatchObject({
			code: "SHARED_PURE_HANDLER_REQUIRED",
		});

		const impureClient = await app.request(
			"/api/subgraphs",
			asAccount(ACCOUNT_B, {
				method: "POST",
				body: deployPayload("impure-client", {
					bodyExtra: `await ctx.client.callReadOnly(); ctx.insert("transfers", { sender: "SP1", amount: 1n });`,
				}),
			}),
		);
		expect(impureClient.status).toBe(422);
		expect(await impureClient.json()).toMatchObject({
			code: "SHARED_PURE_HANDLER_REQUIRED",
		});

		const stateSource = await app.request(
			"/api/subgraphs",
			asAccount(ACCOUNT_B, {
				method: "POST",
				body: deployPayload("state-sg", { sourceType: "map_set" }),
			}),
		);
		expect(stateSource.status).toBe(402);
		expect(await stateSource.json()).toMatchObject({
			error: "contract_state_plan_required",
		});
	});

	test("records account_id on subgraph_operations for deploy, reindex, and backfill", async () => {
		const db = getDb();
		const deployRes = await app.request(
			"/api/subgraphs",
			asAccount(ACCOUNT_A, {
				method: "POST",
				body: deployPayload("op-acct"),
			}),
		);
		expect(deployRes.status).toBe(201);
		const deployBody = (await deployRes.json()) as {
			subgraphId: string;
			operationId?: string;
		};
		expect(deployBody.operationId).toBeDefined();

		const deployOp = await db
			.selectFrom("subgraph_operations")
			.select(["account_id", "kind"])
			.where("id", "=", deployBody.operationId as string)
			.executeTakeFirstOrThrow();
		expect(deployOp.account_id).toBe(ACCOUNT_A);

		await db
			.updateTable("subgraph_operations")
			.set({ status: "completed", finished_at: new Date() })
			.where("id", "=", deployBody.operationId as string)
			.execute();

		const backfillRes = await app.request(
			"/api/subgraphs/op-acct/backfill",
			asAccount(ACCOUNT_A, {
				method: "POST",
				body: JSON.stringify({
					fromBlock: SYNTHETIC_TIP - 20,
					toBlock: SYNTHETIC_TIP - 5,
				}),
			}),
		);
		expect(backfillRes.status).toBe(200);
		const backfillBody = (await backfillRes.json()) as { operationId: string };
		const backfillOp = await db
			.selectFrom("subgraph_operations")
			.select(["account_id", "kind"])
			.where("id", "=", backfillBody.operationId)
			.executeTakeFirstOrThrow();
		expect(backfillOp.account_id).toBe(ACCOUNT_A);

		await db
			.updateTable("subgraph_operations")
			.set({ status: "completed", finished_at: new Date() })
			.where("id", "=", backfillBody.operationId)
			.execute();

		const reindexRes = await app.request(
			"/api/subgraphs/op-acct/reindex",
			asAccount(ACCOUNT_A, {
				method: "POST",
				body: JSON.stringify({}),
			}),
		);
		expect(reindexRes.status).toBe(200);
		const reindexBody = (await reindexRes.json()) as { operationId: string };
		const reindexOp = await db
			.selectFrom("subgraph_operations")
			.select(["account_id", "kind"])
			.where("id", "=", reindexBody.operationId)
			.executeTakeFirstOrThrow();
		expect(reindexOp.account_id).toBe(ACCOUNT_A);
	});
});
