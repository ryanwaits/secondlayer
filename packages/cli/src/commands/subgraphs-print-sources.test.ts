import { describe, expect, test } from "bun:test";
import { topicsForPrintSource } from "@secondlayer/subgraphs";
import { collectPinnedPrintSources } from "./subgraphs.ts";

const CONTRACT = "SP102V8P0F7JX67ARQ77WEA3D3CFB5XW39REDT0AM.amm-pool-v2-01";

const schemaTopics = [
	{ topic: "swap-x-for-y", discriminant: "action" as const },
	{ topic: "swap-y-for-x", discriminant: "action" as const },
	{ topic: "swap-x-for-y", discriminant: "topic" as const },
	{ topic: "*" },
];

describe("collectPinnedPrintSources", () => {
	test("keeps the where pin on print_event sources", () => {
		expect(
			collectPinnedPrintSources({
				swapXForY: {
					type: "print_event",
					contractId: CONTRACT,
					where: { action: "swap-x-for-y" },
				},
				vault: { type: "print_event", contractId: CONTRACT, topic: "deposit" },
				traited: { type: "print_event", contractId: CONTRACT, trait: {} },
				transfers: { type: "stx_transfer" },
			}),
		).toEqual([
			{
				sourceName: "swapXForY",
				contractId: CONTRACT,
				where: { action: "swap-x-for-y" },
			},
			{ sourceName: "vault", contractId: CONTRACT, topic: "deposit" },
		]);
	});

	test("a where.action source selects only its action group", () => {
		const [pinned] = collectPinnedPrintSources({
			swapXForY: {
				type: "print_event",
				contractId: CONTRACT,
				where: { action: "swap-x-for-y" },
			},
		});
		expect(
			topicsForPrintSource(schemaTopics, {
				topic: pinned.topic,
				where: pinned.where,
			}),
		).toEqual([{ topic: "swap-x-for-y", discriminant: "action" }]);
	});
});
