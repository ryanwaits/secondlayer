import { describe, expect, test } from "bun:test";
import {
	canonicalJson,
	semanticObserverSha256,
	sha256Hex,
} from "./observer-journal.ts";
import {
	VM_NODE_TO_STORED_TYPE,
	parseBlock,
	parseEvent,
	parseTransaction,
	parseVmEvent,
	stripNullBytes,
	vmTxIndexById,
} from "./parser";
import type {
	NewBlockPayload,
	TransactionEvent,
	TransactionPayload,
	VmTraceEvent,
} from "./types/node-events";

function blockPayload(overrides: Partial<NewBlockPayload>): NewBlockPayload {
	return {
		block_hash: "0xblock",
		block_height: 123,
		index_block_hash: "0xindex",
		parent_block_hash: "0xparent",
		parent_index_block_hash: "0xparentindex",
		burn_block_hash: "0xburn",
		burn_block_height: 456,
		miner_txid: "0xminer",
		transactions: [],
		events: [],
		...overrides,
	};
}

describe("parseBlock", () => {
	test("uses timestamp from replay payloads", () => {
		const block = parseBlock(blockPayload({ timestamp: 1700000000 }));

		expect(block.timestamp).toBe(1700000000);
	});

	test("falls back to live node burn_block_time", () => {
		const block = parseBlock(blockPayload({ burn_block_time: 1700000001 }));

		expect(block.timestamp).toBe(1700000001);
	});

	test("falls back to block_time and burn_block_timestamp aliases", () => {
		expect(parseBlock(blockPayload({ block_time: 1700000002 })).timestamp).toBe(
			1700000002,
		);
		expect(
			parseBlock(blockPayload({ burn_block_timestamp: 1700000003 })).timestamp,
		).toBe(1700000003);
	});

	test("keeps genesis-style missing timestamps as zero", () => {
		const block = parseBlock(blockPayload({}));

		expect(block.timestamp).toBe(0);
	});
});

describe("parseTransaction", () => {
	test("decodes token_transfer from raw_tx", async () => {
		// Real mainnet token transfer transaction
		const tx: TransactionPayload = {
			txid: "0x44fcbeb8a54540234eb2885b64b35b30112b6aa75cff10bb78e7ebf52adf49b7",
			raw_tx:
				"0x00000000010400f2bba6df751755ab9ac1df8b387d981cfe265cdf000000000023b83c00000000000000b4000105c7d1e497ff1e980f6504947cd9f079f793041009c69179357883ec13c2b7661e541151591a4ededf6b0801d1a01ee32333420459d6029788001ceded4c5164030200000000000516fbd9a1702f4ecc44fc01f1894c72fcbb23a53ce8000000000000000100000000000000000000000000000000000000000000000000000000000000000000",
			status: "success",
			tx_index: 0,
		};

		const result = await parseTransaction(tx, 100);

		expect(result).not.toBeNull();
		expect(result?.type).toBe("token_transfer");
		expect(result?.sender).toBe("SP3SBQ9PZEMBNBAWTR7FRPE3XK0EFW9JWVX4G80S2");
		expect(result?.tx_id).toBe(tx.txid);
		expect(result?.block_height).toBe(100);
	});

	test("returns null for malformed tx without txid", async () => {
		const tx = {
			raw_tx: "0x00",
			status: "success",
			tx_index: 0,
		} as unknown as TransactionPayload;

		const result = await parseTransaction(tx, 100);

		expect(result).toBeNull();
	});

	test("falls back to unknown when raw_tx is invalid", async () => {
		const tx: TransactionPayload = {
			txid: "0xabc123",
			raw_tx: "0xinvalid",
			status: "success",
			tx_index: 0,
		};

		const result = await parseTransaction(tx, 100);

		expect(result).not.toBeNull();
		expect(result?.type).toBe("unknown");
		expect(result?.sender).toBe("unknown");
	});

	test("uses payload tx_type and sender_address as fallback when API unavailable", async () => {
		// When raw_tx decode fails and API lookup fails, falls back to unknown
		// The payload values (tx_type, sender_address) are used as fallback after API lookup
		// In tests without network, API returns null, so we get unknown
		const tx = {
			txid: "0xabc123",
			raw_tx: "0xinvalid",
			tx_type: "token_transfer",
			sender_address: "SP123456",
			status: "success",
			tx_index: 0,
		} as unknown as TransactionPayload;

		const result = await parseTransaction(tx, 100);

		expect(result).not.toBeNull();
		// API fetch fails in test environment, so we fall back to payload values
		expect(result?.type).toBe("token_transfer");
		expect(result?.sender).toBe("SP123456");
	});

	test("decodes contract_call from raw_tx", async () => {
		// Real mainnet contract_call transaction
		const tx: TransactionPayload = {
			txid: "0x4b2a9691397f8ba0288af0956acf606273d77bc96e4744e47820b171570cf602",
			raw_tx:
				"0x000000000104006200dacf92f6eb9a9479f1465db2ccc68744d1b2000000000000006300000000002dc6c0000070ff05738e61820e191b6baa9e70f3419b4269585bc811a3328d502a4058a6d030e0afaa9f7acb2b6d0446652d6affa676823b7a7fa176928a4c051ba2dae6b80301000000000216fcbf017122aac05c65bacd6684c37a4837edfb6b06676c2d617069046f70656e0000000806167c5f674a8fd08efa61dd9b11121e046dd2c8927304777374780616fc2fe628b1da502c1b5eb3d08727ee6022503b5a0c746f6b656e2d61657573646303010000000000000000000000016af2989b01000000000000000000000000000000050100000000000000000000000000049510010000000000000000000000000000005a0c000000030a6964656e7469666965720200000020ec7a775f46379b5e943c3526b1c8d54cd49749176b0b98e02dde68d1bd335c17076d657373616765020000051f504e41550100000003b801000000040d02cde35248a184e74c4e9f5bbb515ca5b6cb6e61ea4250de5c7414aa061ee8cce204a1159559583b616b161122648e58fbd89a74babdc361ac2654f8e10cb4dc0000032c5773dd30899267ed203a0ef7a53038cc4eafeeda056b66e3b1deeddaf5b17402271db754de1a604450311b478a7e6df2497f922ffae28f317965ea6b9573e500046021dd76923a27b79854f52bd917af717708effb8c51ec78f486f1253663202b53b80bc7b3a50f5b32bbba3e22bc752eb7fae8fe25f9d66bf86131164d7e617c0106a6a7b432b8e65609938d3f8e832d7ea6984c10d1b7ea26de65b0a7bf19ce54812ec1747c6b0658d21717d84472e8801251035cc1bd3225ed7743ab6b21af89c60108f4428c1d31bfc190ddd75a9f2e7e34cab9225ccea7d54b4918a8264b5302deaa6318f1f3ad63966a2c2cc6aa2467af1a61bc21d948bbf95af28566997bd8cb27000aacfcbb922e0f6f75279c6cabae12f63d452699e5172eb355c6814547a12b75556efcf14f4c66aea39b38b600a1daa3b3030583ebd954c2443cfcb5ec3d627cba010b155f76113356975930fac793af411d4d60e1792a426bac100eb6904953a565fe6d809a9c593a6eb34875e5864dbb866bc30c1c8b2ef0aefec641aaef26b87501000c0b142feeeede0718df5827e2b2f80121690ff8f907ff7a990ebe45ac1adb433f1e69a1e627b775869db10df13919db3d5434147f0f6e80ce1c90385e80b89868000d9d67b2f8dda2d05f8c0c7e698e0edec6e57b03947a97d86bc509660260c965675f8c658f80d1d5ce2a549e3756a128dac00497be61c50dbd0c23716bb60c0a8b010e9faec713c619da687aa0f2de4db311aae92be836f6bfa5138927bc03f91423ef35a9ce771aaf0cc2b4db1f8666a5e87574cb0049fb6bb9ad3e103c415b81c79d010fb328fa9d6939f4d42cdf17a6e25b2e288c00b81a68494b5a01688a20679d486479845a4f89d25b44bd91227ea60abed08057fadfc858579e4a46168449d45d9c0110325356c957c69e5cb1304229938c400f986d9c33fbf4d97b12cfc4a87b4ca54909be3d399050c96b753592ecfffd90ad362b1af07644a5f41266087da78ce8a40011c144261cfe2f10d5d92956f5d9a796565a8391fae9ab4838ee757fb4226e0a4b42fcb4df2055a724606e6947b40790e9e2bb691a7efc7c48d79d958e965b19f700697951ff00000000001ae101faedac5851e32b9b23b5f9411a8c2bac4aae3ed4dd7b811dd1a72ea4aa71000000000b0574af0141555756000000000010131d41000027102b8a96875c64abe7d792b1dfae31e2e06ab1876f01005500ec7a775f46379b5e943c3526b1c8d54cd49749176b0b98e02dde68d1bd335c170000000001ca3a91000000000000b85bfffffff800000000697951ff00000000697951fe0000000001cc63fa000000000000a1880daa01e1e42205e0f73624d7d5b1cf224281578ea8013a476da0150c246dfcf6fbc96b5c788934c9159ba97e7eff35a99660caade9db9d2ec40cc64029851ef9e4974aeab998bbcff282134312d3667af3e9802027f9ccac59ce677f8a30cf299b0525b1d4f37200141d6622d599efd93b857631345112ec1a74eccf222900a9f9fdf1af3607ea4d496e3401621d38ea5600f91794b3c296b2dea4de25f3e077a8e5224e543f58be01b87a3cae01214369bdc2e9b35fac3c6c5ad5bcb9f8b38eb76dd3ebc16c449041406ad0e445d71eccdc87e54e61590172a3883f2bbccfa6642ede04b93835394aa12c2e5b3542d0449fc6439387672f1963c5b47eb3bc7bc97a7d22e3066f7261636c650616fcbf017122aac05c65bacd6684c37a4837edfb6b09676c2d6f7261636c65",
			status: "success",
			tx_index: 0,
		};

		const result = await parseTransaction(tx, 100);

		expect(result).not.toBeNull();
		expect(result?.type).toBe("contract_call");
		expect(result?.sender).toBe("SP1H01PPFJBVEQ6MMF7RMCQDJSK38EH6HP8E7M10M");
		expect(result?.contract_id).toBe(
			"SP3YBY0BH4ANC0Q35QB6PD163F943FVFVDFM1SH7S.gl-api",
		);
		expect(result?.function_name).toBe("open");
	});

	test("decodes a multisig token_transfer to its SM sender", async () => {
		// Mainnet block 57628: 2-of-3 P2SH whose public-key field is flagged
		// uncompressed. Sender matches the tx's own stx_transfer_event.
		const tx: TransactionPayload = {
			txid: "0xb5ce63c05b26bc10dbf9239536b0b2ff4a3b81286a861632d655d7a380923ae5",
			raw_tx:
				"0x000000000104010f61a9365d248a6930aa07c93e017d52f731b38000000000000000000000000000000320000000030300a17e6dd3e02da2fd10fb6ba63309de5bb116116ddf39f582620b7a7eb67d1bf337c2393d2de0a1699172e3ed5d6fd550bf68a040ddf3199edfa1a18e5153a692030054b21ab446accff5c5c2735840ee6a1aa56e223af1365d2ba9fb3e821e1a3d336a9b684287fd05bb44297bf88f88048a14dd17adc3112e503795a973cbb8ae8501039e455fb0c57ecf932d983c34dbd6374d8579a0a1be0c52c90d63068a129e62cb00020302000000000005165b139c131c6a870f0d3a8b0459093c433535aeb8000000000001869600000000000000000000000000000000000000000000000000000000000000000000",
			status: "success",
			tx_index: 102,
		};

		const result = await parseTransaction(tx, 57628);

		expect(result?.type).toBe("token_transfer");
		expect(result?.sender).toBe("SM7P3A9PBMJ8MT9GN83WJFG1FN9FECDKG1ETYCJ0");
	});

	// Bitcoin-originated txs carry no Stacks bytes (raw_tx "0x00"); the node
	// describes them in `burnchain_op`. Trimmed from mainnet blocks 120, 58997.
	const sender = (address: string) => ({
		address,
		address_version: 20,
		address_hash_bytes: "0x00",
	});

	test("refuses a transaction without a tx_index instead of placing it at position 0", async () => {
		const tx = {
			txid: "0xc0263c14f689ae757290f90765a28314497f52bd22b8bcbf87a12c764dd9d9be",
			raw_tx: "0x00",
			status: "success",
		} as unknown as TransactionPayload;

		await expect(
			Promise.resolve().then(() => parseTransaction(tx, 120)),
		).rejects.toThrow(/no valid tx_index/);
	});

	test("maps a transfer_stx burnchain op to token_transfer from its sender", async () => {
		const tx: TransactionPayload = {
			txid: "0xc0263c14f689ae757290f90765a28314497f52bd22b8bcbf87a12c764dd9d9be",
			raw_tx: "0x00",
			status: "success",
			tx_index: 1,
			burnchain_op: {
				transfer_stx: {
					sender: sender("SMQ5V9ZVGN62G1X3VJNM2MF64SG6JXS8SKVNTGZQ"),
					recipient: sender("SP2ZP4GJDZJ1FDHTQ963F0292PE9J9752TZJ68F21"),
					transfered_ustx: 2000,
					memo: "0x",
				},
			},
		};

		const result = await parseTransaction(tx, 120);

		expect(result?.type).toBe("token_transfer");
		expect(result?.sender).toBe("SMQ5V9ZVGN62G1X3VJNM2MF64SG6JXS8SKVNTGZQ");
		expect(result?.contract_id).toBeNull();
		expect(result?.function_name).toBeNull();
	});

	test("maps a failed stack_stx burnchain op to a stack-stx contract_call", async () => {
		const tx: TransactionPayload = {
			txid: "0xd65308b6b314284c7dca58dd2ad29d2901dd6e5b1ba3cfe2784f4db025ca9a84",
			raw_tx: "0x00",
			status: "abort_by_response",
			tx_index: 3,
			burnchain_op: {
				stack_stx: {
					sender: sender("SM3ZBCHS6W603C6QJJPQFVC49QE9VQ1ZVFQY1DZX7"),
					reward_addr: "3LuhazHhLxRvuFAgS5CjZs4KmZHytFF4BB",
					stacked_ustx: 10000000000000,
					num_cycles: 12,
				},
			},
		};

		const result = await parseTransaction(tx, 58997);

		expect(result?.type).toBe("contract_call");
		expect(result?.sender).toBe("SM3ZBCHS6W603C6QJJPQFVC49QE9VQ1ZVFQY1DZX7");
		expect(result?.function_name).toBe("stack-stx");
		expect(result?.contract_id).toBeNull();
		expect(result?.status).toBe("abort_by_response");
	});

	test("maps delegate_stx and vote_for_aggregate_key ops to their boot-contract calls", async () => {
		const op = (burnchain_op: TransactionPayload["burnchain_op"]) =>
			parseTransaction(
				{
					txid: "0x01",
					raw_tx: "0x00",
					status: "success",
					tx_index: 0,
					burnchain_op,
				},
				1,
			);

		const delegate = await op({
			delegate_stx: { sender: sender("SP000000000000000000002Q6VF78") },
		});
		const vote = await op({
			vote_for_aggregate_key: {
				sender: sender("SP000000000000000000002Q6VF78"),
			},
		});

		expect(delegate?.type).toBe("contract_call");
		expect(delegate?.function_name).toBe("delegate-stx");
		expect(vote?.type).toBe("contract_call");
		expect(vote?.function_name).toBe("vote-for-aggregate-public-key");
	});
});

describe("parseVmEvent", () => {
	const TX =
		"0x03346e2e50cdd34c253d960bde16d397c27f9c47fa47b435510a50d9f5b14378";
	const TX_INDEX = 4;
	const TX_INDEXES = new Map([[TX, TX_INDEX]]);
	const parseVm = (evt: VmTraceEvent, height: number, index: number) =>
		parseVmEvent(evt, height, index, TX_INDEXES);

	test("maps node types to Secondlayer stored names", () => {
		expect(VM_NODE_TO_STORED_TYPE.contract_call_event).toBe(
			"nested_contract_call",
		);
		expect(VM_NODE_TO_STORED_TYPE.var_set_event).toBe("var_set");
		expect(VM_NODE_TO_STORED_TYPE.map_set_event).toBe("map_set");
		expect(VM_NODE_TO_STORED_TYPE.map_insert_event).toBe("map_insert");
		expect(VM_NODE_TO_STORED_TYPE.map_delete_event).toBe("map_delete");
	});

	test("parses nested contract_call_event onto array index", () => {
		const evt: VmTraceEvent = {
			txid: TX,
			committed: true,
			type: "contract_call_event",
			contract_call_event: {
				contract_identifier: "ST.store",
				sender: "ST",
				caller: "ST.caller",
				function_name: "set-value",
				function_args: ["0x0d"],
				raw_result: "0x0703",
			},
		};
		const parsed = parseVm(evt, 100, 0);
		expect(parsed).toEqual({
			block_height: 100,
			ordinal: 0,
			tx_index: TX_INDEX,
			type: "nested_contract_call",
			data: evt.contract_call_event,
		});
		expect("event_index" in (parsed ?? {})).toBe(false);
	});

	test("parses map_set / map_insert / map_delete / var_set", () => {
		expect(
			parseVm(
				{
					txid: TX,
					type: "map_set_event",
					map_set_event: {
						contract_identifier: "ST.store",
						map_name: "store",
						raw_key: "0x0a",
						raw_value: "0x0b",
					},
				},
				100,
				1,
			)?.type,
		).toBe("map_set");
		expect(
			parseVm(
				{
					txid: TX,
					type: "map_insert_event",
					map_insert_event: {
						contract_identifier: "ST.store",
						map_name: "store",
						raw_key: "0x0a",
						raw_value: "0x0b",
					},
				},
				100,
				2,
			)?.type,
		).toBe("map_insert");
		expect(
			parseVm(
				{
					txid: TX,
					type: "map_delete_event",
					map_delete_event: {
						contract_identifier: "ST.store",
						map_name: "store",
						raw_key: "0x0a",
					},
				},
				100,
				3,
			)?.type,
		).toBe("map_delete");
		expect(
			parseVm(
				{
					txid: TX,
					type: "var_set_event",
					var_set_event: {
						contract_identifier: "ST.store",
						var_name: "count",
						raw_value: "0x01",
					},
				},
				100,
				4,
			)?.type,
		).toBe("var_set");
	});

	test("skips a trace whose typed body is missing instead of storing the envelope", () => {
		expect(
			parseVm(
				{
					txid: TX,
					committed: true,
					type: "map_set_event",
				} as unknown as VmTraceEvent,
				100,
				0,
			),
		).toBeNull();
	});

	test("skips truncated marker (cap dropped writes; not a stored type)", () => {
		expect(
			parseVm(
				{
					txid: TX,
					committed: true,
					type: "truncated",
					truncated: { dropped: 4 },
				},
				100,
				2,
			),
		).toBeNull();
	});

	test("skips unknown types; uses array index not a node ordinal", () => {
		expect(
			parseVm(
				{
					txid: TX,
					type: "not_a_vm_event",
				} as unknown as VmTraceEvent,
				100,
				0,
			),
		).toBeNull();
		const parsed = parseVm(
			{
				txid: TX,
				type: "map_set_event",
				map_set_event: {
					contract_identifier: "ST.store",
					map_name: "store",
					raw_key: "0x0a",
					raw_value: "0x0b",
				},
			},
			100,
			7,
		);
		expect(parsed?.ordinal).toBe(7);
	});

	test("drops a trace from a rolled-back tx (committed: false)", () => {
		const parsed = parseVm(
			{
				txid: TX,
				committed: false,
				type: "map_set_event",
				map_set_event: {
					contract_identifier: "ST.store",
					map_name: "store",
					raw_key: "0x0a",
					raw_value: "0x0b",
				},
			},
			100,
			0,
		);
		expect(parsed).toBeNull();
	});

	test("resolves tx_index from the block's transactions by txid", () => {
		const indexes = vmTxIndexById([
			{ txid: "0xa", tx_index: 0 } as TransactionPayload,
			{ txid: TX, tx_index: 9 } as TransactionPayload,
		]);
		const parsed = parseVmEvent(
			{
				txid: TX,
				type: "var_set_event",
				var_set_event: {
					contract_identifier: "ST.store",
					var_name: "count",
					raw_value: "0x01",
				},
			},
			100,
			0,
			indexes,
		);
		expect(parsed?.tx_index).toBe(9);
	});

	test("throws when the trace's tx is not in the block", () => {
		expect(() =>
			parseVmEvent(
				{
					txid: "0xmissing",
					type: "var_set_event",
					var_set_event: {
						contract_identifier: "ST.store",
						var_name: "count",
						raw_value: "0x01",
					},
				},
				100,
				0,
				TX_INDEXES,
			),
		).toThrow("vm_event for tx 0xmissing not in block 100");
	});

	test("refuses a block whose transaction has no tx_index", () => {
		expect(() =>
			vmTxIndexById([{ txid: "0xa" } as unknown as TransactionPayload]),
		).toThrow(/no valid tx_index/);
	});
});

describe("parseEvent", () => {
	// Mainnet block 862: tx 0x7ea12868… aborted by post-condition; the node
	// still reported its STX burn, flagged committed: false.
	const rolledBack: TransactionEvent = {
		txid: "0x7ea12868f16c217d43c9d934a45b72e74461a660449e3c30e7254675768932f1",
		event_index: 4,
		committed: false,
		type: "stx_burn_event",
		stx_burn_event: {
			amount: "2000000",
			sender: "SP1YMQJR0T1P52RT1VVPZZYZEQXQ5HBE6VWR36HFE",
		},
	};

	test("drops an event from a rolled-back tx (committed: false)", () => {
		expect(parseEvent(rolledBack, 862)).toBeNull();
	});

	test("keeps committed events and events with no committed flag", () => {
		expect(parseEvent({ ...rolledBack, committed: true }, 862)).toEqual({
			tx_id: rolledBack.txid,
			block_height: 862,
			event_index: 4,
			type: "stx_burn_event",
			data: rolledBack.stx_burn_event,
		});
		const { committed: _, ...unflagged } = rolledBack;
		expect(parseEvent(unflagged, 862)?.event_index).toBe(4);
	});
});

describe("stripNullBytes", () => {
	test("returns the exact same reference when no null bytes exist", () => {
		const nested = {
			a: "clean",
			b: [1, "two", { c: true, d: null, e: ["x", "y"] }],
			f: 42,
		};

		const result = stripNullBytes(nested) as typeof nested;

		expect(result).toBe(nested);
		expect(result.b).toBe(nested.b);
		expect(result.b[2]).toBe(nested.b[2]);
	});

	test("clones only dirty branches and leaves clean sibling branches untouched", () => {
		const cleanSibling = { items: ["alpha", "beta"], count: 2 };
		const cleanLeaf = { nested: "untouched" };
		const input = {
			cleanSibling,
			dirtyBranch: {
				text: "a\0b\0\0c",
				list: ["keep", "x\0y", cleanLeaf],
			},
			trailing: "ok",
		};

		const result = stripNullBytes(input) as typeof input;

		expect(result).not.toBe(input);
		expect(result.cleanSibling).toBe(cleanSibling);
		expect(result.dirtyBranch).not.toBe(input.dirtyBranch);
		expect(result.dirtyBranch.text).toBe("abc");
		expect(result.dirtyBranch.list).not.toBe(input.dirtyBranch.list);
		expect(result.dirtyBranch.list[0]).toBe("keep");
		expect(result.dirtyBranch.list[1]).toBe("xy");
		expect(result.dirtyBranch.list[2]).toBe(cleanLeaf);
		expect(result.trailing).toBe("ok");
	});
});

describe("semanticObserverSha256", () => {
	test("matches sha256Hex(canonicalJson({ path, payload })) across complex values", () => {
		const payloads: unknown[] = [
			{
				z: 1,
				a: {
					d: true,
					b: false,
					c: null,
					u: undefined,
				},
				arr: [[], [1, "two", true, null, undefined, { y: 2, x: 1 }]],
				big: 123456789012345678901234567890n,
				negZero: -0,
				float: 12.75,
				escaped: 'quote"slash\\newline\ntab\tunicode\u2028null\0end',
				emptyObj: {},
			},
			[],
			null,
			"plain-string",
			999n,
		];

		for (const path of ["/new_block", "/new_burn_block"] as const) {
			for (const payload of payloads) {
				expect(semanticObserverSha256(path, payload)).toBe(
					sha256Hex(canonicalJson({ path, payload })),
				);
			}
		}
	});

	test("rejects non-finite numbers like canonicalJson", () => {
		for (const bad of [
			Number.NaN,
			Number.POSITIVE_INFINITY,
			Number.NEGATIVE_INFINITY,
		]) {
			expect(() =>
				semanticObserverSha256("/new_block", { nested: [bad] }),
			).toThrow("Cannot hash non-finite JSON");
		}
	});
});
