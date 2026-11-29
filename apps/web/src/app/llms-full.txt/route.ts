import { readAllDocsMarkdown } from "@/lib/docs-source";

const GUIDE_GROUPS = [
	"Overview",
	"Core",
	"Products",
	"Data",
	"Run It",
	"Build with an Agent",
	"Connect an Agent",
	"Guides",
];
const EXCLUDED_HREFS = ["/docs/changelog"];

export const revalidate = 3600;

export async function GET() {
	const body = await readAllDocsMarkdown(
		(page) =>
			GUIDE_GROUPS.includes(page.group) && !EXCLUDED_HREFS.includes(page.href),
	);
	return new Response(
		`# secondlayer docs: guides\n\n> Every guide at https://www.secondlayer.tools/docs, in sidebar order. API and SDK references and the changelog are not included.\n> Endpoints, one markdown URL each: https://www.secondlayer.tools/llms-api.txt\n> Index: https://www.secondlayer.tools/llms.txt\n\n${body}\n`,
		{
			headers: {
				"Content-Type": "text/plain; charset=utf-8",
				"Cache-Control": "public, max-age=3600",
			},
		},
	);
}
