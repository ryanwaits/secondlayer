import { describe, expect, test } from "bun:test";
import {
	CHAIN_TRIGGER_TYPES,
	STATE_TRIGGER_TYPES,
	hasStateTrigger,
} from "./chain-triggers.ts";

describe("hasStateTrigger", () => {
	for (const type of STATE_TRIGGER_TYPES) {
		test(`${type} counts as contract state`, () => {
			expect(hasStateTrigger([{ type }])).toBe(true);
		});
	}

	test("the state list is exactly the five contract state types", () => {
		expect([...STATE_TRIGGER_TYPES].sort()).toEqual([
			"map_delete",
			"map_insert",
			"map_set",
			"nested_contract_call",
			"var_set",
		]);
	});

	test("every state type is a known trigger type", () => {
		for (const type of STATE_TRIGGER_TYPES) {
			expect(CHAIN_TRIGGER_TYPES).toContain(type);
		}
	});

	test("contract_call and print_event are not contract state", () => {
		expect(hasStateTrigger([{ type: "contract_call" }])).toBe(false);
		expect(hasStateTrigger([{ type: "print_event" }])).toBe(false);
		expect(hasStateTrigger([])).toBe(false);
	});

	test("one state type among others is enough", () => {
		expect(
			hasStateTrigger([{ type: "print_event" }, { type: "map_set" }]),
		).toBe(true);
	});
});
