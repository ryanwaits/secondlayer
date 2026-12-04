import { MAX_BITCOIN_HEADERS } from "../proofs.ts";
import {
	ERROR_401,
	ERROR_429,
	READ_SECURITY,
	json200,
	jsonError,
	pp,
	qp,
} from "./shared.ts";

const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });

const INDEX_BLOCK_HASH_EXAMPLE =
	"990152a894e12288960c8b68e5790ad7994f9d261e9ad8adc13c72e76f914339";

const EPOCH2_HEADER_EXAMPLE = {
	consensus_hash: "0898651bac6711e8c7679d76bdf5ffb11e9d6f7c",
	header: "070000004b4c5f4fb400000000000249f0…",
	parent_block_id:
		"d281730546550e66a5b734c49cba0867c3e379c6d39f7e819be44c64a9c03b9f",
};

const HASH32 = {
	type: "string",
	pattern: "^(0x)?[0-9a-fA-F]{64}$",
};

const INDEX_BLOCK_HASH_PARAM = {
	...pp(
		"index_block_hash",
		"The block's `index_block_hash`: 64 hex characters, `0x` optional.",
	),
	schema: { ...HASH32, example: INDEX_BLOCK_HASH_EXAMPLE },
};

const ERROR_400_PARAM =
	"A path or query parameter is malformed (`VALIDATION_ERROR`): hashes must be exact-length hex, heights non-negative integers";
const ERROR_502 =
	"The node or proof sidecar could not be reached, or answered with an unexpected status (`PROOF_SOURCE_ERROR`)";
const ERROR_503_BITCOIN =
	"`PROOFS_UNAVAILABLE`: this instance has no Bitcoin node (`BITCOIN_RPC_URL` unset)";
const ERROR_503_SIDECAR =
	"`PROOFS_UNAVAILABLE`: this instance has no proof sidecar (`PROOF_SIDECAR_URL` unset). `PROOF_SOURCE_BUSY`: the sidecar is busy; retry after `Retry-After` seconds";

function responses(
	success: Record<string, unknown>,
	notFound: string,
	opts: { sidecar?: boolean; bitcoin?: boolean } = {},
): Record<string, unknown> {
	return {
		"200": success,
		"400": jsonError(ERROR_400_PARAM),
		"401": jsonError(ERROR_401),
		"404": jsonError(notFound),
		"429": jsonError(ERROR_429),
		"502": jsonError(ERROR_502),
		...(opts.sidecar ? { "503": jsonError(ERROR_503_SIDECAR) } : {}),
		...(opts.bitcoin ? { "503": jsonError(ERROR_503_BITCOIN) } : {}),
	};
}

function binary200(description: string, headers?: Record<string, unknown>) {
	return {
		description,
		...(headers ? { headers } : {}),
		content: {
			"application/octet-stream": {
				schema: { type: "string", format: "binary" },
			},
		},
	};
}

const FREE =
	"Free and keyless: never metered, no account needed. Hosted limits: 10 requests per second per IP (1 for witnesses), or 20 (2) per account with a key. Bytes are passed through unchanged; verify them, do not trust them.";

export const proofsPaths = {
	"/v1/proofs/tip": {
		get: {
			tags: ["proofs"],
			summary: "Chain tip",
			"x-nav-title": "Chain tip",
			description: `The Stacks node's current tip: height, \`index_block_hash\` and Bitcoin height. Use it to pick a recent block to verify; the Index lags the tip by a few blocks, so verify a height a few below it. Short-cached. ${FREE}`,
			security: READ_SECURITY,
			responses: {
				"200": json200(ref("ProofsTip"), "The node's tip"),
				"400": jsonError(ERROR_400_PARAM),
				"401": jsonError(ERROR_401),
				"429": jsonError(ERROR_429),
				"502": jsonError(ERROR_502),
			},
		},
	},
	"/v1/proofs/transactions/{tx_id}": {
		get: {
			tags: ["proofs"],
			summary: "Transaction inclusion proof",
			"x-nav-title": "Transaction proof",
			description: `The same proof as \`GET /v1/index/transactions/{tx_id}/proof\`, without a key: the raw tx, the raw block header and the tx merkle path, plus \`consensus\` when the node can resolve the cycle's signer set. It shows the transaction is in the block, not that it succeeded: check the transaction's \`tx_status\` before acting on it. Immutable once the block is final. ${FREE}`,
			security: READ_SECURITY,
			parameters: [pp("tx_id", "Transaction id, `0x`-prefixed hex.")],
			responses: {
				"200": json200(ref("TransactionProof"), "The inclusion proof"),
				"401": jsonError(ERROR_401),
				"404": jsonError(
					"The transaction or its block is not indexed or not on the node (`PROOF_UNAVAILABLE`)",
				),
				"429": jsonError(ERROR_429),
				"503": jsonError(
					"The Stacks node is unreachable (`PROOF_NODE_UNAVAILABLE`), or the stored transactions do not reproduce the block's merkle root (`PROOF_TX_SET_INCOMPLETE`)",
				),
			},
		},
	},
	"/v1/proofs/witness/{index_block_hash}": {
		get: {
			tags: ["proofs"],
			summary: "State witness for a block",
			"x-nav-title": "State witness",
			description: `The block's MARF state witness (wire v3) from the proof sidecar: the trie nodes the block wrote, ancestor roots, and the names of every write. Recompute the root and compare it with the header's \`state_index_root\`; every changed leaf is a named write, a carried value, or an internal key, so a hidden write fails. Extracted on demand, so it has its own lower rate limit. ${FREE}`,
			security: READ_SECURITY,
			parameters: [INDEX_BLOCK_HASH_PARAM],
			responses: responses(
				binary200("The witness bytes. Immutable.", {
					"x-block-height": {
						description: "Stacks height of the block.",
						schema: { type: "integer" },
					},
					"x-state-root": {
						description:
							"The `state_index_root` the witness recomputes to, hex. A hint: check it against the signed header.",
						schema: { type: "string" },
					},
				}),
				"The sidecar has no block with that `index_block_hash`",
				{ sidecar: true },
			),
		},
	},
	"/v1/proofs/burn/{consensus_hash}": {
		get: {
			tags: ["proofs"],
			summary: "Burn block behind a consensus hash",
			"x-nav-title": "Burn block",
			description: `The sortition preimage that hashes to a block header's \`consensus_hash\` (RIPEMD160(SHA256(preimage))). Bytes 4..36 of the preimage are the Bitcoin block hash, which pins the header's burn height against Bitcoin proof of work. ${FREE}`,
			security: READ_SECURITY,
			parameters: [
				{
					...pp(
						"consensus_hash",
						"The header's `consensus_hash`: 40 hex characters, `0x` optional.",
					),
					schema: {
						type: "string",
						pattern: "^(0x)?[0-9a-fA-F]{40}$",
						example: "e55512fc4a1fd7b3c6b0bcd1b0b2d28a7e3f9c11",
					},
				},
			],
			responses: responses(
				json200(
					ref("ProofBurnBlock"),
					"The preimage and the burn block it names",
				),
				"No sortition with that consensus hash",
				{ sidecar: true },
			),
		},
	},
	"/v1/proofs/bitcoin-headers": {
		get: {
			tags: ["proofs"],
			summary: "Bitcoin block headers",
			"x-nav-title": "Bitcoin headers",
			description: `Raw 80-byte Bitcoin headers from \`from\`, at most ${MAX_BITCOIN_HEADERS} (one difficulty period) per call. Check proof of work and linkage yourself from a checkpoint you trust. ${FREE}`,
			security: READ_SECURITY,
			parameters: [
				qp("from", "integer", true, "First Bitcoin height to return."),
				{
					...qp(
						"count",
						"integer",
						true,
						`Number of headers, 1 to ${MAX_BITCOIN_HEADERS}.`,
					),
					schema: { type: "integer", minimum: 1, maximum: MAX_BITCOIN_HEADERS },
				},
			],
			responses: responses(
				json200(
					ref("BitcoinHeaders"),
					"Consecutive headers starting at `from`",
				),
				"The sidecar has no header at `from`",
				{ sidecar: true },
			),
		},
	},
	"/v1/proofs/bitcoin-tx/{txid}": {
		get: {
			tags: ["proofs"],
			summary: "Bitcoin transaction proof",
			"x-nav-title": "Bitcoin transaction",
			description: `A confirmed Bitcoin transaction with its merkle branch (internal byte order) and block header, from the instance's own Bitcoin node. Recompute the txid from \`raw_tx\`, fold the branch to the header's merkle root, and check the header against a Bitcoin chain you trust, such as a checkpoint plus proof of work. Short-cached: a shallow block can reorg. ${FREE}`,
			security: READ_SECURITY,
			parameters: [
				{
					...pp(
						"txid",
						"The Bitcoin txid, display order: 64 hex characters, `0x` optional.",
					),
					schema: {
						...HASH32,
						example:
							"f80a188d012dbb733748db003b987cc98fc4a636cbd071734decb298c1bad80b",
					},
				},
			],
			responses: responses(
				json200(
					ref("BitcoinTxProof"),
					"The raw transaction, merkle branch and block header",
				),
				"No confirmed transaction with that txid",
				{ bitcoin: true },
			),
		},
	},
	"/v1/proofs/block/{index_block_hash}": {
		get: {
			tags: ["proofs"],
			summary: "Signed block by id",
			"x-nav-title": "Block by ID",
			description: `The consensus-serialized Nakamoto block from the Stacks node (\`/v3/blocks/{id}\`): header with signer signatures, then transactions. Recompute the block id from the header and check the signatures against the cycle's signer set. ${FREE}`,
			security: READ_SECURITY,
			parameters: [INDEX_BLOCK_HASH_PARAM],
			responses: responses(
				binary200("The block bytes. Immutable."),
				"The node has no block with that `index_block_hash`",
			),
		},
	},
	"/v1/proofs/block/height/{height}": {
		get: {
			tags: ["proofs"],
			summary: "Signed block by height",
			"x-nav-title": "Block by height",
			description: `The node's block at a Stacks height (\`/v3/blocks/height/{height}\`), same bytes as the by-id route. Near the tip the block at a height can change, so this is short-cached; prefer the by-id route once you know the id. ${FREE}`,
			security: READ_SECURITY,
			parameters: [
				{
					...pp("height", "Stacks block height."),
					schema: { type: "integer", minimum: 0, example: 9048502 },
				},
			],
			responses: responses(
				binary200("The block bytes."),
				"The node has no block at that height",
			),
		},
	},
	"/v1/proofs/epoch2-header/{index_block_hash}": {
		get: {
			tags: ["proofs"],
			summary: "Epoch 2.x block header by id",
			"x-nav-title": "Epoch 2.x header",
			description: `A pre-Nakamoto block's header from the Stacks node (\`/v2/headers/1?tip={id}\`), as the node's one-element array: \`header\` (consensus-serialized StacksBlockHeader, hex), \`consensus_hash\` and \`parent_block_id\`. The id is sha512/256(sha512/256(header) || consensus_hash): recompute it, then check state against the header's \`state_index_root\`. Nakamoto blocks are a 404 here; use the block route. ${FREE}`,
			security: READ_SECURITY,
			parameters: [INDEX_BLOCK_HASH_PARAM],
			responses: responses(
				json200(
					{
						type: "array",
						items: ref("Epoch2Header"),
						example: [EPOCH2_HEADER_EXAMPLE],
					},
					"The block's header and consensus hash",
				),
				"The node has no epoch 2.x block with that `index_block_hash`",
			),
		},
	},
	"/v1/proofs/writes/{height}": {
		get: {
			tags: ["proofs"],
			summary: "State writes of a block",
			"x-nav-title": "Block writes",
			description: `Every MARF write the canonical block at \`height\` committed, in the node's write order, from this instance's indexed \`state_writes\`: the names a verifier needs to label each written leaf of the block's witness. A write the witness does not hold, or a leaf no write names, fails that check, so the rows are checked, not trusted. 404 when the instance has no writes for the block (its node did not subscribe to \`state_writes\` at that height); verifiers then report the diff unnamed. Near the tip the block at a height can change, so this is short-cached. Free and keyless, for single-block verification only: hosted limits are 20 requests per minute and 100 per day per IP, or 60 per minute and 1,000 per day per account with a key. Read bulk writes from \`GET /v1/index/state-writes\`. Bytes are passed through unchanged; verify them, do not trust them.`,
			security: READ_SECURITY,
			parameters: [
				{
					...pp("height", "Stacks block height."),
					schema: { type: "integer", minimum: 0, example: 9137005 },
				},
			],
			responses: responses(
				json200(ref("BlockStateWrites"), "The block's writes"),
				"No `state_writes` for a canonical block at that height",
			),
		},
	},
	"/v1/proofs/marf/{path}": {
		get: {
			tags: ["proofs"],
			summary: "MARF inclusion proof",
			"x-nav-title": "MARF proof",
			description: `A value and its MARF inclusion proof as of block \`tip\`, from the node (\`/v2/clarity/marf/{path}?proof=1\`). Keys the node cannot serve because they hold no stored value string, such as the MARF's own \`__MARF_BLOCK_HEIGHT_TO_HASH::<height>\`, are proven by the proof sidecar from the MARF itself: same proof bytes, and \`data\` is the raw 40-byte leaf value. Fold the proof to a root and compare it with \`tip\`'s \`state_index_root\`. Inclusion only: a missing key is a 404, not a proof of absence. ${FREE}`,
			security: READ_SECURITY,
			parameters: [
				{
					...pp("path", "The MARF key hash: 64 hex characters, `0x` optional."),
					schema: {
						...HASH32,
						example:
							"5c8d9e1f6c1e0f4a2a6a7f0b0f5f1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e6f7a8b",
					},
				},
				{
					...qp(
						"tip",
						"string",
						true,
						"`index_block_hash` of the block to prove against, 64 hex characters, `0x` optional. Pinned, so the answer is immutable.",
					),
					schema: { ...HASH32, example: INDEX_BLOCK_HASH_EXAMPLE },
				},
			],
			responses: responses(
				json200(ref("MarfProof"), "The value and its proof"),
				"No value at that path as of `tip`",
			),
		},
	},
};

export const proofsSchemas = {
	ProofsTip: {
		type: "object",
		description: "The Stacks node's current tip.",
		properties: {
			block_height: { type: "integer", description: "Stacks tip height." },
			index_block_hash: {
				type: "string",
				description: "The tip block's `index_block_hash`, 64 hex characters.",
			},
			burn_block_height: {
				type: "integer",
				description: "Bitcoin height the node has seen.",
			},
		},
		required: ["block_height", "index_block_hash", "burn_block_height"],
		example: {
			block_height: 9650417,
			index_block_hash: INDEX_BLOCK_HASH_EXAMPLE,
			burn_block_height: 978793,
		},
	},
	ProofBurnBlock: {
		type: "object",
		description:
			"A sortition's consensus-hash preimage and the Bitcoin block it commits to.",
		properties: {
			consensus_hash: {
				type: "string",
				description: "The consensus hash asked about, hex.",
			},
			burn_height: {
				type: "integer",
				description: "Bitcoin height of the sortition.",
			},
			bitcoin_block_hash: {
				type: "string",
				description:
					"Bitcoin block hash, display order. Equals preimage bytes 4..36.",
			},
			preimage: {
				type: "string",
				description:
					"Hex bytes whose RIPEMD160(SHA256(·)) is `consensus_hash`.",
			},
		},
		example: {
			consensus_hash: "e55512fc4a1fd7b3c6b0bcd1b0b2d28a7e3f9c11",
			burn_height: 970269,
			bitcoin_block_hash:
				"00000000000000000001b6b3c5a9e2b5d8f8f1c0a7e4d3b2a1908f7e6d5c4b3a",
			preimage:
				"0100000000000000000000000001b6b3c5a9e2b5d8f8f1c0a7e4d3b2a1908f7e6d5c4b3a…",
		},
	},
	BitcoinHeaders: {
		type: "object",
		description: "Consecutive raw Bitcoin block headers.",
		properties: {
			from: {
				type: "integer",
				description: "Bitcoin height of the first header.",
			},
			headers: {
				type: "array",
				items: { type: "string" },
				description: "80-byte headers, hex, in height order.",
			},
		},
		example: {
			from: 0,
			headers: [
				"0100000000000000000000000000000000000000000000000000000000000000000000003ba3edfd7a7b12b27ac72c3e67768f617fc81bc3888a51323a9fb8aa4b1e5e4a29ab5f49ffff001d1dac2b7c",
			],
		},
	},
	BitcoinTxProof: {
		type: "object",
		description:
			"A Bitcoin transaction, the merkle branch to its block's root, and that block's header.",
		required: [
			"txid",
			"block_hash",
			"block_height",
			"header",
			"raw_tx",
			"tx_index",
			"tx_count",
			"siblings",
		],
		properties: {
			txid: { type: "string", description: "The txid, display order, hex." },
			block_hash: {
				type: "string",
				description: "Hash of `header`, display order, hex.",
			},
			block_height: {
				type: "integer",
				description: "Bitcoin height of the confirming block.",
			},
			header: {
				type: "string",
				description: "The block's 80-byte header, hex.",
			},
			raw_tx: {
				type: "string",
				description: "The serialized transaction, witness included, hex.",
			},
			tx_index: {
				type: "integer",
				description: "Position of the transaction in the block.",
			},
			tx_count: {
				type: "integer",
				description: "Number of transactions in the block.",
			},
			siblings: {
				type: "array",
				items: { type: "string" },
				description:
					"Merkle branch from the leaf up, internal byte order, hex: `ceil(log2(tx_count))` hashes.",
			},
		},
		example: {
			txid: "f80a188d012dbb733748db003b987cc98fc4a636cbd071734decb298c1bad80b",
			block_hash:
				"0000000000000000000179d46b321695682e26183ee0b1257bb3ea17483be0f9",
			block_height: 968461,
			header: "0000003…",
			raw_tx: "02000000000101…",
			tx_index: 2156,
			tx_count: 4371,
			siblings: ["4c1a…"],
		},
	},
	Epoch2Header: {
		type: "object",
		description: "A pre-Nakamoto block header, as the node returns it.",
		properties: {
			consensus_hash: {
				type: "string",
				description:
					"Consensus hash of the sortition that elected the block, hex.",
			},
			header: {
				type: "string",
				description:
					"Consensus-serialized StacksBlockHeader (247 bytes), hex. Its sha512/256 is the block hash.",
			},
			parent_block_id: {
				type: "string",
				description:
					"The parent's `index_block_hash`, hex. A hint: the header commits only to the parent's block hash.",
			},
		},
		example: EPOCH2_HEADER_EXAMPLE,
	},
	BlockStateWrites: {
		type: "object",
		description: "One block's MARF writes, whole, in write order.",
		required: ["block_height", "state_writes"],
		properties: {
			block_height: { type: "integer", description: "Stacks block height." },
			state_writes: {
				type: "array",
				description: "Every write of the block, ordinal 0 first.",
				items: {
					type: "object",
					required: ["ordinal", "tx_index", "key", "value_hex"],
					properties: {
						ordinal: {
							type: "integer",
							description: "Position in the block's write order, from 0.",
						},
						tx_index: {
							type: ["integer", "null"],
							description:
								"The writing transaction's index in the block; null for block-level writes.",
						},
						key: { type: "string", description: "The full MARF key." },
						value_hex: {
							type: "string",
							description:
								"Hex of the stored value string's UTF-8 bytes, as the node sent it.",
						},
					},
				},
			},
		},
		example: {
			block_height: 9137005,
			state_writes: [
				{
					ordinal: 0,
					tx_index: 0,
					key: "vm::SP102V8P0F7JX67ARQ77WEA3D3CFB5XW39REDT0AM.amm-vault-v2-01::1::paused",
					value_hex: "3033",
				},
			],
		},
	},
	MarfProof: {
		type: "object",
		description:
			"A MARF value and its inclusion proof, as the node returns them.",
		properties: {
			data: {
				type: "string",
				description:
					"The stored value, hex (`0x`-prefixed). For keys with no stored value (`__MARF_*`), the raw 40-byte leaf value instead.",
			},
			proof: {
				type: "string",
				description:
					"Serialized MARF proof, hex (`0x`-prefixed). Proof bytes are malleable: hash the parsed content, never use them as an id.",
			},
		},
		example: { data: "0x0100000000000000000000000000000064", proof: "0x00…" },
	},
};
