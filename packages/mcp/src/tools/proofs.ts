import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { type ApiRequest, apiRequest } from "../lib/client.ts";
import { jsonResponse, withCap } from "../lib/format.ts";
import { defineTool } from "../lib/tool.ts";

const MAX_WRITES = 50;

interface WritesResponse {
	block_height: number;
	state_writes: unknown[];
}

export function registerProofTools(
	server: McpServer,
	request: ApiRequest = apiRequest,
) {
	defineTool<{ height: number }>(
		server,
		"proofs_verify_block",
		"Proof inventory for one Stacks block: the state writes the block committed (checked against its MARF witness) and the free /v1/proofs routes that serve every byte. This tool does not run the verification. To prove the block yourself, run `secondlayer verify block <height>` or `verifyBlock` from @secondlayer/verify.",
		{
			height: z.number().int().nonnegative().describe("Stacks block height"),
		},
		async ({ height }) => {
			const writes = await request<WritesResponse>(
				"GET",
				`/v1/proofs/writes/${height}`,
			).catch((error: { status?: number }) => {
				if (error.status === 404) return null;
				throw error;
			});
			return jsonResponse({
				height,
				stateWrites: writes
					? withCap(writes.state_writes, MAX_WRITES)
					: { available: false, note: "No state writes for this height yet." },
				routes: {
					block: `/v1/proofs/block/height/${height}`,
					witness: "/v1/proofs/witness/{index_block_hash}",
					burn: "/v1/proofs/burn/{consensus_hash}",
					bitcoinHeaders: "/v1/proofs/bitcoin-headers",
					bitcoinTx: "/v1/proofs/bitcoin-tx/{txid}",
					marf: "/v1/proofs/marf/{path}?tip={index_block_hash}",
				},
				verify: `secondlayer verify block ${height}`,
			});
		},
	);
}
