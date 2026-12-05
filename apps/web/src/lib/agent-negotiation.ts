import { docsNavPages } from "@/app/(www)/docs/nav";
import { SITE, markdownPath } from "./docs-agent";

export const MARKDOWN = "text/markdown";
export const HTML = "text/html";

type Range = { type: string; subtype: string; q: number; order: number };

function parseAccept(accept: string): Range[] {
	return accept
		.split(",")
		.map((part, order) => {
			const [media = "", ...params] = part.trim().split(";");
			const [type = "", subtype = ""] = media.trim().toLowerCase().split("/");
			const qParam = params
				.map((p) => p.trim().toLowerCase())
				.find((p) => p.startsWith("q="));
			const q = qParam ? Number(qParam.slice(2)) : 1;
			return { type, subtype, q: Number.isFinite(q) ? q : 0, order };
		})
		.filter((range) => range.type && range.subtype);
}

function specificity(range: Range, offered: string): number {
	const [type, subtype] = offered.split("/");
	if (range.type === type && range.subtype === subtype) return 3;
	if (range.type === type && range.subtype === "*") return 2;
	if (range.type === "*" && range.subtype === "*") return 1;
	return 0;
}

export function negotiate(
	accept: string | null,
	offered: readonly string[],
): string | null {
	const ranges = parseAccept(accept?.trim() ? accept : "*/*");
	let best: { type: string; q: number; spec: number; order: number } | null =
		null;
	for (const type of offered) {
		let match: { q: number; spec: number; order: number } | null = null;
		for (const range of ranges) {
			const spec = specificity(range, type);
			if (spec === 0) continue;
			if (!match || spec > match.spec) {
				match = { q: range.q, spec, order: range.order };
			}
		}
		if (!match || match.q <= 0) continue;
		if (
			!best ||
			match.q > best.q ||
			(match.q === best.q && match.spec > best.spec) ||
			(match.q === best.q &&
				match.spec === best.spec &&
				match.order < best.order)
		) {
			best = { type, ...match };
		}
	}
	return best?.type ?? null;
}

export function markdownTwin(pathname: string): string | null {
	const route = pathname.replace(/\/+$/, "") || "/";
	if (route === "/" || route === "/home") return "/index.md";
	if (route.endsWith(".md")) return null;
	if (route === "/docs" || route.startsWith("/docs/")) {
		return markdownPath(route);
	}
	return null;
}

export const TOP_LEVEL_SEGMENTS: ReadonlySet<string> = new Set([
	"",
	"a047a0d6f603e4724c8f021c46a27170.txt",
	"about",
	"account",
	"api",
	"apple-icon",
	"auth",
	"blog",
	"clarity",
	"cli",
	"contact",
	"data",
	"docs",
	"email",
	"feed.xml",
	"home",
	"icon.svg",
	"index.md",
	"ingest",
	"install.sh",
	"lab",
	"llms-api.txt",
	"llms-full.txt",
	"llms.txt",
	"logo-dark.svg",
	"logo-light.svg",
	"oauth",
	"og",
	"pricing",
	"privacy",
	"robinhood",
	"robinhood-chain",
	"robots.txt",
	"sbtc",
	"sentinel",
	"signin",
	"sitemap.xml",
	"skill.sh",
	"stacks",
	"terms",
]);

const DOCS_PAGES: ReadonlySet<string> = new Set(
	docsNavPages().map((page) => page.href.split("#")[0] ?? page.href),
);

function isDocsPath(route: string): boolean {
	const last = route.split("/").pop() ?? "";
	if (last.includes(".") && !last.endsWith(".md")) return true;
	if (route.startsWith("/docs/api-reference/") && last.endsWith(".md")) {
		return true;
	}
	const page =
		route === "/docs/introduction.md" ? "/docs" : route.replace(/\.md$/, "");
	return DOCS_PAGES.has(page);
}

export function isServedPath(pathname: string): boolean {
	const route = pathname.replace(/\/+$/, "") || "/";
	const first = route.split("/")[1] ?? "";
	if (!TOP_LEVEL_SEGMENTS.has(first)) return false;
	return first === "docs" ? isDocsPath(route) : true;
}

export function notFoundMarkdown(pathname: string): string {
	return `# Not found

Nothing is served at \`${pathname}\`.

Where to look next:

- [llms.txt](${SITE}/llms.txt): site index for agents
- [Docs](${SITE}/docs/introduction.md): introduction as markdown
- [API reference](${SITE}/llms-api.txt): every endpoint as a markdown URL
- [OpenAPI](${SITE}/openapi.json): machine-readable API description
- [Sitemap](${SITE}/sitemap.xml): every public page

Any docs page is available as markdown: append \`.md\` to its URL.
`;
}

export function notAcceptable(pathname: string, twin: string): string {
	return `Not acceptable. ${pathname} is available as:
- text/html: ${SITE}${pathname}
- text/markdown: ${SITE}${twin}
`;
}
