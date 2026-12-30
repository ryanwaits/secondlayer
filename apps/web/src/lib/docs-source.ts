import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { referenceMarkdown } from "@/app/(www)/docs/api-reference/page-content";
import {
	mcpResourcesMarkdown,
	mcpToolsMarkdown,
} from "@/app/(www)/docs/mcp/tools";
import { docsNavPages } from "@/app/(www)/docs/nav";
import {
	packageMarkdown,
	sdkClientMarkdown,
	sdkReferenceMarkdown,
} from "@/app/(www)/docs/sdk-reference/markdown";
import type { PackageKey } from "@/app/(www)/docs/sdk-reference/pages";
import { methodNav } from "@/app/(www)/docs/sdk-reference/reference";
import { promptProduct } from "@/components/docs-prompt/prompts";
import docsPhrasings from "@/generated/docs-phrasings.json";
import apiNav from "@/generated/openapi-nav.json";
import { AGENT_SETUP } from "@/lib/agent-prompts";
import { markdownFence } from "@/lib/code/annotations";
import { docsSearchPool } from "@/lib/command-center/items";
import { SITE, markdownPath } from "@/lib/docs-agent";
import type { DocsSearchDoc } from "@/lib/docs-bm25";
import GithubSlugger from "github-slugger";

/**
 * The MDX files ARE the source of truth — nothing is duplicated into a second
 * agent-facing copy that would drift.
 */

const DOCS_ROOT = join(process.cwd(), "src", "app", "(www)", "docs");

const SDK_CLIENT_SLOT = "@@sdk-client@@";
const SDK_REFERENCE_SLOT = "@@sdk-reference@@";

const AGENT_SETUP_MD = `## Setup\n\n${AGENT_SETUP}`;

export type DocsPage = { href: string; title: string; group: string };

export function docsPages(): DocsPage[] {
	return docsNavPages();
}

function sourcePath(href: string): string {
	const rel = href.replace(/^\/docs\/?/, "");
	return rel ? join(DOCS_ROOT, rel, "page.mdx") : join(DOCS_ROOT, "page.mdx");
}

/**
 * The template literal must not contain backticks or `${`; write code as plain
 * words or single quotes.
 */
export function extractAgentNotes(source: string): {
	notes: string | null;
	rest: string;
} {
	const match = /^export const agent\s*=\s*`([\s\S]*?)`;?\s*$/m.exec(source);
	if (!match) return { notes: null, rest: source };
	return {
		notes: match[1].trim(),
		rest: source.replace(match[0], ""),
	};
}

export function mdxToMarkdown(source: string): string {
	return (
		source
			.replace(
				/^(`{3,}|~{3,})([^\n]*)\n([\s\S]*?)^\1[ \t]*$/gm,
				(_m, fence: string, info: string, body: string) => {
					const out = markdownFence(info, body.replace(/\n$/, ""));
					return `${fence}${out.info}\n${out.body}\n${fence}`;
				},
			)
			.replace(/\[([^\]]*)\]\((?:hover|focus):[^)]*\)/g, "$1")
			.replace(/\[([^\]]*)\]\(tip\s+"[^"]*"\)/g, "$1")
			// Fences match first and pass through untouched, so code samples keep their
			// own import/export lines.
			.replace(
				/^(`{3,}|~{3,})[^\n]*\n[\s\S]*?^\1[ \t]*$|^export const metadata\s*=\s*\{[\s\S]*?\n\};?\n?|^export .*$|^import[ \t]+(?:type[ \t]+)?(?:[\w$]+[ \t]*,[ \t]*)?\{[^}]*\}\s*from\s*["'][^"']+["'];?[ \t]*$|^import .*$/gm,
				(m, fence?: string) => (fence ? m : ""),
			)
			.replace(/^<details\b[^>]*>\s*$/gm, "")
			.replace(/^<\/details>\s*$/gm, "")
			.replace(/^<summary>(.*)<\/summary>\s*$/gm, "### $1")
			.replace(
				/<QuickstartPrompt\s*\/>/g,
				() => `\`\`\`markdown\n${promptProduct("index").setup}\n\`\`\``,
			)
			.replace(
				/<PromptBlock\s+code="([^"]*)"\s*\/>/g,
				(_m, code: string) => `\`\`\`markdown\n${code}\n\`\`\``,
			)
			.replace(
				/<Card\s+title="([^"]*)"\s+href="([^"]*)">([^<]*)<\/Card>/g,
				(_m, title: string, href: string, text: string) =>
					`- [${title}](${href}): ${text.trim()}`,
			)
			.replace(
				/<Callout[^>]*title="([^"]*)"[^>]*>/g,
				(_m, title) => `> **${title}**\n>`,
			)
			.replace(/<Callout[^>]*>/g, "> ")
			.replace(/<\/Callout>/g, "")
			.replace(/<\/?[A-Z][A-Za-z0-9]*(\s[^>]*)?\/?>/g, "")
			.replace(/\n{3,}/g, "\n\n")
			.trim()
	);
}

/**
 * Points docs links at their markdown twins so an agent that follows one stays
 * in markdown, and returns the linked pages in first-seen order.
 */
export function linkMarkdownTwins(
	markdown: string,
	pages: DocsPage[],
	self: string,
): { markdown: string; linked: DocsPage[] } {
	const byHref = new Map(pages.map((page) => [page.href, page]));
	const linked = new Map<string, DocsPage>();
	const out = markdown
		.split(/(^(?:`{3,}|~{3,})[^\n]*\n[\s\S]*?^(?:`{3,}|~{3,})[ \t]*$)/m)
		.map((part, i) =>
			i % 2
				? part
				: part.replace(
						/\]\((\/docs(?:\/[^)#\s]*)?)(#[^)\s]*)?\)/g,
						(m, path: string, anchor = "") => {
							const page = byHref.get(path);
							if (!page) return m;
							if (path !== self) linked.set(path, page);
							return `](${SITE}${markdownPath(path)}${anchor})`;
						},
					),
		)
		.join("");
	return { markdown: out, linked: [...linked.values()] };
}

function readNextMarkdown(linked: DocsPage[]): string {
	return `## Read next\n\n${linked
		.map((page) => `- [${page.title}](${SITE}${markdownPath(page.href)})`)
		.join("\n")}`;
}

export async function readDocsMarkdown(
	href: string,
	{ setup = true }: { setup?: boolean } = {},
): Promise<string | null> {
	const page = docsPages().find((p) => p.href === href);
	if (!page) return null;
	try {
		let source = await readFile(sourcePath(href), "utf8");
		// The MCP tables are components over the generated registry; swap in
		// their markdown before mdxToMarkdown strips the tags.
		if (href === "/docs/mcp/tools") {
			source = source
				.replace("<McpResources />", mcpResourcesMarkdown())
				.replace("<McpTools />", mcpToolsMarkdown());
		}
		if (href === "/docs/sdk") {
			source = source
				.replace("<SdkClientSurface />", SDK_CLIENT_SLOT)
				.replace("<SdkReference />", SDK_REFERENCE_SLOT);
		}
		source = source.replace(
			/<PackageReferencePage pkg="(\w+)" \/>/g,
			(_m, key: string) => `@@package-${key}@@`,
		);
		const { notes, rest } = extractAgentNotes(source);
		const { markdown, linked } = linkMarkdownTwins(
			mdxToMarkdown(rest),
			docsPages(),
			href,
		);
		// The reference bodies are components, which mdxToMarkdown strips; their
		// markdown comes from the same data the pages render.
		let out =
			href === "/docs/api-reference"
				? `${markdown}\n\n${referenceMarkdown()}`
				: href === "/docs/sdk"
					? markdown
							.replace(SDK_CLIENT_SLOT, sdkClientMarkdown())
							.replace(SDK_REFERENCE_SLOT, sdkReferenceMarkdown())
					: markdown;
		out = out.replace(/@@package-(\w+)@@/g, (_m, key: PackageKey) =>
			packageMarkdown(key),
		);
		if (setup && linked.length) out += `\n\n${readNextMarkdown(linked)}`;
		if (notes) out += `\n\n## Notes for agents\n\n${notes}`;
		if (setup) out += `\n\n${AGENT_SETUP_MD}`;
		return out;
	} catch {
		return null;
	}
}

export async function readAllDocsMarkdown(
	include: (page: DocsPage) => boolean = () => true,
): Promise<string> {
	const parts: string[] = [];
	for (const page of docsPages()) {
		if (!include(page)) continue;
		const md = await readDocsMarkdown(page.href, { setup: false });
		if (!md) continue;
		parts.push(
			`<!-- source: https://www.secondlayer.tools${page.href} -->\n` +
				`# ${page.group} / ${page.title}\n\n${md}`,
		);
	}
	parts.push(AGENT_SETUP_MD);
	return parts.join("\n\n---\n\n");
}

export type DocsHeading = {
	href: string;
	anchor: string;
	title: string;
	level: 2 | 3 | 4;
};

/** Pages generated from the spec: hundreds of repeated headings, searched by endpoint instead. */
const GENERATED_PAGES = new Set([
	"/docs/api-reference",
	"/docs/sdk",
	"/docs/changelog",
]);

const NOT_SEARCHABLE = new Set(["notes for agents", "setup"]);

function plainHeading(text: string): string {
	return text
		.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
		.replace(/[`*_]/g, "")
		.trim();
}

/**
 * `##`–`####` headings of one page's MDX, with the anchors rehype-slug gives
 * the rendered page (a fresh slugger per page repeats its `-1` suffixes).
 */
export function headingsFromMdx(href: string, source: string): DocsHeading[] {
	const slugger = new GithubSlugger();
	const out: DocsHeading[] = [];
	let fence: string | null = null;
	for (const line of source.split("\n")) {
		const mark = /^\s*(```+|~~~+)/.exec(line)?.[1];
		if (mark) {
			if (!fence) fence = mark[0];
			else if (mark[0] === fence) fence = null;
			continue;
		}
		if (fence) continue;
		const heading = /^(#{2,4})\s+(.+?)\s*#*\s*$/.exec(line);
		if (!heading) continue;
		const title = plainHeading(heading[2]);
		// Slug every heading so duplicate suffixes line up, then drop the ones
		// that are not worth a search row.
		const anchor = slugger.slug(title);
		if (NOT_SEARCHABLE.has(title.toLowerCase())) continue;
		out.push({
			href,
			anchor,
			title,
			level: heading[1].length as DocsHeading["level"],
		});
	}
	return out;
}

export async function docsHeadingIndex(): Promise<DocsHeading[]> {
	const pages = docsPages().filter((p) => !GENERATED_PAGES.has(p.href));
	const perPage = await Promise.all(
		pages.map(async (page) => {
			try {
				const source = await readFile(sourcePath(page.href), "utf8");
				return headingsFromMdx(page.href, extractAgentNotes(source).rest);
			} catch {
				return [];
			}
		}),
	);
	return perPage.flat();
}

export function proseOf(markdown: string): string {
	return markdown
		.replace(/```[\s\S]*?```/g, "")
		.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
		.split(/(`[^`]*`)/)
		.map((part, i) =>
			i % 2 ? part.slice(1, -1) : part.replace(/[*_>|#]/g, ""),
		)
		.join("")
		.replace(/<[^>]+>/g, " ")
		.replace(/\s+/g, " ")
		.trim();
}

function leadOf(markdown: string): string {
	const prose = proseOf(markdown);
	return (prose.match(/[^.!?]+[.!?]+/g) ?? [prose])
		.slice(0, 2)
		.join(" ")
		.slice(0, 400);
}

/** Ids match `docsSearchPool`; the browser fetches this as `/docs/search-index.json`. */
export async function docsSearchDocs(): Promise<DocsSearchDoc[]> {
	const sdkNav = methodNav();
	const summaries = new Map(
		sdkNav.flatMap((s) =>
			s.methods.map((m) => [`docs:${s.page}#${m.anchor}`, m.summary]),
		),
	);
	const pool = docsSearchPool(
		await docsHeadingIndex(),
		apiNav,
		docsPhrasings,
		sdkNav,
	);
	const lines = new Map<string, string[]>();
	const taken = new Map<string, number>();
	const docs: DocsSearchDoc[] = [];
	for (const item of pool) {
		const href = item.href ?? "";
		const [path, anchor] = href.split("#");
		const kind =
			item.sub === "endpoint"
				? "endpoint"
				: item.sub === "method"
					? "method"
					: anchor
						? "section"
						: "page";
		let body = "";
		if (kind === "method") body = summaries.get(item.id) ?? "";
		else if (kind !== "endpoint") {
			if (!lines.has(path)) {
				lines.set(
					path,
					((await readDocsMarkdown(path, { setup: false })) ?? "").split("\n"),
				);
			}
			const md = lines.get(path) as string[];
			if (kind === "page") {
				const end = md.findIndex((l) => /^##\s/.test(l));
				body = leadOf(
					md
						.filter((l, i) => (end < 0 || i < end) && !/^#\s/.test(l))
						.join("\n"),
				);
			} else {
				const key = `${path}\0${item.label}`;
				const skip = taken.get(key) ?? 0;
				taken.set(key, skip + 1);
				let seen = 0;
				const start = md.findIndex(
					(l) =>
						/^#{2,4}\s/.test(l) &&
						plainHeading(l.replace(/^#+\s*/, "")) === item.label &&
						seen++ === skip,
				);
				if (start >= 0) {
					const rest: string[] = [];
					for (
						let i = start + 1;
						i < md.length && !/^#{1,4}\s/.test(md[i]);
						i++
					)
						rest.push(md[i]);
					body = leadOf(rest.join("\n"));
				}
			}
		}
		docs.push({
			id: item.id,
			href,
			label: item.label,
			sub: item.sub ?? "",
			kind,
			title: item.label,
			page: item.sub ?? "",
			phrasings: (item.keywords ?? []).filter((k) => k !== "docs"),
			body,
		});
	}
	return docs;
}
