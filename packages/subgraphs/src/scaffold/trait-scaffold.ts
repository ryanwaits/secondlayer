/**
 * Trait-scoped subgraph scaffold — emits a deploy-ready `defineSubgraph()` that
 * indexes every contract conforming to a SIP standard (no specific contract).
 * SIP-009 → an `nft_transfer` source, every other standard → `ft_transfer`.
 *
 * Single-sourced here so the CLI (`sl subgraphs scaffold --trait`) and the MCP
 * `scaffold_from_trait` tool emit identical output. The `trait` string is
 * validated by callers against `TRAIT_STANDARDS` (from `@secondlayer/stacks`);
 * this generator only maps it to the right event source.
 */

import { str } from "./escape.ts";

export interface TraitScaffoldInput {
	/** SIP standard id, e.g. "sip-010". */
	trait: string;
	/** Subgraph name (defaults to `<trait>-transfers` or `<trait>-balances`). */
	name?: string;
	/** Track per-holder balances via ctx.upsert with add() (FT traits only). */
	balances?: boolean;
}

function wrap(
	name: string,
	sources: string,
	schema: string,
	handlers: string,
	imports = "defineSubgraph",
): string {
	return `
import { ${imports} } from '@secondlayer/subgraphs';

export default defineSubgraph({
  name: ${str(name)},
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

function transfersOnly(input: TraitScaffoldInput): string {
	const name = input.name ?? `${input.trait}-transfers`;
	const type = input.trait === "sip-009" ? "nft_transfer" : "ft_transfer";
	const isFt = type === "ft_transfer";
	const cols = isFt
		? `        sender: { type: 'principal' },
        recipient: { type: 'principal' },
        amount: { type: 'uint' },
        asset_identifier: { type: 'text', indexed: true }`
		: `        sender: { type: 'principal' },
        recipient: { type: 'principal' },
        token_id: { type: 'text' },
        asset_identifier: { type: 'text', indexed: true }`;
	const insert = isFt
		? "{ sender: event.sender, recipient: event.recipient, amount: event.amount, asset_identifier: event.assetIdentifier }"
		: "{ sender: event.sender, recipient: event.recipient, token_id: String(event.tokenId), asset_identifier: event.assetIdentifier }";
	return wrap(
		name,
		`    transfers: { type: '${type}', trait: ${str(input.trait)} }`,
		`    transfers: {\n      columns: {\n${cols}\n      }\n    }`,
		`    transfers: (event, ctx) => {\n      ctx.insert('transfers', ${insert});\n    }`,
	);
}

function balancesScaffold(input: TraitScaffoldInput): string {
	if (input.trait === "sip-009") {
		throw new Error(
			"--balances is for FT traits (sip-010 / sip-013); sip-009 stays append-only transfers",
		);
	}
	const name = input.name ?? `${input.trait}-balances`;
	const trait = input.trait;
	return wrap(
		name,
		`    transfer: { type: 'ft_transfer', trait: ${str(trait)} },
    mint: { type: 'ft_mint', trait: ${str(trait)} },
    burn: { type: 'ft_burn', trait: ${str(trait)} }`,
		`    balances: {
      columns: {
        asset_identifier: { type: 'text', indexed: true },
        holder: { type: 'principal', indexed: true },
        amount: { type: 'uint' }
      },
      uniqueKeys: [['asset_identifier', 'holder']]
    }`,
		`    transfer: (event, ctx) => {
      ctx.upsert('balances', { asset_identifier: event.assetIdentifier, holder: event.sender }, { amount: add(-event.amount) });
      ctx.upsert('balances', { asset_identifier: event.assetIdentifier, holder: event.recipient }, { amount: add(event.amount) });
    },
    mint: (event, ctx) => {
      ctx.upsert('balances', { asset_identifier: event.assetIdentifier, holder: event.recipient }, { amount: add(event.amount) });
    },
    burn: (event, ctx) => {
      ctx.upsert('balances', { asset_identifier: event.assetIdentifier, holder: event.sender }, { amount: add(-event.amount) });
    }`,
		"add, defineSubgraph",
	);
}

export function generateTraitSubgraph(input: TraitScaffoldInput): string {
	if (input.balances) return balancesScaffold(input);
	return transfersOnly(input);
}
