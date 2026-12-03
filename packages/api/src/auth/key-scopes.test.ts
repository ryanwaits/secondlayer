import { describe, expect, test } from "bun:test";
import { requiredKeyScope } from "./key-scopes.ts";

describe("requiredKeyScope", () => {
	test("every safe method is a read", () => {
		expect(requiredKeyScope("GET", "/api/keys")).toBe("read");
		expect(requiredKeyScope("HEAD", "/api/webhooks")).toBe("read");
		expect(requiredKeyScope("OPTIONS", "/api/keys")).toBe("read");
	});

	test("changing keys needs the keys scope", () => {
		expect(requiredKeyScope("POST", "/api/keys")).toBe("keys");
		expect(requiredKeyScope("POST", "/api/keys/")).toBe("keys");
		expect(requiredKeyScope("DELETE", "/api/keys/id-1")).toBe("keys");
		expect(requiredKeyScope("POST", "/api/keys/id-1/rotate")).toBe("keys");
	});

	test("a path that only starts like keys is not key management", () => {
		expect(requiredKeyScope("POST", "/api/keysmith")).toBe("write");
	});

	test("an archive fetch spends credits, so it is a write", () => {
		expect(requiredKeyScope("POST", "/api/archive/fetch")).toBe("write");
		expect(requiredKeyScope("POST", "/api/archive/quote")).toBe("read");
	});

	test("any other change is a write", () => {
		expect(requiredKeyScope("POST", "/api/subgraphs")).toBe("write");
		expect(requiredKeyScope("DELETE", "/api/webhooks/wh-1")).toBe("write");
		expect(requiredKeyScope("PUT", "/api/billing/alerts")).toBe("write");
	});
});
