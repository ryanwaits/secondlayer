/**
 * Mechanical enforcement for repo invariants that previously lived only in
 * unstructured prose (AGENTS.md, SCHEMA_SPLIT.md, blog/AGENTS.md, web/AGENTS.md).
 *
 *   bun scripts/ci/check-repo-rules.ts
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { Glob } from "bun";
import {
	type DbPlane,
	TABLE_TO_DB,
} from "../../packages/shared/src/db/table-plane.ts";

const ROOT = new URL("../../", import.meta.url).pathname;

export type Violation = {
	rule: string;
	file: string;
	message: string;
};

const L2_CODE_PATTERN =
	/\b(?:l2_[a-z0-9_]*|L2_[A-Z0-9_]*|layer2[a-zA-Z0-9_]*|LAYER2[A-Z0-9_]*|l2\.[a-z0-9_]+)\b/g;
const L2_PROSE_PATTERN =
	/\b(?:L1\/L2\/L3|L2\s+decoder|L2\s+plane|layer\s*2\s+decoder)\b/gi;
const DECODER_NAME_CONST = /\b[A-Z0-9_]*DECODER_NAME\s*=\s*["']([^"']+)["']/g;
const DECODER_NAME_RE = /^(?:decode|settle)\.[a-z0-9_]+\.v\d+$/;
const X402_CODE_PATTERN = /\bx402\b/i;
const DDL_TABLE_PATTERN =
	/\b(?:CREATE\s+TABLE(?:\s+IF\s+NOT\s+EXISTS)?|ALTER\s+TABLE(?:\s+IF\s+EXISTS)?|DROP\s+TABLE(?:\s+IF\s+EXISTS)?|CREATE\s+(?:UNIQUE\s+)?INDEX(?:\s+CONCURRENTLY)?(?:\s+IF\s+NOT\s+EXISTS)?\s+[a-z0-9_]+\s+ON)\s+(?:public\.)?"?([a-z0-9_]+)"?/gi;
const BLOG_SLOP_PATTERNS: readonly { label: string; re: RegExp }[] = [
	{ label: 'stock phrase "delve"', re: /\bdelve\b/i },
	{
		label: 'stock phrase "it\'s important to note"',
		re: /\bit['’]s important to note\b/i,
	},
	{ label: 'stock phrase "a testament to"', re: /\ba testament to\b/i },
	{ label: 'meta-framing "this post covers"', re: /\bthis post covers\b/i },
	{ label: 'competitor framing "vs Hiro"', re: /\bvs\.?\s+hiro\b/i },
];
const WEB_FORBIDDEN_TEST_PATTERNS: readonly { label: string; re: RegExp }[] = [
	{
		label: "@testing-library/react import",
		re: /from\s+["']@testing-library\/react["']/,
	},
	{
		label: "react-dom/test-utils import",
		re: /from\s+["']react-dom\/test-utils["']/,
	},
	{ label: "snapshot assertion", re: /\.toMatch(?:Inline)?Snapshot\s*\(/ },
];
const STALE_REFERENCES: readonly { label: string; re: RegExp }[] = [
	{
		label: "deleted package @secondlayer/clarity-types",
		re: /@secondlayer\/clarity-types/,
	},
	{
		label: "deleted package @secondlayer/clarity-docs",
		re: /@secondlayer\/clarity-docs/,
	},
	{
		label: "stale jump host ssh ryan@claude-mini",
		re: /ssh\s+ryan@claude-mini/,
	},
];

export function stripFencedCode(mdx: string): string {
	return mdx.replace(/^(`{3,}|~{3,})[^\n]*\n[\s\S]*?^\1[ \t]*$/gm, "");
}

export function checkL2NamingInCode(file: string, source: string): Violation[] {
	const hits = source.match(L2_CODE_PATTERN);
	if (!hits) return [];
	return [
		{
			rule: "no-l2-naming",
			file,
			message: `forbidden l2/layer2 identifier(s): ${[...new Set(hits)].join(", ")}`,
		},
	];
}

export function checkDecoderNamesInSource(
	file: string,
	source: string,
): Violation[] {
	const violations: Violation[] = [];
	for (const match of source.matchAll(DECODER_NAME_CONST)) {
		const value = match[1];
		if (!value) continue;
		if (!DECODER_NAME_RE.test(value)) {
			violations.push({
				rule: "decoder-checkpoint-naming",
				file,
				message: `decoder name "${value}" must match ${DECODER_NAME_RE}`,
			});
		}
	}
	return violations;
}

export function checkMigrationPlaneWrapping(
	file: string,
	source: string,
	tablePlanes: Record<string, DbPlane> = TABLE_TO_DB,
): Violation[] {
	const numMatch = /(?:^|\/)(\d{4})_/.exec(file);
	if (!numMatch || Number(numMatch[1]) < 200) return [];

	const needsSource = new Set<string>();
	const needsTarget = new Set<string>();
	for (const match of source.matchAll(DDL_TABLE_PATTERN)) {
		const table = match[1];
		if (!table) continue;
		const plane = tablePlanes[table];
		if (plane === "source") needsSource.add(table);
		if (plane === "target") needsTarget.add(table);
	}

	const violations: Violation[] = [];
	if (needsSource.size > 0 && !source.includes("onChainPlane")) {
		violations.push({
			rule: "migration-plane-wrapper",
			file,
			message: `DDL on SOURCE table(s) (${[...needsSource].join(", ")}) must wrap in onChainPlane()`,
		});
	}
	if (needsTarget.size > 0 && !source.includes("onControlPlane")) {
		violations.push({
			rule: "migration-plane-wrapper",
			file,
			message: `DDL on TARGET table(s) (${[...needsTarget].join(", ")}) must wrap in onControlPlane()`,
		});
	}
	return violations;
}

export function checkBlogPost(file: string, mdx: string): Violation[] {
	const prose = stripFencedCode(mdx);
	const violations: Violation[] = [];

	if (prose.includes("—")) {
		violations.push({
			rule: "blog-rules",
			file,
			message: "em dash (—) is forbidden in blog prose",
		});
	}
	if (/<CodeSteps\b/.test(prose)) {
		violations.push({
			rule: "blog-rules",
			file,
			message: "<CodeSteps> is forbidden in blog posts",
		});
	}
	const sidenotes = (prose.match(/<Sidenote\b/g) ?? []).length;
	if (sidenotes > 3) {
		violations.push({
			rule: "blog-rules",
			file,
			message: `too many <Sidenote> elements (${sidenotes} > 3)`,
		});
	}
	const figures = (prose.match(/<FigShell\b/g) ?? []).length;
	if (figures > 3) {
		violations.push({
			rule: "blog-rules",
			file,
			message: `too many <FigShell> figures (${figures} > 3)`,
		});
	}
	for (const { label, re } of BLOG_SLOP_PATTERNS) {
		if (re.test(prose)) {
			violations.push({
				rule: "blog-rules",
				file,
				message: `forbidden ${label}`,
			});
		}
	}
	if (L2_PROSE_PATTERN.test(prose)) {
		violations.push({
			rule: "no-l2-naming",
			file,
			message: "avoid L1/L2/L3 or L2 decoder phrasing for product surfaces",
		});
	}
	return violations;
}

export function checkWritingRegistry(
	postSlugs: readonly string[],
	posts: readonly { slug: string; dek: string }[],
): Violation[] {
	const violations: Violation[] = [];
	const registered = new Set(posts.map((p) => p.slug));
	for (const slug of postSlugs) {
		if (!registered.has(slug)) {
			violations.push({
				rule: "blog-rules",
				file: `apps/web/src/app/(www)/blog/(post)/${slug}/page.mdx`,
				message: `blog post slug "${slug}" is missing from POSTS in apps/web/src/lib/writing.ts`,
			});
		}
	}
	for (const post of posts) {
		const words = post.dek.trim().split(/\s+/).filter(Boolean).length;
		if (words > 30) {
			violations.push({
				rule: "blog-rules",
				file: "apps/web/src/lib/writing.ts",
				message: `POSTS["${post.slug}"].dek has ${words} words (max 30)`,
			});
		}
		if (post.dek.includes("—")) {
			violations.push({
				rule: "blog-rules",
				file: "apps/web/src/lib/writing.ts",
				message: `POSTS["${post.slug}"].dek contains an em dash`,
			});
		}
	}
	return violations;
}

export function checkWebTestPolicy(file: string, source: string): Violation[] {
	const violations: Violation[] = [];
	for (const { label, re } of WEB_FORBIDDEN_TEST_PATTERNS) {
		if (re.test(source)) {
			violations.push({
				rule: "web-test-policy",
				file,
				message: `forbidden ${label} (web tests cover logic/security only)`,
			});
		}
	}
	return violations;
}

const X402_EXEMPT_FILES = new Set([
	"packages/api/src/route-manifest.ts",
	"apps/web/src/lib/docs-redirects.ts",
]);

export function checkX402InCode(file: string, source: string): Violation[] {
	if (X402_EXEMPT_FILES.has(file)) return [];
	if (!X402_CODE_PATTERN.test(source)) return [];
	return [
		{
			rule: "no-x402-code",
			file,
			message:
				"x402 rail was deleted; do not reintroduce x402 references in product code",
		},
	];
}

const HOST_SIDE_DOCKER_TIMEOUT =
	/\btimeout\s+[^|\n]*\bdocker\s+(?:exec|compose\s+run)\b/;

export function checkDockerTimeoutPlacement(
	file: string,
	source: string,
): Violation[] {
	if (!file.endsWith(".sh") || !HOST_SIDE_DOCKER_TIMEOUT.test(source))
		return [];
	return [
		{
			rule: "docker-timeout-in-container",
			file,
			message:
				"`timeout … docker exec` kills only the client and orphans the process; put `timeout` inside the container",
		},
	];
}

export function checkStaleBoilerplate(
	file: string,
	source: string,
): Violation[] {
	const violations: Violation[] = [];
	if (
		file.endsWith("CLAUDE.md") &&
		source.includes("Bun.serve()") &&
		source.includes("bun:sqlite")
	) {
		violations.push({
			rule: "no-stale-agent-boilerplate",
			file,
			message: "default `bun init` CLAUDE.md template must not be committed",
		});
	}
	for (const { label, re } of STALE_REFERENCES) {
		if (re.test(source)) {
			violations.push({
				rule: "no-stale-agent-boilerplate",
				file,
				message: `stale reference: ${label}`,
			});
		}
	}
	return violations;
}

export async function runAllChecks(root = ROOT): Promise<Violation[]> {
	const violations: Violation[] = [];
	const skipCode =
		/(^|\/)(node_modules|dist|generated|\.next|\.claude|test|tests|__tests__)\/|\.(?:test|spec|type-test)\.tsx?$|test-preload\.tsx?$|\.d\.ts$/;

	for (const pattern of [
		"packages/*/src/**/*.{ts,tsx}",
		"apps/*/src/**/*.{ts,tsx}",
	]) {
		for await (const path of new Glob(pattern).scan({ cwd: root })) {
			if (skipCode.test(path)) continue;
			const source = readFileSync(join(root, path), "utf8");
			violations.push(...checkL2NamingInCode(path, source));
			violations.push(...checkX402InCode(path, source));
			if (path.startsWith("packages/indexer/src/decode/")) {
				violations.push(...checkDecoderNamesInSource(path, source));
			}
		}
	}

	for await (const path of new Glob("docker/**/*.{yml,yaml,sh}").scan({
		cwd: root,
	})) {
		const source = readFileSync(join(root, path), "utf8");
		violations.push(...checkL2NamingInCode(path, source));
		violations.push(...checkDockerTimeoutPlacement(path, source));
	}

	const migrationsDir = join(root, "packages/shared/migrations");
	if (existsSync(migrationsDir)) {
		for (const name of readdirSync(migrationsDir).sort()) {
			if (!name.endsWith(".ts")) continue;
			const rel = `packages/shared/migrations/${name}`;
			const source = readFileSync(join(migrationsDir, name), "utf8");
			const num = Number(name.slice(0, 4));
			if (num >= 104) violations.push(...checkL2NamingInCode(rel, source));
			violations.push(...checkMigrationPlaneWrapping(rel, source));
		}
	}

	const blogDir = join(root, "apps/web/src/app/(www)/blog/(post)");
	if (existsSync(blogDir)) {
		const slugs: string[] = [];
		for (const entry of readdirSync(blogDir, { withFileTypes: true })) {
			if (!entry.isDirectory()) continue;
			const page = join(blogDir, entry.name, "page.mdx");
			if (!existsSync(page)) continue;
			slugs.push(entry.name);
			const rel = `apps/web/src/app/(www)/blog/(post)/${entry.name}/page.mdx`;
			violations.push(...checkBlogPost(rel, readFileSync(page, "utf8")));
		}
		const writingPath = join(root, "apps/web/src/lib/writing.ts");
		if (existsSync(writingPath)) {
			const { POSTS } = await import(writingPath);
			violations.push(...checkWritingRegistry(slugs, POSTS));
		}
	}

	for await (const path of new Glob(
		"apps/web/src/app/(www)/docs/**/*.mdx",
	).scan({ cwd: root })) {
		if (path.includes("/changelog/")) continue;
		const prose = stripFencedCode(readFileSync(join(root, path), "utf8"));
		if (L2_PROSE_PATTERN.test(prose)) {
			violations.push({
				rule: "no-l2-naming",
				file: path,
				message: "avoid L1/L2/L3 or L2 decoder phrasing for product surfaces",
			});
		}
		if (/\bvs\.?\s+hiro\b/i.test(prose)) {
			violations.push({
				rule: "no-competitor-framing",
				file: path,
				message: 'avoid "vs Hiro" competitor framing in public docs',
			});
		}
	}

	for await (const path of new Glob("apps/web/**/*.test.{ts,tsx}").scan({
		cwd: root,
	})) {
		if (path.includes("node_modules/")) continue;
		violations.push(
			...checkWebTestPolicy(path, readFileSync(join(root, path), "utf8")),
		);
	}

	for (const pattern of [
		"**/CLAUDE.md",
		"**/AGENTS.md",
		".agents/skills/**/*.md",
		"packages/indexer/src/decode/*.md",
	]) {
		for await (const path of new Glob(pattern).scan({ cwd: root })) {
			if (path.includes("node_modules/") || path.startsWith(".claude/"))
				continue;
			const source = readFileSync(join(root, path), "utf8");
			violations.push(...checkStaleBoilerplate(path, source));
		}
	}

	return violations;
}

if (import.meta.main) {
	const violations = await runAllChecks();
	if (violations.length > 0) {
		console.error(`check-repo-rules: ${violations.length} violation(s):`);
		for (const v of violations) {
			console.error(`  [${v.rule}] ${v.file}: ${v.message}`);
		}
		process.exit(1);
	}
	console.log("check-repo-rules: ok");
}
