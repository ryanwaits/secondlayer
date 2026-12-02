import { describe, expect, test } from "bun:test";
import { pathTemplate, requestPathTemplate } from "./request-log.ts";

const template = (path: string) =>
	requestPathTemplate(new URL(`https://api.test${path}`));

describe("requestPathTemplate", () => {
	test("tags index and streams event reads with a known event type", () => {
		expect(template("/v1/index/events?event_type=map_set")).toBe(
			"/v1/index/events?event_type=map_set",
		);
		expect(template("/v1/index/events?types=ft_transfer")).toBe(
			"/v1/index/events?event_type=ft_transfer",
		);
		expect(template("/v1/streams/events?types=var_set,map_delete")).toBe(
			"/v1/streams/events?event_type=map_delete,var_set",
		);
	});

	test("omits unknown or mixed event types", () => {
		expect(template("/v1/index/events?event_type=SP123.secret")).toBe(
			"/v1/index/events",
		);
		expect(template("/v1/streams/events?types=map_set,bogus")).toBe(
			"/v1/streams/events",
		);
	});

	test("leaves events without a type and other routes untouched", () => {
		expect(template("/v1/index/events")).toBe("/v1/index/events");
		expect(template("/v1/index/state-writes?event_type=map_set")).toBe(
			"/v1/index/state-writes",
		);
		expect(template("/v1/index/blocks/123")).toBe(
			pathTemplate("/v1/index/blocks/123"),
		);
	});
});
