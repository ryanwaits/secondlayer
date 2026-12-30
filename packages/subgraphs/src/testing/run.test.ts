import { describe, expect, test } from "bun:test";
import { Cl, serializeCV, uintCV } from "@secondlayer/stacks/clarity";
import {
	probeHandlers,
	runSubgraphTest,
	toContractCallPayload,
	toHandlerPayload,
} from "./run.ts";

const schema = {
	rows: { columns: { height: { type: "uint" }, note: { type: "text" } } },
} as never;

const printSource = { type: "print_event", contractId: "SP1.token" };

function printRow(height: number) {
	return {
		event_type: "print",
		contract_id: "SP1.token",
		block_height: height,
		tx_id: `0x${height}`,
		tx_sender: "SP_SIGNER",
		tx_type: "contract_call",
		tx_status: "success",
		payload: { topic: "print", value: { note: "hi" } },
	};
}

describe("runSubgraphTest tx context", () => {
	test("ctx.tx comes from the row's submitting transaction", async () => {
		const seen: unknown[] = [];
		const result = await runSubgraphTest({
			schema,
			sources: { prints: printSource },
			handlers: {
				prints: (_e: unknown, ctx: { tx: unknown }) => {
					seen.push(ctx.tx);
				},
			},
			events: { prints: [printRow(10)] },
		});
		expect(result.matched).toBe(1);
		expect(seen[0]).toMatchObject({
			txId: "0x10",
			sender: "SP_SIGNER",
			type: "contract_call",
			status: "success",
		});
	});

	test("a transfer's asset sender never becomes ctx.tx.sender", async () => {
		const seen: Array<{ sender: string }> = [];
		await runSubgraphTest({
			schema,
			sources: { moves: { type: "ft_transfer" } },
			handlers: {
				moves: (_e: unknown, ctx: { tx: { sender: string } }) => {
					seen.push(ctx.tx);
				},
			},
			events: {
				moves: [
					{
						event_type: "ft_transfer",
						tx_id: "0x1",
						block_height: 1,
						sender: "SP_ASSET_FROM",
						recipient: "SP_ASSET_TO",
						amount: "5",
						asset_identifier: "SP1.t::t",
						tx_sender: "SP_SIGNER",
					},
				],
			},
		});
		expect(seen[0]?.sender).toBe("SP_SIGNER");
	});

	test("an event row without tx context fails the run instead of guessing", async () => {
		const { tx_sender: _drop, ...bare } = printRow(10);
		await expect(
			runSubgraphTest({
				schema,
				sources: { prints: printSource },
				handlers: { prints: () => {} },
				events: { prints: [bare] },
			}),
		).rejects.toThrow("has no tx_sender");
	});
});

describe("runSubgraphTest handler errors", () => {
	test("a throwing handler returns HANDLER_ERROR with the message", async () => {
		const result = await runSubgraphTest({
			schema,
			sources: { transfers: printSource },
			handlers: {
				transfers: () => {
					throw new TypeError("cannot read x of undefined");
				},
			},
			events: { transfers: [printRow(10)] },
		});
		expect(result.ok).toBe(false);
		expect(result.code).toBe("HANDLER_ERROR");
		expect(result.errors?.[0]?.error).toContain("cannot read x of undefined");
		expect(result.errors?.[0]?.blockHeight).toBe(10);
		expect(result.errors?.[0]?.source).toBe("transfers");
	});

	test("errors fail closed even when some events write", async () => {
		let calls = 0;
		const result = await runSubgraphTest({
			schema,
			sources: { transfers: printSource },
			handlers: {
				transfers: (
					_e: unknown,
					ctx: {
						insert: (table: string, row: Record<string, unknown>) => void;
					},
				) => {
					calls++;
					if (calls === 1) throw new Error("first fails");
					ctx.insert("rows", { height: 1, note: "ok" });
				},
			},
			events: { transfers: [printRow(10), printRow(11)] },
		});
		expect(result.ok).toBe(false);
		expect(result.code).toBe("HANDLER_ERROR");
		expect(result.written).toBe(1);
		expect(result.errors).toHaveLength(1);
	});

	test("errors are capped at 20", async () => {
		const result = await runSubgraphTest({
			schema,
			sources: { transfers: printSource },
			handlers: {
				transfers: () => {
					throw new Error("boom");
				},
			},
			events: {
				transfers: Array.from({ length: 30 }, (_, i) => printRow(i + 1)),
			},
		});
		expect(result.errors).toHaveLength(20);
	});

	test("a handler that writes nothing without throwing stays EMPTY_MAPPING", async () => {
		const result = await runSubgraphTest({
			schema,
			sources: { transfers: printSource },
			handlers: { transfers: () => {} },
			events: { transfers: [printRow(10)] },
		});
		expect(result.code).toBe("EMPTY_MAPPING");
		expect(result.errors).toBeUndefined();
	});
});

describe("runSubgraphTest block context", () => {
	test("ctx.block follows each event row", async () => {
		const seen: number[] = [];
		await runSubgraphTest({
			schema,
			sources: { transfers: printSource },
			handlers: {
				transfers: (_e: unknown, ctx: { block: { height: number } }) => {
					seen.push(ctx.block.height);
				},
			},
			events: { transfers: [printRow(100), printRow(250)] },
		});
		expect(seen).toEqual([100, 250]);
	});
});

describe("toHandlerPayload VM state decoding", () => {
	const uintHex = `0x${serializeCV(uintCV(42n))}`;

	test("var_set decodes the Clarity value", () => {
		const payload = toHandlerPayload(undefined, {
			event_type: "var_set",
			contract_id: "SP1.c",
			var_name: "counter",
			raw_value: uintHex,
		});
		expect(payload.rawValue).toBe(uintHex);
		expect(payload.value).toBe(42n);
	});

	test("map_set decodes key and value", () => {
		const payload = toHandlerPayload(undefined, {
			event_type: "map_set",
			contract_id: "SP1.c",
			map: "balances",
			raw_key: uintHex,
			raw_value: uintHex,
		});
		expect(payload.key).toBe(42n);
		expect(payload.value).toBe(42n);
	});

	test("map_delete decodes the key and omits value", () => {
		const payload = toHandlerPayload(undefined, {
			event_type: "map_delete",
			contract_id: "SP1.c",
			map: "balances",
			raw_key: uintHex,
		});
		expect(payload.key).toBe(42n);
		expect("value" in payload).toBe(false);
	});

	test("nested_contract_call decodes args and result", () => {
		const payload = toHandlerPayload(undefined, {
			event_type: "nested_contract_call",
			contract_id: "SP1.c",
			function_name: "go",
			function_args: [uintHex],
			raw_result: uintHex,
		});
		expect(payload.args).toEqual([42n]);
		expect(payload.arguments).toEqual([uintHex]);
		expect(payload.result).toBe(42n);
	});
});

describe("probeHandlers", () => {
	test("a throwing handler reports HANDLER_ERROR with errors", async () => {
		const result = await probeHandlers(
			{
				schema,
				sources: { transfers: printSource },
				handlers: {
					transfers: () => {
						throw new Error("bad mapping");
					},
				},
			},
			[
				{
					source: "transfers",
					event: { topic: "x", contractId: "SP1.token", data: {} },
				},
			],
		);
		expect(result.matched).toBe(1);
		expect(result.written).toBe(0);
		expect(result.code).toBe("HANDLER_ERROR");
		expect(result.errors?.[0]?.error).toBe("bad mapping");
	});
});

describe("print_event BigInt decoding and coercion", () => {
	test("decodes raw_value hex so uint/int arrive as bigint and strips topic", async () => {
		const rawHex = `0x${serializeCV(
			Cl.tuple({
				topic: Cl.stringAscii("completed-deposit"),
				fee: Cl.uint(250n),
				"burn-height": Cl.uint(900000n),
				delta: Cl.int(-7n),
			}),
		)}`;
		const seen: Array<{
			feeScaled: bigint;
			burnHeight: bigint;
			delta: bigint;
			keys: string[];
		}> = [];
		const result = await runSubgraphTest({
			schema,
			sources: {
				deposits: {
					type: "print_event",
					contractId: "SP1.sbtc",
					topic: "completed-deposit",
				},
			},
			handlers: {
				deposits: (
					e: { data: { fee: bigint; burnHeight: bigint; delta: bigint } },
					ctx: { insert: (t: string, r: Record<string, unknown>) => void },
				) => {
					seen.push({
						feeScaled: e.data.fee * 10_000n,
						burnHeight: e.data.burnHeight,
						delta: e.data.delta,
						keys: Object.keys(e.data),
					});
					ctx.insert("rows", { height: Number(e.data.burnHeight), note: "ok" });
				},
			},
			events: {
				deposits: [
					{
						event_type: "print",
						contract_id: "SP1.sbtc",
						block_height: 100,
						tx_id: "0x100",
						tx_sender: "SP_SIGNER",
						payload: {
							topic: "print",
							value: {
								topic: "completed-deposit",
								fee: "250",
								"burn-height": "900000",
								delta: "-7",
							},
							raw_value: rawHex,
						},
					},
				],
			},
		});
		expect(result.ok).toBe(true);
		expect(seen).toEqual([
			{
				feeScaled: 2_500_000n,
				burnHeight: 900_000n,
				delta: -7n,
				keys: ["burnHeight", "delta", "fee"],
			},
		]);
	});

	test("coerces declared prints uint/int, nested tuple, list, and optional strings to bigint without raw_value", async () => {
		const seen: Array<{
			feeScaled: bigint;
			signed: bigint;
			nestedAmt: bigint;
			amounts: bigint[];
			optTip: bigint | null | undefined;
		}> = [];
		const result = await runSubgraphTest({
			schema,
			sources: {
				swaps: {
					type: "print_event",
					contractId: "SP1.dex",
					topic: "swap",
					prints: {
						swap: {
							fee: "uint",
							signed: "int",
							meta: { tuple: { amountIn: "uint" } },
							splits: { list: "uint" },
							tip: { type: "uint", optional: true },
						},
					},
				},
			},
			handlers: {
				swaps: (
					e: {
						data: {
							fee: bigint;
							signed: bigint;
							meta: { amountIn: bigint };
							splits: bigint[];
							tip?: bigint | null;
						};
					},
					ctx: { insert: (t: string, r: Record<string, unknown>) => void },
				) => {
					seen.push({
						feeScaled: e.data.fee * 10_000n,
						signed: e.data.signed + 10n,
						nestedAmt: e.data.meta.amountIn * 2n,
						amounts: e.data.splits,
						optTip: e.data.tip,
					});
					ctx.insert("rows", { height: 1, note: "ok" });
				},
			},
			events: {
				swaps: [
					{
						event_type: "print",
						contract_id: "SP1.dex",
						block_height: 50,
						tx_id: "0x50",
						tx_sender: "SP_SIGNER",
						payload: {
							topic: "print",
							value: {
								topic: "swap",
								fee: "30",
								signed: "-5",
								meta: { "amount-in": "500" },
								splits: ["1", "2", "3"],
								tip: "7",
							},
						},
					},
				],
			},
		});
		expect(result.ok).toBe(true);
		expect(seen).toEqual([
			{
				feeScaled: 300_000n,
				signed: 5n,
				nestedAmt: 1000n,
				amounts: [1n, 2n, 3n],
				optTip: 7n,
			},
		]);
	});
});

describe("contract_call event.input decoding", () => {
	const abi = {
		functions: [
			{
				name: "initiate-withdrawal-request",
				access: "public",
				args: [
					{ name: "amount", type: "uint128" },
					{
						name: "recipient",
						type: {
							tuple: [
								{ name: "version", type: { buffer: { length: 1 } } },
								{ name: "hashbytes", type: { buffer: { length: 32 } } },
							],
						},
					},
					{ name: "max-fee", type: "uint128" },
					{ name: "memo", type: { optional: "int128" } },
				],
				outputs: { type: { response: { ok: "uint128", error: "uint128" } } },
			},
		],
	};

	test("toContractCallPayload decodes event.input from Index JSON args with filter.abi", () => {
		const payload = toContractCallPayload(
			{
				sender: "SP1USER",
				contract_id: "SP1.sbtc-withdrawal",
				function_name: "initiate-withdrawal-request",
				args: [
					"100000",
					{ version: "0x00", hashbytes: "0xdeadbeef" },
					"500",
					"-3",
				],
				result: { ok: "1" },
				result_hex: null,
				tx_id: "0xcc1",
				status: "success",
			},
			{ abi, functionName: "initiate-withdrawal-request" },
		);
		const input = payload.input as Record<string, unknown>;
		expect(input.amount).toBe(100_000n);
		expect(input.maxFee).toBe(500n);
		expect(input.memo).toBe(-3n);
		const recipient = input.recipient as {
			version: Uint8Array;
			hashbytes: Uint8Array;
		};
		expect(recipient.version).toEqual(new Uint8Array([0x00]));
		expect(recipient.hashbytes).toEqual(
			new Uint8Array([0xde, 0xad, 0xbe, 0xef]),
		);
	});

	test("runSubgraphTest passes filter.abi so handlers receive typed event.input", async () => {
		let capturedTotal = 0n;
		const result = await runSubgraphTest({
			schema,
			sources: {
				withdrawals: {
					type: "contract_call",
					contractId: "SP1.sbtc-withdrawal",
					functionName: "initiate-withdrawal-request",
					abi,
				},
			},
			handlers: {
				withdrawals: (
					e: { input: { amount: bigint; maxFee: bigint } },
					ctx: { insert: (t: string, r: Record<string, unknown>) => void },
				) => {
					capturedTotal = e.input.amount + e.input.maxFee;
					ctx.insert("rows", { height: 1, note: String(capturedTotal) });
				},
			},
			events: {
				withdrawals: [
					{
						sender: "SP1USER",
						contract_id: "SP1.sbtc-withdrawal",
						function_name: "initiate-withdrawal-request",
						args: [
							"100000",
							{ version: "0x00", hashbytes: "0xdeadbeef" },
							"500",
							null,
						],
						result: { ok: "1" },
						result_hex: null,
						tx_id: "0xcc1",
						status: "success",
						block_height: 200,
						tx_index: 1,
					},
				],
			},
		});
		expect(result.ok).toBe(true);
		expect(capturedTotal).toBe(100_500n);
	});
});

describe("runSubgraphTest chronological ordering and fail-closed multi-source", () => {
	test("interleaves multi-source events by (block_height, tx_index, event_index) and commits across blocks", async () => {
		const order: string[] = [];
		const joinSchema = {
			requests: {
				columns: {
					req_id: { type: "text" },
					status: { type: "text" },
				},
				uniqueKeys: [["req_id"]],
			},
		} as never;

		const result = await runSubgraphTest({
			schema: joinSchema,
			sources: {
				created: { type: "print_event", contractId: "SP1.c", topic: "create" },
				settled: { type: "print_event", contractId: "SP1.c", topic: "settle" },
			},
			handlers: {
				created: (
					e: { data: { reqId: string } },
					ctx: {
						block: { height: number };
						insert: (t: string, r: Record<string, unknown>) => void;
					},
				) => {
					order.push(`created:${ctx.block.height}:${e.data.reqId}`);
					ctx.insert("requests", { req_id: e.data.reqId, status: "pending" });
				},
				settled: async (
					e: { data: { reqId: string } },
					ctx: {
						block: { height: number };
						findOne: (
							t: string,
							w: Record<string, unknown>,
						) => Promise<Record<string, unknown> | null>;
						update: (
							t: string,
							w: Record<string, unknown>,
							s: Record<string, unknown>,
						) => void;
					},
				) => {
					const prior = await ctx.findOne("requests", { req_id: e.data.reqId });
					order.push(
						`settled:${ctx.block.height}:${e.data.reqId}:${prior?.status ?? "missing"}`,
					);
					ctx.update("requests", { req_id: e.data.reqId }, { status: "done" });
				},
			},
			events: {
				created: [
					{
						event_type: "print",
						contract_id: "SP1.c",
						block_height: 10,
						tx_index: 0,
						event_index: 0,
						tx_id: "0x10",
						tx_sender: "SP1",
						payload: {
							topic: "print",
							value: { topic: "create", "req-id": "r1" },
						},
					},
					{
						event_type: "print",
						contract_id: "SP1.c",
						block_height: 12,
						tx_index: 0,
						event_index: 0,
						tx_id: "0x12",
						tx_sender: "SP1",
						payload: {
							topic: "print",
							value: { topic: "create", "req-id": "r2" },
						},
					},
				],
				settled: [
					{
						event_type: "print",
						contract_id: "SP1.c",
						block_height: 11,
						tx_index: 0,
						event_index: 0,
						tx_id: "0x11",
						tx_sender: "SP1",
						payload: {
							topic: "print",
							value: { topic: "settle", "req-id": "r1" },
						},
					},
				],
			},
		});

		expect(result.ok).toBe(true);
		expect(order).toEqual([
			"created:10:r1",
			"settled:11:r1:pending",
			"created:12:r2",
		]);
		expect(result.tables[0]?.rows).toBe(2);
	});

	test("multi-source run with one throwing handler and one writing handler fails closed", async () => {
		const result = await runSubgraphTest({
			schema,
			sources: {
				good: printSource,
				broken: printSource,
			},
			handlers: {
				good: (
					_e: unknown,
					ctx: { insert: (t: string, r: Record<string, unknown>) => void },
				) => {
					ctx.insert("rows", { height: 10, note: "good" });
				},
				broken: (
					_e: unknown,
					ctx: { insert: (t: string, r: Record<string, unknown>) => void },
				) => {
					ctx.insert("rows", { height: 11, note: "partial" });
					throw new Error("handler crashed");
				},
			},
			events: {
				good: [printRow(10)],
				broken: [printRow(11)],
			},
		});
		expect(result.ok).toBe(false);
		expect(result.code).toBe("HANDLER_ERROR");
		expect(result.written).toBe(1);
		expect(result.errors).toHaveLength(1);
		expect(result.errors?.[0]?.source).toBe("broken");
	});
});

describe("runSubgraphTest preview traces", () => {
	test("populates top-level inKeys on ft_transfer and records increment/upsert/update outs", async () => {
		const balanceSchema = {
			holders: {
				columns: {
					address: { type: "principal" },
					balance: { type: "uint" },
					label: { type: "text" },
				},
				uniqueKeys: [["address"]],
			},
		} as never;

		const result = await runSubgraphTest({
			schema: balanceSchema,
			sources: {
				transfers: {
					type: "ft_transfer",
					assetIdentifier: "SP1.sbtc::sbtc-token",
				},
			},
			handlers: {
				transfers: (
					e: { sender: string; recipient: string; amount: bigint },
					ctx: {
						increment: (
							t: string,
							k: Record<string, unknown>,
							d: Record<string, bigint>,
						) => void;
						upsert: (
							t: string,
							k: Record<string, unknown>,
							r: Record<string, unknown>,
						) => void;
						update: (
							t: string,
							w: Record<string, unknown>,
							s: Record<string, unknown>,
						) => void;
					},
				) => {
					ctx.increment(
						"holders",
						{ address: e.recipient },
						{ balance: e.amount },
					);
					ctx.upsert(
						"holders",
						{ address: e.sender },
						{ balance: 0n, label: "seen" },
					);
					ctx.update("holders", { address: e.sender }, { label: "updated" });
				},
			},
			events: {
				transfers: [
					{
						event_type: "ft_transfer",
						tx_id: "0xft1",
						block_height: 50,
						sender: "SP1FROM",
						recipient: "SP2TO",
						amount: "100",
						asset_identifier: "SP1.sbtc::sbtc-token",
						tx_sender: "SP1FROM",
					},
				],
			},
			trace: true,
		});

		expect(result.ok).toBe(true);
		expect(result.traces).toHaveLength(1);
		expect(result.traces?.[0]?.inKeys).toEqual([
			"sender",
			"recipient",
			"amount",
			"assetIdentifier",
		]);
		expect(result.traces?.[0]?.outs).toEqual([
			{ table: "holders", keys: ["address", "balance"], op: "increment" },
			{ table: "holders", keys: ["address", "balance", "label"], op: "upsert" },
			{ table: "holders", keys: ["address", "label"], op: "update" },
		]);
	});
});
