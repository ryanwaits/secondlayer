import { describe, expect, test } from "bun:test";
import { STORAGE_USD_PER_GB_MONTH, estimateMonth } from "./prices";

const stopped = {
	rows: 0,
	running: false,
	hasSubgraphs: false,
	memoryGb: 1,
	storageGb: 1,
	webhookEvents: 1e6,
	subgraphReads: 0,
};

describe("estimateMonth for a stopped stack", () => {
	test("bills storage and nothing else", () => {
		const e = estimateMonth(stopped);
		expect(e.storageUsd).toBe(STORAGE_USD_PER_GB_MONTH);
		expect(e.memoryUsd).toBe(0);
		expect(e.webhooksUsd).toBe(0);
		expect(e.totalUsd).toBe(STORAGE_USD_PER_GB_MONTH);
	});
});
