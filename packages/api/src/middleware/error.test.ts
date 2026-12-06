import { describe, expect, test } from "bun:test";
import { Hono } from "hono";
import { errorHandler } from "./error.ts";

describe("errorHandler", () => {
	test("maps a Postgres statement timeout to 503 QUERY_TIMEOUT with Retry-After", async () => {
		const app = new Hono();
		app.onError(errorHandler);
		app.get("/slow", () => {
			throw Object.assign(
				new Error("canceling statement due to statement timeout"),
				{ code: "57014" },
			);
		});
		const res = await app.request("/slow");
		expect(res.status).toBe(503);
		expect(res.headers.get("Retry-After")).toBe("5");
		const body = (await res.json()) as { code: string };
		expect(body.code).toBe("QUERY_TIMEOUT");
	});
});
