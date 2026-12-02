import { describe, expect, test } from "bun:test";
import { type DailySpend, latestStorageDayUsdMicros } from "./usage";

const day = (date: string, unit: string, usdMicros: string): DailySpend => ({
	date,
	unit,
	usdMicros,
});

describe("latestStorageDayUsdMicros", () => {
	test("returns the storage spend of the newest storage day", () => {
		expect(
			latestStorageDayUsdMicros([
				day("2026-12-01", "storage.gb_day", "100000"),
				day("2026-12-02", "storage.gb_day", "120000"),
				day("2026-12-03", "memory.gb_hour", "900000"),
			]),
		).toBe("120000");
	});

	test("ignores rows and memory spend", () => {
		expect(
			latestStorageDayUsdMicros([
				day("2026-12-02", "rows.delivered", "500000"),
				day("2026-12-02", "memory.gb_hour", "900000"),
			]),
		).toBeNull();
	});

	test("returns null with no daily spend", () => {
		expect(latestStorageDayUsdMicros([])).toBeNull();
	});
});
