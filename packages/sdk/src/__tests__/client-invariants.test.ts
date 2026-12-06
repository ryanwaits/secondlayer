import { describe, expect, test } from "bun:test";
import {
	ApiError,
	Index,
	MemoryEtagCache,
	type StreamsDumpFile,
	createStreamsClient,
} from "../index.ts";
import { assertCursorForward } from "../streams/consumer.ts";
import { decode } from "../streams/decode.ts";
import type { StreamsEvent } from "../streams/types.ts";

const TIP = {
	block_height: 200,
	block_hash: "0x01",
	burn_block_height: 300,
	finalized_height: 190,
	lag_seconds: 0,
};

function jsonResponse(body: unknown): Response {
	return new Response(JSON.stringify(body), {
		status: 200,
		headers: { "Content-Type": "application/json" },
	});
}

const forkAt90 = {
	detected_at: "2026-05-02T22:00:00.000Z",
	fork_point_height: 90,
	orphaned_range: { from: "91:0", to: "100:0" },
	new_canonical_tip: "100:0",
};

describe("bitcoin consume reorgs", () => {
	test("idle polls read the bitcoin reorg list and rewind keeps the btc tag", async () => {
		const reorgUrls: URL[] = [];
		const client = createStreamsClient({
			apiKey: "sk-test",
			fetchImpl: async (input) => {
				const url = new URL(input.toString());
				if (url.pathname.endsWith("/streams/reorgs")) {
					reorgUrls.push(url);
					return jsonResponse({ reorgs: [forkAt90], next_since: null });
				}
				return jsonResponse({
					events: [],
					next_cursor: null,
					tip: TIP,
					reorgs: [],
				});
			},
		});

		const rewound: Array<string | null> = [];
		await client.events.consume({
			chain: "bitcoin",
			fromCursor: "btc:100:5",
			batchSize: 10,
			mode: "bounded",
			onBatch: () => undefined,
			onReorg: (_reorg, ctx) => {
				rewound.push(ctx.cursor);
			},
		});

		expect(reorgUrls.length).toBeGreaterThan(0);
		expect(reorgUrls[0]?.searchParams.get("chain")).toBe("bitcoin");
		expect(rewound).toHaveLength(1);
		expect(rewound[0]?.startsWith("btc:89:")).toBe(true);
	});
});

describe("events.replay", () => {
	const file = (from: number, to: number, max: string): StreamsDumpFile => ({
		path: `events/block_height/${from}-${to}/events.parquet`,
		from_block: from,
		to_block: to,
		min_cursor: `${from}:0`,
		max_cursor: max,
		row_count: 1,
		byte_size: 1,
		sha256: "x",
		schema_version: 1,
		created_at: "2026-05-29T00:00:00.000Z",
	});
	const manifest = {
		dataset: "stacks-streams",
		network: "mainnet",
		version: "v0",
		schema_version: 1,
		generated_at: "2026-05-29T00:00:00.000Z",
		producer_version: "1.0.0",
		finality_lag_blocks: 6,
		latest_finalized_cursor: "19999:2",
		coverage: { from_block: 0, to_block: 19999 },
		files: [file(0, 9999, "9999:5"), file(10000, 19999, "19999:2")],
	};

	function clientWith(requests: string[]) {
		return createStreamsClient({
			apiKey: "sk-test",
			baseUrl: "http://secondlayer.test",
			dumpsBaseUrl: "https://dumps.secondlayer.test",
			verifyDumpsManifest: false,
			fetchImpl: (async (input: string | URL | Request) => {
				const url = String(input);
				if (url.endsWith("/manifest/latest.json")) {
					return jsonResponse(manifest);
				}
				requests.push(url);
				if (new URL(url).pathname.endsWith("/streams/reorgs")) {
					return jsonResponse({ reorgs: [], next_since: null });
				}
				return jsonResponse({
					events: [],
					next_cursor: null,
					tip: TIP,
					reorgs: [],
				});
			}) as never,
		});
	}

	test("an abort mid-dump returns the last completed file, not the manifest's finalized cursor", async () => {
		const requests: string[] = [];
		const controller = new AbortController();
		const result = await clientWith(requests).events.replay({
			from: "genesis",
			mode: "bounded",
			signal: controller.signal,
			onDumpFile: () => controller.abort(),
			onBatch: () => undefined,
		});
		expect(result.cursor).toBe("9999:5");
		expect(requests).toEqual([]);
	});

	test("the live tail polls the reorg list on idle pages", async () => {
		const requests: string[] = [];
		await clientWith(requests).events.replay({
			from: "genesis",
			mode: "bounded",
			onDumpFile: () => undefined,
			onBatch: () => undefined,
			onReorg: () => undefined,
		});
		expect(requests.some((u) => u.includes("/v1/streams/reorgs"))).toBe(true);
	});
});

describe("decode", () => {
	test("throws on an event type it does not know", () => {
		const event = {
			cursor: "1:0",
			block_height: 1,
			block_hash: "0x01",
			burn_block_height: 2,
			tx_id: "0x1",
			tx_index: 0,
			event_index: 0,
			event_type: "future_event",
			contract_id: null,
			payload: {},
			ts: "2026-05-02T21:43:00.000Z",
		} as unknown as StreamsEvent;
		expect(() => decode(event)).toThrow(/Unsupported event_type: future_event/);
	});
});

describe("etag cache scope", () => {
	test("a shared cache never replays one key's page to another key", async () => {
		const cache = new MemoryEtagCache();
		const seenValidators: Array<string | null> = [];
		const fetchImpl = async (
			_input: string | URL | Request,
			init?: RequestInit,
		) => {
			const headers = new Headers(init?.headers);
			seenValidators.push(headers.get("If-None-Match"));
			return new Response(JSON.stringify({ ok: true }), {
				status: 200,
				headers: { ETag: '"v1"', "Content-Type": "application/json" },
			});
		};
		const base = {
			baseUrl: "http://secondlayer.test",
			etagCache: cache,
			fetchImpl,
		};
		await new Index({ ...base, apiKey: "key-a" }).discover();
		await new Index({ ...base, apiKey: "key-b" }).discover();
		await new Index({ ...base, apiKey: "key-a" }).discover();
		expect(seenValidators).toEqual([null, null, '"v1"']);
	});
});

describe("assertCursorForward", () => {
	test("rejects a desc cursor that moves forward", () => {
		expect(() => assertCursorForward("desc:50:2", "desc:60:0")).toThrow(
			ApiError,
		);
	});

	test("accepts a desc cursor that pages older and an asc cursor that pages newer", () => {
		expect(() => assertCursorForward("desc:50:2", "desc:40:9")).not.toThrow();
		expect(() => assertCursorForward("50:2", "60:0")).not.toThrow();
		expect(() => assertCursorForward("50:2", "40:0")).toThrow(ApiError);
	});
});

describe("index.stateWrites principal", () => {
	test("list and walk send principal with contract_id", async () => {
		const urls: URL[] = [];
		const index = new Index({
			baseUrl: "http://secondlayer.test",
			apiKey: "key",
			fetchImpl: async (input) => {
				urls.push(new URL(String(input)));
				return jsonResponse({
					state_writes: [],
					next_cursor: null,
					tip: TIP,
					reorgs: [],
				});
			},
		});
		const filters = {
			contractId: "SM3VDXK3WZZSA84XXFKAFAF15NNZX32CTSG82JFQ4.sbtc-token",
			principal: "SP182A5TQC0E1BNPKKXQW5Y17ACJC0PNM007AKY4Q",
		};
		await index.stateWrites.list(filters);
		for await (const _ of index.stateWrites.walk(filters)) {
		}
		expect(urls).toHaveLength(2);
		for (const url of urls) {
			expect(url.pathname).toBe("/v1/index/state-writes");
			expect(url.searchParams.get("contract_id")).toBe(filters.contractId);
			expect(url.searchParams.get("principal")).toBe(filters.principal);
		}
	});
});

describe("index.state", () => {
	test("walk pins the first page's at_height and pages by key cursor", async () => {
		const urls: URL[] = [];
		const row = (key: string) => ({
			key,
			block_height: 150,
			ordinal: 0,
			tx_index: 0,
			value_hex: "3031",
		});
		const index = new Index({
			baseUrl: "http://secondlayer.test",
			apiKey: "key",
			fetchImpl: async (input) => {
				const url = new URL(String(input));
				urls.push(url);
				const first = !url.searchParams.has("cursor");
				return jsonResponse({
					state: first ? [row("vm::a"), row("vm::b")] : [row("vm::c")],
					next_cursor: first ? "dm06OmI" : null,
					at_height: 180,
					tip: TIP,
				});
			},
		});
		const contractId =
			"SP1A27KFY4XERQCCRCARCYD1CC5N7M6688BSYADJ7.v0-market-vault";
		const principal = "SP2MYQF316JWNY0M6MBGRFPZS17GJKRA26ZPB35HM";
		const keys: string[] = [];
		for await (const r of index.state.walk({
			contractId,
			principal,
			batchSize: 2,
		})) {
			keys.push(r.key);
		}
		expect(keys).toEqual(["vm::a", "vm::b", "vm::c"]);
		expect(urls).toHaveLength(2);
		for (const url of urls) {
			expect(url.pathname).toBe("/v1/index/state");
			expect(url.searchParams.get("contract_id")).toBe(contractId);
			expect(url.searchParams.get("principal")).toBe(principal);
			expect(url.searchParams.has("from_height")).toBe(false);
		}
		expect(urls[0]?.searchParams.has("at_height")).toBe(false);
		expect(urls[1]?.searchParams.get("at_height")).toBe("180");
		expect(urls[1]?.searchParams.get("cursor")).toBe("dm06OmI");

		urls.length = 0;
		await index.state.list({ contractId, atHeight: 100, txContext: true });
		expect(urls[0]?.searchParams.get("at_height")).toBe("100");
		expect(urls[0]?.searchParams.get("tx_context")).toBe("true");
	});
});

describe("index.principals.contracts", () => {
	test("reads the principal's contracts with the cursor and limit", async () => {
		const urls: URL[] = [];
		const index = new Index({
			baseUrl: "http://secondlayer.test",
			apiKey: "key",
			fetchImpl: async (input) => {
				urls.push(new URL(String(input)));
				return jsonResponse({
					contracts: [
						{
							contract_id:
								"SP1A27KFY4XERQCCRCARCYD1CC5N7M6688BSYADJ7.v0-market-vault",
							first_height: 150,
							last_height: 180,
							writes: 3,
						},
					],
					next_cursor: null,
					tip: TIP,
				});
			},
		});
		const principal = "SP2MYQF316JWNY0M6MBGRFPZS17GJKRA26ZPB35HM";
		const page = await index.principals.contracts(principal, {
			cursor: "U1Aw",
			limit: 50,
		});
		expect(page.contracts[0]?.writes).toBe(3);
		expect(urls[0]?.pathname).toBe(
			`/v1/index/principals/${principal}/contracts`,
		);
		expect(urls[0]?.searchParams.get("cursor")).toBe("U1Aw");
		expect(urls[0]?.searchParams.get("limit")).toBe("50");

		urls.length = 0;
		await index.principals.contracts(`${principal}.vault`);
		expect(urls[0]?.pathname).toBe(
			`/v1/index/principals/${principal}.vault/contracts`,
		);
		expect([...(urls[0]?.searchParams.keys() ?? [])]).toEqual([]);
	});
});
