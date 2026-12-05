import { describe, expect, test } from "bun:test";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { docsNavPages } from "@/app/(www)/docs/nav";
import {
	HTML,
	MARKDOWN,
	TOP_LEVEL_SEGMENTS,
	isServedPath,
	markdownTwin,
	negotiate,
	notFoundMarkdown,
} from "./agent-negotiation";

const BOTH = [HTML, MARKDOWN] as const;

describe("negotiate (acceptmarkdown.com vectors)", () => {
	const cases: [string | null, string | null][] = [
		["text/markdown", MARKDOWN],
		["text/markdown, text/html, */*", MARKDOWN],
		["text/markdown, */*", MARKDOWN],
		["text/html, text/markdown", HTML],
		["text/html;q=1.0, text/markdown;q=0.5", HTML],
		["text/markdown;q=0, text/html", HTML],
		["text/html;q=0.5, text/markdown;q=0.9", MARKDOWN],
		["text/*", HTML],
		["*/*", HTML],
		["", HTML],
		[null, HTML],
		["text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8", HTML],
		["application/json", null],
		["text/markdown;q=0, text/html;q=0", null],
		["*/*;q=0", null],
	];
	for (const [accept, expected] of cases) {
		test(`${JSON.stringify(accept)} -> ${expected}`, () => {
			expect(negotiate(accept, BOTH)).toBe(expected);
		});
	}

	test("a specific q=0 refuses a type even when a wildcard accepts it", () => {
		expect(negotiate("text/markdown;q=0, */*", [MARKDOWN])).toBeNull();
	});
});

describe("markdownTwin", () => {
	test("home and the signed-in marketing home map to the llms index", () => {
		expect(markdownTwin("/")).toBe("/index.md");
		expect(markdownTwin("/home")).toBe("/index.md");
	});

	test("docs pages map to their append-.md URL", () => {
		expect(markdownTwin("/docs")).toBe("/docs/introduction.md");
		expect(markdownTwin("/docs/streams/")).toBe("/docs/streams.md");
	});

	test("markdown files and pages without a twin have none", () => {
		expect(markdownTwin("/docs/streams.md")).toBeNull();
		expect(markdownTwin("/pricing")).toBeNull();
	});
});

describe("isServedPath", () => {
	test("every docs page and its markdown twin is served", () => {
		for (const page of docsNavPages()) {
			const href = page.href.split("#")[0] ?? page.href;
			expect(isServedPath(href)).toBe(true);
			expect(isServedPath(markdownTwin(href) ?? "")).toBe(true);
		}
	});

	test("unknown top-level and docs paths are not served", () => {
		expect(isServedPath("/some-path-that-does-not-exist")).toBe(false);
		expect(isServedPath("/docs/not-a-page")).toBe(false);
		expect(isServedPath("/docs/not-a-page.md")).toBe(false);
	});

	test("docs assets and api reference sections pass through", () => {
		expect(isServedPath("/docs/skills/opengraph-image.png")).toBe(true);
		expect(isServedPath("/docs/api-reference/list-events.md")).toBe(true);
	});

	test("TOP_LEVEL_SEGMENTS matches app routes, metadata files and public/", () => {
		const app = join(import.meta.dir, "../app");
		const routeDirs = (dir: string): string[] =>
			readdirSync(dir, { withFileTypes: true })
				.filter((e) => e.isDirectory() && !/^[_[]/.test(e.name))
				.flatMap((e) =>
					e.name.startsWith("(") ? routeDirs(join(dir, e.name)) : [e.name],
				);
		const METADATA: Record<string, string> = {
			"sitemap.ts": "sitemap.xml",
			"robots.ts": "robots.txt",
			"icon.svg": "icon.svg",
			"apple-icon.tsx": "apple-icon",
		};
		const metadata = readdirSync(app)
			.filter((name) => name in METADATA)
			.map((name) => METADATA[name]);
		const expected = new Set([
			"",
			...routeDirs(app),
			...metadata,
			...readdirSync(join(import.meta.dir, "../../public")),
		]);
		expect([...TOP_LEVEL_SEGMENTS].sort()).toEqual([...expected].sort());
	});
});

test("the markdown 404 points agents at llms.txt, docs, OpenAPI and the sitemap", () => {
	const body = notFoundMarkdown("/nope");
	expect(body.startsWith("# Not found")).toBe(true);
	for (const path of [
		"/llms.txt",
		"/docs/introduction.md",
		"/openapi.json",
		"/sitemap.xml",
	]) {
		expect(body).toContain(`https://www.secondlayer.tools${path})`);
	}
});
