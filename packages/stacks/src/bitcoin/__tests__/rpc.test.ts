import { describe, expect, test } from "bun:test";
import { bytesToHex, hexToBytes } from "../../utils/encoding.ts";
import {
	BitcoinRpcError,
	BitcoinRpcTransportError,
	bitcoinRpcCall,
	bitcoinRpcConfigFromEnv,
	parseEsploraUrls,
} from "../rpc.ts";
import { bitcoinTxid, parseBitcoinTx, reverseBytes } from "../serialize.ts";

type Seen = { url: string; init: RequestInit };

function fetchReturning(
	respond: (init: RequestInit) => Response | Promise<Response>,
) {
	const seen: Seen[] = [];
	const fn = (async (url: string, init: RequestInit) => {
		seen.push({ url, init });
		return respond(init);
	}) as unknown as typeof fetch;
	return { fn, seen };
}

async function failureOf(promise: Promise<unknown>) {
	try {
		await promise;
	} catch (error) {
		expect(error).toBeInstanceOf(BitcoinRpcTransportError);
		return error as BitcoinRpcTransportError;
	}
	throw new Error("expected rejection");
}

describe("bitcoinRpcCall", () => {
	test("returns result and sends a JSON-RPC 1.0 body with Basic auth", async () => {
		const { fn, seen } = fetchReturning(() =>
			Response.json({ result: 42, error: null }),
		);
		const call = bitcoinRpcCall(
			{
				url: "http://bitcoind.test",
				auth: { username: "u", password: "p" },
				fetch: fn,
			},
			{ id: "test-id" },
		);
		expect(await call<number>("getblockcount", [1, "x"])).toBe(42);
		const body = JSON.parse(seen[0]?.init.body as string);
		expect(body).toEqual({
			jsonrpc: "1.0",
			id: "test-id",
			method: "getblockcount",
			params: [1, "x"],
		});
		const headers = seen[0]?.init.headers as Record<string, string>;
		expect(headers.authorization).toBe(`Basic ${btoa("u:p")}`);
	});

	test("a string auth is sent verbatim and no auth sends no header", async () => {
		const { fn, seen } = fetchReturning(() =>
			Response.json({ result: null, error: null }),
		);
		await bitcoinRpcCall({ url: "http://b.test", auth: "PRE==", fetch: fn })(
			"m",
			[],
		);
		await bitcoinRpcCall({ url: "http://b.test", fetch: fn })("m", []);
		const first = seen[0]?.init.headers as Record<string, string>;
		const second = seen[1]?.init.headers as Record<string, string>;
		expect(first.authorization).toBe("Basic PRE==");
		expect("authorization" in second).toBe(false);
	});

	test("an HTTP 500 carrying a JSON-RPC error body throws BitcoinRpcError", async () => {
		const { fn } = fetchReturning(
			() =>
				new Response(
					JSON.stringify({
						result: null,
						error: {
							code: -5,
							message: "No such mempool or blockchain transaction",
						},
					}),
					{ status: 500 },
				),
		);
		const call = bitcoinRpcCall({ url: "http://b.test", fetch: fn });
		try {
			await call("getrawtransaction", ["x"]);
			throw new Error("expected rejection");
		} catch (error) {
			expect(error).toBeInstanceOf(BitcoinRpcError);
			expect((error as BitcoinRpcError).code).toBe(-5);
			expect((error as BitcoinRpcError).method).toBe("getrawtransaction");
		}
	});

	test("an HTTP 503 with a non-JSON body is an http failure with the status", async () => {
		const { fn } = fetchReturning(
			() => new Response("upstream down", { status: 503 }),
		);
		const err = await failureOf(
			bitcoinRpcCall({ url: "http://b.test", fetch: fn })("m", []),
		);
		expect(err.failure).toBe("http");
		expect(err.status).toBe(503);
	});

	test("an HTTP 200 body without a result key is a bad-body failure", async () => {
		const { fn } = fetchReturning(() => Response.json({}));
		const err = await failureOf(
			bitcoinRpcCall({ url: "http://b.test", fetch: fn })("m", []),
		);
		expect(err.failure).toBe("bad-body");
	});

	test("a rejected fetch is a network failure whose message leaks neither URL nor credentials", async () => {
		const { fn } = fetchReturning(() => {
			throw new Error("connect ECONNREFUSED http://user:secret@host:8332");
		});
		const err = await failureOf(
			bitcoinRpcCall({ url: "http://b.test", fetch: fn })("m", []),
		);
		expect(err.failure).toBe("network");
		expect(err.message).not.toContain("secret");
		expect(err.message).not.toContain("host");
	});

	test("a fired timeout signal is a timeout failure", async () => {
		const { fn } = fetchReturning(
			(init) =>
				new Promise<Response>((_, reject) => {
					if (init.signal?.aborted) reject(new Error("aborted"));
				}),
		);
		const call = bitcoinRpcCall(
			{ url: "http://b.test", fetch: fn, timeoutMs: 5 },
			{ timeoutSignal: () => AbortSignal.abort() },
		);
		expect((await failureOf(call("m", []))).failure).toBe("timeout");
	});

	test("an already-aborted caller signal is an aborted failure", async () => {
		const { fn } = fetchReturning(
			(init) =>
				new Promise<Response>((_, reject) => {
					if (init.signal?.aborted) reject(new Error("aborted"));
				}),
		);
		const call = bitcoinRpcCall({ url: "http://b.test", fetch: fn });
		const err = await failureOf(call("m", [], { signal: AbortSignal.abort() }));
		expect(err.failure).toBe("aborted");
	});
});

describe("bitcoinRpcConfigFromEnv", () => {
	test("unset or blank URL gives undefined", () => {
		expect(bitcoinRpcConfigFromEnv({})).toBeUndefined();
		expect(bitcoinRpcConfigFromEnv({ BITCOIN_RPC_URL: "  " })).toBeUndefined();
	});

	test("the URL is trimmed", () => {
		expect(
			bitcoinRpcConfigFromEnv({ BITCOIN_RPC_URL: " http://b.test " }),
		).toEqual({
			url: "http://b.test",
		});
	});

	test("BITCOIN_RPC_AUTH wins over username and password", () => {
		expect(
			bitcoinRpcConfigFromEnv({
				BITCOIN_RPC_URL: "http://b.test",
				BITCOIN_RPC_AUTH: "PRE==",
				BITCOIN_RPC_USERNAME: "u",
				BITCOIN_RPC_PASSWORD: "p",
			}),
		).toEqual({ url: "http://b.test", auth: "PRE==" });
	});

	test("username and password together become an auth object", () => {
		expect(
			bitcoinRpcConfigFromEnv({
				BITCOIN_RPC_URL: "http://b.test",
				BITCOIN_RPC_USERNAME: "u",
				BITCOIN_RPC_PASSWORD: "p",
			}),
		).toEqual({ url: "http://b.test", auth: { username: "u", password: "p" } });
	});

	test("a username without a password sets no auth", () => {
		const config = bitcoinRpcConfigFromEnv({
			BITCOIN_RPC_URL: "http://b.test",
			BITCOIN_RPC_USERNAME: "u",
		});
		expect(config).toBeDefined();
		expect(config && "auth" in config).toBe(false);
	});

	test("BITCOIN_ESPLORA_URL is trimmed and read; blank is omitted", () => {
		expect(
			bitcoinRpcConfigFromEnv({
				BITCOIN_RPC_URL: "http://b.test",
				BITCOIN_ESPLORA_URL: " https://esplora.test/api ",
			}),
		).toEqual({ url: "http://b.test", esploraUrl: "https://esplora.test/api" });
		expect(
			bitcoinRpcConfigFromEnv({
				BITCOIN_RPC_URL: "http://b.test",
				BITCOIN_ESPLORA_URL: "  ",
			}),
		).toEqual({ url: "http://b.test" });
	});
});

describe("esplora fallback", () => {
	const ESPLORA = "https://esplora.test/api";
	const RAW_TX =
		"01000000010000000000000000000000000000000000000000000000000000000000000000ffffffff0704ffff001d0102ffffffff0100f2052a01000000434104d46c4968bde02899d2aa0963367c7a6ce34eec332b32e42e5f3407e052d64ac625da6f0718e7b302140434bd725706957c092db53805b821a85b23a7ac61725bac00000000";
	const TXID = bytesToHex(reverseBytes(bitcoinTxid(hexToBytes(RAW_TX))));

	function noSuchTx() {
		return new Response(
			JSON.stringify({
				result: null,
				error: {
					code: -5,
					message: "No such mempool or blockchain transaction",
				},
			}),
			{ status: 500 },
		);
	}

	test("verbose=false falls back to Esplora on -5 and returns verified raw hex", async () => {
		const requests: string[] = [];
		const fn = (async (url: string, init: RequestInit) => {
			requests.push(url);
			if (init.method === "POST") return noSuchTx();
			if (url === `${ESPLORA}/tx/${TXID}/hex`) return new Response(RAW_TX);
			return new Response("unexpected", { status: 500 });
		}) as unknown as typeof fetch;
		const call = bitcoinRpcCall({
			url: "http://bitcoind.test",
			esploraUrl: ESPLORA,
			fetch: fn,
		});
		expect(await call<string>("getrawtransaction", [TXID, false])).toBe(RAW_TX);
		expect(requests).toEqual([
			"http://bitcoind.test",
			`${ESPLORA}/tx/${TXID}/hex`,
		]);
	});

	test("verbose=true maps vin/vout with BTC float values and scriptPubKey.hex", async () => {
		const parsed = parseBitcoinTx(hexToBytes(RAW_TX));
		const esploraVin = [
			{ txid: "11".repeat(32), vout: 0, witness: ["00", "01"] },
		];
		const fn = (async (url: string, init: RequestInit) => {
			if (init.method === "POST") return noSuchTx();
			if (url === `${ESPLORA}/tx/${TXID}/hex`) return new Response(RAW_TX);
			if (url === `${ESPLORA}/tx/${TXID}`)
				return Response.json({
					txid: TXID,
					status: {
						confirmed: true,
						block_hash: "aa".repeat(32),
						block_height: 800000,
					},
					vin: esploraVin,
					vout: [],
				});
			if (url === `${ESPLORA}/blocks/tip/height`) return new Response("800005");
			return new Response("unexpected", { status: 500 });
		}) as unknown as typeof fetch;
		const call = bitcoinRpcCall({
			url: "http://bitcoind.test",
			esploraUrl: ESPLORA,
			fetch: fn,
		});
		const out = (await call("getrawtransaction", [TXID, true])) as {
			txid: string;
			hex: string;
			blockhash: string;
			confirmations: number;
			vin: { txid: string; vout: number; txinwitness?: string[] }[];
			vout: { n: number; value: number; scriptPubKey: { hex: string } }[];
		};
		expect(out.txid).toBe(TXID);
		expect(out.hex).toBe(RAW_TX);
		expect(out.blockhash).toBe("aa".repeat(32));
		expect(out.confirmations).toBe(6);
		expect(out.vin).toEqual([
			{
				txid: "00".repeat(32),
				vout: 0xffffffff,
				txinwitness: ["00", "01"],
			},
		]);
		const out0 = parsed.outputs[0];
		expect(out.vout).toEqual([
			{
				n: 0,
				value: Number(out0.value) / 1e8,
				scriptPubKey: { hex: bytesToHex(out0.scriptPubKey) },
			},
		]);
	});

	test("tampered raw tx whose txid does not match rejects with bad-body", async () => {
		const tampered = hexToBytes(RAW_TX);
		tampered[0] ^= 0xff;
		const fn = (async (_url: string, init: RequestInit) => {
			if (init.method === "POST") return noSuchTx();
			return new Response(bytesToHex(tampered));
		}) as unknown as typeof fetch;
		const call = bitcoinRpcCall({
			url: "http://bitcoind.test",
			esploraUrl: ESPLORA,
			fetch: fn,
		});
		const err = await failureOf(call("getrawtransaction", [TXID, false]));
		expect(err.failure).toBe("bad-body");
	});

	test("Esplora 404 rethrows the original -5 RPC error", async () => {
		const fn = (async (_url: string, init: RequestInit) => {
			if (init.method === "POST") return noSuchTx();
			return new Response("not found", { status: 404 });
		}) as unknown as typeof fetch;
		const call = bitcoinRpcCall({
			url: "http://bitcoind.test",
			esploraUrl: ESPLORA,
			fetch: fn,
		});
		try {
			await call("getrawtransaction", [TXID, false]);
			throw new Error("expected rejection");
		} catch (error) {
			expect(error).toBeInstanceOf(BitcoinRpcError);
			expect((error as BitcoinRpcError).code).toBe(-5);
		}
	});

	test("a non-getrawtransaction -5 does not call Esplora", async () => {
		let esploraCalled = false;
		const fn = (async (url: string, _init: RequestInit) => {
			if (url.startsWith(ESPLORA)) esploraCalled = true;
			return noSuchTx();
		}) as unknown as typeof fetch;
		const call = bitcoinRpcCall({
			url: "http://bitcoind.test",
			esploraUrl: ESPLORA,
			fetch: fn,
		});
		try {
			await call("getblock", ["x"]);
			throw new Error("expected rejection");
		} catch (error) {
			expect(error).toBeInstanceOf(BitcoinRpcError);
		}
		expect(esploraCalled).toBe(false);
	});

	test("getrawtransaction -5 without esploraUrl does not call Esplora", async () => {
		const fn = (async () => noSuchTx()) as unknown as typeof fetch;
		const call = bitcoinRpcCall({ url: "http://bitcoind.test", fetch: fn });
		try {
			await call("getrawtransaction", [TXID, false]);
			throw new Error("expected rejection");
		} catch (error) {
			expect(error).toBeInstanceOf(BitcoinRpcError);
		}
	});

	test("an Esplora network failure never echoes the esploraUrl", async () => {
		const fn = (async (_url: string, init: RequestInit) => {
			if (init.method === "POST") return noSuchTx();
			throw new Error(`connect ECONNREFUSED ${ESPLORA}`);
		}) as unknown as typeof fetch;
		const call = bitcoinRpcCall({
			url: "http://bitcoind.test",
			esploraUrl: ESPLORA,
			fetch: fn,
		});
		const err = await failureOf(call("getrawtransaction", [TXID, false]));
		expect(err.failure).toBe("network");
		expect(err.message).not.toContain("esplora.test");
		expect(err.message).not.toContain(ESPLORA);
	});

	test("an Esplora timeout classifies as timeout rather than aborted", async () => {
		const controller = new AbortController();
		const fn = (async (_url: string, init: RequestInit) => {
			if (init.method === "POST") return noSuchTx();
			controller.abort();
			throw new Error("timed out");
		}) as unknown as typeof fetch;
		const call = bitcoinRpcCall(
			{
				url: "http://bitcoind.test",
				esploraUrl: ESPLORA,
				fetch: fn,
				timeoutMs: 5,
			},
			{ timeoutSignal: () => controller.signal },
		);
		const err = await failureOf(call("getrawtransaction", [TXID, false]));
		expect(err.failure).toBe("timeout");
	});

	test("an Esplora caller abort classifies as aborted", async () => {
		const caller = new AbortController();
		const fn = (async (_url: string, init: RequestInit) => {
			if (init.method === "POST") return noSuchTx();
			caller.abort();
			throw new Error("aborted");
		}) as unknown as typeof fetch;
		const call = bitcoinRpcCall({
			url: "http://bitcoind.test",
			esploraUrl: ESPLORA,
			fetch: fn,
			timeoutMs: 5000,
		});
		const err = await failureOf(
			call("getrawtransaction", [TXID, false], { signal: caller.signal }),
		);
		expect(err.failure).toBe("aborted");
	});

	test("parseEsploraUrls handles single, comma-separated, whitespace, slashes, and blank values", () => {
		expect(parseEsploraUrls(undefined)).toEqual([]);
		expect(parseEsploraUrls("")).toEqual([]);
		expect(parseEsploraUrls("  ,  , /// ")).toEqual([]);
		expect(parseEsploraUrls("https://e1.test/api/")).toEqual([
			"https://e1.test/api",
		]);
		expect(
			parseEsploraUrls(" https://e1.test/api/// , , https://e2.test/api/ "),
		).toEqual(["https://e1.test/api", "https://e2.test/api"]);
	});

	test("comma-separated esploraUrl fails over on HTTP 503 and returns verified tx", async () => {
		const requests: string[] = [];
		const fn = (async (url: string, init: RequestInit) => {
			requests.push(url);
			if (init.method === "POST") return noSuchTx();
			if (url.startsWith("https://e1.test/api")) {
				return new Response("overloaded", { status: 503 });
			}
			if (url === `https://e2.test/api/tx/${TXID}/hex`) {
				return new Response(RAW_TX);
			}
			return new Response("unexpected", { status: 500 });
		}) as unknown as typeof fetch;
		const call = bitcoinRpcCall({
			url: "http://bitcoind.test",
			esploraUrl: "https://e1.test/api,https://e2.test/api",
			fetch: fn,
		});
		expect(await call<string>("getrawtransaction", [TXID, false])).toBe(RAW_TX);
		expect(requests).toEqual([
			"http://bitcoind.test",
			`https://e1.test/api/tx/${TXID}/hex`,
			`https://e2.test/api/tx/${TXID}/hex`,
		]);
	});

	test("comma-separated esploraUrl fails over on primary timeout and returns verified tx", async () => {
		const requests: string[] = [];
		const timeoutControllers: AbortController[] = [];
		const fn = (async (url: string, init: RequestInit) => {
			requests.push(url);
			if (init.method === "POST") return noSuchTx();
			if (url.startsWith("https://e1.test/api")) {
				timeoutControllers[1]?.abort();
				throw new Error("timed out");
			}
			if (url === `https://e2.test/api/tx/${TXID}/hex`) {
				return new Response(RAW_TX);
			}
			return new Response("unexpected", { status: 500 });
		}) as unknown as typeof fetch;
		const call = bitcoinRpcCall(
			{
				url: "http://bitcoind.test",
				esploraUrl: "https://e1.test/api,https://e2.test/api",
				fetch: fn,
				timeoutMs: 30_000,
			},
			{
				timeoutSignal: () => {
					const c = new AbortController();
					timeoutControllers.push(c);
					return c.signal;
				},
			},
		);
		expect(await call<string>("getrawtransaction", [TXID, false])).toBe(RAW_TX);
		expect(requests).toEqual([
			"http://bitcoind.test",
			`https://e1.test/api/tx/${TXID}/hex`,
			`https://e2.test/api/tx/${TXID}/hex`,
		]);
	});

	test("when all Esplora URLs fail, thrown error never echoes any URL", async () => {
		const fn = (async (url: string, init: RequestInit) => {
			if (init.method === "POST") return noSuchTx();
			throw new Error(`connect ECONNREFUSED ${url}`);
		}) as unknown as typeof fetch;
		const call = bitcoinRpcCall({
			url: "http://bitcoind.test",
			esploraUrl:
				"https://primary.esplora.test/api,https://backup.esplora.test/api",
			fetch: fn,
		});
		const err = await failureOf(call("getrawtransaction", [TXID, false]));
		expect(err.failure).toBe("network");
		expect(err.message).not.toContain("primary.esplora.test");
		expect(err.message).not.toContain("backup.esplora.test");
	});
});
