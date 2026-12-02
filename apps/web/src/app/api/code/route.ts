import { getSessionFromRequest } from "@/lib/api";
import { type CodeBlockInput, MAX_CODE_BLOCKS } from "@/lib/code/blocks";
import { crossSiteRefusal } from "@/lib/same-origin";
import { renderBlocks } from "@/lib/server/render-blocks";
import { NextResponse } from "next/server";

export const runtime = "nodejs";

const MAX_CODE = 8000;
const MAX_TITLE = 80;
const MAX_LINES = 10000;

function parse(body: unknown): CodeBlockInput[] | null {
	const blocks = (body as { blocks?: unknown } | null)?.blocks;
	if (
		!Array.isArray(blocks) ||
		blocks.length < 1 ||
		blocks.length > MAX_CODE_BLOCKS
	)
		return null;
	const out: CodeBlockInput[] = [];
	for (const raw of blocks) {
		const { code, title, lines, lang } = (raw ?? {}) as Partial<CodeBlockInput>;
		if (
			typeof code !== "string" ||
			code.length < 1 ||
			code.length > MAX_CODE ||
			typeof title !== "string" ||
			title.length > MAX_TITLE ||
			typeof lines !== "number" ||
			!Number.isInteger(lines) ||
			lines < 0 ||
			lines > MAX_LINES ||
			(lang !== undefined && lang !== "ts" && lang !== "bash")
		)
			return null;
		out.push({ code, title, lines, lang });
	}
	return out;
}

export async function POST(req: Request) {
	const refused = crossSiteRefusal(req);
	if (refused) return refused;
	if (process.env.NODE_ENV !== "development" && !getSessionFromRequest(req)) {
		return NextResponse.json(
			{ error: "Sign in first" },
			{ status: 401, headers: { "Cache-Control": "no-store" } },
		);
	}
	const blocks = parse(await req.json().catch(() => null));
	if (!blocks)
		return NextResponse.json(
			{
				error: `Send { blocks }: 1 to ${MAX_CODE_BLOCKS} of { code (1 to ${MAX_CODE} chars), title (up to ${MAX_TITLE} chars), lines (0 to ${MAX_LINES}, 0 for none), lang (ts or bash, optional) }.`,
			},
			{ status: 400 },
		);
	try {
		return NextResponse.json({ blocks: await renderBlocks(blocks) });
	} catch (err) {
		const message = err instanceof Error ? err.message : "Invalid code block";
		return NextResponse.json({ error: message }, { status: 400 });
	}
}
