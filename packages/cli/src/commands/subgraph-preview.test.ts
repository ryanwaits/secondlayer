import { describe, expect, test } from "bun:test";
import { formatEventTrace } from "./subgraph-preview.ts";

describe("formatEventTrace", () => {
	test("renders FT IN keys and increment/upsert/update OUT operations", () => {
		const lines = formatEventTrace({
			source: "transfers",
			blockHeight: 50,
			txId: "0xabc",
			inKeys: ["sender", "recipient", "amount", "assetIdentifier"],
			outs: [
				{ table: "holders", keys: ["address", "balance"], op: "increment" },
				{ table: "holders", keys: ["address", "label"], op: "upsert" },
				{ table: "transfers", keys: ["sender", "amount"], op: "insert" },
			],
		});
		expect(lines).toEqual([
			"block 50  tx 0xabc  source=transfers",
			"  IN   { sender, recipient, amount, assetIdentifier }",
			"  OUT  increment holders ← { address, balance }",
			"  OUT  upsert holders ← { address, label }",
			"  OUT  transfers ← { sender, amount }",
		]);
	});

	test("renders empty OUT as (no write)", () => {
		const lines = formatEventTrace({
			source: "transfers",
			blockHeight: 50,
			txId: "0xabc",
			inKeys: ["amount"],
			outs: [],
		});
		expect(lines).toEqual([
			"block 50  tx 0xabc  source=transfers",
			"  IN   { amount }",
			"  OUT  (no write)",
		]);
	});
});
