import { describe, expect, test } from "bun:test";
import type { AbiContract } from "@secondlayer/stacks/clarity";
import { generateSubgraphScaffold } from "../src/generators/subgraph-scaffold.ts";

const hiroStyleAbi = {
	functions: [
		{
			name: "set-hash",
			access: "public",
			args: [{ name: "new-hash", type: { buffer: { length: 32 } } }],
			outputs: { type: { response: { ok: "bool", error: "uint128" } } },
		},
		{
			name: "get-hash",
			access: "read_only",
			args: [],
			outputs: { type: { buffer: { length: 32 } } },
		},
	],
} as unknown as AbiContract;

describe("subgraphs scaffold --functions", () => {
	test("emits a normalized as-const abi from a registry-shaped abi", async () => {
		const code = await generateSubgraphScaffold({
			contractId: "SP2X0TZ59D5SZ8ACQ6YMCHHNR2ZN51Z32E2CJ173.hashes",
			abi: hiroStyleAbi,
			functions: ["set-hash"],
		});
		expect(code).toContain("buff:");
		expect(code).not.toContain("buffer:");
		expect(code).toContain("functionName: 'set-hash'");
		expect(code).toContain("event.input.newHash");
	});

	test("rejects function names that are not public functions", async () => {
		await expect(
			generateSubgraphScaffold({
				contractId: "SP2X0TZ59D5SZ8ACQ6YMCHHNR2ZN51Z32E2CJ173.hashes",
				abi: hiroStyleAbi,
				functions: ["get-hash"],
			}),
		).rejects.toThrow("are public functions");
	});
});
