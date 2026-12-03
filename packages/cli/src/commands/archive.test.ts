import { describe, expect, test } from "bun:test";
import type { LoadedArchive } from "@secondlayer/sdk";
import { Command } from "commander";
import { registerArchiveCommand, runLatest } from "./archive.ts";
import { registerVerifyCommand } from "./verify.ts";

const loadedFixture: LoadedArchive = {
	manifest: {
		coverage: { from_block: 0, to_block: 99 },
		partitions: [
			{
				dataset: "blocks",
				from_block: 0,
				to_block: 99,
				path: "blocks/0-99.parquet",
				row_count: 100,
				byte_size: 10,
				sha256: "a".repeat(64),
			},
		],
		published_at: "2026-01-01T00:00:00.000Z",
		digest: "abc123",
	},
	origin: "https://archive.secondlayer.tools/latest.json",
	root: "https://archive.secondlayer.tools",
	isRemote: true,
	signature: { verified: true },
};

describe("secondlayer archive", () => {
	test("registers verify, repair, bootstrap, latest", () => {
		const program = new Command();
		registerArchiveCommand(program);
		const archive = program.commands.find((c) => c.name() === "archive");
		expect(archive).toBeDefined();
		const names = (archive?.commands ?? []).map((c) => c.name());
		expect(names).toEqual(["verify", "repair", "bootstrap", "latest"]);
	});

	test("top-level verify still registers with the same option names", () => {
		const program = new Command();
		registerVerifyCommand(program);
		const verify = program.commands.find((c) => c.name() === "verify");
		expect(verify).toBeDefined();
		const optionNames = (verify?.options ?? []).map((o) => o.attributeName());
		expect(optionNames).toContain("against");
		expect(optionNames).toContain("quick");
		expect(optionNames).toContain("deep");
		expect(optionNames).toContain("json");
	});

	test("latest prints coverage, origin, and signature", async () => {
		await runLatest(
			{ json: true },
			{ archive: () => ({ latest: async () => loadedFixture }) },
		);
	});
});
