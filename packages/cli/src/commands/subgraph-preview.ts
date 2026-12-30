import { existsSync } from "node:fs";
import { relative, resolve } from "node:path";
import { Index, resolveBaseUrl } from "@secondlayer/sdk";
import {
	type EventTrace,
	type FetchEventsSource,
	SourceReadError,
	type SubgraphTestResult,
	type TestIndexClient,
	runSubgraphTest as applySubgraphTest,
	fetchSubgraphTestEvents,
} from "@secondlayer/subgraphs/testing";
import {
	error,
	info,
	output,
	printError,
	success,
	warn,
} from "../lib/output.ts";
import { indexReadFailure } from "./subgraph-test.ts";

/** Format one event's IN/OUT lines (exported for unit tests). */
export function formatEventTrace(t: EventTrace): string[] {
	const block =
		t.blockHeight !== undefined ? `block ${t.blockHeight}` : "block ?";
	const tx = t.txId !== undefined ? `tx ${t.txId}` : "tx ?";
	const lines = [`${block}  ${tx}  source=${t.source}`];
	lines.push(`  IN   { ${t.inKeys.length > 0 ? t.inKeys.join(", ") : ""} }`);
	if (t.outs.length === 0) {
		lines.push("  OUT  (no write)");
	} else {
		for (const o of t.outs) {
			const opPrefix = o.op && o.op !== "insert" ? `${o.op} ` : "";
			lines.push(
				`  OUT  ${opPrefix}${o.table} ← { ${o.keys.length > 0 ? o.keys.join(", ") : ""} }`,
			);
		}
	}
	return lines;
}

/** Render the full preview report. */
export function formatPreviewReport(result: SubgraphTestResult): string[] {
	const lines: string[] = [];
	for (const t of result.traces ?? []) {
		lines.push(...formatEventTrace(t));
	}
	if (result.unusedInKeys && result.unusedInKeys.length > 0) {
		lines.push(
			`warn: fields present in every IN and never in any OUT: ${result.unusedInKeys.join(", ")}`,
		);
	}
	return lines;
}

export interface SubgraphPreviewOptions {
	from?: string;
	to?: string;
	sample?: string;
	json?: boolean;
}

export async function runSubgraphPreview(
	file: string,
	options: SubgraphPreviewOptions,
): Promise<void> {
	const absPath = resolve(file);
	if (!existsSync(absPath)) {
		error(`File not found: ${absPath}`);
		process.exit(1);
	}
	if (!options.from) {
		error("--from <height> is required (Index reads are metered).");
		process.exit(1);
	}

	const fromHeight = Number(options.from);
	const toHeight = options.to ? Number(options.to) : fromHeight + 100;
	if (!Number.isInteger(fromHeight) || !Number.isInteger(toHeight)) {
		error("--from/--to must be integers.");
		process.exit(1);
	}
	const sample = options.sample ? Number(options.sample) : 10;
	if (!Number.isInteger(sample) || sample < 1) {
		error("--sample must be a positive integer.");
		process.exit(1);
	}

	const { readFile } = await import("node:fs/promises");
	const { loadSubgraphDefinition } = await import("./subgraphs.ts");
	const { withDerivedAbis } = await import("../lib/derive-abi.ts");

	const { source } = await withDerivedAbis(await readFile(absPath, "utf8"));
	const { mod, bundled } = await loadSubgraphDefinition(
		source,
		relative(process.cwd(), absPath),
	);
	const sources = (bundled.sources ?? {}) as unknown as Record<
		string,
		FetchEventsSource
	>;

	const def = mod.default ?? mod;
	if (!def?.schema) {
		error(
			"File must default-export a defineSubgraph() definition with schema.",
		);
		process.exit(1);
	}
	const handlers = (def.handlers ?? {}) as Record<string, unknown>;

	let fetched: Awaited<ReturnType<typeof fetchSubgraphTestEvents>>;
	try {
		fetched = await fetchSubgraphTestEvents({
			index: new Index() as unknown as TestIndexClient,
			sources,
			fromHeight,
			toHeight,
			limit: sample,
			onFetch: (name, label) =>
				info(`Fetching ${name} (${label}, sample ${sample})…`),
		});
	} catch (err) {
		if (!(err instanceof SourceReadError)) throw err;
		const failure = indexReadFailure(err.cause, {
			source: err.source,
			fromHeight,
			toHeight,
			apiUrl: resolveBaseUrl(),
			file,
		});
		printError(failure.message, { hint: failure.hint });
		process.exit(1);
	}
	for (const skip of fetched.skipped) warn(skip.reason);

	if (fetched.sourcesTested === 0) {
		error(
			"No sources were tested — every source is unreadable from Index (e.g. contract_deploy has no list endpoint).",
		);
		process.exit(1);
	}

	const events = Object.fromEntries(
		Object.entries(fetched.events).map(([name, rows]) => [
			name,
			rows.slice(0, sample),
		]),
	);

	const result = await applySubgraphTest({
		schema: def.schema as Parameters<typeof applySubgraphTest>[0]["schema"],
		handlers,
		sources: sources as Parameters<typeof applySubgraphTest>[0]["sources"],
		events,
		trace: true,
	});

	const failed = result.code !== "NO_EVENTS" && !result.ok;
	output({
		json: options.json,
		data: { ...result, range: `blocks ${fromHeight}–${toHeight}` },
		human: () => {
			info("");
			for (const line of formatPreviewReport(result)) {
				if (line.startsWith("warn:")) warn(line.slice("warn: ".length));
				else info(line);
			}
			info("");
			for (const e of result.errors ?? []) {
				error(
					`handler ${e.source} threw at block ${e.blockHeight} (${e.txId}): ${e.error}`,
				);
			}
			if (result.code === "NO_EVENTS") {
				warn(
					result.hint ??
						`No events matched these sources in blocks ${fromHeight}–${toHeight}.`,
				);
			} else if (failed) {
				error(
					result.hint ??
						"At least one matched event wrote 0 rows — empty mapping.",
				);
			} else {
				success(
					`${result.matched} event${result.matched === 1 ? "" : "s"} → ${result.written} row${result.written === 1 ? "" : "s"} (preview sample)`,
				);
			}
		},
	});
	if (failed) process.exit(1);
}
