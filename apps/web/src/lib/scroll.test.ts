import { describe, expect, test } from "bun:test";
import { sectionTravelMs } from "./scroll";

describe("section travel time", () => {
	test("grows with distance between 320 and 720 ms, either direction", () => {
		expect(sectionTravelMs(10)).toBe(320);
		expect(sectionTravelMs(1000)).toBe(440);
		expect(sectionTravelMs(-1000)).toBe(440);
		expect(sectionTravelMs(10_000)).toBe(720);
	});
});
