"use client";

import { SETUP_PROMPT } from "@/lib/home-prompt";
import { useCopied } from "@/lib/use-copied";
import { CheckIcon, CopyIcon } from "./copy-icons";

export const COPIED_MS = 1800;

export function AgentPromptButton({
	prompt = SETUP_PROMPT,
	label = "Build with your agent",
}: {
	prompt?: string;
	label?: string;
}) {
	const { copied, copy } = useCopied(COPIED_MS);
	return (
		<button
			type="button"
			className="btn btn-agent"
			data-copied={copied || undefined}
			onClick={() => copy(prompt)}
		>
			<span>{label}</span>
			<span className="ic" aria-hidden="true">
				<CopyIcon />
				<CheckIcon />
			</span>
			<output className="sr">{copied ? "Prompt copied" : ""}</output>
		</button>
	);
}
