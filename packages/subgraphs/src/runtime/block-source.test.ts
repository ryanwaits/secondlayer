import { describe, expect, test } from "bun:test";
import type { IndexHttpClient } from "@secondlayer/shared/index-http";
import type { SubgraphDefinition } from "../types.ts";
import {
	PublicApiBlockSource,
	referencedIndexEventTypes,
	sparseProbeTargets,
} from "./block-source.ts";

const SBTC_REGISTRY = "SM3VDXK3WZZSA84XXFKAFAF15NNZX32CTSG82JFQ4.sbtc-registry";
const SBTC_TOKEN = "SM3VDXK3WZZSA84XXFKAFAF15NNZX32CTSG82JFQ4.sbtc-token";

describe("PublicApiBlockSource walkTargets deduplication", () => {
	test("4 print_event sources on the same contract produce 1 walkEvents call", async () => {
		const walkCalls: Array<{
			eventType: string;
			fromHeight: number;
			toHeight: number;
			withTx: boolean;
			contractId?: string;
		}> = [];

		const fakeHttp = {
			walkBlocks: async () => [
				{
					block_height: 100,
					block_hash: "0xabc",
					parent_hash: "0x000",
					burn_block_height: 50,
					burn_block_hash: "0x111",
					block_time: 1_700_000_000,
				},
			],
			walkTransactions: async () => [],
			walkEvents: async (
				eventType: string,
				fromHeight: number,
				toHeight: number,
				withTx: boolean,
				contractId?: string,
			) => {
				walkCalls.push({
					eventType,
					fromHeight,
					toHeight,
					withTx,
					contractId,
				});
				return [];
			},
		} as unknown as IndexHttpClient;

		const duplicateTargets = [
			{ eventType: "print", contractId: SBTC_REGISTRY },
			{ eventType: "print", contractId: SBTC_REGISTRY },
			{ eventType: "print", contractId: SBTC_REGISTRY },
			{ eventType: "print", contractId: SBTC_REGISTRY },
		];
		const source = new PublicApiBlockSource(
			fakeHttp,
			["print"],
			duplicateTargets,
			false,
		);

		await source.loadBlockRange(100, 100);

		expect(walkCalls).toEqual([
			{
				eventType: "print",
				fromHeight: 100,
				toHeight: 100,
				withTx: true,
				contractId: SBTC_REGISTRY,
			},
		]);
	});

	test("distinct contracts for print_event each get one walkEvents call", async () => {
		const walkCalls: Array<{ eventType: string; contractId?: string }> = [];
		const fakeHttp = {
			walkBlocks: async () => [],
			walkTransactions: async () => [],
			walkEvents: async (
				eventType: string,
				_from: number,
				_to: number,
				_withTx: boolean,
				contractId?: string,
			) => {
				walkCalls.push({ eventType, contractId });
				return [];
			},
		} as unknown as IndexHttpClient;

		const subgraph = {
			name: "sbtc-peg-flows",
			sources: {
				deposit: {
					type: "print_event",
					contractId: SBTC_REGISTRY,
					topic: "completed-deposit",
				},
				withdrawCreate: {
					type: "print_event",
					contractId: SBTC_REGISTRY,
					topic: "withdrawal-create",
				},
				withdrawAccept: {
					type: "print_event",
					contractId: SBTC_REGISTRY,
					topic: "withdrawal-accept",
				},
				withdrawReject: {
					type: "print_event",
					contractId: SBTC_REGISTRY,
					topic: "withdrawal-reject",
				},
				tokenPrint: {
					type: "print_event",
					contractId: SBTC_TOKEN,
					topic: "memo",
				},
			},
			schema: {},
			handlers: {},
		} as unknown as SubgraphDefinition;

		const source = new PublicApiBlockSource(
			fakeHttp,
			referencedIndexEventTypes(subgraph),
			sparseProbeTargets(subgraph),
			false,
		);

		await source.loadBlockRange(100, 105);

		expect(walkCalls).toEqual([
			{ eventType: "print", contractId: SBTC_REGISTRY },
			{ eventType: "print", contractId: SBTC_TOKEN },
		]);
	});
});
