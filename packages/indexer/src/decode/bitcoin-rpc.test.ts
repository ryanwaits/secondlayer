import { describe, expect, test } from "bun:test";
import { bitcoinConfirmationReader } from "./bitcoin-rpc.ts";

describe("bitcoinConfirmationReader blockHash hint", () => {
	const TXID = `0x${"ab".repeat(32)}`;
	const BARE = "ab".repeat(32);
	const HASH_OLD = "11".repeat(32);
	const HASH_NEW = "22".repeat(32);

	test("uses blockHash hint on active chain without unhinted fallback", async () => {
		const calls: Array<{ method: string; params: unknown[] }> = [];
		const fetchImpl = (async (_url: string, init: RequestInit) => {
			const body = JSON.parse(init.body as string) as {
				method: string;
				params: unknown[];
			};
			calls.push({ method: body.method, params: body.params });
			if (body.method === "getrawtransaction") {
				return Response.json({
					result: {
						in_active_chain: true,
						blockhash: HASH_OLD,
						confirmations: 6,
					},
					error: null,
				});
			}
			return Response.json({ result: { height: 980700 }, error: null });
		}) as unknown as typeof fetch;

		const reader = bitcoinConfirmationReader({
			url: "http://bitcoind.test",
			fetch: fetchImpl,
		});
		const res = await reader.getConfirmations(TXID, HASH_OLD);
		expect(res).toEqual({
			txid: TXID,
			found: true,
			confirmations: 6,
			blockHash: HASH_OLD,
			blockHeight: 980700,
		});
		expect(calls).toEqual([
			{ method: "getrawtransaction", params: [BARE, true, HASH_OLD] },
			{ method: "getblockheader", params: [HASH_OLD, true] },
		]);
	});

	test("falls back to unhinted lookup when hinted block is off the active chain", async () => {
		const calls: Array<{ method: string; params: unknown[] }> = [];
		const fetchImpl = (async (_url: string, init: RequestInit) => {
			const body = JSON.parse(init.body as string) as {
				method: string;
				params: unknown[];
			};
			calls.push({ method: body.method, params: body.params });
			if (body.method === "getrawtransaction" && body.params.length === 3) {
				return Response.json({
					result: { in_active_chain: false, blockhash: HASH_OLD },
					error: null,
				});
			}
			if (body.method === "getrawtransaction") {
				return Response.json({
					result: { blockhash: HASH_NEW, confirmations: 2 },
					error: null,
				});
			}
			return Response.json({ result: { height: 980701 }, error: null });
		}) as unknown as typeof fetch;

		const reader = bitcoinConfirmationReader({
			url: "http://bitcoind.test",
			fetch: fetchImpl,
		});
		const res = await reader.getConfirmations(TXID, HASH_OLD);
		expect(res).toEqual({
			txid: TXID,
			found: true,
			confirmations: 2,
			blockHash: HASH_NEW,
			blockHeight: 980701,
		});
		expect(calls).toEqual([
			{ method: "getrawtransaction", params: [BARE, true, HASH_OLD] },
			{ method: "getrawtransaction", params: [BARE, true] },
			{ method: "getblockheader", params: [HASH_NEW, true] },
		]);
	});

	test("falls back to unhinted lookup when hinted lookup returns -5", async () => {
		const calls: Array<{ method: string; params: unknown[] }> = [];
		const fetchImpl = (async (_url: string, init: RequestInit) => {
			const body = JSON.parse(init.body as string) as {
				method: string;
				params: unknown[];
			};
			calls.push({ method: body.method, params: body.params });
			if (body.method === "getrawtransaction" && body.params.length === 3) {
				return new Response(
					JSON.stringify({
						result: null,
						error: { code: -5, message: "No such transaction in block" },
					}),
					{ status: 500 },
				);
			}
			return new Response(
				JSON.stringify({
					result: null,
					error: { code: -5, message: "No such transaction" },
				}),
				{ status: 500 },
			);
		}) as unknown as typeof fetch;

		const reader = bitcoinConfirmationReader({
			url: "http://bitcoind.test",
			fetch: fetchImpl,
		});
		const res = await reader.getConfirmations(TXID, HASH_OLD);
		expect(res).toEqual({
			txid: TXID,
			found: false,
			confirmations: 0,
			blockHash: null,
			blockHeight: null,
		});
		expect(calls).toEqual([
			{ method: "getrawtransaction", params: [BARE, true, HASH_OLD] },
			{ method: "getrawtransaction", params: [BARE, true] },
		]);
	});
});
