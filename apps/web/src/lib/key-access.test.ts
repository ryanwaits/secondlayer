import { describe, expect, test } from "bun:test";
import {
	keyCapLabel,
	keyScopeLabel,
	keyScopeOf,
	parseKeyCap,
} from "./key-access";

describe("keyScopeOf", () => {
	test("a key the API sent without scopes is an admin key", () => {
		expect(keyScopeOf(undefined)).toBe("admin");
	});

	test("each preset reads back as itself", () => {
		expect(keyScopeOf(["read", "write", "keys"])).toBe("admin");
		expect(keyScopeOf(["read", "write"])).toBe("builder");
		expect(keyScopeOf(["read"])).toBe("read-only");
		expect(keyScopeLabel(["read"])).toBe("Read-only");
	});
});

describe("parseKeyCap", () => {
	test("an empty box means no cap", () => {
		expect(parseKeyCap("  ")).toEqual({ ok: true, cents: null });
	});

	test("dollars become cents", () => {
		expect(parseKeyCap("25")).toEqual({ ok: true, cents: 2500 });
		expect(parseKeyCap("$1.5")).toEqual({ ok: true, cents: 150 });
	});

	test("zero and words are refused", () => {
		expect(parseKeyCap("0").ok).toBe(false);
		expect(parseKeyCap("ten").ok).toBe(false);
		expect(parseKeyCap("1.234").ok).toBe(false);
	});
});

describe("keyCapLabel", () => {
	test("reads as a monthly amount", () => {
		expect(keyCapLabel(null)).toBe("No cap");
		expect(keyCapLabel(2500)).toBe("$25 a month");
		expect(keyCapLabel(150)).toBe("$1.50 a month");
	});
});

describe("claimableKey", () => {
	test("keeps only a key-shaped value", async () => {
		const { claimableKey } = await import("./code/docs-key-store");
		expect(claimableKey("sk-sl_abc")).toBe("sk-sl_abc");
		expect(claimableKey(null)).toBeNull();
		expect(claimableKey("ss-sl_session")).toBeNull();
	});
});
