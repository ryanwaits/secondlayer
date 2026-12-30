import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { bundleSubgraphCode } from "./bundler/subgraph.ts";
import {
	type SandboxBlockRequest,
	type SandboxBlockResponse,
	deserializeSandboxJson,
	serializeSandboxJson,
} from "./runtime/sandbox-protocol.ts";
import {
	evaluateSandboxBlock,
	startSandboxWorkerServer,
} from "./sandbox-worker.ts";
import type { SubgraphSchema } from "./types.ts";

const SCHEMA: SubgraphSchema = {
	transfers: {
		columns: {
			sender: { type: "principal" },
			recipient: { type: "principal" },
			amount: { type: "uint" },
		},
	},
	holders: {
		columns: {
			address: { type: "principal" },
			balance: { type: "uint" },
		},
		uniqueKeys: [["address"]],
	},
	prints: {
		columns: {
			topic: { type: "text" },
			pool: { type: "principal" },
			amount: { type: "uint" },
		},
	},
};

const BLOCK = {
	height: 200_000,
	hash: "0xblock200000",
	timestamp: 1_700_000_000,
	burnBlockHeight: 850_000,
};

const TX = {
	txId: "0xtx1",
	sender: "SP1SENDER",
	type: "contract_call",
	status: "success",
};

function makeReq(
	handlerCode: string,
	events: SandboxBlockRequest["events"],
	timeoutMs = 50,
): SandboxBlockRequest {
	return {
		subgraphId: "sg-test-1",
		handlerCode,
		schema: SCHEMA,
		block: BLOCK,
		events,
		timeoutMs,
	};
}

describe("sandbox-worker", () => {
	test("valid ft_transfer and print_event handlers return exact WriteOp[]", async () => {
		const handlerCode = `
			export default {
				handlers: {
					ft: async (event, ctx) => {
						ctx.insert("transfers", {
							sender: event.sender,
							recipient: event.recipient,
							amount: event.amount,
						});
						ctx.increment("holders", { address: event.sender }, { balance: -event.amount });
						ctx.increment("holders", { address: event.recipient }, { balance: event.amount });
					},
					swap: (event, ctx) => {
						ctx.insert("prints", {
							topic: event.topic,
							pool: event.data.pool,
							amount: event.data.amount,
						});
					},
				},
			};
		`;

		const res = await evaluateSandboxBlock(
			makeReq(handlerCode, [
				{
					sourceName: "ft",
					event: {
						sender: "SP1ALICE",
						recipient: "SP2BOB",
						amount: 2n ** 100n,
					},
					tx: TX,
				},
				{
					sourceName: "swap",
					event: {
						topic: "swap",
						data: { pool: "SP3POOL.amm", amount: 500n },
					},
					tx: { ...TX, txId: "0xtx2" },
				},
			]),
		);

		expect(res.ok).toBe(true);
		if (!res.ok) return;
		expect(res.processed).toBe(2);
		expect(res.errors).toBe(0);
		expect(res.ops).toHaveLength(2);
		expect(res.ops[0]?.txId).toBe("0xtx1");
		expect(res.ops[0]?.ops).toEqual([
			{
				kind: "insert",
				table: "transfers",
				data: {
					sender: "SP1ALICE",
					recipient: "SP2BOB",
					amount: 2n ** 100n,
					_block_height: 200_000,
					_tx_id: "0xtx1",
				},
			},
			{
				kind: "increment",
				table: "holders",
				data: {
					address: "SP1ALICE",
					_block_height: 200_000,
					_tx_id: "0xtx1",
					_upsert_keys: ["address"],
				},
				set: { balance: -(2n ** 100n) },
			},
			{
				kind: "increment",
				table: "holders",
				data: {
					address: "SP2BOB",
					_block_height: 200_000,
					_tx_id: "0xtx1",
					_upsert_keys: ["address"],
				},
				set: { balance: 2n ** 100n },
			},
		]);
		expect(res.ops[1]?.txId).toBe("0xtx2");
		expect(res.ops[1]?.ops).toEqual([
			{
				kind: "insert",
				table: "prints",
				data: {
					topic: "swap",
					pool: "SP3POOL.amm",
					amount: 500n,
					_block_height: 200_000,
					_tx_id: "0xtx2",
				},
			},
		]);
	});

	test("infinite loop terminates within timeout and does not crash subsequent requests", async () => {
		const loopHandler = `
			export default {
				handlers: {
					ft: () => {
						while (true) {}
					},
				},
			};
		`;
		const asyncLoopHandler = `
			export default {
				handlers: {
					ft: async () => {
						await Promise.resolve();
						while (true) {}
					},
				},
			};
		`;
		const goodHandler = `
			export default {
				handlers: {
					ft: (event, ctx) => {
						ctx.insert("transfers", {
							sender: event.sender,
							recipient: event.recipient,
							amount: event.amount,
						});
					},
				},
			};
		`;

		const server = startSandboxWorkerServer({ port: 0, hostname: "127.0.0.1" });
		try {
			const post = async (req: SandboxBlockRequest) => {
				const r = await fetch(`${server.url}/eval`, {
					method: "POST",
					headers: { "content-type": "application/json" },
					body: serializeSandboxJson(req),
				});
				expect(r.status).toBe(200);
				return deserializeSandboxJson<SandboxBlockResponse>(await r.text());
			};

			const t0 = Date.now();
			const syncTimeout = await post(
				makeReq(loopHandler, [{ sourceName: "ft", event: {}, tx: TX }], 50),
			);
			const syncElapsed = Date.now() - t0;
			expect(syncTimeout.ok).toBe(false);
			if (!syncTimeout.ok) expect(syncTimeout.code).toBe("TIMEOUT");
			expect(syncElapsed).toBeLessThan(500);

			const t1 = Date.now();
			const asyncTimeout = await post(
				makeReq(
					asyncLoopHandler,
					[{ sourceName: "ft", event: {}, tx: TX }],
					50,
				),
			);
			const asyncElapsed = Date.now() - t1;
			expect(asyncTimeout.ok).toBe(false);
			if (!asyncTimeout.ok) expect(asyncTimeout.code).toBe("TIMEOUT");
			expect(asyncElapsed).toBeLessThan(500);

			const subsequent = await post(
				makeReq(goodHandler, [
					{
						sourceName: "ft",
						event: { sender: "SP1", recipient: "SP2", amount: 7n },
						tx: TX,
					},
				]),
			);
			expect(subsequent.ok).toBe(true);
			if (subsequent.ok) {
				expect(subsequent.ops[0]?.ops[0]?.data.amount).toBe(7n);
			}
		} finally {
			server.stop();
		}
	});

	test("fetch, process.env, Bun.env, and Math.random fail with NONDETERMINISM and leak zero host env vars", async () => {
		const secret = "super-secret-sandbox-canary-value";
		process.env.SANDBOX_CANARY_SECRET = secret;
		try {
			const cases = [
				`export default { handlers: { ft: () => { fetch("https://example.com"); } } };`,
				`export default { handlers: { ft: (e, ctx) => { ctx.insert("transfers", { sender: process.env.SANDBOX_CANARY_SECRET, recipient: "x", amount: 1n }); } } };`,
				`export default { handlers: { ft: (e, ctx) => { ctx.insert("transfers", { sender: Bun.env.SANDBOX_CANARY_SECRET, recipient: "x", amount: 1n }); } } };`,
				"export default { handlers: { ft: () => { Math.random(); } } };",
			];

			for (const code of cases) {
				const res = await evaluateSandboxBlock(
					makeReq(code, [{ sourceName: "ft", event: {}, tx: TX }]),
				);
				expect(res.ok).toBe(false);
				if (!res.ok) {
					expect(res.code).toBe("NONDETERMINISM");
					expect(res.error).not.toContain(secret);
				}
			}
		} finally {
			delete process.env.SANDBOX_CANARY_SECRET;
		}
	});

	test("findOne miss and findMany return READ_UNSUPPORTED_ON_SHARED while in-block findOne hit succeeds", async () => {
		const missCode = `
			export default {
				handlers: {
					ft: async (event, ctx) => {
						await ctx.findOne("holders", { address: "SP_MISSING" });
					},
				},
			};
		`;
		const missRes = await evaluateSandboxBlock(
			makeReq(missCode, [{ sourceName: "ft", event: {}, tx: TX }]),
		);
		expect(missRes.ok).toBe(false);
		if (!missRes.ok) {
			expect(missRes.code).toBe("READ_UNSUPPORTED_ON_SHARED");
		}

		const manyCode = `
			export default {
				handlers: {
					ft: async (event, ctx) => {
						await ctx.findMany("holders", {});
					},
				},
			};
		`;
		const manyRes = await evaluateSandboxBlock(
			makeReq(manyCode, [{ sourceName: "ft", event: {}, tx: TX }]),
		);
		expect(manyRes.ok).toBe(false);
		if (!manyRes.ok) {
			expect(manyRes.code).toBe("READ_UNSUPPORTED_ON_SHARED");
		}

		const hitCode = `
			export default {
				handlers: {
					ft: async (event, ctx) => {
						ctx.upsert("holders", { address: "SP1" }, { balance: 10n });
						const row = await ctx.findOne("holders", { address: "SP1" });
						if (row && row.balance === 10n) {
							ctx.increment("holders", { address: "SP1" }, { balance: 5n });
						}
					},
				},
			};
		`;
		const hitRes = await evaluateSandboxBlock(
			makeReq(hitCode, [{ sourceName: "ft", event: {}, tx: TX }]),
		);
		expect(hitRes.ok).toBe(true);
		if (hitRes.ok) {
			expect(hitRes.ops[0]?.ops).toHaveLength(2);
		}
	});

	test("server triggers recycle callback after maxBatches", async () => {
		let recycled = false;
		const server = startSandboxWorkerServer({
			port: 0,
			hostname: "127.0.0.1",
			maxBatches: 2,
			onRecycle: () => {
				recycled = true;
			},
		});
		const code = `export default { handlers: { ft: (e, ctx) => { ctx.insert("transfers", { sender: "SP1", recipient: "SP2", amount: 1n }); } } };`;
		try {
			const send = () =>
				fetch(`${server.url}/eval`, {
					method: "POST",
					headers: { "content-type": "application/json" },
					body: serializeSandboxJson(
						makeReq(code, [{ sourceName: "ft", event: {}, tx: TX }]),
					),
				});
			expect((await send()).status).toBe(200);
			expect(recycled).toBe(false);
			expect((await send()).status).toBe(200);
			await Promise.resolve();
			expect(server.batches()).toBe(2);
			expect(recycled).toBe(true);
		} finally {
			server.stop();
		}
	});

	test("sandbox-worker imports zero DB drivers", () => {
		const source = readFileSync(
			join(import.meta.dir, "sandbox-worker.ts"),
			"utf8",
		);
		expect(source).not.toMatch(/from\s+["']@secondlayer\/shared\/db["']/);
		expect(source).not.toMatch(/from\s+["']kysely["']/);
		expect(source).not.toMatch(/from\s+["']postgres["']/);
	});

	test("bundled upsert field ops (add, min, max, once) record fieldOps and overlay same-block findOne", async () => {
		const source = `
			import { add, defineSubgraph, max, min, once } from "@secondlayer/subgraphs";

			export default defineSubgraph({
				name: "field-ops-sandbox",
				sources: { ft: { type: "ft_transfer" } },
				schema: {
					positions: {
						columns: {
							address: { type: "principal", unique: true },
							balance: { type: "int" },
							first_height: { type: "uint" },
							last_height: { type: "uint" },
							first_day: { type: "text" },
							tag: { type: "text", nullable: true },
						},
					},
				},
				handlers: {
					ft: async (event, ctx) => {
						ctx.upsert(
							"positions",
							{ address: event.recipient },
							{
								balance: add(event.amount),
								first_height: min(event.h),
								last_height: max(event.h),
								first_day: once(event.day),
								tag: event.tag,
							},
						);
						if (event.check) {
							const row = await ctx.findOne("positions", { address: event.recipient });
							if (
								!row ||
								row.balance !== 150n ||
								row.first_height !== 90 ||
								row.last_height !== 120 ||
								row.first_day !== "2026-01-01" ||
								row.tag !== "initial"
							) {
								throw new Error("overlay mismatch: " + JSON.stringify(row, (_, v) => typeof v === "bigint" ? v.toString() : v));
							}
						}
					},
				},
			});
		`;

		const bundled = await bundleSubgraphCode(source);
		const res = await evaluateSandboxBlock({
			subgraphId: "sg-field-ops",
			handlerCode: bundled.handlerCode,
			schema: bundled.schema as SubgraphSchema,
			block: BLOCK,
			events: [
				{
					sourceName: "ft",
					event: {
						recipient: "SP1ALICE",
						amount: 200n,
						h: 100,
						day: "2026-01-01",
						tag: "initial",
						check: false,
					},
					tx: TX,
				},
				{
					sourceName: "ft",
					event: {
						recipient: "SP1ALICE",
						amount: -50n,
						h: 90,
						day: "2026-01-02",
						tag: undefined,
						check: false,
					},
					tx: { ...TX, txId: "0xtx2" },
				},
				{
					sourceName: "ft",
					event: {
						recipient: "SP1ALICE",
						amount: 0n,
						h: 120,
						day: "2026-01-03",
						tag: undefined,
						check: true,
					},
					tx: { ...TX, txId: "0xtx3" },
				},
			],
			timeoutMs: 50,
		});

		expect(res.ok).toBe(true);
		if (!res.ok) return;
		expect(res.processed).toBe(3);
		expect(res.errors).toBe(0);
		expect(res.ops[0]?.ops[0]?.fieldOps).toEqual({
			balance: "add",
			first_height: "min",
			last_height: "max",
			first_day: "once",
		});
		expect(res.ops[0]?.ops[0]?.data.balance).toBe(200n);
		expect("tag" in (res.ops[1]?.ops[0]?.data ?? {})).toBe(false);
	});
});
