import filtersBuilders from "@/generated/reference/filters/builders.json";
import filtersEventTypes from "@/generated/reference/filters/event-types.json";
import filtersIdentifiers from "@/generated/reference/filters/identifiers.json";
import filtersManifest from "@/generated/reference/filters/manifest.json";
import archive from "@/generated/reference/sdk/archive.json";
import client from "@/generated/reference/sdk/client.json";
import contracts from "@/generated/reference/sdk/contracts.json";
import index from "@/generated/reference/sdk/index.json";
import instance from "@/generated/reference/sdk/instance.json";
import manifestJson from "@/generated/reference/sdk/manifest.json";
import streams from "@/generated/reference/sdk/streams.json";
import subgraphs from "@/generated/reference/sdk/subgraphs.json";
import webhooks from "@/generated/reference/sdk/webhooks.json";
import subgraphsBlockSources from "@/generated/reference/subgraphs/block-sources.json";
import subgraphsChainRead from "@/generated/reference/subgraphs/chain-read.json";
import subgraphsContext from "@/generated/reference/subgraphs/context.json";
import subgraphsDefine from "@/generated/reference/subgraphs/define.json";
import subgraphsManifest from "@/generated/reference/subgraphs/manifest.json";
import subgraphsReplay from "@/generated/reference/subgraphs/replay.json";
import subgraphsSchema from "@/generated/reference/subgraphs/schema.json";
import subgraphsTesting from "@/generated/reference/subgraphs/testing.json";
import subgraphsVerification from "@/generated/reference/subgraphs/verification.json";
import verifyBitcoin from "@/generated/reference/verify/bitcoin.json";
import verifyManifest from "@/generated/reference/verify/manifest.json";
import verifyProofs from "@/generated/reference/verify/proofs.json";
import verifySources from "@/generated/reference/verify/sources.json";
import verifyBlock from "@/generated/reference/verify/verify-block.json";
import { ANNOTATION_LIMITS, parseAnnotations } from "@/lib/code/annotations";
import { PACKAGE_PAGES, type PackageKey, SDK_PAGE, surfaceId } from "./pages";

export type Field = {
	name: string;
	type: string;
	required: boolean;
	description: string;
};

export type TypeParam = {
	name: string;
	constraint?: string;
	default?: string;
	const?: true;
};

export type Overload = {
	label: string;
	description: string;
	typeParams?: TypeParam[];
	params: (Field & { fields?: Field[] })[];
	returns: { type: string; description: string };
};

export type Deprecation = { use: string | null };

export type Method = {
	id: string;
	path: string;
	summary: string;
	description: string;
	deprecated?: Deprecation;
	source: { file: string; line: number } | null;
	rest?: string;
	overloads: Overload[];
	examples: { file: string; code: string }[];
};

export type TypeDoc = {
	name: string;
	summary: string;
	fields?: Field[];
	definition?: string;
	deprecated?: Deprecation;
};

export type Constructor = {
	name: string;
	summary: string;
	description: string;
	source: { file: string; line: number } | null;
	overloads: Overload[];
};

export type Constant = {
	name: string;
	summary: string;
	type: string;
	source: { file: string; line: number } | null;
};

export type Surface = {
	slug: string;
	root: string;
	from?: string;
	constructor?: Constructor;
	methods: Method[];
	constants?: Constant[];
	types: TypeDoc[];
};

export type Manifest = {
	package: string;
	version: string;
	generator: string;
	surfaces: {
		slug: string;
		title: string;
		root: string;
		methodCount: number;
	}[];
	helpers: {
		name: string;
		summary: string;
		signature: string;
		source: { file: string; line: number } | null;
	}[];
	errors: { name: string; parent: string; summary: string; status?: number }[];
	symbols: Record<string, string>;
};

export type ReferencePackage = "sdk" | PackageKey;

const DATA: Record<
	ReferencePackage,
	{ manifest: Manifest; surfaces: Record<string, Surface> }
> = {
	sdk: {
		manifest: manifestJson as unknown as Manifest,
		surfaces: {
			archive,
			client,
			contracts,
			index,
			instance,
			streams,
			subgraphs,
			webhooks,
		} as unknown as Record<string, Surface>,
	},
	subgraphs: {
		manifest: subgraphsManifest as unknown as Manifest,
		surfaces: {
			define: subgraphsDefine,
			context: subgraphsContext,
			"chain-read": subgraphsChainRead,
			schema: subgraphsSchema,
			"block-sources": subgraphsBlockSources,
			verification: subgraphsVerification,
			replay: subgraphsReplay,
			testing: subgraphsTesting,
		} as unknown as Record<string, Surface>,
	},
	verify: {
		manifest: verifyManifest as unknown as Manifest,
		surfaces: {
			"verify-block": verifyBlock,
			sources: verifySources,
			proofs: verifyProofs,
			bitcoin: verifyBitcoin,
		} as unknown as Record<string, Surface>,
	},
	filters: {
		manifest: filtersManifest as unknown as Manifest,
		surfaces: {
			builders: filtersBuilders,
			identifiers: filtersIdentifiers,
			"event-types": filtersEventTypes,
		} as unknown as Record<string, Surface>,
	},
};

export function manifest(pkg: ReferencePackage = "sdk"): Manifest {
	return DATA[pkg].manifest;
}

export function surface(slug: string, pkg: ReferencePackage = "sdk"): Surface {
	const found = DATA[pkg].surfaces[slug];
	if (!found) throw new Error(`No ${pkg} reference surface "${slug}"`);
	return found;
}

export function methodAnchor(id: string, scope?: string): string {
	const slug = id.replace(/\./g, "-");
	return scope ? `m-${scope}-${slug}` : `m-${slug}`;
}

export const typeAnchor = (name: string, scope?: string) =>
	scope ? `t-${scope}-${name}` : `t-${name}`;
export const constantAnchor = (name: string) => `c-${name}`;
export const groupAnchor = (slug: string) => `g-${slug}`;
export const helperAnchor = (name: string) => `h-${name}`;
export const errorAnchor = (name: string) => `e-${name}`;

const OPEN = new Set(["<", "(", "[", "{"]);
const CLOSE = new Set([">", ")", "]", "}"]);

export function splitTop(text: string, sep: string): string[] {
	const parts: string[] = [];
	let depth = 0;
	let quote: string | null = null;
	let from = 0;
	for (let i = 0; i < text.length; i++) {
		const c = text[i] as string;
		if (quote) {
			if (c === "\\") i++;
			else if (c === quote) quote = null;
			continue;
		}
		if (c === '"' || c === "'" || c === "`") quote = c;
		else if (c === "=" && text[i + 1] === ">") i++;
		else if (OPEN.has(c)) depth++;
		else if (CLOSE.has(c)) depth--;
		else if (c === sep && depth === 0) {
			parts.push(text.slice(from, i).trim());
			from = i + 1;
		}
	}
	parts.push(text.slice(from).trim());
	return parts.filter(Boolean);
}

export function formatType(type: string, indent = 0, width = 80): string {
	const text = type.trim();
	if (indent + text.length <= width) return text;
	const pad = " ".repeat(indent);
	for (const op of ["&", "|"]) {
		const arms = splitTop(text, op);
		if (arms.length > 1) {
			return arms
				.map((arm) => formatType(arm, indent, width))
				.join(`\n${pad}${op} `);
		}
	}
	if (text.startsWith("{") && text.endsWith("}")) {
		const members = splitTop(text.slice(1, -1), ";");
		if (members.length === 0) return text;
		const inner = " ".repeat(indent + 2);
		const lines = members.map((member) => {
			const colon = member.search(/\??:\s/);
			if (colon < 0) return `${inner}${member};`;
			const head = member.slice(0, member.indexOf(":", colon) + 1);
			const value = member.slice(head.length).trim();
			return `${inner}${head} ${formatType(value, indent + 2, width)};`;
		});
		return `{\n${lines.join("\n")}\n${pad}}`;
	}
	return text;
}

function typeParamsText(params: TypeParam[] | undefined): string {
	if (!params?.length) return "";
	const each = params.map(
		(p) =>
			`${p.const ? "const " : ""}${p.name}${p.constraint ? ` extends ${p.constraint}` : ""}${p.default ? ` = ${p.default}` : ""}`,
	);
	return `<${each.join(", ")}>`;
}

const REF_BEFORE = "(?<![\\w.])";

export function signatureOf(
	method: Method,
	overload: Overload,
	refNames: ReadonlySet<string>,
): string {
	const head = `${method.path}${typeParamsText(overload.typeParams)}`;
	const params = overload.params.map(
		(p) => `${p.name}${p.required ? "" : "?"}: ${formatType(p.type, 2, 76)}`,
	);
	const returns = overload.returns.type
		? `: ${formatType(overload.returns.type, 0, 80)}`
		: "";
	const oneLine = `${head}(${params.join(", ")})${returns}`;
	const code =
		oneLine.length <= 88 && !oneLine.includes("\n")
			? oneLine
			: `${head}(${params.length ? `\n${params.map((p) => indentLines(p, 2)).join(",\n")},\n` : ""})${returns}`;
	return withRefs(code, refNames, `^${escapeRegex(method.path)}`, "method");
}

function indentLines(text: string, by: number): string {
	return `${" ".repeat(by)}${text}`;
}

function escapeRegex(s: string): string {
	return s.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
}

export function withRefs(
	code: string,
	names: ReadonlySet<string>,
	headPattern?: string,
	headName?: string,
): string {
	const out: string[] = [];
	for (const line of code.split("\n")) {
		if (headPattern && headName && new RegExp(headPattern).test(line))
			out.push(`// !ref[/${headPattern}/] ${headName}`);
		for (const name of names) {
			if (!/^[A-Za-z_]\w*$/.test(name)) continue;
			const key = `${REF_BEFORE}${name}(?=\\??:)`;
			if (new RegExp(key).test(line)) out.push(`// !ref[/${key}/] ${name}`);
		}
		out.push(line);
	}
	return out.join("\n");
}

const EXAMPLE_ANNOTATIONS = new Set(["callout", "mark"]);

export function exampleWithRefs(
	code: string,
	names: ReadonlySet<string>,
	file = "example",
): string {
	const { annotations } = parseAnnotations(code, "typescript");
	for (const a of annotations)
		if (!EXAMPLE_ANNOTATIONS.has(a.name))
			throw new Error(
				`${file}: "!${a.name}" is not allowed in a reference example (only ${[...EXAMPLE_ANNOTATIONS].join(", ")}).`,
			);
	for (const name of ["callout", "mark"] as const) {
		const n = annotations.filter((a) => a.name === name).length;
		if (n > ANNOTATION_LIMITS[name])
			throw new Error(
				`${file}: ${n} !${name} annotations, the docs budget is ${ANNOTATION_LIMITS[name]}.`,
			);
	}
	const out: string[] = [];
	for (const line of code.split("\n")) {
		if (!/^\s*\/\//.test(line)) {
			for (const name of names) {
				if (!/^[A-Za-z_]\w*$/.test(name)) continue;
				const key = `${REF_BEFORE}${name}(?=\\s*:)`;
				if (new RegExp(key).test(line)) out.push(`// !ref[/${key}/] ${name}`);
			}
		}
		out.push(line);
	}
	return out.join("\n");
}

export type ParamRow = Field & {
	only?: string;
};

const baseName = (type: string) => /^([A-Za-z_]\w*)/.exec(type.trim())?.[1];

function memberFields(body: string): Field[] {
	return splitTop(body, ";").flatMap((member) => {
		const m = /^(readonly\s+)?([A-Za-z_$][\w$]*)(\?)?\s*:\s*([\s\S]+)$/.exec(
			member,
		);
		return m
			? [
					{
						name: m[2] as string,
						type: (m[4] as string).trim(),
						required: !m[3],
						description: "",
					},
				]
			: [];
	});
}

export function fieldsOfType(
	type: string,
	types: ReadonlyMap<string, TypeDoc>,
): Field[] | null {
	const text = type.trim();
	if (splitTop(text, "|").length > 1) return null;
	const merged = new Map<string, Field>();
	for (const arm of splitTop(text, "&")) {
		let fields: Field[] | undefined;
		if (arm.startsWith("{") && arm.endsWith("}")) {
			fields = memberFields(arm.slice(1, -1));
		} else if (/^[A-Za-z_]\w*(<[\s\S]*>)?$/.test(arm)) {
			fields = types.get(baseName(arm) ?? "")?.fields;
		}
		if (!fields) return null;
		for (const f of fields) {
			const before = merged.get(f.name);
			merged.set(f.name, {
				...f,
				description: f.description || before?.description || "",
			});
		}
	}
	return merged.size ? [...merged.values()] : null;
}

export function paramRows(
	method: Method,
	types: ReadonlyMap<string, TypeDoc>,
): ParamRow[] {
	const rows = new Map<string, ParamRow & { present: Set<number> }>();
	method.overloads.forEach((overload, at) => {
		const nested = overload.params.length > 1;
		for (const param of overload.params) {
			const opened = param.fields ?? fieldsOfType(param.type, types);
			const fields: Field[] = opened
				? opened.map((f) => ({
						...f,
						name: nested ? `${param.name}.${f.name}` : f.name,
					}))
				: [param];
			for (const field of fields) {
				const row = rows.get(field.name);
				if (row) {
					row.present.add(at);
					if (!row.description && field.description)
						row.description = field.description;
				} else rows.set(field.name, { ...field, present: new Set([at]) });
			}
		}
	});
	const all = method.overloads.length;
	const variant = (label: string) => /^[A-Z][a-z]+( chain)?$/.test(label);
	return [...rows.values()].map(({ present, ...row }) => {
		if (present.size === all) return row;
		const labels = [
			...new Set([...present].map((i) => method.overloads[i]?.label ?? "")),
		];
		const every = new Set(method.overloads.map((o) => o.label));
		return labels.length < every.size && labels.every(variant)
			? { ...row, only: labels.join(" · ") }
			: row;
	});
}

export const refKey = (name: string) => name.split(".").pop() ?? name;

export const OPTIONS_SHOWN = 8;
const FOLD_SLACK = 2;

export type ParamGroup = {
	title: string;
	shown: ParamRow[];
	folded: ParamRow[];
};

export function groupParams(rows: ParamRow[]): ParamGroup[] {
	const required = rows.filter((r) => r.required);
	const options = rows.filter((r) => !r.required);
	const groups: ParamGroup[] = [];
	if (required.length)
		groups.push({ title: "Required", shown: required, folded: [] });
	if (options.length) {
		const fold = options.length > OPTIONS_SHOWN + FOLD_SLACK;
		groups.push({
			title: "Options",
			shown: fold ? options.slice(0, OPTIONS_SHOWN) : options,
			folded: fold ? options.slice(OPTIONS_SHOWN) : [],
		});
	}
	return groups;
}

export function shortType(type: string, max = 56): string {
	const flat = type.replace(/\s+/g, " ").trim();
	return flat.length <= max ? flat : `${flat.slice(0, max - 1)}…`;
}

export type Callback = { param: string; type: string; fields: Field[] };

export function callbackArgs(
	rows: ParamRow[],
	types: ReadonlyMap<string, TypeDoc>,
): Callback[] {
	const found = new Map<string, Callback>();
	for (const row of rows) {
		const arrow = /^\(([^()]*(?:\([^()]*\)[^()]*)*)\)\s*=>/.exec(
			row.type.trim(),
		);
		if (!arrow) continue;
		for (const arg of splitTop(arrow[1] as string, ",")) {
			const m = /^ctx\??:\s*(.+)$/.exec(arg);
			const name = m ? baseName(m[1] as string) : undefined;
			const doc = name ? types.get(name) : undefined;
			if (
				m &&
				name &&
				doc?.fields?.length &&
				!doc.deprecated &&
				!found.has(name)
			)
				found.set(name, {
					param: "ctx",
					type: (m[1] as string).trim(),
					fields: doc.fields,
				});
		}
	}
	return [...found.values()];
}

export function returnFields(
	overload: Overload,
	types: ReadonlyMap<string, TypeDoc>,
): Field[] {
	let type = overload.returns.type.trim();
	const promise = /^Promise<([\s\S]*)>$/.exec(type);
	if (promise) type = (promise[1] as string).trim();
	return types.get(baseName(type) ?? "")?.fields ?? [];
}

/**
 * A surface's constructor as a method entry (`new SecondLayer(options)`), or
 * null. `constructor` is also every object's inherited function, so only an
 * own key counts.
 */
export function constructorEntry(s: Surface): Method | null {
	const ctor = Object.hasOwn(s, "constructor") ? s.constructor : undefined;
	if (!ctor) return null;
	return {
		id: ctor.name,
		path: `new ${ctor.name}`,
		summary: ctor.summary,
		description: ctor.description,
		source: ctor.source,
		overloads: ctor.overloads,
		examples: [],
	};
}

export function typeMap(s: Surface): Map<string, TypeDoc> {
	return new Map(s.types.map((t) => [t.name, t]));
}

export function packageTypes(groups: readonly Surface[]): TypeDoc[] {
	const all = new Map<string, TypeDoc>();
	for (const g of groups)
		for (const t of g.types) if (!all.has(t.name)) all.set(t.name, t);
	return [...all.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export function glanceReturn(type: string, max = 36): string {
	const inner = /^Promise<([\s\S]*)>$/.exec(type.trim())?.[1] ?? type;
	return shortType(inner.replace(/, any, any>/, ">"), max);
}

export function restTarget(rest: string): { method: string; path: string } {
	const [method = "GET", ...path] = rest.split(" ");
	return {
		method,
		path: path.join(" ").replace(/([^/])\{[A-Za-z]+\}$/, "$1"),
	};
}

export type ErrorLine = {
	prefix: string;
	name: string;
	note: string;
	summary: string;
};

export function errorTree(errors: Manifest["errors"]): ErrorLine[] {
	const names = new Set(errors.map((e) => e.name));
	const children = new Map<string, Manifest["errors"]>();
	for (const e of errors)
		children.set(e.parent, [...(children.get(e.parent) ?? []), e]);
	const roots = [...new Set(errors.map((e) => e.parent))].filter(
		(p) => !names.has(p),
	);
	const lines: ErrorLine[] = [];
	const walk = (parent: string, lead: string) => {
		const kids = children.get(parent) ?? [];
		kids.forEach((kid, i) => {
			const last = i === kids.length - 1;
			lines.push({
				prefix: `${lead}${last ? "└─ " : "├─ "}`,
				name: kid.name,
				note: kid.status ? String(kid.status) : "",
				summary: kid.status ? "" : kid.summary,
			});
			walk(kid.name, `${lead}${last ? "   " : "│  "}`);
		});
	};
	for (const root of roots) {
		lines.push({
			prefix: "",
			name: root,
			note: "root of the family",
			summary: "",
		});
		walk(root, "");
	}
	return lines;
}

const FEATURED_HELPERS = 11;
const FEATURED_SUMMARY_MAX = 60;

export function shortHelpers(
	helpers: Manifest["helpers"],
): Manifest["helpers"] {
	return helpers
		.filter((h) => h.summary && h.summary.length <= FEATURED_SUMMARY_MAX)
		.slice(0, FEATURED_HELPERS);
}

export type MethodNav = {
	page: string;
	keywords: string[];
	methods: { anchor: string; path: string; summary: string }[];
};

const navMethods = (pkg: ReferencePackage, slug: string, scope?: string) =>
	surface(slug, pkg).methods.map(({ id, path, summary }) => ({
		anchor: methodAnchor(id, scope),
		path,
		summary,
	}));

export function methodNav(): MethodNav[] {
	return [
		{
			page: SDK_PAGE,
			keywords: ["sdk"],
			methods: manifest().surfaces.flatMap((s) =>
				navMethods("sdk", s.slug, s.slug),
			),
		},
		...PACKAGE_PAGES.map((p) => ({
			page: p.href,
			keywords: [p.key],
			methods: manifest(p.key).surfaces.flatMap((s) =>
				navMethods(p.key, s.slug),
			),
		})),
	];
}

const LEGACY_SDK_HREF = /^\/docs\/sdk-reference(?:\/([\w-]+))?(?:#(.+))?$/;
const UNSCOPED_SURFACES = new Set(["helpers", "errors"]);

export function sdkHref(href: string): string {
	const found = LEGACY_SDK_HREF.exec(href);
	if (!found) return href;
	const [, slug, fragment] = found;
	if (!slug) return fragment ? `${SDK_PAGE}#${fragment}` : SDK_PAGE;
	if (!fragment)
		return `${SDK_PAGE}#${slug === "helpers" || slug === "errors" ? slug : surfaceId(slug)}`;
	if (UNSCOPED_SURFACES.has(slug)) return `${SDK_PAGE}#${fragment}`;
	return `${SDK_PAGE}#${fragment.replace(/^([a-z])-/, `$1-${slug}-`)}`;
}

const slugOf = (name: string) =>
	name
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-|-$/g, "");

export function legacyOwners(): Record<string, string> {
	const owners: Record<string, string> = {
		index: sdkHref("/docs/sdk-reference/index"),
		subgraphs: sdkHref("/docs/sdk-reference/subgraphs"),
		streams: sdkHref("/docs/sdk-reference/streams"),
		"subscriptions-and-webhooks": sdkHref("/docs/sdk-reference/webhooks"),
		contracts: sdkHref("/docs/sdk-reference/contracts"),
		proofs: sdkHref("/docs/sdk-reference/helpers"),
	};
	const m = manifest();
	for (const [name, href] of Object.entries(m.symbols))
		owners[`x-${slugOf(name)}`] ??= sdkHref(href);
	for (const h of m.helpers)
		owners[`x-${slugOf(h.name)}`] ??= `${SDK_PAGE}#${helperAnchor(h.name)}`;
	for (const e of m.errors)
		owners[`x-${slugOf(e.name)}`] ??= `${SDK_PAGE}#${errorAnchor(e.name)}`;
	return owners;
}
