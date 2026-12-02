import { describe, expect, it } from "bun:test";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { SecondLayer } from "./client.ts";
import { ApiError, ValidationError } from "./errors.ts";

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
