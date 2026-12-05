import {
	HTML,
	MARKDOWN,
	isServedPath,
	markdownTwin,
	negotiate,
	notAcceptable,
	notFoundMarkdown,
} from "@/lib/agent-negotiation";
import { aiBot } from "@/lib/ai-bots";
import {
	type NextFetchEvent,
	type NextRequest,
	NextResponse,
} from "next/server";

const POSTHOG_CAPTURE = "https://us.i.posthog.com/capture/";

const SESSION_COOKIE = "sl_session";

const TRACKED_PATH =
	/^\/(?:$|(?:docs|p|blog|data)(?:\/|$)|(?:llms\.txt|llms-full\.txt|llms-api\.txt|verify|pricing)$)/;

/**
 * Sends a signed-in visitor at `/` to their Overview; the marketing home stays
 * at `/home` for them. Answers agents: markdown where the client prefers it
 * (`Vary: Accept`), a markdown 404 for paths nothing serves, 406 when a page
 * with both representations is asked for neither. Records AI crawler fetches of the pages we
 * want found: home, docs, products, blog, data, verify, pricing and llms
 * files. Bots run no client JS, so browser capture never sees them.
 */
export function proxy(request: NextRequest, event: NextFetchEvent) {
	const { pathname } = request.nextUrl;
	if (pathname === "/" && request.cookies.get(SESSION_COOKIE)?.value) {
		return NextResponse.redirect(new URL("/account", request.url));
	}
	recordAiCrawler(request, event);
	return answerAgent(request);
}

export function answerAgent(request: NextRequest): NextResponse {
	const { pathname } = request.nextUrl;
	if (!isServedPath(pathname)) {
		return new NextResponse(notFoundMarkdown(pathname), {
			status: 404,
			headers: {
				"Content-Type": "text/markdown; charset=utf-8",
				"Cache-Control": "public, max-age=300",
				Vary: "Accept",
			},
		});
	}
	const twin = markdownTwin(pathname);
	if (!twin || (request.method !== "GET" && request.method !== "HEAD")) {
		return NextResponse.next();
	}
	const type = negotiate(request.headers.get("accept"), [HTML, MARKDOWN]);
	if (type === MARKDOWN) {
		return NextResponse.rewrite(new URL(twin, request.url), {
			headers: { Vary: "Accept" },
		});
	}
	if (type === null) {
		return new NextResponse(notAcceptable(pathname, twin), {
			status: 406,
			headers: {
				"Content-Type": "text/plain; charset=utf-8",
				"Cache-Control": "no-store",
				Vary: "Accept",
			},
		});
	}
	return NextResponse.next({ headers: { Vary: "Accept" } });
}

function recordAiCrawler(request: NextRequest, event: NextFetchEvent) {
	const token = process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN;
	const bot = aiBot(request.headers.get("user-agent"));
	if (token && bot && TRACKED_PATH.test(request.nextUrl.pathname)) {
		event.waitUntil(
			fetch(POSTHOG_CAPTURE, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({
					api_key: token,
					event: "ai_crawler_fetch",
					distinct_id: bot,
					properties: {
						bot,
						path: request.nextUrl.pathname,
						host: request.headers.get("host"),
						$process_person_profile: false,
					},
				}),
			}).catch(() => {}),
		);
	}
}

// Literals only: Next statically analyzes this. Each user-agent value must equal
// AI_BOT_UA_MATCHER. Humans reach the proxy only as signed-in visitors at `/`
// and as requests that ask for markdown; browser RSC fetches skip it.
export const config = {
	matcher: [
		{
			source: "/((?!_next/|_vercel/|api/|ingest/).*)",
			has: [{ type: "header", key: "accept", value: ".*text/markdown.*" }],
		},
		{
			source: "/((?!_next/|_vercel/|api/|ingest/).*)",
			missing: [
				{ type: "header", key: "accept", value: ".*text/html.*" },
				{ type: "header", key: "rsc" },
			],
		},
		{
			source: "/",
			has: [{ type: "cookie", key: "sl_session" }],
		},
		{
			source: "/:section(docs|p|blog|data)/:path*",
			has: [
				{
					type: "header",
					key: "user-agent",
					value:
						".*(?:GPTBot|OAI-SearchBot|ChatGPT-User|ClaudeBot|Claude-User|Claude-SearchBot|PerplexityBot|Perplexity-User|bingbot|Googlebot|CCBot|Applebot).*",
				},
			],
		},
		{
			source: "/:file(llms.txt|llms-full.txt|llms-api.txt|verify|pricing)",
			has: [
				{
					type: "header",
					key: "user-agent",
					value:
						".*(?:GPTBot|OAI-SearchBot|ChatGPT-User|ClaudeBot|Claude-User|Claude-SearchBot|PerplexityBot|Perplexity-User|bingbot|Googlebot|CCBot|Applebot).*",
				},
			],
		},
		{
			source: "/",
			has: [
				{
					type: "header",
					key: "user-agent",
					value:
						".*(?:GPTBot|OAI-SearchBot|ChatGPT-User|ClaudeBot|Claude-User|Claude-SearchBot|PerplexityBot|Perplexity-User|bingbot|Googlebot|CCBot|Applebot).*",
				},
			],
		},
	],
};
