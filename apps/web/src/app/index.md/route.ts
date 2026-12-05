import { SITE } from "@/lib/docs-agent";
import { llmsTxt } from "@/lib/llms-txt";

export function GET() {
	return new Response(llmsTxt(), {
		headers: {
			"Content-Type": "text/markdown; charset=utf-8",
			"Cache-Control": "public, max-age=3600",
			Link: `<${SITE}/>; rel="canonical"`,
		},
	});
}
