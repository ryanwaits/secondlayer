import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readLatestAudit } from "./publish-status.ts";

const dirs: string[] = [];

function reportDir(files: Record<string, string>): string {
	const dir = mkdtempSync(join(tmpdir(), "audits-"));
	dirs.push(dir);
	for (const [name, body] of Object.entries(files)) {
		writeFileSync(join(dir, name), body);
	}
	return dir;
}

afterEach(() => {
	delete process.env.CANONICAL_AUDIT_REPORT_DIR;
	for (const dir of dirs.splice(0))
		rmSync(dir, { recursive: true, force: true });
});

describe("readLatestAudit", () => {
	test("an unreadable newest report counts as a failed audit at the report's time", async () => {
		process.env.CANONICAL_AUDIT_REPORT_DIR = reportDir({
			"canonical-audit-20261210T064501Z.json": JSON.stringify({
				continuity: { complete: true },
				generated_at: "2026-12-10T06:59:00.000Z",
			}),
			"canonical-audit-20261211T064501Z.json": "\n",
		});
		expect(await readLatestAudit()).toEqual({
			complete: false,
			checkedAt: "2026-12-11T06:45:01Z",
		});
	});

	test("a passing newest report is complete at its generated_at", async () => {
		process.env.CANONICAL_AUDIT_REPORT_DIR = reportDir({
			"canonical-audit-20261211T064501Z.json": "\n",
			"canonical-audit-20261212T065839Z.json": JSON.stringify({
				continuity: { complete: true },
				generated_at: "2026-12-12T06:58:39.000Z",
			}),
		});
		expect(await readLatestAudit()).toEqual({
			complete: true,
			checkedAt: "2026-12-12T06:58:39.000Z",
		});
	});

	test("no report directory reports no audit", async () => {
		process.env.CANONICAL_AUDIT_REPORT_DIR = join(
			tmpdir(),
			"audits-missing-dir",
		);
		expect(await readLatestAudit()).toBeNull();
	});
});
