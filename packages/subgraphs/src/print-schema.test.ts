import { describe, expect, it } from "bun:test";
import {
	Cl,
	type ClarityValue,
	serializeCV,
} from "@secondlayer/stacks/clarity";
import { type PrintSample, inferPrintTopics } from "./print-schema.ts";

const hex = (cv: ClarityValue) => `0x${serializeCV(cv)}`;

function sample(
	tuple: Record<string, ClarityValue>,
	group: Pick<PrintSample, "topic" | "discriminant">,
	blockHeight = 10,
): PrintSample {
	return { blockHeight, ...group, rawHex: hex(Cl.tuple(tuple)) };
}

describe("inferPrintTopics", () => {
	it("keeps the topic discriminant and drops the topic key from fields", () => {
		const [schema] = inferPrintTopics([
			sample(
				{ topic: Cl.stringAscii("deposit"), amount: Cl.uint(5) },
				{ topic: "deposit", discriminant: "topic" },
			),
		]);
		expect(schema?.discriminant).toBe("topic");
		expect(schema?.fields.map((f) => f.name)).toEqual(["amount"]);
	});

	it("groups action tuples by action value and drops the action key from fields", () => {
		const out = inferPrintTopics([
			sample(
				{ action: Cl.stringAscii("swap-x-for-y"), dx: Cl.uint(5) },
				{ topic: "swap-x-for-y", discriminant: "action" },
			),
			sample(
				{ action: Cl.stringAscii("swap-y-for-x"), dy: Cl.uint(7) },
				{ topic: "swap-y-for-x", discriminant: "action" },
			),
			sample(
				{ action: Cl.stringAscii("swap-y-for-x"), dy: Cl.uint(9) },
				{ topic: "swap-y-for-x", discriminant: "action" },
			),
		]);
		expect(out.map((t) => [t.topic, t.discriminant, t.count])).toEqual([
			["swap-y-for-x", "action", 2],
			["swap-x-for-y", "action", 1],
		]);
		expect(out[0]?.fields.map((f) => f.name)).toEqual(["dy"]);
		expect(out[1]?.fields.map((f) => f.name)).toEqual(["dx"]);
	});

	it("keeps an action field as data when the tuple also has a topic", () => {
		const [schema] = inferPrintTopics([
			sample(
				{
					topic: Cl.stringAscii("order"),
					action: Cl.stringAscii("buy"),
					qty: Cl.uint(1),
				},
				{ topic: "order", discriminant: "topic" },
			),
		]);
		expect(schema?.discriminant).toBe("topic");
		expect(schema?.fields.map((f) => f.name)).toEqual(["action", "qty"]);
	});

	it("keeps a topic group and an action group with the same value apart", () => {
		const out = inferPrintTopics([
			sample(
				{ topic: Cl.stringAscii("x") },
				{ topic: "x", discriminant: "topic" },
			),
			sample(
				{ action: Cl.stringAscii("x") },
				{ topic: "x", discriminant: "action" },
			),
		]);
		expect(out.map((t) => t.discriminant).sort()).toEqual(["action", "topic"]);
	});

	it("leaves the wildcard group without a discriminant", () => {
		const [schema] = inferPrintTopics([
			{ blockHeight: 1, topic: "*", rawHex: hex(Cl.uint(3)) },
		]);
		expect(schema?.topic).toBe("*");
		expect(schema?.discriminant).toBeUndefined();
		expect(schema?.non_tuple).toBe(true);
	});
});
