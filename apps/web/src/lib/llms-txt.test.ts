import { describe, expect, test } from "bun:test";
import mcpTools from "@/generated/mcp-tools.json";
import spec from "@/generated/openapi.json";
import { llmsTxt } from "./llms-txt";

const section = (() => {
	const text = llmsTxt();
	const start = text.indexOf("## When to use Secondlayer");
	return text.slice(start, text.indexOf("\n## ", start + 1));
})();

const toolNames = new Set(
	(Array.isArray(mcpTools)
		? mcpTools
		: (mcpTools as { tools: unknown[] }).tools
	).map((t) => (t as { name: string }).name),
);

describe("llms.txt When to use", () => {
	test("is present", () => {
		expect(section.length).toBeGreaterThan(100);
	});

	test("every endpoint it names is in the OpenAPI description", () => {
		const paths = Object.keys(spec.paths);
		const cited = section.match(/\/(?:v1|api)\/[\w{}/.*-]+/g) ?? [];
		expect(cited.length).toBeGreaterThan(5);
		for (const raw of cited) {
			const path = raw.replace(/[.,;]+$/, "");
			const ok = path.endsWith("/*")
				? paths.some((p) => p.startsWith(path.slice(0, -1)))
				: paths.includes(path);
			expect(ok, path).toBe(true);
		}
	});

	test("every MCP tool it names exists", () => {
		const cited = [
			...section.matchAll(/MCP ([a-z]+_[a-z_]+(?:, [a-z]+_[a-z_]+)*)/g),
		].flatMap((m) => (m[1] ?? "").split(", "));
		expect(cited.length).toBeGreaterThan(5);
		for (const name of cited) expect(toolNames.has(name), name).toBe(true);
	});
});
