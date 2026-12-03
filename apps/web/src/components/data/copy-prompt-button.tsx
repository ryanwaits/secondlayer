"use client";

import { useCopied } from "@/lib/use-copied";

export function CopyPromptButton({
	prompt,
	label,
}: {
	prompt: string;
	label: string;
}) {
	const { copied, copy } = useCopied(1800);
	return (
		<button
			type="button"
			className="btn btn-pri"
			onClick={() => copy(prompt)}
			aria-live="polite"
		>
			{copied ? "Copied" : label}
		</button>
	);
}
