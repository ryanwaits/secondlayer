import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Hono } from "hono";
import { createV1IndexRouter } from "./v1-index.ts";

interface Surface {
	name: string;
	path: string;
	auth: string;
}

describe("GET /v1 hosted discovery", () => {
	let prevMode: string | undefined;
	beforeAll(() => {
		prevMode = process.env.INSTANCE_MODE;
		process.env.INSTANCE_MODE = "platform";
	});
	afterAll(() => {
		if (prevMode === undefined)
			Reflect.deleteProperty(process.env, "INSTANCE_MODE");
		else process.env.INSTANCE_MODE = prevMode;
	});

	async function surfaces() {
		const app = new Hono().route("/v1", createV1IndexRouter());
		const res = await app.request("/v1");
		return ((await res.json()) as { surfaces: Surface[] }).surfaces;
	}

	test("lists hosted subgraphs and webhooks behind a key", async () => {
		const list = await surfaces();
		for (const name of ["subgraphs", "webhooks"]) {
			const surface = list.find((s) => s.name === name);
			expect(surface, name).toBeDefined();
			expect(surface?.auth).toContain("bearer required");
		}
	});

	test("never claims anonymous Index reads or a nonexistent keys route", async () => {
		const list = await surfaces();
		expect(list.find((s) => s.name === "index")?.auth).not.toContain("anon");
		expect(list.some((s) => s.path === "/v1/api-keys")).toBe(false);
	});
});
