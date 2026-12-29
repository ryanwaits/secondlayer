import type {
	InsertBlock,
	InsertEvent,
	InsertStateWrite,
	InsertTransaction,
	InsertVmEvent,
} from "@secondlayer/shared/db/schema";
import { logger } from "@secondlayer/shared/logger";
import {
	type TxSummary,
	decodeRawTx,
} from "@secondlayer/shared/node/tx-summary";
import { VM_NODE_TO_STORED_TYPE } from "@secondlayer/stacks/filters";
import type {
	BurnchainOpPayload,
	BurnchainOpType,
	NewBlockPayload,
	StateWritePayload,
	TransactionEvent,
	TransactionPayload,
	VmTraceEvent,
} from "./types/node-events.ts";

/** Burnchain op → the stored tx type and the boot function the node ran,
 *  matching how a signed Stacks tx of the same effect is stored. */
const BURNCHAIN_OP_CALLS: Record<
	BurnchainOpType,
	{ txType: "token_transfer" | "contract_call"; functionName: string | null }
> = {
	transfer_stx: { txType: "token_transfer", functionName: null },
	stack_stx: { txType: "contract_call", functionName: "stack-stx" },
	delegate_stx: { txType: "contract_call", functionName: "delegate-stx" },
	vote_for_aggregate_key: {
		txType: "contract_call",
		functionName: "vote-for-aggregate-public-key",
	},
};

/**
 * Summarize a Bitcoin-originated tx from its `burnchain_op`. contract_id stays
 * null: which pox contract ran depends on the epoch, which the tx does not
 * carry. Null for an unknown or senderless op.
 */
function summarizeBurnchainOp(
	op: BurnchainOpPayload | null | undefined,
): TxSummary | null {
	if (!op) return null;
	for (const [name, call] of Object.entries(BURNCHAIN_OP_CALLS)) {
		const sender = op[name as BurnchainOpType]?.sender?.address;
		if (typeof sender !== "string") continue;
		return {
			txType: call.txType,
			sender,
			contractId: null,
			functionName: call.functionName,
			functionArgs: null,
		};
	}
	return null;
}

function blockTimestamp(payload: NewBlockPayload): number {
	for (const value of [
		payload.timestamp,
		payload.block_time,
		payload.burn_block_time,
		payload.burn_block_timestamp,
	]) {
		if (typeof value === "number" && Number.isFinite(value) && value > 0) {
			return value;
		}
	}
	return 0;
}

export function parseBlock(payload: NewBlockPayload): InsertBlock {
	const block: InsertBlock = {
		height: payload.block_height,
		hash: payload.block_hash,
		parent_hash: payload.parent_block_hash,
		burn_block_height: payload.burn_block_height,
		// `||`: replay sources send "" for a hash they don't have; store NULL.
		burn_block_hash: payload.burn_block_hash || null,
		index_block_hash: payload.index_block_hash || null,
		// Live node events use burn_block_time; replay sources use timestamp/block_time.
		timestamp: blockTimestamp(payload),
		canonical: true,
	};
	// The node always sends these past genesis. Still written (backfillable
	// via repair-block-fields.ts); the daily canonical audit pages on them.
	if (
		block.height > 0 &&
		(block.timestamp === 0 || !block.burn_block_hash || !block.index_block_hash)
	) {
		logger.error("Block stored with empty fields", {
			height: block.height,
			timestamp: block.timestamp,
			burn_block_hash: block.burn_block_hash,
			index_block_hash: block.index_block_hash,
		});
	}
	return block;
}

/**
 * The node sends `tx_index` on every transaction in a `/new_block` body,
 * burnchain-op txs included (mainnet blocks 120 and 58997 fixtures). It is the
 * transaction's position in its block and Streams orders by it, so a missing
 * value is a malformed payload: defaulting it to 0 would silently put two txs
 * at one position. Refuse the block instead; the journal row stays retryable.
 */
function requireTxIndex(tx: TransactionPayload): number {
	if (!Number.isSafeInteger(tx.tx_index) || tx.tx_index < 0) {
		throw new Error(
			`parseTransaction: tx ${tx.txid} has no valid tx_index (${String(tx.tx_index)})`,
		);
	}
	return tx.tx_index;
}

export function parseTransaction(
	tx: TransactionPayload,
	blockHeight: number,
): InsertTransaction | null {
	if (!tx.txid) {
		return null;
	}

	// The Stacks node events observer sends raw_tx but not tx_type or sender_address
	// Burnchain ops (raw_tx = "0x00" or "0x") are Bitcoin-originated, with no
	// Stacks transaction bytes; the node describes them in `burnchain_op`
	const hasDecodableRawTx = tx.raw_tx && tx.raw_tx.length > 10;
	const decoded = hasDecodableRawTx
		? decodeRawTx(tx.raw_tx, tx.txid)
		: summarizeBurnchainOp(tx.burnchain_op);

	const txType = decoded?.txType ?? tx.tx_type ?? "unknown";
	const sender = decoded?.sender ?? tx.sender_address ?? "unknown";
	let contractId = decoded?.contractId ?? null;
	let functionName = decoded?.functionName ?? null;
	let functionArgs: string[] | null = decoded?.functionArgs ?? null;

	if (!decoded) {
		if (tx.tx_type === "contract_call") {
			// biome-ignore lint/suspicious/noExplicitAny: interop boundary or dynamic-shape value where typing adds friction without runtime safety
			const contractCall = (tx as any).contract_call;
			if (contractCall) {
				contractId = contractCall.contract_id;
				functionName = contractCall.function_name;
				if (Array.isArray(contractCall.function_args)) {
					// Node events send hex strings; Hiro API sends {hex,repr,name,type} objects
					functionArgs = contractCall.function_args.map((arg: unknown) =>
						arg !== null && typeof arg === "object" && "hex" in (arg as object)
							? (arg as { hex: string }).hex
							: (arg as string),
					);
				}
			}
		} else if (tx.tx_type === "smart_contract") {
			// biome-ignore lint/suspicious/noExplicitAny: interop boundary or dynamic-shape value where typing adds friction without runtime safety
			const smartContract = (tx as any).smart_contract;
			if (smartContract) {
				contractId = smartContract.contract_id;
			}
		}
	}

	return {
		tx_id: tx.txid,
		block_height: blockHeight,
		tx_index: requireTxIndex(tx),
		type: txType,
		sender,
		status: tx.status ?? "success",
		contract_id: contractId,
		function_name: functionName,
		// `function_args` is jsonb: hand postgres the array itself. Passing a
		// pre-serialized string makes the driver encode it a second time, storing
		// a JSON *string* containing JSON — which is how all 14.4M pre-2026-08-12
		// rows ended up as `jsonb_typeof = 'string'` instead of 'array'.
		function_args: functionArgs ?? null,
		raw_result: tx.raw_result ?? null,
		raw_tx: tx.raw_tx,
	};
}

/** Node JSON `type` → Secondlayer stored `type`. Single-sourced in
 *  `@secondlayer/stacks/filters` next to VM_EVENT_TYPES; re-exported here for
 *  the ingest side. Inner calls are not `contract_call`. */
export { VM_NODE_TO_STORED_TYPE };

export type VmStoredEventType =
	(typeof VM_NODE_TO_STORED_TYPE)[keyof typeof VM_NODE_TO_STORED_TYPE];

export function parseEvent(
	txEvent: TransactionEvent,
	blockHeight: number,
): InsertEvent | null {
	const { txid, event_index, type } = txEvent;

	if (!type) {
		return null;
	}

	// Rolled back with its tx (post-condition or response abort). Older nodes
	// report these; current nodes omit them. Absent flag = committed.
	if (txEvent.committed === false) {
		return null;
	}

	const eventData =
		(txEvent as unknown as Record<string, unknown>)[type] ?? txEvent;

	return {
		tx_id: txid,
		block_height: blockHeight,
		event_index: event_index,
		type,
		data: eventData,
	};
}

export function vmTxIndexById(
	transactions: readonly TransactionPayload[],
): Map<string, number> {
	const byId = new Map<string, number>();
	for (const tx of transactions) {
		if (tx.txid) byId.set(tx.txid, requireTxIndex(tx));
	}
	return byId;
}

export function parseVmEvent(
	vmEvent: VmTraceEvent,
	blockHeight: number,
	arrayIndex: number,
	txIndexById: ReadonlyMap<string, number>,
): InsertVmEvent | null {
	const { txid, type } = vmEvent;
	if (!txid || !type) return null;
	// Writes and inner calls of a rolled-back tx never happened: an aborted
	// tx has no vm_events rows, same rule as classic events.
	if (vmEvent.committed === false) return null;
	if (!Number.isInteger(arrayIndex) || arrayIndex < 0) {
		return null;
	}

	if (type === "truncated") {
		logger.warn("vm_event truncated by node cap, skipping (writes dropped)", {
			type,
			txid,
			dropped: vmEvent.truncated?.dropped,
			arrayIndex,
		});
		return null;
	}

	const storedType =
		type in VM_NODE_TO_STORED_TYPE ? VM_NODE_TO_STORED_TYPE[type] : undefined;
	if (!storedType) {
		logger.warn("Unknown vm_event type, skipping", { type, txid });
		return null;
	}

	// The body lives under a key named after the node type. No fallback to the
	// envelope: storing `{txid, committed, type}` as `data` would surface as a
	// row with no contract_identifier.
	const eventData = (vmEvent as unknown as Record<string, unknown>)[type];
	if (!eventData || typeof eventData !== "object") {
		logger.warn("vm_event body missing for type, skipping", {
			type,
			txid,
			arrayIndex,
		});
		return null;
	}

	const txIndex = txIndexById.get(txid);
	if (txIndex === undefined) {
		throw new Error(`vm_event for tx ${txid} not in block ${blockHeight}`);
	}

	return {
		block_height: blockHeight,
		ordinal: arrayIndex,
		tx_index: txIndex,
		type: storedType,
		data: eventData,
	};
}

const PG_INT4_MAX = 2_147_483_647;
const CANONICAL_HEX = /^([0-9a-f]{2})*$/;

function isInt4(value: unknown): value is number {
	return (
		typeof value === "number" &&
		Number.isInteger(value) &&
		value >= 0 &&
		value <= PG_INT4_MAX
	);
}

/**
 * Parse `/new_block.state_writes` (opt-in `"state_writes"`). Absent or
 * non-array → `[]`, so a `"*"` body persists nothing. `ordinal` is the node's
 * per-block write order, kept as delivered. A malformed row is skipped with a
 * warning, like a malformed vm_event: failing the block would wedge ingest on
 * a payload the node never re-sends differently.
 */
export function parseStateWrites(
	writes: StateWritePayload[] | undefined,
	blockHeight: number,
): InsertStateWrite[] {
	if (!Array.isArray(writes)) return [];
	const out: InsertStateWrite[] = [];
	for (const write of writes) {
		const valid =
			write !== null &&
			typeof write === "object" &&
			isInt4(write.ordinal) &&
			(write.tx_index === null || isInt4(write.tx_index)) &&
			typeof write.key === "string" &&
			write.key.length > 0 &&
			typeof write.value_hex === "string" &&
			CANONICAL_HEX.test(write.value_hex) &&
			// Postgres TEXT rejects \0. Skip rather than strip: a rewritten key
			// would name a MARF leaf the block never wrote.
			!write.key.includes("\0");
		if (!valid) {
			logger.warn("Malformed state_write, skipping", {
				blockHeight,
				ordinal: write?.ordinal,
			});
			continue;
		}
		out.push({
			block_height: blockHeight,
			ordinal: write.ordinal,
			tx_index: write.tx_index,
			key: write.key,
			value: Buffer.from(write.value_hex, "hex"),
		});
	}
	return out;
}

/** Strip null bytes from all string values — Postgres text/jsonb columns reject \0 */
export function stripNullBytes(obj: unknown): unknown {
	if (typeof obj === "string") {
		return obj.includes("\0") ? obj.replace(/\0/g, "") : obj;
	}
	if (Array.isArray(obj)) {
		let out: unknown[] | null = null;
		for (let i = 0; i < obj.length; i++) {
			const cur = obj[i];
			const next = stripNullBytes(cur);
			if (out === null) {
				if (next !== cur) {
					out = obj.slice(0, i);
					out.push(next);
				}
			} else {
				out.push(next);
			}
		}
		return out ?? obj;
	}
	if (obj && typeof obj === "object") {
		const record = obj as Record<string, unknown>;
		const keys = Object.keys(record);
		let out: Record<string, unknown> | null = null;
		for (let i = 0; i < keys.length; i++) {
			const k = keys[i] as string;
			const cur = record[k];
			const next = stripNullBytes(cur);
			if (out === null) {
				if (next !== cur) {
					out = {};
					for (let j = 0; j < i; j++) {
						const prevKey = keys[j] as string;
						out[prevKey] = record[prevKey];
					}
					out[k] = next;
				}
			} else {
				out[k] = next;
			}
		}
		return out ?? obj;
	}
	return obj;
}
