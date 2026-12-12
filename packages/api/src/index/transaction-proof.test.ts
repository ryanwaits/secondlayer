import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { verifyTransactionProof } from "@secondlayer/sdk";
import { getSourceDb } from "@secondlayer/shared/db";
import {
	parseNakamotoBlockHeader,
	stacksTxid,
	verifyTxMerkleProof,
} from "@secondlayer/shared/node/nakamoto";
import {
	IncompleteBlockTxSetError,
	ProofNodeUnavailableError,
	type TransactionProofResponse,
	buildTransactionProof,
	defaultProofTxReader,
	getTransactionProof,
	mapProofTxRow,
} from "./transaction-proof.ts";

const HAS_DB = !!process.env.DATABASE_URL;

// Verified mainnet fixture (shared) — assemble a real proof and confirm the
// path it produces verifies against the block's own tx_merkle_root.
const fx = JSON.parse(
	readFileSync(
		new URL(
			"../../../shared/src/node/__fixtures__/nakamoto-block.json",
			import.meta.url,
		),
		"utf8",
	),
);
const raw = Uint8Array.from(Buffer.from(fx.rawBlockHex, "hex"));
const header = parseNakamotoBlockHeader(raw);
const rawHeaderHex = Buffer.from(
	raw.subarray(0, header.headerByteLength),
).toString("hex");
const rawTxs = fx.rawTxs as string[];
const txids = rawTxs.map((h) =>
	stacksTxid(Uint8Array.from(Buffer.from(h, "hex"))),
);

describe("buildTransactionProof", () => {
	test("assembles a proof whose merkle path reaches tx_merkle_root", () => {
		const proof = buildTransactionProof({
			txId: txids[0],
			rawTxHex: rawTxs[0],
			txIndex: 0,
			txStatus: "success",
			orderedBlockTxids: txids,
			rawHeaderHex,
			indexBlockHash: fx.expect.indexBlockHash,
			blockHeight: fx.expect.chainLength,
		});
		expect(proof.txid).toBe(txids[0]);
		expect(
			verifyTxMerkleProof(txids[0], proof.tx_merkle_path, header.txMerkleRoot),
		).toBe(true);
	});
});

describe("getTransactionProof (gatherer with injected readers)", () => {
	test("wires DB + node pieces into a verifiable proof", async () => {
		const proof = await getTransactionProof({
			txId: txids[1],
			readTx: async () => ({
				block_height: fx.expect.chainLength,
				tx_index: 1,
				raw_tx: rawTxs[1],
				status: "abort_by_post_condition",
				burn_block_height: fx.expect.burnBlockHeight,
			}),
			readBlockTxids: async () => txids,
			node: {
				getBlock: async () => ({ index_block_hash: fx.expect.indexBlockHash }),
				getNakamotoBlock: async () => ({ raw, header }),
				getRewardSet: async () => fx.rewardSet,
			},
		});
		expect(proof).not.toBeNull();
		if (!proof) throw new Error("unreachable");
		expect(proof.tx_index).toBe(1);
		expect(proof.tx_status).toBe("abort_by_post_condition");
		expect(
			verifyTxMerkleProof(txids[1], proof.tx_merkle_path, header.txMerkleRoot),
		).toBe(true);
		// consensus layer attached when the reward set resolves
		expect(proof.consensus?.reward_cycle).toBe(fx.expect.rewardCycle);
		expect(proof.consensus?.reward_set.signers.length).toBeGreaterThan(0);
	});

	test("refuses to emit a proof when the stored tx set is incomplete", async () => {
		await expect(
			getTransactionProof({
				txId: txids[0],
				readTx: async () => ({
					block_height: fx.expect.chainLength,
					tx_index: 0,
					raw_tx: rawTxs[0],
					status: "success",
					burn_block_height: fx.expect.burnBlockHeight,
				}),
				readBlockTxids: async () => [txids[0]], // missing the 2nd tx
				node: {
					getBlock: async () => ({
						index_block_hash: fx.expect.indexBlockHash,
					}),
					getNakamotoBlock: async () => ({ raw, header }),
					getRewardSet: async () => fx.rewardSet,
				},
			}),
		).rejects.toBeInstanceOf(IncompleteBlockTxSetError);
	});

	test("surfaces a node-connectivity failure as ProofNodeUnavailableError", async () => {
		await expect(
			getTransactionProof({
				txId: txids[1],
				readTx: async () => ({
					block_height: fx.expect.chainLength,
					tx_index: 1,
					raw_tx: rawTxs[1],
					status: "success",
					burn_block_height: fx.expect.burnBlockHeight,
				}),
				readBlockTxids: async () => txids,
				node: {
					getBlock: async () => ({
						index_block_hash: fx.expect.indexBlockHash,
					}),
					getNakamotoBlock: async () => {
						throw new Error("fetch failed: ECONNREFUSED");
					},
					getRewardSet: async () => fx.rewardSet,
				},
			}),
		).rejects.toBeInstanceOf(ProofNodeUnavailableError);
	});

	test("returns null when the tx is unknown", async () => {
		const proof = await getTransactionProof({
			txId: "0xdead",
			readTx: async () => null,
			readBlockTxids: async () => [],
			node: {
				getBlock: async () => null,
				getNakamotoBlock: async () => null,
				getRewardSet: async () => null,
			},
		});
		expect(proof).toBeNull();
	});

	test("coerces stringified BIGINT row fields to JSON numbers that pass verifyTransactionProof", async () => {
		const proof = await getTransactionProof({
			txId: txids[1],
			readTx: async () =>
				mapProofTxRow({
					block_height: String(fx.expect.chainLength),
					tx_index: "1",
					raw_tx: rawTxs[1],
					status: "success",
					burn_block_height: String(fx.expect.burnBlockHeight),
					index_block_hash: fx.expect.indexBlockHash,
				}),
			readBlockTxids: async () => txids,
			node: {
				getBlock: async () => ({ index_block_hash: fx.expect.indexBlockHash }),
				getNakamotoBlock: async () => ({ raw, header }),
				getRewardSet: async () => fx.rewardSet,
			},
		});
		expect(proof).not.toBeNull();
		const serialized = JSON.parse(
			JSON.stringify(proof),
		) as TransactionProofResponse;
		expect(typeof serialized.block_height).toBe("number");
		expect(Number.isInteger(serialized.block_height)).toBe(true);
		expect(serialized.block_height).toBe(fx.expect.chainLength);
		const verified = verifyTransactionProof(serialized);
		expect(verified.ok).toBe(true);
		expect(verified.level).toBe("consensus");
	});

	test("defensively coerces string heights returned by custom readers", async () => {
		const proof = await getTransactionProof({
			txId: txids[0],
			readTx: async () => ({
				block_height: String(fx.expect.chainLength) as unknown as number,
				tx_index: "0" as unknown as number,
				raw_tx: rawTxs[0],
				status: "success",
				burn_block_height: String(
					fx.expect.burnBlockHeight,
				) as unknown as number,
				index_block_hash: fx.expect.indexBlockHash,
			}),
			readBlockTxids: async () => txids,
			node: {
				getBlock: async () => ({ index_block_hash: fx.expect.indexBlockHash }),
				getNakamotoBlock: async () => ({ raw, header }),
				getRewardSet: async () => fx.rewardSet,
			},
		});
		expect(proof).not.toBeNull();
		const serialized = JSON.parse(
			JSON.stringify(proof),
		) as TransactionProofResponse;
		expect(typeof serialized.block_height).toBe("number");
		expect(verifyTransactionProof(serialized).ok).toBe(true);
	});
});

describe("mapProofTxRow", () => {
	test("converts postgres.js stringified BIGINT heights to JS integers", () => {
		const row = mapProofTxRow({
			block_height: String(fx.expect.chainLength),
			tx_index: "1",
			raw_tx: rawTxs[1],
			status: "success",
			burn_block_height: String(fx.expect.burnBlockHeight),
			index_block_hash: fx.expect.indexBlockHash,
		});
		expect(typeof row.block_height).toBe("number");
		expect(Number.isInteger(row.block_height)).toBe(true);
		expect(row.block_height).toBe(fx.expect.chainLength);
		expect(typeof row.burn_block_height).toBe("number");
		expect(Number.isInteger(row.burn_block_height)).toBe(true);
		expect(row.burn_block_height).toBe(fx.expect.burnBlockHeight);
		expect(typeof row.tx_index).toBe("number");
		expect(row.tx_index).toBe(1);
		expect(row.raw_tx).toBe(rawTxs[1]);
		expect(row.status).toBe("success");
		expect(row.index_block_hash).toBe(fx.expect.indexBlockHash);
	});
});

describe.skipIf(!HAS_DB)("defaultProofTxReader (DB-backed)", () => {
	test("returns numeric block_height and burn_block_height from Postgres BIGINT columns", async () => {
		const db = getSourceDb();
		const height = 99_604_001;
		const burnHeight = 99_604_100;
		const txId = `0xproof_bigint_${height}`;
		const indexBlockHash = `0x${"ab".repeat(32)}`;
		try {
			await db
				.insertInto("blocks")
				.values({
					height,
					hash: `0xproof-block-${height}`,
					parent_hash: "0xparent",
					burn_block_height: burnHeight,
					index_block_hash: indexBlockHash,
					timestamp: 1_700_000_000,
					canonical: true,
				})
				.execute();
			await db
				.insertInto("transactions")
				.values({
					tx_id: txId,
					block_height: height,
					tx_index: 2,
					type: "token_transfer",
					sender: "SP000000000000000000002Q6VF78",
					status: "success",
					contract_id: null,
					function_name: null,
					raw_tx: rawTxs[0],
				})
				.execute();

			const row = await defaultProofTxReader(txId);
			expect(row).not.toBeNull();
			if (!row) throw new Error("unreachable");
			expect(typeof row.block_height).toBe("number");
			expect(Number.isInteger(row.block_height)).toBe(true);
			expect(row.block_height).toBe(height);
			expect(typeof row.burn_block_height).toBe("number");
			expect(Number.isInteger(row.burn_block_height)).toBe(true);
			expect(row.burn_block_height).toBe(burnHeight);
			expect(typeof row.tx_index).toBe("number");
			expect(row.tx_index).toBe(2);
			expect(row.index_block_hash).toBe(indexBlockHash);
		} finally {
			await db.deleteFrom("transactions").where("tx_id", "=", txId).execute();
			await db.deleteFrom("blocks").where("height", "=", height).execute();
		}
	});
});
