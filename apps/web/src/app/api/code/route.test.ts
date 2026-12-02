import { describe, expect, test } from "bun:test";
import { parseAnnotations } from "@/lib/code/annotations";
import { POST } from "./route";

const HOST = "www.secondlayer.tools";
const URL_ = `https://${HOST}/api/code`;
const ORIGIN = `https://${HOST}`;
const SESSION_COOKIE = "sl_session=ss-sl_fixture";

function makeRequest(
	body: unknown,
	headers: Record<string, string> = {},
): Request {
	return new Request(URL_, {
		method: "POST",
		headers: {
			host: HOST,
			origin: ORIGIN,
			cookie: SESSION_COOKIE,
			"content-type": "application/json",
			...headers,
		},
		body: JSON.stringify(body),
	});
}

describe("POST /api/code", () => {
	test("rejects missing Origin with 403 and no-store", async () => {
		const req = new Request(URL_, {
			method: "POST",
			headers: {
				host: HOST,
				cookie: SESSION_COOKIE,
				"content-type": "application/json",
			},
			body: JSON.stringify({
				blocks: [{ code: "const x = 1;", title: "", lines: 0, lang: "ts" }],
			}),
		});
		const res = await POST(req);
		expect(res.status).toBe(403);
		expect(res.headers.get("cache-control")).toBe("no-store");
	});

	test("rejects cross-origin requests with 403 and no-store", async () => {
		const res = await POST(
			makeRequest(
				{
					blocks: [{ code: "const x = 1;", title: "", lines: 0, lang: "ts" }],
				},
				{ origin: "https://evil.example", "sec-fetch-site": "cross-site" },
			),
		);
		expect(res.status).toBe(403);
		expect(res.headers.get("cache-control")).toBe("no-store");
	});

	test("rejects unauthenticated requests with 401 and no-store", async () => {
		const req = new Request(URL_, {
			method: "POST",
			headers: {
				host: HOST,
				origin: ORIGIN,
				"content-type": "application/json",
			},
			body: JSON.stringify({
				blocks: [{ code: "const x = 1;", title: "", lines: 0, lang: "ts" }],
			}),
		});
		const res = await POST(req);
		expect(res.status).toBe(401);
		expect(res.headers.get("cache-control")).toBe("no-store");
	});

	test("ignores [/regex/] annotations without compiling a RegExp or hanging", async () => {
		const evil = `// !mark[/(a+)+b/]\nconst s = "${"a".repeat(40)}!";`;
		const parsed = parseAnnotations(evil, "ts", { allowRegex: false });
		expect(parsed.annotations).toEqual([]);
		expect(parsed.lines).toEqual([`const s = "${"a".repeat(40)}!";`]);

		const started = performance.now();
		const res = await POST(
			makeRequest({
				blocks: [{ code: evil, title: "", lines: 0, lang: "ts" }],
			}),
		);
		const elapsedMs = performance.now() - started;
		expect(res.status).toBe(200);
		expect(elapsedMs).toBeLessThan(2000);
		const body = (await res.json()) as { blocks: Array<{ html: string }> };
		expect(body.blocks).toHaveLength(1);
	});

	test("renders blocks with !tip[/token/] without failing when regexes are disabled", async () => {
		const code = [
			"// !tip[/getSubgraph/] Returns a typed client.",
			"const sg = getSubgraph(def);",
		].join("\n");
		const res = await POST(
			makeRequest({
				blocks: [{ code, title: "", lines: 0, lang: "ts" }],
			}),
		);
		expect(res.status).toBe(200);
		const body = (await res.json()) as { blocks: Array<{ html: string }> };
		expect(body.blocks).toHaveLength(1);
	});

	test("returns 400 on invalid !mark color instead of 500", async () => {
		const res = await POST(
			makeRequest({
				blocks: [
					{
						code: "// !mark purple\nconst x = 1;",
						title: "",
						lines: 0,
						lang: "ts",
					},
				],
			}),
		);
		expect(res.status).toBe(400);
		const body = (await res.json()) as { error?: string };
		expect(body.error).toContain("!mark color");
	});
});
