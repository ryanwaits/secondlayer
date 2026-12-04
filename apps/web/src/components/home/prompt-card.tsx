"use client";

import {
	type PromptCard as PromptCardData,
	promptFor,
} from "@/lib/home-prompt";
import { useCopied } from "@/lib/use-copied";
import type { KeyboardEvent, ReactNode } from "react";
import { COPIED_MS } from "./agent-prompt-button";

export function PromptCard({
	card,
	children,
}: {
	card: PromptCardData;
	children: ReactNode;
}) {
	const { copied, copy } = useCopied(COPIED_MS);
	const copyPrompt = () => copy(promptFor(card.ask));
	const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
		if (event.key !== "Enter" && event.key !== " ") return;
		event.preventDefault();
		copyPrompt();
	};
	return (
		// biome-ignore lint/a11y/useSemanticElements: the card holds a heading and a figure, which a button may not contain
		<div
			role="button"
			tabIndex={0}
			aria-label={card.label}
			className="dcard copyable"
			data-label={card.label}
			data-copied={copied || undefined}
			onClick={copyPrompt}
			onKeyDown={onKeyDown}
		>
			{children}
			<span className="copy-chip" aria-hidden="true">
				Copy prompt
			</span>
			<span className="sr" aria-live="polite">
				{copied ? "Prompt copied" : ""}
			</span>
		</div>
	);
}
