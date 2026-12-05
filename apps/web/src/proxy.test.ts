import { describe, expect, test } from "bun:test";
import { AI_BOT_UA_MATCHER } from "@/lib/ai-bots";
import { NextRequest } from "next/server";
import { answerAgent, config } from "./proxy";

const SITE = "https://www.secondlayer.tools";

function request(path: string, accept?: string, method = "GET") {
	return new NextRequest(`${SITE}${path}`, {
		method,
		headers: accept === undefined ? {} : { accept },
	});
}

const rewriteOf = (res: Response) => res.headers.get("x-middleware-rewrite");

describe("answerAgent", () => {
	test("a markdown request for home is rewritten to its markdown twin", () => {
		const res = answerAgent(request("/", "text/markdown"));
		expect(rewriteOf(res)).toBe(`${SITE}/index.md`);
		expect(res.headers.get("vary")).toBe("Accept");
	});

	test("agents that list markdown first among equals get markdown docs", () => {
		const res = answerAgent(
			request("/docs/streams", "text/markdown, text/html, */*"),
		);
		expect(rewriteOf(res)).toBe(`${SITE}/docs/streams.md`);
	});

	test("an HTML-preferring request passes through with Vary: Accept", () => {
		const res = answerAgent(request("/docs", "text/html, text/markdown"));
		expect(rewriteOf(res)).toBeNull();
		expect(res.headers.get("x-middleware-next")).toBe("1");
		expect(res.headers.get("vary")).toBe("Accept");
	});

	test("a page with both representations answers 406 when neither is acceptable", async () => {
		const res = answerAgent(request("/", "application/json"));
		expect(res.status).toBe(406);
		expect(res.headers.get("content-type")).toBe("text/plain; charset=utf-8");
		expect(await res.text()).toContain(`${SITE}/index.md`);
	});

	test("pages without a markdown twin pass through untouched", () => {
		for (const accept of ["text/markdown", "*/*", "image/png"]) {
			const res = answerAgent(request("/pricing", accept));
			expect(res.status).toBe(200);
			expect(rewriteOf(res)).toBeNull();
		}
	});

	test("non-GET requests to negotiated pages are never rewritten", () => {
		const res = answerAgent(request("/", "text/x-component", "POST"));
		expect(res.headers.get("x-middleware-next")).toBe("1");
	});

	test("unknown paths answer a real 404 with a markdown body", async () => {
		for (const path of [
			"/some-path-that-does-not-exist",
			"/docs/not-a-page",
			"/docs/not-a-page.md",
		]) {
			const res = answerAgent(request(path, "*/*"));
			expect(res.status).toBe(404);
			expect(res.headers.get("content-type")).toBe(
				"text/markdown; charset=utf-8",
			);
			expect(await res.text()).toContain(`${SITE}/llms.txt`);
		}
	});
});

describe("matcher", () => {
	test("every user-agent condition equals AI_BOT_UA_MATCHER", () => {
		const values = config.matcher.flatMap((m) =>
			("has" in m ? (m.has ?? []) : [])
				.filter((h) => h.key === "user-agent")
				.map((h) => ("value" in h ? h.value : undefined)),
		);
		expect(values.length).toBeGreaterThan(0);
		for (const value of values) expect(value).toBe(AI_BOT_UA_MATCHER);
	});
});
