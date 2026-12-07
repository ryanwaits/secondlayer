import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { bitcoinRpcClientFromEnv } from "./rpc.ts";

const RAW_TX =
	"01000000010000000000000000000000000000000000000000000000000000000000000000ffffffff0704ffff001d0102ffffffff0100f2052a01000000434104d46c4968bde02899d2aa0963367c7a6ce34eec332b32e42e5f3407e052d64ac625da6f0718e7b302140434bd725706957c092db53805b821a85b23a7ac61725bac00000000";
const TXID = "b1fea52486ce0c62bb442b530a3f0132b826c74e473d1f2c220bfa78111c5082";

afterEach(() => {
	delete process.env.BITCOIN_RPC_URL;
	delete process.env.BITCOIN_RPC_AUTH;
	delete process.env.BITCOIN_ESPLORA_URL;
});

describe("bitcoinRpcClientFromEnv esplora forwarding", () => {
	test("forwards BITCOIN_ESPLORA_URL so a pruned -5 falls back to Esplora", async () => {
		process.env.BITCOIN_RPC_URL = "http://bitcoind.test";
		process.env.BITCOIN_RPC_AUTH = btoa("u:p");
		process.env.BITCOIN_ESPLORA_URL = "https://esplora.test/api";
		const esploraHits: string[] = [];
		const spy = spyOn(globalThis, "fetch").mockImplementation((async (
			input: string,
			init?: RequestInit,
		) => {
			if (init?.method === "POST") {
				return new Response(
					JSON.stringify({
						result: null,
						error: { code: -5, message: "no such transaction" },
					}),
					{ status: 500 },
				);
			}
			esploraHits.push(input);
			return new Response(RAW_TX);
		}) as unknown as typeof fetch);
		try {
			const client = bitcoinRpcClientFromEnv();
			const hex = await client.getrawtransaction(TXID, false);
			expect(hex).toBe(RAW_TX);
			expect(esploraHits).toEqual([`https://esplora.test/api/tx/${TXID}/hex`]);
		} finally {
			spy.mockRestore();
		}
	});
});
