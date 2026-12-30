import { describe, expect, it } from "bun:test";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { SecondLayer } from "./client.ts";
import {
	ApiError,
	AuthError,
	ContractStatePlanRequiredError,
	ValidationError,
} from "./errors.ts";

function createGuardedClient() {
	let called = 0;
	const client = new SecondLayer({
		baseUrl: "http://127.0.0.1:3800",
		fetchImpl: async () => {
			called++;
			return new Response(JSON.stringify({}), { status: 200 });
		},
	});
	return { client, getCalled: () => called };
}

function walkTsFiles(dir: string): string[] {
	const files: string[] = [];
	for (const entry of readdirSync(dir)) {
		const full = join(dir, entry);
		const st = statSync(full);
		if (st.isDirectory()) {
			files.push(...walkTsFiles(full));
		} else if (
			entry.endsWith(".ts") &&
			!entry.endsWith(".test.ts") &&
			!entry.endsWith(".type-test.ts")
		) {
			files.push(full);
		}
	}
	return files;
}

describe("SDK path segment validation via seg()", () => {
	const badSegments = ["", ".", ".."] as const;

	it("rejects empty and dot segments on every string-segment read method without calling fetch", async () => {
		const { client, getCalled } = createGuardedClient();
		const stringMethods: Array<[string, (bad: string) => Promise<unknown>]> = [
			["streams.events.byTxId", (bad) => client.streams.events.byTxId(bad)],
			["streams.blocks.events", (bad) => client.streams.blocks.events(bad)],
			["index.printSchema", (bad) => client.index.printSchema(bad)],
			["index.blocks.get", (bad) => client.index.blocks.get(bad)],
			["index.transactions.get", (bad) => client.index.transactions.get(bad)],
			[
				"index.transactions.getProof",
				(bad) => client.index.transactions.getProof(bad),
			],
			["index.mempool.get", (bad) => client.index.mempool.get(bad)],
			["index.sbtc.deposits.get", (bad) => client.index.sbtc.deposits.get(bad)],
			[
				"index.bitcoin.outspend",
				(bad) => client.index.bitcoin.outspend(bad, 0),
			],
			["index.runes.get", (bad) => client.index.runes.get(bad)],
			["contracts.get", (bad) => client.contracts.get(bad)],
		];

		for (const [label, invoke] of stringMethods) {
			for (const bad of badSegments) {
				let caught: unknown;
				try {
					await invoke(bad);
				} catch (err) {
					caught = err;
				}
				expect(caught, `${label}(${JSON.stringify(bad)})`).toBeInstanceOf(
					ApiError,
				);
				expect((caught as ApiError).status).toBe(400);
			}
		}
		expect(getCalled()).toBe(0);
	});

	it("rejects NaN, Infinity, and non-integer numeric path parameters with ValidationError", async () => {
		const { client, getCalled } = createGuardedClient();
		const badNumbers = [
			Number.NaN,
			Number.POSITIVE_INFINITY,
			Number.NEGATIVE_INFINITY,
			1.5,
		];
		const numericMethods: Array<[string, (bad: number) => Promise<unknown>]> = [
			["streams.blocks.events", (bad) => client.streams.blocks.events(bad)],
			["streams.canonical", (bad) => client.streams.canonical(bad)],
			["index.blocks.get", (bad) => client.index.blocks.get(bad)],
			[
				"index.sbtc.withdrawals.get",
				(bad) => client.index.sbtc.withdrawals.get(bad),
			],
			["index.pox.cycles.get", (bad) => client.index.pox.cycles.get(bad)],
			[
				"index.bitcoin.outspend",
				(bad) => client.index.bitcoin.outspend("abcd", bad),
			],
		];

		for (const [label, invoke] of numericMethods) {
			for (const bad of badNumbers) {
				let caught: unknown;
				try {
					await invoke(bad);
				} catch (err) {
					caught = err;
				}
				expect(caught, `${label}(${String(bad)})`).toBeInstanceOf(
					ValidationError,
				);
			}
		}
		expect(getCalled()).toBe(0);
	});

	it("has no raw encodeURIComponent inside /v1/ or /api/ URL path template strings in packages/sdk/src", () => {
		const srcDir = import.meta.dir;
		const violations: string[] = [];
		const pathTemplateRe = /`\/(?:v1|api)\/[^`]*encodeURIComponent\(/g;
		for (const file of walkTsFiles(srcDir)) {
			const content = readFileSync(file, "utf8");
			if (pathTemplateRe.test(content)) {
				violations.push(file);
			}
		}
		expect(violations).toEqual([]);
	});
});

describe("contract state plan refusals", () => {
	const UPGRADE_URL = "https://www.secondlayer.tools/pricing#plans";

	function clientAnswering(status: number, body: unknown) {
		return new SecondLayer({
			baseUrl: "http://127.0.0.1:3800",
			fetchImpl: async () => Response.json(body, { status }),
		});
	}

	const planBody = {
		error: "contract_state_plan_required",
		message: `Contract state webhooks and subgraphs need the Contract state plan: ${UPGRADE_URL}`,
		upgrade_url: UPGRADE_URL,
	};

	it("webhook create throws ContractStatePlanRequiredError carrying the upgrade url", async () => {
		const error = await clientAnswering(402, planBody)
			.webhooks.create({
				name: "vault",
				url: "https://example.com/hook",
				triggers: [{ type: "map_set" }],
			})
			.catch((e: unknown) => e);
		expect(error).toBeInstanceOf(ContractStatePlanRequiredError);
		expect((error as ContractStatePlanRequiredError).upgradeUrl).toBe(
			UPGRADE_URL,
		);
	});

	it("a 402 for billing keeps its ApiError shape", async () => {
		const error = await clientAnswering(402, { error: "insufficient_credits" })
			.webhooks.create({
				name: "vault",
				url: "https://example.com/hook",
				triggers: [{ type: "print_event" }],
			})
			.catch((e: unknown) => e);
		expect(error).toBeInstanceOf(ApiError);
	});
});

describe("AuthError hint surfacing and transport errors", () => {
	it("appends body.details.hint to AuthError message on Index and Streams 401s", async () => {
		const body = {
			error: "Missing API key.",
			code: "AUTHENTICATION_ERROR",
			details: {
				hint: "Export SECONDLAYER_API_KEY or POST /api/public/trial-key for a free trial key.",
			},
		};
		const client = new SecondLayer({
			baseUrl: "https://api.secondlayer.tools",
			fetchImpl: async () => Response.json(body, { status: 401 }),
		});

		const indexErr = await client.index.ftTransfers
			.list()
			.catch((e: unknown) => e);
		expect(indexErr).toBeInstanceOf(AuthError);
		expect((indexErr as AuthError).shortMessage).toBe(
			"Missing API key. Export SECONDLAYER_API_KEY or POST /api/public/trial-key for a free trial key.",
		);
		expect((indexErr as AuthError).message).toContain(
			"POST /api/public/trial-key",
		);

		const streamsErr = await client.streams.tip().catch((e: unknown) => e);
		expect(streamsErr).toBeInstanceOf(AuthError);
		expect((streamsErr as AuthError).shortMessage).toBe(
			"Missing API key. Export SECONDLAYER_API_KEY or POST /api/public/trial-key for a free trial key.",
		);
	});

	it("does not duplicate hint when already present in message", () => {
		const hint = "Set SECONDLAYER_API_KEY.";
		const err = new AuthError(`Unauthorized. ${hint}`, {
			details: { hint },
		});
		expect(err.shortMessage).toBe(`Unauthorized. ${hint}`);
	});

	it("appends hosted hint on loopback transport errors only", async () => {
		const networkFail = async () => {
			throw new TypeError("fetch failed");
		};

		for (const url of [
			"http://127.0.0.1:3800",
			"http://localhost:3800",
			"http://[::1]:3800",
		]) {
			const client = new SecondLayer({ baseUrl: url, fetchImpl: networkFail });
			const err = await client.index.ftTransfers
				.list()
				.catch((e: unknown) => e);
			expect(err).toBeInstanceOf(ApiError);
			expect((err as ApiError).status).toBe(0);
			expect((err as ApiError).retryable).toBe(true);
			expect((err as ApiError).message).toContain(
				"For hosted api.secondlayer.tools, set SECONDLAYER_API_KEY or run `secondlayer login`.",
			);
		}

		const hosted = new SecondLayer({
			baseUrl: "https://api.secondlayer.tools",
			fetchImpl: networkFail,
		});
		const hostedErr = await hosted.index.ftTransfers
			.list()
			.catch((e: unknown) => e);
		expect(hostedErr).toBeInstanceOf(ApiError);
		expect((hostedErr as ApiError).message).toContain(
			"Cannot reach API at https://api.secondlayer.tools.",
		);
		expect((hostedErr as ApiError).message).not.toContain(
			"For hosted api.secondlayer.tools",
		);
	});

	it("wraps Streams network failures as ApiError(0) with hosted hint on loopback", async () => {
		const cause = new TypeError("fetch failed");
		const client = new SecondLayer({
			baseUrl: "http://127.0.0.1:3800",
			fetchImpl: async () => {
				throw cause;
			},
		});

		const err = await client.streams.tip().catch((e: unknown) => e);
		expect(err).toBeInstanceOf(ApiError);
		expect((err as ApiError).status).toBe(0);
		expect((err as ApiError).retryable).toBe(true);
		expect((err as ApiError).cause).toBe(cause);
		expect((err as ApiError).message).toContain(
			"Cannot reach API at http://127.0.0.1:3800.",
		);
		expect((err as ApiError).message).toContain(
			"For hosted api.secondlayer.tools, set SECONDLAYER_API_KEY or run `secondlayer login`.",
		);
	});
});
