import { afterEach, describe, expect, test } from "bun:test";
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	detectPackageManager,
	ensureScaffoldPackageJson,
	readCliSubgraphsDependency,
	subgraphsDir,
} from "./subgraphs.ts";

const dirs: string[] = [];

function projectWith(lockfile?: string): string {
	const dir = mkdtempSync(join(tmpdir(), "sl-pm-"));
	dirs.push(dir);
	if (lockfile) writeFileSync(join(dir, lockfile), "");
	return dir;
}

afterEach(() => {
	for (const dir of dirs.splice(0))
		rmSync(dir, { recursive: true, force: true });
});

describe("detectPackageManager", () => {
	test("reads the lockfile", () => {
		expect(detectPackageManager(projectWith("pnpm-lock.yaml"), true)).toBe(
			"pnpm",
		);
		expect(detectPackageManager(projectWith("package-lock.json"), true)).toBe(
			"npm",
		);
		expect(detectPackageManager(projectWith("bun.lock"), false)).toBe("bun");
	});

	test("without a lockfile follows the runtime", () => {
		expect(detectPackageManager(projectWith(), true)).toBe("bun");
		expect(detectPackageManager(projectWith(), false)).toBe("npm");
	});
});

describe("subgraphsDir", () => {
	test("a project root gets a subgraphs folder", () => {
		expect(subgraphsDir("/repo")).toBe("/repo/subgraphs");
	});

	test("running inside subgraphs/ writes there, not to subgraphs/subgraphs", () => {
		expect(subgraphsDir("/repo/subgraphs")).toBe("/repo/subgraphs");
	});
});

describe("ensureScaffoldPackageJson", () => {
	test("omits package.json when inside an existing project", () => {
		const root = projectWith();
		writeFileSync(join(root, "package.json"), JSON.stringify({ name: "app" }));
		const nested = join(root, "subgraphs");
		mkdirSync(nested, { recursive: true });

		expect(ensureScaffoldPackageJson(nested)).toBe("existing");
		expect(existsSync(join(nested, "package.json"))).toBe(false);
	});

	test("creates package.json with the workspace @secondlayer/subgraphs version outside a project", () => {
		const standalone = projectWith();
		expect(ensureScaffoldPackageJson(standalone)).toBe("created");
		const pkg = JSON.parse(
			readFileSync(join(standalone, "package.json"), "utf8"),
		) as { dependencies?: Record<string, string> };
		const version = readCliSubgraphsDependency();
		expect(version).not.toBe("^8.8.1");
		expect(version).not.toBe("^1.3.2");
		expect(pkg.dependencies?.["@secondlayer/subgraphs"]).toBe(version);
	});
});
