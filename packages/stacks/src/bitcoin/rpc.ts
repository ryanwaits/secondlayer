import { bytesToHex, hexToBytes } from "../utils/encoding.ts";
import { parseBitcoinTx, reverseBytes } from "./serialize.ts";

/** Bitcoin Core JSON-RPC endpoint and credentials. */
export interface BitcoinRpcConfig {
	/** Bitcoin Core JSON-RPC endpoint URL. */
	url: string;
	/** Basic auth — `{ username, password }` or a pre-encoded base64 string. */
	auth?: { username: string; password: string } | string;
	/** Override the fetch implementation (testing / custom agents). */
	fetch?: typeof fetch;
	/** Default per-call HTTP timeout (ms). Unset: no timeout. */
	timeoutMs?: number;
	esploraUrl?: string;
}

/** A real JSON-RPC answer carrying an error object (e.g. -5 unknown txid). */
export class BitcoinRpcError extends Error {
	override readonly name = "BitcoinRpcError";
	constructor(
		readonly method: string,
		readonly code: number,
		/** The node's own error text, without the method/code framing. */
		readonly rpcMessage: string,
	) {
		super(`bitcoin rpc ${method} error ${code}: ${rpcMessage}`);
	}
}

export type BitcoinRpcTransportFailure =
	| "network"
	| "timeout"
	| "aborted"
	| "http"
	| "bad-body";

/**
 * No usable JSON-RPC answer. The message never carries the URL, credentials or
 * the underlying fetch error text.
 */
export class BitcoinRpcTransportError extends Error {
	override readonly name = "BitcoinRpcTransportError";
	constructor(
		readonly method: string,
		readonly failure: BitcoinRpcTransportFailure,
		readonly status?: number,
	) {
		super(
			`bitcoin rpc ${method}: ${failure}${status !== undefined ? ` (HTTP ${status})` : ""}`,
		);
	}
}

export const RPC_NO_SUCH_TX = -5;
export const RPC_METHOD_NOT_FOUND = -32601;

export interface BitcoinRpcCallOptions {
	/** Caller cancel; a fired caller signal is failure "aborted", never "timeout". */
	signal?: AbortSignal;
	/** Overrides config.timeoutMs for this call. */
	timeoutMs?: number;
}

export type BitcoinRpcCall = <T>(
	method: string,
	params: unknown[],
	options?: BitcoinRpcCallOptions,
) => Promise<T>;

const ESPLORA_ATTEMPT_TIMEOUT_MS = 7_000;

/** Split a comma-separated Esplora URL list into normalized base URLs. */
export function parseEsploraUrls(value: string | undefined): string[] {
	if (!value) return [];
	return value
		.split(",")
		.map((entry) => entry.trim().replace(/\/+$/, ""))
		.filter((entry) => entry.length > 0);
}

/**
 * One Bitcoin Core JSON-RPC call per invocation, no retries. Core answers RPC
 * errors with HTTP 500, so the body is parsed before the status is checked.
 */
export function bitcoinRpcCall(
	config: BitcoinRpcConfig,
	options: {
		/** JSON-RPC request id, for telling callers apart in bitcoind logs. */
		id?: string;
		/** Test seam: replaces AbortSignal.timeout. */
		timeoutSignal?: (ms: number) => AbortSignal;
	} = {},
): BitcoinRpcCall {
	const headers: Record<string, string> = {
		"content-type": "application/json",
	};
	if (config.auth) {
		const basic =
			typeof config.auth === "string"
				? config.auth
				: btoa(`${config.auth.username}:${config.auth.password}`);
		headers.authorization = `Basic ${basic}`;
	}
	const id = options.id ?? "secondlayer";
	const makeTimeout = options.timeoutSignal ?? AbortSignal.timeout;

	return async <T>(
		method: string,
		params: unknown[],
		callOptions: BitcoinRpcCallOptions = {},
	): Promise<T> => {
		const ms = callOptions.timeoutMs ?? config.timeoutMs;
		const timeout = ms === undefined ? undefined : makeTimeout(ms);
		const signals = [timeout, callOptions.signal].filter(
			(s): s is AbortSignal => s !== undefined,
		);
		const signal =
			signals.length === 0
				? undefined
				: signals.length === 1
					? signals[0]
					: AbortSignal.any(signals);

		const doFetch = config.fetch ?? fetch;
		let res: Response;
		try {
			res = await doFetch(config.url, {
				method: "POST",
				headers,
				body: JSON.stringify({ jsonrpc: "1.0", id, method, params }),
				signal,
			});
		} catch {
			if (callOptions.signal?.aborted) {
				throw new BitcoinRpcTransportError(method, "aborted");
			}
			if (timeout?.aborted) {
				throw new BitcoinRpcTransportError(method, "timeout");
			}
			throw new BitcoinRpcTransportError(method, "network");
		}

		let json: {
			result?: unknown;
			error?: { code?: number; message?: string } | null;
		} | null;
		try {
			json = (await res.json()) as typeof json;
		} catch {
			json = null;
		}
		if (json?.error) {
			const rpcError = new BitcoinRpcError(
				method,
				json.error.code ?? 0,
				json.error.message ?? "",
			);
			if (
				method === "getrawtransaction" &&
				rpcError.code === RPC_NO_SUCH_TX &&
				config.esploraUrl
			) {
				const urls = parseEsploraUrls(config.esploraUrl);
				if (urls.length === 0) throw rpcError;
				const rawTxid = params[0];
				if (typeof rawTxid === "string" && /^[0-9a-f]{64}$/.test(rawTxid)) {
					let lastError: unknown = rpcError;
					for (let i = 0; i < urls.length; i++) {
						const esploraUrl = urls[i] as string;
						let attemptTimeout = timeout;
						let attemptSignal = signal;
						if (urls.length > 1) {
							const perAttempt = makeTimeout(
								Math.min(
									ms ?? ESPLORA_ATTEMPT_TIMEOUT_MS,
									ESPLORA_ATTEMPT_TIMEOUT_MS,
								),
							);
							attemptTimeout = timeout
								? AbortSignal.any([perAttempt, timeout])
								: perAttempt;
							const attemptSignals = [
								attemptTimeout,
								callOptions.signal,
							].filter((s): s is AbortSignal => s !== undefined);
							attemptSignal =
								attemptSignals.length === 1
									? attemptSignals[0]
									: AbortSignal.any(attemptSignals);
						}
						try {
							return (await esploraGetRawTransaction(
								esploraUrl,
								rawTxid,
								Boolean(params[1]),
								doFetch,
								attemptSignal,
								rpcError,
								callOptions.signal,
								attemptTimeout,
							)) as T;
						} catch (error) {
							lastError = error;
							if (callOptions.signal?.aborted || timeout?.aborted) {
								throw error;
							}
							if (
								error instanceof BitcoinRpcTransportError &&
								i < urls.length - 1
							) {
								continue;
							}
							throw error;
						}
					}
					throw lastError;
				}
			}
			throw rpcError;
		}
		if (!res.ok) {
			throw new BitcoinRpcTransportError(method, "http", res.status);
		}
		if (json === null || typeof json !== "object" || !("result" in json)) {
			throw new BitcoinRpcTransportError(method, "bad-body", res.status);
		}
		return json.result as T;
	};
}

async function esploraGetRawTransaction(
	esploraUrl: string,
	txid: string,
	verbose: boolean,
	doFetch: typeof fetch,
	signal: AbortSignal | undefined,
	original: BitcoinRpcError,
	callerSignal?: AbortSignal,
	timeout?: AbortSignal,
): Promise<unknown> {
	const method = "getrawtransaction";
	const base = esploraUrl.replace(/\/+$/, "");

	async function get(path: string, missing: () => Error): Promise<Response> {
		let res: Response;
		try {
			res = await doFetch(`${base}${path}`, { signal });
		} catch {
			if (callerSignal?.aborted) {
				throw new BitcoinRpcTransportError(method, "aborted");
			}
			if (timeout?.aborted) {
				throw new BitcoinRpcTransportError(method, "timeout");
			}
			if (signal?.aborted) {
				throw new BitcoinRpcTransportError(method, "aborted");
			}
			throw new BitcoinRpcTransportError(method, "network");
		}
		if (res.status === 404) throw missing();
		if (!res.ok) throw new BitcoinRpcTransportError(method, "http", res.status);
		return res;
	}

	const hex = (
		await (await get(`/tx/${txid}/hex`, () => original)).text()
	).trim();
	const bytes = hexToBytes(hex);
	const parsed = parseBitcoinTx(bytes);
	if (bytesToHex(reverseBytes(parsed.txidInternal)) !== txid) {
		throw new BitcoinRpcTransportError(method, "bad-body");
	}

	if (!verbose) return hex;

	const info = (await (await get(`/tx/${txid}`, () => original)).json()) as {
		status: { confirmed: boolean; block_hash?: string; block_height?: number };
		vin: { witness?: string[] }[];
	};

	let confirmations: number | undefined;
	if (info.status.confirmed && typeof info.status.block_height === "number") {
		const tipText = (
			await (
				await get(
					"/blocks/tip/height",
					() => new BitcoinRpcTransportError(method, "http", 404),
				)
			).text()
		).trim();
		const tipHeight = Number(tipText);
		if (!Number.isFinite(tipHeight)) {
			throw new BitcoinRpcTransportError(method, "bad-body");
		}
		confirmations = Math.max(1, tipHeight - info.status.block_height + 1);
	}

	return {
		txid,
		hex,
		...(info.status.confirmed && info.status.block_hash
			? { blockhash: info.status.block_hash, confirmations }
			: {}),
		vin: parsed.inputs.map((inp, idx) => ({
			txid: bytesToHex(reverseBytes(inp.prevTxid)),
			vout: inp.vout,
			...(info.vin[idx]?.witness ? { txinwitness: info.vin[idx].witness } : {}),
		})),
		vout: parsed.outputs.map((out, n) => ({
			n,
			value: Number(out.value) / 1e8,
			scriptPubKey: { hex: bytesToHex(out.scriptPubKey) },
		})),
	};
}

/**
 * BITCOIN_RPC_URL (trimmed; unset/blank → undefined), auth from
 * BITCOIN_RPC_AUTH, else BITCOIN_RPC_USERNAME + BITCOIN_RPC_PASSWORD when both
 * are set. Takes the env as an argument so this module never reads `process`.
 */
export function bitcoinRpcConfigFromEnv(
	env: Record<string, string | undefined>,
): BitcoinRpcConfig | undefined {
	const url = env.BITCOIN_RPC_URL?.trim();
	if (!url) return undefined;
	const username = env.BITCOIN_RPC_USERNAME;
	const password = env.BITCOIN_RPC_PASSWORD;
	const auth =
		env.BITCOIN_RPC_AUTH ||
		(username && password ? { username, password } : undefined);
	const esploraUrl = env.BITCOIN_ESPLORA_URL?.trim() || undefined;
	return {
		...(auth ? { url, auth } : { url }),
		...(esploraUrl ? { esploraUrl } : {}),
	};
}
