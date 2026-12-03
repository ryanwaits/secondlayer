import type { AbiContract, SipStandard } from "@secondlayer/stacks/clarity";
import {
	generateSubgraphCode,
	generateTokenSubgraphFromAbi,
	generateTraitSubgraph,
} from "@secondlayer/subgraphs/scaffold";
import { formatCode } from "../utils/format.ts";

export type ScaffoldTrait = SipStandard;

export interface SubgraphScaffoldInput {
	/** Full contract identifier, e.g. SP….contract-name (omit for `--trait`). */
	contractId?: string;
	/** Full contract ABI (used to detect the SIP standard + asset name). */
	abi?: AbiContract;
	/** Subgraph name (defaults to the contract name). */
	subgraphName?: string;
	/** Restrict contract_call indexing to these function names (typed per-fn tables). */
	functions?: string[];
	/** Trait-scoped scaffold: index every contract conforming to this standard. */
	trait?: ScaffoldTrait;
	/** With --trait: track balances via ctx.increment (FT only). */
	balances?: boolean;
}

function wrap(
	name: string,
	sources: string,
	schema: string,
	handlers: string,
): string {
	return `
import { defineSubgraph } from '@secondlayer/subgraphs';

export default defineSubgraph({
  name: '${name}',
  sources: {
${sources}
  },
  schema: {
${schema}
  },
  handlers: {
${handlers}
  }
});
`.trimStart();
}

function genericCallsScaffold(name: string, contractId: string): string {
	return wrap(
		name,
		`    calls: { type: 'contract_call', contractId: '${contractId}' }`,
		`    calls: {
      columns: {
        function_name: { type: 'text', indexed: true },
        sender: { type: 'principal' },
        args: { type: 'jsonb' }
      }
    }`,
		`    calls: (event, ctx) => {
      ctx.insert('calls', { function_name: event.functionName, sender: event.sender, args: { values: event.args } });
    }`,
	);
}

function functionsScaffold(
	name: string,
	contractId: string,
	abi: AbiContract,
	fnNames: string[],
): string {
	const fns = abi.functions.filter(
		(f) => f.access === "public" && fnNames.includes(f.name),
	);
	if (fns.length === 0) {
		throw new Error(
			`none of --functions [${fnNames.join(", ")}] are public functions of ${contractId}`,
		);
	}
	return generateSubgraphCode(contractId, fns, name);
}

/**
 * Generate a `defineSubgraph()` file. Standard-aware: a SIP-010 contract scaffolds
 * an `ft_transfer` source (the useful "index this token" shape), SIP-009 an
 * `nft_transfer` source; `--functions` scaffolds typed contract_call tables; any
 * other contract gets a single generic `calls` table. `--trait` scaffolds a
 * trait-scoped source (no contract). All output is deploy-ready (real handlers).
 */
export async function generateSubgraphScaffold(
	input: SubgraphScaffoldInput,
): Promise<string> {
	// Trait mode — no contract; index every conforming contract. Shared with the
	// MCP scaffold_from_trait tool via @secondlayer/subgraphs/scaffold so output matches.
	if (input.trait) {
		return formatCode(
			generateTraitSubgraph({
				trait: input.trait,
				name: input.subgraphName,
				balances: input.balances,
			}),
		);
	}

	const { contractId, abi } = input;
	if (!contractId || !abi) {
		throw new Error("scaffold requires a contractId + abi (or --trait)");
	}
	const name = input.subgraphName ?? contractId.split(".").pop() ?? contractId;

	if (input.functions && input.functions.length > 0) {
		return formatCode(
			functionsScaffold(name, contractId, abi, input.functions),
		);
	}

	const token = generateTokenSubgraphFromAbi({ contractId, abi, name });
	if (token) return formatCode(token);

	return formatCode(genericCallsScaffold(name, contractId));
}
