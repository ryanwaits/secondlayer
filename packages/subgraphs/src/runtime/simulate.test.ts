import { describe, expect, it } from "bun:test";
import type { Block, Event, Transaction } from "@secondlayer/shared/db";
import type { BlockData } from "./batch-loader.ts";
import type { ChainDataReader } from "./chain-data-reader.ts";
import { type SimulateSources, simulateTriggers } from "./simulate.ts";

const VAULT = "SP102V8P0F7JX67ARQ77WEA3D3CFB5XW39REDT0AM.amm-vault-v2-01";
const SBTC = "SM3VDXK3WZZSA84XXFKAFAF15NNZX32CTSG82JFQ4.sbtc-token::sbtc-token";

function tx(height: number, id: string): Transaction {
	return {
		tx_id: id,
		block_height: height,
		tx_index: 0,
		type: "contract_call",
		sender: "SP1",
		status: "success",
		contract_id: null,
		function_name: null,
		function_args: null,
		raw_result: null,
		raw_tx: "",
		created_at: new Date(0),
	} as Transaction;
}

function event(o: Partial<Event>): Event {
	return {
		id: `${o.tx_id}#${o.event_index}`,
		block_height: 100,
		event_index: 0,
		data: {},
		created_at: new Date(0),
		...o,
	} as Event;
}

function chain(): Map<number, BlockData> {
	const blocks = new Map<number, BlockData>();
	for (let height = 100; height <= 104; height++) {
		const id = `0x${height}`;
		blocks.set(height, {
			block: {
				height,
				hash: `0xhash${height}`,
				timestamp: 1_750_000_000 + height,
			} as Block,
			txs: [tx(height, id)],
			events: [
				event({
					tx_id: id,
					block_height: height,
					event_index: 0,
					type: "ft_transfer_event",
					data: {
						asset_identifier: SBTC,
						sender: VAULT,
						recipient: "SP2",
						amount: String(height),
					},
				}),
				event({
					tx_id: id,
					block_height: height,
					event_index: 1,
					type: "stx_transfer_event",
					data: { sender: "SP1", recipient: "SP2", amount: "1" },
				}),
			],
			vmEvents: [
				event({
					tx_id: id,
					block_height: height,
					event_index: 0,
					type: "map_set",
					data: {
						contract_identifier: VAULT,
						map_name: "reserve",
						raw_key: "0x0a",
						raw_value: "0x0b",
					},
				}),
			],
		});
	}
	return blocks;
}

function sources(): SimulateSources {
	const blocks = chain();
	const reader = {
		sbtcEvents: async () => [],
		traitContractIds: async () => [],
	} as unknown as ChainDataReader;
	return {
		reader,
		loadBlockRange: async (from, to) =>
			new Map([...blocks].filter(([h]) => h >= from && h <= to)),
	};
}

describe("simulateTriggers", () => {
	it("returns the apply envelope the live matcher builds for each historical match", async () => {
		const result = await simulateTriggers(
			{
				triggers: [{ type: "map_set", contractId: VAULT, map: "reserve" }],
				fromHeight: 100,
				toHeight: 104,
				limit: 10,
			},
			sources(),
		);
		expect(result.scanned_blocks).toBe(5);
		expect(result.matched_count).toBe(5);
		expect(result.samples[0]).toEqual({
			block_height: 100,
			tx_id: "0x100",
			event_type: "chain.map_set.apply",
			payload: {
				action: "apply",
				block_hash: "0xhash100",
				block_height: 100,
				block_time: new Date((1_750_000_000 + 100) * 1000).toISOString(),
				tx_id: "0x100",
				canonical: true,
				trigger: "map_set",
				event: {
					tx_id: "0x100",
					type: "map_set",
					event_index: 0,
					data: {
						contract_identifier: VAULT,
						map_name: "reserve",
						raw_key: "0x0a",
						raw_value: "0x0b",
					},
				},
			},
		});
	});

	it("counts every match but keeps at most limit samples", async () => {
		const result = await simulateTriggers(
			{
				triggers: [{ type: "ft_transfer", assetIdentifier: SBTC }],
				fromHeight: 100,
				toHeight: 104,
				limit: 2,
			},
			sources(),
		);
		expect(result.matched_count).toBe(5);
		expect(result.samples.map((s) => s.block_height)).toEqual([100, 101]);
	});

	it("filters on trigger fields the way a live webhook does", async () => {
		const result = await simulateTriggers(
			{
				triggers: [
					{ type: "ft_transfer", assetIdentifier: SBTC, minAmount: "103" },
				],
				fromHeight: 100,
				toHeight: 104,
				limit: 10,
			},
			sources(),
		);
		expect(result.samples.map((s) => s.block_height)).toEqual([103, 104]);
	});

	it("counts only rows of the event types the triggers read", async () => {
		const classic = await simulateTriggers(
			{
				triggers: [{ type: "ft_transfer" }],
				fromHeight: 100,
				toHeight: 104,
				limit: 1,
			},
			sources(),
		);
		expect(classic.scanned_rows).toEqual({ classic: 5, vm: 0 });

		const vm = await simulateTriggers(
			{
				triggers: [{ type: "map_set" }, { type: "contract_call" }],
				fromHeight: 100,
				toHeight: 104,
				limit: 1,
			},
			sources(),
		);
		expect(vm.scanned_rows).toEqual({ classic: 5, vm: 5 });
	});
});
