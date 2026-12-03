import { describe, expect, test } from "bun:test";
import { KEY_FLOW_IDLE, KEY_FLOW_NAMING, keyFlowReducer } from "./key-flow";

const claimed = {
	type: "claimed",
	key: "sk-sl_new",
	name: "Claimed docs key",
} as const;

describe("a claimed docs key in the key flow", () => {
	test("replaces the name step the lasting-key link opened", () => {
		expect(keyFlowReducer(KEY_FLOW_NAMING, claimed)).toMatchObject({
			step: "revealed",
			key: "sk-sl_new",
			source: "claimed",
		});
	});

	test("is revealed from idle too", () => {
		expect(keyFlowReducer(KEY_FLOW_IDLE, claimed)).toMatchObject({
			step: "revealed",
			source: "claimed",
		});
	});

	test("waits behind a key still on screen, never dropped", () => {
		const onScreen = keyFlowReducer(
			{ step: "submitting", name: "ci", waiting: [] },
			{ type: "created", key: "sk-sl_ci", name: "ci" },
		);
		const queued = keyFlowReducer(onScreen, claimed);
		expect(queued).toMatchObject({ step: "revealed", key: "sk-sl_ci" });
		if (queued.step !== "revealed") throw new Error("not revealed");
		expect(queued.waiting).toEqual([
			{ key: "sk-sl_new", name: "Claimed docs key" },
		]);
	});
});
