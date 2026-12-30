import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { AbiContract } from "@secondlayer/stacks/clarity";
import { extractSubgraphDefinition } from "@secondlayer/subgraphs/bundler";
import ts from "typescript";
import {
	mergeAbiContractIntoFile,
	mergePrintSchemaIntoFile,
} from "./merge-print-subgraph.ts";

const PKG_ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))));

const BASE_SUBGRAPH = `import { defineSubgraph } from '@secondlayer/subgraphs';

export default defineSubgraph({
  name: 'sbtc-flows',
  sources: {
    completedDeposit: {
      type: 'print_event',
      contractId: 'SM3VDXK3WZZSA84XXFKAFAF15NNZX32CTSG82JFQ4.sbtc-registry',
      topic: 'completed-deposit',
      prints: {
        'completed-deposit': {
          amount: 'uint'
        }
      }
    }
  },
  schema: {
    sbtc_registry: {
      columns: {
        topic: { type: 'text', indexed: true },
        amount: { type: 'uint' }
      }
    }
  },
  handlers: {
    completedDeposit: (event, ctx) => {
      ctx.insert('sbtc_registry', {
        topic: event.topic,
        amount: event.data.amount
      });
    }
  }
});
`;

function typecheckCode(code: string): string[] {
	const dir = mkdtempSync(join(PKG_ROOT, ".merge-subgraph-test-"));
	const file = join(dir, "subgraph.ts");
	writeFileSync(file, code, "utf8");
	try {
		const program = ts.createProgram([file], {
			strict: true,
			noEmit: true,
			target: ts.ScriptTarget.ES2022,
			module: ts.ModuleKind.NodeNext,
			moduleResolution: ts.ModuleResolutionKind.NodeNext,
			skipLibCheck: true,
		});
		return ts
			.getPreEmitDiagnostics(program)
			.map((d) => ts.flattenDiagnosticMessageText(d.messageText, "\n"));
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

const SBTC_TOKEN_ABI: AbiContract = {
	functions: [
		{
			name: "transfer",
			access: "public",
			args: [
				{ name: "amount", type: "uint128" },
				{ name: "sender", type: "principal" },
				{ name: "recipient", type: "principal" },
				{ name: "memo", type: { optional: { buff: { length: 34 } } } },
			],
			outputs: { response: { ok: "bool", error: "uint128" } },
		},
		{
			name: "get-name",
			access: "read-only",
			args: [],
			outputs: {
				response: { ok: { "string-ascii": { length: 32 } }, error: "none" },
			},
		},
		{
			name: "get-symbol",
			access: "read-only",
			args: [],
			outputs: {
				response: { ok: { "string-ascii": { length: 10 } }, error: "none" },
			},
		},
		{
			name: "get-decimals",
			access: "read-only",
			args: [],
			outputs: { response: { ok: "uint128", error: "none" } },
		},
		{
			name: "get-balance",
			access: "read-only",
			args: [{ name: "who", type: "principal" }],
			outputs: { response: { ok: "uint128", error: "none" } },
		},
		{
			name: "get-total-supply",
			access: "read-only",
			args: [],
			outputs: { response: { ok: "uint128", error: "none" } },
		},
	],
	fungible_tokens: [{ name: "sbtc-token" }],
};

const NFT_ABI: AbiContract = {
	functions: [
		{
			name: "get-last-token-id",
			access: "read-only",
			args: [],
			outputs: { response: { ok: "uint128", error: "none" } },
		},
		{
			name: "get-owner",
			access: "read-only",
			args: [{ name: "id", type: "uint128" }],
			outputs: { response: { ok: { optional: "principal" }, error: "none" } },
		},
		{
			name: "transfer",
			access: "public",
			args: [
				{ name: "id", type: "uint128" },
				{ name: "sender", type: "principal" },
				{ name: "recipient", type: "principal" },
			],
			outputs: { response: { ok: "bool", error: "uint128" } },
		},
	],
	non_fungible_tokens: [{ name: "ape", type: "uint128" }],
};

const SBTC_DEPOSIT_ABI: AbiContract = {
	functions: [
		{
			name: "complete-deposit-wrapper",
			access: "public",
			args: [
				{ name: "txid", type: { buff: { length: 32 } } },
				{ name: "vout-index", type: "uint128" },
				{ name: "amount", type: "uint128" },
				{ name: "recipient", type: "principal" },
				{ name: "burn-hash", type: { buff: { length: 32 } } },
				{ name: "burn-height", type: "uint128" },
				{ name: "sweep-txid", type: { buff: { length: 32 } } },
			],
			outputs: { response: { ok: "bool", error: "uint128" } },
		},
		{
			name: "complete-deposits-wrapper",
			access: "public",
			args: [
				{
					name: "txs",
					type: {
						list: {
							length: 650,
							type: {
								tuple: [
									{ name: "txid", type: { buff: { length: 32 } } },
									{ name: "amount", type: "uint128" },
								],
							},
						},
					},
				},
			],
			outputs: { response: { ok: "uint128", error: "uint128" } },
		},
	],
};

describe("mergePrintSchemaIntoFile", () => {
	test("emits nested { tuple } print schema when merging print events", () => {
		const merged = mergePrintSchemaIntoFile(BASE_SUBGRAPH, {
			contractId: "SP2QEZ06AGJ3RKJPBV14SY1V5BBFNAW33D96YPGZF.BNS-V2",
			topics: [
				{
					topic: "name-register",
					fields: [
						{
							name: "name",
							camel_name: "name",
							clarity_type: "(tuple (name (buff 48)) (namespace (buff 20)))",
							column_type: "jsonb",
							always_present: true,
						},
					],
				},
			],
		});

		expect(merged).toContain(
			"name: { tuple: { name: 'text', namespace: 'text' } }",
		);
		const extracted = extractSubgraphDefinition(merged);
		expect(extracted.name).toBe("sbtc-flows");
		expect(Object.keys(extracted.sources as Record<string, unknown>)).toEqual([
			"completedDeposit",
			"nameRegister",
		]);
		expect(typecheckCode(merged)).toEqual([]);
	});
});

describe("mergeAbiContractIntoFile", () => {
	test("scaffolds SIP-010 ft_transfer, ft_mint, ft_burn for zero-print token contracts", () => {
		const { kind, code } = mergeAbiContractIntoFile(BASE_SUBGRAPH, {
			contractId: "SM3VDXK3WZZSA84XXFKAFAF15NNZX32CTSG82JFQ4.sbtc-token",
			abi: SBTC_TOKEN_ABI,
		});

		expect(kind).toBe("sip-010");
		const extracted = extractSubgraphDefinition(code);
		const sources = extracted.sources as Record<
			string,
			{ type: string; assetIdentifier?: string }
		>;
		expect(sources.sbtcTokenTransfer).toEqual({
			type: "ft_transfer",
			assetIdentifier:
				"SM3VDXK3WZZSA84XXFKAFAF15NNZX32CTSG82JFQ4.sbtc-token::sbtc-token",
		});
		expect(sources.sbtcTokenMint).toEqual({
			type: "ft_mint",
			assetIdentifier:
				"SM3VDXK3WZZSA84XXFKAFAF15NNZX32CTSG82JFQ4.sbtc-token::sbtc-token",
		});
		expect(sources.sbtcTokenBurn).toEqual({
			type: "ft_burn",
			assetIdentifier:
				"SM3VDXK3WZZSA84XXFKAFAF15NNZX32CTSG82JFQ4.sbtc-token::sbtc-token",
		});
		expect(typecheckCode(code)).toEqual([]);
	});

	test("scaffolds SIP-009 nft_transfer, nft_mint, nft_burn", () => {
		const { kind, code } = mergeAbiContractIntoFile(BASE_SUBGRAPH, {
			contractId: "SP3D6PV2ACBPEKYJTCMH7HEN02KP87QSP8KTEH335.apes-nft",
			abi: NFT_ABI,
		});

		expect(kind).toBe("sip-009");
		const extracted = extractSubgraphDefinition(code);
		const sources = extracted.sources as Record<string, { type: string }>;
		expect(sources.apesNftTransfer?.type).toBe("nft_transfer");
		expect(sources.apesNftMint?.type).toBe("nft_mint");
		expect(sources.apesNftBurn?.type).toBe("nft_burn");
		expect(typecheckCode(code)).toEqual([]);
	});

	test("scaffolds typed contract_call sources for non-token zero-print contracts", () => {
		const { kind, code } = mergeAbiContractIntoFile(BASE_SUBGRAPH, {
			contractId: "SM3VDXK3WZZSA84XXFKAFAF15NNZX32CTSG82JFQ4.sbtc-deposit",
			abi: SBTC_DEPOSIT_ABI,
		});

		expect(kind).toBe("contract_call");
		const extracted = extractSubgraphDefinition(code);
		const sources = extracted.sources as Record<
			string,
			{ type: string; functionName?: string }
		>;
		expect(sources.completeDepositWrapper?.type).toBe("contract_call");
		expect(sources.completeDepositWrapper?.functionName).toBe(
			"complete-deposit-wrapper",
		);
		expect(sources.completeDepositsWrapper?.type).toBe("contract_call");
		expect(typecheckCode(code)).toEqual([]);
	});
});
