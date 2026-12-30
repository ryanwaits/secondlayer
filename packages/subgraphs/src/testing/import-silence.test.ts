import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const PKG_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const HAS_DIST = existsSync(join(PKG_ROOT, "dist/testing/index.js"));

describe.skipIf(!HAS_DIST)(
	"@secondlayer/subgraphs/testing import silence",
	() => {
		test("importing dist/testing/index.js under NODE_ENV=test without DATABASE_URL emits 0 bytes", async () => {
			const env: Record<string, string> = {};
			for (const [k, v] of Object.entries(process.env)) {
				if (
					v === undefined ||
					k === "DATABASE_URL" ||
					k === "SOURCE_DATABASE_URL" ||
					k === "TARGET_DATABASE_URL"
				) {
					continue;
				}
				env[k] = v;
			}
			env.NODE_ENV = "test";

			const proc = Bun.spawn(
				[process.execPath, "-e", 'import "./dist/testing/index.js"'],
				{
					cwd: PKG_ROOT,
					env,
					stdout: "pipe",
					stderr: "pipe",
				},
			);
			const [stdout, stderr, exitCode] = await Promise.all([
				new Response(proc.stdout).text(),
				new Response(proc.stderr).text(),
				proc.exited,
			]);
			expect(exitCode).toBe(0);
			expect(stdout).toBe("");
			expect(stderr).toBe("");
		});
	},
);
