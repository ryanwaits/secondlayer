import {
	afterAll,
	afterEach,
	beforeAll,
	describe,
	expect,
	test,
} from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { getTargetDb } from "@secondlayer/shared/db";
import { createSubgraphOperation } from "@secondlayer/shared/db/queries/subgraph-operations";
import {
	deleteSubgraph,
	pgSchemaNameForAccount,
	registerSubgraph,
	transitionSubgraph,
} from "@secondlayer/shared/db/queries/subgraphs";
import { sql } from "kysely";
import type { BlockData } from "./runtime/batch-loader.ts";
import type { BlockSource } from "./runtime/block-source.ts";
import { startSandboxWorkerServer } from "./sandbox-worker.ts";
import { generateSubgraphSQL } from "./schema/generator.ts";
import {
	SHARED_STORAGE_CAP_EXCEEDED_ERROR,
	createHttpSandboxClient,
	createSharedMeterClient,
	handleSharedReorg,
	runOneSharedOperation,
	runSharedFanOutPass,
} from "./shared-runner.ts";
import type { SubgraphDefinition, SubgraphSchema } from "./types.ts";

const HAS_DB = !!process.env.DATABASE_URL;
const db = HAS_DB ? getTargetDb() : (null as never);

const SCHEMA: SubgraphSchema = {
	transfers: {
		columns: {
			sender: { type: "principal" },
			recipient: { type: "principal" },
			amount: { type: "uint" },
		},
	},
	balances: {
		columns: {
			address: { type: "principal" },
			amount: { type: "int" },
		},
		uniqueKeys: [["address"]],
	},
};

const HANDLER_CODE = `
export default {
	handlers: {
		ft: (event, ctx) => {
			ctx.insert("transfers", {
				sender: event.sender,
				recipient: event.recipient,
				amount: event.amount,
			});
			ctx.increment("balances", { address: event.recipient }, { amount: event.amount });
		},
	},
};
`;

const MULTI_ROW_HANDLER_CODE = `
export default {
	handlers: {
		ft: (event, ctx) => {
			for (let i = 0; i < 4; i++) {
				ctx.insert("transfers", {
					sender: event.sender,
					recipient: event.recipient + "_" + i,
					amount: event.amount,
				});
			}
		},
	},
};
`;

function makeBlock(
	height: number,
	events: Array<{
		txId: string;
		asset: string;
		sender: string;
		recipient: string;
		amount: string;
	}>,
): BlockData {
	return {
		block: {
			height,
			hash: `0xblock_${height}`,
			parent_hash: `0xblock_${height - 1}`,
			burn_block_height: 800_000 + height,
			burn_block_hash: `0xburn_${height}`,
			timestamp: 1_700_000_000 + height * 600,
			canonical: true,
			index_block_hash: `0xidx_${height}`,
			tx_count: events.length,
			event_count: events.length,
			created_at: new Date(),
		},
		txs: events.map((e, i) => ({
			tx_id: e.txId,
			tx_index: i,
			type: "contract_call",
			sender: e.sender,
			status: "success",
		})),
		events: events.map((e, i) => ({
			id: `evt_${height}_${i}`,
			tx_id: e.txId,
			block_height: height,
			event_index: i,
			type: "ft_transfer_event",
			data: {
				sender: e.sender,
				recipient: e.recipient,
				amount: e.amount,
				asset_identifier: e.asset,
			},
			created_at: new Date(),
		})),
	};
}

function fakeBlockSource(
	blocks: Map<number, BlockData>,
	onLoad?: (from: number, to: number) => void,
): BlockSource {
	const heights = [...blocks.keys()];
	const tip = heights.length > 0 ? Math.max(...heights) : 0;
	return {
		async getTip() {
			return tip;
		},
		async loadBlockRange(fromHeight: number, toHeight: number) {
			onLoad?.(fromHeight, toHeight);
			const out = new Map<number, BlockData>();
			for (const [h, bd] of blocks) {
				if (h >= fromHeight && h <= toHeight) out.set(h, bd);
			}
			return out;
		},
	};
}

describe("shared-runner static isolation", () => {
	test("shared-runner never imports sandbox-worker, node:vm, or in-process handler loaders", () => {
		const source = readFileSync(
			join(import.meta.dir, "shared-runner.ts"),
			"utf8",
		);
		expect(source).not.toMatch(/from\s+["']node:vm["']/);
		expect(source).not.toMatch(/from\s+["'][^"']*sandbox-worker/);
		expect(source).not.toMatch(/loadSubgraphDefinition/);
		expect(source).not.toMatch(/loadDeterministicDefinition/);
	});
});

describe.skipIf(!HAS_DB)("shared-runner end-to-end", () => {
	let sandboxServer: ReturnType<typeof startSandboxWorkerServer>;
	let prevSharedFlag: string | undefined;
	const created: Array<{
		name: string;
		accountId: string;
		schemaName: string;
	}> = [];

	beforeAll(() => {
		prevSharedFlag = process.env.SHARED_SUBGRAPH_STACK;
		process.env.SHARED_SUBGRAPH_STACK = "true";
		sandboxServer = startSandboxWorkerServer({
			port: 0,
			hostname: "127.0.0.1",
		});
	});

	afterEach(async () => {
		while (created.length > 0) {
			const item = created.pop();
			if (!item) continue;
			await deleteSubgraph(db, item.name, item.accountId).catch(() => {});
			await sql`DROP SCHEMA IF EXISTS ${sql.id(item.schemaName)} CASCADE`
				.execute(db)
				.catch(() => {});
		}
	});

	afterAll(() => {
		sandboxServer.stop();
		if (prevSharedFlag === undefined) delete process.env.SHARED_SUBGRAPH_STACK;
		else process.env.SHARED_SUBGRAPH_STACK = prevSharedFlag;
	});

	async function deployShared(opts: {
		accountId: string;
		name: string;
		assetIdentifier: string;
		startBlock: number;
		handlerCode?: string;
	}) {
		const schemaName = pgSchemaNameForAccount(opts.accountId, opts.name);
		const sources = {
			ft: {
				type: "ft_transfer" as const,
				assetIdentifier: opts.assetIdentifier,
			},
		};
		const def = {
			name: opts.name,
			sources,
			schema: SCHEMA,
			handlers: {},
		} as unknown as SubgraphDefinition;

		const generated = generateSubgraphSQL(def, schemaName);
		for (const stmt of generated.statements) {
			await sql.raw(stmt).execute(db);
		}

		const sg = await registerSubgraph(db, {
			name: opts.name,
			version: "1.0.0",
			definition: { name: opts.name, sources, schema: SCHEMA },
			schemaHash: generated.hash,
			handlerPath: `inline:${opts.name}`,
			accountId: opts.accountId,
			schemaName,
			startBlock: opts.startBlock,
			handlerCode: opts.handlerCode ?? HANDLER_CODE,
		});
		created.push({ name: opts.name, accountId: opts.accountId, schemaName });
		return { sg, schemaName };
	}

	test("fans out one chain scan to two accounts, populates _journal, and rewinds both on reorg", async () => {
		const acctA = `aaaa1111-${crypto.randomUUID().slice(9)}`;
		const acctB = `bbbb2222-${crypto.randomUUID().slice(9)}`;
		const assetA = "SP1TOKENA.token::tok-a";
		const assetB = "SP2TOKENB.token::tok-b";

		const { sg: sgA, schemaName: schemaA } = await deployShared({
			accountId: acctA,
			name: "shared-tok",
			assetIdentifier: assetA,
			startBlock: 100,
		});
		const { sg: sgB, schemaName: schemaB } = await deployShared({
			accountId: acctB,
			name: "shared-tok",
			assetIdentifier: assetB,
			startBlock: 100,
		});

		const blocks = new Map<number, BlockData>([
			[
				100,
				makeBlock(100, [
					{
						txId: "0xtx100a",
						asset: assetA,
						sender: "SP1S",
						recipient: "SP1ALICE",
						amount: "1000",
					},
					{
						txId: "0xtx100b",
						asset: assetB,
						sender: "SP2S",
						recipient: "SP2BOB",
						amount: "500",
					},
				]),
			],
			[
				101,
				makeBlock(101, [
					{
						txId: "0xtx101a",
						asset: assetA,
						sender: "SP1S",
						recipient: "SP1ALICE",
						amount: "250",
					},
					{
						txId: "0xtx101b",
						asset: assetB,
						sender: "SP2S",
						recipient: "SP2BOB",
						amount: "300",
					},
				]),
			],
		]);

		let loadCalls = 0;
		const meterPushes: Array<Record<string, number>> = [];
		const meter = createSharedMeterClient({
			url: "http://meter.local/",
			fetchImpl: (async (_url, init) => {
				const body = JSON.parse(String(init?.body)) as {
					delivered_rows_by_account: Record<string, number>;
					account_ids: string[];
				};
				meterPushes.push(body.delivered_rows_by_account);
				return Response.json({
					accepted: "rows_by_account",
					accounts: Object.fromEntries(
						body.account_ids.map((id) => [
							id,
							{ paused: false, pause_code: null },
						]),
					),
				});
			}) as typeof fetch,
		});

		const sandbox = createHttpSandboxClient({ url: sandboxServer.url });

		const pass = await runSharedFanOutPass({
			db,
			blockSource: fakeBlockSource(blocks, () => {
				loadCalls++;
			}),
			sandbox,
			meter,
		});

		expect(loadCalls).toBe(1);
		expect(pass.blocksLoaded).toBe(2);

		const balA = await sql<{ address: string; amount: string }>`
			SELECT address, amount::text FROM ${sql.raw(`"${schemaA}"."balances"`)}
		`.execute(db);
		const balB = await sql<{ address: string; amount: string }>`
			SELECT address, amount::text FROM ${sql.raw(`"${schemaB}"."balances"`)}
		`.execute(db);
		expect(balA.rows).toEqual([{ address: "SP1ALICE", amount: "1250" }]);
		expect(balB.rows).toEqual([{ address: "SP2BOB", amount: "800" }]);

		const journalA = await sql<{ count: string }>`
			SELECT COUNT(*)::text AS count FROM ${sql.raw(`"${schemaA}"."_journal"`)}
		`.execute(db);
		const journalB = await sql<{ count: string }>`
			SELECT COUNT(*)::text AS count FROM ${sql.raw(`"${schemaB}"."_journal"`)}
		`.execute(db);
		expect(Number(journalA.rows[0]?.count)).toBeGreaterThanOrEqual(2);
		expect(Number(journalB.rows[0]?.count)).toBeGreaterThanOrEqual(2);

		await meter.flush([acctA, acctB]);
		expect(meterPushes[0]).toEqual({ [acctA]: 2, [acctB]: 2 });

		const replacement101 = makeBlock(101, [
			{
				txId: "0xtx101a_new",
				asset: assetA,
				sender: "SP1S",
				recipient: "SP1ALICE",
				amount: "75",
			},
			{
				txId: "0xtx101b_new",
				asset: assetB,
				sender: "SP2S",
				recipient: "SP2BOB",
				amount: "50",
			},
		]);

		const rewound = await handleSharedReorg(db, 101, {
			replacementBlock: replacement101,
			sandbox,
			meter,
		});
		expect(rewound).toBeGreaterThanOrEqual(2);

		const balAAfter = await sql<{ address: string; amount: string }>`
			SELECT address, amount::text FROM ${sql.raw(`"${schemaA}"."balances"`)}
		`.execute(db);
		const balBAfter = await sql<{ address: string; amount: string }>`
			SELECT address, amount::text FROM ${sql.raw(`"${schemaB}"."balances"`)}
		`.execute(db);
		expect(balAAfter.rows).toEqual([{ address: "SP1ALICE", amount: "1075" }]);
		expect(balBAfter.rows).toEqual([{ address: "SP2BOB", amount: "550" }]);

		const rowA = await db
			.selectFrom("subgraphs")
			.select(["last_processed_block", "status"])
			.where("id", "=", sgA.id)
			.executeTakeFirstOrThrow();
		const rowB = await db
			.selectFrom("subgraphs")
			.select(["last_processed_block", "status"])
			.where("id", "=", sgB.id)
			.executeTakeFirstOrThrow();
		expect(Number(rowA.last_processed_block)).toBe(101);
		expect(Number(rowB.last_processed_block)).toBe(101);
		expect(rowA.status).toBe("active");
		expect(rowB.status).toBe("active");
	});

	test("halts subgraph hitting row cap via transitionSubgraph while sibling account continues", async () => {
		const acctOver = `cccc3333-${crypto.randomUUID().slice(9)}`;
		const acctOk = `dddd4444-${crypto.randomUUID().slice(9)}`;
		const assetOver = "SP1OVER.token::over";
		const assetOk = "SP2OK.token::ok";

		const { sg: sgOver, schemaName: schemaOver } = await deployShared({
			accountId: acctOver,
			name: "over-cap",
			assetIdentifier: assetOver,
			startBlock: 200,
			handlerCode: MULTI_ROW_HANDLER_CODE,
		});
		const { sg: sgOk, schemaName: schemaOk } = await deployShared({
			accountId: acctOk,
			name: "within-cap",
			assetIdentifier: assetOk,
			startBlock: 200,
			handlerCode: HANDLER_CODE,
		});

		const blocks = new Map<number, BlockData>([
			[
				200,
				makeBlock(200, [
					{
						txId: "0xtx200over",
						asset: assetOver,
						sender: "SP1S",
						recipient: "SP1R",
						amount: "10",
					},
					{
						txId: "0xtx200ok",
						asset: assetOk,
						sender: "SP2S",
						recipient: "SP2R",
						amount: "42",
					},
				]),
			],
		]);

		const sandbox = createHttpSandboxClient({ url: sandboxServer.url });
		const meter = createSharedMeterClient();

		await runSharedFanOutPass({
			db,
			blockSource: fakeBlockSource(blocks),
			sandbox,
			meter,
			limits: { maxRows: 3, maxStorageBytes: 50 * 1024 * 1024 },
		});

		const overRow = await db
			.selectFrom("subgraphs")
			.select(["status", "last_error", "last_processed_block"])
			.where("id", "=", sgOver.id)
			.executeTakeFirstOrThrow();
		expect(overRow.status).toBe("error");
		expect(overRow.last_error).toBe(SHARED_STORAGE_CAP_EXCEEDED_ERROR);
		expect(Number(overRow.last_processed_block)).toBe(0);

		const overCount = await sql<{ count: string }>`
			SELECT COUNT(*)::text AS count FROM ${sql.raw(`"${schemaOver}"."transfers"`)}
		`.execute(db);
		expect(Number(overCount.rows[0]?.count)).toBe(0);

		const okRow = await db
			.selectFrom("subgraphs")
			.select(["status", "last_processed_block"])
			.where("id", "=", sgOk.id)
			.executeTakeFirstOrThrow();
		expect(okRow.status).toBe("active");
		expect(Number(okRow.last_processed_block)).toBe(200);

		const okCount = await sql<{ count: string }>`
			SELECT COUNT(*)::text AS count FROM ${sql.raw(`"${schemaOk}"."transfers"`)}
		`.execute(db);
		expect(Number(okCount.rows[0]?.count)).toBe(1);
	});

	test("pauses billing-blocked account without stalling sibling account and resumes when cleared", async () => {
		const acctPaused = `eeee5555-${crypto.randomUUID().slice(9)}`;
		const acctActive = `ffff6666-${crypto.randomUUID().slice(9)}`;
		const assetPaused = "SP1PAUSED.token::p";
		const assetActive = "SP2ACTIVE.token::a";

		const { sg: sgPaused, schemaName: schemaPaused } = await deployShared({
			accountId: acctPaused,
			name: "paused-sg",
			assetIdentifier: assetPaused,
			startBlock: 300,
		});
		const { sg: sgActive, schemaName: schemaActive } = await deployShared({
			accountId: acctActive,
			name: "active-sg",
			assetIdentifier: assetActive,
			startBlock: 300,
		});

		let pausedFlag = true;
		const meter = createSharedMeterClient({
			url: "http://meter.local/",
			fetchImpl: (async (_url, init) => {
				const body = JSON.parse(String(init?.body)) as {
					account_ids: string[];
				};
				const accounts: Record<
					string,
					{ paused: boolean; pause_code: string | null }
				> = {};
				for (const id of body.account_ids) {
					accounts[id] =
						id === acctPaused && pausedFlag
							? { paused: true, pause_code: "spend_cap_reached" }
							: { paused: false, pause_code: null };
				}
				return Response.json({ accepted: "rows_by_account", accounts });
			}) as typeof fetch,
		});

		await meter.flush([acctPaused, acctActive]);

		const blocks = new Map<number, BlockData>([
			[
				300,
				makeBlock(300, [
					{
						txId: "0xtx300p",
						asset: assetPaused,
						sender: "SP1S",
						recipient: "SP1R",
						amount: "99",
					},
					{
						txId: "0xtx300a",
						asset: assetActive,
						sender: "SP2S",
						recipient: "SP2R",
						amount: "88",
					},
				]),
			],
		]);

		const sandbox = createHttpSandboxClient({ url: sandboxServer.url });

		await runSharedFanOutPass({
			db,
			blockSource: fakeBlockSource(blocks),
			sandbox,
			meter,
		});

		const pausedRow = await db
			.selectFrom("subgraphs")
			.select(["status", "billing_paused_code", "last_processed_block"])
			.where("id", "=", sgPaused.id)
			.executeTakeFirstOrThrow();
		expect(pausedRow.status).toBe("active");
		expect(pausedRow.billing_paused_code).toBe("spend_cap_reached");
		expect(Number(pausedRow.last_processed_block)).toBe(0);

		const activeRow = await db
			.selectFrom("subgraphs")
			.select(["status", "billing_paused_code", "last_processed_block"])
			.where("id", "=", sgActive.id)
			.executeTakeFirstOrThrow();
		expect(activeRow.status).toBe("active");
		expect(activeRow.billing_paused_code).toBeNull();
		expect(Number(activeRow.last_processed_block)).toBe(300);

		const activeRows = await sql<{ count: string }>`
			SELECT COUNT(*)::text AS count FROM ${sql.raw(`"${schemaActive}"."transfers"`)}
		`.execute(db);
		expect(Number(activeRows.rows[0]?.count)).toBe(1);

		pausedFlag = false;
		await meter.flush([acctPaused, acctActive]);

		await runSharedFanOutPass({
			db,
			blockSource: fakeBlockSource(blocks),
			sandbox,
			meter,
		});

		const resumedRow = await db
			.selectFrom("subgraphs")
			.select(["status", "billing_paused_code", "last_processed_block"])
			.where("id", "=", sgPaused.id)
			.executeTakeFirstOrThrow();
		expect(resumedRow.status).toBe("active");
		expect(resumedRow.billing_paused_code).toBeNull();
		expect(Number(resumedRow.last_processed_block)).toBe(300);

		const pausedRowsAfter = await sql<{ count: string }>`
			SELECT COUNT(*)::text AS count FROM ${sql.raw(`"${schemaPaused}"."transfers"`)}
		`.execute(db);
		expect(Number(pausedRowsAfter.rows[0]?.count)).toBe(1);
	});

	test("runOneSharedOperation returns paused or aborted without completing a reindex", async () => {
		const acct = `aaaa7777-${crypto.randomUUID().slice(9)}`;
		const { sg } = await deployShared({
			accountId: acct,
			name: "op-guard-sg",
			assetIdentifier: "SP1OP.token::t",
			startBlock: 400,
		});
		await transitionSubgraph(db, sg.id, ["active"], "reindexing", {
			reindex_from_block: 400,
			reindex_to_block: 405,
		});

		const op = await createSubgraphOperation(db, {
			subgraphId: sg.id,
			subgraphName: sg.name,
			kind: "reindex",
			fromBlock: 400,
			toBlock: 405,
		});

		const pausedMeter = createSharedMeterClient({
			url: "http://meter.local/",
			fetchImpl: (async (_url, _init) =>
				Response.json({
					accepted: "rows_by_account",
					accounts: {
						[acct]: { paused: true, pause_code: "insufficient_credits" },
					},
				})) as typeof fetch,
		});
		await pausedMeter.flush([acct]);

		const sandbox = createHttpSandboxClient({ url: sandboxServer.url });
		const blocks = new Map<number, BlockData>([[400, makeBlock(400, [])]]);

		const pausedResult = await runOneSharedOperation(db, op, {
			blockSource: fakeBlockSource(blocks),
			sandbox,
			meter: pausedMeter,
			lockedBy: "test-runner",
		});
		expect(pausedResult).toEqual({ outcome: "paused", processed: 0 });

		const clearMeter = createSharedMeterClient();
		const controller = new AbortController();
		controller.abort("lost-lease");
		const abortedResult = await runOneSharedOperation(db, op, {
			blockSource: fakeBlockSource(blocks),
			sandbox,
			meter: clearMeter,
			lockedBy: "test-runner",
			signal: controller.signal,
		});
		expect(abortedResult).toEqual({ outcome: "aborted", processed: 0 });

		const sgAfter = await db
			.selectFrom("subgraphs")
			.select(["status"])
			.where("id", "=", sg.id)
			.executeTakeFirstOrThrow();
		expect(sgAfter.status).toBe("reindexing");
	});
});
