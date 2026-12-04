import { getSourceDb } from "@secondlayer/shared/db";
import { hasNoLocalChain as stackHasNoLocalChain } from "@secondlayer/shared/db/queries/instance";
import { hasStateTrigger } from "@secondlayer/shared/schemas/chain-triggers";
import {
	type SubgraphDefinition,
	isStreamsIndexEligible,
} from "@secondlayer/subgraphs";

export function hasNoLocalChain(
	opts: Parameters<typeof stackHasNoLocalChain>[1] = {},
): Promise<boolean> {
	return stackHasNoLocalChain(getSourceDb(), opts);
}

export function findUnhostableSource(
	def: Pick<SubgraphDefinition, "sources">,
): string | null {
	const sources = def.sources as unknown;
	if (Array.isArray(sources)) {
		return isStreamsIndexEligible(def as SubgraphDefinition) ? null : "sources";
	}
	for (const [name, filter] of Object.entries(
		(sources ?? {}) as Record<string, unknown>,
	)) {
		const single = { sources: { [name]: filter } } as SubgraphDefinition;
		if (!isStreamsIndexEligible(single)) return name;
	}
	return null;
}

export function hasStateSource(
	def: Pick<SubgraphDefinition, "sources">,
): boolean {
	const sources = def.sources as unknown;
	const filters = Array.isArray(sources)
		? sources
		: Object.values((sources ?? {}) as Record<string, unknown>);
	return hasStateTrigger(
		filters.filter(
			(filter): filter is { type: string } =>
				typeof (filter as { type?: unknown } | null)?.type === "string",
		),
	);
}
