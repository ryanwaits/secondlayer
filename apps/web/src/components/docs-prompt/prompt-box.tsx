"use client";

import { highlightCode } from "@/components/command-palette/actions";
import { useCopied } from "@/lib/use-copied";
import { type ReactNode, useEffect, useState } from "react";

export type PromptBoxProps = {
	code: string;
	html?: string | null;
	label?: string;
	picker?: ReactNode;
};

export function PromptBox({
	code,
	html: ready = null,
	label = "Prompt",
	picker,
}: PromptBoxProps) {
	const [late, setLate] = useState<string | null>(null);
	const { copied, copy } = useCopied(1400);

	useEffect(() => {
		if (ready !== null) return;
		let cancelled = false;
		highlightCode(code, "markdown").then((result) => {
			if (!cancelled) setLate(result);
		});
		return () => {
			cancelled = true;
		};
	}, [code, ready]);

	const html = ready ?? late;

	return (
		<div className="pblock">
			<div className="pblock-head">
				{picker ?? <span className="pblock-label">{label}</span>}
				<button
					type="button"
					className="pblock-copy"
					data-done={copied ? "" : undefined}
					onClick={() => copy(code)}
				>
					{copied ? "Copied" : "Copy Prompt"}
				</button>
			</div>
			<PromptBody code={code} html={html} />
		</div>
	);
}

export function PromptBody({
	code,
	html,
}: {
	code: string;
	html: string | null;
}) {
	return (
		<div className="pblock-body">
			{html ? (
				// biome-ignore lint/security/noDangerouslySetInnerHtml: shiki-highlighted prompt HTML
				<div dangerouslySetInnerHTML={{ __html: html }} />
			) : (
				<pre>
					<code>{code}</code>
				</pre>
			)}
		</div>
	);
}
