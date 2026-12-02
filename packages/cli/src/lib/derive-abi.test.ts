import { describe, expect, test } from "bun:test";
import { withDerivedAbis } from "./derive-abi.ts";

const CONTRACT = "SP000000000000000000002Q6VF78.pox-5";

const client = {
	async getContractInfo() {
		return {
			functions: [],
			maps: [
				{
					name: "balances",
					key: "uint128",
					value: "uint128",
				},
			],
			variables: [{ name: "counter", type: "uint128", access: "variable" }],
		};
	},
} as never;

function sourceFor(type: string, stateKey: string, stateName: string) {
	return `import { defineSubgraph } from "@secondlayer/subgraphs";
export default defineSubgraph({
	name: "state",
	sources: { writes: { type: "${type}", contractId: "${CONTRACT}", ${stateKey}: "${stateName}" } },
	schema: { rows: { columns: { n: { type: "uint" } } } },
	handlers: { writes: () => {} },
});`;
}

describe("withDerivedAbis state sources", () => {
	test("a map_set source naming a map gets its contract abi", async () => {
		const derived = await withDerivedAbis(
			sourceFor("map_set", "map", "balances"),
			client,
		);
		expect(Object.keys(derived.abis)).toEqual(["writes"]);
		expect(derived.source).toContain("abi:");
	});

	test("a var_set source naming a variable gets its contract abi", async () => {
		const derived = await withDerivedAbis(
			sourceFor("var_set", "varName", "counter"),
			client,
		);
		expect(Object.keys(derived.abis)).toEqual(["writes"]);
	});

	test("a state source naming something the contract lacks still fails", async () => {
		await expect(
			withDerivedAbis(sourceFor("map_set", "map", "missing"), client),
		).rejects.toThrow("does not define");
	});

	test("an abi the author wrote is left alone", async () => {
		const source = sourceFor("map_set", "map", "balances").replace(
			'map: "balances"',
			'map: "balances", abi: { functions: [] }',
		);
		const derived = await withDerivedAbis(source, client);
		expect(derived.abis).toEqual({});
	});
});
