import { describe, expect, test } from "bun:test";
import {
	PACKAGE_PAGES,
	SDK_PAGE,
	SDK_SURFACES,
} from "@/app/(www)/docs/sdk-reference/pages";
import {
	constantAnchor,
	constructorEntry,
	errorAnchor,
	helperAnchor,
	manifest,
	methodAnchor,
	packageTypes,
	surface,
	typeAnchor,
} from "@/app/(www)/docs/sdk-reference/reference";
import { tipTable } from "@/lib/code/tip-table";
import { buildTips, serialize } from "./docs-tips";

function sdkPageAnchors(): Set<string> {
	const anchors = new Set<string>();
	for (const { slug } of SDK_SURFACES) {
		const s = surface(slug);
		const ctor = constructorEntry(s);
		if (ctor) anchors.add(methodAnchor(ctor.id, slug));
		for (const m of s.methods) anchors.add(methodAnchor(m.id, slug));
		for (const t of s.types) anchors.add(typeAnchor(t.name, slug));
	}
	for (const h of manifest().helpers) anchors.add(helperAnchor(h.name));
	for (const e of manifest().errors) anchors.add(errorAnchor(e.name));
	return anchors;
}

function packagePageAnchors(pkg: (typeof PACKAGE_PAGES)[number]["key"]) {
	const groups = manifest(pkg).surfaces.map((s) => surface(s.slug, pkg));
	const anchors = new Set<string>();
	for (const g of groups) {
		for (const m of g.methods) anchors.add(methodAnchor(m.id));
		for (const c of g.constants ?? []) anchors.add(constantAnchor(c.name));
	}
	for (const t of packageTypes(groups)) anchors.add(typeAnchor(t.name));
	return anchors;
}

describe("docs tips", () => {
	test("every package symbol links to an anchor its reference page renders", () => {
		for (const page of PACKAGE_PAGES) {
			const anchors = packagePageAnchors(page.key);
			for (const [name, href] of Object.entries(manifest(page.key).symbols)) {
				const [route, anchor = ""] = href.split("#");
				expect({ name, route }).toEqual({ name, route: page.href });
				expect({ name, rendered: anchors.has(anchor) }).toEqual({
					name,
					rendered: true,
				});
			}
		}
	});

	test("every reference package contributes tips", () => {
		const { symbols } = buildTips();
		for (const page of PACKAGE_PAGES) {
			const names = Object.keys(manifest(page.key).symbols);
			const tipped = names.filter((n) => symbols[n]?.route === page.href);
			expect({ pkg: page.key, tipped: tipped.length > 0 }).toEqual({
				pkg: page.key,
				tipped: true,
			});
		}
	});

	test("every symbol tip lights an anchor the SDK page renders", () => {
		const anchors = sdkPageAnchors();
		for (const page of PACKAGE_PAGES)
			for (const a of packagePageAnchors(page.key)) anchors.add(a);
		for (const [name, tip] of Object.entries(buildTips().symbols)) {
			expect({ name, route: tip.route }).toEqual({ name, route: SDK_PAGE });
			expect({ name, rendered: anchors.has(tip.anchor) }).toEqual({
				name,
				rendered: true,
			});
		}
	});

	test("the committed tip table matches the reference", () => {
		expect(serialize(tipTable)).toBe(serialize(buildTips()));
	});
});
