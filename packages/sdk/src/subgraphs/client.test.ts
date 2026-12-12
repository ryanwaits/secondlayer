import { afterEach, describe, expect, test } from "bun:test";
import { Subgraphs } from "./client.ts";

const originalFetch = globalThis.fetch;

const SAMPLE_DEPLOY = {
	name: "swaps",
	sources: {
		swaps: { type: "print_event", contractId: "SP1.dex" },
	},
	schema: {
		swaps: { columns: { amount: { type: "uint" } } },
	},
	handlerCode: "export default { handlers: {} };",
};

describe("Subgraphs.deploy placement option", () => {
	afterEach(() => {
		globalThis.fetch = originalFetch;
	});

	test("omits placement query param by default and for shared", async () => {
		const urls: string[] = [];
		globalThis.fetch = (async (input: string | URL | Request) => {
			urls.push(String(input));
			return new Response(
				JSON.stringify({
					action: "created",
					subgraphId: "sg_1",
					version: "1.0.0",
					message: "ok",
				}),
				{ status: 200, headers: { "content-type": "application/json" } },
			);
		}) as unknown as typeof fetch;

		const client = new Subgraphs({
			baseUrl: "https://api.secondlayer.tools",
			apiKey: "sk-sl_test",
		});

		await client.deploy(SAMPLE_DEPLOY);
		await client.deploy(SAMPLE_DEPLOY, { placement: "shared" });

		expect(urls).toEqual([
			"https://api.secondlayer.tools/api/subgraphs",
			"https://api.secondlayer.tools/api/subgraphs",
		]);
	});

	test("appends ?placement=dedicated when placement is dedicated", async () => {
		const urls: string[] = [];
		globalThis.fetch = (async (input: string | URL | Request) => {
			urls.push(String(input));
			return new Response(
				JSON.stringify({
					action: "created",
					subgraphId: "sg_1",
					version: "1.0.0",
					message: "ok",
				}),
				{ status: 200, headers: { "content-type": "application/json" } },
			);
		}) as unknown as typeof fetch;

		const client = new Subgraphs({
			baseUrl: "https://api.secondlayer.tools",
			apiKey: "sk-sl_test",
		});

		await client.deploy(SAMPLE_DEPLOY, { placement: "dedicated" });

		expect(urls).toEqual([
			"https://api.secondlayer.tools/api/subgraphs?placement=dedicated",
		]);
	});
});
