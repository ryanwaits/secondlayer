import { describe, expect, test } from "bun:test";
import { serializeCV, uintCV } from "@secondlayer/stacks/clarity";
import { probeHandlers, runSubgraphTest, toHandlerPayload } from "./run.ts";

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

	test("errors are kept alongside rows when some events write", async () => {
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
		expect(result.ok).toBe(true);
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
