import { describe, expect, test } from "bun:test";
import { classify } from "./classify.ts";
import { buildModel, resolveProvider } from "./providers.ts";

describe("classify providers", () => {
	test("prefers direct TypeSafe API when TYPESAFE_API_KEY is set", () => {
		expect(
			resolveProvider({
				TYPESAFE_API_KEY: "apikey_test",
				AI_GATEWAY_API_KEY: "gw_test",
			}),
		).toEqual({ name: "jev", modelId: "jev-latest" });
	});

	test("falls back to AI Gateway model when only AI_GATEWAY_API_KEY is set", () => {
		expect(resolveProvider({ AI_GATEWAY_API_KEY: "gw_test" })).toEqual({
			name: "jev",
			modelId: "typesafe-ai/jev",
		});
		expect(
			buildModel("jev", "typesafe-ai/jev", { AI_GATEWAY_API_KEY: "gw_test" }),
		).toBe("typesafe-ai/jev");
	});

	test("routes direct jev calls through systemOneModel", async () => {
		const seen: Array<{ url: string; init: RequestInit }> = [];
		const fetchImpl = (async (url: string, init: RequestInit) => {
			seen.push({ url, init });
			return Response.json({
				model: "jev-1.14.0",
				answers: {
					page_now: { type: "noul", noul: 0.91 },
				},
				usage: { input_tokens: 10, output_tokens: 2 },
			});
		}) as unknown as typeof fetch;

		const res = await classify({
			state: "decoder unhealthy",
			questions: {
				page_now: {
					type: "boolean",
					instructions: "Page on-call?",
					criteria: { true: "ongoing outage", false: "benign blip" },
				},
			},
			env: {
				TYPESAFE_API_KEY: "apikey_test",
				TYPESAFE_BASE_URL: "https://api.us.typesafe.ai/",
			},
			fetchImpl,
		});

		expect(res).not.toBeNull();
		expect(res?.provider).toBe("jev");
		expect(res?.modelId).toBe("jev-1.14.0");
		expect(res?.answers.page_now?.type).toBe("boolean");
		if (res?.answers.page_now?.type === "boolean") {
			expect(res.answers.page_now.probability).toBe(0.91);
			expect(res.answers.page_now.confidence).toBeCloseTo(0.82, 5);
		}
		expect(seen).toHaveLength(1);
		expect(seen[0]?.url).toBe("https://api.us.typesafe.ai/v1/systemone");
		const headers = seen[0]?.init.headers as Record<string, string>;
		expect(headers.authorization).toBe("Bearer apikey_test");
		const body = JSON.parse(seen[0]?.init.body as string);
		expect(body.model).toBe("jev-latest");
		expect(body.questions.page_now.type).toBe("noul");
	});
});
