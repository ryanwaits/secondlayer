import { renderCode } from "@/components/code/code";
import type { CodeBlockInput, RenderedBlock } from "@/lib/code/blocks";

export async function renderBlocks(
	blocks: readonly CodeBlockInput[],
): Promise<RenderedBlock[]> {
	const rendered = await Promise.all(
		blocks.map(({ code, title, lines, lang = "ts" }) =>
			renderCode({
				code,
				lang,
				meta: lines > 0 ? `lines=${lines}` : "nocopy",
				title,
				tabbed: title === "",
				allowRegex: false,
			}),
		),
	);
	return rendered.map(({ className, copyable, html }) => ({
		className,
		copyable,
		html,
	}));
}
