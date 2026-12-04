import { describe, expect, it } from "bun:test";
import type { InferredTopicSchema } from "@secondlayer/subgraphs";
import { lintPrintFields } from "./print-lint.ts";
import { topicsForPrintSource } from "./print-topics.ts";

const field = (name: string) => ({
	name,
	camel_name: name,
	clarity_type: "uint",
	ts_type: "bigint",
	column_type: "uint" as const,
	always_present: true,
});

const group = (
	topic: string,
	discriminant: "topic" | "action" | undefined,
	fields: string[],
): InferredTopicSchema => ({
	topic,
	...(discriminant ? { discriminant } : {}),
	count: 1,
	first_height: 1,
	last_height: 2,
	non_tuple: false,
	fields: fields.map(field),
});

const swapX = group("swap-x-for-y", "action", ["dx"]);
const swapY = group("swap-y-for-x", "action", ["dy"]);
const deposit = group("deposit", "topic", ["amount"]);
const wildcard = group("*", undefined, []);

describe("topicsForPrintSource", () => {
	it("matches a topic filter against topic groups only", () => {
		expect(
			topicsForPrintSource([deposit, swapX], { topic: "deposit" }),
		).toEqual([deposit]);
		expect(
			topicsForPrintSource([group("swap-x-for-y", "topic", [])], {
				topic: "swap-x-for-y",
			}),
		).toHaveLength(1);
		expect(topicsForPrintSource([swapX], { topic: "swap-x-for-y" })).toEqual(
			[],
		);
	});

	it("matches where.action against action groups only", () => {
		expect(
			topicsForPrintSource([deposit, swapX, swapY], {
				where: { action: "swap-x-for-y" },
			}),
		).toEqual([swapX]);
		expect(
			topicsForPrintSource([swapX, swapY], {
				where: { action: ["swap-x-for-y", "swap-y-for-x"] },
			}),
		).toEqual([swapX, swapY]);
	});

	it("treats a group from an older server with no discriminant as a topic", () => {
		const legacy = group("deposit", undefined, ["amount"]);
		expect(topicsForPrintSource([legacy], { topic: "deposit" })).toEqual([
			legacy,
		]);
	});

	it("returns everything when the source has no topic or action filter", () => {
		expect(
			topicsForPrintSource([deposit, swapX, wildcard], {
				where: { sender: "SP1" },
			}),
		).toHaveLength(3);
	});
});

describe("lintPrintFields on action sources", () => {
	const lookup = async () => ({ topics: [swapX, swapY] });
	const source = {
		type: "print_event" as const,
		contractId: "SP1.amm",
		where: { action: "swap-x-for-y" },
		prints: { print: { dx: "uint" as const } },
	};

	it("accepts fields observed on the matching action and the action key", async () => {
		const result = await lintPrintFields(
			{
				sources: { swap: source },
				handlers: {
					swap: (event: { data: { dx: bigint; action: string } }) =>
						event.data.dx && event.data.action,
				},
			} as never,
			lookup,
		);
		expect(result).toEqual({ warnings: [], errors: [] });
	});

	it("refuses a wrong field name on an action source with declared prints", async () => {
		const result = await lintPrintFields(
			{
				sources: { swap: source },
				handlers: {
					swap: (event: { data: { dxx: bigint } }) => event.data.dxx,
				},
			} as never,
			lookup,
		);
		expect(result.errors).toHaveLength(1);
		expect(result.errors[0]).toContain('field "dxx" never observed');
		expect(result.errors[0]).toContain("swap-x-for-y");
	});

	it("does not accept a field that only another action carries", async () => {
		const result = await lintPrintFields(
			{
				sources: { swap: source },
				handlers: { swap: (event: { data: { dy: bigint } }) => event.data.dy },
			} as never,
			lookup,
		);
		expect(result.errors).toHaveLength(1);
	});
});
