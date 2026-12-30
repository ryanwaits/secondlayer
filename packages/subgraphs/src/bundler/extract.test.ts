import { describe, expect, test } from "bun:test";
import {
	SubgraphNotStaticError,
	extractSubgraphDefinition,
	injectSourceAbis,
} from "./extract.ts";
import { bundleSubgraphCode } from "./subgraph.ts";

describe("extractSubgraphDefinition hoisted bindings", () => {
	test("bundles and extracts hoisted const schema with as const satisfies SubgraphSchema", async () => {
		const source = `
			import { add, defineSubgraph, type SubgraphSchema } from "@secondlayer/subgraphs";

			const schema = {
				balances: {
					columns: {
						holder: { type: "principal" },
						amount: { type: "uint" },
					},
					uniqueKeys: [["holder"]],
				},
			} as const satisfies SubgraphSchema;

			export default defineSubgraph({
				name: "hoisted-schema",
				sources: {
					transfer: {
						type: "ft_transfer",
						assetIdentifier: "SP123.token::token",
					},
				},
				schema,
				handlers: {
					transfer: (event, ctx) => {
						ctx.upsert("balances", { holder: event.recipient }, { amount: add(event.amount) });
					},
				},
			});
		`;

		const bundled = await bundleSubgraphCode(source);
		expect(bundled.name).toBe("hoisted-schema");
		expect(Object.keys(bundled.schema)).toEqual(["balances"]);

		const fromBundled = extractSubgraphDefinition(bundled.handlerCode);
		expect(fromBundled.name).toBe("hoisted-schema");
		expect(fromBundled.schema).toEqual({
			balances: {
				columns: {
					holder: { type: "principal" },
					amount: { type: "uint" },
				},
				uniqueKeys: [["holder"]],
			},
		});
	});

	test("resolves hoisted sources via identifier and supports injectSourceAbis", () => {
		const source = `
			import { defineSubgraph } from "@secondlayer/subgraphs";

			const mySources = {
				call: {
					type: "contract_call",
					contractId: "SP123.demo",
					functionName: "transfer",
				},
			} as const;

			const mySchema = {
				calls: {
					columns: { sender: { type: "principal" } },
				},
			};

			export default defineSubgraph({
				name: "hoisted-sources",
				sources: mySources,
				schema: mySchema,
				handlers: {
					call: () => {},
				},
			});
		`;

		const extracted = extractSubgraphDefinition(source);
		expect(extracted.sources).toEqual({
			call: {
				type: "contract_call",
				contractId: "SP123.demo",
				functionName: "transfer",
			},
		});
		expect(extracted.schema).toEqual({
			calls: {
				columns: { sender: { type: "principal" } },
			},
		});

		const abi = { functions: [] };
		const injected = injectSourceAbis(source, { call: abi });
		const afterInject = extractSubgraphDefinition(injected);
		expect(
			(afterInject.sources as Record<string, Record<string, unknown>>).call
				?.abi,
		).toEqual(abi);
	});

	test("rejects non-static hoisted bindings with SubgraphNotStaticError", () => {
		expect(() =>
			extractSubgraphDefinition(`
				const schema = buildSchema();
				export default defineSubgraph({
					name: "bad-call",
					sources: {},
					schema,
					handlers: {},
				});
			`),
		).toThrow(SubgraphNotStaticError);

		expect(() =>
			extractSubgraphDefinition(`
				let schema = { t: { columns: { a: { type: "text" } } } };
				export default defineSubgraph({
					name: "bad-let",
					sources: {},
					schema,
					handlers: {},
				});
			`),
		).toThrow(SubgraphNotStaticError);

		expect(() =>
			extractSubgraphDefinition(`
				var schema = { t: { columns: { a: { type: "text" } } } };
				schema = {};
				export default defineSubgraph({
					name: "bad-reassigned",
					sources: {},
					schema,
					handlers: {},
				});
			`),
		).toThrow(SubgraphNotStaticError);

		expect(() =>
			extractSubgraphDefinition(`
				const name = "bad-shorthand-name";
				export default defineSubgraph({
					name,
					sources: {},
					schema: {},
					handlers: {},
				});
			`),
		).toThrow(SubgraphNotStaticError);

		expect(() =>
			extractSubgraphDefinition(`
				export default defineSubgraph({
					name: "bad-missing",
					sources: {},
					schema: missingSchema,
					handlers: {},
				});
			`),
		).toThrow(SubgraphNotStaticError);
	});

	test("extracts column-level unique: true shorthand statically", async () => {
		const source = `
			import { defineSubgraph } from "@secondlayer/subgraphs";

			export default defineSubgraph({
				name: "unique-col-shorthand",
				sources: {
					transfer: {
						type: "stx_transfer",
					},
				},
				schema: {
					holders: {
						columns: {
							address: { type: "principal", unique: true },
							balance: { type: "uint" },
						},
					},
				},
				handlers: {
					transfer: (event, ctx) => {
						ctx.upsert("holders", { address: event.recipient }, { balance: event.amount });
					},
				},
			});
		`;

		const bundled = await bundleSubgraphCode(source);
		expect(bundled.schema).toEqual({
			holders: {
				columns: {
					address: { type: "principal", unique: true },
					balance: { type: "uint" },
				},
			},
		});

		const extracted = extractSubgraphDefinition(bundled.handlerCode);
		expect(extracted.schema).toEqual({
			holders: {
				columns: {
					address: { type: "principal", unique: true },
					balance: { type: "uint" },
				},
			},
		});
	});
});
