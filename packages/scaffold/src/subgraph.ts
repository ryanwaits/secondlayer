import { normalizeAbi } from "@secondlayer/stacks/clarity";
import { escapeJs, key, propAccess, str } from "./escape.ts";

type AbiType = string | Record<string, unknown>;

interface AbiFunction {
	name: string;
	access: "public" | "read-only" | "private";
	args: ReadonlyArray<{ name: string; type: AbiType }>;
	outputs: AbiType;
}

interface AbiMap {
	name: string;
	key: AbiType;
	value: AbiType;
}

type ColumnType =
	| "uint"
	| "int"
	| "principal"
	| "boolean"
	| "text"
	| "jsonb"
	| "serial";

interface MappedColumn {
	type: ColumnType;
	nullable: boolean;
}

function isAbiBuffer(t: AbiType): t is { buff: { length: number } } {
	return typeof t === "object" && t !== null && "buff" in t;
}
function isAbiStringAscii(
	t: AbiType,
): t is { "string-ascii": { length: number } } {
	return typeof t === "object" && t !== null && "string-ascii" in t;
}
function isAbiStringUtf8(
	t: AbiType,
): t is { "string-utf8": { length: number } } {
	return typeof t === "object" && t !== null && "string-utf8" in t;
}
function isAbiOptional(t: AbiType): t is { optional: AbiType } {
	return typeof t === "object" && t !== null && "optional" in t;
}
function isAbiTuple(
	t: AbiType,
): t is { tuple: ReadonlyArray<{ name: string; type: AbiType }> } {
	return typeof t === "object" && t !== null && "tuple" in t;
}
function isAbiList(
	t: AbiType,
): t is { list: { type: AbiType; length: number } } {
	return typeof t === "object" && t !== null && "list" in t;
}
function isAbiResponse(
	t: AbiType,
): t is { response: { ok: AbiType; error: AbiType } } {
	return typeof t === "object" && t !== null && "response" in t;
}

function mapType(abiType: AbiType, nullable: boolean): MappedColumn {
	if (typeof abiType === "string") {
		switch (abiType) {
			case "uint128":
				return { type: "uint", nullable };
			case "int128":
				return { type: "int", nullable };
			case "principal":
			case "trait_reference":
				return { type: "principal", nullable };
			case "bool":
				return { type: "boolean", nullable };
			default: {
				const s = abiType;
				if (s.includes("uint")) return { type: "uint", nullable };
				if (s.includes("int")) return { type: "int", nullable };
				if (s.includes("string") || s.includes("ascii") || s.includes("utf8")) {
					return { type: "text", nullable };
				}
				if (s.includes("buff")) return { type: "text", nullable };
				return { type: "jsonb", nullable };
			}
		}
	}

	if (isAbiBuffer(abiType)) return { type: "text", nullable };
	if (isAbiStringAscii(abiType) || isAbiStringUtf8(abiType)) {
		return { type: "text", nullable };
	}
	if (isAbiOptional(abiType))
		return mapType((abiType as { optional: AbiType }).optional, true);
	if (isAbiList(abiType) || isAbiTuple(abiType))
		return { type: "jsonb", nullable };
	if (isAbiResponse(abiType)) {
		return mapType(
			(abiType as { response: { ok: AbiType } }).response.ok,
			nullable,
		);
	}

	return { type: "jsonb", nullable };
}

function clarityTypeToSubgraphColumn(abiType: AbiType): MappedColumn {
	return mapType(abiType, false);
}

function toSnake(name: string): string {
	return name.replace(/-/g, "_");
}

function toCamel(name: string): string {
	return name.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
}

function buildColumns(
	args: ReadonlyArray<{ name: string; type: AbiType }>,
): string {
	if (args.length === 0) return "        sender: { type: 'principal' }";
	return args
		.map((arg) => {
			const mapped = clarityTypeToSubgraphColumn(arg.type);
			const nullable = mapped.nullable ? ", nullable: true" : "";
			return `        ${key(toSnake(arg.name))}: { type: '${mapped.type}'${nullable} }`;
		})
		.join(",\n");
}

function tsCastFor(columnType: string): string {
	switch (columnType) {
		case "uint":
		case "int":
			return "bigint";
		case "boolean":
			return "boolean";
		case "jsonb":
			return "Record<string, unknown>";
		default:
			return "string";
	}
}

function buildInsertCall(
	tableName: string,
	args: ReadonlyArray<{ name: string; type: AbiType }>,
	payload: "contract_call" | "print",
): string {
	if (args.length === 0) {
		const sender =
			payload === "contract_call" ? "event.sender" : "event.tx.sender";
		return `      ctx.insert(${str(tableName)}, {\n        sender: ${sender},\n      });`;
	}

	// Real payload paths: contract_call sources carry the `as const` abi, so
	// `event.input.<camelName>` is the named, typed, decoded argument; print
	// tuple fields live under `event.data.<camelName>` (untyped until the
	// source declares `prints`, hence the cast).
	const mappings = args.map((arg) => {
		const access =
			payload === "contract_call"
				? `event.input${propAccess(toCamel(arg.name))}`
				: `event.data${propAccess(toCamel(arg.name))} as ${tsCastFor(clarityTypeToSubgraphColumn(arg.type).type)}`;
		return `        ${key(toSnake(arg.name))}: ${access}`;
	});

	return `      ctx.insert(${str(tableName)}, {\n${mappings.join(",\n")},\n      });`;
}

/**
 * Emit the `as const` ABI the scaffolded contract_call sources reference —
 * this is what makes `event.input` typed (`ExtractFunctionArgs` reads the
 * literal arg names and Clarity types off it). Trimmed to the scaffolded
 * functions. MCP returns a single text blob, so it must be inline.
 */
function abiConstant(functions: readonly AbiFunction[]): string {
	// Normalize first: registry/Hiro ABIs use `buffer`/`read_only` and wrap
	// outputs as `{ type: … }`. Emitting that verbatim produces an `as const`
	// that silently fails the `AbiContract` constraint, and `event.input`
	// typing degrades without a word.
	const normalized = normalizeAbi({ functions });
	const json = JSON.stringify(
		{ functions: normalized.functions },
		null,
		2,
	).replace(/"([a-zA-Z_$][a-zA-Z0-9_$-]*)":/g, (match, key: string) =>
		/^[a-zA-Z_$][a-zA-Z0-9_$]*$/.test(key) ? `${key}:` : match,
	);
	return `\n/** Trimmed contract ABI — \`as const\` is what types \`event.input\`. */\nconst abi = ${json} as const\n`;
}

export function generateSubgraphCode(
	contractId: string,
	functions: readonly AbiFunction[],
	subgraphName?: string,
	events?: readonly AbiMap[],
): string {
	const contractParts = contractId.split(".");
	const contractName = contractParts[contractParts.length - 1] ?? contractId;
	const name = subgraphName ?? contractName;

	const publicFunctions = functions.filter((f) => f.access === "public");
	const hasEvents = events && events.length > 0;

	if (publicFunctions.length === 0 && !hasEvents) {
		return `// No public functions or events selected for ${escapeJs(contractId)}`;
	}

	const tableDefs: string[] = [];

	if (hasEvents) {
		for (const ev of events) {
			const tableName = toSnake(ev.name);
			let columns: string;
			if (isAbiTuple(ev.value)) {
				columns = buildColumns(ev.value.tuple);
			} else {
				columns = "        topic: { type: 'text' }";
			}
			tableDefs.push(
				`    ${key(tableName)}: {\n      columns: {\n${columns}\n      }\n    }`,
			);
		}
	}

	for (const fn of publicFunctions) {
		const tableName = toSnake(fn.name);
		const columns = buildColumns(fn.args);
		tableDefs.push(
			`    ${key(tableName)}: {\n      columns: {\n${columns}\n      }\n    }`,
		);
	}

	const schemaBlock = tableDefs.join(",\n");

	const sourceEntries: string[] = [];
	const handlerEntries: string[] = [];

	if (hasEvents) {
		for (const ev of events) {
			const tableName = toSnake(ev.name);
			const tupleFields = isAbiTuple(ev.value) ? ev.value.tuple : [];
			const printsFields =
				tupleFields.length === 0
					? ""
					: tupleFields
							.map((arg) => {
								const mapped = clarityTypeToSubgraphColumn(arg.type);
								const decl = mapped.nullable
									? `{ type: '${mapped.type}', optional: true }`
									: `'${mapped.type}'`;
								return `          ${key(toCamel(arg.name))}: ${decl}`;
							})
							.join(",\n");
			sourceEntries.push(
				`    ${key(tableName)}: {\n      type: 'print_event',\n      contractId: ${str(contractId)},\n      topic: ${str(ev.name)},\n      prints: {\n        ${str(ev.name)}: {${printsFields ? `\n${printsFields}\n        ` : ""}}\n      }\n    }`,
			);
			let insertCall: string;
			if (isAbiTuple(ev.value)) {
				insertCall = buildInsertCall(tableName, ev.value.tuple, "print");
			} else {
				// Non-tuple print values carry no decoded fields on the payload
				// (`event.data` is empty for scalars) — record the occurrence.
				insertCall = `      ctx.insert(${str(tableName)}, {\n        topic: event.topic,\n      });`;
			}
			handlerEntries.push(
				`    ${key(tableName)}: async (event, ctx) => {\n${insertCall}\n    }`,
			);
		}
	}

	for (const fn of publicFunctions) {
		const tableName = toSnake(fn.name);
		sourceEntries.push(
			`    ${key(tableName)}: { type: 'contract_call', contractId: ${str(contractId)}, functionName: ${str(fn.name)}, abi }`,
		);
		const insertCall = buildInsertCall(tableName, fn.args, "contract_call");
		handlerEntries.push(
			`    ${key(tableName)}: async (event, ctx) => {\n${insertCall}\n    }`,
		);
	}

	const sourcesBlock = sourceEntries.join(",\n");
	const handlersBlock = handlerEntries.join(",\n\n");

	return `import { defineSubgraph } from '@secondlayer/subgraphs';
${publicFunctions.length > 0 ? abiConstant(publicFunctions) : ""}
export default defineSubgraph({
  name: ${str(name)},
  sources: {
${sourcesBlock}
  },
  schema: {
${schemaBlock}
  },
  handlers: {
${handlersBlock}
  }
});
`;
}

export type { AbiFunction, AbiMap };
