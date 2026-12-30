import { describe, expect, test } from "bun:test";
import { add, isFieldOp, max, min, once } from "../ops.ts";
import type { WriteOp } from "./context.ts";
import {
	type SandboxBlockRequest,
	type SandboxBlockResponse,
	decodeSandboxValue,
	deserializeSandboxJson,
	encodeSandboxValue,
	parseSandboxBlockRequest,
	serializeSandboxJson,
} from "./sandbox-protocol.ts";

describe("sandbox-protocol lossless codec", () => {
	test("round-trips bigint values including 2n**128n, negative, and zero", () => {
		const big = 2n ** 128n;
		const payload = {
			u128: big,
			neg: -98765432101234567890n,
			zero: 0n,
			nested: { amounts: [1n, big, -1n] },
		};
		const serialized = serializeSandboxJson(payload);
		const restored = deserializeSandboxJson<typeof payload>(serialized);

		expect(restored.u128).toBe(big);
		expect(typeof restored.u128).toBe("bigint");
		expect(restored.neg).toBe(-98765432101234567890n);
		expect(restored.zero).toBe(0n);
		expect(restored.nested.amounts).toEqual([1n, big, -1n]);
	});

	test("round-trips Uint8Array, Date, null, arrays, and nested Clarity-like structures", () => {
		const bytes = new Uint8Array([0, 1, 2, 127, 128, 255]);
		const when = new Date("2026-12-12T12:34:56.789Z");
		const payload = {
			buf: bytes,
			createdAt: when,
			nothing: null,
			ok: true,
			count: 42,
			nested: {
				tuple: {
					sender: "SP2C2YFP12AJZB4MABJBAJ55XECVS7E4PMMZ89YZR",
					amount: 2n ** 128n - 1n,
					memo: new Uint8Array([0xde, 0xad, 0xbe, 0xef]),
					list: [null, 5n, "abc", [bytes]],
				},
			},
		};

		const serialized = serializeSandboxJson(payload);
		const restored = deserializeSandboxJson<typeof payload>(serialized);

		expect(restored.buf).toBeInstanceOf(Uint8Array);
		expect(Array.from(restored.buf)).toEqual([0, 1, 2, 127, 128, 255]);
		expect(restored.createdAt).toBeInstanceOf(Date);
		expect(restored.createdAt.toISOString()).toBe(when.toISOString());
		expect(restored.nothing).toBeNull();
		expect(restored.ok).toBe(true);
		expect(restored.count).toBe(42);
		expect(restored.nested.tuple.amount).toBe(2n ** 128n - 1n);
		expect(Array.from(restored.nested.tuple.memo)).toEqual([
			0xde, 0xad, 0xbe, 0xef,
		]);
		expect(restored.nested.tuple.list[0]).toBeNull();
		expect(restored.nested.tuple.list[1]).toBe(5n);
		expect(restored.nested.tuple.list[2]).toBe("abc");
		const nestedBytes = (restored.nested.tuple.list[3] as Uint8Array[])[0];
		expect(nestedBytes).toBeInstanceOf(Uint8Array);
		expect(Array.from(nestedBytes as Uint8Array)).toEqual([
			0, 1, 2, 127, 128, 255,
		]);
	});

	test("escapes literal plain objects that share reserved tag keys", () => {
		const literal = {
			a: { __bigint: "not-a-bigint" },
			b: { __uint8array: "not-bytes" },
			c: { __date: "not-a-date" },
			d: { __escaped: { nested: 10n } },
		};
		const restored = deserializeSandboxJson<typeof literal>(
			serializeSandboxJson(literal),
		);
		expect(restored).toEqual(literal);
		expect(typeof restored.a.__bigint).toBe("string");
		expect(restored.d.__escaped.nested).toBe(10n);
	});

	test("round-trips WriteOp[] for insert, upsert, update, delete, and increment", () => {
		const ops: WriteOp[] = [
			{
				kind: "insert",
				table: "transfers",
				data: {
					sender: "SP1",
					recipient: "SP2",
					amount: 2n ** 128n,
					memo: new Uint8Array([1, 2, 3]),
					_block_height: 100,
					_tx_id: "0xabc",
				},
			},
			{
				kind: "insert",
				table: "holders",
				data: {
					address: "SP1",
					balance: 500n,
					_block_height: 100,
					_tx_id: "0xabc",
					_upsert_keys: ["address"],
				},
			},
			{
				kind: "increment",
				table: "holders",
				data: {
					address: "SP1",
					_block_height: 100,
					_tx_id: "0xabc",
					_upsert_keys: ["address"],
				},
				set: { balance: -250n },
			},
			{
				kind: "update",
				table: "holders",
				data: { address: "SP2" },
				set: { last_seen: 100 },
			},
			{
				kind: "delete",
				table: "holders",
				data: { address: "SP3" },
			},
		];

		const response: SandboxBlockResponse = {
			ok: true,
			ops: [{ txId: "0xabc", ops }],
			processed: 1,
			errors: 0,
		};
		const restored = deserializeSandboxJson<SandboxBlockResponse>(
			serializeSandboxJson(response),
		);
		expect(restored).toEqual(response);
		if (restored.ok) {
			expect(restored.ops[0]?.ops[0]?.data.amount).toBe(2n ** 128n);
			expect(restored.ops[0]?.ops[2]?.set?.balance).toBe(-250n);
		}
	});

	test("parseSandboxBlockRequest validates and clamps timeoutMs", () => {
		const req: SandboxBlockRequest = {
			subgraphId: "sg-1",
			handlerCode: "export default { handlers: {} };",
			schema: {
				transfers: {
					columns: { amount: { type: "uint" } },
				},
			},
			block: {
				height: 100,
				hash: "0xblock",
				timestamp: 1700000000,
				burnBlockHeight: 800000,
			},
			events: [
				{
					sourceName: "transfer",
					event: { amount: 1000n },
					tx: {
						txId: "0xtx1",
						sender: "SP1",
						type: "contract_call",
						status: "success",
					},
				},
			],
			timeoutMs: 9999,
		};
		const wire = decodeSandboxValue(
			JSON.parse(JSON.stringify(encodeSandboxValue(req))),
		);
		const parsed = parseSandboxBlockRequest(wire);
		expect(parsed.timeoutMs).toBe(50);
		expect(parsed.events[0]?.event.amount).toBe(1000n);
	});

	test("round-trips FieldOp objects with nested bigints and WriteOp fieldOps", () => {
		const payload = {
			delta: add(2n ** 128n),
			neg: add(-42n),
			lo: min(100n),
			hi: max("2026-12-30"),
			first: once("2026-01-01"),
			nullable: once(null),
			op: {
				kind: "insert",
				table: "holders",
				data: {
					address: "SP1",
					balance: 500n,
					first_seen: 10,
					_block_height: 10,
					_tx_id: "0x1",
					_upsert_keys: ["address"],
				},
				fieldOps: { balance: "add", first_seen: "min" },
			} satisfies WriteOp,
		};
		const restored = deserializeSandboxJson<typeof payload>(
			serializeSandboxJson(payload),
		);
		expect(isFieldOp(restored.delta)).toBe(true);
		expect(restored.delta).toEqual({ __sl_op: "add", value: 2n ** 128n });
		expect(restored.neg).toEqual({ __sl_op: "add", value: -42n });
		expect(restored.lo).toEqual({ __sl_op: "min", value: 100n });
		expect(restored.hi).toEqual({ __sl_op: "max", value: "2026-12-30" });
		expect(restored.first).toEqual({ __sl_op: "once", value: "2026-01-01" });
		expect(restored.nullable).toEqual({ __sl_op: "once", value: null });
		expect(restored.op.fieldOps).toEqual({ balance: "add", first_seen: "min" });
		expect(restored.op.data.balance).toBe(500n);
	});
});
