import { describe, expect, test } from "bun:test";
import { ContractStatePlanRequiredError } from "../errors.ts";
import { createArchiveClient } from "./client.ts";

function recorder(respond: (body: { paths: string[] }) => Response) {
	const requests: Array<{ url: string; authorization: string | null }> = [];
	const fetchImpl = async (
		input: string | URL | Request,
		init?: RequestInit,
	) => {
		const headers = new Headers(init?.headers);
		requests.push({
			url: String(input),
			authorization: headers.get("authorization"),
		});
		return respond(JSON.parse(String(init?.body)));
	};
	return { requests, fetchImpl };
}

const urlsFor = (body: { paths: string[] }) =>
	Response.json({
		urls: body.paths.map((path) => ({
			path,
			url: `https://r2.example/${path}`,
			expires_at: "2026-12-03T13:00:00.000Z",
		})),
	});

describe("archive.fetch", () => {
	test("works with no account key and sends no credential", async () => {
		const { requests, fetchImpl } = recorder(urlsFor);
		const archive = createArchiveClient({ fetchImpl, accountKey: "" });

		const result = await archive.fetch({
			paths: ["blocks/0-9-0000000000000001.parquet"],
			flow: "bootstrap",
		});

		expect(result.urls).toEqual([
			{
				path: "blocks/0-9-0000000000000001.parquet",
				url: "https://r2.example/blocks/0-9-0000000000000001.parquet",
				expiresAt: "2026-12-03T13:00:00.000Z",
			},
		]);
		expect(requests[0]?.authorization).toBeNull();
	});

	test("sends an account key when one is set", async () => {
		const { requests, fetchImpl } = recorder(urlsFor);
		const archive = createArchiveClient({
			fetchImpl,
			accountKey: "sk-sl_testkey",
		});

		await archive.fetch({
			paths: ["state_writes/0-9-0000000000000002.parquet"],
			flow: "bootstrap",
		});

		expect(requests[0]?.authorization).toBe("Bearer sk-sl_testkey");
	});

	test("pages lists longer than 64 paths", async () => {
		const { requests, fetchImpl } = recorder(urlsFor);
		const archive = createArchiveClient({ fetchImpl, accountKey: "" });
		const paths = Array.from(
			{ length: 70 },
			(_, i) => `blocks/${i}-${i}-${i.toString(16).padStart(16, "0")}.parquet`,
		);

		const result = await archive.fetch({ paths, flow: "bootstrap" });

		expect(requests).toHaveLength(2);
		expect(result.urls).toHaveLength(70);
	});

	test("a plan refusal throws ContractStatePlanRequiredError with the upgrade url", async () => {
		const { fetchImpl } = recorder(() =>
			Response.json(
				{
					error: "contract_state_plan_required",
					message: "State writes need the Contract state plan.",
					upgrade_url: "https://www.secondlayer.tools/pricing#plans",
				},
				{ status: 402 },
			),
		);
		const archive = createArchiveClient({ fetchImpl, accountKey: "" });

		const error = await archive
			.fetch({
				paths: ["state_writes/0-9-0000000000000002.parquet"],
				flow: "bootstrap",
			})
			.catch((e: unknown) => e);

		expect(error).toBeInstanceOf(ContractStatePlanRequiredError);
		expect((error as ContractStatePlanRequiredError).upgradeUrl).toBe(
			"https://www.secondlayer.tools/pricing#plans",
		);
	});
});

describe("archive client surface", () => {
	test("no longer prices a fetch", () => {
		const archive = createArchiveClient({ accountKey: "" });
		expect("quote" in archive).toBe(false);
	});
});
