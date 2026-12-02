import { describe, expect, test } from "bun:test";
import { POST } from "./route";

const HOST = "www.secondlayer.tools";

function sameSitePost(): Request {
	return new Request(`https://${HOST}/api/insights/x/dismiss`, {
		method: "POST",
		headers: {
			host: HOST,
			origin: `https://${HOST}`,
			"sec-fetch-site": "same-origin",
			cookie: "sl_session=ss-sl_fixture",
			"content-type": "application/json",
		},
		body: "{}",
	});
}

describe("insight action route", () => {
	test("a malformed percent-encoded id is 400, not an uncaught URIError", async () => {
		const res = await POST(sameSitePost(), {
			params: Promise.resolve({ id: "%E0%A4%A", action: "dismiss" }),
		});
		expect(res.status).toBe(400);
	});
});
