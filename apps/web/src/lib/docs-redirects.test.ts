import { describe, expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { API_PAGES, apiSectionId } from "@/app/(www)/docs/api-reference/pages";
import { docsNavPages } from "@/app/(www)/docs/nav";
import { SDK_SURFACES, surfaceId } from "@/app/(www)/docs/sdk-reference/pages";
import { DOCS_REDIRECTS, withMarkdownTwins } from "./docs-redirects";
import { docsSearchDocs, headingsFromMdx } from "./docs-source";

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

describe("markdown twins", () => {
	test("every html redirect has a markdown twin pointing at the destination's markdown", () => {
		const bySource = new Map(DOCS_REDIRECTS);
		for (const [source, destination] of DOCS_REDIRECTS) {
			if (source.endsWith(".md")) continue;
			const path = destination.split("#")[0];
			const expected =
				path === "/docs" ? "/docs/introduction.md" : `${path}.md`;
			if (`${source}.md` === expected) continue;
			expect(bySource.get(`${source}.md`)).toBe(expected);
		}
	});

	test("an explicit markdown redirect wins over the derived twin", () => {
		const merged = withMarkdownTwins([
			["/docs/a", "/docs/b#x"],
			["/docs/a.md", "/docs/c.md"],
		]);
		expect(merged).toEqual([
			["/docs/a", "/docs/b#x"],
			["/docs/a.md", "/docs/c.md"],
		]);
	});

	test("a redirect never points at its own source", () => {
		for (const [source, destination] of DOCS_REDIRECTS) {
			expect(destination.split("#")[0]).not.toBe(source);
		}
	});
});

const DOCS_ROOT = join(process.cwd(), "src", "app", "(www)", "docs");

async function mdxAnchors(href: string): Promise<string[]> {
	const rel = href.replace(/^\/docs\/?/, "");
	const source = await readFile(join(DOCS_ROOT, rel, "page.mdx"), "utf8");
	return [
		...headingsFromMdx(href, source).map((h) => h.anchor),
		...[...source.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1] as string),
	];
}

async function liveAnchors(): Promise<Set<string>> {
	const anchors = new Set<string>();
	for (const doc of await docsSearchDocs()) anchors.add(doc.href);
	for (const href of ["/docs/sdk", "/docs/changelog"]) {
		for (const anchor of await mdxAnchors(href))
			anchors.add(`${href}#${anchor}`);
	}
	for (const surface of SDK_SURFACES) {
		anchors.add(`/docs/sdk#${surfaceId(surface.slug)}`);
	}
	anchors.add("/docs/sdk#helpers");
	anchors.add("/docs/sdk#errors");
	for (const page of API_PAGES) {
		anchors.add(`/docs/api-reference#${apiSectionId(page.slug)}`);
	}
	return anchors;
}

describe("redirect fragments", () => {
	test("every destination fragment names a live heading or section", async () => {
		const anchors = await liveAnchors();
		const broken = DOCS_REDIRECTS.filter(([, destination]) => {
			if (!destination.includes("#")) return false;
			return !anchors.has(destination);
		}).map(([source, destination]) => `${source} -> ${destination}`);
		expect(broken).toEqual([]);
	});
});
