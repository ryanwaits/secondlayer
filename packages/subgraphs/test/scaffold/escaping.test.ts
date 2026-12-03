import { describe, expect, it } from "bun:test";
import ts from "typescript";
import { generateSubgraphCode } from "../../src/scaffold/subgraph.ts";
import { generateTokenSubgraph } from "../../src/scaffold/token-scaffold.ts";
import { generateTraitSubgraph } from "../../src/scaffold/trait-scaffold.ts";

function syntaxErrors(code: string): string[] {
	const { diagnostics } = ts.transpileModule(code, {
		reportDiagnostics: true,
		compilerOptions: { target: ts.ScriptTarget.ES2022 },
	});
	return (diagnostics ?? []).map((d) =>
		ts.flattenDiagnosticMessageText(d.messageText, "\n"),
	);
}

const CONTRACT_ID = "SP2X0TZ59D5SZ8ACQ6YMCHHNR2ZN51Z32E2CJ173.test-contract";

describe("subgraph scaffold escaping", () => {
	it("emits parseable code for Clarity identifiers ending in ? and !", () => {
		const code = generateSubgraphCode(CONTRACT_ID, [
			{
				name: "is-ready?",
				access: "public",
				args: [{ name: "force!", type: "bool" }],
				outputs: "bool",
			},
		]);
		expect(syntaxErrors(code)).toEqual([]);
		expect(code).toContain("'is_ready?'");
		expect(code).toContain("event.input['force!']");
	});

	it("escapes quotes in the subgraph name and contract id", () => {
		const code = generateSubgraphCode(
			"SP1.it's",
			[{ name: "go", access: "public", args: [], outputs: "bool" }],
			"bob's subgraph",
		);
		expect(syntaxErrors(code)).toEqual([]);
		expect(code).toContain("name: 'bob\\'s subgraph'");
		expect(code).toContain("contractId: 'SP1.it\\'s'");
	});

	it("escapes quotes inside ABI string values", () => {
		const code = generateSubgraphCode(CONTRACT_ID, [
			{
				name: "it's",
				access: "public",
				args: [{ name: "x", type: "uint128" }],
				outputs: "bool",
			},
		]);
		expect(syntaxErrors(code)).toEqual([]);
	});

	it("gives a zero-argument function a sender column that matches its handler", () => {
		const code = generateSubgraphCode(CONTRACT_ID, [
			{ name: "ping", access: "public", args: [], outputs: "bool" },
		]);
		expect(code).toContain("sender: { type: 'principal' }");
		expect(code).toContain("sender: event.sender");
		expect(code).not.toContain("_placeholder");
	});
});

describe("token and trait scaffold escaping", () => {
	it("escapes the name and asset identifier of a token scaffold", () => {
		const code = generateTokenSubgraph({
			name: "tok'en",
			type: "ft_transfer",
			assetIdentifier: "SP1.t'oken::t",
		});
		expect(syntaxErrors(code)).toEqual([]);
		expect(code).toContain("name: 'tok\\'en'");
		expect(code).toContain("assetIdentifier: 'SP1.t\\'oken::t'");
	});

	it("escapes the name and trait of trait scaffolds", () => {
		for (const balances of [false, true]) {
			const code = generateTraitSubgraph({
				trait: "sip-010",
				name: "it's",
				balances,
			});
			expect(syntaxErrors(code)).toEqual([]);
			expect(code).toContain("name: 'it\\'s'");
		}
		const hostile = generateTraitSubgraph({ trait: "x'y", name: "n" });
		expect(syntaxErrors(hostile)).toEqual([]);
	});
});
