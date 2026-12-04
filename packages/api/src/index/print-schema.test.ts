import { describe, expect, it } from "bun:test";
import { Cl, serializeCV } from "@secondlayer/stacks/clarity";
import {
	PrintSchemaCache,
	extractPrintGroup,
	getPrintSchemaBody,
} from "./print-schema.ts";

describe("extractPrintGroup", () => {
	it("uses a tuple topic string", () => {
		expect(
			extractPrintGroup({ value: { topic: "deposit", action: "x" } }),
		).toEqual({ topic: "deposit", discriminant: "topic" });
	});

	it("falls back to a tuple action string", () => {
		expect(extractPrintGroup({ value: { action: "swap-x-for-y" } })).toEqual({
			topic: "swap-x-for-y",
			discriminant: "action",
		});
	});

	it("groups non-string discriminants and non-tuples under the wildcard", () => {
		expect(extractPrintGroup({ value: { action: 5 } })).toEqual({ topic: "*" });
		expect(extractPrintGroup({ value: "0xabcd" })).toEqual({ topic: "*" });
		expect(extractPrintGroup({ value: [{ topic: "a" }] })).toEqual({
			topic: "*",
		});
	});
});

describe("getPrintSchemaBody", () => {
	it("returns action-grouped topics with their discriminant", async () => {
		const row = (i: number, action: string) => ({
			cursor: `c${i}`,
			block_height: i,
			payload: {
				topic: "print",
				value: { action },
				raw_value: `0x${serializeCV(Cl.tuple({ action: Cl.stringAscii(action), dx: Cl.uint(i) }))}`,
			},
		});
		const body = await getPrintSchemaBody({
			contractId: "SP1.amm",
			cache: new PrintSchemaCache(),
			read: async () => ({
				rows: [row(1, "swap-x-for-y"), row(2, "swap-y-for-x")],
				total_events: 2,
				total_events_capped: false,
			}),
		});
		expect(body.topics.map((t) => [t.topic, t.discriminant])).toEqual([
			["swap-x-for-y", "action"],
			["swap-y-for-x", "action"],
		]);
		expect(body.topics[0]?.fields.map((f) => f.name)).toEqual(["dx"]);
	});
});
