import { describe, expect, test } from "bun:test";
import {
	existsSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const PKG_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const HAS_DIST =
	existsSync(join(PKG_ROOT, "dist/index.d.ts")) &&
	existsSync(join(PKG_ROOT, "dist/testing/index.d.ts"));

describe.skipIf(!HAS_DIST)("dist .d.ts type identity", () => {
	test("every package.json exports entry exists on disk", () => {
		const pkg = JSON.parse(
			readFileSync(join(PKG_ROOT, "package.json"), "utf8"),
		) as { exports: Record<string, Record<string, string>> };
		const missing: string[] = [];
		for (const [subpath, targets] of Object.entries(pkg.exports)) {
			for (const [cond, rel] of Object.entries(targets)) {
				if (!existsSync(join(PKG_ROOT, rel))) {
					missing.push(`${subpath}.${cond} -> ${rel}`);
				}
			}
		}
		expect(missing).toEqual([]);
	});

	test("createTestContext(def.schema) is assignable to def.handlers.x ctx across dist entrypoints", () => {
		const dir = mkdtempSync(join(PKG_ROOT, ".dts-identity-"));
		try {
			const filePath = join(dir, "consumer.ts");
			writeFileSync(
				filePath,
				[
					'import { add, defineSubgraph } from "../dist/index.js";',
					'import { buildEvent, createTestContext } from "../dist/testing/index.js";',
					"",
					"const def = defineSubgraph({",
					'\tname: "consumer-dts-identity",',
					"\tsources: {",
					"\t\ttransfer: {",
					'\t\t\ttype: "ft_transfer",',
					'\t\t\tassetIdentifier: "SP123.token::token",',
					"\t\t},",
					"\t},",
					"\tschema: {",
					"\t\tbalances: {",
					"\t\t\tcolumns: {",
					'\t\t\t\tholder: { type: "principal" },',
					'\t\t\t\tamount: { type: "uint" },',
					"\t\t\t},",
					'\t\t\tuniqueKeys: [["holder"]],',
					"\t\t},",
					"\t},",
					"\thandlers: {",
					"\t\ttransfer: (event, ctx) => {",
					'\t\t\tctx.upsert("balances", { holder: event.recipient }, { amount: add(event.amount) });',
					"\t\t},",
					"\t},",
					"});",
					"",
					"export async function run() {",
					"\tconst ctx = createTestContext(def.schema);",
					"\tconst ev = buildEvent(def.sources.transfer, {",
					'\t\tsender: "SP1",',
					'\t\trecipient: "SP2",',
					"\t\tamount: 10n,",
					"\t});",
					"\tawait def.handlers.transfer(ev, ctx);",
					"}",
					"",
				].join("\n"),
			);

			const program = ts.createProgram([filePath], {
				strict: true,
				noEmit: true,
				target: ts.ScriptTarget.ES2022,
				module: ts.ModuleKind.ESNext,
				moduleResolution: ts.ModuleResolutionKind.Bundler,
				skipLibCheck: true,
			});
			const diagnostics = ts
				.getPreEmitDiagnostics(program)
				.map(
					(d) =>
						`${d.file?.fileName ?? "?"}: TS${d.code} ${ts.flattenDiagnosticMessageText(d.messageText, "\n")}`,
				);
			expect(diagnostics).toEqual([]);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
