import { expect, test } from "bun:test";
import { type Roles, alpha, brand } from "../docs/brand";

const ROLE_KEYS = Object.keys(brand.light) as (keyof Roles)[];

const lower = (roles: Record<string, string>) =>
	Object.fromEntries(
		Object.entries(roles).map(([key, hex]) => [key, hex.toLowerCase()]),
	);

function parseCssVars(block: string): Record<string, string> {
	const vars: Record<string, string> = {};
	for (const match of block.matchAll(/--([a-z0-9-]+)\s*:\s*([^;]+);/gi)) {
		const name = match[1];
		const value = match[2];
		if (name && value) vars[name] = value.trim();
	}
	return vars;
}

function resolveVars(
	block: Record<string, string>,
	fallback: Record<string, string>,
): Record<string, string> {
	const resolve = (name: string, depth = 0): string => {
		if (depth > 8) throw new Error(`cyclic CSS var --${name}`);
		const raw = block[name] ?? fallback[name];
		if (!raw) throw new Error(`missing CSS var --${name}`);
		const ref = /^var\(--([a-z0-9-]+)\)$/i.exec(raw);
		return ref?.[1] ? resolve(ref[1], depth + 1) : raw.toLowerCase();
	};
	return Object.fromEntries(ROLE_KEYS.map((key) => [key, resolve(key)]));
}

function extractRootBlock(css: string, startIndex = 0): string {
	const idx = css.indexOf(":root {", startIndex);
	if (idx === -1) throw new Error("missing :root block in globals.css");
	const open = css.indexOf("{", idx);
	const close = css.indexOf("}", open);
	return css.slice(open + 1, close);
}

test("brand roles match apps/web/src/app/globals.css in both themes", async () => {
	const css = await Bun.file(
		new URL("../../web/src/app/globals.css", import.meta.url),
	).text();
	const lightRaw = parseCssVars(extractRootBlock(css, 0));
	const darkMedia = css.indexOf("@media (prefers-color-scheme: dark)");
	if (darkMedia === -1) throw new Error("missing dark media query");
	const darkRaw = parseCssVars(extractRootBlock(css, darkMedia));

	expect(lower(brand.light)).toEqual(resolveVars(lightRaw, lightRaw));
	expect(lower(brand.dark)).toEqual(resolveVars(darkRaw, lightRaw));
});

test("alpha renders a hex color as rgba", () => {
	expect(alpha("#111111", 0.74)).toBe("rgba(17, 17, 17, 0.74)");
});
