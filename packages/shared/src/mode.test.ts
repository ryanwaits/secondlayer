import { afterEach, describe, expect, test } from "bun:test";
import { getInstanceMode, isOssMode, isPlatformMode } from "./mode.ts";

const original = process.env.INSTANCE_MODE;

afterEach(() => {
	if (original === undefined) delete process.env.INSTANCE_MODE;
	else process.env.INSTANCE_MODE = original;
});

function withMode(value: string | undefined) {
	if (value === undefined) delete process.env.INSTANCE_MODE;
	else process.env.INSTANCE_MODE = value;
}

describe("getInstanceMode", () => {
	test("unset resolves to oss", () => {
		withMode(undefined);
		expect(getInstanceMode()).toBe("oss");
	});

	test("platform resolves to platform, case and whitespace insensitive", () => {
		withMode("  Platform ");
		expect(getInstanceMode()).toBe("platform");
		expect(isPlatformMode()).toBe(true);
	});

	test("oss resolves to oss", () => {
		withMode("oss");
		expect(getInstanceMode()).toBe("oss");
		expect(isOssMode()).toBe(true);
	});

	test.each(["archive", "ARCHIVE", "hosted", ""])(
		"unknown value %p resolves to oss",
		(value) => {
			withMode(value);
			expect(getInstanceMode()).toBe("oss");
			expect(isPlatformMode()).toBe(false);
		},
	);
});
