import { resolve } from "node:path";
import {
	type EventsListParams,
	type FtTransfersListParams,
	Index,
	type IndexOrder,
	type IndexRuneEventKind,
	type NftTransfersListParams,
} from "@secondlayer/sdk";
import {
	DECODED_EVENT_TYPES,
	type DecodedEventType,
	VM_EVENT_TYPES,
	type VmEventType,
} from "@secondlayer/shared";
import type { Command } from "commander";
import { writeTextFile } from "../lib/fs.ts";
import {
	error as logError,
	note,
	output,
	success,
	writeData,
} from "../lib/output.ts";
import {
	isMerchantUrl,
	resolveApiUrl,
	resolveDataPlaneKey,
} from "../lib/resolve-auth.ts";

// Single-sourced from @secondlayer/shared so the CLI can't advertise a stale
// subset of the Index event vocab (drift test in index-vocab.test.ts).
// Contract state types (inner calls, map and data-var writes) read on the same
// route, so they're valid here too.
type IndexEventTypeArg = DecodedEventType | VmEventType;
export const VALID_INDEX_TYPES: readonly IndexEventTypeArg[] = [
	...DECODED_EVENT_TYPES,
	...VM_EVENT_TYPES,
];

/** One decoded event type for `index events`. Index pagination is keyed per
 *  type, so a comma list is refused (use `streams events` for a multi-type feed). */
export function parseIndexEventType(
	eventType?: string,
	types?: string,
): IndexEventTypeArg {
	if (eventType !== undefined && types !== undefined) {
		throw new Error("--event-type and --types are mutually exclusive");
	}
	const raw = (eventType ?? types)?.trim();
	if (!raw) {
		throw new Error(
			`--event-type is required (one of: ${VALID_INDEX_TYPES.join(", ")})`,
		);
	}
	if (raw.includes(",")) {
		throw new Error(
			"--types takes ONE value on Index reads. Pagination is keyed per event type; make one request per type (or use `secondlayer streams events` for a multi-type feed)",
		);
	}
	if (!VALID_INDEX_TYPES.includes(raw as IndexEventTypeArg)) {
		throw new Error(
			`invalid --event-type "${raw}"; expected one of: ${VALID_INDEX_TYPES.join(", ")}`,
		);
	}
	return raw as IndexEventTypeArg;
}

/**
 * Index reads are keyless on loopback /v1. Pass a key when present so the
 * request shares the keyed rate limit; on the merchant host that key is the
 * account key.
 */
function client(): Index {
	return new Index({
		baseUrl: resolveApiUrl(),
		apiKey: resolveDataPlaneKey(),
	});
}

function fail(action: string, err: unknown): never {
	const message = err instanceof Error ? err.message : String(err);
	logError(`Failed to ${action}: ${message}`);
	if (/\b403\b/.test(message) || /forbidden/i.test(message)) {
		note(
			isMerchantUrl()
				? "The API refused this read. Check SECONDLAYER_API_KEY."
				: "The local API refused this read. Check INSTANCE_TOKEN.",
		);
	}
	process.exit(1);
}

const RUNE_SORTS = ["number", "mints"] as const;
const RUNE_KINDS = ["etch", "mint", "transfer", "burn"] as const;

/** `--sort` for `runes`: the SDK's two orderings, anything else refused. */
export function parseRuneSort(
	value?: string,
): (typeof RUNE_SORTS)[number] | undefined {
	if (value === undefined) return undefined;
	if (!RUNE_SORTS.includes(value as (typeof RUNE_SORTS)[number])) {
		throw new Error(
			`invalid --sort "${value}"; expected one of: ${RUNE_SORTS.join(", ")}`,
		);
	}
	return value as (typeof RUNE_SORTS)[number];
}

/** `--order` for the decoded-event lists: asc (default) or desc. */
export function parseIndexOrder(value?: string): IndexOrder | undefined {
	if (value === undefined) return undefined;
	if (value !== "asc" && value !== "desc") {
		throw new Error(`invalid --order "${value}"; expected asc or desc`);
	}
	return value;
}

/** `--kind etch,burn` becomes `["rune_etch", "rune_burn"]`. */
export function parseRuneKinds(
	value?: string,
): IndexRuneEventKind[] | undefined {
	if (value === undefined) return undefined;
	return value.split(",").map((raw) => {
		const name = raw.trim();
		if (!RUNE_KINDS.includes(name as (typeof RUNE_KINDS)[number])) {
			throw new Error(
				`invalid --kind "${name}"; expected one or more of: ${RUNE_KINDS.join(", ")}`,
			);
		}
		return `rune_${name}` as IndexRuneEventKind;
	});
}

/** Exactly one of `--address` / `--outpoint` selects whose balances to read. */
export function runeBalanceSubject(o: {
	address?: string;
	outpoint?: string;
}): { address: string } | { outpoint: string } {
	if (o.address !== undefined && o.outpoint === undefined) {
		return { address: o.address };
	}
	if (o.outpoint !== undefined && o.address === undefined) {
		return { outpoint: o.outpoint };
	}
	throw new Error("pass --address or --outpoint (one of them)");
}

type ListOptions = {
	search?: string;
	sort?: string;
	rune?: string;
	address?: string;
	outpoint?: string;
	kind?: string;
	txid?: string;
	contractId?: string;
	sender?: string;
	recipient?: string;
	assetIdentifier?: string;
	functionName?: string;
	caller?: string;
	map?: string;
	varName?: string;
	txId?: string;
	eventType?: string;
	/** Alias for eventType (the Streams spelling), single value. */
	types?: string;
	type?: string;
	fromHeight?: string;
	toHeight?: string;
	cursor?: string;
	limit?: string;
	order?: string;
	fields?: string;
	json?: boolean;
};

export function parseFields(value?: string): string[] | undefined {
	if (value === undefined) return undefined;
	const fields = value
		.split(",")
		.map((f) => f.trim())
		.filter(Boolean);
	return fields.length > 0 ? fields : undefined;
}

function heightParams(o: ListOptions) {
	return {
		fromHeight: o.fromHeight ? Number.parseInt(o.fromHeight, 10) : undefined,
		toHeight: o.toHeight ? Number.parseInt(o.toHeight, 10) : undefined,
		cursor: o.cursor,
		limit: o.limit ? Number.parseInt(o.limit, 10) : undefined,
	};
}

function rangeParams(o: ListOptions) {
	return { contractId: o.contractId, ...heightParams(o) };
}

function emit(env: { next_cursor: string | null }, json?: boolean): void {
	output({
		json,
		data: env,
		human: () => {
			writeData(JSON.stringify(env, null, 2));
			if (env.next_cursor) note(`next_cursor: ${env.next_cursor}`);
		},
	});
}

function emitOne(doc: unknown, label: string, json?: boolean): void {
	if (doc == null) {
		logError(`Not found: ${label}`);
		process.exit(1);
	}
	output({
		json,
		data: doc,
		human: () => writeData(JSON.stringify(doc, null, 2)),
	});
}

export function registerIndexCommand(program: Command): void {
	const index = program
		.command("index")
		.description("Query decoded Index data (events + contract calls)");

	const rangeFlags = (cmd: Command): Command =>
		cmd
			.option("--contract-id <id>", "Filter by contract id")
			.option("--from-height <n>", "Start block height (inclusive)")
			.option("--to-height <n>", "End block height (inclusive)")
			.option("--cursor <cursor>", "Resume token from a previous next_cursor")
			.option("--limit <n>", "Rows per page")
			.option("--json", "Print the full envelope as JSON");

	const heightFlags = (cmd: Command): Command =>
		cmd
			.option("--from-height <n>", "Start block height (inclusive)")
			.option("--to-height <n>", "End block height (inclusive)")
			.option("--cursor <cursor>", "Resume token from a previous next_cursor")
			.option("--limit <n>", "Rows per page")
			.option("--json", "Print the full envelope as JSON");

	const orderFlag = (cmd: Command): Command =>
		cmd.option(
			"--order <asc|desc>",
			"asc (default) reads oldest first; desc reads newest first",
		);

	orderFlag(rangeFlags(index.command("ft-transfers")))
		.description("List decoded SIP-010 fungible-token transfers")
		.option("--sender <principal>", "Filter by sender")
		.option("--recipient <principal>", "Filter by recipient")
		.option("--asset-identifier <id>", "Filter by asset identifier")
		.option("--fields <list>", "Comma-separated fields to return")
		.action(async (o: ListOptions) => {
			try {
				emit(
					await client().ftTransfers.list({
						...rangeParams(o),
						order: parseIndexOrder(o.order),
						sender: o.sender,
						recipient: o.recipient,
						assetIdentifier: o.assetIdentifier,
						fields: parseFields(o.fields) as FtTransfersListParams["fields"],
					}),
					o.json,
				);
			} catch (err) {
				fail("list ft transfers", err);
			}
		});

	orderFlag(rangeFlags(index.command("nft-transfers")))
		.description("List decoded SIP-009 non-fungible-token transfers")
		.option("--sender <principal>", "Filter by sender")
		.option("--recipient <principal>", "Filter by recipient")
		.option("--asset-identifier <id>", "Filter by asset identifier")
		.option("--fields <list>", "Comma-separated fields to return")
		.action(async (o: ListOptions) => {
			try {
				emit(
					await client().nftTransfers.list({
						...rangeParams(o),
						order: parseIndexOrder(o.order),
						sender: o.sender,
						recipient: o.recipient,
						assetIdentifier: o.assetIdentifier,
						fields: parseFields(o.fields) as NftTransfersListParams["fields"],
					}),
					o.json,
				);
			} catch (err) {
				fail("list nft transfers", err);
			}
		});

	orderFlag(rangeFlags(index.command("events")))
		.description(
			"List events by type, already decoded. Contract state types: what changed in a contract, when, and who changed it.",
		)
		.option(
			"--event-type <type>",
			`event type (${VALID_INDEX_TYPES.join(", ")})`,
		)
		.option(
			"--types <type>",
			"alias for --event-type, ONE value (the Streams spelling)",
		)
		.option("--sender <principal>", "Filter by sender")
		.option("--recipient <principal>", "Filter by recipient")
		.option("--asset-identifier <id>", "Filter by asset identifier")
		.option("--fields <list>", "Comma-separated fields to return")
		.option(
			"--function-name <name>",
			"Filter inner calls by called function (nested_contract_call)",
		)
		.option(
			"--caller <principal>",
			"Filter inner calls by who made them (nested_contract_call)",
		)
		.option("--map <name>", "Filter map writes by map name (map_*)")
		.option("--var-name <name>", "Filter data-var writes by name (var_set)")
		.option(
			"--tx-id <txid>",
			"One transaction's rows (contract state types; reads its block when no height is given)",
		)
		.action(async (o: ListOptions) => {
			try {
				emit(
					await client().events.list({
						eventType: parseIndexEventType(o.eventType, o.types),
						...rangeParams(o),
						order: parseIndexOrder(o.order),
						sender: o.sender,
						recipient: o.recipient,
						assetIdentifier: o.assetIdentifier,
						fields: parseFields(o.fields) as EventsListParams["fields"],
						functionName: o.functionName,
						caller: o.caller,
						map: o.map,
						varName: o.varName,
						txId: o.txId,
					}),
					o.json,
				);
			} catch (err) {
				fail("list events", err);
			}
		});

	rangeFlags(index.command("contract-calls"))
		.description("List decoded contract calls (function, args, result)")
		.option("--function-name <name>", "Filter by called function")
		.option("--sender <principal>", "Filter by caller")
		.action(async (o: ListOptions) => {
			try {
				emit(
					await client().contractCalls.list({
						...rangeParams(o),
						functionName: o.functionName,
						sender: o.sender,
					}),
					o.json,
				);
			} catch (err) {
				fail("list contract calls", err);
			}
		});

	heightFlags(index.command("canonical"))
		.description("List the canonical Stacks block sequence (height + hash)")
		.action(async (o: ListOptions) => {
			try {
				emit(await client().canonical.list(heightParams(o)), o.json);
			} catch (err) {
				fail("list canonical blocks", err);
			}
		});

	const blocks = heightFlags(index.command("blocks"))
		.description("List decoded blocks (run `blocks get <ref>` for one block)")
		.action(async (o: ListOptions) => {
			try {
				emit(await client().blocks.list(heightParams(o)), o.json);
			} catch (err) {
				fail("list blocks", err);
			}
		});

	blocks
		.command("get <ref>")
		.description("Get a single block by height or block hash")
		.option("--json", "Print as JSON")
		.action(async (ref: string, o: ListOptions) => {
			try {
				const block = await client().blocks.get(
					/^\d+$/.test(ref) ? Number.parseInt(ref, 10) : ref,
				);
				emitOne(block, `block ${ref}`, o.json);
			} catch (err) {
				fail("get block", err);
			}
		});

	const transactions = rangeFlags(index.command("transactions"))
		.description(
			"List decoded transactions (run `transactions get <txId>` for one)",
		)
		.option("--type <type>", "Filter by transaction type")
		.option("--sender <principal>", "Filter by sender")
		.action(async (o: ListOptions) => {
			try {
				emit(
					await client().transactions.list({
						...rangeParams(o),
						type: o.type,
						sender: o.sender,
					}),
					o.json,
				);
			} catch (err) {
				fail("list transactions", err);
			}
		});

	transactions
		.command("get <txId>")
		.description("Get a single transaction by tx_id")
		.option("--json", "Print as JSON")
		.action(async (txId: string, o: ListOptions) => {
			try {
				emitOne(await client().transactions.get(txId), `tx ${txId}`, o.json);
			} catch (err) {
				fail("get transaction", err);
			}
		});

	const mempool = index
		.command("mempool")
		.description(
			"List pending mempool transactions (run `mempool get <txId>` for one)",
		)
		.option("--contract-id <id>", "Filter to pending calls to a contract")
		.option("--function-name <name>", "Filter to pending calls to a function")
		.option("--sender <principal>", "Filter by sender")
		.option("--type <type>", "Filter by transaction type")
		.option("--cursor <cursor>", "Resume token from a previous next_cursor")
		.option("--limit <n>", "Rows per page")
		.option("--json", "Print the full envelope as JSON")
		.action(async (o: ListOptions) => {
			try {
				emit(
					await client().mempool.list({
						contractId: o.contractId,
						functionName: o.functionName,
						sender: o.sender,
						type: o.type,
						cursor: o.cursor,
						limit: o.limit ? Number.parseInt(o.limit, 10) : undefined,
					}),
					o.json,
				);
			} catch (err) {
				fail("list mempool", err);
			}
		});

	mempool
		.command("get <txId>")
		.description("Get a single pending transaction by tx_id (404 once mined)")
		.option("--json", "Print as JSON")
		.action(async (txId: string, o: ListOptions) => {
			try {
				emitOne(await client().mempool.get(txId), `pending tx ${txId}`, o.json);
			} catch (err) {
				fail("get mempool tx", err);
			}
		});

	// `runes` and its subcommands share --cursor/--limit/--json; Commander hands
	// a flag placed after the subcommand to the parent, so subcommands read
	// optsWithGlobals() instead of their own options.
	const runes = index
		.command("runes")
		.description("List etched runes (Bitcoin; run `runes get <rune>` for one)")
		.option("--search <prefix>", "Name prefix, spacers and case ignored")
		.option("--sort <order>", "number (etch order) or mints (busiest first)")
		.option("--cursor <cursor>", "Resume token from a previous next_cursor")
		.option("--limit <n>", "Rows per page")
		.option("--json", "Print the full envelope as JSON")
		.action(async (o: ListOptions) => {
			try {
				emit(
					await client().runes.list({
						search: o.search,
						sort: parseRuneSort(o.sort),
						cursor: o.cursor,
						limit: o.limit ? Number.parseInt(o.limit, 10) : undefined,
					}),
					o.json,
				);
			} catch (err) {
				fail("list runes", err);
			}
		});

	runes
		.command("get <rune>")
		.description("Get one rune by id (840000:3) or name, any spacing or case")
		.option("--json", "Print as JSON")
		.action(async (rune: string, _o: ListOptions, cmd: Command) => {
			const o = cmd.optsWithGlobals<ListOptions>();
			try {
				emitOne(await client().runes.get(rune), `rune ${rune}`, o.json);
			} catch (err) {
				fail("get rune", err);
			}
		});

	runes
		.command("balances")
		.description("Current rune balances by address or outpoint (Bitcoin)")
		.option("--address <address>", "Bitcoin address")
		.option("--outpoint <txid:vout>", "Unspent output")
		.option("--rune <ref>", "Narrow to one rune (id or name)")
		.option("--cursor <cursor>", "Resume token from a previous next_cursor")
		.option("--limit <n>", "Rows per page")
		.option("--json", "Print the full envelope as JSON")
		.action(async (_o: ListOptions, cmd: Command) => {
			const o = cmd.optsWithGlobals<ListOptions>();
			try {
				emit(
					await client().runes.balances({
						...runeBalanceSubject(o),
						rune: o.rune,
						cursor: o.cursor,
						limit: o.limit ? Number.parseInt(o.limit, 10) : undefined,
					}),
					o.json,
				);
			} catch (err) {
				fail("list rune balances", err);
			}
		});

	runes
		.command("activity")
		.description("List rune etches, mints, transfers and burns (Bitcoin)")
		.option("--rune <ref>", "Filter by rune (id or name)")
		.option("--address <address>", "Filter by Bitcoin address")
		.option("--kind <kinds>", `Comma list of ${RUNE_KINDS.join(", ")}`)
		.option("--txid <txid>", "Filter by Bitcoin transaction id")
		.option("--from-height <n>", "Start Bitcoin block height (inclusive)")
		.option("--to-height <n>", "End Bitcoin block height (inclusive)")
		.option("--cursor <cursor>", "Resume token from a previous next_cursor")
		.option("--limit <n>", "Rows per page")
		.option("--json", "Print the full envelope as JSON")
		.action(async (_o: ListOptions, cmd: Command) => {
			const o = cmd.optsWithGlobals<ListOptions>();
			try {
				emit(
					await client().runes.activity.list({
						...heightParams(o),
						rune: o.rune,
						address: o.address,
						kind: parseRuneKinds(o.kind),
						txid: o.txid,
					}),
					o.json,
				);
			} catch (err) {
				fail("list rune activity", err);
			}
		});
}

/** Options for {@link runIndexCodegen}. */
export interface IndexCodegenOptions {
	target?: string;
	schema?: string;
	tables?: string;
	env?: string;
	output?: string;
}

/** Typed-schema codegen for the Index domain tables, behind `secondlayer codegen index`. */
export async function runIndexCodegen(o: IndexCodegenOptions): Promise<void> {
	try {
		const target = o.target ?? "kysely";
		if (
			target !== "prisma" &&
			target !== "kysely" &&
			target !== "drizzle" &&
			target !== "json-schema"
		) {
			logError(
				`Unsupported --target "${target}" (supported: prisma, kysely, drizzle, json-schema).`,
			);
			process.exit(1);
		}
		const { generateIndexSchema } = await import("@secondlayer/subgraphs");
		const tables = o.tables
			? o.tables
					.split(",")
					.map((t) => t.trim())
					.filter(Boolean)
			: undefined;
		const out = generateIndexSchema(target, {
			schemaName: o.schema,
			tables,
			datasourceEnv: o.env,
		});
		if (o.output) {
			await writeTextFile(resolve(o.output), out);
			success(`Wrote ${target} Index schema to ${o.output}`);
		} else {
			process.stdout.write(out);
		}
	} catch (err) {
		logError(`Failed to generate Index schema: ${err}`);
		process.exit(1);
	}
}
