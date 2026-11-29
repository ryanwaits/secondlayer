import { PromptBox } from "@/components/docs-prompt/prompt-box";
import { highlight } from "@/lib/highlight";

export async function PromptBlock({
	code,
	label,
}: {
	code: string;
	label?: string;
}) {
	return (
		<PromptBox
			code={code}
			label={label}
			html={await highlight(code, "markdown")}
		/>
	);
}
