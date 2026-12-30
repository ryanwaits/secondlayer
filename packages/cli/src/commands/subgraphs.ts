import { spawn } from "node:child_process";
import {
	existsSync,
	mkdirSync,
	readFileSync,
	watch,
	writeFileSync,
} from "node:fs";
import { basename, dirname, extname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type {
	SubgraphDetail,
	SubgraphVerification,
} from "@secondlayer/shared/schemas";
import { TRAIT_STANDARDS } from "@secondlayer/stacks/clarity";
import type {
	PrintSourceSelector,
	SubgraphDefinition,
} from "@secondlayer/subgraphs";
import type {
	RepairModeEvidence,
	SubgraphBundleResult,
} from "@secondlayer/subgraphs/bundler";
import {
	generatePrintPayloadTypes,
	generatePrintSchemaSubgraph,
	generateTraitSubgraph,
} from "@secondlayer/subgraphs/scaffold";
import {
	type HandlerFinding,
	deriveVerification,
	isDeterminismViolation,
} from "@secondlayer/subgraphs/verification";
import type { Command } from "commander";
import { generateSubgraphScaffold } from "../generators/subgraph-scaffold.ts";
import { generateSubgraphConsumer } from "../generators/subgraphs.ts";
import {
	backfillSubgraphApi,
	deleteSubgraphApi,
	deploySubgraphApi,
	getContractPrintSchema,
	getSubgraphAgentSchema,
	getSubgraphApi,
	getSubgraphGaps,
	getSubgraphMarkdown,
	getSubgraphOpenApi,
	getSubgraphOperationApi,
	getSubgraphSourceApi,
	handleApiError,
	listSubgraphOperationsApi,
	listSubgraphsApi,
	querySubgraphTableCount,
	querySubgraphTableRows,
	reindexSubgraphApi,
	stopSubgraphApi,
	withErrorHandling,
} from "../lib/api-client.ts";
import type {
	SubgraphOperationStatus,
	SubgraphQueryParams,
} from "../lib/api-client.ts";
import { createCoalescedRunner } from "../lib/coalesced-runner.ts";
import { withDerivedAbis } from "../lib/derive-abi.ts";
import {
	scaffoldStartBlock,
	withStartBlock,
} from "../lib/scaffold-start-block.ts";
type SubgraphSpecFormat = "openapi" | "agent" | "markdown";
import { loadConfig, requireLocalNetwork } from "../lib/config.ts";
import { parseQueryFilters } from "../lib/filter-params.ts";
import { writeTextFile } from "../lib/fs.ts";
import {
	inspectSourceGitState,
	uncommittedSourceWarning,
} from "../lib/git-status.ts";
import {
	mergeAbiContractIntoFile,
	mergePrintSchemaIntoFile,
} from "../lib/merge-print-subgraph.ts";
import {
	confirmDestructive,
	dim,
	error,
	formatKeyValue,
	formatTable,
	green,
	info,
	output,
	red,
	success,
	warn,
	writeData,
	yellow,
} from "../lib/output.ts";
import {
	assertInstanceOrAccountKey,
	isMerchantUrl,
	resolveApiUrl,
	resolveHostedAuth,
} from "../lib/resolve-auth.ts";
import { parseApiResponse } from "../parsers/clarity.ts";
import { generateSubgraphStarter } from "../templates/subgraph.ts";
import { StacksApiClient } from "../utils/api.ts";
import { formatCode } from "../utils/format.ts";
import { inferNetwork } from "../utils/network.ts";

export type WatchVerdict =
	| { kind: "running" }
	| { kind: "synced" }
	| { kind: "stopped"; message: string };

/**
 * What `status --watch` does with a snapshot. `error` and a billing pause
 * never resolve on their own, so they end the watch with the reason instead
 * of polling forever.
 */
export function watchVerdict(subgraph: {
	status: string;
	sync?: { status: string } | null;
	health: {
		lastError?: string | null;
		billingPausedCode?: string | null;
	};
}): WatchVerdict {
	if (subgraph.health.billingPausedCode) {
		return {
			kind: "stopped",
			message: `Subgraph is paused: ${subgraph.health.billingPausedCode.replace(/_/g, " ")}. Fix billing, then re-run.`,
		};
	}
	if (subgraph.status === "error" || subgraph.sync?.status === "error") {
		return {
			kind: "stopped",
			message: `Subgraph is in error: ${subgraph.health.lastError ?? "no error recorded"}`,
		};
	}
	return subgraph.sync?.status === "synced"
		? { kind: "synced" }
		: { kind: "running" };
}

const WATCH_TRANSIENT_FAILURE_LIMIT = 3;

/** Bundle a subgraph source through the same stubbed build the remote deploy
 *  uploads, then evaluate it. The bundle inlines a stub for
 *  `@secondlayer/subgraphs`, so the user's project doesn't need the SDK
 *  installed; a `data:` URL works under both node and bun and leaves nothing
 *  on disk. Returns the bundle too, so deploy reuses it instead of bundling
 *  the same source twice. */
export async function loadSubgraphDefinition(
	source: string,
	fileName: string,
): Promise<{
	mod: { default?: SubgraphDefinition } & SubgraphDefinition;
	bundled: SubgraphBundleResult;
}> {
	const { bundleSubgraphCode } = await import("@secondlayer/subgraphs/bundler");
	const bundled = await bundleSubgraphCode(source, { fileName });
	const url = `data:text/javascript;base64,${Buffer.from(bundled.handlerCode, "utf8").toString("base64")}`;
	return { mod: await import(url), bundled };
}

type PackageManager = "bun" | "pnpm" | "yarn" | "npm";

const PACKAGE_MANAGER_LOCKFILES: ReadonlyArray<[string, PackageManager]> = [
	["bun.lock", "bun"],
	["bun.lockb", "bun"],
	["pnpm-lock.yaml", "pnpm"],
	["yarn.lock", "yarn"],
	["package-lock.json", "npm"],
];

const PACKAGE_MANAGER_COMMANDS: Record<
	PackageManager,
	{ exec: string[]; install: string[]; addDev: string }
> = {
	bun: { exec: ["bunx"], install: ["bun", "install"], addDev: "bun add -d" },
	pnpm: {
		exec: ["pnpm", "exec"],
		install: ["pnpm", "install"],
		addDev: "pnpm add -D",
	},
	yarn: { exec: ["yarn"], install: ["yarn", "install"], addDev: "yarn add -D" },
	npm: { exec: ["npx"], install: ["npm", "install"], addDev: "npm install -D" },
};

/** The project's package manager: its lockfile, else the runtime running the CLI. */
export function detectPackageManager(
	dir: string,
	runtimeIsBun = Boolean(process.versions.bun),
): PackageManager {
	for (const [lockfile, manager] of PACKAGE_MANAGER_LOCKFILES) {
		if (existsSync(join(dir, lockfile))) return manager;
	}
	return runtimeIsBun ? "bun" : "npm";
}

export function findNearestTsconfig(startDir: string): string | null {
	let dir = resolve(startDir);
	while (true) {
		const candidate = join(dir, "tsconfig.json");
		if (existsSync(candidate)) return candidate;
		const parent = dirname(dir);
		if (parent === dir) return null;
		dir = parent;
	}
}

export function buildTypecheckArgs(absPath: string): string[] {
	const tsconfig = findNearestTsconfig(dirname(absPath));
	if (tsconfig) return ["tsc", "--noEmit", "-p", tsconfig];
	return ["tsc", "--noEmit", "--allowJs", "--target", "es2022", absPath];
}

async function typecheckHandler(absPath: string): Promise<void> {
	const tsconfig = findNearestTsconfig(dirname(absPath));
	const managerDir = tsconfig ? dirname(tsconfig) : dirname(absPath);
	const manager = PACKAGE_MANAGER_COMMANDS[detectPackageManager(managerDir)];
	const tscArgs = buildTypecheckArgs(absPath);
	await new Promise<void>((res, rej) => {
		const [command = "npx", ...execArgs] = manager.exec;
		const child = spawn(command, [...execArgs, ...tscArgs], {
			stdio: "inherit",
		});
		child.on("error", (err) =>
			rej(
				new Error(
					`Failed to run tsc — install typescript (\`${manager.addDev} typescript\`) or drop --strict. (${err.message})`,
				),
			),
		);
		child.on("exit", (code) => {
			if (code === 0) res();
			else rej(new Error(`Type-check failed (tsc exit ${code})`));
		});
	});
}

const NON_REPLAYABLE_CTX_PATTERNS = [
	/\bctx\s*\??\.\s*(?:update|increment|findOne|findMany)\b/,
	/\bctx\s*\[\s*(['"`])(?:update|increment|findOne|findMany)\1\s*\]/,
	/\{[^{}]*\b(?:update|increment|findOne|findMany)\b[^{}]*\}\s*=\s*ctx\b/,
];

const CROSS_BLOCK_READ_PATTERNS = [
	/\bctx\s*\??\.\s*(?:findOne|findMany)\b/,
	/\bctx\s*\[\s*(['"`])(?:findOne|findMany)\1\s*\]/,
	/\{[^{}]*\b(?:findOne|findMany)\b[^{}]*\}\s*=\s*ctx\b/,
];

export const TIP_FIRST_NON_REPLAYABLE_MESSAGE =
	"TIP_FIRST_NON_REPLAYABLE_HANDLER: Tip-first (backfillMode: concurrent) requires replay-safe handlers: ctx.update / ctx.increment apply deltas and findOne/findMany read-modify-writes depend on block order, both wrong when the history fill revisits blocks. Deploy with the default blocking mode instead.";

export const SHARED_CROSS_BLOCK_READ_WARNING =
	"Handler uses ctx.findOne/ctx.findMany (cross-block reads require --dedicated).";

export interface DryRunGateResult {
	repairMode: RepairModeEvidence;
	warnings: string[];
	errors: string[];
}

export async function evaluateDryRunGates(input: {
	source: string;
	handlerCode: string;
	tipFirst?: boolean;
	dedicated?: boolean;
	hosted?: boolean;
}): Promise<DryRunGateResult> {
	const { extractSubgraphDefinition, inferRepairModeFromHandlers } =
		await import("@secondlayer/subgraphs/bundler");
	const { handlerSources } = extractSubgraphDefinition(input.source);
	const repairMode = inferRepairModeFromHandlers(handlerSources);
	const combined = `${input.source}\n${input.handlerCode}`;
	const warnings: string[] = [];
	const errors: string[] = [];

	if (
		input.tipFirst &&
		NON_REPLAYABLE_CTX_PATTERNS.some((re) => re.test(combined))
	) {
		errors.push(TIP_FIRST_NON_REPLAYABLE_MESSAGE);
	}

	if (
		input.hosted &&
		!input.dedicated &&
		CROSS_BLOCK_READ_PATTERNS.some((re) => re.test(combined))
	) {
		warnings.push(SHARED_CROSS_BLOCK_READ_WARNING);
	}

	return { repairMode, warnings, errors };
}

export function subgraphsDir(cwd: string): string {
	return basename(cwd) === "subgraphs" ? cwd : resolve(cwd, "subgraphs");
}

export function parseStartBlockOption(value?: string): number | undefined {
	if (value === undefined) return undefined;
	const trimmed = value.trim();
	if (!/^(0|[1-9]\d*)$/.test(trimmed)) {
		throw new Error("--start-block must be a nonnegative integer");
	}
	const parsed = Number(trimmed);
	if (!Number.isSafeInteger(parsed)) {
		throw new Error("--start-block must be a safe integer");
	}
	return parsed;
}

/** The deploy warning for a backfill from genesis: names the start block when
 *  the file (or `--start-block`) set one, so it doesn't read as ignored.
 *  Null when the backfill starts later. */
export function genesisWarning(startBlock: number | undefined): string | null {
	if (startBlock === undefined) {
		return "No startBlock: the first deploy backfills from genesis.";
	}
	if (startBlock <= 1) {
		return `startBlock ${startBlock}: the first deploy backfills all history from genesis.`;
	}
	return null;
}

export interface PinnedPrintSource {
	sourceName: string;
	contractId: string;
	/** Set when the source pins a single topic. */
	topic?: string;
	/** Set when the source filters on `where` (e.g. `{ action }`). */
	where?: PrintSourceSelector["where"];
}

function describeActionPin(where: PrintSourceSelector["where"]): string {
	const action = where?.action;
	return Array.isArray(action) ? action.join(", ") : String(action ?? "");
}

/** print_event sources with a contract pin and no trait — the only ones whose
 *  payloads can be typed from the contract's print schema. */
export function collectPinnedPrintSources(
	sources: Record<string, unknown>,
): PinnedPrintSource[] {
	const out: PinnedPrintSource[] = [];
	for (const [sourceName, raw] of Object.entries(sources ?? {})) {
		const s = raw as {
			type?: unknown;
			contractId?: unknown;
			topic?: unknown;
			where?: unknown;
			trait?: unknown;
		} | null;
		if (s?.type !== "print_event") continue;
		if (typeof s.contractId !== "string" || s.contractId.length === 0) continue;
		if (s.trait) continue;
		out.push({
			sourceName,
			contractId: s.contractId,
			...(typeof s.topic === "string" ? { topic: s.topic } : {}),
			...(s.where && typeof s.where === "object"
				? { where: s.where as PrintSourceSelector["where"] }
				: {}),
		});
	}
	return out;
}

const ORM_ONLY_CODEGEN_FLAGS: Record<string, string> = {
	target: "--target",
	schema: "--schema",
	env: "--env",
	modelsOnly: "--models-only",
};

/** ORM-only flags the user explicitly passed (source "cli") — --payloads must
 *  not silently ignore them, so the caller errors when any are returned. */
export function ormFlagsConflictingWithPayloads(
	getOptionValueSource: (key: string) => string | undefined,
): string[] {
	return Object.entries(ORM_ONLY_CODEGEN_FLAGS)
		.filter(([key]) => getOptionValueSource(key) === "cli")
		.map(([, flag]) => flag);
}

async function syncDevAbiTypes(absPath: string): Promise<void> {
	const { readFile } = await import("node:fs/promises");
	const { syncAbiTypes } = await import("../lib/abi-types.ts");
	try {
		const { byContract } = await withDerivedAbis(
			await readFile(absPath, "utf8"),
		);
		await syncAbiTypes(absPath, byContract);
	} catch (err) {
		warn(
			`Contract types not updated: ${err instanceof Error ? err.message : String(err)}`,
		);
	}
}

/** `codegen --payloads`: bundle the def, fetch each pinned contract's print
 *  schema, and emit per-source payload .d.ts types. */
export async function runPayloadsCodegen(
	file: string,
	output: string | undefined,
): Promise<void> {
	const absPath = resolve(file);
	if (!existsSync(absPath)) {
		error(`File not found: ${absPath}`);
		process.exit(1);
	}
	const { readFile } = await import("node:fs/promises");
	const { bundleSubgraphCode } = await import("@secondlayer/subgraphs/bundler");
	const { topicsForPrintSource } = await import("@secondlayer/subgraphs");
	const { source } = await withDerivedAbis(await readFile(absPath, "utf8"));
	const bundled = await bundleSubgraphCode(source);
	const pinned = collectPinnedPrintSources(
		(bundled.sources ?? {}) as Record<string, unknown>,
	);
	if (pinned.length === 0) {
		error(
			"No pinned print_event sources (contractId set, no trait) — nothing to generate payload types for.",
		);
		process.exit(1);
	}

	const schemas = new Map<
		string,
		Awaited<ReturnType<typeof getContractPrintSchema>>
	>();
	for (const contractId of new Set(pinned.map((p) => p.contractId))) {
		info(`Fetching print schema for ${contractId}...`);
		try {
			schemas.set(contractId, await getContractPrintSchema(contractId));
		} catch (err) {
			handleApiError(err, "fetch contract print schema");
		}
	}

	const sources = [];
	for (const p of pinned) {
		const schema = schemas.get(p.contractId);
		if (!schema || schema.topics.length === 0) {
			warn(
				`No print events observed for ${p.contractId} — skipping source "${p.sourceName}"`,
			);
			continue;
		}
		const topics = topicsForPrintSource(schema.topics, {
			topic: p.topic,
			where: p.where,
		});
		if (topics.length === 0) {
			const missed = p.topic
				? `Topic "${p.topic}"`
				: `Action "${describeActionPin(p.where)}"`;
			warn(
				`${missed} never observed on ${p.contractId} — skipping source "${p.sourceName}"`,
			);
			continue;
		}
		sources.push({
			sourceName: p.sourceName,
			contractId: p.contractId,
			topics,
		});
	}
	if (sources.length === 0) {
		error(
			"No print schemas available for any pinned source. Check the contract ids and that the contracts have emitted print events.",
		);
		process.exit(1);
	}

	const out = generatePrintPayloadTypes({ sources });
	const outPath = resolve(
		output ??
			join(
				dirname(absPath),
				`${basename(absPath, extname(absPath))}.payloads.d.ts`,
			),
	);
	await writeTextFile(outPath, out);
	success(`Wrote print payload types to ${outPath}`);
}

export function parseSubgraphSpecFormat(value?: string): SubgraphSpecFormat {
	const format = value ?? "openapi";
	if (format === "openapi" || format === "agent" || format === "markdown") {
		return format;
	}
	throw new Error("--format must be one of: openapi, agent, markdown");
}

function formatSubgraphSpecOutput(
	spec: unknown,
	format: SubgraphSpecFormat,
): string {
	if (typeof spec === "string") return spec;
	if (format === "markdown") return String(spec);
	return `${JSON.stringify(spec, null, 2)}\n`;
}

async function writeOrPrintSubgraphSpec(
	spec: unknown,
	format: SubgraphSpecFormat,
	output?: string,
): Promise<void> {
	const text = formatSubgraphSpecOutput(spec, format);
	if (!output) {
		process.stdout.write(text);
		return;
	}
	const outPath = resolve(output);
	const dir = resolve(outPath, "..");
	if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
	await writeTextFile(outPath, text);
	success(`Created ${outPath}`);
}

async function specFromLocalFile(
	absPath: string,
	format: SubgraphSpecFormat,
	specOptions: { serverUrl: string } | undefined,
): Promise<unknown> {
	const { readFile } = await import("node:fs/promises");
	const { bundleSubgraphCode } = await import("@secondlayer/subgraphs/bundler");
	const { generateSubgraphSQL } = await import("@secondlayer/subgraphs");
	const {
		generateSubgraphAgentSchema,
		generateSubgraphMarkdown,
		generateSubgraphOpenApi,
	} = await import("@secondlayer/shared/subgraphs/spec");
	const { source } = await withDerivedAbis(await readFile(absPath, "utf8"));
	const bundled = await bundleSubgraphCode(source);
	const { hash } = generateSubgraphSQL({
		name: bundled.name,
		description: bundled.description,
		sources: bundled.sources as unknown as SubgraphDefinition["sources"],
		schema: bundled.schema as SubgraphDefinition["schema"],
		handlers: {},
	});
	const detail = createLocalSubgraphDetail({
		name: bundled.name,
		description: bundled.description,
		sources: bundled.sources,
		schema: bundled.schema,
		schemaHash: hash,
	});
	return format === "openapi"
		? generateSubgraphOpenApi(detail, specOptions)
		: format === "agent"
			? generateSubgraphAgentSchema(detail, specOptions)
			: generateSubgraphMarkdown(detail, specOptions);
}

function createLocalSubgraphDetail(input: {
	name: string;
	description?: string;
	sources: Record<string, Record<string, unknown>>;
	schema: Record<string, unknown>;
	schemaHash: string;
}): SubgraphDetail {
	const tables: SubgraphDetail["tables"] = {};
	for (const [tableName, rawTable] of Object.entries(input.schema)) {
		const table = rawTable as {
			columns?: Record<
				string,
				{
					type?: string;
					nullable?: boolean;
					indexed?: boolean;
					search?: boolean;
					default?: string | number | boolean;
				}
			>;
			indexes?: readonly (readonly string[])[];
			uniqueKeys?: readonly (readonly string[])[];
		};
		const columns: SubgraphDetail["tables"][string]["columns"] = {};
		for (const [columnName, column] of Object.entries(table.columns ?? {})) {
			columns[columnName] = {
				type: column.type ?? "text",
				...(column.nullable && { nullable: true }),
				...(column.indexed && { indexed: true }),
				...(column.search && { searchable: true }),
				...(column.default !== undefined && { default: column.default }),
			};
		}
		columns._id = { type: "serial" };
		columns._block_height = { type: "bigint" };
		columns._tx_id = { type: "text" };
		columns._created_at = { type: "timestamp" };
		tables[tableName] = {
			endpoint: `/subgraphs/${input.name}/${tableName}`,
			columns,
			rowCount: 0,
			example: `/subgraphs/${input.name}/${tableName}?_sort=_block_height&_order=desc&_limit=10`,
			...(table.indexes && { indexes: table.indexes }),
			...(table.uniqueKeys && { uniqueKeys: table.uniqueKeys }),
		};
	}
	return {
		name: input.name,
		version: "0.0.0",
		schemaHash: input.schemaHash,
		status: "local",
		lastProcessedBlock: 0,
		...(input.description && { description: input.description }),
		sources: input.sources,
		health: {
			totalProcessed: 0,
			totalErrors: 0,
			errorRate: 0,
			lastError: null,
			lastErrorAt: null,
			emptyMapping: false,
		},
		sync: {
			status: "synced",
			startBlock: 0,
			lastProcessedBlock: 0,
			chainTip: 0,
			blocksRemaining: 0,
			progress: 1,
			gaps: { count: 0, totalMissingBlocks: 0, ranges: [] },
			integrity: "complete",
		},
		tables,
		createdAt: new Date(0).toISOString(),
		updatedAt: new Date(0).toISOString(),
	};
}

export function findNearestPackageJson(startDir: string): string | null {
	let dir = resolve(startDir);
	while (true) {
		const candidate = join(dir, "package.json");
		if (existsSync(candidate)) return candidate;
		const parent = dirname(dir);
		if (parent === dir) return null;
		dir = parent;
	}
}

export function readCliSubgraphsDependency(): string {
	try {
		const resolved = fileURLToPath(
			import.meta.resolve("@secondlayer/subgraphs"),
		);
		const pkgPath = findNearestPackageJson(dirname(resolved));
		if (pkgPath) {
			const pkg = JSON.parse(readFileSync(pkgPath, "utf8")) as {
				name?: string;
				version?: string;
			};
			if (pkg.name === "@secondlayer/subgraphs" && pkg.version) {
				return `^${pkg.version}`;
			}
		}
	} catch {}

	const here = dirname(fileURLToPath(import.meta.url));
	const candidates = [
		resolve(here, "..", "..", "package.json"),
		resolve(here, "..", "package.json"),
	];
	for (const candidate of candidates) {
		if (!existsSync(candidate)) continue;
		const pkg = JSON.parse(readFileSync(candidate, "utf8")) as {
			dependencies?: Record<string, string>;
		};
		const dep = pkg.dependencies?.["@secondlayer/subgraphs"];
		if (dep) return dep;
	}
	return "latest";
}

export function ensureScaffoldPackageJson(dir: string): "created" | "existing" {
	const nearest = findNearestPackageJson(dir);
	if (nearest) return "existing";

	const packagePath = join(dir, "package.json");
	const subgraphsDep = readCliSubgraphsDependency();
	writeFileSync(
		packagePath,
		`${JSON.stringify(
			{
				type: "module",
				dependencies: {
					"@secondlayer/subgraphs": subgraphsDep,
				},
			},
			null,
			2,
		)}\n`,
		"utf8",
	);
	return "created";
}

export type ScaffoldDependencyInstaller = (dir: string) => Promise<void>;

async function runPackageInstall(dir: string): Promise<void> {
	const manager = detectPackageManager(dir);
	const [command = "npm", ...args] = PACKAGE_MANAGER_COMMANDS[manager].install;
	await new Promise<void>((resolvePromise, reject) => {
		const proc = spawn(command, args, {
			cwd: dir,
			stdio: "inherit",
		});

		proc.on("error", reject);
		proc.on("close", (exitCode, signal) => {
			if (exitCode === 0) {
				resolvePromise();
				return;
			}
			if (exitCode !== null) {
				reject(new Error(`${manager} install exited with code ${exitCode}`));
				return;
			}
			reject(new Error(`${manager} install exited with signal ${signal}`));
		});
	});
}

export async function installScaffoldDependencies(
	dir: string,
	options: {
		install?: boolean;
		installer?: ScaffoldDependencyInstaller;
	} = {},
): Promise<"installed" | "skipped"> {
	if (options.install === false) return "skipped";
	await (options.installer ?? runPackageInstall)(dir);
	return "installed";
}

export interface SubgraphDeployPreview {
	name: string;
	description: string;
	startBlock: string;
	sources: string;
	handlers: string;
	tables: string;
	tableColumns: string[];
	bundleSize?: string;
}

export function createSubgraphDeployPreview(
	def: SubgraphDefinition,
	options: { bundleBytes?: number } = {},
): SubgraphDeployPreview {
	const tableColumns = Object.entries(def.schema).map(
		([table, schema]) =>
			`${table}: ${Object.keys(schema.columns).join(", ") || "(no columns)"}`,
	);

	return {
		name: def.name,
		description: def.description ?? "",
		startBlock: String(def.startBlock ?? 1),
		sources: Object.keys(def.sources).join(", ") || "(none)",
		handlers: Object.keys(def.handlers).join(", ") || "(none)",
		tables: Object.keys(def.schema).join(", ") || "(none)",
		tableColumns,
		...(options.bundleBytes !== undefined
			? { bundleSize: `${options.bundleBytes} bytes` }
			: {}),
	};
}

/**
 * The derived verification level as deploy lines:
 * `verification  state · pin 7f3c…a91e` plus what stays unproven, or
 * `verification  events · pin 7f3c…a91e · <why>`.
 */
export function formatVerificationLines(
	verification: SubgraphVerification | null | undefined,
	pin?: string | null,
): string[] {
	if (!verification) return [];
	const head = [
		verification.level,
		...(pin ? [`pin ${pin.slice(0, 4)}…${pin.slice(-4)}`] : []),
		...verification.reasons,
	].join(" · ");
	return [
		`verification  ${head}`,
		...verification.unproven.map((u) => `unproven      ${u}`),
	];
}

/** One-cell form for `subgraphs status`. */
export function formatVerificationStatus(
	verification: SubgraphVerification | null | undefined,
): string {
	if (!verification) return "unknown (deployed before levels were derived)";
	const head = [verification.level, ...verification.reasons].join(" · ");
	return verification.unproven.length > 0
		? `${head} (unproven: ${verification.unproven.join("; ")})`
		: head;
}

function checkDeterminism(
	def: Pick<SubgraphDefinition, "sources" | "backfillMode">,
	findings: HandlerFinding[],
): SubgraphVerification {
	const verification = deriveVerification(def, findings);
	if (isDeterminismViolation(verification)) {
		error(
			"Nondeterministic handler. This subgraph's sources are provable, so its handlers must give the same rows on every run:",
		);
		for (const r of verification.reasons) error(`  ✗ ${r}`);
		info(
			"Derive values from event, ctx.block and ctx.tx only (no Date, Math.random, fetch, timers or locale formatting).",
		);
		process.exit(1);
	}
	return verification;
}

function printSubgraphDeployPreview(
	preview: SubgraphDeployPreview,
	context: { network: string; file: string; bundled: boolean },
): void {
	success("Subgraph deploy dry run passed");
	const pairs: [string, string][] = [
		["File", context.file],
		["Network", context.network],
		["Name", preview.name],
		["Start Block", preview.startBlock],
		["Sources", preview.sources],
		["Handlers", preview.handlers],
		["Tables", preview.tables],
	];
	if (preview.bundleSize) pairs.push(["Bundle Size", preview.bundleSize]);

	console.log(formatKeyValue(pairs));

	if (preview.description) {
		console.log(`\n${dim("Description")}  ${preview.description}`);
	}
	if (preview.tableColumns.length > 0) {
		console.log(`\n${dim("Columns")}`);
		for (const line of preview.tableColumns) console.log(`  ${line}`);
	}

	const deployTarget = context.bundled ? "tenant API" : "local database";
	info(`Dry run only. No ${deployTarget} changes were made.`);
}

/** Block range of an operation; reindex ops leave both ends open (whole chain). */
export function formatOperationRange(op: {
	fromBlock: number | null;
	toBlock: number | null;
}): string {
	if (op.fromBlock === null && op.toBlock === null) return "whole subgraph";
	return `${op.fromBlock ?? "start"} → ${op.toBlock ?? "tip"}`;
}

/** Status with a billing pause called out: reads past the free allowance are
 *  refused (spend cap / credits), so indexing waits rather than failing. */
export function formatSubgraphStatus(
	status: string,
	billingPausedCode: string | null | undefined,
): string {
	return billingPausedCode
		? `${status} (paused: ${billingPausedCode.replace(/_/g, " ")})`
		: status;
}

/** `progress` is null until the API knows a denominator — say so, don't fake 0%. */
export function formatOperationProgress(progress: number | null): string {
	if (progress === null) return "—";
	return `${(progress * 100).toFixed(1)}%`;
}

function colorOperationStatus(
	status: SubgraphOperationStatus["status"],
): string {
	if (status === "completed") return green(status);
	if (status === "failed") return red(status);
	if (status === "cancelled") return yellow(status);
	return status;
}

/** Key/value view of a single operation, including the failure reason. */
export function operationDetailPairs(
	op: SubgraphOperationStatus,
): [string, string][] {
	return [
		["ID", op.id],
		["Subgraph", op.subgraphName],
		["Kind", op.kind],
		["Status", op.status],
		["Range", formatOperationRange(op)],
		["Progress", formatOperationProgress(op.progress)],
		["Processed Blocks", op.processedBlocks?.toLocaleString() ?? "—"],
		["Error", op.error ?? "none"],
		["Created", op.createdAt],
		["Started", op.startedAt ?? "—"],
		["Finished", op.finishedAt ?? "—"],
	];
}

function formatDuration(seconds: number): string {
	if (seconds < 90) return `${Math.max(1, Math.round(seconds))}s`;
	if (seconds < 5400) return `${Math.round(seconds / 60)}m`;
	return `${(seconds / 3600).toFixed(1)}h`;
}

function formatSubgraphSync(sync: {
	status: string;
	mode?: "sync" | "reindex";
	lastProcessedBlock: number;
	chainTip: number;
	targetBlock?: number;
	sourceChainTip?: number;
	blocksRemaining: number;
	processedBlocks?: number;
	totalBlocks?: number;
	progress: number;
	queue?: {
		position: number | null;
		estimatedEvents: number | null;
		estimatedStartSeconds: number | null;
	};
	estimatedEvents?: number;
	processedEvents?: number;
	etaSeconds?: number | null;
}): { line: string; remainingLabel: string; remaining: string } {
	const targetBlock = sync.targetBlock ?? sync.chainTip;
	const totalBlocks = sync.totalBlocks;
	const processedBlocks = sync.processedBlocks;
	const progress = `${(sync.progress * 100).toFixed(1)}%`;

	if (sync.queue) {
		const pos =
			sync.queue.position != null
				? `position ~${sync.queue.position}`
				: "queued";
		const est =
			sync.queue.estimatedStartSeconds != null
				? `, est. start ~${formatDuration(sync.queue.estimatedStartSeconds)}`
				: "";
		const denom =
			sync.queue.estimatedEvents != null
				? ` · ~${sync.queue.estimatedEvents.toLocaleString()} events to sync`
				: "";
		return {
			line: `queued — ${pos}${est}${denom}`,
			remainingLabel: "Queue",
			remaining:
				sync.queue.position != null ? `~${sync.queue.position} ahead` : "N/A",
		};
	}

	if (
		sync.estimatedEvents != null &&
		sync.estimatedEvents > 0 &&
		sync.processedEvents != null
	) {
		const pct = `${((sync.processedEvents / sync.estimatedEvents) * 100).toFixed(1)}%`;
		const eta =
			sync.etaSeconds != null
				? ` · est ${formatDuration(sync.etaSeconds)}`
				: "";
		return {
			line: `${sync.status} — ${pct} of ~${sync.estimatedEvents.toLocaleString()} events${eta}`,
			remainingLabel: "Events Remaining",
			remaining: `${Math.max(0, sync.estimatedEvents - sync.processedEvents).toLocaleString()}`,
		};
	}

	if (sync.status === "reindexing" || sync.mode === "reindex") {
		if (targetBlock <= 0) {
			return {
				line: `reindexing — cursor #${sync.lastProcessedBlock} (target unavailable from API)`,
				remainingLabel: "Reindex Remaining",
				remaining: "N/A",
			};
		}
		const range =
			processedBlocks !== undefined && totalBlocks !== undefined
				? `${processedBlocks} / ${totalBlocks} blocks`
				: `${sync.lastProcessedBlock} / ${targetBlock}`;
		const eta =
			sync.etaSeconds != null
				? ` · est ${formatDuration(sync.etaSeconds)}`
				: "";
		return {
			line: `reindexing — ${progress} (${range}, target #${targetBlock})${eta}`,
			remainingLabel: "Reindex Remaining",
			remaining: String(sync.blocksRemaining),
		};
	}

	return {
		line: `${sync.status} — ${progress} (${sync.lastProcessedBlock} / ${targetBlock})`,
		remainingLabel: "Blocks Remaining",
		remaining: String(sync.blocksRemaining),
	};
}

export function registerSubgraphsCommand(program: Command): void {
	const subgraphs = program
		.command("subgraphs")
		.description(
			"Manage materialized subgraphs (self-hosted, or hosted on api.secondlayer.tools with SECONDLAYER_API_KEY)",
		);

	subgraphs.hook("preAction", (_thisCommand, actionCommand) => {
		if (actionCommand.name() === "create") return;
		return assertInstanceOrAccountKey();
	});

	subgraphs
		.command("create <name>")
		.description(
			"Start here: create a new subgraph definition file (see also: subgraphs scaffold)",
		)
		.option(
			"--from-contract <contractId>",
			"Generate sources/schema/handlers from the contract's observed print events (requires network)",
		)
		.option(
			"--trait <std>",
			"Trait-scoped source (sip-009|sip-010|sip-013) — no contract id",
		)
		.option(
			"--blank",
			"Write a minimal stx_transfer starter (native STX, not every FT)",
		)
		.option(
			"--table-per-topic",
			"With --from-contract: one table per print topic instead of a single wide table",
		)
		.option("--json", "Output the created file as JSON")
		.addHelpText(
			"after",
			`
create requires one of --from-contract, --trait, or --blank. Prefer
--from-contract: it infers sources/schema/handlers from print events already
in your index. Multi-contract: create from the first contract, then
"secondlayer subgraphs add <file> --from-contract <id>".

Use "secondlayer subgraphs scaffold" when you need typed contract_call tables
from a contract ABI (works before your index holds that contract's history).

Examples:
  $ secondlayer subgraphs create sbtc-flows --from-contract SM3VDXK3WZZSA84XXFKAFAF15NNZX32CTSG82JFQ4.sbtc-registry
  $ secondlayer subgraphs create sbtc-flows --from-contract SM3....sbtc-registry --table-per-topic
  $ secondlayer subgraphs create all-ft --trait sip-010
  $ secondlayer subgraphs create scratch --blank`,
		)
		.action(
			async (
				name: string,
				opts: {
					fromContract?: string;
					trait?: string;
					blank?: boolean;
					tablePerTopic?: boolean;
					json?: boolean;
				},
			) => {
				const modeCount = [opts.fromContract, opts.trait, opts.blank].filter(
					Boolean,
				).length;
				if (modeCount === 0) {
					error(
						"create requires one of --from-contract <id>, --trait <sip-0xx>, or --blank",
					);
					process.exit(1);
				}
				if (modeCount > 1) {
					error("pass only one of --from-contract, --trait, or --blank");
					process.exit(1);
				}
				if (opts.tablePerTopic && !opts.fromContract) {
					error("--table-per-topic requires --from-contract");
					process.exit(1);
				}

				const dir = subgraphsDir(process.cwd());
				const filePath = resolve(dir, `${name}.ts`);
				const shownPath = relative(process.cwd(), filePath);

				if (existsSync(filePath)) {
					error(`File already exists: ${filePath}`);
					process.exit(1);
				}

				let content: string;
				if (opts.fromContract) {
					info(`Fetching print schema for ${opts.fromContract}...`);
					let schema: Awaited<ReturnType<typeof getContractPrintSchema>>;
					try {
						schema = await getContractPrintSchema(opts.fromContract);
					} catch (err) {
						handleApiError(err, "fetch contract print schema");
					}
					if (!schema || schema.topics.length === 0) {
						error(
							`No print events observed for ${opts.fromContract}.\nCheck the contract id, and that the contract has emitted print events (schemas are inferred from indexed on-chain events).\nTry --trait sip-010 or \`subgraphs scaffold ${opts.fromContract}\` for ABI calls.`,
						);
						process.exit(1);
					}
					content = await formatCode(
						withStartBlock(
							generatePrintSchemaSubgraph({
								contractId: opts.fromContract,
								name,
								topics: schema.topics,
								tablePerTopic: opts.tablePerTopic,
								sample: schema.sample,
							}),
							scaffoldStartBlock(schema),
						),
					);
				} else if (opts.trait) {
					const trait = opts.trait as (typeof TRAIT_STANDARDS)[number];
					if (!(TRAIT_STANDARDS as readonly string[]).includes(trait)) {
						error(`--trait must be one of: ${TRAIT_STANDARDS.join(", ")}`);
						process.exit(1);
					}
					content = await formatCode(generateTraitSubgraph({ trait, name }));
				} else {
					content = generateSubgraphStarter(name);
				}

				if (!existsSync(dir)) {
					mkdirSync(dir, { recursive: true });
				}

				await writeTextFile(filePath, content);

				success(`Created ${filePath}`);
				if (opts.fromContract) {
					info(
						`Schema inferred from ${opts.fromContract} print events (${opts.tablePerTopic ? "table per topic" : "single wide table"})`,
					);
				}
				const next = `secondlayer subgraphs test ${shownPath} --recent 25`;
				info(`Next: ${next}`);
				output({
					json: opts.json,
					data: {
						name,
						file: filePath,
						mode: opts.fromContract
							? "from-contract"
							: opts.trait
								? "trait"
								: "blank",
						next,
					},
					human: () => {},
				});
			},
		);

	subgraphs
		.command("add <file>")
		.description(
			"Merge another contract's print, token, or ABI sources into an existing subgraph file",
		)
		.requiredOption(
			"--from-contract <contractId>",
			"Contract whose print schema or ABI to merge (requires network)",
		)
		.option(
			"--table-per-topic",
			"One table per print topic instead of a single wide table for the added contract",
		)
		.addHelpText(
			"after",
			`
Adds sources/schema/handlers for a second (or Nth) contract into an existing
static defineSubgraph file without clobbering the subgraph name or existing
tables. Uses print events when observed; falls back to the contract ABI
(SIP-010 FT events, SIP-009 NFT events, or public contract_call functions)
when the contract emits no prints. Collision suffixes use the same deduper
as print-scaffold (swap_2).

Does not execute the file — non-static definitions exit 1; paste by hand.

Examples:
  $ secondlayer subgraphs add subgraphs/sbtc.ts --from-contract SM3....sbtc-token`,
		)
		.action(
			async (
				file: string,
				opts: { fromContract: string; tablePerTopic?: boolean },
			) => {
				const absPath = resolve(file);
				if (!existsSync(absPath)) {
					error(`File not found: ${absPath}`);
					process.exit(1);
				}

				info(`Fetching print schema for ${opts.fromContract}...`);
				let schema: Awaited<ReturnType<typeof getContractPrintSchema>>;
				try {
					schema = await getContractPrintSchema(opts.fromContract);
				} catch (err) {
					handleApiError(err, "fetch contract print schema");
				}

				const existing = readFileSync(absPath, "utf8");
				let merged: string;
				let sourceSummary: string;
				if (schema && schema.topics.length > 0) {
					try {
						merged = mergePrintSchemaIntoFile(existing, {
							contractId: opts.fromContract,
							topics: schema.topics,
							tablePerTopic: opts.tablePerTopic,
							sample: schema.sample,
						});
					} catch (err) {
						error(err instanceof Error ? err.message : String(err));
						process.exit(1);
					}
					sourceSummary = "print events";
				} else {
					const network = inferNetwork(opts.fromContract) ?? "mainnet";
					const client = new StacksApiClient(network);
					info(
						`No print events observed for ${opts.fromContract}; fetching ABI via ${client.describeContractInfoSource()}...`,
					);
					let abi: ReturnType<typeof parseApiResponse>;
					try {
						const contractInfo = await client.getContractInfo(
							opts.fromContract,
						);
						abi = parseApiResponse(contractInfo);
					} catch (err) {
						error(
							`No print events observed for ${opts.fromContract}, and ABI lookup failed: ${err instanceof Error ? err.message : String(err)}`,
						);
						process.exit(1);
					}
					try {
						const added = mergeAbiContractIntoFile(existing, {
							contractId: opts.fromContract,
							abi,
						});
						merged = added.code;
						sourceSummary =
							added.kind === "sip-010"
								? "SIP-010 FT events"
								: added.kind === "sip-009"
									? "SIP-009 NFT events"
									: "ABI contract_call functions";
					} catch (err) {
						error(err instanceof Error ? err.message : String(err));
						process.exit(1);
					}
				}

				const content = await formatCode(merged);
				await writeTextFile(absPath, content);
				success(
					`Updated ${absPath} with ${opts.fromContract} (${sourceSummary})`,
				);
				info(
					`Next: secondlayer subgraphs test ${file} then secondlayer subgraphs deploy ${file}`,
				);
			},
		);

	subgraphs
		.command("dev <file>")
		.description("Watch a subgraph file and auto-redeploy on change")
		.action(async (file: string) => {
			await requireLocalNetwork();

			const absPath = resolve(file);
			if (!existsSync(absPath)) {
				error(`File not found: ${absPath}`);
				process.exit(1);
			}

			info(`Watching ${absPath} for changes...`);
			info("Press Ctrl+C to stop\n");

			const deploySubgraph = async () => {
				try {
					delete require.cache[absPath];
					const mod = await import(`${absPath}?t=${Date.now()}`);
					const def = mod.default ?? mod;

					const { validateSubgraphDefinition } = await import(
						"@secondlayer/subgraphs/validate"
					);
					const { deploySchema } = await import("@secondlayer/subgraphs");
					const { getDb } = await import("@secondlayer/shared/db");

					validateSubgraphDefinition(def);
					await syncDevAbiTypes(absPath);
					const db = getDb();
					const result = await deploySchema(db, def, absPath, {
						forceReindex: false,
					});

					if (result.action === "unchanged") {
						info(`[${new Date().toLocaleTimeString()}] No schema changes`);
					} else if (result.action === "created") {
						success(
							`[${new Date().toLocaleTimeString()}] Subgraph "${def.name}" created`,
						);
					} else if (result.action === "updated") {
						success(
							`[${new Date().toLocaleTimeString()}] Subgraph "${def.name}" updated (additive)`,
						);
					} else if (result.action === "reindexed") {
						success(
							`[${new Date().toLocaleTimeString()}] Subgraph "${def.name}" reindexed (breaking schema change)`,
						);
					} else {
						success(
							`[${new Date().toLocaleTimeString()}] Subgraph "${def.name}" deployed (${result.action})`,
						);
					}

					const handlerKeys = Object.keys(def.handlers);
					info(`  Handlers: ${handlerKeys.join(", ")}`);
				} catch (err) {
					error(`[${new Date().toLocaleTimeString()}] ${err}`);
				}
			};

			const runner = createCoalescedRunner(deploySubgraph);

			await runner.trigger();

			let timeout: ReturnType<typeof setTimeout> | null = null;
			const watcher = watch(absPath, () => {
				if (timeout) clearTimeout(timeout);
				timeout = setTimeout(async () => {
					console.log("");
					info("File changed, redeploying...");
					await runner.trigger();
				}, 300);
			});

			process.on("SIGINT", () => {
				watcher.close();
				if (timeout) clearTimeout(timeout);
				console.log("\nStopped watching.");
				process.exit(0);
			});

			await new Promise(() => {});
		});

	subgraphs
		.command("deploy <file>")
		.alias("update")
		.description(
			"Deploy a subgraph definition file (alias: update — deploy is create-or-update)",
		)
		.option(
			"--start-block <n>",
			"Override the subgraph definition startBlock for this deploy",
		)
		.option(
			"--tip-first",
			"Go live at chain tip immediately; history backfills in the background (handlers may only insert, upsert and delete; update, increment and row reads are refused)",
		)
		.option("--dry-run", "Validate and preview deploy without writing changes")
		.option("-y, --yes", "Skip the reindex confirmation prompt")
		.option(
			"--strict",
			"Run `tsc --noEmit` against the handler before deploy (slower; catches TS type errors)",
		)
		.option(
			"--allow-uncommitted",
			"Don't warn when the source file isn't committed in git",
		)
		.option(
			"--dedicated",
			"Deploy to a dedicated per-account stack ($10/mo prorated) instead of the shared tier",
		)
		.option("--json", "Output the deploy result (or dry-run preview) as JSON")
		.addHelpText(
			"after",
			"\nIf the source file isn't committed in git, deploy warns that the deployed\ndefinition's only copy is the row in the database. It never blocks; pass\n--allow-uncommitted to silence the warning.\n\nHosted: set SECONDLAYER_API_KEY (targets api.secondlayer.tools automatically).\nBuild accounts deploy to the shared tier ($0 floor: up to 3 subgraphs, 50 MB / 100k rows,\n10k-block backfill, pure handlers). Pass --dedicated for a per-account stack ($10/mo prorated).\nHostable sources are event filters and contract_call/contract_deploy; anything else\nreturns 422 SOURCE_NOT_HOSTABLE. Set startBlock (or --start-block) so the first\ndeploy does not backfill from genesis.",
		)
		.action(
			async (
				file: string,
				options: {
					startBlock?: string;
					tipFirst?: boolean;
					dryRun?: boolean;
					yes?: boolean;
					strict?: boolean;
					allowUncommitted?: boolean;
					dedicated?: boolean;
					json?: boolean;
				},
			) => {
				try {
					const absPath = resolve(file);

					if (!options.dryRun) {
						// Advice, never a gate: a deploy whose source is untracked has
						// its only copy in the database row, which is worth a line
						// but not a refusal.
						if (!options.allowUncommitted) {
							const advice = uncommittedSourceWarning(
								inspectSourceGitState(absPath),
								file,
							);
							if (advice) warn(advice);
						}
					}

					const config = await loadConfig();
					const dryRun = options.dryRun;
					const startBlock = parseStartBlockOption(options.startBlock);
					if (startBlock !== undefined) {
						warn(
							`--start-block ${startBlock} overrides the definition's startBlock for this deploy.`,
						);
					}

					if (options.strict) {
						info("Type-checking handler (tsc --noEmit)...");
						await typecheckHandler(absPath);
					}

					info(`Loading subgraph from ${absPath}`);
					const { validateSubgraphDefinition } = await import(
						"@secondlayer/subgraphs/validate"
					);
					// Remote deploys fill in a missing contract_call `abi` from the
					// deployed contract. A local deploy runs this file as-is, so its
					// sources must declare `abi` themselves.
					const { readFile } = await import("node:fs/promises");
					const derived =
						config.network !== "local"
							? await withDerivedAbis(await readFile(absPath, "utf8"))
							: undefined;
					for (const name of Object.keys(derived?.abis ?? {})) {
						info(`Using the deployed contract's abi for source "${name}"`);
					}
					// One bundle serves both the local load and the remote upload. It
					// is built from the abi-filled source, because the bundler
					// rejects a contract_call that still lacks its abi.
					const source = derived?.source ?? (await readFile(absPath, "utf8"));
					const { mod, bundled } = await loadSubgraphDefinition(
						source,
						relative(process.cwd(), absPath),
					);
					const def = mod.default ?? mod;
					// The upload carries the definition as the author wrote it; the
					// derived abis ride in `sourceCode` and the validation below.
					const authored = {
						...def,
						sources: Object.fromEntries(
							Object.entries(def.sources ?? {}).map(([k, v]) => {
								if (!derived?.abis[k]) return [k, v];
								const { abi: _abi, ...rest } = v as typeof v & {
									abi?: unknown;
								};
								return [k, rest];
							}),
						),
					} as typeof def;
					const effectiveDef = {
						...(startBlock === undefined
							? authored
							: { ...authored, startBlock }),
						...(options.tipFirst
							? { backfillMode: "concurrent" as const }
							: {}),
					};
					const validated = validateSubgraphDefinition(
						derived && Object.keys(derived.abis).length > 0
							? {
									...effectiveDef,
									sources: Object.fromEntries(
										Object.entries(effectiveDef.sources).map(([k, v]) => [
											k,
											derived.abis[k] ? { ...v, abi: derived.abis[k] } : v,
										]),
									),
								}
							: effectiveDef,
					);

					const genesis = genesisWarning(effectiveDef.startBlock);
					if (genesis) warn(genesis);

					if (config.network !== "local") {
						info(
							`${dryRun ? "Bundling for remote deploy dry run" : "Bundling for remote deploy"} (${config.network})...`,
						);

						const handlerCode = bundled.handlerCode;
						const localVerification = checkDeterminism(
							effectiveDef,
							bundled.findings,
						);

						if (dryRun) {
							const gate = await evaluateDryRunGates({
								source,
								handlerCode,
								tipFirst: effectiveDef.backfillMode === "concurrent",
								dedicated: options.dedicated,
								hosted: isMerchantUrl(),
							});
							if (gate.errors.length > 0) {
								for (const e of gate.errors) error(e);
								process.exit(1);
							}
							const preview = createSubgraphDeployPreview(validated, {
								bundleBytes: Buffer.byteLength(handlerCode, "utf8"),
							});
							output({
								json: options.json,
								data: {
									dryRun: true,
									network: config.network,
									file: absPath,
									...preview,
									verification: localVerification,
									repairMode: gate.repairMode,
									warnings: gate.warnings,
								},
								human: () => {
									printSubgraphDeployPreview(preview, {
										network: config.network,
										file: absPath,
										bundled: true,
									});
									for (const line of formatVerificationLines(
										localVerification,
									)) {
										info(`  ${line}`);
									}
									for (const w of gate.warnings) warn(w);
								},
							});
							return;
						}

						const deployStartBlock = startBlock ?? effectiveDef.startBlock;

						// Destructive-deploy confirmation runs BEFORE the request: the
						// server drops + rebuilds as a side effect of deploying, so a
						// post-hoc prompt would fire after the data is already gone.
						// Preflight with the same differ the server uses; a race between
						// this check and the deploy is possible but strictly better than
						// always prompting too late.
						if (!options.yes) {
							const existingDetail = await getSubgraphApi(
								effectiveDef.name,
							).catch(() => null);
							const existingSchema = (
								existingDetail?.definition as
									| { schema?: Record<string, unknown>; startBlock?: number }
									| undefined
							)?.schema;
							if (existingDetail && existingSchema) {
								const { diffSchema, hasBreakingChanges } = await import(
									"@secondlayer/subgraphs"
								);
								const verdict = hasBreakingChanges(
									diffSchema(
										existingSchema as Parameters<typeof diffSchema>[0],
										effectiveDef.schema as Parameters<typeof diffSchema>[1],
									),
								);
								const existingStart = (
									existingDetail.definition as { startBlock?: number }
								)?.startBlock;
								const startBlockForcesReindex =
									deployStartBlock !== undefined &&
									deployStartBlock !== existingStart;
								if (verdict.breaking || startBlockForcesReindex) {
									if (verdict.breaking) {
										warn("Breaking changes detected:");
										for (const r of verdict.reasons) warn(`  ✗ ${r}`);
									} else {
										warn(
											`startBlock change (${existingStart ?? "unset"} → ${deployStartBlock}) forces a reindex.`,
										);
									}
									const confirmed = await confirmDestructive({
										message:
											"This will drop all data and reindex from scratch. Continue?",
										yes: options.yes,
									});
									if (!confirmed) {
										info("Nothing was deployed.");
										process.exit(0);
									}
								}
							}
						}
						const result = await deploySubgraphApi(
							{
								name: effectiveDef.name,
								description: effectiveDef.description,
								sources: effectiveDef.sources as unknown as Record<
									string,
									Record<string, unknown>
								>,
								schema: effectiveDef.schema,
								handlerCode,
								sourceCode: source,
								...(deployStartBlock !== undefined
									? { startBlock: deployStartBlock }
									: {}),
							},
							{
								placement: options.dedicated ? "dedicated" : undefined,
							},
						);

						for (const w of result.warnings ?? []) warn(w);

						// The server's derivation is authoritative; an older server
						// that predates levels gets the local one.
						const printVerification = () => {
							for (const line of formatVerificationLines(
								result.verification ?? localVerification,
								result.pin,
							)) {
								info(`  ${line}`);
							}
						};

						const printDeployFooter = async () => {
							try {
								const { apiUrl } = await resolveHostedAuth();
								const firstTable = Object.keys(effectiveDef.schema ?? {})[0];
								if (firstTable) {
									// /v1 is the documented read shape ({ rows, next_cursor, tip })
									// and needs no key on loopback; /api is the authenticated
									// control plane. Point people at the one the docs describe.
									info(
										`  REST:      ${apiUrl}/v1/subgraphs/${effectiveDef.name}/${firstTable}`,
									);
								}
								if (result.reindexStarted) {
									const denom =
										result.estimatedEvents != null
											? ` ~${result.estimatedEvents.toLocaleString()} events —`
											: "";
									info(
										`  Reindex:  ${denom} started in the background — check status in ~30s for an ETA`,
									);
								}
								info(
									`  Watch:     secondlayer subgraphs status ${effectiveDef.name}`,
								);
							} catch {}
						};

						if (result.action === "unchanged") {
							info(
								`Subgraph "${effectiveDef.name}" is up to date (v${result.version} — no changes)`,
							);
							printVerification();
						} else if (result.action === "handler_updated") {
							success(
								`Subgraph "${effectiveDef.name}" handler updated (v${result.version} — schema unchanged, no reindex needed)`,
							);
							printVerification();
						} else if (result.action === "created") {
							success(
								`Subgraph "${effectiveDef.name}" created → v${result.version}`,
							);
							printVerification();
							await printDeployFooter();
						} else if (result.action === "reindexed") {
							if (result.diff) {
								const { addedTables, addedColumns, breakingChanges } =
									result.diff;
								if (breakingChanges.length > 0) {
									warn("Breaking changes detected:");
									for (const r of breakingChanges) warn(`  ✗ ${r}`);
								}
								if (addedTables.length > 0)
									info(`  + tables: ${addedTables.join(", ")}`);
								for (const [t, cols] of Object.entries(addedColumns)) {
									info(`  + columns: ${t}.${cols.join(", ")}`);
								}
							}

							// Confirmation already happened in the preflight above (or was
							// skipped with --yes) — by the time the server answers
							// "reindexed", the drop has run and a prompt can't undo it.
							success(
								`Subgraph "${effectiveDef.name}" updated → v${result.version} (reindexing)`,
							);
							printVerification();
							await printDeployFooter();
						} else {
							if (result.diff) {
								const { addedTables, addedColumns } = result.diff;
								if (addedTables.length > 0)
									info(`  + tables: ${addedTables.join(", ")}`);
								for (const [t, cols] of Object.entries(addedColumns)) {
									info(`  + columns: ${t}.${cols.join(", ")}`);
								}
							}
							success(
								`Subgraph "${effectiveDef.name}" updated → v${result.version}`,
							);
							printVerification();
							await printDeployFooter();
						}
						if (options.json) {
							writeData(
								JSON.stringify(
									{
										name: effectiveDef.name,
										...result,
										verification: result.verification ?? localVerification,
									},
									null,
									2,
								),
							);
						}
					} else {
						const verification = checkDeterminism(
							effectiveDef,
							bundled.findings,
						);

						if (dryRun) {
							const gate = await evaluateDryRunGates({
								source,
								handlerCode: bundled.handlerCode,
								tipFirst: effectiveDef.backfillMode === "concurrent",
								dedicated: options.dedicated,
								hosted: false,
							});
							if (gate.errors.length > 0) {
								for (const e of gate.errors) error(e);
								process.exit(1);
							}
							const preview = createSubgraphDeployPreview(validated);
							output({
								json: options.json,
								data: {
									dryRun: true,
									network: config.network,
									file: absPath,
									...preview,
									verification,
									repairMode: gate.repairMode,
									warnings: gate.warnings,
								},
								human: () => {
									printSubgraphDeployPreview(preview, {
										network: config.network,
										file: absPath,
										bundled: false,
									});
									for (const line of formatVerificationLines(verification)) {
										info(`  ${line}`);
									}
									for (const w of gate.warnings) warn(w);
								},
							});
							return;
						}

						const { deploySchema } = await import("@secondlayer/subgraphs");
						const { getDb, closeDb } = await import("@secondlayer/shared/db");

						const db = getDb();
						const result = await deploySchema(db, effectiveDef, absPath, {
							forceReindex: startBlock !== undefined,
							verification,
						});

						if (result.action === "unchanged") {
							info(
								`Subgraph "${effectiveDef.name}" is up to date (v${result.version} — no changes)`,
							);
						} else if (result.action === "handler_updated") {
							success(
								`Subgraph "${effectiveDef.name}" handler updated (v${result.version} — schema unchanged, no reindex needed)`,
							);
						} else if (result.action === "created") {
							success(
								`Subgraph "${effectiveDef.name}" created → v${result.version}`,
							);
						} else if (result.action === "reindexed") {
							success(
								`Subgraph "${effectiveDef.name}" updated → v${result.version} (reindexing)`,
							);
						} else {
							success(
								`Subgraph "${effectiveDef.name}" updated → v${result.version}`,
							);
						}
						for (const line of formatVerificationLines(verification)) {
							info(`  ${line}`);
						}
						if (options.json) {
							writeData(
								JSON.stringify(
									{ name: effectiveDef.name, ...result, verification },
									null,
									2,
								),
							);
						}

						await closeDb();
					}
				} catch (err) {
					handleApiError(err, "deploy subgraph", { json: options.json, file });
				}
			},
		);

	subgraphs
		.command("list")
		.alias("ls")
		.description("List all deployed subgraphs")
		.option("--json", "Output as JSON")
		.action(async (options: { json?: boolean }) => {
			try {
				const { data } = await listSubgraphsApi();

				if (options.json) {
					console.log(JSON.stringify(data, null, 2));
					return;
				}

				if (data.length === 0) {
					console.log("No subgraphs deployed");
					return;
				}

				const tableRows = data.map((v) => {
					const statusColor =
						v.status === "active" ? green : v.status === "error" ? red : yellow;
					return [
						v.name,
						v.version,
						statusColor(v.status),
						String(v.lastProcessedBlock),
						v.tables.join(", ") || "—",
					];
				});

				console.log(
					formatTable(
						["Name", "Version", "Status", "Last Block", "Tables"],
						tableRows,
					),
				);
				console.log(dim(`\n${data.length} subgraph(s) total`));
			} catch (err) {
				handleApiError(err, "list subgraphs");
			}
		});

	subgraphs
		.command("status <name>")
		.alias("get")
		.description("Show detailed subgraph status")
		.option(
			"-w, --watch",
			"Refresh every 2s until synced; exits non-zero on error or a billing pause, or Ctrl-C",
		)
		.option("--json", "Output the full status as JSON (not with --watch)")
		.action(
			async (name: string, options: { watch?: boolean; json?: boolean }) => {
				if (options.json && options.watch) {
					error("--json cannot be combined with --watch");
					process.exit(1);
				}
				const renderOnce = async (opts: { clearScreen?: boolean } = {}) => {
					const subgraph = await getSubgraphApi(name);
					if (options.json) {
						writeData(JSON.stringify(subgraph, null, 2));
						return subgraph;
					}
					// Clear only once the poll has answered, so a failed poll leaves
					// the last good snapshot on screen instead of a blank terminal.
					if (opts.clearScreen) process.stdout.write("\x1Bc");

					const rowCounts =
						Object.entries(subgraph.tables)
							.map(
								([t, info]: [string, { rowCount: number }]) =>
									`${t}: ${info.rowCount}`,
							)
							.join(", ") || "N/A";
					const totalRows = Object.values(subgraph.tables).reduce(
						(sum, info: { rowCount: number }) => sum + info.rowCount,
						0,
					);

					const errorRate =
						subgraph.health.totalProcessed > 0
							? `${(subgraph.health.errorRate * 100).toFixed(2)}%`
							: "N/A";

					const sync = subgraph.sync;
					const syncDisplay = sync
						? formatSubgraphSync(sync)
						: {
								line: "unknown",
								remainingLabel: "Blocks Remaining",
								remaining: "N/A",
							};

					const gapSummary =
						sync && sync.gaps.count > 0
							? `${sync.gaps.count} unresolved (${sync.gaps.totalMissingBlocks} missing blocks)`
							: "none";
					const integrity = sync?.integrity ?? "unknown";

					console.log(
						formatKeyValue([
							["Name", subgraph.name],
							["Version", subgraph.version],
							["Pin", subgraph.pin ?? "none (deployed before pins)"],
							["Verification", formatVerificationStatus(subgraph.verification)],
							[
								"Status",
								formatSubgraphStatus(
									subgraph.status,
									subgraph.health.billingPausedCode,
								),
							],
							["Sync", syncDisplay.line],
							[syncDisplay.remainingLabel, syncDisplay.remaining],
							["Integrity", integrity],
							["Gaps", gapSummary],
							["Last Block", String(subgraph.lastProcessedBlock)],
							["Rows Indexed", totalRows.toLocaleString()],
							["Table Rows", rowCounts],
							["Total Errors", String(subgraph.health.totalErrors)],
							["Error Rate", errorRate],
							["Last Error", subgraph.health.lastError ?? "none"],
							["Last Error At", subgraph.health.lastErrorAt ?? "N/A"],
							["Created", subgraph.createdAt],
							["Updated", subgraph.updatedAt],
						]),
					);

					if (sync && sync.gaps.count > 0) {
						console.log(dim(`\nRun: secondlayer subgraphs gaps ${name}`));
					}

					const tableEntries = Object.entries(subgraph.tables);
					if (tableEntries.length > 0) {
						console.log(dim("\nTable endpoints:"));
						for (const [_t, info] of tableEntries as [
							string,
							{ endpoint: string },
						][]) {
							console.log(dim(`  ${info.endpoint}`));
						}
					}

					return subgraph;
				};

				try {
					if (!options.watch) {
						await renderOnce();
						return;
					}
					// A watch runs through deploys and restarts of the instance it
					// polls, so one failed poll is a warning, not the end. Three in a
					// row means the instance is gone, and the error surfaces.
					let consecutiveFailures = 0;
					// eslint-disable-next-line no-constant-condition
					while (true) {
						let sg: Awaited<ReturnType<typeof renderOnce>>;
						try {
							sg = await renderOnce({ clearScreen: true });
							consecutiveFailures = 0;
						} catch (err) {
							consecutiveFailures += 1;
							if (consecutiveFailures > WATCH_TRANSIENT_FAILURE_LIMIT)
								throw err;
							console.log(
								dim(
									`poll failed (${consecutiveFailures}/${WATCH_TRANSIENT_FAILURE_LIMIT}): ${err instanceof Error ? err.message : String(err)}; retrying`,
								),
							);
							await new Promise((res) => setTimeout(res, 2000));
							continue;
						}
						const verdict = watchVerdict(sg);
						if (verdict.kind === "synced") {
							console.log(dim("\nSynced, exiting watch."));
							return;
						}
						if (verdict.kind === "stopped") {
							error(verdict.message);
							process.exit(1);
						}
						await new Promise((res) => setTimeout(res, 2000));
					}
				} catch (err) {
					handleApiError(err, "get subgraph status");
				}
			},
		);

	subgraphs
		.command("spec <nameOrFile>")
		.description(
			"Output API documentation for a deployed subgraph or a local subgraph file",
		)
		.option(
			"--format <format>",
			"Output format: openapi, agent, markdown",
			"openapi",
		)
		.option("-o, --output <path>", "Write output to a file")
		.option("--server <url>", "Override the server URL in generated docs")
		.action(
			async (
				nameOrFile: string,
				options: { format?: string; output?: string; server?: string },
			) => {
				try {
					const format = parseSubgraphSpecFormat(options.format);
					// Without this the spec advertises the shared default rather
					// than the instance the CLI is pointed at, so a generated
					// client silently talks to the wrong host.
					const specOptions = { serverUrl: options.server ?? resolveApiUrl() };
					const absPath = resolve(nameOrFile);
					// A `.ts` argument is unambiguously a local file — if it's
					// missing, fail clearly rather than treating the path as a
					// deployed subgraph name (which yields a confusing 404).
					if (nameOrFile.endsWith(".ts") && !existsSync(absPath)) {
						error(`File not found: ${absPath}`);
						process.exit(1);
					}
					const isLocalFile = nameOrFile.endsWith(".ts");
					const spec = isLocalFile
						? await specFromLocalFile(absPath, format, specOptions)
						: format === "openapi"
							? await getSubgraphOpenApi(nameOrFile, specOptions)
							: format === "agent"
								? await getSubgraphAgentSchema(nameOrFile, specOptions)
								: await getSubgraphMarkdown(nameOrFile, specOptions);
					await writeOrPrintSubgraphSpec(spec, format, options.output);
				} catch (err) {
					if (err instanceof Error && err.message.startsWith("--format")) {
						error(err.message);
						process.exit(1);
					}
					handleApiError(err, "generate subgraph spec");
				}
			},
		);

	subgraphs
		.command("test <file>")
		.description(
			"Run a subgraph's handlers against real chain data without deploying",
		)
		.option("--from <height>", "Start block height (required on first run)")
		.option("--to <height>", "End block height (defaults to --from + 100)")
		.option("--offline", "Replay the recorded cassette; never hit the network")
		.option("--no-record", "Don't write a cassette")
		.option("--limit <n>", "Max events per source", "500")
		.option(
			"--recent <n>",
			"Test the newest n rows per source instead of a height range",
		)
		.option("--json", "Output the result as JSON")
		.addHelpText(
			"after",
			`
Examples:
  $ secondlayer subgraphs test subgraphs/bns-names.ts --from 167484 --to 167600
  $ secondlayer subgraphs test subgraphs/bns-names.ts --recent 25 --json
  $ secondlayer subgraphs test subgraphs/bns-names.ts --offline`,
		)
		.action(async (file: string, options) => {
			const { runSubgraphTest } = await import("./subgraph-test.ts");
			await withErrorHandling(runSubgraphTest, {
				action: `test ${file}`,
			})(file, options);
		});

	subgraphs
		.command("preview <file>")
		.description(
			"Show IN/OUT for a sample of real Index events without deploying",
		)
		.option("--from <height>", "Start block height (required)")
		.option("--to <height>", "End block height (defaults to --from + 100)")
		.option("--sample <n>", "Max events per source (default 10)", "10")
		.option("--json", "Output the result and traces as JSON")
		.addHelpText(
			"after",
			`
Examples:
  $ secondlayer subgraphs preview subgraphs/bns-names.ts --from 167484
  $ secondlayer subgraphs preview subgraphs/bns-names.ts --from 167484 --sample 5`,
		)
		.action(async (file: string, options) => {
			const { runSubgraphPreview } = await import("./subgraph-preview.ts");
			await withErrorHandling(runSubgraphPreview, {
				action: `preview ${file}`,
			})(file, options);
		});

	subgraphs
		.command("reindex <name>")
		.description(
			"Drop a subgraph's data and rebuild it from its start block (destructive)",
		)
		.option("-y, --yes", "Skip confirmation")
		.option("--json", "Output the operation result as JSON")
		.addHelpText(
			"after",
			`
Reindex is always whole-subgraph: it drops every row and rebuilds from the
subgraph's start block to chain tip. To process a specific block range without
dropping anything, use "secondlayer subgraphs backfill".

Examples:
  $ secondlayer subgraphs reindex my-graph -y`,
		)
		.action(
			async (
				name: string,
				options: {
					yes?: boolean;
					json?: boolean;
				},
			) => {
				try {
					const ok = await confirmDestructive({
						message: `Reindex subgraph "${name}"? ALL of its data will be dropped and rebuilt from its start block. This cannot be undone.`,
						yes: options.yes,
					});
					if (!ok) {
						info("Cancelled.");
						return;
					}

					info(`Reindexing subgraph "${name}"...`);

					const result = await reindexSubgraphApi(name);

					output({
						json: options.json,
						data: result,
						human: () => {
							success(result.message);
							info(`From block ${result.fromBlock} to ${result.toBlock}`);
						},
					});
				} catch (err) {
					handleApiError(err, "reindex subgraph");
				}
			},
		);

	subgraphs
		.command("backfill <name>")
		.description("Backfill a block range without dropping existing data")
		.option("--from-block <n>", "Start block height")
		.option("--to-block <n>", "End block height")
		.option("--json", "Output the operation result as JSON")
		.addHelpText(
			"after",
			`
Examples:
  $ secondlayer subgraphs backfill my-graph --from-block 150000 --to-block 160000`,
		)
		.action(
			async (
				name: string,
				options: {
					fromBlock?: string;
					toBlock?: string;
					json?: boolean;
				},
			) => {
				try {
					const fromRaw = options.fromBlock;
					const toRaw = options.toBlock;
					if (!fromRaw || !toRaw) {
						error("--from-block and --to-block are required");
						process.exit(1);
					}
					const fromBlock = Number.parseInt(fromRaw, 10);
					const toBlock = Number.parseInt(toRaw, 10);

					if (Number.isNaN(fromBlock) || Number.isNaN(toBlock)) {
						error("--from-block and --to-block must be valid block numbers");
						process.exit(1);
					}

					info(
						`Backfilling subgraph "${name}" from block ${fromBlock} to ${toBlock}...`,
					);

					const result = await backfillSubgraphApi(name, {
						fromBlock,
						toBlock,
					});

					output({
						json: options.json,
						data: result,
						human: () => {
							success(result.message);
							info(`From block ${result.fromBlock} to ${result.toBlock}`);
						},
					});
				} catch (err) {
					handleApiError(err, "backfill subgraph");
				}
			},
		);

	subgraphs
		.command("stop <name>")
		.description("Stop a running reindex or backfill operation")
		.option("--json", "Output the operation result as JSON")
		.addHelpText(
			"after",
			`
Stopping leaves the rows already written in place — it cancels the operation,
it does not roll it back. Re-run reindex or backfill to finish the work.

Examples:
  $ secondlayer subgraphs stop my-graph
  $ secondlayer subgraphs operations my-graph   # confirm it went to cancelled`,
		)
		.action(async (name: string, options: { json?: boolean }) => {
			try {
				info(`Stopping operation for subgraph "${name}"...`);
				const result = await stopSubgraphApi(name);
				output({
					json: options.json,
					data: result,
					human: () => success(result.message),
				});
			} catch (err) {
				handleApiError(err, "stop subgraph operation");
			}
		});

	subgraphs
		.command("operations <name> [operationId]")
		.description(
			"Show a subgraph's operation history — the verify step for deploy, reindex, and backfill",
		)
		.option("--json", "Output as JSON")
		.addHelpText(
			"after",
			`
Every deploy that reindexes, every reindex, and every backfill enqueues a
tracked operation. This is where you check whether it ran, is still queued, or
failed — and why. Pass an operation id for a single one.

Examples:
  $ secondlayer subgraphs operations my-graph
  $ secondlayer subgraphs operations my-graph --json
  $ secondlayer subgraphs operations my-graph 0f1c9d2e-4b7a-...`,
		)
		.action(
			async (
				name: string,
				operationId: string | undefined,
				options: { json?: boolean },
			) => {
				try {
					if (operationId) {
						const op = await getSubgraphOperationApi(name, operationId);
						output({
							json: options.json,
							data: op,
							human: () =>
								console.log(formatKeyValue(operationDetailPairs(op))),
						});
						return;
					}

					const { operations } = await listSubgraphOperationsApi(name);
					output({
						json: options.json,
						data: { operations },
						human: () => {
							if (operations.length === 0) {
								console.log(dim("No operations recorded"));
								return;
							}
							console.log(
								formatTable(
									["ID", "Kind", "Status", "Range", "Progress", "Started"],
									operations.map((op) => [
										op.id,
										op.kind,
										colorOperationStatus(op.status),
										formatOperationRange(op),
										formatOperationProgress(op.progress),
										op.startedAt
											? op.startedAt.replace("T", " ").slice(0, 19)
											: dim("—"),
									]),
								),
							);
							console.log(dim(`\n${operations.length} operation(s)`));
							const failed = operations.filter((op) => op.error);
							for (const op of failed) {
								console.log(dim(`\n${op.id}: ${op.error}`));
							}
						},
					});
				} catch (err) {
					handleApiError(err, "get subgraph operations");
				}
			},
		);

	subgraphs
		.command("source <name>")
		.description("Print the source of a deployed subgraph definition")
		.option("-o, --output <path>", "Write the source to a file")
		.option("--json", "Output the full response as JSON")
		.addHelpText(
			"after",
			`
Recovers the definition that is actually deployed, which is not always what is
on disk. Subgraphs deployed before source capture return no source — redeploy
to make them recoverable.

Examples:
  $ secondlayer subgraphs source my-graph
  $ secondlayer subgraphs source my-graph -o subgraphs/my-graph.ts`,
		)
		.action(
			async (name: string, options: { output?: string; json?: boolean }) => {
				try {
					const result = await getSubgraphSourceApi(name);

					if (options.json) {
						writeData(JSON.stringify(result, null, 2));
						return;
					}

					if (result.sourceCode === null) {
						error(
							`No source stored for "${name}"${result.reason ? ` — ${result.reason}` : ""}`,
						);
						process.exit(1);
					}

					if (options.output) {
						const outPath = resolve(options.output);
						const dir = resolve(outPath, "..");
						if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
						await writeTextFile(outPath, result.sourceCode);
						success(`Wrote ${name} v${result.version} source to ${outPath}`);
						return;
					}

					writeData(result.sourceCode);
				} catch (err) {
					handleApiError(err, "get subgraph source");
				}
			},
		);

	subgraphs
		.command("gaps <name>")
		.description("Show block gaps for a subgraph")
		.option("--resolved", "Include resolved gaps")
		.option("--limit <n>", "Max gaps to return", "50")
		.option("--json", "Output as JSON")
		.action(
			async (
				name: string,
				options: { resolved?: boolean; limit?: string; json?: boolean },
			) => {
				try {
					const result = await getSubgraphGaps(name, {
						limit: Number.parseInt(options.limit ?? "50", 10),
						resolved: options.resolved,
					});

					if (options.json) {
						console.log(JSON.stringify(result, null, 2));
						return;
					}

					if (result.data.length === 0) {
						success("No gaps detected");
						return;
					}

					const rows = result.data.map((g) => [
						String(g.start),
						String(g.end),
						String(g.size),
						g.reason,
						g.detectedAt.replace("T", " ").slice(0, 19),
						g.resolvedAt
							? g.resolvedAt.replace("T", " ").slice(0, 19)
							: dim("—"),
					]);

					console.log(
						formatTable(
							["Start", "End", "Size", "Reason", "Detected", "Resolved"],
							rows,
						),
					);

					console.log(
						dim(
							`\n${result.meta.total} gap(s), ${result.meta.totalMissingBlocks} total missing blocks`,
						),
					);
				} catch (err) {
					handleApiError(err, "get subgraph gaps");
				}
			},
		);

	subgraphs
		.command("query <name> <table>")
		.description("Query a subgraph table")
		.option("--sort <column>", "Sort by column")
		.option("--order <dir>", "Sort direction (asc|desc)", "asc")
		.option("--limit <n>", "Max rows to return", "20")
		.option("--cursor <token>", "Resume from a previous page's next_cursor")
		.option("--fields <cols>", "Comma-separated columns to include")
		.option(
			"--filter <kv...>",
			"Filter as key=value (supports .gte/.lte/.gt/.lt/.neq suffixes)",
		)
		.option("--count", "Return row count only")
		.option("--json", "Output as JSON")
		.addHelpText(
			"after",
			`
Examples:
  $ secondlayer subgraphs query my-graph balances --filter holder=SP2J6ZY... --limit 50
  $ secondlayer subgraphs query my-graph transfers --filter amount.gte=1000 --sort _block_height --order desc
  $ secondlayer subgraphs query my-graph balances --count`,
		)
		.action(
			async (
				name: string,
				table: string,
				options: {
					sort?: string;
					order: string;
					limit: string;
					cursor?: string;
					fields?: string;
					filter?: string[];
					count?: boolean;
					json?: boolean;
				},
			) => {
				try {
					let filters: Record<string, string> | undefined;
					try {
						filters = parseQueryFilters(options.filter);
					} catch (err) {
						error(err instanceof Error ? err.message : String(err));
						process.exit(1);
					}

					if (options.count) {
						const result = await querySubgraphTableCount(name, table, {
							filters,
						});
						if (options.json) {
							console.log(JSON.stringify(result, null, 2));
						} else {
							console.log(result.count);
						}
						return;
					}

					const params: Omit<SubgraphQueryParams, "offset"> & {
						cursor?: string;
					} = {
						sort: options.sort,
						order: options.sort ? options.order : undefined,
						limit: Number.parseInt(options.limit, 10),
						fields: options.fields,
						filters,
						cursor: options.cursor,
					};

					const { rows: resultRows, next_cursor } =
						(await querySubgraphTableRows(name, table, params)) as {
							rows: Record<string, unknown>[];
							next_cursor: string | null;
						};

					if (options.json) {
						console.log(
							JSON.stringify({ rows: resultRows, next_cursor }, null, 2),
						);
						return;
					}

					if (resultRows.length === 0) {
						console.log(dim("No rows found"));
						return;
					}

					const firstRow = resultRows[0];
					if (!firstRow) return;
					const columns = Object.keys(firstRow);
					const tableRows = resultRows.map((row) =>
						columns.map((col) => {
							const val = row[col];
							if (val === null || val === undefined) return dim("-");
							if (typeof val === "object") return JSON.stringify(val);
							return String(val);
						}),
					);

					console.log(formatTable(columns, tableRows));
					console.log(dim(`\n${resultRows.length} row(s)`));
					if (next_cursor) {
						console.log(dim(`next_cursor: ${next_cursor}`));
					}
				} catch (err) {
					handleApiError(err, "query subgraph");
				}
			},
		);

	subgraphs
		.command("delete <name>")
		.alias("rm")
		.description("Delete a subgraph and its data")
		.option("-y, --yes", "Skip confirmation")
		.option("--force", "Cancel active operations and force delete")
		.option("--json", "Output the delete result as JSON")
		.action(
			async (
				name: string,
				options: { yes?: boolean; force?: boolean; json?: boolean },
			) => {
				try {
					const ok = await confirmDestructive({
						message: `Delete subgraph "${name}" and all its data? This cannot be undone.`,
						yes: options.yes || options.force,
					});
					if (!ok) {
						info("Cancelled");
						return;
					}

					try {
						const result = await deleteSubgraphApi(name, {
							force: options.force,
						});
						output({
							json: options.json,
							data: result,
							human: () => success(result.message),
						});
					} catch (delErr) {
						const msg =
							delErr instanceof Error ? delErr.message : String(delErr);
						const status = (delErr as { status?: number } | undefined)?.status;
						if (status === 404 || /not found/i.test(msg)) {
							output({
								json: options.json,
								data: { deleted: false, notFound: true, name },
								human: () =>
									info(`Subgraph "${name}" not found (already deleted?)`),
							});
							return;
						}
						throw delErr;
					}
				} catch (err) {
					handleApiError(err, "delete subgraph");
				}
			},
		);

	subgraphs
		.command("scaffold [contractAddress]")
		.description(
			"Generate a defineSubgraph() file from a contract ABI or trait (start with: subgraphs create)",
		)
		.option("-o, --output <path>", "Output file path (required)")
		// No command-local `--api-key`: the global one on `program` shadows it
		// (Commander binds a repeated flag to the ancestor), and the ABI comes
		// from this instance's contract registry, which takes the instance
		// credential the global flag / INSTANCE_TOKEN already carry.
		.option(
			"--functions <names>",
			"Comma-separated public functions to index as typed contract_call tables",
		)
		.option(
			"--trait <std>",
			"Scaffold a trait-scoped source (sip-009|sip-010|sip-013) — no contract needed",
		)
		.option(
			"--balances",
			"With --trait: track per-holder balances via ctx.increment (FT only)",
		)
		.option(
			"--no-install",
			"Skip installing dependencies after writing package.json",
		)
		.addHelpText(
			"after",
			`
"secondlayer subgraphs create <name> --from-contract" is the documented starting
point. Reach for scaffold when you need what create cannot infer: typed
contract_call tables from the contract's ABI, or a trait-wide source
(--trait sip-010). scaffold reads the ABI from a Stacks node, so it does not
need your index to hold that contract's history yet, and it writes a
package.json and installs dependencies next to the output file.

Examples:
  $ secondlayer subgraphs scaffold SP3D6PV2ACBPEKYJTCMH7HEN02KP87QSP8KTEH335.megapont-ape-club-nft -o subgraphs/apes.ts
  $ secondlayer subgraphs scaffold SP00...token --functions transfer,mint -o subgraphs/token.ts
  $ secondlayer subgraphs scaffold --trait sip-010 -o subgraphs/all-ft.ts
  $ secondlayer subgraphs scaffold --trait sip-010 --balances -o subgraphs/all-ft-balances.ts`,
		)
		.action(
			async (
				contractAddress: string | undefined,
				options: {
					output?: string;
					functions?: string;
					trait?: string;
					balances?: boolean;
					install?: boolean;
				},
			) => {
				try {
					if (!options.output) {
						error("--output <path> is required");
						process.exit(1);
					}
					const trait = options.trait as
						| (typeof TRAIT_STANDARDS)[number]
						| undefined;
					if (
						trait &&
						!(TRAIT_STANDARDS as readonly string[]).includes(trait)
					) {
						error(`--trait must be one of: ${TRAIT_STANDARDS.join(", ")}`);
						process.exit(1);
					}
					if (options.balances && !trait) {
						error("--balances requires --trait");
						process.exit(1);
					}
					if (!trait && !contractAddress) {
						error("a <contractAddress> is required (or use --trait)");
						process.exit(1);
					}

					const outPath = resolve(options.output);

					let content: string;
					if (trait) {
						info(`Generating trait-scoped scaffold for ${trait}...`);
						content = await generateSubgraphScaffold({
							trait,
							balances: options.balances,
						});
					} else {
						const address = contractAddress as string;
						const network = inferNetwork(address) ?? "mainnet";
						const client = new StacksApiClient(network);
						info(
							`Fetching ABI for ${address} via ${client.describeContractInfoSource()}...`,
						);
						const contractInfo = await client.getContractInfo(address);
						const abi = parseApiResponse(contractInfo);
						info("Generating scaffold...");
						content = await generateSubgraphScaffold({
							contractId: address,
							abi,
							functions: options.functions
								?.split(",")
								.map((f) => f.trim())
								.filter(Boolean),
						});
					}

					const dir = resolve(outPath, "..");
					if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
					await writeTextFile(outPath, content);
					const packageState = ensureScaffoldPackageJson(dir);

					success(`Created ${outPath}`);
					if (packageState === "created") {
						const installCommand =
							PACKAGE_MANAGER_COMMANDS[detectPackageManager(dir)].install.join(
								" ",
							);
						if (options.install === false) {
							info(`Run: cd ${dir} && ${installCommand}`);
						} else {
							info(`Installing dependencies with ${installCommand}...`);
							try {
								await installScaffoldDependencies(dir);
							} catch (err) {
								error(
									`Dependency install failed: ${err instanceof Error ? err.message : String(err)}`,
								);
								info(`Run: cd ${dir} && ${installCommand}`);
								process.exit(1);
							}
						}
					}
					info(`Next: secondlayer subgraphs deploy ${options.output}`);
				} catch (err) {
					error(`Failed to scaffold subgraph: ${err}`);
					process.exit(1);
				}
			},
		);
}

/** Typed query-client codegen for a deployed subgraph, behind `secondlayer codegen client`. */
export async function runSubgraphClientCodegen(
	subgraphName: string,
	options: { output?: string },
): Promise<void> {
	try {
		if (!options.output) {
			error("--output <path> is required");
			process.exit(1);
		}

		const outPath = resolve(options.output);

		info(`Fetching subgraph metadata for "${subgraphName}"...`);
		const subgraphDetail = await getSubgraphApi(subgraphName);

		info("Generating typed client...");
		const content = await generateSubgraphConsumer(
			subgraphName,
			subgraphDetail,
		);

		const dir = resolve(outPath, "..");
		if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
		await writeTextFile(outPath, content);

		success(`Created ${outPath}`);
	} catch (err) {
		handleApiError(err, "generate subgraph client");
	}
}

/** Options for {@link runSubgraphSchemaCodegen}. */
export interface SubgraphSchemaCodegenOptions {
	target?: string;
	schema?: string;
	env?: string;
	output?: string;
	modelsOnly?: boolean;
	payloads?: boolean;
}

/**
 * ORM-schema (or print-payload) codegen for a subgraph file, behind
 * `secondlayer codegen subgraph`. `kysely` is the default target across every
 * codegen surface.
 */
export async function runSubgraphSchemaCodegen(
	file: string,
	options: SubgraphSchemaCodegenOptions,
	optionSource: (key: string) => string | undefined,
	defaultTarget: "prisma" | "kysely" = "kysely",
): Promise<void> {
	if (options.payloads) {
		const conflicts = ormFlagsConflictingWithPayloads(optionSource);
		if (conflicts.length > 0) {
			error(
				`--payloads cannot be combined with ${conflicts.join(", ")} — those flags apply to ORM targets only.`,
			);
			process.exit(1);
		}
		await runPayloadsCodegen(file, options.output);
		return;
	}
	try {
		const target = options.target ?? defaultTarget;
		if (target !== "prisma" && target !== "drizzle" && target !== "kysely") {
			error(
				`Unsupported --target "${target}" (supported: prisma, drizzle, kysely).`,
			);
			process.exit(1);
		}
		const absPath = resolve(file);
		if (!existsSync(absPath)) {
			error(`File not found: ${absPath}`);
			process.exit(1);
		}
		const { readFile } = await import("node:fs/promises");
		const { bundleSubgraphCode } = await import(
			"@secondlayer/subgraphs/bundler"
		);
		const {
			generatePrismaSchema,
			generateDrizzleSchema,
			generateKyselySchema,
		} = await import("@secondlayer/subgraphs");
		const { source } = await withDerivedAbis(await readFile(absPath, "utf8"));
		const bundled = await bundleSubgraphCode(source);
		const def: SubgraphDefinition = {
			name: bundled.name,
			description: bundled.description,
			sources: bundled.sources as unknown as SubgraphDefinition["sources"],
			schema: bundled.schema as SubgraphDefinition["schema"],
			handlers: {},
		};
		const out =
			target === "drizzle"
				? generateDrizzleSchema(def, { schemaName: options.schema })
				: target === "kysely"
					? generateKyselySchema(def, { schemaName: options.schema })
					: generatePrismaSchema(def, {
							schemaName: options.schema,
							datasourceEnv: options.env,
							modelsOnly: options.modelsOnly,
						});
		if (options.output) {
			await writeTextFile(resolve(options.output), out);
			success(`Wrote ${target} schema to ${options.output}`);
			const next =
				target === "prisma"
					? "point its datasource at your BYO database, then `prisma generate`."
					: target === "drizzle"
						? "point your Drizzle connection at your BYO database (treat tables read-only)."
						: "import the `DB` type into `new Kysely<DB>()` against your BYO database.";
			info(`Next: ${next}`);
		} else {
			process.stdout.write(out);
		}
	} catch (err) {
		error(`Failed to generate schema: ${err}`);
		process.exit(1);
	}
}
