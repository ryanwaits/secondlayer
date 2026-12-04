import { describe, expect, test } from "bun:test";
import { promptProductForPath } from "@/components/docs-prompt/prompts";

describe("promptProductForPath", () => {
	test("product pages and their subpages pick their product", () => {
		expect(promptProductForPath("/docs/webhooks")).toBe("webhooks");
		expect(promptProductForPath("/docs/subgraphs/")).toBe("subgraphs");
		expect(promptProductForPath("/docs/streams/anything")).toBe("streams");
	});

	test("guides pick the product they build with", () => {
		expect(promptProductForPath("/docs/first-index")).toBe("index");
		expect(
			promptProductForPath("/docs/guides/listen-for-contract-events"),
		).toBe("webhooks");
		expect(
			promptProductForPath("/docs/guides/index-contract-into-postgres"),
		).toBe("subgraphs");
	});

	test("pages without an obvious product default to index", () => {
		expect(promptProductForPath("/docs")).toBe("index");
		expect(promptProductForPath("/docs/cursors")).toBe("index");
		expect(promptProductForPath("/docs/guides")).toBe("index");
		expect(promptProductForPath("/not-a-page")).toBe("index");
	});
});
