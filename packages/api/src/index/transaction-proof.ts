import { logger } from "@secondlayer/shared";
import { getSourceReadDb, sql } from "@secondlayer/shared/db";
import { StacksNodeClient } from "@secondlayer/shared/node";
import {
	type RewardSet,
	rewardCycle,
} from "@secondlayer/shared/node/consensus";
import {
	type MerkleProofStep,
	txMerkleProof,
	txMerkleRoot,
} from "@secondlayer/shared/node/nakamoto";
import type { Context } from "hono";
import { cacheControl } from "../http/cache.ts";
import type { IndexTipProvider } from "./tip.ts";

/**
 * Transaction-inclusion proof.
 *
 * `GET /v1/index/transactions/:tx_id/proof` returns the data a consumer needs to
 * verify — without trusting us — that a transaction is included in a Nakamoto
 * block header that any node can corroborate: the raw tx (to recompute the
 * txid), the raw block header (to recompute block_hash / index_block_hash), and
 * the tx-merkle authentication path. When the block's reward set is available it
 * also carries `consensus` (the cycle + signer set) so a client can additionally
 * verify the signer signatures cross the 70% weight threshold. The SDK's
 * `verifyTransactionProof` re-runs all of it.
 */
const strip = (h: string): string => (h.startsWith("0x") ? h.slice(2) : h);

export interface TransactionProofResponse {
	txid: string;
	index_block_hash: string;
	block_height: number;
	tx_index: number;
	raw_tx: string;
	raw_header: string;
	tx_merkle_path: MerkleProofStep[];
	tx_status: string;
	consensus?: { reward_cycle: number; reward_set: RewardSet };
}

/**
 * Pure assembler: given the tx, the full ordered set of block txids, the raw
 * header, and the block id, produce the proof. Kept pure so it's testable
 * without a DB/node. NOTE: `orderedBlockTxids` MUST be the block's complete tx
 * set in block order — if it's wrong, the proof simply fails to verify
 * client-side (fail-safe), it never produces a falsely-valid proof.
 */
export function buildTransactionProof(params: {
	txId: string;
	rawTxHex: string;
	txIndex: number;
	txStatus: string;
	orderedBlockTxids: string[];
	rawHeaderHex: string;
	indexBlockHash: string;
	blockHeight: number;
}): TransactionProofResponse {
	return {
		txid: strip(params.txId),
		index_block_hash: strip(params.indexBlockHash),
		block_height: params.blockHeight,
		tx_index: params.txIndex,
		raw_tx: strip(params.rawTxHex),
		raw_header: params.rawHeaderHex,
		tx_merkle_path: txMerkleProof(
			params.orderedBlockTxids.map(strip),
			params.txIndex,
		),
		tx_status: params.txStatus,
	};
}

export type TransactionProofReader = (
	txId: string,
) => Promise<TransactionProofResponse | null>;

export interface ProofTxRow {
	block_height: number;
	tx_index: number;
	raw_tx: string;
	status: string;
	burn_block_height: number;
	index_block_hash?: string | null;
}

export interface RawProofTxRow {
	block_height: string | number;
	tx_index: string | number;
	raw_tx: string;
	status: string;
	burn_block_height: string | number;
	index_block_hash: string | null;
}

export function mapProofTxRow(row: RawProofTxRow): ProofTxRow {
	return {
		block_height: Number(row.block_height),
		tx_index: Number(row.tx_index),
		raw_tx: row.raw_tx,
		status: row.status,
		burn_block_height: Number(row.burn_block_height),
		index_block_hash: row.index_block_hash,
	};
}

export type ProofTxReader = (txId: string) => Promise<ProofTxRow | null>;

export type BlockTxidsReader = (blockHeight: number) => Promise<string[]>;

export interface ProofNodeClient {
	getBlock(height: number): Promise<{ index_block_hash: string } | null>;
	getNakamotoBlock(blockId: string): Promise<{
		raw: Uint8Array;
		header: { headerByteLength: number; txMerkleRoot: string };
	} | null>;
	getRewardSet(cycle: number): Promise<RewardSet | null>;
}

/** Returned when our stored tx set doesn't reproduce the block's committed
 *  tx_merkle_root — we refuse to emit a proof we can't guarantee verifies. */
export class IncompleteBlockTxSetError extends Error {
	constructor(blockHeight: number) {
		super(
			`stored tx set does not reproduce tx_merkle_root for block ${blockHeight}`,
		);
		this.name = "IncompleteBlockTxSetError";
	}
}

export class ProofNodeUnavailableError extends Error {
	constructor(cause: unknown) {
		super("could not reach the stacks-node to fetch the signed block header", {
			cause,
		});
		this.name = "ProofNodeUnavailableError";
	}
}

export async function getTransactionProof(opts: {
	txId: string;
	readTx: ProofTxReader;
	readBlockTxids: BlockTxidsReader;
	node: ProofNodeClient;
}): Promise<TransactionProofResponse | null> {
	const tx = await opts.readTx(opts.txId);
	if (!tx) return null;
	const blockHeight = Number(tx.block_height);
	const burnBlockHeight = Number(tx.burn_block_height);
	const txIndex = Number(tx.tx_index);
	// The node fetches (signed-header source) throw on connectivity failure;
	// translate that into a typed error the route maps to 503 (not a raw 500).
	const onNode = async <T>(p: Promise<T>): Promise<T> => {
		try {
			return await p;
		} catch (err) {
			throw new ProofNodeUnavailableError(err);
		}
	};
	// Prefer the persisted index_block_hash; fall back to a node lookup by height
	// for rows ingested before it was stored.
	const indexBlockHash =
		tx.index_block_hash ??
		(await onNode(opts.node.getBlock(blockHeight)))?.index_block_hash ??
		null;
	if (!indexBlockHash) return null;
	const nb = await onNode(opts.node.getNakamotoBlock(indexBlockHash));
	if (!nb) return null;
	const orderedTxids = await opts.readBlockTxids(blockHeight);
	// Completeness guard: only emit a proof if OUR ordered tx set reproduces the
	// block's own tx_merkle_root. This guarantees the path verifies client-side
	// and turns a missing/extra tx (e.g. coinbase) into an explicit error instead
	// of a silently-unverifiable proof.
	if (txMerkleRoot(orderedTxids.map(strip)) !== nb.header.txMerkleRoot) {
		throw new IncompleteBlockTxSetError(blockHeight);
	}
	const rawHeaderHex = Buffer.from(
		nb.raw.subarray(0, nb.header.headerByteLength),
	).toString("hex");
	const proof = buildTransactionProof({
		txId: opts.txId,
		rawTxHex: tx.raw_tx,
		txIndex,
		txStatus: tx.status,
		orderedBlockTxids: orderedTxids,
		rawHeaderHex,
		indexBlockHash,
		blockHeight,
	});
	// Best-effort consensus layer: attach the cycle's reward set so a client can
	// also verify the signer signatures. Omitted (anchored-only proof) if the set
	// can't be resolved.
	const cycle = rewardCycle(burnBlockHeight);
	const rewardSet = await opts.node.getRewardSet(cycle).catch(() => null);
	if (rewardSet) {
		proof.consensus = { reward_cycle: cycle, reward_set: rewardSet };
	}
	return proof;
}

export const defaultProofTxReader: ProofTxReader = async (txId) => {
	const { rows } = await sql<RawProofTxRow>`
		SELECT t.block_height, t.tx_index, t.raw_tx, t.status, b.burn_block_height, b.index_block_hash
		FROM transactions t
		JOIN blocks b ON b.height = t.block_height AND b.canonical = true
		WHERE t.tx_id = ${txId}
		LIMIT 1
	`.execute(getSourceReadDb());
	const row = rows.at(0);
	return row ? mapProofTxRow(row) : null;
};

const defaultBlockTxidsReader: BlockTxidsReader = async (height) => {
	const { rows } = await sql<{ tx_id: string }>`
		SELECT t.tx_id
		FROM transactions t
		WHERE t.block_height = ${height}
			AND EXISTS (
				SELECT 1 FROM blocks b
				WHERE b.height = t.block_height AND b.canonical = true
			)
		ORDER BY t.tx_index ASC
	`.execute(getSourceReadDb());
	return rows.map((r) => r.tx_id);
};

export function getTransactionProofDefault(
	txId: string,
): Promise<TransactionProofResponse | null> {
	return getTransactionProof({
		txId,
		readTx: defaultProofTxReader,
		readBlockTxids: defaultBlockTxidsReader,
		node: new StacksNodeClient(),
	});
}

export async function serveTransactionProof(
	c: Context,
	deps: { read?: TransactionProofReader; getTip: IndexTipProvider },
) {
	let proof: TransactionProofResponse | null;
	try {
		proof = await (deps.read ?? getTransactionProofDefault)(
			c.req.param("tx_id") ?? "",
		);
	} catch (err) {
		if (err instanceof IncompleteBlockTxSetError) {
			return c.json(
				{ error: err.message, code: "PROOF_TX_SET_INCOMPLETE" },
				503,
			);
		}
		if (err instanceof ProofNodeUnavailableError) {
			logger.warn("proofs.node_unreachable", {
				error:
					err.cause instanceof Error ? err.cause.message : String(err.cause),
			});
			return c.json(
				{ error: err.message, code: "PROOF_NODE_UNAVAILABLE" },
				503,
			);
		}
		throw err;
	}
	if (!proof) {
		return c.json(
			{
				error: "Transaction or its block not found",
				code: "PROOF_UNAVAILABLE",
			},
			404,
		);
	}
	const tip = await deps.getTip();
	c.set("indexTip", tip);
	c.header(
		"Cache-Control",
		cacheControl(proof.block_height <= tip.finalized_height),
	);
	return c.json(proof);
}
