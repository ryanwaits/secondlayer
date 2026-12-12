import { afterEach, describe, expect, test } from "bun:test";
import {
	getInstanceMode,
	isOssMode,
	isPlatformMode,
	isSharedSubgraphStack,
	isSubgraphAccountScoped,
} from "./mode.ts";

const original = process.env.INSTANCE_MODE;
const originalSharedSubgraph = process.env.SHARED_SUBGRAPH_STACK;

afterEach(() => {
	if (original === undefined) delete process.env.INSTANCE_MODE;
	else process.env.INSTANCE_MODE = original;
	if (originalSharedSubgraph === undefined)
		delete process.env.SHARED_SUBGRAPH_STACK;
	else process.env.SHARED_SUBGRAPH_STACK = originalSharedSubgraph;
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

describe("isSharedSubgraphStack & isSubgraphAccountScoped", () => {
	test("oss without shared subgraph stack is not account scoped", () => {
		withMode("oss");
		delete process.env.SHARED_SUBGRAPH_STACK;
		expect(isSharedSubgraphStack()).toBe(false);
		expect(isSubgraphAccountScoped()).toBe(false);
	});

	test("oss with SHARED_SUBGRAPH_STACK=true is account scoped", () => {
		withMode("oss");
		process.env.SHARED_SUBGRAPH_STACK = "true";
		expect(isSharedSubgraphStack()).toBe(true);
		expect(isSubgraphAccountScoped()).toBe(true);
	});

	test("platform without SHARED_SUBGRAPH_STACK is account scoped", () => {
		withMode("platform");
		delete process.env.SHARED_SUBGRAPH_STACK;
		expect(isSharedSubgraphStack()).toBe(false);
		expect(isSubgraphAccountScoped()).toBe(true);
	});

	test("SHARED_SUBGRAPH_STACK non-true values stay false", () => {
		withMode("oss");
		process.env.SHARED_SUBGRAPH_STACK = "1";
		expect(isSharedSubgraphStack()).toBe(false);
		expect(isSubgraphAccountScoped()).toBe(false);
	});
});
