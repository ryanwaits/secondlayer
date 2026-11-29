import { describe, expect, test } from "bun:test";
import { docsNavPages } from "@/app/(www)/docs/nav";
import { DOCS_REDIRECTS } from "./docs-redirects";

const livePaths = new Set(docsNavPages().map((p) => p.href.split("#")[0]));
const bare = (path: string) =>
	path
		.split("#")[0]
		.replace(/^\/docs\/introduction\.md$/, "/docs")
		.replace(/\.md$/, "");
const sources = DOCS_REDIRECTS.map(([source]) => source);

describe("docs redirects", () => {
	test("no source is a live docs page", () => {
		for (const source of sources) {
			expect(livePaths.has(bare(source))).toBe(false);
		}
	});

	test("every destination is a live docs page", () => {
		for (const [, destination] of DOCS_REDIRECTS) {
			expect(livePaths.has(bare(destination))).toBe(true);
		}
	});

	test("no destination is another source", () => {
		const sourceSet = new Set(sources);
		for (const [, destination] of DOCS_REDIRECTS) {
			expect(sourceSet.has(destination.split("#")[0])).toBe(false);
		}
	});

	test("sources are unique and carry no fragment", () => {
		expect(new Set(sources).size).toBe(sources.length);
		for (const source of sources) expect(source.includes("#")).toBe(false);
	});

	test("md twins redirect to md twins", () => {
		for (const [source, destination] of DOCS_REDIRECTS) {
			if (source.endsWith(".md"))
				expect(destination.endsWith(".md")).toBe(true);
		}
	});
});
