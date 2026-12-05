import { expect, test } from "bun:test";
import { ROUTES } from "@/app/sitemap";
import { ORGANIZATION } from "./structured-data";

test("Organization contactPoint names a support channel on a live page", () => {
	const { contactPoint } = ORGANIZATION;
	expect(contactPoint["@type"]).toBe("ContactPoint");
	expect(contactPoint.contactType).toBe("customer support");
	const path = new URL(contactPoint.url).pathname;
	expect(ROUTES as readonly string[]).toContain(path);
});
