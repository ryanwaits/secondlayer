import { describe, expect, test } from "bun:test";
import {
	DATA_CARDS,
	KEY_CARDS,
	type PromptCard,
	SETUP_PROMPT,
	TRIAL_KEY_URL,
	VERIFY_PROMPT,
	promptFor,
} from "./home-prompt";

const lines = (text: string) => text.split("\n");
const CARDS: PromptCard[] = [
	...Object.values(DATA_CARDS),
	...Object.values(KEY_CARDS),
];

describe("home setup prompt", () => {
	test("starts without an account on the trial key route", () => {
		expect(SETUP_PROMPT).toContain(`curl -X POST ${TRIAL_KEY_URL}`);
		expect(TRIAL_KEY_URL).toEndWith("/api/public/trial-key");
	});

	test("without an ask it is the setup prompt unchanged", () => {
		expect(promptFor()).toBe(SETUP_PROMPT);
		expect(promptFor("")).toBe(SETUP_PROMPT);
	});

	test("an ask replaces step 4 and only step 4", () => {
		const ask = "a table of one contract's transfers";
		const tailored = lines(promptFor(ask));
		const base = lines(SETUP_PROMPT);
		expect(tailored).toHaveLength(base.length);
		const changed = tailored.flatMap((line, i) =>
			line === base[i] ? [] : [line],
		);
		expect(changed).toEqual([
			`4. Build this: ${ask}. If one detail is missing (a contract id, a URL), ask me for it first.`,
		]);
	});

	test("an ask with regex replacement tokens is inserted literally", () => {
		const ask = "a cap of $25 with `--cap $&`";
		expect(promptFor(ask)).toContain(`4. Build this: ${ask}.`);
	});

	test("every card names its job for the agent and ends its ask without a period", () => {
		expect(CARDS).toHaveLength(10);
		for (const card of CARDS) {
			expect(card.label).toEndWith(" with your agent");
			if (card.ask) expect(card.ask).not.toEndWith(".");
		}
	});

	test("the trial key card copies the setup prompt itself", () => {
		const trial: PromptCard = KEY_CARDS.trial;
		expect(promptFor(trial.ask)).toBe(SETUP_PROMPT);
	});

	test("the verify prompt needs no key and acts only on a proven block", () => {
		expect(VERIFY_PROMPT).toContain("No key is needed");
		expect(VERIFY_PROMPT).toContain("result.ok");
		expect(VERIFY_PROMPT).not.toContain("trial-key");
	});
});
