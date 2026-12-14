import { resolveAccountKey } from "@secondlayer/sdk";
import type { Command } from "commander";
import {
	type HttpOptions,
	httpArchiveOps,
	resolveArchiveOpsUrl,
} from "../lib/http.ts";
import {
	blue,
	confirmDestructive,
	formatTable,
	info,
	error as logError,
	note,
	output,
	success,
	warn,
	writeData,
} from "../lib/output.ts";
import { type Session, readSession, writeSession } from "../lib/session.ts";

/** One row of `GET /api/keys`. */
export interface ListedKey {
	id: string;
	prefix: string;
	name: string | null;
	status: string;
	product: string;
	tier: string | null;
	createdAt: string;
	lastUsedAt: string | null;
	expiresAt: string | null;
	scopes?: string[];
	monthlyCapCents?: number | null;
	allowedSubgraph?: string | null;
	rowsDaily: number[];
	rows30d: number;
}

/** The `201` body of `POST /api/keys/{id}/rotate`. */
export interface RotatedKey {
	key: string;
	prefix: string;
	id: string;
	name: string | null;
	product: string;
	tier: string | null;
	createdAt: string;
	rotatedFrom: string;
}

/** The `201` body of `POST /api/keys`. */
export interface CreatedKey {
	key: string;
	prefix: string;
	id: string;
	product: string;
	tier: string | null;
	scopes?: string[];
	monthlyCapCents?: number | null;
	allowedSubgraph?: string | null;
	createdAt: string;
}

export const KEY_SCOPES = ["read-only", "builder", "admin"] as const;
export type KeyScope = (typeof KEY_SCOPES)[number];

const SUBGRAPH_NAME_RE = /^[a-z0-9][a-z0-9_-]{0,53}$/;

export interface CreateKeyOptions {
	name?: string;
	scope?: string;
	cap?: string;
	subgraph?: string;
	json?: boolean;
}

/** The `POST /api/keys` body for `keys create`'s flags; throws on a bad flag. */
export function createKeyBody(opts: CreateKeyOptions): {
	name?: string;
	scope?: KeyScope;
	monthlyCapCents?: number;
	allowedSubgraph?: string;
} {
	const body: {
		name?: string;
		scope?: KeyScope;
		monthlyCapCents?: number;
		allowedSubgraph?: string;
	} = {};
	if (opts.name !== undefined) body.name = opts.name;
	if (opts.scope !== undefined) {
		if (!(KEY_SCOPES as readonly string[]).includes(opts.scope)) {
			throw new Error(
				`--scope must be one of ${KEY_SCOPES.join(", ")}. Got "${opts.scope}".`,
			);
		}
		body.scope = opts.scope as KeyScope;
	}
	if (opts.subgraph !== undefined) {
		if (!SUBGRAPH_NAME_RE.test(opts.subgraph)) {
			throw new Error(
				`--subgraph must be a lowercase subgraph name. Got "${opts.subgraph}".`,
			);
		}
		if (body.scope !== undefined && body.scope !== "read-only") {
			throw new Error("--subgraph requires --scope read-only");
		}
		body.scope = "read-only";
		body.allowedSubgraph = opts.subgraph;
	}
	if (opts.cap !== undefined) {
		const usd = Number(opts.cap.replace(/^\$/, ""));
		const cents = Math.round(usd * 100);
		if (!Number.isFinite(usd) || cents < 1) {
			throw new Error(
				`--cap is a monthly USD amount, at least 0.01. Got "${opts.cap}".`,
			);
		}
		body.monthlyCapCents = cents;
	}
	return body;
}

function describeAccess(
	scopes: string[] | undefined,
	allowedSubgraph?: string | null,
): string {
	const base =
		!scopes || scopes.includes("keys")
			? "admin"
			: scopes.includes("write")
				? "builder"
				: "read-only";
	return allowedSubgraph ? `${base} (subgraph: ${allowedSubgraph})` : base;
}

function describeCap(cents: number | null | undefined): string {
	return cents == null ? "no cap" : `$${(cents / 100).toFixed(2)}/month`;
}

/** The `200` body of `DELETE /api/keys/{id}`. */
export interface RevokedKey {
	revoked: boolean;
	id: string;
}

/** I/O seams for `keys create` and `keys revoke`; real by default. */
export interface KeysDeps {
	http: <T>(path: string, opts?: HttpOptions) => Promise<T>;
	login: Partial<RotationDeps>;
}

const DEFAULT_KEYS_DEPS: KeysDeps = { http: httpArchiveOps, login: {} };

const MIN_ID_REF_LENGTH = 8;

/** Only active account keys can be rotated or revoked. */
export function rotatableKeys(keys: ListedKey[]): ListedKey[] {
	return keys.filter((k) => k.status === "active" && k.product === "account");
}

function describeKey(key: ListedKey): string {
	return `${key.id.slice(0, 8)} ${key.name ?? "(unnamed)"}`;
}

/** Match by id (full, or 8+ leading characters), then prefix, then name. */
export function resolveKeyRef(keys: ListedKey[], ref: string): ListedKey {
	const candidates = rotatableKeys(keys);
	const barePrefix = ref.replace(/…$/, "");
	const kinds: ((k: ListedKey) => boolean)[] = [
		(k) =>
			k.id === ref || (ref.length >= MIN_ID_REF_LENGTH && k.id.startsWith(ref)),
		(k) => k.prefix === barePrefix,
		(k) => k.name === ref,
	];
	for (const matches of kinds) {
		const found = candidates.filter(matches);
		if (found.length === 1) return found[0] as ListedKey;
		if (found.length > 1) {
			throw new Error(
				`"${ref}" matches ${found.length} keys: ${found.map(describeKey).join(", ")}. Use an id.`,
			);
		}
	}
	throw new Error(
		`No active account key matches "${ref}". Run: secondlayer keys list`,
	);
}

export interface RotationDeps {
	apiUrl: string;
	readSession: (apiUrl: string) => Promise<Session | null>;
	writeSession: (session: Session, apiUrl: string) => Promise<void>;
	envKey: string | undefined;
}

/**
 * A key stored by `login --with-token` is the key that was just rotated away:
 * swap in the new one. Browser-login tokens (`ss-sl_`) are unaffected. An env
 * key can't be edited from here, so report it as stale.
 */
export async function applyRotationToLogin(
	prefix: string,
	newKey: string,
	deps: Partial<RotationDeps> = {},
): Promise<{ loginUpdated: boolean; envStale: boolean }> {
	const apiUrl = deps.apiUrl ?? resolveArchiveOpsUrl();
	const read = deps.readSession ?? readSession;
	const write = deps.writeSession ?? writeSession;
	const envKey = "envKey" in deps ? deps.envKey : resolveAccountKey();
	if (!prefix) return { loginUpdated: false, envStale: false };

	let loginUpdated = false;
	const session = await read(apiUrl);
	if (session?.token.startsWith(prefix)) {
		await write({ ...session, token: newKey }, apiUrl);
		loginUpdated = true;
	}
	return { loginUpdated, envStale: envKey?.startsWith(prefix) ?? false };
}

/**
 * `applyRotationToLogin` that cannot throw. By the time it runs the old key is
 * already revoked, so a failed login write (disk full, permissions) must not
 * stop the new key from printing: the error comes back for a warning instead.
 */
export async function saveRotatedLogin(
	prefix: string,
	newKey: string,
	deps: Partial<RotationDeps> = {},
): Promise<{ loginUpdated: boolean; envStale: boolean; loginError?: string }> {
	try {
		return await applyRotationToLogin(prefix, newKey, deps);
	} catch (err) {
		const envKey = "envKey" in deps ? deps.envKey : resolveAccountKey();
		return {
			loginUpdated: false,
			envStale: Boolean(prefix) && (envKey?.startsWith(prefix) ?? false),
			loginError: err instanceof Error ? err.message : String(err),
		};
	}
}

/**
 * Whether the saved CLI login or `SECONDLAYER_API_KEY` holds the key with this
 * prefix. A login that can't be read counts as not using it.
 */
export async function keyInUse(
	prefix: string,
	deps: Partial<RotationDeps> = {},
): Promise<{ login: boolean; env: boolean }> {
	const apiUrl = deps.apiUrl ?? resolveArchiveOpsUrl();
	const read = deps.readSession ?? readSession;
	const envKey = "envKey" in deps ? deps.envKey : resolveAccountKey();
	if (!prefix) return { login: false, env: false };
	const session = await read(apiUrl).catch(() => null);
	return {
		login: session?.token.startsWith(prefix) ?? false,
		env: envKey?.startsWith(prefix) ?? false,
	};
}

function fail(err: unknown): never {
	if (err instanceof Error) {
		logError(err.message);
		process.exit(1);
	}
	throw err;
}

async function fetchKeys(
	http: KeysDeps["http"] = httpArchiveOps,
): Promise<ListedKey[]> {
	const res = await http<{ keys: ListedKey[] }>("/api/keys");
	return res.keys;
}

async function runList(opts: { json?: boolean }): Promise<void> {
	let keys: ListedKey[];
	try {
		keys = rotatableKeys(await fetchKeys());
	} catch (err) {
		fail(err);
	}
	output({
		json: opts.json,
		data: {
			keys: keys.map(({ rowsDaily: _rowsDaily, ...rest }) => rest),
		},
		human: () => {
			if (keys.length === 0) {
				note("No active account keys. Run: secondlayer keys create");
				return;
			}
			console.log(
				formatTable(
					["ID", "NAME", "KEY", "SCOPE", "CAP", "LAST READ", "ROWS 30D"],
					keys.map((k) => [
						k.id.slice(0, 8),
						k.name ?? "(unnamed)",
						`${k.prefix}…`,
						describeAccess(k.scopes, k.allowedSubgraph),
						describeCap(k.monthlyCapCents),
						k.lastUsedAt ?? "never",
						k.rows30d.toLocaleString("en-US"),
					]),
				),
			);
		},
	});
}

async function runRotate(
	ref: string,
	opts: { yes?: boolean; json?: boolean },
): Promise<void> {
	let target: ListedKey;
	try {
		target = resolveKeyRef(await fetchKeys(), ref);
	} catch (err) {
		fail(err);
	}
	const label = target.name ?? "(unnamed)";
	const ok = await confirmDestructive({
		message: `Rotate "${label}" (${target.prefix}…)? Anything using it gets a 401 at once.`,
		yes: opts.yes,
	});
	if (!ok) {
		info("Cancelled");
		return;
	}

	let rotated: RotatedKey;
	try {
		rotated = await httpArchiveOps<RotatedKey>(
			`/api/keys/${target.id}/rotate`,
			{ method: "POST", body: {} },
		);
	} catch (err) {
		fail(err);
	}

	// The old key is already revoked, so a login update that fails must never
	// stop the new key from printing below: saveRotatedLogin reports instead.
	const { loginUpdated, envStale, loginError } = await saveRotatedLogin(
		target.prefix,
		rotated.key,
	);

	if (opts.json) {
		writeData(JSON.stringify({ ...rotated, loginUpdated }, null, 2));
	} else {
		success(`Rotated ${blue(label)}. The old key has stopped working.`);
		writeData(rotated.key);
		note("Shown once. Copy it now.");
	}
	if (loginError) {
		warn(
			`Couldn't update your CLI login: ${loginError}. Run: secondlayer login --with-token`,
		);
	}
	if (loginUpdated) info("Updated your CLI login to the new key.");
	if (envStale) warn("SECONDLAYER_API_KEY still holds the old key. Update it.");
}

/** `keys create`: mint an account key and print its secret once. */
export async function runCreate(
	opts: CreateKeyOptions,
	deps: KeysDeps = DEFAULT_KEYS_DEPS,
): Promise<void> {
	let created: CreatedKey;
	try {
		created = await deps.http<CreatedKey>("/api/keys", {
			method: "POST",
			body: createKeyBody(opts),
		});
	} catch (err) {
		fail(err);
	}

	if (opts.json) {
		writeData(JSON.stringify(created, null, 2));
		return;
	}
	success(
		`Created ${blue(opts.name ?? "(unnamed)")} (${created.prefix}…), ${describeAccess(created.scopes, created.allowedSubgraph)}, ${describeCap(created.monthlyCapCents)}.`,
	);
	writeData(created.key);
	note("Shown once. Copy it now.");
}

/** `keys revoke`: stop a key working at once, after confirmation. */
export async function runRevoke(
	ref: string,
	opts: { yes?: boolean; json?: boolean },
	deps: KeysDeps = DEFAULT_KEYS_DEPS,
): Promise<void> {
	let target: ListedKey;
	try {
		target = resolveKeyRef(await fetchKeys(deps.http), ref);
	} catch (err) {
		fail(err);
	}
	const label = target.name ?? "(unnamed)";
	const ok = await confirmDestructive({
		message: `Revoke "${label}" (${target.prefix}…)? Anything using it gets a 401 at once. This cannot be undone.`,
		yes: opts.yes,
	});
	if (!ok) {
		info("Cancelled");
		return;
	}

	let revoked: RevokedKey;
	try {
		revoked = await deps.http<RevokedKey>(`/api/keys/${target.id}`, {
			method: "DELETE",
		});
	} catch (err) {
		fail(err);
	}

	const inUse = await keyInUse(target.prefix, deps.login);

	if (opts.json) {
		writeData(
			JSON.stringify(
				{
					...revoked,
					prefix: target.prefix,
					name: target.name,
					loginRevoked: inUse.login,
				},
				null,
				2,
			),
		);
	} else {
		success(
			`Revoked ${blue(label)} (${target.prefix}…). It has stopped working.`,
		);
	}
	if (inUse.login) {
		warn("Your CLI login used this key. Run: secondlayer login");
	}
	if (inUse.env) {
		warn("SECONDLAYER_API_KEY holds the revoked key. Replace or unset it.");
	}
}

export function registerKeysCommand(program: Command): void {
	const keys = program.command("keys").description("Manage account keys");

	keys
		.command("list")
		.alias("ls")
		.description("List your active account keys")
		.option("--json", "Output as JSON")
		.action((opts: { json?: boolean }) => runList(opts));

	keys
		.command("create")
		.description("Create an account key; its secret is shown once")
		.option("--name <name>", "Label for the key")
		.option(
			"--scope <scope>",
			"read-only, builder (reads and deploys) or admin (also manages keys)",
		)
		.option("--cap <usd>", "Most the key may spend per month, in USD")
		.option(
			"--subgraph <name>",
			"Pin a read-only key to GET/HEAD on /v1/subgraphs/<name>/*",
		)
		.option("--json", "Output as JSON")
		.action((opts: CreateKeyOptions) => runCreate(opts));

	keys
		.command("rotate <ref>")
		.description("Replace a key's secret; the old one stops working at once")
		.option("-y, --yes", "Skip confirmation")
		.option("--json", "Output as JSON")
		.action((ref: string, opts: { yes?: boolean; json?: boolean }) =>
			runRotate(ref, opts),
		);

	keys
		.command("revoke <ref>")
		.description("Revoke a key; it stops working at once")
		.option("-y, --yes", "Skip confirmation")
		.option("--json", "Output as JSON")
		.action((ref: string, opts: { yes?: boolean; json?: boolean }) =>
			runRevoke(ref, opts),
		);
}
