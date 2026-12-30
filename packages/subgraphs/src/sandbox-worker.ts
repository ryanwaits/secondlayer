import { createHash } from "node:crypto";
import vm from "node:vm";
import {
	type BlockMeta,
	type BlockMetaInput,
	type TxMeta,
	type WriteOp,
	withBlockUtcFields,
} from "./runtime/context.ts";
import { NondeterminismError, checkRowValues } from "./runtime/realm.ts";
import {
	DEFAULT_SANDBOX_EVENT_TIMEOUT_MS,
	MAX_SANDBOX_BATCH_TIMEOUT_MS,
	MAX_SANDBOX_EVENT_TIMEOUT_MS,
	type SandboxBlockRequest,
	type SandboxBlockResponse,
	type SandboxErrorCode,
	type SandboxEventError,
	type SandboxTxOps,
	deserializeSandboxJson,
	parseSandboxBlockRequest,
	serializeSandboxJson,
} from "./runtime/sandbox-protocol.ts";
import { effectiveUniqueKeys } from "./schema/generator.ts";
import type {
	SubgraphContext as SubgraphContextInterface,
	SubgraphSchema,
} from "./types.ts";
import {
	ALLOWED_GLOBALS,
	ALLOWED_MATH,
	FORBIDDEN_GLOBALS,
	LOCALE_METHODS,
} from "./verification.ts";

const DEFAULT_PORT = 3890;
const DEFAULT_MAX_BATCHES = 500;
const MAX_TRANSFORM_CACHE = 128;

const HOST_GLOBALS = [
	"ArrayBuffer",
	"DataView",
	"Int8Array",
	"Uint8Array",
	"Uint8ClampedArray",
	"Int16Array",
	"Uint16Array",
	"Int32Array",
	"Uint32Array",
	"Float16Array",
	"Float32Array",
	"Float64Array",
	"BigInt64Array",
	"BigUint64Array",
	"TextEncoder",
	"TextDecoder",
	"atob",
	"btoa",
] as const;

class SharedReadUnsupportedError extends Error {
	override name = "SharedReadUnsupportedError";
}

function validateColumnName(name: string): void {
	if (!/^[a-z_][a-z0-9_]*$/i.test(name)) {
		throw new Error(`Invalid column name: ${name}`);
	}
}

function isSystemColumn(col: string): boolean {
	return col.startsWith("_");
}

function stripControlKeys(
	data: Record<string, unknown>,
): Record<string, unknown> {
	const { _upsert_keys: _a, ...clean } = data;
	return clean;
}

function valEq(a: unknown, b: unknown): boolean {
	if (a === b) return true;
	if (a == null || b == null) return false;
	return String(a) === String(b);
}

function rowMatches(
	row: Record<string, unknown>,
	where: Record<string, unknown>,
): boolean {
	return Object.entries(where).every(([k, v]) => valEq(row[k], v));
}

function toBigIntOr0(v: unknown): bigint {
	if (typeof v === "bigint") return v;
	if (v == null) return 0n;
	try {
		return BigInt(String(v));
	} catch {
		return 0n;
	}
}

function applyOpToRow(
	op: WriteOp,
	row: Record<string, unknown> | null,
	where: Record<string, unknown>,
): Record<string, unknown> | null {
	const upsertKeys = op.data._upsert_keys as string[] | undefined;
	const clean = stripControlKeys(op.data);

	switch (op.kind) {
		case "insert": {
			if (row) {
				if (upsertKeys?.every((k) => valEq(row[k], clean[k]))) {
					const merged = { ...row };
					for (const [k, v] of Object.entries(clean)) {
						if (!upsertKeys.includes(k) && !isSystemColumn(k)) merged[k] = v;
					}
					return merged;
				}
				return row;
			}
			return rowMatches(clean, where) ? { ...clean } : null;
		}
		case "increment": {
			const deltas = op.set ?? {};
			if (row) {
				if (upsertKeys?.every((k) => valEq(row[k], clean[k]))) {
					const merged = { ...row };
					for (const [col, d] of Object.entries(deltas)) {
						merged[col] = toBigIntOr0(merged[col]) + toBigIntOr0(d);
					}
					return merged;
				}
				return row;
			}
			if (!rowMatches(clean, where)) return null;
			const created: Record<string, unknown> = { ...clean };
			for (const [col, d] of Object.entries(deltas)) {
				created[col] = toBigIntOr0(d);
			}
			return created;
		}
		case "update":
			return row && rowMatches(row, op.data)
				? { ...row, ...(op.set ?? {}) }
				: row;
		case "delete":
			return row && rowMatches(row, op.data) ? null : row;
	}
}

class SandboxRecordingContext implements SubgraphContextInterface {
	readonly block: BlockMeta;
	private _tx: TxMeta;
	private readonly schema: SubgraphSchema;
	readonly ops: WriteOp[] = [];

	private readonly resolveRealmPromise: <T>(value: T) => Promise<T>;
	private readonly rejectRealmPromise: (reason: unknown) => Promise<never>;
	abortError: Error | null = null;

	constructor(
		schema: SubgraphSchema,
		block: BlockMetaInput,
		tx: TxMeta,
		resolveRealmPromise: <T>(value: T) => Promise<T>,
		rejectRealmPromise: (reason: unknown) => Promise<never>,
	) {
		this.schema = schema;
		this.block = withBlockUtcFields(block);
		this._tx = tx;
		this.resolveRealmPromise = resolveRealmPromise;
		this.rejectRealmPromise = rejectRealmPromise;
	}

	get tx(): TxMeta {
		return this._tx;
	}

	get client(): never {
		throw new NondeterminismError(
			"ctx.client: contract reads are not supported in shared sandbox",
		);
	}

	setTx(tx: TxMeta): void {
		this._tx = tx;
	}

	checkpoint(): number {
		return this.ops.length;
	}

	rollbackTo(index: number): void {
		if (index < 0 || index > this.ops.length) return;
		this.ops.length = index;
	}

	private validateTable(table: string): void {
		if (!Object.prototype.hasOwnProperty.call(this.schema, table)) {
			throw new Error(
				`Table "${table}" not found in subgraph schema. Available: [${Object.keys(this.schema).join(", ")}]`,
			);
		}
	}

	insert(table: string, row: Record<string, unknown>): void {
		this.validateTable(table);
		checkRowValues(`insert ${table}`, row);
		for (const col of Object.keys(row)) validateColumnName(col);
		this.ops.push({
			kind: "insert",
			table,
			data: { ...row, _block_height: this.block.height, _tx_id: this._tx.txId },
		});
	}

	update(
		table: string,
		where: Record<string, unknown>,
		set: Record<string, unknown>,
	): void {
		this.validateTable(table);
		checkRowValues(`update ${table}`, where);
		checkRowValues(`update ${table}`, set);
		for (const col of Object.keys(where)) validateColumnName(col);
		for (const col of Object.keys(set)) validateColumnName(col);
		this.ops.push({
			kind: "update",
			table,
			data: { ...where },
			set: { ...set },
		});
	}

	upsert(
		table: string,
		key: Record<string, unknown>,
		row: Record<string, unknown>,
	): void {
		this.validateTable(table);
		checkRowValues(`upsert ${table}`, key);
		checkRowValues(`upsert ${table}`, row);
		const tableDef = this.schema[table];
		if (!tableDef) return;
		const keyColumns = Object.keys(key);
		for (const col of keyColumns) validateColumnName(col);
		for (const col of Object.keys(row)) validateColumnName(col);

		const hasUniqueConstraint = effectiveUniqueKeys(tableDef).some(
			(uk) =>
				uk.length === keyColumns.length &&
				uk.every((c) => keyColumns.includes(c)),
		);
		if (!hasUniqueConstraint) {
			throw new Error(
				`upsert("${table}") requires a uniqueKeys constraint on [${keyColumns.join(", ")}]`,
			);
		}

		this.ops.push({
			kind: "insert",
			table,
			data: {
				...key,
				...row,
				_block_height: this.block.height,
				_tx_id: this._tx.txId,
				_upsert_keys: keyColumns,
			},
		});
	}

	delete(table: string, where: Record<string, unknown>): void {
		this.validateTable(table);
		checkRowValues(`delete ${table}`, where);
		for (const col of Object.keys(where)) validateColumnName(col);
		this.ops.push({ kind: "delete", table, data: { ...where } });
	}

	increment(
		table: string,
		key: Record<string, unknown>,
		deltas: Record<string, bigint | number>,
	): void {
		this.validateTable(table);
		checkRowValues(`increment ${table}`, key);
		checkRowValues(`increment ${table}`, deltas);
		const tableDef = this.schema[table];
		const keyColumns = Object.keys(key);
		for (const col of keyColumns) validateColumnName(col);

		const hasUniqueConstraint = (
			tableDef ? effectiveUniqueKeys(tableDef) : []
		).some(
			(uk) =>
				uk.length === keyColumns.length &&
				uk.every((c) => keyColumns.includes(c)),
		);
		if (!hasUniqueConstraint) {
			throw new Error(
				`increment("${table}") requires a uniqueKeys constraint on [${keyColumns.join(", ")}]`,
			);
		}
		for (const [col, v] of Object.entries(deltas)) {
			validateColumnName(col);
			if (keyColumns.includes(col)) {
				throw new Error(`increment("${table}"): "${col}" is a key column`);
			}
			if (typeof v !== "bigint" && typeof v !== "number") {
				throw new Error(
					`increment("${table}"): delta for "${col}" must be bigint or number`,
				);
			}
		}
		this.ops.push({
			kind: "increment",
			table,
			data: {
				...key,
				_block_height: this.block.height,
				_tx_id: this._tx.txId,
				_upsert_keys: keyColumns,
			},
			set: { ...deltas },
		});
	}

	findOne(
		table: string,
		where: Record<string, unknown>,
	): Promise<Record<string, unknown> | null> {
		this.validateTable(table);
		let row: Record<string, unknown> | null = null;
		for (const op of this.ops) {
			if (op.table !== table) continue;
			row = applyOpToRow(op, row, where);
		}
		if (row !== null) return this.resolveRealmPromise(row);
		const err = new SharedReadUnsupportedError(
			`ctx.findOne("${table}") missed in-block cache; shared tier supports pure write/upsert/increment/delete handlers. Graduate to a dedicated stack with \`secondlayer subgraphs deploy --dedicated\`.`,
		);
		this.abortError ??= err;
		return this.rejectRealmPromise(err);
	}

	findMany(
		table: string,
		_where: Record<string, unknown>,
	): Promise<Record<string, unknown>[]> {
		this.validateTable(table);
		const err = new SharedReadUnsupportedError(
			`ctx.findMany("${table}") is not supported on shared tier; use ctx.increment/ctx.upsert or graduate to a dedicated stack with \`secondlayer subgraphs deploy --dedicated\`.`,
		);
		this.abortError ??= err;
		return this.rejectRealmPromise(err);
	}
}

const transformCache = new Map<string, string>();

async function lowerToCjs(handlerCode: string): Promise<string> {
	const hash = createHash("sha256").update(handlerCode).digest("hex");
	const cached = transformCache.get(hash);
	if (cached !== undefined) return cached;

	const { transform } = await import("esbuild");
	const { code } = await transform(handlerCode, {
		format: "cjs",
		loader: "js",
		logLevel: "silent",
	});
	if (transformCache.size >= MAX_TRANSFORM_CACHE) {
		const oldest = transformCache.keys().next().value;
		if (oldest !== undefined) transformCache.delete(oldest);
	}
	transformCache.set(hash, code);
	return code;
}

function forbid(name: string, reason: string): () => never {
	return () => {
		throw new NondeterminismError(`${name}: ${reason}`);
	};
}

interface SandboxRealm {
	context: vm.Context;
	resolvePromise: <T>(value: T) => Promise<T>;
	rejectPromise: (reason: unknown) => Promise<never>;
	runHandler: (
		handler: (event: unknown, ctx: unknown) => unknown,
		event: unknown,
		ctx: SubgraphContextInterface,
		timeoutMs: number,
	) => void;
}

const noopConsole = Object.freeze({
	log: () => {},
	info: () => {},
	warn: () => {},
	error: () => {},
	debug: () => {},
});

function createSandboxRealm(): SandboxRealm {
	const host = globalThis as unknown as Record<string, unknown>;
	const sandbox: Record<string, unknown> = Object.create(null);
	for (const name of HOST_GLOBALS) {
		if (host[name] !== undefined) sandbox[name] = host[name];
	}

	const context = vm.createContext(sandbox, {
		name: "subgraph-sandbox-handler",
		codeGeneration: { strings: false, wasm: false },
		microtaskMode: "afterEvaluate",
	});
	const g = vm.runInContext("globalThis", context) as Record<string, unknown>;

	const allowed = new Set(ALLOWED_GLOBALS);
	for (const name of Object.getOwnPropertyNames(g)) {
		if (!allowed.has(name)) delete g[name];
	}

	const forbiddenEntries: Array<[string, string]> = [
		...Object.entries(FORBIDDEN_GLOBALS),
		["Bun", "host runtime is not accessible in sandbox"],
		["Buffer", "host Buffer is not accessible in sandbox"],
	];
	for (const [name, reason] of forbiddenEntries) {
		Object.defineProperty(g, name, {
			get: forbid(name, reason),
			configurable: false,
		});
	}

	Object.defineProperty(g, "console", {
		value: noopConsole,
		writable: false,
		configurable: false,
	});

	const realmMath = g.Math as Record<string, unknown>;
	const safeMath: Record<string, unknown> = {};
	const allowedMath = new Set(ALLOWED_MATH);
	for (const key of Object.getOwnPropertyNames(realmMath)) {
		if (allowedMath.has(key)) safeMath[key] = realmMath[key];
		else
			Object.defineProperty(safeMath, key, {
				get: forbid(
					`Math.${key}`,
					key === "random"
						? "randomness differs per run"
						: "result is engine-approximated",
				),
				configurable: false,
			});
	}
	Object.defineProperty(g, "Math", {
		value: Object.freeze(safeMath),
		writable: false,
		configurable: false,
	});

	for (const ctor of ["String", "Number", "BigInt", "Array", "Object"]) {
		const proto = (g[ctor] as { prototype: object }).prototype;
		for (const method of LOCALE_METHODS) {
			if (Object.prototype.hasOwnProperty.call(proto, method)) {
				Object.defineProperty(proto, method, {
					value: forbid(method, "output depends on the host's locale data"),
					configurable: false,
				});
			}
		}
	}

	let pending: {
		fn: (event: unknown, ctx: unknown) => unknown;
		event: unknown;
		ctx: SubgraphContextInterface;
	} | null = null;
	let settled = false;
	let hasError = false;
	let errorValue: unknown = undefined;

	const realmPromises = vm.runInContext(
		`(function() {
			const P = Promise;
			return {
				resolve: P.resolve.bind(P),
				reject: P.reject.bind(P),
			};
		})()`,
		context,
	) as {
		resolve: <T>(value: T) => Promise<T>;
		reject: (reason: unknown) => Promise<never>;
	};

	const harness = vm.runInContext(
		`(function(step, onOk, onErr) {
			const P = Promise;
			const resolve = P.resolve.bind(P);
			return function() {
				try {
					resolve(step()).then(onOk, onErr);
				} catch (err) {
					onErr(err);
				}
			};
		})`,
		context,
	) as (
		step: () => unknown,
		onOk: () => void,
		onErr: (err: unknown) => void,
	) => () => void;

	const executeStep = harness(
		() => {
			const call = pending;
			pending = null;
			if (!call) return undefined;
			return call.fn(call.event, call.ctx);
		},
		() => {
			settled = true;
		},
		(err: unknown) => {
			hasError = true;
			errorValue = err;
		},
	);

	Object.defineProperty(g, "__sl_run", {
		value: executeStep,
		enumerable: false,
		writable: false,
		configurable: false,
	});

	Object.preventExtensions(g);

	const runScript = new vm.Script("__sl_run()", {
		filename: "sandbox-invoke.js",
	});

	return {
		context,
		resolvePromise: realmPromises.resolve,
		rejectPromise: realmPromises.reject,
		runHandler(handler, event, ctx, timeoutMs) {
			settled = false;
			hasError = false;
			errorValue = undefined;
			pending = { fn: handler, event, ctx };
			try {
				runScript.runInContext(context, { timeout: timeoutMs });
			} finally {
				pending = null;
			}
			if (hasError) {
				throw errorValue;
			}
			if (!settled) {
				throw new Error(
					`Handler did not settle within ${timeoutMs}ms (unsettled promise)`,
				);
			}
		},
	};
}

function classifyError(err: unknown): {
	code: SandboxErrorCode;
	message: string;
} {
	const message = err instanceof Error ? err.message : String(err);
	if (err instanceof SharedReadUnsupportedError) {
		return { code: "READ_UNSUPPORTED_ON_SHARED", message };
	}
	if (
		err instanceof NondeterminismError ||
		(err instanceof Error && err.name === "NondeterminismError")
	) {
		return { code: "NONDETERMINISM", message };
	}
	if (
		(err instanceof Error && err.name === "EvalError") ||
		message.includes("Code generation from strings disallowed")
	) {
		return { code: "NONDETERMINISM", message };
	}
	if (
		message.includes("Script execution timed out") ||
		message.includes("did not settle within") ||
		message.includes("Batch execution timed out")
	) {
		return { code: "TIMEOUT", message };
	}
	return { code: "HANDLER_ERROR", message };
}

function isAbortCode(code: SandboxErrorCode): boolean {
	return (
		code === "TIMEOUT" ||
		code === "NONDETERMINISM" ||
		code === "READ_UNSUPPORTED_ON_SHARED"
	);
}

export async function evaluateSandboxBlock(
	request: SandboxBlockRequest,
): Promise<SandboxBlockResponse> {
	const eventTimeoutMs = Math.min(
		Math.max(
			1,
			Math.floor(request.timeoutMs || DEFAULT_SANDBOX_EVENT_TIMEOUT_MS),
		),
		MAX_SANDBOX_EVENT_TIMEOUT_MS,
	);
	const batchDeadline = Date.now() + MAX_SANDBOX_BATCH_TIMEOUT_MS;

	let cjsCode: string;
	try {
		cjsCode = await lowerToCjs(request.handlerCode);
	} catch (err) {
		const { code, message } = classifyError(err);
		return { ok: false, code, error: message };
	}

	const realm = createSandboxRealm();

	let handlers: Record<string, (event: unknown, ctx: unknown) => unknown>;
	try {
		const remaining = Math.max(1, batchDeadline - Date.now());
		const evaluate = vm.runInContext(
			`(function (module, exports) {\n${cjsCode}\n})`,
			realm.context,
			{
				filename: "handler.js",
				timeout: Math.min(eventTimeoutMs, remaining),
			},
		) as (module: { exports: unknown }, exports: unknown) => void;
		const mod: { exports: Record<string, unknown> } = { exports: {} };
		let loadErr: unknown = null;
		let loaded = false;
		try {
			realm.runHandler(
				() => {
					evaluate(mod, mod.exports);
					loaded = true;
				},
				null,
				null as unknown as SubgraphContextInterface,
				Math.min(eventTimeoutMs, remaining),
			);
		} catch (e) {
			loadErr = e;
		}
		if (loadErr || !loaded) {
			throw loadErr ?? new Error("Failed to load handler module");
		}
		const def = (mod.exports.default ?? mod.exports) as {
			handlers?: Record<string, (event: unknown, ctx: unknown) => unknown>;
		};
		handlers = def?.handlers ?? {};
	} catch (err) {
		const { code, message } = classifyError(err);
		return { ok: false, code, error: message };
	}

	const initialTx: TxMeta = request.events[0]?.tx ?? {
		txId: "",
		sender: "",
		type: "",
		status: "",
	};
	const recorder = new SandboxRecordingContext(
		request.schema,
		request.block,
		initialTx,
		realm.resolvePromise,
		realm.rejectPromise,
	);
	const opsByTx: SandboxTxOps[] = [];
	const eventErrors: SandboxEventError[] = [];
	let processed = 0;
	let errors = 0;

	for (const item of request.events) {
		const remainingMs = batchDeadline - Date.now();
		if (remainingMs <= 0) {
			return {
				ok: false,
				code: "TIMEOUT",
				error: `Batch execution timed out after ${MAX_SANDBOX_BATCH_TIMEOUT_MS}ms`,
			};
		}

		const handler = handlers[item.sourceName];
		if (typeof handler !== "function") {
			continue;
		}

		recorder.setTx(item.tx);
		const checkpoint = recorder.checkpoint();
		const callTimeoutMs = Math.min(eventTimeoutMs, remainingMs);

		try {
			realm.runHandler(handler, item.event, recorder, callTimeoutMs);
			if (recorder.abortError) {
				throw recorder.abortError;
			}
			const txOps = recorder.ops.slice(checkpoint);
			if (txOps.length > 0) {
				opsByTx.push({ txId: item.tx.txId, ops: txOps });
			}
			processed++;
		} catch (err) {
			recorder.rollbackTo(checkpoint);
			const effectiveErr = recorder.abortError ?? err;
			const { code, message } = classifyError(effectiveErr);
			if (isAbortCode(code)) {
				return { ok: false, code, error: message };
			}
			errors++;
			eventErrors.push({
				txId: item.tx.txId,
				sourceName: item.sourceName,
				error: message,
			});
		}
	}

	if (errors > 0 && processed === 0) {
		return {
			ok: false,
			code: "HANDLER_ERROR",
			error: eventErrors[0]?.error ?? "Handler error",
		};
	}

	return {
		ok: true,
		ops: opsByTx,
		processed,
		errors,
		...(eventErrors.length > 0 ? { eventErrors } : {}),
	};
}

export interface SandboxWorkerServerOptions {
	port?: number;
	hostname?: string;
	unix?: string;
	maxBatches?: number;
	onRecycle?: () => void;
}

export interface SandboxWorkerServerHandle {
	url: string;
	port: number | undefined;
	batches: () => number;
	stop: () => void;
}

export function startSandboxWorkerServer(
	opts: SandboxWorkerServerOptions = {},
): SandboxWorkerServerHandle {
	const maxBatches =
		opts.maxBatches ??
		(Number(process.env.SANDBOX_MAX_BATCHES) || DEFAULT_MAX_BATCHES);
	let batchCount = 0;
	let recycling = false;

	const fetchHandler = async (req: Request): Promise<Response> => {
		const url = new URL(req.url);
		if (req.method === "GET" && url.pathname === "/health") {
			return Response.json({ ok: true, batches: batchCount, maxBatches });
		}
		if (req.method !== "POST" || url.pathname !== "/eval") {
			return Response.json({ error: "not_found" }, { status: 404 });
		}
		const rawText = await req.text().catch(() => null);
		if (rawText === null) {
			return Response.json({ error: "unreadable_body" }, { status: 400 });
		}
		let parsed: SandboxBlockRequest;
		try {
			const decoded = deserializeSandboxJson(rawText);
			parsed = parseSandboxBlockRequest(decoded);
		} catch (err) {
			return Response.json(
				{
					error: err instanceof Error ? err.message : String(err),
				},
				{ status: 400 },
			);
		}

		const result = await evaluateSandboxBlock(parsed);
		batchCount++;

		if (batchCount >= maxBatches && !recycling) {
			recycling = true;
			queueMicrotask(() => {
				if (opts.onRecycle) {
					opts.onRecycle();
				} else {
					server.stop(true);
					process.exit(0);
				}
			});
		}

		return new Response(serializeSandboxJson(result), {
			status: 200,
			headers: { "content-type": "application/json" },
		});
	};

	const server = opts.unix
		? Bun.serve({ unix: opts.unix, fetch: fetchHandler })
		: Bun.serve({
				port:
					opts.port ??
					(Number(process.env.SANDBOX_WORKER_PORT) || DEFAULT_PORT),
				hostname: opts.hostname ?? process.env.SANDBOX_WORKER_HOST ?? "0.0.0.0",
				fetch: fetchHandler,
			});

	return {
		url: opts.unix ? "http://localhost" : `http://127.0.0.1:${server.port}`,
		port: server.port,
		batches: () => batchCount,
		stop: () => server.stop(true),
	};
}

if (import.meta.main) {
	const socketPath = process.env.SANDBOX_WORKER_SOCKET?.trim();
	const handle = startSandboxWorkerServer(
		socketPath ? { unix: socketPath } : undefined,
	);
	const shutdown = () => {
		handle.stop();
		process.exit(0);
	};
	process.on("SIGINT", shutdown);
	process.on("SIGTERM", shutdown);
}
