import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AbiContract } from "@secondlayer/stacks/clarity";
import { withDerivedAbis } from "../lib/derive-abi.ts";
import {
	DECODER_VERSION,
	deriveOfflineAbis,
	filterHashOf,
	loadCassette,
	peekCassetteAbis,
} from "./subgraph-test.ts";
import { loadSubgraphDefinition } from "./subgraphs.ts";

const tempDirs: string[] = [];

afterEach(() => {
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop();
		if (dir) rmSync(dir, { recursive: true, force: true });
	}
});

const CONTRACT_ID = "SP000000000000000000002Q6VF78.sbtc-withdrawal";

const SAMPLE_ABI: AbiContract = {
	functions: [
		{
			name: "initiate-withdrawal-request",
			access: "public",
			args: [{ name: "amount", type: "uint128" }],
			outputs: { response: { ok: "uint128", error: "uint128" } },
		},
	],
};

const SUBGRAPH_SOURCE = `import { defineSubgraph } from "@secondlayer/subgraphs";

export default defineSubgraph({
	name: "sbtc-withdrawals",
	sources: {
		withdrawals: {
			type: "contract_call",
			contractId: "${CONTRACT_ID}",
			functionName: "initiate-withdrawal-request",
		},
	},
	schema: {
		requests: {
			columns: {
				amount: { type: "uint" },
			},
		},
	},
	handlers: {
		withdrawals: (event, ctx) => {
			ctx.insert("requests", { amount: event.input.amount });
		},
	},
});
`;

describe("subgraph-test offline cassette ABIs", () => {
	test("re-injects cached ABIs offline and reproduces identical filterHash", async () => {
		const dir = mkdtempSync(join(tmpdir(), "sl-cassette-"));
		tempDirs.push(dir);

		const online = await withDerivedAbis(SUBGRAPH_SOURCE, {
			async getContractInfo(id: string) {
				if (id !== CONTRACT_ID) throw new Error(`unexpected ${id}`);
				return SAMPLE_ABI;
			},
		});
		const onlineLoaded = await loadSubgraphDefinition(
			online.source,
			"sbtc-withdrawals.ts",
		);
		const onlineHash = filterHashOf(
			onlineLoaded.bundled.sources as unknown as Record<string, unknown>,
		);

		writeFileSync(
			join(dir, "sbtc-withdrawals.json"),
			JSON.stringify({
				decoderVersion: DECODER_VERSION,
				filterHash: onlineHash,
				subgraph: "sbtc-withdrawals",
				fromHeight: 100,
				toHeight: 200,
				recordedAt: "2026-12-30T00:00:00.000Z",
				abis: online.byContract,
				events: { withdrawals: [] },
			}),
		);

		expect(peekCassetteAbis("sbtc-withdrawals", dir)).toEqual(
			online.byContract,
		);

		const offline = await deriveOfflineAbis(SUBGRAPH_SOURCE, dir);
		expect(offline.byContract).toEqual(online.byContract);

		const offlineLoaded = await loadSubgraphDefinition(
			offline.source,
			"sbtc-withdrawals.ts",
		);
		const offlineHash = filterHashOf(
			offlineLoaded.bundled.sources as unknown as Record<string, unknown>,
		);
		expect(offlineHash).toBe(onlineHash);

		const cassette = loadCassette("sbtc-withdrawals", offlineHash, dir);
		expect(cassette).not.toBeNull();
		expect(cassette && "stale" in cassette).toBe(false);
	});
});
