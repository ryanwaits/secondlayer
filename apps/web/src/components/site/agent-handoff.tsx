"use client";

import {
	DEFAULT_PROMPT_PRODUCT,
	promptProduct,
} from "@/components/docs-prompt/prompts";
import { useCopied } from "@/lib/use-copied";
import Link from "next/link";

const QUICKSTART = promptProduct(DEFAULT_PROMPT_PRODUCT);
const PROMPT = `${QUICKSTART.setup}\n\n${QUICKSTART.ask}`;

export function AgentHandoff() {
	const { copied, copy } = useCopied(1800);
	return (
		<p className="cap handoff">
			<a href="/llms.txt">llms.txt</a>
			<span aria-hidden="true"> · </span>
			<Link href="/docs/mcp">Hosted MCP</Link>
			<span aria-hidden="true"> · </span>
			<button type="button" onClick={() => copy(PROMPT)} aria-live="polite">
				{copied ? "Copied" : "Copy prompt"}
			</button>
		</p>
	);
}
