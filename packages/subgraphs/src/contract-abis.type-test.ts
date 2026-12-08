import { expectTypeOf } from "expect-type";
import { defineSubgraph } from "./define.ts";

declare module "./events.ts" {
	interface ContractAbis {
		"SP.registered": {
			functions: [
				{
					name: "deposit";
					access: "public";
					args: [{ name: "amount"; type: "uint128" }];
					outputs: { response: { ok: "bool"; error: "uint128" } };
				},
			];
			maps: [
				{ name: "balances"; key: "principal"; value: "uint128" },
				{
					name: "positions";
					key: { tuple: [{ name: "pool-id"; type: "uint128" }] };
					value: { tuple: [{ name: "last-updated"; type: "uint128" }] };
				},
			];
			variables: [{ name: "assets"; type: "uint128"; access: "variable" }];
		};
	}
}

const explicitAbi = {
	functions: [],
	maps: [],
	variables: [{ name: "assets", type: "bool", access: "variable" }],
} as const;

defineSubgraph({
	name: "contract-abis-type-test",
	sources: {
		assets: { type: "var_set", contractId: "SP.registered", varName: "assets" },
		balances: { type: "map_set", contractId: "SP.registered", map: "balances" },
		positions: {
			type: "map_insert",
			contractId: "SP.registered",
			map: "positions",
		},
		gone: { type: "map_delete", contractId: "SP.registered", map: "balances" },
		deposit: {
			type: "contract_call",
			contractId: "SP.registered",
			functionName: "deposit",
		},
		unregistered: {
			type: "var_set",
			contractId: "SP.unregistered",
			varName: "assets",
		},
		contractSet: {
			type: "var_set",
			contractId: ["SP.registered", "SP.unregistered"],
			varName: "assets",
		},
		explicit: {
			type: "var_set",
			contractId: "SP.registered",
			varName: "assets",
			abi: explicitAbi,
		},
	},
	schema: { rows: { columns: { k: { type: "text" } } } },
	handlers: {
		assets: (event) => {
			expectTypeOf(event.value).toEqualTypeOf<bigint>();
		},
		balances: (event) => {
			expectTypeOf(event.key).toEqualTypeOf<string>();
			expectTypeOf(event.value).toEqualTypeOf<bigint>();
		},
		positions: (event) => {
			expectTypeOf(event.key).toEqualTypeOf<{ poolId: bigint }>();
			expectTypeOf(event.value).toEqualTypeOf<{ lastUpdated: bigint }>();
		},
		gone: (event) => {
			expectTypeOf(event.key).toEqualTypeOf<string>();
		},
		deposit: (event) => {
			expectTypeOf(event.input).toEqualTypeOf<{ amount: bigint }>();
		},
		unregistered: (event) => {
			expectTypeOf(event.value).toEqualTypeOf<unknown>();
		},
		contractSet: (event) => {
			expectTypeOf(event.value).toEqualTypeOf<unknown>();
		},
		explicit: (event) => {
			expectTypeOf(event.value).toEqualTypeOf<boolean>();
		},
	},
});
