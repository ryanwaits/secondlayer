import { describe, expect, test } from "bun:test";
import { explainContextNulls } from "./instance-diagnosis.ts";

const REACHABLE_STATUS = {
	status: "healthy",
	chainTip: 500_000,
	chainIntegrity: { ok: true, maxHeight: 500_000 },
};

describe("explainContextNulls", () => {
	test("unreachable instance suggests starting local instance or SECONDLAYER_API_KEY without docker/oss assumption", () => {
		const res = explainContextNulls(
			{
				account: null,
				streamsTip: null,
				indexTip: null,
				subgraphs: null,
				webhooks: null,
				activeOperations: null,
			},
			{
				apiUrl: "http://127.0.0.1:3800",
				selfHosted: true,
				hasCredential: false,
				status: null,
				statusError: "Connection refused",
			},
		);
		expect(res.summary).toContain(
			"Start your local instance, or set SECONDLAYER_API_KEY to use https://api.secondlayer.tools.",
		);
		expect(res.summary).not.toContain("docker/oss");
	});

	test("hosted 403 trial key explains scope restriction for account, subgraphs, and webhooks without INSTANCE_TOKEN", () => {
		const res = explainContextNulls(
			{
				account: null,
				streamsTip: { block_height: 500_000 },
				indexTip: { block_height: 500_000 },
				subgraphs: null,
				webhooks: null,
				activeOperations: null,
			},
			{
				apiUrl: "https://api.secondlayer.tools",
				selfHosted: false,
				hasCredential: true,
				status: REACHABLE_STATUS,
				fieldErrors: {
					account: { status: 403, code: "AUTHORIZATION_ERROR" },
					subgraphs: { status: 403, code: "AUTHORIZATION_ERROR" },
					webhooks: { status: 403, code: "AUTHORIZATION_ERROR" },
				},
			},
		);
		expect(res.nulls.account).toBe(
			"Scoped or trial key — this key can read Streams and Index, not account endpoints. Run `secondlayer login` or use an account key.",
		);
		expect(res.nulls.subgraphs).toContain("Scoped or trial key");
		expect(res.nulls.subgraphs).toContain("subgraphs");
		expect(res.nulls.webhooks).toContain("Scoped or trial key");
		expect(res.nulls.webhooks).toContain("webhooks");
		expect(JSON.stringify(res)).not.toContain("INSTANCE_TOKEN");
		expect(res.nulls.subgraphs).not.toContain("secondlayer status --json");
	});

	test("hosted unauthenticated suggests SECONDLAYER_API_KEY or secondlayer login, never INSTANCE_TOKEN", () => {
		const res = explainContextNulls(
			{
				account: null,
				streamsTip: null,
				indexTip: null,
				subgraphs: null,
				webhooks: null,
				activeOperations: null,
			},
			{
				apiUrl: "https://api.secondlayer.tools",
				selfHosted: false,
				hasCredential: false,
				status: REACHABLE_STATUS,
				fieldErrors: {
					account: { status: 401, code: "AUTHENTICATION_ERROR" },
				},
			},
		);
		expect(res.nulls.account).toBe(
			"Not authenticated — export SECONDLAYER_API_KEY or run `secondlayer login`.",
		);
		expect(res.nulls.streamsTip).toContain("SECONDLAYER_API_KEY");
		expect(res.nulls.subgraphs).toContain("secondlayer login");
		expect(JSON.stringify(res)).not.toContain("INSTANCE_TOKEN");
	});

	test("self-hosted keeps expected account null explanation and INSTANCE_TOKEN hint", () => {
		const res = explainContextNulls(
			{
				account: null,
				streamsTip: { block_height: 500_000 },
				indexTip: { block_height: 500_000 },
				subgraphs: null,
				webhooks: [],
				activeOperations: null,
			},
			{
				apiUrl: "http://127.0.0.1:3800",
				selfHosted: true,
				hasCredential: false,
				status: REACHABLE_STATUS,
			},
		);
		expect(res.nulls.account).toContain("self-hosted instance has no account");
		expect(res.nulls.subgraphs).toContain("export INSTANCE_TOKEN");
	});
});
