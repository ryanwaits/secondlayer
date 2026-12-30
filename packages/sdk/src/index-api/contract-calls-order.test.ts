import { describe, expect, test } from "bun:test";
import { Index } from "./client.ts";

describe("index.contractCalls.list order param", () => {
	test("sends order=desc on GET /v1/index/contract-calls", async () => {
		const seenUrls: string[] = [];
		const originalFetch = globalThis.fetch;
		globalThis.fetch = (async (input: string | URL | Request) => {
			seenUrls.push(String(input));
			return new Response(
				JSON.stringify({
					contract_calls: [],
					next_cursor: null,
					tip: {
						block_height: 100,
						block_hash: "0x00",
						finalized_height: 94,
						blocks_behind: 0,
						updated_at: "2026-12-30T00:00:00.000Z",
					},
					reorgs: [],
				}),
				{ status: 200, headers: { "content-type": "application/json" } },
			);
		}) as typeof fetch;

		try {
			const index = new Index({
				baseUrl: "http://127.0.0.1:3800",
			});

			await index.contractCalls.list({
				contractId: "SP1.c",
				limit: 5,
				order: "desc",
			});
		} finally {
			globalThis.fetch = originalFetch;
		}

		expect(seenUrls).toHaveLength(1);
		const url = new URL(seenUrls[0] ?? "");
		expect(url.pathname).toBe("/v1/index/contract-calls");
		expect(url.searchParams.get("order")).toBe("desc");
		expect(url.searchParams.get("limit")).toBe("5");
		expect(url.searchParams.get("contract_id")).toBe("SP1.c");
	});
});
