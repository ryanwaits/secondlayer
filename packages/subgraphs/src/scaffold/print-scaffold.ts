/**
 * Print-schema subgraph scaffold — emits a deploy-ready `defineSubgraph()`
 * from a contract's empirically inferred print topics (the
 * /v1/index/contracts/:id/print-schema response). Pure string templating:
 * callers (CLI `sl subgraphs create --from-contract`) fetch the schema and
 * pass the topics in.
 *
 * Topics and field names are chain-derived (arbitrary strings), so every
 * interpolation into the emitted code is escaped, non-identifier object keys
 * are quoted, and name collisions (camelized source keys, table names,
 * snake-cased columns) are deterministically suffixed.
 */

import type { ColumnType, PrintField } from "../types.ts";
import { escapeJs, key, str } from "./escape.ts";

/** One inferred field of a topic — structural subset of the print-schema response. */
export interface PrintScaffoldField {
	/** Original kebab-case tuple key. */
	name: string;
	/** What handlers see on `event.data`. */
	camel_name: string;
	/** Rendered Clarity type (e.g. `(tuple (name (buff 48)))`) when available. */
	clarity_type?: string;
	/** Subgraph ColumnType vocab (conflicts arrive as "jsonb"). */
	column_type: string;
	/** Present in 100% of the topic's samples. */
	always_present: boolean;
	/** Share of present samples that were `(some ...)` when optional observed. */
	optional_some_rate?: number;
}

/** One inferred topic — structural subset of the print-schema response. */
export interface PrintScaffoldTopic {
	/** Tuple `topic` (else `action`) field; "*" pseudo-topic for absent/non-tuple prints. */
	topic: string;
	/** Which tuple key `topic` came from. An `action` group is sourced with `where: { action }`. */
	discriminant?: "topic" | "action";
	non_tuple?: boolean;
	fields: PrintScaffoldField[];
}

export interface PrintScaffoldInput {
	/** Full contract identifier, e.g. SP….contract-name. */
	contractId: string;
	/** Subgraph name (defaults to the contract name). */
	name?: string;
	/** Inferred topics from the print-schema endpoint. */
	topics: PrintScaffoldTopic[];
	/** One table per topic instead of a single wide table. */
	tablePerTopic?: boolean;
	/** Provenance of the inference. Stamped into the file so a reader knows
	 *  the declaration is EMPIRICAL — a field absent from a small sample can
	 *  still exist on chain, and a contract upgrade invalidates it. */
	sample?: {
		size: number;
		oldest_height?: number | null;
		newest_height?: number | null;
	};
	/** Source keys already taken (e.g. when merging via `subgraphs add`). */
	reservedSourceKeys?: string[];
	/** Table names already taken. */
	reservedTableNames?: string[];
}

const IDENT_RE = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

/** Kebab-case → camelCase, matching the runtime's `event.data` key camelization. */
function toCamelCase(str: string): string {
	return str.replace(/-([a-z0-9])/g, (_, c: string) => c.toUpperCase());
}

function camelToSnake(str: string): string {
	return str.replace(/([A-Z])/g, (c) => `_${c.toLowerCase()}`);
}

function tableName(str: string): string {
	const cleaned = str
		.toLowerCase()
		.replace(/[^a-z0-9_]+/g, "_")
		.replace(/^_+|_+$/g, "");
	return cleaned || "events";
}

/**
 * Deterministic collision dedupe: first claimant keeps the base name, later
 * ones get `_2`, `_3`, … in input order. `reserved` names are never handed out.
 */
export function makeDeduper(reserved: string[] = []): (base: string) => string {
	const used = new Set(reserved);
	return (base) => {
		let candidate = base;
		for (let i = 2; used.has(candidate); i++) candidate = `${base}_${i}`;
		used.add(candidate);
		return candidate;
	};
}

function wrap(
	name: string,
	sources: string,
	schema: string,
	handlers: string,
	provenance = "",
): string {
	return `
import { defineSubgraph } from '@secondlayer/subgraphs';
${provenance}
export default defineSubgraph({
  name: ${str(name)},
  sources: {
${sources}
  },
  schema: {
${schema}
  },
  handlers: {
${handlers}
  }
});
`.trimStart();
}

function dataRef(camel: string): string {
	return IDENT_RE.test(camel)
		? `event.data.${camel}`
		: `event.data[${str(camel)}]`;
}

interface InsertColumn {
	snake: string;
	camel?: string;
	literal?: string;
	optional: boolean;
}

function topicColumn(topic: PrintScaffoldTopic): InsertColumn {
	return topic.discriminant === "action"
		? { snake: "topic", literal: topic.topic, optional: false }
		: { snake: "topic", optional: false };
}

function groupKey(topic: PrintScaffoldTopic): string {
	return `${topic.discriminant ?? "topic"}:${topic.topic}`;
}

function insertHandler(
	srcKey: string,
	table: string,
	columns: InsertColumn[],
): string {
	const fields = columns
		.map((c) => {
			const ref =
				c.literal !== undefined
					? str(c.literal)
					: c.camel === undefined
						? "event.topic"
						: dataRef(c.camel);
			return `        ${key(c.snake)}: ${ref}${c.optional ? " ?? null" : ""}`;
		})
		.join(",\n");
	return `    ${key(srcKey)}: (event, ctx) => {\n      ctx.insert(${str(table)}, {\n${fields}\n      });\n    }`;
}

function tokenizeClarityType(input: string): string[] {
	const tokens: string[] = [];
	let i = 0;
	while (i < input.length) {
		const ch = input[i];
		if (ch === " " || ch === "\t" || ch === "\r" || ch === "\n") {
			i++;
			continue;
		}
		if (ch === "(" || ch === ")" || ch === "|") {
			tokens.push(ch);
			i++;
			continue;
		}
		let end = i;
		while (
			end < input.length &&
			input[end] !== " " &&
			input[end] !== "\t" &&
			input[end] !== "\r" &&
			input[end] !== "\n" &&
			input[end] !== "(" &&
			input[end] !== ")" &&
			input[end] !== "|"
		) {
			end++;
		}
		tokens.push(input.slice(i, end));
		i = end;
	}
	return tokens;
}

type ClaritySExpr =
	| { kind: "atom"; value: string }
	| { kind: "list"; items: ClaritySExpr[] }
	| { kind: "union" };

function parseClarityTypeExpr(input: string): ClaritySExpr | null {
	const tokens = tokenizeClarityType(input);
	let pos = 0;

	function readPrimary(): ClaritySExpr | null {
		const tok = tokens[pos];
		if (tok === undefined || tok === ")" || tok === "|") return null;
		if (tok === "(") {
			pos++;
			const items: ClaritySExpr[] = [];
			while (pos < tokens.length && tokens[pos] !== ")") {
				const expr = readExpr();
				if (!expr) break;
				items.push(expr);
			}
			if (tokens[pos] !== ")") return null;
			pos++;
			return { kind: "list", items };
		}
		pos++;
		return { kind: "atom", value: tok };
	}

	function readExpr(): ClaritySExpr | null {
		const first = readPrimary();
		if (!first) return null;
		if (tokens[pos] !== "|") return first;
		while (tokens[pos] === "|") {
			pos++;
			if (!readPrimary()) return null;
		}
		return { kind: "union" };
	}

	const expr = readExpr();
	return pos === tokens.length ? expr : null;
}

function clarityExprToPrintField(
	expr: ClaritySExpr,
	allowList: boolean,
): PrintField {
	if (expr.kind === "union") return "jsonb";
	if (expr.kind === "atom") {
		switch (expr.value) {
			case "uint":
				return "uint";
			case "int":
				return "int";
			case "bool":
				return "boolean";
			case "principal":
				return "principal";
			default:
				return "jsonb";
		}
	}
	const [head, ...rest] = expr.items;
	if (!head || head.kind !== "atom") return "jsonb";
	switch (head.value) {
		case "buff":
		case "string-ascii":
		case "string-utf8":
			return "text";
		case "optional": {
			const inner = rest[0]
				? clarityExprToPrintField(rest[0], allowList)
				: "jsonb";
			if (typeof inner === "object" && "optional" in inner) return inner;
			return { type: inner, optional: true };
		}
		case "list": {
			if (!allowList) return "jsonb";
			const inner = rest[0] ? clarityExprToPrintField(rest[0], true) : "jsonb";
			return { list: inner };
		}
		case "tuple": {
			const tuple: Record<string, PrintField> = {};
			for (const entry of rest) {
				if (entry.kind !== "list" || entry.items.length !== 2) return "jsonb";
				const [k, v] = entry.items;
				if (!k || k.kind !== "atom" || !v) return "jsonb";
				tuple[toCamelCase(k.value)] = clarityExprToPrintField(v, true);
			}
			return Object.keys(tuple).length > 0 ? { tuple } : "jsonb";
		}
		default:
			return "jsonb";
	}
}

function isFieldOptional(field: PrintScaffoldField): boolean {
	if (!field.always_present) return true;
	if (field.optional_some_rate !== undefined && field.optional_some_rate < 1) {
		return true;
	}
	return (
		typeof field.clarity_type === "string" &&
		field.clarity_type.trimStart().startsWith("(optional ")
	);
}

function resolvePrintField(field: PrintScaffoldField): PrintField {
	let base: PrintField = field.column_type as ColumnType;
	if (field.clarity_type) {
		const parsed = parseClarityTypeExpr(field.clarity_type);
		if (parsed) {
			const resolved = clarityExprToPrintField(parsed, false);
			const unwrapped =
				typeof resolved === "object" && "optional" in resolved
					? resolved.type
					: resolved;
			if (typeof unwrapped === "object" && "tuple" in unwrapped) {
				base = unwrapped;
			}
		}
	}
	return isFieldOptional(field) ? { type: base, optional: true } : base;
}

function formatPrintField(field: PrintField): string {
	if (typeof field === "string") return str(field);
	if ("optional" in field) {
		return `{ type: ${formatPrintField(field.type)}, optional: true }`;
	}
	if ("list" in field) {
		return `{ list: ${formatPrintField(field.list)} }`;
	}
	const entries = Object.entries(field.tuple)
		.map(([k, v]) => `${key(k)}: ${formatPrintField(v)}`)
		.join(", ");
	return `{ tuple: { ${entries} } }`;
}

function sourceEntry(
	srcKey: string,
	contractId: string,
	topic: PrintScaffoldTopic,
): string {
	const isAction = topic.discriminant === "action";
	const printsKey = isAction ? "print" : topic.topic;
	const lines = [
		"      type: 'print_event',",
		`      contractId: ${str(contractId)},`,
		isAction
			? `      where: { action: ${str(topic.topic)} }`
			: `      topic: ${str(topic.topic)}`,
	];
	// Pinned print_event requires a non-empty prints map (even when the topic
	// has no fields yet — empty topic object still declares the topic).
	const seen = new Set<string>();
	const fieldLines: string[] = [];
	for (const f of topic.fields) {
		if (seen.has(f.camel_name)) continue;
		seen.add(f.camel_name);
		// Honor always_present: a field seen on only SOME sampled events is
		// declared optional, so `event.data.x` is `T | undefined` rather than
		// a lie.
		const declared = formatPrintField(resolvePrintField(f));
		fieldLines.push(`          ${key(f.camel_name)}: ${declared}`);
	}
	lines[lines.length - 1] += ",";
	lines.push(
		fieldLines.length > 0
			? `      prints: {\n        ${key(printsKey)}: {\n${fieldLines.join(",\n")}\n        }\n      }`
			: `      prints: {\n        ${key(printsKey)}: {}\n      }`,
	);
	return `    ${key(srcKey)}: {\n${lines.join("\n")}\n    }`;
}

function wildcardScaffold(
	name: string,
	contractId: string,
	table: string,
	sourceKey: string,
): string {
	return wrap(
		name,
		`    ${key(sourceKey)}: {
      type: 'print_event',
      contractId: ${str(contractId)},
      prints: { '*': { value: 'jsonb' } }
    }`,
		`    ${key(table)}: {
      columns: {
        topic: { type: 'text', indexed: true, nullable: true },
        value: { type: 'jsonb', nullable: true }
      }
    }`,
		`    ${key(sourceKey)}: (event, ctx) => {
      ctx.insert(${str(table)}, { topic: event.topic ?? null, value: event.data ?? null });
    }`,
	);
}

interface WideColumn {
	snake: string;
	camel: string;
	columnTypes: Set<string>;
	/** Topics this field appears on (in topic order). */
	topics: string[];
	alwaysPresentEverywhere: boolean;
}

function provenanceComment(input: PrintScaffoldInput): string {
	if (!input.sample) return "";
	const { size, oldest_height, newest_height } = input.sample;
	const range =
		oldest_height != null && newest_height != null
			? `, blocks ${oldest_height}–${newest_height}`
			: "";
	return `
// \`prints\` below is INFERRED from ${size} sampled on-chain event${size === 1 ? "" : "s"}${range}.
// It is the shape observed, not a guarantee: a field absent from the sample may
// still occur, and a contract upgrade can invalidate it. Declaring \`prints\`
// also enables runtime validation — a mismatching event is skipped and logged.
`;
}

export function generatePrintSchemaSubgraph(input: PrintScaffoldInput): string {
	const contractName = input.contractId.split(".").pop() ?? input.contractId;
	const name = input.name ?? contractName;

	// "*" is the absent/non-tuple pseudo-topic — only scaffold it when it's all
	// the contract emits (a named-topic source would never match those events).
	const named = input.topics.filter((t) => t.topic !== "*");
	const topics = named.length > 0 ? named : input.topics;
	if (topics.length === 0) {
		throw new Error("print scaffold requires at least one topic");
	}

	const dedupeTableName = makeDeduper(input.reservedTableNames ?? []);
	const wideTable = dedupeTableName(tableName(contractName));
	if (topics.length === 1 && topics[0]?.topic === "*") {
		const src = makeDeduper(input.reservedSourceKeys ?? [])("events");
		return wildcardScaffold(name, input.contractId, wideTable, src);
	}

	const dedupeSourceKey = makeDeduper(input.reservedSourceKeys ?? []);
	const sourceKeyByTopic = new Map<string, string>();
	for (const t of topics) {
		sourceKeyByTopic.set(groupKey(t), dedupeSourceKey(toCamelCase(t.topic)));
	}
	const srcKey = (t: PrintScaffoldTopic): string =>
		sourceKeyByTopic.get(groupKey(t)) as string;

	if (input.tablePerTopic) {
		// Resolve table + column names once so schema and handlers agree on
		// collision suffixes. Seed with reserved names so `add` does not clobber.
		const dedupeTable = makeDeduper(input.reservedTableNames ?? []);
		const perTopic = topics.map((t) => {
			const table = dedupeTable(tableName(t.topic));
			const dedupeCol = makeDeduper();
			const snakeFor = new Map<string, string>();
			for (const f of t.fields) {
				if (!snakeFor.has(f.camel_name)) {
					snakeFor.set(f.camel_name, dedupeCol(camelToSnake(f.camel_name)));
				}
			}
			return { topic: t, table, snakeFor };
		});

		const sources = perTopic
			.map(({ topic: t }) => sourceEntry(srcKey(t), input.contractId, t))
			.join(",\n");

		const schema = perTopic
			.map(({ topic: t, table, snakeFor }) => {
				const cols =
					t.fields.length > 0
						? [...snakeFor.entries()]
								.map(([camel, snake]) => {
									const f = t.fields.find((f) => f.camel_name === camel);
									const optional = f ? isFieldOptional(f) : true;
									return `        ${key(snake)}: { type: ${str(f?.column_type ?? "jsonb")}${optional ? ", nullable: true" : ""} }`;
								})
								.join(",\n")
						: `        value: { type: 'jsonb', nullable: true }`;
				return `    ${key(table)}: {\n      columns: {\n${cols}\n      }\n    }`;
			})
			.join(",\n");
		const handlers = perTopic
			.map(({ topic: t, table, snakeFor }) => {
				if (t.fields.length === 0) {
					return `    ${key(srcKey(t))}: (event, ctx) => {\n      ctx.insert(${str(table)}, { value: event.data ?? null });\n    }`;
				}
				return insertHandler(
					srcKey(t),
					table,
					[...snakeFor.entries()].map(([camel, snake]) => {
						const f = t.fields.find((f) => f.camel_name === camel);
						return {
							snake,
							camel,
							optional: f ? isFieldOptional(f) : true,
						};
					}),
				);
			})
			.join(",\n\n");
		return wrap(name, sources, schema, handlers, provenanceComment(input));
	}

	const columns = new Map<string, WideColumn>();
	for (const t of topics) {
		for (const f of t.fields) {
			let col = columns.get(f.camel_name);
			if (!col) {
				col = {
					snake: "",
					camel: f.camel_name,
					columnTypes: new Set(),
					topics: [],
					alwaysPresentEverywhere: true,
				};
				columns.set(f.camel_name, col);
			}
			col.columnTypes.add(f.column_type);
			if (!col.topics.includes(t.topic)) col.topics.push(t.topic);
			if (isFieldOptional(f)) col.alwaysPresentEverywhere = false;
		}
	}
	// Union semantics stay keyed by camel_name; only DIFFERENT fields whose
	// snake names collide (or shadow the `topic` discriminant) get suffixed.
	const dedupeSnake = makeDeduper(["topic"]);
	for (const col of columns.values()) {
		col.snake = dedupeSnake(camelToSnake(col.camel));
	}

	const cols = [...columns.values()];
	const colLines = [
		`        topic: { type: 'text', indexed: true }${cols.length > 0 ? "," : ""}`,
		...cols.map((c, i) => {
			const universal = c.topics.length === topics.length;
			// Cross-topic type conflicts can't share a typed column — store as jsonb.
			const type = c.columnTypes.size === 1 ? [...c.columnTypes][0] : "jsonb";
			const nullable = !(universal && c.alwaysPresentEverywhere);
			const comma = i < cols.length - 1 ? "," : "";
			const comment = universal
				? ""
				: ` // null except on topics: ${c.topics.map(escapeJs).join(", ")}`;
			return `        ${key(c.snake)}: { type: ${str(type ?? "jsonb")}${nullable ? ", nullable: true" : ""} }${comma}${comment}`;
		}),
	].join("\n");
	const schema = `    ${key(wideTable)}: {\n      columns: {\n${colLines}\n      }\n    }`;

	const sources = topics
		.map((t) => sourceEntry(srcKey(t), input.contractId, t))
		.join(",\n");
	const handlers = topics
		.map((t) => {
			const seen = new Set<string>();
			const cols: InsertColumn[] = [topicColumn(t)];
			for (const f of t.fields) {
				if (seen.has(f.camel_name)) continue;
				seen.add(f.camel_name);
				const snake = columns.get(f.camel_name)?.snake ?? f.camel_name;
				cols.push({ snake, camel: f.camel_name, optional: isFieldOptional(f) });
			}
			return insertHandler(srcKey(t), wideTable, cols);
		})
		.join(",\n\n");

	return wrap(name, sources, schema, handlers, provenanceComment(input));
}
