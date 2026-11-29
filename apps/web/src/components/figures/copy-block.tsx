"use client";

import { PromptBox } from "@/components/docs-prompt/prompt-box";

export function CopyBlock({
	title,
	code,
}: {
	title?: string;
	code: string;
}) {
	return <PromptBox code={code} label={title} />;
}
