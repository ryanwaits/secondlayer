import type { AbiContract, AbiType } from "@secondlayer/stacks/clarity";
import {
	classifyContract,
	normalizeAbi,
	toCamelCase,
} from "@secondlayer/stacks/clarity";
import { key, propAccess, str } from "./escape.ts";
import { makeDeduper } from "./print-scaffold.ts";

export interface TokenScaffoldInput {
	name: string;
	type: "ft_transfer" | "nft_transfer";
	assetIdentifier: string;
}

export interface AbiFallbackScaffoldInput {
	/** Full contract identifier, e.g. SP….contract-name. */
	contractId: string;
	/** Contract ABI from the registry or node. */
	abi: AbiContract;
	/** Subgraph name (defaults to the contract name). */
	name?: string;
	/** Source keys already taken (e.g. when merging via `subgraphs add`). */
	reservedSourceKeys?: string[];
	/** Table names already taken. */
	reservedTableNames?: string[];
}

export interface AbiFallbackScaffoldResult {
	kind: "sip-010" | "sip-009" | "contract_call";
	code: string;
}

function wrap(
	name: string,
	sources: string,
	schema: string,
	handlers: string,
): string {
	return `
import { defineSubgraph } from '@secondlayer/subgraphs';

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

/** ft/nft transfer source + transfers table + working handler. */
export function generateTokenSubgraph(input: TokenScaffoldInput): string {
	const isFt = input.type === "ft_transfer";
	const scope = `assetIdentifier: ${str(input.assetIdentifier)}`;
	const cols = isFt
		? `        sender: { type: 'principal' },
        recipient: { type: 'principal' },
        amount: { type: 'uint' },
        asset_identifier: { type: 'text', indexed: true }`
		: `        sender: { type: 'principal' },
        recipient: { type: 'principal' },
        token_id: { type: 'text' },
        asset_identifier: { type: 'text', indexed: true }`;
	const insert = isFt
		? "{ sender: event.sender, recipient: event.recipient, amount: event.amount, asset_identifier: event.assetIdentifier }"
		: "{ sender: event.sender, recipient: event.recipient, token_id: String(event.tokenId), asset_identifier: event.assetIdentifier }";
	return wrap(
		input.name,
		`    transfers: { type: ${str(input.type)}, ${scope} }`,
		`    transfers: {\n      columns: {\n${cols}\n      }\n    }`,
		`    transfers: (event, ctx) => {\n      ctx.insert('transfers', ${insert});\n    }`,
	);
}

/**
 * Classify ABI → SIP-010/009 token scaffold, or null when the contract is not a
 * fungible/non-fungible token standard.
 */
export function generateTokenSubgraphFromAbi(input: {
	contractId: string;
	abi: AbiContract;
	name?: string;
}): string | null {
	const name =
		input.name ?? input.contractId.split(".").pop() ?? input.contractId;
	const standards = classifyContract(input.abi);
	if (standards.includes("sip-010")) {
		const asset = input.abi.fungible_tokens?.[0]?.name;
		return generateTokenSubgraph({
			name,
			type: "ft_transfer",
			assetIdentifier: asset
				? `${input.contractId}::${asset}`
				: input.contractId,
		});
	}
	if (standards.includes("sip-009")) {
		const asset = input.abi.non_fungible_tokens?.[0]?.name;
		return generateTokenSubgraph({
			name,
			type: "nft_transfer",
			assetIdentifier: asset
				? `${input.contractId}::${asset}`
				: input.contractId,
		});
	}
	return null;
}

function snakeId(raw: string): string {
	const cleaned = raw
		.toLowerCase()
		.replace(/[^a-z0-9_]+/g, "_")
		.replace(/^_+|_+$/g, "");
	return cleaned || "events";
}

function inlineAbiLiteral(fn: AbiContract["functions"][number]): string {
	return JSON.stringify({ functions: [fn] }).replace(
		/"([a-zA-Z_$][a-zA-Z0-9_$-]*)":/g,
		(match, k: string) =>
			/^[a-zA-Z_$][a-zA-Z0-9_$]*$/.test(k) ? `${k}:` : match,
	);
}

type ArgMapping = {
	type: "uint" | "int" | "principal" | "boolean" | "text" | "jsonb";
	nullable: boolean;
	transform: "direct" | "buffer" | "list" | "wrap";
};

function mapAbiArg(abiType: AbiType, nullable = false): ArgMapping {
	if (typeof abiType === "string") {
		switch (abiType) {
			case "uint128":
				return { type: "uint", nullable, transform: "direct" };
			case "int128":
				return { type: "int", nullable, transform: "direct" };
			case "principal":
			case "trait_reference":
				return { type: "principal", nullable, transform: "direct" };
			case "bool":
				return { type: "boolean", nullable, transform: "direct" };
			default:
				return { type: "jsonb", nullable, transform: "wrap" };
		}
	}
	if ("optional" in abiType) {
		return mapAbiArg(abiType.optional, true);
	}
	if ("buff" in abiType) {
		return { type: "text", nullable, transform: "buffer" };
	}
	if ("string-ascii" in abiType || "string-utf8" in abiType) {
		return { type: "text", nullable, transform: "direct" };
	}
	if ("list" in abiType) {
		return { type: "jsonb", nullable, transform: "list" };
	}
	if ("tuple" in abiType || "response" in abiType) {
		return { type: "jsonb", nullable, transform: "direct" };
	}
	return { type: "jsonb", nullable, transform: "wrap" };
}

function renderArgValue(ref: string, mapped: ArgMapping): string {
	switch (mapped.transform) {
		case "buffer":
			return mapped.nullable
				? `${ref} !== null ? String(${ref}) : null`
				: `String(${ref})`;
		case "list":
			return mapped.nullable
				? `${ref} !== null ? { values: ${ref} } : null`
				: `{ values: ${ref} }`;
		case "wrap":
			return mapped.nullable
				? `${ref} !== null ? { value: ${ref} } : null`
				: `{ value: ${ref} }`;
		case "direct":
			return ref;
	}
}

/**
 * Fallback ABI scaffold when a contract has no observed print events: detects
 * SIP-010 (`ft_transfer`/`ft_mint`/`ft_burn`), SIP-009
 * (`nft_transfer`/`nft_mint`/`nft_burn`), or public `contract_call` functions.
 */
export function generateAbiFallbackSubgraph(
	input: AbiFallbackScaffoldInput,
): AbiFallbackScaffoldResult | null {
	const abi = normalizeAbi(input.abi);
	const contractName = input.contractId.split(".").pop() ?? input.contractId;
	const name = input.name ?? contractName;
	const camelPrefix = toCamelCase(contractName);
	const snakePrefix = snakeId(contractName);
	const dedupeSource = makeDeduper(input.reservedSourceKeys ?? []);
	const dedupeTable = makeDeduper(input.reservedTableNames ?? []);
	const standards = classifyContract(abi);

	if (standards.includes("sip-010")) {
		const asset = abi.fungible_tokens?.[0]?.name;
		const assetId = asset ? `${input.contractId}::${asset}` : input.contractId;
		const scope = `assetIdentifier: ${str(assetId)}`;
		const transferSrc = dedupeSource(`${camelPrefix}Transfer`);
		const mintSrc = dedupeSource(`${camelPrefix}Mint`);
		const burnSrc = dedupeSource(`${camelPrefix}Burn`);
		const transferTbl = dedupeTable(`${snakePrefix}_transfers`);
		const mintTbl = dedupeTable(`${snakePrefix}_mints`);
		const burnTbl = dedupeTable(`${snakePrefix}_burns`);

		const sources = [
			`    ${key(transferSrc)}: { type: 'ft_transfer', ${scope} }`,
			`    ${key(mintSrc)}: { type: 'ft_mint', ${scope} }`,
			`    ${key(burnSrc)}: { type: 'ft_burn', ${scope} }`,
		].join(",\n");
		const schema = [
			`    ${key(transferTbl)}: {\n      columns: {\n        sender: { type: 'principal' },\n        recipient: { type: 'principal' },\n        amount: { type: 'uint' },\n        asset_identifier: { type: 'text', indexed: true }\n      }\n    }`,
			`    ${key(mintTbl)}: {\n      columns: {\n        recipient: { type: 'principal' },\n        amount: { type: 'uint' },\n        asset_identifier: { type: 'text', indexed: true }\n      }\n    }`,
			`    ${key(burnTbl)}: {\n      columns: {\n        sender: { type: 'principal' },\n        amount: { type: 'uint' },\n        asset_identifier: { type: 'text', indexed: true }\n      }\n    }`,
		].join(",\n");
		const handlers = [
			`    ${key(transferSrc)}: (event, ctx) => {\n      ctx.insert(${str(transferTbl)}, { sender: event.sender, recipient: event.recipient, amount: event.amount, asset_identifier: event.assetIdentifier });\n    }`,
			`    ${key(mintSrc)}: (event, ctx) => {\n      ctx.insert(${str(mintTbl)}, { recipient: event.recipient, amount: event.amount, asset_identifier: event.assetIdentifier });\n    }`,
			`    ${key(burnSrc)}: (event, ctx) => {\n      ctx.insert(${str(burnTbl)}, { sender: event.sender, amount: event.amount, asset_identifier: event.assetIdentifier });\n    }`,
		].join(",\n\n");
		return { kind: "sip-010", code: wrap(name, sources, schema, handlers) };
	}

	if (standards.includes("sip-009")) {
		const asset = abi.non_fungible_tokens?.[0]?.name;
		const assetId = asset ? `${input.contractId}::${asset}` : input.contractId;
		const scope = `assetIdentifier: ${str(assetId)}`;
		const transferSrc = dedupeSource(`${camelPrefix}Transfer`);
		const mintSrc = dedupeSource(`${camelPrefix}Mint`);
		const burnSrc = dedupeSource(`${camelPrefix}Burn`);
		const transferTbl = dedupeTable(`${snakePrefix}_transfers`);
		const mintTbl = dedupeTable(`${snakePrefix}_mints`);
		const burnTbl = dedupeTable(`${snakePrefix}_burns`);

		const sources = [
			`    ${key(transferSrc)}: { type: 'nft_transfer', ${scope} }`,
			`    ${key(mintSrc)}: { type: 'nft_mint', ${scope} }`,
			`    ${key(burnSrc)}: { type: 'nft_burn', ${scope} }`,
		].join(",\n");
		const schema = [
			`    ${key(transferTbl)}: {\n      columns: {\n        sender: { type: 'principal' },\n        recipient: { type: 'principal' },\n        token_id: { type: 'text' },\n        asset_identifier: { type: 'text', indexed: true }\n      }\n    }`,
			`    ${key(mintTbl)}: {\n      columns: {\n        recipient: { type: 'principal' },\n        token_id: { type: 'text' },\n        asset_identifier: { type: 'text', indexed: true }\n      }\n    }`,
			`    ${key(burnTbl)}: {\n      columns: {\n        sender: { type: 'principal' },\n        token_id: { type: 'text' },\n        asset_identifier: { type: 'text', indexed: true }\n      }\n    }`,
		].join(",\n");
		const handlers = [
			`    ${key(transferSrc)}: (event, ctx) => {\n      ctx.insert(${str(transferTbl)}, { sender: event.sender, recipient: event.recipient, token_id: String(event.tokenId), asset_identifier: event.assetIdentifier });\n    }`,
			`    ${key(mintSrc)}: (event, ctx) => {\n      ctx.insert(${str(mintTbl)}, { recipient: event.recipient, token_id: String(event.tokenId), asset_identifier: event.assetIdentifier });\n    }`,
			`    ${key(burnSrc)}: (event, ctx) => {\n      ctx.insert(${str(burnTbl)}, { sender: event.sender, token_id: String(event.tokenId), asset_identifier: event.assetIdentifier });\n    }`,
		].join(",\n\n");
		return { kind: "sip-009", code: wrap(name, sources, schema, handlers) };
	}

	const publicFunctions = abi.functions.filter((f) => f.access === "public");
	if (publicFunctions.length === 0) return null;

	const sourceEntries: string[] = [];
	const schemaEntries: string[] = [];
	const handlerEntries: string[] = [];

	for (const fn of publicFunctions) {
		const srcKey = dedupeSource(toCamelCase(fn.name));
		const tbl = dedupeTable(snakeId(fn.name));
		sourceEntries.push(
			`    ${key(srcKey)}: { type: 'contract_call', contractId: ${str(input.contractId)}, functionName: ${str(fn.name)}, abi: ${inlineAbiLiteral(fn)} }`,
		);
		if (fn.args.length === 0) {
			schemaEntries.push(
				`    ${key(tbl)}: {\n      columns: {\n        sender: { type: 'principal' }\n      }\n    }`,
			);
			handlerEntries.push(
				`    ${key(srcKey)}: (event, ctx) => {\n      ctx.insert(${str(tbl)}, { sender: event.sender });\n    }`,
			);
			continue;
		}
		const dedupeCol = makeDeduper();
		const cols: string[] = [];
		const inserts: string[] = [];
		for (const arg of fn.args) {
			const col = dedupeCol(snakeId(arg.name));
			const mapped = mapAbiArg(arg.type);
			cols.push(
				`        ${key(col)}: { type: ${str(mapped.type)}${mapped.nullable ? ", nullable: true" : ""} }`,
			);
			const ref = `event.input${propAccess(toCamelCase(arg.name))}`;
			inserts.push(`        ${key(col)}: ${renderArgValue(ref, mapped)}`);
		}
		schemaEntries.push(
			`    ${key(tbl)}: {\n      columns: {\n${cols.join(",\n")}\n      }\n    }`,
		);
		handlerEntries.push(
			`    ${key(srcKey)}: (event, ctx) => {\n      ctx.insert(${str(tbl)}, {\n${inserts.join(",\n")}\n      });\n    }`,
		);
	}

	return {
		kind: "contract_call",
		code: wrap(
			name,
			sourceEntries.join(",\n"),
			schemaEntries.join(",\n"),
			handlerEntries.join(",\n\n"),
		),
	};
}
