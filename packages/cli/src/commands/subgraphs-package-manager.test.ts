import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { detectPackageManager } from "./subgraphs.ts";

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
