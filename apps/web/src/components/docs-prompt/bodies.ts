import {
	PROMPT_PRODUCTS,
	type PromptProductId,
} from "@/components/docs-prompt/prompts";
import { highlight } from "@/lib/highlight";

export type PromptBodies = Record<
	PromptProductId,
	{ setup: string; ask: string }
>;

let cached: Promise<PromptBodies> | null = null;

export function promptBodies(): Promise<PromptBodies> {
	cached ??= Promise.all(
		PROMPT_PRODUCTS.map(async (p) => [
			p.id,
			{
				setup: await highlight(p.setup, "markdown"),
				ask: await highlight(p.ask, "markdown"),
			},
		]),
	).then((entries) => Object.fromEntries(entries) as PromptBodies);
	return cached;
}
