import { describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { generatePrintSchemaSubgraph } from "../../src/scaffold/print-scaffold.ts";

const CONTRACT_ID = "SP102V8P0F7JX67ARQ77WEA3D3CFB5XW39REDT0AM.vault";

const topicTopics = [
	{
		topic: "deposit",
		non_tuple: false,
		fields: [
			{
				name: "amount",
				camel_name: "amount",
				column_type: "uint",
				always_present: true,
			},
			{
				name: "memo",
				camel_name: "memo",
				column_type: "text",
				always_present: false,
			},
		],
	},
	{ topic: "withdraw", non_tuple: false, fields: [] },
];

describe("print scaffold for topic contracts", () => {
	it("writes a topic source and a wide table keyed by the topic column", () => {
		expect(
			generatePrintSchemaSubgraph({
				contractId: CONTRACT_ID,
				topics: topicTopics.map((t) => ({ ...t, discriminant: "topic" })),
			}),
		).toBe(
			generatePrintSchemaSubgraph({
				contractId: CONTRACT_ID,
				topics: topicTopics,
			}),
		);
	});

	it("emits the pinned output for topic contracts", () => {
		expect(
			generatePrintSchemaSubgraph({
				contractId: CONTRACT_ID,
				topics: topicTopics,
			}),
		).toMatchSnapshot();
	});

	it("emits the pinned per-topic output for topic contracts", () => {
		expect(
			generatePrintSchemaSubgraph({
				contractId: CONTRACT_ID,
				topics: topicTopics,
				tablePerTopic: true,
				sample: { size: 12, oldest_height: 1, newest_height: 9 },
			}),
		).toMatchSnapshot();
	});

	it("emits the pinned wildcard output when nothing is named", () => {
		expect(
			generatePrintSchemaSubgraph({
				contractId: CONTRACT_ID,
				topics: [{ topic: "*", fields: [] }],
			}),
		).toMatchSnapshot();
	});
});

const PKG_ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

const actionTopics = [
	{
		topic: "swap-x-for-y",
		discriminant: "action" as const,
		non_tuple: false,
		fields: [
			{
				name: "dx",
				camel_name: "dx",
				column_type: "uint",
				always_present: true,
			},
			{
				name: "pool-id",
				camel_name: "poolId",
				column_type: "uint",
				always_present: false,
			},
		],
	},
	{
		topic: "swap-y-for-x",
		discriminant: "action" as const,
		non_tuple: false,
		fields: [
			{
				name: "dy",
				camel_name: "dy",
				column_type: "uint",
				always_present: true,
			},
		],
	},
];

async function loadAndTypecheck(code: string) {
	const dir = mkdtempSync(join(PKG_ROOT, ".print-scaffold-test-"));
	const path = join(dir, "subgraph.ts");
	writeFileSync(path, code);
	try {
		const mod = await import(`${path}?t=${Date.now()}`);
		const program = ts.createProgram([path], {
			strict: true,
			noEmit: true,
			target: ts.ScriptTarget.ES2022,
			module: ts.ModuleKind.NodeNext,
			moduleResolution: ts.ModuleResolutionKind.NodeNext,
			skipLibCheck: true,
		});
		const diagnostics = ts
			.getPreEmitDiagnostics(program)
			.map((d) => ts.flattenDiagnosticMessageText(d.messageText, "\n"));
		return { def: mod.default, diagnostics };
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

describe("print scaffold for action contracts", () => {
	it("writes typed sources filtered by where.action in one wide table", () => {
		expect(
			generatePrintSchemaSubgraph({
				contractId: CONTRACT_ID,
				topics: actionTopics,
			}),
		).toMatchSnapshot();
	});

	it("writes one table per action with typed columns", () => {
		expect(
			generatePrintSchemaSubgraph({
				contractId: CONTRACT_ID,
				topics: actionTopics,
				tablePerTopic: true,
			}),
		).toMatchSnapshot();
	});

	it("emits no topic filter and declares prints under the generic print topic", async () => {
		const code = generatePrintSchemaSubgraph({
			contractId: CONTRACT_ID,
			topics: actionTopics,
		});
		const { def, diagnostics } = await loadAndTypecheck(code);
		expect(diagnostics).toEqual([]);
		expect(def.sources.swapXForY).toMatchObject({
			where: { action: "swap-x-for-y" },
			prints: { print: { dx: "uint" } },
		});
		expect(def.sources.swapXForY.topic).toBeUndefined();
		const { validateSubgraphDefinition } = await import(
			"@secondlayer/subgraphs/validate"
		);
		expect(() => validateSubgraphDefinition(def)).not.toThrow();
	});

	it("keeps a topic group and an action group of the same value as separate sources", () => {
		const code = generatePrintSchemaSubgraph({
			contractId: CONTRACT_ID,
			topics: [
				{ topic: "x", discriminant: "topic", fields: [] },
				{ topic: "x", discriminant: "action", fields: [] },
			],
		});
		expect(code).toContain("topic: 'x'");
		expect(code).toContain("where: { action: 'x' }");
	});
});

describe("print scaffold nested tuple prints", () => {
	it("emits { tuple: { ... } } for nested tuple fields instead of coarse jsonb", async () => {
		const code = generatePrintSchemaSubgraph({
			contractId: "SP2QEZ06AGJ3RKJPBV14SY1V5BBFNAW33D96YPGZF.BNS-V2",
			name: "bns-v2",
			topics: [
				{
					topic: "name-register",
					non_tuple: false,
					fields: [
						{
							name: "name",
							camel_name: "name",
							clarity_type: "(tuple (name (buff 48)) (namespace (buff 20)))",
							column_type: "jsonb",
							always_present: true,
						},
						{
							name: "owner",
							camel_name: "owner",
							clarity_type: "principal",
							column_type: "principal",
							always_present: true,
						},
						{
							name: "meta",
							camel_name: "meta",
							clarity_type:
								"(optional (tuple (fee uint) (tags (list (string-ascii 16))) (note (optional (string-utf8 32)))))",
							column_type: "jsonb",
							always_present: true,
							optional_some_rate: 0.5,
						},
					],
				},
			],
		});

		expect(code).toContain(
			"name: { tuple: { name: 'text', namespace: 'text' } }",
		);
		expect(code).toContain(
			"meta: { type: { tuple: { fee: 'uint', tags: { list: 'text' }, note: { type: 'text', optional: true } } }, optional: true }",
		);
		expect(code).not.toContain("name: 'jsonb'");

		const { def, diagnostics } = await loadAndTypecheck(code);
		expect(diagnostics).toEqual([]);
		expect(def.sources.nameRegister.prints["name-register"]).toEqual({
			name: { tuple: { name: "text", namespace: "text" } },
			owner: "principal",
			meta: {
				type: {
					tuple: {
						fee: "uint",
						tags: { list: "text" },
						note: { type: "text", optional: true },
					},
				},
				optional: true,
			},
		});
		const { validateSubgraphDefinition } = await import(
			"@secondlayer/subgraphs/validate"
		);
		expect(() => validateSubgraphDefinition(def)).not.toThrow();
	});

	it("keeps top-level lists and unions as jsonb so ctx.insert typechecks", async () => {
		const code = generatePrintSchemaSubgraph({
			contractId: CONTRACT_ID,
			topics: [
				{
					topic: "batch",
					non_tuple: false,
					fields: [
						{
							name: "ids",
							camel_name: "ids",
							clarity_type: "(list uint)",
							column_type: "jsonb",
							always_present: true,
						},
						{
							name: "mixed",
							camel_name: "mixed",
							clarity_type: "uint | (buff 4)",
							column_type: "jsonb",
							always_present: true,
						},
					],
				},
			],
		});

		expect(code).toContain("ids: 'jsonb'");
		expect(code).toContain("mixed: 'jsonb'");
		const { diagnostics } = await loadAndTypecheck(code);
		expect(diagnostics).toEqual([]);
	});
});
