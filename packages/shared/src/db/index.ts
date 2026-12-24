import { Kysely } from "kysely";
import { PostgresJSDialect } from "kysely-postgres-js";
import postgres from "postgres";
import { isProductionEnv } from "../env.ts";
import { logger } from "../logger.ts";
import { isPlatformMode } from "../mode.ts";
import { tlsOptions } from "./tls.ts";
import type { Database } from "./types.ts";

export type { Database } from "./types.ts";

const DEFAULT_URL = "postgresql://postgres:postgres@127.0.0.1:5440/secondlayer";

interface PoolEntry {
	db: Kysely<Database>;
	rawClient: ReturnType<typeof postgres>;
	/** Last access (ms) — drives LRU eviction of extra pools. */
	lastUsed: number;
	/** Monotonic counter as a tiebreaker; Date.now() can repeat under load. */
	seq: number;
}

/**
 * Cache of Kysely + raw postgres.js pools keyed by resolved URL.
 * Two getters resolving to the same URL share one entry (single pool) —
 * this is the single-DB backward-compat contract: when only `DATABASE_URL`
 * is set, `getSourceDb() === getTargetDb()` (zero regression vs. pre-dual-DB).
 *
 * Extra pools are bounded
 * (`DATABASE_MAX_POOLS`, default 25) with LRU eviction — the hot source/target
 * pools are never evicted.
 */
interface PoolRegistry {
	pools: Map<string, PoolEntry>;
	seq: number;
}

const POOL_REGISTRY_KEY = Symbol.for("secondlayer.shared.db.poolRegistry.v1");
const registry: PoolRegistry = ((globalThis as Record<symbol, unknown>)[
	POOL_REGISTRY_KEY
] as PoolRegistry | undefined) ?? {
	pools: new Map<string, PoolEntry>(),
	seq: 0,
};
(globalThis as Record<symbol, unknown>)[POOL_REGISTRY_KEY] = registry;
const pools = registry.pools;

const READ_POOL_PREFIX = "read:";
const READ_STATEMENT_TIMEOUT_MS = 30_000;
const IDLE_IN_TRANSACTION_TIMEOUT_MS = 600_000;

function maxPools(): number {
	return Number.parseInt(process.env.DATABASE_MAX_POOLS ?? "25", 10);
}

function evictIfNeeded(): void {
	if (pools.size <= maxPools()) return;
	const protectedUrls = new Set([
		resolveSourceUrl(),
		resolveTargetUrl(),
		READ_POOL_PREFIX + resolveSourceUrl(),
	]);
	let lruUrl: string | undefined;
	let lruEntry: PoolEntry | undefined;
	for (const [url, entry] of pools) {
		if (protectedUrls.has(url)) continue;
		if (
			!lruEntry ||
			entry.lastUsed < lruEntry.lastUsed ||
			(entry.lastUsed === lruEntry.lastUsed && entry.seq < lruEntry.seq)
		) {
			lruUrl = url;
			lruEntry = entry;
		}
	}
	if (!lruUrl || !lruEntry) return;
	pools.delete(lruUrl);
	const evicted = lruEntry;
	void evicted.db
		.destroy()
		.catch(() => {})
		.then(() => evicted.rawClient.end({ timeout: 5 }))
		.catch(() => {});
}

/** OSS: one application URL. SOURCE_/TARGET_ are hosted split only. */
export function applicationDatabaseUrl(): string {
	return process.env.DATABASE_URL || DEFAULT_URL;
}

/**
 * Canonical source-DB URL — the ONE place that decides it. Exported so a
 * LISTEN connection (`queue/listener.ts`) resolves the same database a write
 * through `getSourceDb()` commits to; a second, hand-duplicated resolution
 * that skips the `isPlatformMode()` gate silently listens on the wrong
 * database whenever a process isn't in platform mode but `SOURCE_DATABASE_URL`
 * happens to be set anyway (a shared env template, a staging box) — a NOTIFY
 * on the real (gated) URL then never reaches it.
 */
export function resolveSourceUrl(): string {
	return configuredSourceUrl() ?? DEFAULT_URL;
}

/** Canonical target-DB URL — see {@link resolveSourceUrl}. */
export function resolveTargetUrl(): string {
	return configuredTargetUrl() ?? DEFAULT_URL;
}

/** The source URL the environment actually names, or undefined: unlike
 *  {@link resolveSourceUrl} it never falls back to the dev default, so a tool
 *  that writes (migrate) can refuse instead of touching a database nobody
 *  configured. */
export function configuredSourceUrl(): string | undefined {
	if (!isPlatformMode()) return process.env.DATABASE_URL || undefined;
	return (
		process.env.SOURCE_DATABASE_URL || process.env.DATABASE_URL || undefined
	);
}

/** See {@link configuredSourceUrl}. */
export function configuredTargetUrl(): string | undefined {
	if (!isPlatformMode()) return process.env.DATABASE_URL || undefined;
	return (
		process.env.TARGET_DATABASE_URL || process.env.DATABASE_URL || undefined
	);
}

/** Host[:port]/dbname for a connection URL — credentials stripped. Exported
 *  so anything logging which database it connected to (a LISTEN channel's
 *  startup log, an ops health check) can describe it without ever printing a
 *  password. */
export function describeDbUrl(url: string): string {
	try {
		const u = new URL(url);
		return `${u.hostname}${u.port ? `:${u.port}` : ""}${u.pathname}`;
	} catch {
		return "invalid-url";
	}
}

let warnedDefaultUrlFallthrough = false;

/**
 * Test-run guard for the plain "no DB env at all" case, which `assertDbSplit`
 * deliberately does not cover (it only fires when a SPLIT is requested).
 *
 * Without any of the three URL vars, every getter resolves to the built-in
 * dev `DEFAULT_URL`. In a test run that means one of two silent outcomes: the
 * suite's own `skipIf(!process.env.DATABASE_URL)` guard disables it entirely,
 * or an unguarded test connects to whatever Postgres happens to be on
 * 127.0.0.1:5440. Both exit 0 and read as "tests passed".
 *
 * Fires at MODULE LOAD, not from a getter: DB-backed suites guard `getDb()`
 * behind their own `skipIf`, so when the env is missing no getter is ever
 * called — import is the only point where this is still observable.
 *
 * Gated to `NODE_ENV=test` on purpose. `@secondlayer/shared` is published, and
 * the published CLI falls back to `DEFAULT_URL` (the repo's dev compose) when
 * `DATABASE_URL` is unset. Its users must see nothing. Fail-soft: warns,
 * never throws, matching `assertDbSplit`'s contract.
 */
function warnIfTestRunFallsThroughToDefault(): void {
	if (warnedDefaultUrlFallthrough) return;
	// Runtime read — inlining `process.env.NODE_ENV` gets constant-folded into
	// the shipped dist, freezing this to a build-time literal. See env.ts.
	// biome-ignore lint/complexity/useLiteralKeys: bracket access is deliberate — dot-access gets constant-folded by the bundler.
	if (process.env["NODE_ENV"] !== "test") return;
	if (
		process.env.DATABASE_URL ||
		process.env.SOURCE_DATABASE_URL ||
		process.env.TARGET_DATABASE_URL
	) {
		return;
	}
	warnedDefaultUrlFallthrough = true;
	console.warn(
		`⚠️  DATABASE_URL unset — falling through to the built-in DEFAULT_URL (${describeDbUrl(
			DEFAULT_URL,
		)}). Database-backed tests will skip or hit the wrong Postgres. Copy .env.example to .env in this package (see \`bun run db\`).`,
	);
}

warnIfTestRunFallsThroughToDefault();

export interface DbSplitStatus {
	/** "split" when source/target resolve to different DBs, else "single". */
	mode: "split" | "single";
	/** True when the chain/control split is live (distinct DBs). */
	active: boolean;
	/** SOURCE host[:port]/dbname (no credentials). */
	sourceDb: string;
	/** TARGET host[:port]/dbname (no credentials). */
	targetDb: string;
}

/**
 * Resolved source/target DB identity for status/health surfaces. Lets operators
 * see whether the chain/control split is live or dormant (collapsed to one DB)
 * without shelling in. Credentials are never exposed — host/db only.
 *
 * `active` is a STRING-IDENTITY check on the two URLs: it can't catch two
 * distinct URLs that alias the same physical instance (e.g. `postgres` vs
 * `127.0.0.1`, or a swapped/wrong host). Treat `active: true` as "configured
 * for split", not a proof of physical isolation.
 */
export function getDbSplitStatus(): DbSplitStatus {
	const source = resolveSourceUrl();
	const target = resolveTargetUrl();
	const active = source !== target;
	return {
		mode: active ? "split" : "single",
		active,
		sourceDb: describeDbUrl(source),
		targetDb: describeDbUrl(target),
	};
}

/**
 * Boot guard for the chain/control DB split. Surfaces three misconfigurations
 * loudly — throws in production when a split is requested but misconfigured:
 *
 *  1. Silent wrong-DB: a split is requested (one of SOURCE_/TARGET_ set) but
 *     `DATABASE_URL` is absent (the split-prod default) and the OTHER var is
 *     unset, so it falls through to the built-in dev `DEFAULT_URL` — about to
 *     read/write a real-but-wrong database. Throws in prod.
 *  2. Collapsed split: both vars set but resolve to the same DB (typo, or a
 *     stray `DATABASE_URL` masking the intent). Throws in prod.
 *  3. Dormant split (prod only): neither var set, so all services share one
 *     Postgres failure domain. Warns, never throws.
 */
export function assertDbSplit(): void {
	const isProd = isProductionEnv();
	const wantsSplit = !!(
		process.env.SOURCE_DATABASE_URL || process.env.TARGET_DATABASE_URL
	);
	const databaseUrlSet = !!process.env.DATABASE_URL;
	const source = resolveSourceUrl();
	const target = resolveTargetUrl();

	if (
		wantsSplit &&
		!databaseUrlSet &&
		(source === DEFAULT_URL || target === DEFAULT_URL)
	) {
		const which =
			source === DEFAULT_URL ? "SOURCE_DATABASE_URL" : "TARGET_DATABASE_URL";
		const msg = `${which} unset and DATABASE_URL absent — resolving to built-in DEFAULT_URL; refusing to silently use the wrong database`;
		if (isProd) {
			console.error(`❌ ${msg}`);
			throw new Error(msg);
		}
		console.warn(`⚠️  ${msg}`);
		return;
	}

	if (!wantsSplit) {
		if (isProd) {
			console.warn(
				"⚠️  DB split dormant — all services share one Postgres failure domain (SOURCE_/TARGET_DATABASE_URL unset)",
			);
		}
		return;
	}

	if (source === target) {
		const msg =
			"DB split requested but SOURCE_DATABASE_URL === TARGET_DATABASE_URL (check for a typo or a stray DATABASE_URL fallback)";
		if (isProd) {
			console.error(`❌ ${msg}`);
			throw new Error(msg);
		}
		console.warn(`⚠️  ${msg}`);
	}
}

function getOrCreatePool(
	url: string,
	options: { key?: string; statementTimeoutMs?: number } = {},
): PoolEntry {
	const key = options.key ?? url;
	const existing = pools.get(key);
	if (existing) {
		existing.lastUsed = Date.now();
		existing.seq = registry.seq++;
		return existing;
	}

	const poolMax = Number.parseInt(process.env.DATABASE_POOL_MAX ?? "20", 10);
	const idleTimeout = Number.parseInt(
		process.env.DATABASE_IDLE_TIMEOUT ?? "60",
		10,
	);
	const rawClient = postgres(url, {
		max: poolMax,
		idle_timeout: idleTimeout,
		connection: {
			idle_in_transaction_session_timeout: IDLE_IN_TRANSACTION_TIMEOUT_MS,
			...(options.statementTimeoutMs
				? { statement_timeout: options.statementTimeoutMs }
				: {}),
		},
		...tlsOptions(url),
	});
	const db = new Kysely<Database>({
		dialect: new PostgresJSDialect({ postgres: rawClient }),
		log: (event) => {
			if (event.level !== "error") return;
			const err = event.error as {
				code?: string;
				message?: string;
			} | null;
			if (err?.code !== "42P10") return;
			logger.warn("db.on_conflict_constraint_missing", {
				code: err.code,
				message: err.message,
				sql: event.query.sql,
				params: event.query.parameters,
			});
		},
	});
	const entry: PoolEntry = {
		db,
		rawClient,
		lastUsed: Date.now(),
		seq: registry.seq++,
	};
	pools.set(key, entry);
	evictIfNeeded();
	return entry;
}

/**
 * Kysely instance for the SOURCE DB (block/tx/event reads from the shared
 * indexer). Resolution: `SOURCE_DATABASE_URL || DATABASE_URL`.
 */
export function getSourceDb(): Kysely<Database> {
	return getOrCreatePool(resolveSourceUrl()).db;
}

/**
 * Source DB pool whose statements are cancelled after 30 s. Public API reads
 * use this; the indexer and decoders keep the uncapped `getSourceDb()`.
 */
export function getSourceReadDb(): Kysely<Database> {
	const url = resolveSourceUrl();
	return getOrCreatePool(url, {
		key: READ_POOL_PREFIX + url,
		statementTimeoutMs: READ_STATEMENT_TIMEOUT_MS,
	}).db;
}

/**
 * Kysely instance for the TARGET DB (subgraph schemas, subgraphs table,
 * account-scoped data — tenant-side writes). Resolution:
 * `TARGET_DATABASE_URL || DATABASE_URL`.
 */
export function getTargetDb(): Kysely<Database> {
	return getOrCreatePool(resolveTargetUrl()).db;
}

/**
 * Backward-compat alias for `getTargetDb()`. Accepts an optional
 * `connectionString` override used by seed/test helpers — when supplied,
 * bypasses env resolution and uses the provided URL directly (still cached).
 */
export function getDb(connectionString?: string): Kysely<Database> {
	if (connectionString) return getOrCreatePool(connectionString).db;
	return getTargetDb();
}

/**
 * Raw postgres.js client for dynamic schema DDL (CREATE SCHEMA, DROP, etc.).
 * Defaults to the target role (tenant schemas live in the target DB).
 */
export function getRawClient(
	role: "source" | "target" = "target",
): ReturnType<typeof postgres> {
	const url = role === "source" ? resolveSourceUrl() : resolveTargetUrl();
	return getOrCreatePool(url).rawClient;
}

/** Close all DB connection pools. Call in CLI commands to allow process exit. */
export async function closeDb(): Promise<void> {
	for (const entry of pools.values()) {
		await entry.db.destroy();
		await entry.rawClient.end();
	}
	pools.clear();
}

const DEFAULT_CLOSE_DB_TIMEOUT_MS = 30_000;

/**
 * `closeDb()`, but never let it block process exit past `timeoutMs`.
 *
 * 2026-09-28: a canonical export printed its summary and then sat idle for 20
 * minutes — 0% CPU, `wchan=ep_poll`, one open socket — stuck in `await
 * closeDb()`. Only the wrapper's own 6h timeout moved things along. A driver
 * holding a socket open past `.destroy()`/`.end()` finishing (or never
 * finishing at all) must not stop a one-shot script from exiting once its
 * actual work is done.
 */
export async function closeDbOrTimeout(
	timeoutMs: number = DEFAULT_CLOSE_DB_TIMEOUT_MS,
	/** Test seam; production callers leave this unset. */
	closeFn: () => Promise<void> = closeDb,
): Promise<void> {
	await Promise.race([
		closeFn(),
		new Promise<void>((resolve) => setTimeout(resolve, timeoutMs)),
	]);
}

import { sql } from "kysely";
export { sql };
export * from "./types.ts";
export type { DbReadRow, NumericAsText } from "./read-row.ts";
export {
	SOURCE_READ_COLUMNS,
	SOURCE_READ_TYPES,
	SOURCE_READ_PKS,
	type IndexColumn,
	type IndexColumnType,
	type IndexPrimaryKey,
} from "./source-read-columns.ts";
export { jsonb, parseJsonb } from "./jsonb.ts";
export {
	getMigrationRole,
	onChainPlane,
	onControlPlane,
	setMigrationRole,
} from "./migration-role.ts";
export type { MigrationRole } from "./migration-role.ts";
export { TABLE_TO_DB } from "./table-plane.ts";
export type {
	DbPlane,
	SourceDatabase,
	SourceTableName,
	TargetDatabase,
	TargetTableName,
} from "./table-plane.ts";
