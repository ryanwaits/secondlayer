import { afterEach, describe, expect, test } from "bun:test";
import { GET, POST } from "@/app/ingest/[...path]/route";
import { NextRequest } from "next/server";
import {
	MAX_INGEST_BODY_BYTES,
	ingestRequestHeaders,
	ingestResponseHeaders,
	ingestUpstreamUrl,
	readBoundedBody,
} from "./posthog-ingest";

const originalFetch = globalThis.fetch;

afterEach(() => {
	globalThis.fetch = originalFetch;
});

describe("posthog-ingest helpers", () => {
	test("drops Referer header so query tokens never leak to PostHog", () => {
		const incoming = new Headers({
			"content-type": "application/json",
			origin: "https://www.secondlayer.tools",
			referer: "https://www.secondlayer.tools/auth/verify?token=secret123",
			cookie: "sl_session=secret",
		});
		const out = ingestRequestHeaders(incoming);
		expect(out.get("referer")).toBeNull();
		expect(out.get("cookie")).toBeNull();
		expect(out.get("content-type")).toBe("application/json");
		expect(out.get("origin")).toBe("https://www.secondlayer.tools");
	});

	test("resolves valid ingest and static asset URLs including trailing slashes", () => {
		expect(ingestUpstreamUrl("/ingest/e/", "?ip=1")).toBe(
			"https://us.i.posthog.com/e/?ip=1",
		);
		expect(ingestUpstreamUrl("/ingest/flags/", "?v=2")).toBe(
			"https://us.i.posthog.com/flags/?v=2",
		);
		expect(ingestUpstreamUrl("/ingest/static/array.js", "")).toBe(
			"https://us-assets.i.posthog.com/static/array.js",
		);
	});

	test("rejects traversal, encoded dots, backslashes, empty segments, and invalid percent encoding", () => {
		for (const bad of [
			"/ingest/",
			"/ingest/..",
			"/ingest/a/../b",
			"/ingest/%2e%2e/secret",
			"/ingest/%2E%2E/secret",
			"/ingest/.",
			"/ingest/%2e",
			"/ingest/a\\b",
			"/ingest/a%5cb",
			"/ingest/a%2fb",
			"/ingest//e",
			"/ingest/a//b",
			"/ingest/e//",
			"/ingest/%E0%A4%A",
			"/other/e",
		]) {
			expect(() => ingestUpstreamUrl(bad, ""), bad).toThrow();
		}
	});

	test("strips Location, Refresh, and Set-Cookie from response headers", () => {
		const upstream = new Headers({
			"content-type": "application/json",
			location: "https://evil.example/phish",
			refresh: "0; url=https://evil.example",
			"set-cookie": "a=b",
			"x-custom": "ok",
		});
		const out = ingestResponseHeaders(upstream);
		expect(out.get("location")).toBeNull();
		expect(out.get("refresh")).toBeNull();
		expect(out.get("set-cookie")).toBeNull();
		expect(out.get("content-type")).toBe("application/json");
		expect(out.get("x-custom")).toBe("ok");
	});

	test("readBoundedBody returns null for oversized bodies", async () => {
		const oversized = new Uint8Array(MAX_INGEST_BODY_BYTES + 1);
		const reqWithHeader = new Request(
			"https://www.secondlayer.tools/ingest/e/",
			{
				method: "POST",
				headers: { "content-length": String(oversized.byteLength) },
				body: oversized,
			},
		);
		expect(await readBoundedBody(reqWithHeader)).toBeNull();

		const streamed = new ReadableStream<Uint8Array>({
			start(controller) {
				controller.enqueue(new Uint8Array(MAX_INGEST_BODY_BYTES));
				controller.enqueue(new Uint8Array(1));
				controller.close();
			},
		});
		const reqStreamed = new Request("https://www.secondlayer.tools/ingest/e/", {
			method: "POST",
			body: streamed,
		});
		expect(await readBoundedBody(reqStreamed)).toBeNull();
	});
});

describe("/ingest/[...path] route", () => {
	test("returns 413 when body exceeds 2 MiB without calling upstream", async () => {
		let fetched = false;
		globalThis.fetch = (async () => {
			fetched = true;
			return new Response("ok");
		}) as unknown as typeof fetch;

		const oversized = new Uint8Array(MAX_INGEST_BODY_BYTES + 1);
		const req = new NextRequest("https://www.secondlayer.tools/ingest/e/", {
			method: "POST",
			headers: { "content-length": String(oversized.byteLength) },
			body: oversized,
		});
		const res = await POST(req);
		expect(res.status).toBe(413);
		expect(fetched).toBe(false);
	});

	test("returns 502 and drops Location when upstream responds with 3xx", async () => {
		globalThis.fetch = (async () =>
			new Response(null, {
				status: 302,
				headers: { location: "https://evil.example/redirect" },
			})) as unknown as typeof fetch;

		const req = new NextRequest(
			"https://www.secondlayer.tools/ingest/static/array.js",
			{ method: "GET" },
		);
		const res = await GET(req);
		expect(res.status).toBe(502);
		expect(res.headers.get("location")).toBeNull();
	});

	test("forwards clean 200 response with Location stripped and Referer omitted", async () => {
		let capturedInit: RequestInit | undefined;
		globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
			capturedInit = init;
			return new Response('{"status":1}', {
				status: 200,
				headers: {
					"content-type": "application/json",
					location: "https://ignored.example",
					refresh: "0; url=https://ignored.example",
				},
			});
		}) as unknown as typeof fetch;

		const req = new NextRequest("https://www.secondlayer.tools/ingest/e/", {
			method: "POST",
			headers: {
				"content-type": "application/json",
				referer: "https://www.secondlayer.tools/updates/confirm?t=secret",
			},
			body: '{"event":"pageview"}',
		});
		const res = await POST(req);
		expect(res.status).toBe(200);
		expect(res.headers.get("location")).toBeNull();
		expect(res.headers.get("refresh")).toBeNull();
		expect(new Headers(capturedInit?.headers).get("referer")).toBeNull();
		expect(capturedInit?.signal).toBeDefined();
	});
});
