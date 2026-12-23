import { logger } from "@secondlayer/shared";
import { RateLimitError, ValidationError } from "@secondlayer/shared/errors";
import { isPlatformMode } from "@secondlayer/shared/mode";
import { nakamotoBlockId } from "@secondlayer/shared/node/nakamoto";
import {
	type BitcoinRpcConfig,
	BitcoinSourceError,
	type BlockForTx,
	type ProofSource,
	bitcoinRpcCall,
	bitcoinRpcSource,
	blockHash,
	buildTxProof,
	esploraSource,
	fallbackProofSource,
	merkleRoot,
	parseBlockHeader,
	parseEsploraUrls,
	reverseBytes,
} from "@secondlayer/stacks/bitcoin";
import { hexToBytes } from "@secondlayer/stacks/utils";
import { type Context, Hono, type MiddlewareHandler } from "hono";
import { getClientIp, ipBucket } from "../auth/http.ts";
import { setRateLimitHeaders } from "../auth/rate-limit-headers.ts";
import { getRateLimitStore } from "../auth/rate-limit-store.ts";
import { bitcoinRpcFromEnv } from "../bitcoin/rpc.ts";
import {
	IMMUTABLE_CACHE_CONTROL,
	MUTABLE_CACHE_CONTROL,
	etag,
	matchesIfNoneMatch,
} from "../http/cache.ts";
import {
	DEFAULT_INDEX_TOKEN_STORE,
	type IndexEnv,
	type IndexTokenStore,
	indexBearerAuth,
} from "../index/auth.ts";
import { readBlockStateWrites } from "../index/state-writes.ts";
import { type IndexTipProvider, getIndexTip } from "../index/tip.ts";
import {
	type TransactionProofReader,
	serveTransactionProof,
} from "../index/transaction-proof.ts";
import { validateQueryParams } from "../middleware/validation.ts";
import { parseNonNegativeInteger } from "../parse-query.ts";

/**
 * `/v1/proofs/*`: the raw material a client needs to check an Index row
 * against the chain without trusting this API. Every byte is proxied
 * unchanged from two sources:
 *
 *   - the proof sidecar (`marf-witness serve`, private, beside the node):
 *     state witnesses, consensus-hash preimages, Bitcoin headers, and MARF
 *     proofs the node cannot serve. `PROOF_SIDECAR_URL`; unset → 503 on
 *     those routes.
 *   - the Stacks node RPC (`STACKS_NODE_RPC_URL`, the node the API already
 *     reads): signed blocks, epoch 2.x headers and MARF inclusion proofs.
 *   - a Bitcoin Core node (`BITCOIN_RPC_URL`): a transaction with its merkle
 *     branch and block header. Unlike the proxied routes this one assembles
 *     its answer, but the client re-checks every byte of it.
 *
 * Plus one read of the indexer's own `state_writes`: the names of a block's
 * writes, which a client checks against that block's witness.
 *
 * Free: never metered, never refused for credits. No key is needed anywhere:
 * the bytes are self-verifying. Hosted reads are rate limited per client IP,
 * higher per account with a key; witness has its own lower bucket because
 * each one is a MARF walk on the node box.
 */

export const PROOFS_RATE_LIMITS = {
	account: {
		default: { limit: 20, windowMs: 1_000 },
		witness: { limit: 2, windowMs: 1_000 },
		writes: { limit: 60, windowMs: 60_000 },
	},
	anonymous: {
		default: { limit: 10, windowMs: 1_000 },
		witness: { limit: 1, windowMs: 1_000 },
		writes: { limit: 20, windowMs: 60_000 },
	},
} as const;

export const PROOFS_WRITES_DAILY_LIMITS = {
	account: { limit: 1_000, windowMs: 86_400_000 },
	anonymous: { limit: 100, windowMs: 86_400_000 },
} as const;

const WRITES_BULK_HINT =
	"Rate limit exceeded. Single-block verification only: read bulk state writes from GET /v1/index/state-writes with an account key.";

/** `marf-witness serve` caps a header page at one difficulty period. */
export const MAX_BITCOIN_HEADERS = 2016;

const DEFAULT_NODE_RPC_URL = "http://localhost:20443";
const SIDECAR_TIMEOUT_MS = 60_000;
const NODE_TIMEOUT_MS = 30_000;
const BITCOIN_BLOCK_CACHE_MAX = 64;
const ESPLORA_ATTEMPT_TIMEOUT_MS = 7_000;

type CachedBitcoinBlock = {
	header: Uint8Array;
	height: number;
	txidsInternal: Uint8Array[];
};

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
	if (a.length !== b.length) return false;
	for (let i = 0; i < a.length; i++) {
		if (a[i] !== b[i]) return false;
	}
	return true;
}

function findTxIndex(txidsInternal: Uint8Array[], displayTxid: string): number {
	const want = reverseBytes(hexToBytes(displayTxid));
	for (let i = 0; i < txidsInternal.length; i++) {
		if (bytesEqual(txidsInternal[i] as Uint8Array, want)) return i;
	}
	return -1;
}

export type ProofsRouterOptions = {
	tokens?: IndexTokenStore;
	sidecarUrl?: () => string | undefined;
	nodeRpcUrl?: () => string;
	bitcoinRpc?: () => BitcoinRpcConfig | undefined;
	readBlockWrites?: typeof readBlockStateWrites;
	readTransactionProof?: TransactionProofReader;
	getTip?: IndexTipProvider;
};

type NodeInfo = {
	stacks_tip_height?: unknown;
	stacks_tip?: unknown;
	stacks_tip_consensus_hash?: unknown;
	burn_block_height?: unknown;
};

const bareHex = (value: unknown, length: number): string | null => {
	if (typeof value !== "string") return null;
	const bare = (value.startsWith("0x") ? value.slice(2) : value).toLowerCase();
	return bare.length === length && /^[0-9a-f]+$/.test(bare) ? bare : null;
};

function chainTipFromNodeInfo(info: NodeInfo) {
	const blockHash = bareHex(info.stacks_tip, 64);
	const consensusHash = bareHex(info.stacks_tip_consensus_hash, 40);
	if (
		typeof info.stacks_tip_height !== "number" ||
		typeof info.burn_block_height !== "number" ||
		!blockHash ||
		!consensusHash
	) {
		return null;
	}
	return {
		block_height: info.stacks_tip_height,
		index_block_hash: nakamotoBlockId(blockHash, consensusHash),
		burn_block_height: info.burn_block_height,
	};
}

type Bucket = keyof typeof PROOFS_RATE_LIMITS.account;

function proofsRateLimit(bucket: Bucket): MiddlewareHandler<IndexEnv> {
	return async (c, next) => {
		if (!isPlatformMode()) return next();
		const tenant = c.get("indexTenant");
		if (tenant?.tier === "internal") return next();
		const tier = tenant ? "account" : "anonymous";
		const { limit, windowMs } = PROOFS_RATE_LIMITS[tier][bucket];
		const subject = tenant
			? tenant.tenant_id
			: `anon:${ipBucket(getClientIp(c))}`;
		const isWrites = bucket === "writes";
		const checkOpts = isWrites ? { failClosed: true } : undefined;
		const result = await getRateLimitStore().check(
			`proofs:${bucket}:${subject}`,
			limit,
			windowMs,
			checkOpts,
		);
		setRateLimitHeaders(c, `proofs-${bucket}`, limit, windowMs, result);
		if (!result.allowed) {
			throw new RateLimitError(
				isWrites ? WRITES_BULK_HINT : "Rate limit exceeded",
			);
		}
		if (isWrites) {
			const daily = PROOFS_WRITES_DAILY_LIMITS[tier];
			const dayResult = await getRateLimitStore().check(
				`proofs:${bucket}:day:${subject}`,
				daily.limit,
				daily.windowMs,
				checkOpts,
			);
			if (!dayResult.allowed) {
				c.header("Retry-After", String(dayResult.retryAfter));
				throw new RateLimitError(WRITES_BULK_HINT);
			}
		}
		return next();
	};
}

/** Bump when a proof route's response format changes, so cached copies revalidate. */
const PROOF_FORMAT = "1";

/** Immutable answers are a pure function of their (normalized) key, so the
 *  ETag is too: a revalidation never reaches the sidecar or node. */
function immutableTag(key: string): string {
	return etag(`proofs:${PROOF_FORMAT}:${key}`);
}

function notModified(c: Context, tag: string): Response | null {
	if (!matchesIfNoneMatch(c.req.header("if-none-match"), tag)) return null;
	return c.body(null, 304, {
		etag: tag,
		"cache-control": IMMUTABLE_CACHE_CONTROL,
	});
}

function hash32(value: string, name: string): string {
	return hexParam(value, name, 64);
}

function hexParam(value: string, name: string, length: number): string {
	const bare = value.startsWith("0x") ? value.slice(2) : value;
	if (bare.length !== length || !/^[0-9a-fA-F]+$/.test(bare)) {
		throw new ValidationError(
			`${name} must be ${length} hex characters (optional 0x prefix)`,
		);
	}
	return bare.toLowerCase();
}

const toHex = (bytes: Uint8Array) => Buffer.from(bytes).toString("hex");

function requiredQuery(c: Context, name: string): string {
	const value = c.req.query(name);
	if (value === undefined || value === "") {
		throw new ValidationError(`${name} is required`);
	}
	return value;
}

/** Through `c`, so headers already set on it (rate limit) are kept. */
function errorResponse(
	c: Context,
	status: 404 | 502 | 503,
	code: string,
	message: string,
	headers: Record<string, string> = {},
): Response {
	return c.json({ error: message, code }, status, headers);
}

type ProxySpec = {
	source: string;
	timeoutMs: number;
	contentType: "application/octet-stream" | "application/json";
	cache: string;
	etag?: string;
	notFound: string;
	passHeaders?: readonly string[];
	onNotFound?: () => Response | Promise<Response>;
};

/**
 * Stream an upstream proof source through. A 200's body is never parsed or
 * buffered: these bytes are what the client verifies. 404 and a busy 503
 * (with its `retry-after`) pass through as the API's error envelope; any other
 * upstream answer, or no answer, is a 502.
 */
async function proxy(c: Context, url: string, spec: ProxySpec) {
	let upstream: Response;
	try {
		upstream = await fetch(url, {
			signal: AbortSignal.any([
				c.req.raw.signal,
				AbortSignal.timeout(spec.timeoutMs),
			]),
		});
	} catch (err) {
		const reason = err instanceof Error ? err.message : String(err);
		logger.warn("proofs.upstream_unreachable", {
			source: spec.source,
			error: reason,
		});
		return errorResponse(
			c,
			502,
			"PROOF_SOURCE_ERROR",
			`could not reach the ${spec.source}`,
		);
	}

	if (upstream.status === 200) {
		const headers: Record<string, string> = {
			"content-type": spec.contentType,
			"cache-control": spec.cache,
		};
		if (spec.etag) headers.etag = spec.etag;
		for (const name of spec.passHeaders ?? []) {
			const value = upstream.headers.get(name);
			if (value !== null) headers[name] = value;
		}
		return upstream.body
			? c.body(upstream.body, 200, headers)
			: c.body(null, 200, headers);
	}

	await upstream.body?.cancel();
	if (upstream.status === 404) {
		return spec.onNotFound
			? spec.onNotFound()
			: errorResponse(c, 404, "NOT_FOUND", spec.notFound);
	}
	if (upstream.status === 503) {
		const retryAfter = upstream.headers.get("retry-after");
		return errorResponse(
			c,
			503,
			"PROOF_SOURCE_BUSY",
			`the ${spec.source} is busy; retry shortly`,
			retryAfter ? { "retry-after": retryAfter } : {},
		);
	}
	return errorResponse(
		c,
		502,
		"PROOF_SOURCE_ERROR",
		`the ${spec.source} answered ${upstream.status}`,
	);
}

export function createProofsRouter(opts: ProofsRouterOptions = {}) {
	const sidecarUrl =
		opts.sidecarUrl ??
		(() => process.env.PROOF_SIDECAR_URL?.trim() || undefined);
	const nodeRpcUrl =
		opts.nodeRpcUrl ??
		(() => process.env.STACKS_NODE_RPC_URL?.trim() || DEFAULT_NODE_RPC_URL);

	const bitcoinRpc = opts.bitcoinRpc ?? bitcoinRpcFromEnv;
	const blockCache = new Map<string, CachedBitcoinBlock>();

	const getCachedBlock = (hash: string): CachedBitcoinBlock | undefined => {
		const hit = blockCache.get(hash);
		if (!hit) return undefined;
		blockCache.delete(hash);
		blockCache.set(hash, hit);
		return hit;
	};

	const setCachedBlock = (hash: string, entry: CachedBitcoinBlock): void => {
		blockCache.delete(hash);
		blockCache.set(hash, entry);
		while (blockCache.size > BITCOIN_BLOCK_CACHE_MAX) {
			const oldest = blockCache.keys().next().value;
			if (oldest === undefined) break;
			blockCache.delete(oldest);
		}
	};

	const sidecar = (
		c: Context,
		path: string,
		spec: Omit<ProxySpec, "source">,
	) => {
		const base = sidecarUrl();
		if (!base) {
			return errorResponse(
				c,
				503,
				"PROOFS_UNAVAILABLE",
				"proofs unavailable on this instance (PROOF_SIDECAR_URL is not set)",
			);
		}
		return proxy(c, `${base.replace(/\/+$/, "")}${path}`, {
			...spec,
			source: "proof sidecar",
		});
	};

	const node = (c: Context, path: string, spec: Omit<ProxySpec, "source">) =>
		proxy(c, `${nodeRpcUrl().replace(/\/+$/, "")}${path}`, {
			...spec,
			source: "stacks node",
		});

	const router = new Hono<IndexEnv>();
	// Proofs are self-verifying bytes, so hosted serves them without a key
	// (deliberate exception to the read-plane rule). A key only raises the limit.
	router.use(
		"*",
		indexBearerAuth({
			tokens: opts.tokens ?? DEFAULT_INDEX_TOKEN_STORE,
			allowAnon: true,
		}),
	);

	const limited = proofsRateLimit("default");

	router.get("/tip", limited, async (c) => {
		validateQueryParams(new URL(c.req.url).searchParams, []);
		let tip: ReturnType<typeof chainTipFromNodeInfo>;
		try {
			const res = await fetch(`${nodeRpcUrl().replace(/\/+$/, "")}/v2/info`, {
				signal: AbortSignal.any([
					c.req.raw.signal,
					AbortSignal.timeout(NODE_TIMEOUT_MS),
				]),
			});
			if (!res.ok) {
				await res.body?.cancel();
				return errorResponse(
					c,
					502,
					"PROOF_SOURCE_ERROR",
					`the stacks node answered ${res.status}`,
				);
			}
			tip = chainTipFromNodeInfo((await res.json()) as NodeInfo);
		} catch (err) {
			logger.warn("proofs.upstream_unreachable", {
				source: "stacks node",
				error: err instanceof Error ? err.message : String(err),
			});
			return errorResponse(
				c,
				502,
				"PROOF_SOURCE_ERROR",
				"could not reach the stacks node",
			);
		}
		if (!tip) {
			return errorResponse(
				c,
				502,
				"PROOF_SOURCE_ERROR",
				"the stacks node answered without a usable tip",
			);
		}
		return c.json(tip, 200, { "cache-control": MUTABLE_CACHE_CONTROL });
	});

	router.get("/transactions/:tx_id", limited, (c) => {
		validateQueryParams(new URL(c.req.url).searchParams, []);
		return serveTransactionProof(c, {
			read: opts.readTransactionProof,
			getTip: opts.getTip ?? getIndexTip,
		});
	});

	router.get("/witness/:index_block_hash", proofsRateLimit("witness"), (c) => {
		validateQueryParams(new URL(c.req.url).searchParams, []);
		const id = hash32(c.req.param("index_block_hash"), "index_block_hash");
		const tag = immutableTag(`witness:${id}`);
		const cached = notModified(c, tag);
		if (cached) return cached;
		return sidecar(c, `/witness/${id}`, {
			etag: tag,
			notFound: "no state witness for that block",
			timeoutMs: SIDECAR_TIMEOUT_MS,
			contentType: "application/octet-stream",
			cache: IMMUTABLE_CACHE_CONTROL,
			passHeaders: ["x-block-height", "x-state-root"],
		});
	});

	router.get("/burn/:consensus_hash", limited, (c) => {
		validateQueryParams(new URL(c.req.url).searchParams, []);
		const ch = hexParam(c.req.param("consensus_hash"), "consensus_hash", 40);
		// A consensus hash commits to its burn block: the answer never changes.
		const tag = immutableTag(`burn:${ch}`);
		const cached = notModified(c, tag);
		if (cached) return cached;
		return sidecar(c, `/burn/${ch}`, {
			etag: tag,
			notFound: "no sortition with that consensus hash",
			timeoutMs: SIDECAR_TIMEOUT_MS,
			contentType: "application/json",
			cache: IMMUTABLE_CACHE_CONTROL,
		});
	});

	router.get("/bitcoin-headers", limited, (c) => {
		validateQueryParams(new URL(c.req.url).searchParams, ["from", "count"]);
		const from = parseNonNegativeInteger(requiredQuery(c, "from"), "from");
		const count = parseNonNegativeInteger(requiredQuery(c, "count"), "count");
		if (count < 1 || count > MAX_BITCOIN_HEADERS) {
			throw new ValidationError(
				`count must be between 1 and ${MAX_BITCOIN_HEADERS}`,
			);
		}
		// Heights near the Bitcoin tip can reorg: short cache only.
		return sidecar(c, `/bitcoin/headers?from=${from}&count=${count}`, {
			notFound: "no Bitcoin headers at that height",
			timeoutMs: SIDECAR_TIMEOUT_MS,
			contentType: "application/json",
			cache: MUTABLE_CACHE_CONTROL,
		});
	});

	router.get("/bitcoin-tx/:txid", limited, async (c) => {
		validateQueryParams(new URL(c.req.url).searchParams, []);
		const txid = hash32(c.req.param("txid"), "txid");
		const config = bitcoinRpc();
		if (!config) {
			return errorResponse(
				c,
				503,
				"PROOFS_UNAVAILABLE",
				"bitcoin tx proofs unavailable on this instance (BITCOIN_RPC_URL is not set)",
			);
		}
		const signal = AbortSignal.any([
			c.req.raw.signal,
			AbortSignal.timeout(NODE_TIMEOUT_MS),
		]);
		const doFetch = config.fetch ?? fetch;
		const wrappedFetch = ((input, init) =>
			doFetch(input, { ...init, signal })) as typeof fetch;
		const rpcSource = bitcoinRpcSource({
			...config,
			esploraUrl: undefined,
			fetch: wrappedFetch,
		});
		const esploraUrls = parseEsploraUrls(config.esploraUrl);
		const localRpc = bitcoinRpcCall({
			...config,
			esploraUrl: undefined,
			fetch: wrappedFetch,
		});
		const esploraSources: ProofSource[] = esploraUrls.map((url) => {
			const attemptFetch: typeof fetch =
				esploraUrls.length > 1
					? (((input, init) =>
							doFetch(input, {
								...init,
								signal: AbortSignal.any([
									signal,
									AbortSignal.timeout(ESPLORA_ATTEMPT_TIMEOUT_MS),
								]),
							})) as typeof fetch)
					: wrappedFetch;
			const baseEsplora = esploraSource({ url, fetch: attemptFetch });

			async function esploraGet(path: string): Promise<Response> {
				let res: Response;
				try {
					res = await attemptFetch(`${url}${path}`);
				} catch {
					throw new BitcoinSourceError(
						"unavailable",
						`esplora GET ${path} failed`,
					);
				}
				if (!res.ok) {
					throw new BitcoinSourceError(
						res.status === 404 ? "not-found" : "unavailable",
						`esplora GET ${path} failed: HTTP ${res.status}`,
					);
				}
				return res;
			}

			return {
				getRawTx: (id) => baseEsplora.getRawTx(id),
				async getBlockForTx(id): Promise<BlockForTx> {
					const status = (await (await esploraGet(`/tx/${id}`)).json()) as {
						status?: {
							confirmed?: boolean;
							block_height?: number;
							block_hash?: string;
						};
					};
					if (!status.status?.confirmed) {
						throw new BitcoinSourceError(
							"unconfirmed",
							`tx ${id} is unconfirmed`,
						);
					}
					const blockHashHex = status.status.block_hash;
					const blockHeight = status.status.block_height;
					if (
						typeof blockHashHex !== "string" ||
						typeof blockHeight !== "number"
					) {
						throw new Error(`esplora returned incomplete status for tx ${id}`);
					}

					const blockHashKey = blockHashHex.toLowerCase();
					const cachedBlock = getCachedBlock(blockHashKey);
					if (cachedBlock) {
						const txIndex = findTxIndex(cachedBlock.txidsInternal, id);
						if (txIndex < 0) {
							throw new Error(`tx ${id} not found in block ${blockHashHex}`);
						}
						return {
							header: cachedBlock.header,
							height: cachedBlock.height,
							txidsInternal: cachedBlock.txidsInternal,
							txIndex,
						};
					}

					let headerHex: string | undefined;
					let txidsDisplay: string[] | undefined;
					let height = blockHeight;
					try {
						const [rpcHeader, rpcBlock] = await Promise.all([
							localRpc<string>("getblockheader", [blockHashHex, false]),
							localRpc<{ tx: string[]; height: number }>("getblock", [
								blockHashHex,
								1,
							]),
						]);
						if (typeof rpcHeader === "string" && Array.isArray(rpcBlock?.tx)) {
							headerHex = rpcHeader;
							txidsDisplay = rpcBlock.tx;
							if (typeof rpcBlock.height === "number") height = rpcBlock.height;
						}
					} catch {
						headerHex = undefined;
						txidsDisplay = undefined;
					}

					if (!headerHex || !txidsDisplay) {
						headerHex = (
							await (await esploraGet(`/block/${blockHashHex}/header`)).text()
						).trim();
						txidsDisplay = (await (
							await esploraGet(`/block/${blockHashHex}/txids`)
						).json()) as string[];
					}

					const header = hexToBytes(headerHex);
					if (
						header.length !== 80 ||
						toHex(blockHash(header, { display: true })) !== blockHashKey
					) {
						throw new Error(`header does not match block ${blockHashHex}`);
					}
					const txidsInternal = txidsDisplay.map((t) =>
						reverseBytes(hexToBytes(t)),
					);
					const txIndex = findTxIndex(txidsInternal, id);
					if (txIndex < 0) {
						throw new Error(`tx ${id} not found in block ${blockHashHex}`);
					}
					if (
						!bytesEqual(
							merkleRoot(txidsInternal),
							parseBlockHeader(header).merkleRoot,
						)
					) {
						throw new Error(
							`txids do not match merkle root for block ${blockHashHex}`,
						);
					}
					const entry: CachedBitcoinBlock = {
						header,
						height,
						txidsInternal,
					};
					setCachedBlock(blockHashKey, entry);
					return {
						header: entry.header,
						height: entry.height,
						txidsInternal: entry.txidsInternal,
						txIndex,
					};
				},
			};
		});
		const source =
			esploraSources.length > 0
				? fallbackProofSource([rpcSource, ...esploraSources])
				: rpcSource;
		let proof: Awaited<ReturnType<typeof buildTxProof>>;
		try {
			proof = await buildTxProof(source, { txid });
		} catch (err) {
			// Messages stay generic: transport errors can carry the RPC URL.
			if (err instanceof BitcoinSourceError && err.code === "not-found") {
				return errorResponse(
					c,
					404,
					"NOT_FOUND",
					"no Bitcoin transaction with that txid",
				);
			}
			if (err instanceof BitcoinSourceError && err.code === "unconfirmed") {
				return errorResponse(
					c,
					404,
					"NOT_FOUND",
					"transaction is not in a block yet",
				);
			}
			return errorResponse(
				c,
				502,
				"PROOF_SOURCE_ERROR",
				err instanceof BitcoinSourceError
					? "could not reach bitcoind"
					: "bitcoind returned inconsistent data for that transaction",
			);
		}
		// A shallow block can reorg out: short cache only.
		return c.json(
			{
				txid,
				block_hash: toHex(blockHash(proof.header, { display: true })),
				block_height: proof.height,
				header: toHex(proof.header),
				raw_tx: toHex(proof.rawTx),
				tx_index: proof.merkle.txIndex,
				tx_count: proof.merkle.txCount,
				siblings: proof.merkle.siblings.map(toHex),
			},
			200,
			{ "cache-control": MUTABLE_CACHE_CONTROL },
		);
	});

	router.get("/block/height/:height", limited, (c) => {
		validateQueryParams(new URL(c.req.url).searchParams, []);
		const height = parseNonNegativeInteger(c.req.param("height"), "height");
		// The block at a height can change until it is final.
		return node(c, `/v3/blocks/height/${height}`, {
			notFound: "no block at that height",
			timeoutMs: NODE_TIMEOUT_MS,
			contentType: "application/octet-stream",
			cache: MUTABLE_CACHE_CONTROL,
		});
	});

	router.get("/block/:index_block_hash", limited, (c) => {
		validateQueryParams(new URL(c.req.url).searchParams, []);
		const id = hash32(c.req.param("index_block_hash"), "index_block_hash");
		const tag = immutableTag(`block:${id}`);
		const cached = notModified(c, tag);
		if (cached) return cached;
		return node(c, `/v3/blocks/${id}`, {
			etag: tag,
			notFound: "no block with that index_block_hash",
			timeoutMs: NODE_TIMEOUT_MS,
			contentType: "application/octet-stream",
			cache: IMMUTABLE_CACHE_CONTROL,
		});
	});

	router.get("/epoch2-header/:index_block_hash", limited, (c) => {
		validateQueryParams(new URL(c.req.url).searchParams, []);
		const id = hash32(c.req.param("index_block_hash"), "index_block_hash");
		// Pre-Nakamoto blocks have no `/v3/blocks` form. `/v2/headers/1?tip=`
		// is the header plus the consensus hash its id commits to.
		const tag = immutableTag(`epoch2-header:${id}`);
		const cached = notModified(c, tag);
		if (cached) return cached;
		return node(c, `/v2/headers/1?tip=${id}`, {
			etag: tag,
			notFound: "no epoch 2.x block with that index_block_hash",
			timeoutMs: NODE_TIMEOUT_MS,
			contentType: "application/json",
			cache: IMMUTABLE_CACHE_CONTROL,
		});
	});

	router.get("/writes/:height", proofsRateLimit("writes"), async (c) => {
		validateQueryParams(new URL(c.req.url).searchParams, []);
		const height = parseNonNegativeInteger(c.req.param("height"), "height");
		const read = opts.readBlockWrites ?? readBlockStateWrites;
		const writes = await read(height);
		// Every block writes at least its MARF bookkeeping, so no rows means
		// this node never delivered the block's writes (or it is not canonical).
		if (writes.length === 0) {
			return errorResponse(
				c,
				404,
				"NOT_FOUND",
				"no state_writes for a canonical block at that height",
			);
		}
		return c.json({ block_height: height, state_writes: writes }, 200, {
			"cache-control": MUTABLE_CACHE_CONTROL,
		});
	});

	router.get("/marf/:path", limited, (c) => {
		validateQueryParams(new URL(c.req.url).searchParams, ["tip"]);
		const path = hash32(c.req.param("path"), "path");
		const tip = hash32(requiredQuery(c, "tip"), "tip");
		// Pinned to a tip block, the proof is fixed.
		const tag = immutableTag(`marf:${path}:${tip}`);
		const cached = notModified(c, tag);
		if (cached) return cached;
		const spec = {
			etag: tag,
			notFound: "no MARF entry at that path as of tip",
			contentType: "application/json",
			cache: IMMUTABLE_CACHE_CONTROL,
		} as const;
		// The node 404s keys with no stored value string, such as the MARF's
		// own `__MARF_BLOCK_HEIGHT_TO_HASH::<height>`. The sidecar proves any
		// key from the MARF itself, same proof bytes, `data` the raw leaf value.
		const fromSidecar = sidecarUrl()
			? () =>
					sidecar(c, `/marf/${path}?tip=${tip}`, {
						...spec,
						timeoutMs: SIDECAR_TIMEOUT_MS,
					})
			: undefined;
		return node(c, `/v2/clarity/marf/${path}?tip=${tip}&proof=1`, {
			...spec,
			timeoutMs: NODE_TIMEOUT_MS,
			onNotFound: fromSidecar,
		});
	});

	return router;
}

export default createProofsRouter();
