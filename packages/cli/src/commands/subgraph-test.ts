import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { Index, resolveBaseUrl } from "@secondlayer/sdk";
import type { IndexContractCall, IndexEvent } from "@secondlayer/sdk";
import type { AbiContract } from "@secondlayer/stacks/clarity";
import {
	type FetchEventsSource,
	SourceReadError,
	type TestIndexClient,
	runSubgraphTest as applySubgraphTest,
	fetchSubgraphTestEvents,
	toContractCallPayload,
	toHandlerPayload,
} from "@secondlayer/subgraphs/testing";
import { deriveVerification } from "@secondlayer/subgraphs/verification";
import { isMerchantUrl } from "../lib/api-url.ts";
import {
	error,
	info,
	output,
	printError,
	success,
	warn,
} from "../lib/output.ts";
import { resolveDataPlaneKey } from "../lib/resolve-auth.ts";

export { toContractCallPayload, toHandlerPayload };

/**
 * The verb is `test`, not `replay`: `replay` already means "re-deliver
 * historical rows to a webhook" in two places in this CLI
 * (`secondlayer webhooks replay`, `@secondlayer/subgraphs/runtime/replay`), and
 * overloading it would be a third meaning for the same word.
 *
 * Reads are metered, so a range is REQUIRED and results are recorded to a
 * cassette. The cassette is keyed by the source filters and the decoder
 * version — change either and it is discarded rather than silently passing
 * against data the subgraph would no longer request.
 */

const CASSETTE_DIR = "cassettes";
/** Bump when the decoded row shape changes; invalidates every cassette. */
export const DECODER_VERSION = 1;

interface Cassette {
	decoderVersion: number;
	filterHash: string;
	subgraph: string;
	fromHeight: number;
	toHeight: number;
	recordedAt: string;
	abis?: Record<string, unknown>;
	/** Events per source name, in chain order. */
	events: Record<string, CassetteRow[]>;
}

type CassetteRow = IndexEvent | IndexContractCall;

export function filterHashOf(sources: Record<string, unknown>): string {
	const stable = JSON.stringify(
		Object.fromEntries(
			Object.entries(sources).sort(([a], [b]) => a.localeCompare(b)),
		),
		(_k, v) => (typeof v === "bigint" ? `${v}n` : v),
	);
	return createHash("sha256").update(stable).digest("hex").slice(0, 16);
}

function cassettePath(name: string, dir = CASSETTE_DIR): string {
	return resolve(dir, `${name}.json`);
}

/** Exported (with `dir`) as a test seam — cassette invalidation is the whole
 *  reason the cassette is safe to trust, and it had no coverage. */
export function loadCassette(
	name: string,
	filterHash: string,
	dir = CASSETTE_DIR,
): Cassette | { stale: string } | null {
	const path = cassettePath(name, dir);
	if (!existsSync(path)) return null;
	let parsed: Cassette;
	try {
		parsed = JSON.parse(readFileSync(path, "utf8")) as Cassette;
	} catch {
		return { stale: "unreadable" };
	}
	if (parsed.decoderVersion !== DECODER_VERSION) {
		return { stale: `recorded by decoder v${parsed.decoderVersion}` };
	}
	if (parsed.filterHash !== filterHash) {
		// The critical check: passing against events the subgraph would no
		// longer request is worse than no cassette at all.
		return { stale: "sources changed since it was recorded" };
	}
	return parsed;
}

export function peekCassetteAbis(
	name: string,
	dir = CASSETTE_DIR,
): Record<string, AbiContract> | undefined {
	const path = cassettePath(name, dir);
	if (!existsSync(path)) return undefined;
	try {
		const parsed = JSON.parse(readFileSync(path, "utf8")) as Partial<Cassette>;
		if (
			parsed?.abis &&
			typeof parsed.abis === "object" &&
			!Array.isArray(parsed.abis)
		) {
			return parsed.abis as Record<string, AbiContract>;
		}
	} catch {}
	return undefined;
}

export async function deriveOfflineAbis(
	raw: string,
	dir = CASSETTE_DIR,
): Promise<{
	source: string;
	byContract: Record<string, AbiContract>;
}> {
	const { extractSubgraphDefinition } = await import(
		"@secondlayer/subgraphs/bundler"
	);
	const { withDerivedAbis } = await import("../lib/derive-abi.ts");
	let name: string;
	try {
		const extracted = extractSubgraphDefinition(raw).name;
		if (typeof extracted !== "string" || extracted.length === 0) {
			return { source: raw, byContract: {} };
		}
		name = extracted;
	} catch {
		return { source: raw, byContract: {} };
	}
	const cachedAbis = peekCassetteAbis(name, dir);
	if (!cachedAbis || Object.keys(cachedAbis).length === 0) {
		return { source: raw, byContract: {} };
	}
	const { source, byContract } = await withDerivedAbis(raw, {
		async getContractInfo(contractId: string): Promise<AbiContract> {
			const abi = cachedAbis[contractId];
			if (!abi) {
				throw new Error(
					`No cached ABI for ${contractId} in cassette "${name}". Re-record online first.`,
				);
			}
			return abi;
		},
	});
	return { source, byContract };
}

/** Where the metered reads this command makes actually go. Resolved through
 *  the SDK's own resolver so the message can never name a different endpoint
 *  than the one that was called. */
function indexApiUrl(): string {
	return resolveBaseUrl();
}

export interface IndexReadContext {
	/** Subgraph source whose fetch failed. */
	source: string;
	fromHeight: number;
	toHeight: number;
	apiUrl: string;
	/** The subgraph file under test, so the next command is copy-pasteable. */
	file: string;
}

export interface IndexReadFailure {
	message: string;
	hint?: string;
}

/**
 * Map a failed Index read onto a message that names the read, the endpoint, and
 * a next command. Exported because the diagnosis is the product here: this
 * command previously printed the SDK's stack trace and blamed credentials for
 * failures that had nothing to do with them.
 */
export function indexReadFailure(
	err: unknown,
	ctx: IndexReadContext,
): IndexReadFailure {
	const e = err as {
		status?: number;
		body?: { details?: unknown };
		message?: string;
	};
	const status = typeof e?.status === "number" ? e.status : undefined;
	const range = `blocks ${ctx.fromHeight}–${ctx.toHeight}`;
	const where = `reading source "${ctx.source}" (${range}) from ${ctx.apiUrl}`;
	const offlineHint = `Replay a recorded cassette instead of reading: secondlayer subgraphs test ${ctx.file} --offline`;

	const hosted = isMerchantUrl(ctx.apiUrl);
	const credentialName = hosted ? "SECONDLAYER_API_KEY" : "INSTANCE_TOKEN";

	if (status === 402) {
		const details = e.body?.details as
			| { oldest_seekable_height?: number }
			| undefined;
		const remedy = hosted
			? "Index reads are metered against your monthly allowance and credits. Top up at https://www.secondlayer.tools/account/credits."
			: `Set ${credentialName} to read older history.`;
		return {
			message: `Index read refused (HTTP 402) while ${where}.`,
			hint: details?.oldest_seekable_height
				? `Try --from ${details.oldest_seekable_height}. ${remedy}`
				: remedy,
		};
	}

	if (status === 401 || status === 403) {
		const credential = resolveDataPlaneKey()
			? `${credentialName} is set in this shell`
			: `no ${credentialName} is set in this shell`;
		return {
			message: `Index read rejected (HTTP ${status}) while ${where}.`,
			hint: `${credential}. This read uses the same SECONDLAYER_API_URL + ${credentialName} pair as \`secondlayer subgraphs deploy\` — confirm both point at the instance you deployed to (\`secondlayer status\`), then retry. ${offlineHint}`,
		};
	}

	if (status === 404) {
		return {
			message: `Index read returned 404 while ${where}.`,
			hint: `${ctx.apiUrl} answered but serves no /v1/index/events — check SECONDLAYER_API_URL points at a Secondlayer instance, not a Stacks node.`,
		};
	}

	if (status === 429) {
		return {
			message: `Rate limited while ${where}.`,
			hint: `Wait a moment and retry, or narrow the range with --to. ${offlineHint}`,
		};
	}

	if (status !== undefined && status >= 500) {
		return {
			message: `Index read failed with HTTP ${status} while ${where}.`,
			hint: `The instance is reachable but erroring — check it with \`secondlayer status\`, then retry. ${offlineHint}`,
		};
	}

	const detail = err instanceof Error ? err.message : String(err);
	return {
		message: `Index read failed while ${where}: ${detail}`,
		hint: `Confirm the instance is up and reachable: secondlayer status. ${offlineHint}`,
	};
}

export interface SubgraphTestOptions {
	from?: string;
	to?: string;
	record?: boolean;
	offline?: boolean;
	limit?: string;
	recent?: string;
	json?: boolean;
}

function parsePositiveInt(flag: string, value: string): number {
	const n = Number(value);
	if (!Number.isInteger(n) || n < 1) {
		error(`${flag} must be a positive integer.`);
		process.exit(1);
	}
	return n;
}

export async function runSubgraphTest(
	file: string,
	options: SubgraphTestOptions,
): Promise<void> {
	const absPath = resolve(file);
	if (!existsSync(absPath)) {
		error(`File not found: ${absPath}`);
		process.exit(1);
	}

	const recent = options.recent
		? parsePositiveInt("--recent", options.recent)
		: undefined;

	const { readFile } = await import("node:fs/promises");
	const { loadSubgraphDefinition } = await import("./subgraphs.ts");
	const { withDerivedAbis } = await import("../lib/derive-abi.ts");
	const { syncAbiTypes } = await import("../lib/abi-types.ts");

	const raw = await readFile(absPath, "utf8");
	const { source, byContract } = options.offline
		? await deriveOfflineAbis(raw)
		: await withDerivedAbis(raw);
	await syncAbiTypes(absPath, byContract);
	const { mod, bundled } = await loadSubgraphDefinition(
		source,
		relative(process.cwd(), absPath),
	);
	const sources = (bundled.sources ?? {}) as unknown as Record<
		string,
		FetchEventsSource
	>;
	const filterHash = filterHashOf(sources);

	const def = mod.default ?? mod;
	if (!def?.handlers || !def.schema) {
		error(
			"File must default-export a defineSubgraph() definition with handlers and schema.",
		);
		process.exit(1);
	}
	const determinism = deriveVerification(
		{ sources: bundled.sources as never, backfillMode: def.backfillMode },
		bundled.findings,
	);

	const cached = recent ? null : loadCassette(bundled.name, filterHash);
	if (cached && "stale" in cached) {
		warn(`Cassette discarded (${cached.stale}) — re-recording.`);
	}
	const usable = cached && !("stale" in cached) ? cached : null;

	let events: Record<string, CassetteRow[]>;
	let fromHeight: number | undefined;
	let toHeight: number | undefined;

	if (usable && options.offline !== false && !options.from) {
		info(
			`Replaying cassette: blocks ${usable.fromHeight}–${usable.toHeight}, recorded ${usable.recordedAt}`,
		);
		events = usable.events;
		fromHeight = usable.fromHeight;
		toHeight = usable.toHeight;
	} else {
		if (options.offline) {
			error(
				"No usable cassette for --offline. Record one first: secondlayer subgraphs test <file> --from <h> --to <h>",
			);
			process.exit(1);
		}
		if (!recent) {
			if (!options.from) {
				error(
					"--from <height> or --recent <n> is required for the first run (Index reads are metered). Later runs replay the cassette.",
				);
				process.exit(1);
			}
			fromHeight = Number(options.from);
			toHeight = options.to ? Number(options.to) : fromHeight + 100;
			if (!Number.isInteger(fromHeight) || !Number.isInteger(toHeight)) {
				error("--from/--to must be integers.");
				process.exit(1);
			}
		}
		const limit = options.limit ? Number(options.limit) : 500;

		let fetched: Awaited<ReturnType<typeof fetchSubgraphTestEvents>>;
		try {
			fetched = await fetchSubgraphTestEvents({
				index: new Index() as unknown as TestIndexClient,
				sources,
				fromHeight,
				toHeight,
				limit,
				recent,
				onFetch: (name, label) => info(`Fetching ${name} (${label})…`),
			});
		} catch (err) {
			if (!(err instanceof SourceReadError)) throw err;
			const failure = indexReadFailure(err.cause, {
				source: err.source,
				fromHeight: fromHeight ?? 0,
				toHeight: toHeight ?? 0,
				apiUrl: indexApiUrl(),
				file,
			});
			printError(failure.message, { hint: failure.hint });
			process.exit(1);
		}
		for (const skip of fetched.skipped) warn(skip.reason);
		events = fetched.events as Record<string, CassetteRow[]>;

		if (fetched.sourcesTested === 0) {
			error(
				"No sources were tested — every source is unreadable from Index (e.g. contract_deploy has no list endpoint).",
			);
			process.exit(1);
		}

		if (
			options.record !== false &&
			fromHeight !== undefined &&
			toHeight !== undefined
		) {
			const cassette: Cassette = {
				decoderVersion: DECODER_VERSION,
				filterHash,
				subgraph: bundled.name,
				fromHeight,
				toHeight,
				recordedAt: new Date().toISOString(),
				...(Object.keys(byContract).length > 0 ? { abis: byContract } : {}),
				events,
			};
			const path = cassettePath(bundled.name);
			mkdirSync(dirname(path), { recursive: true });
			writeFileSync(
				path,
				`${JSON.stringify(cassette, (_k, v) => (typeof v === "bigint" ? `${v}n` : v), 2)}\n`,
			);
			info(`Recorded cassette → ${path}`);
		}
	}

	for (const name of Object.keys(events)) {
		if (typeof (def.handlers as Record<string, unknown>)[name] !== "function") {
			warn(`source "${name}": no handler — skipped.`);
		}
	}

	const result = await applySubgraphTest({
		schema: def.schema as Parameters<typeof applySubgraphTest>[0]["schema"],
		handlers: def.handlers as Record<string, unknown>,
		sources,
		events: events as Parameters<typeof applySubgraphTest>[0]["events"],
	});

	const range =
		fromHeight !== undefined && toHeight !== undefined
			? `blocks ${fromHeight}–${toHeight}`
			: `newest ${recent} rows per source`;
	const failed = result.code !== "NO_EVENTS" && !result.ok;

	output({
		json: options.json,
		data: { ...result, range, determinism },
		human: () => {
			info("");
			for (const table of result.tables) {
				info(
					`  ${table.name.padEnd(24)} ${String(table.rows).padStart(6)} rows`,
				);
				const sample = table.sampleRow;
				if (sample) {
					const preview = Object.entries(sample)
						.filter(([k]) => !k.startsWith("_"))
						.slice(0, 4)
						.map(([k, v]) => `${k}=${String(v).slice(0, 24)}`)
						.join("  ");
					info(`  ${"".padEnd(24)} ${preview}`);
				}
			}
			info("");
			for (const e of result.errors ?? []) {
				error(
					`handler ${e.source} threw at block ${e.blockHeight} (${e.txId}): ${e.error}`,
				);
			}
			if (determinism.reasons.length > 0) {
				warn(
					`Verification ${determinism.level}: ${determinism.reasons.join("; ")}`,
				);
			}
			if (result.code === "NO_EVENTS") {
				warn(
					result.hint ??
						`No events matched these sources in ${range}. Widen the range or check the source filters.`,
				);
			} else if (failed) {
				error(
					result.hint ??
						`${result.matched} event${result.matched === 1 ? "" : "s"} applied, but NO rows were written — the shape of the field-mapping bug that shipped a 0-row subgraph. Check your handler's field names against the payload.`,
				);
			} else {
				success(
					`${result.matched} event${result.matched === 1 ? "" : "s"} → ${result.written} row${result.written === 1 ? "" : "s"} across ${result.tables.length} table${result.tables.length === 1 ? "" : "s"} (${range})`,
				);
			}
		},
	});
	if (failed) process.exit(1);
}
