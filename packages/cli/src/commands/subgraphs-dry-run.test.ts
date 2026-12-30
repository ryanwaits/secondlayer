import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	SHARED_CROSS_BLOCK_READ_WARNING,
	TIP_FIRST_NON_REPLAYABLE_MESSAGE,
	buildTypecheckArgs,
	evaluateDryRunGates,
	findNearestTsconfig,
} from "./subgraphs.ts";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
	const dir = mkdtempSync(join(tmpdir(), prefix));
	tempDirs.push(dir);
	return dir;
}

afterEach(() => {
	for (const dir of tempDirs.splice(0)) {
		rmSync(dir, { recursive: true, force: true });
	}
});

const PURE_INSERT_SOURCE = `
import { defineSubgraph } from "@secondlayer/subgraphs";
export default defineSubgraph({
	name: "pure-insert",
	sources: { transfer: { type: "ft_transfer", assetIdentifier: "SP1.t::t" } },
	schema: { transfers: { columns: { amount: { type: "uint" } } } },
	handlers: {
		transfer: (event, ctx) => {
			ctx.insert("transfers", { amount: event.amount });
		},
	},
});
`;

const FIND_ONE_SOURCE = `
import { defineSubgraph } from "@secondlayer/subgraphs";
export default defineSubgraph({
	name: "cross-block-read",
	sources: { transfer: { type: "ft_transfer", assetIdentifier: "SP1.t::t" } },
	schema: {
		balances: {
			columns: { holder: { type: "principal" }, amount: { type: "uint" } },
			uniqueKeys: [["holder"]],
		},
	},
	handlers: {
		transfer: async (event, ctx) => {
			const prev = await ctx.findOne("balances", { holder: event.recipient });
			ctx.upsert("balances", { holder: event.recipient }, { amount: (prev?.amount ?? 0n) + event.amount });
		},
	},
});
`;

const INCREMENT_SOURCE = `
import { defineSubgraph } from "@secondlayer/subgraphs";
export default defineSubgraph({
	name: "accumulator",
	sources: { transfer: { type: "ft_transfer", assetIdentifier: "SP1.t::t" } },
	schema: {
		balances: {
			columns: { holder: { type: "principal" }, amount: { type: "uint" } },
			uniqueKeys: [["holder"]],
		},
	},
	handlers: {
		transfer: (event, ctx) => {
			ctx.increment("balances", { holder: event.recipient }, { amount: event.amount });
		},
	},
});
`;

describe("buildTypecheckArgs / findNearestTsconfig", () => {
	test("walks upward to find tsconfig.json and uses -p instead of positional file", () => {
		const root = makeTempDir("sl-tsc-proj-");
		const subDir = join(root, "subgraphs");
		mkdirSync(subDir, { recursive: true });
		const tsconfigPath = join(root, "tsconfig.json");
		writeFileSync(tsconfigPath, "{}");
		const filePath = join(subDir, "my-index.ts");
		writeFileSync(filePath, "");

		expect(findNearestTsconfig(subDir)).toBe(tsconfigPath);
		expect(buildTypecheckArgs(filePath)).toEqual([
			"tsc",
			"--noEmit",
			"-p",
			tsconfigPath,
		]);
	});

	test("falls back to positional file when no tsconfig.json exists", () => {
		const root = makeTempDir("sl-tsc-bare-");
		const filePath = join(root, "orphan.ts");
		writeFileSync(filePath, "");

		expect(findNearestTsconfig(root)).toBeNull();
		expect(buildTypecheckArgs(filePath)).toEqual([
			"tsc",
			"--noEmit",
			"--allowJs",
			"--target",
			"es2022",
			filePath,
		]);
	});
});

describe("evaluateDryRunGates", () => {
	test("warns on ctx.findOne/ctx.findMany for hosted default shared tier", async () => {
		const res = await evaluateDryRunGates({
			source: FIND_ONE_SOURCE,
			handlerCode: FIND_ONE_SOURCE,
			hosted: true,
			dedicated: false,
		});
		expect(res.errors).toEqual([]);
		expect(res.warnings).toEqual([SHARED_CROSS_BLOCK_READ_WARNING]);
	});

	test("does not warn on ctx.findOne when --dedicated is passed or target is non-hosted", async () => {
		const dedicated = await evaluateDryRunGates({
			source: FIND_ONE_SOURCE,
			handlerCode: FIND_ONE_SOURCE,
			hosted: true,
			dedicated: true,
		});
		expect(dedicated.warnings).toEqual([]);
		expect(dedicated.errors).toEqual([]);

		const local = await evaluateDryRunGates({
			source: FIND_ONE_SOURCE,
			handlerCode: FIND_ONE_SOURCE,
			hosted: false,
			dedicated: false,
		});
		expect(local.warnings).toEqual([]);
		expect(local.errors).toEqual([]);
	});

	test("fails --tip-first dry-run with TIP_FIRST_NON_REPLAYABLE_HANDLER on findOne or increment", async () => {
		const findOne = await evaluateDryRunGates({
			source: FIND_ONE_SOURCE,
			handlerCode: FIND_ONE_SOURCE,
			tipFirst: true,
			hosted: true,
		});
		expect(findOne.errors).toEqual([TIP_FIRST_NON_REPLAYABLE_MESSAGE]);

		const inc = await evaluateDryRunGates({
			source: INCREMENT_SOURCE,
			handlerCode: INCREMENT_SOURCE,
			tipFirst: true,
			hosted: true,
		});
		expect(inc.errors).toEqual([TIP_FIRST_NON_REPLAYABLE_MESSAGE]);
		expect(inc.repairMode.mode).toBe("full_reindex");
	});

	test("passes --tip-first dry-run on pure insert handlers with range_safe repair mode", async () => {
		const res = await evaluateDryRunGates({
			source: PURE_INSERT_SOURCE,
			handlerCode: PURE_INSERT_SOURCE,
			tipFirst: true,
			hosted: true,
		});
		expect(res.errors).toEqual([]);
		expect(res.warnings).toEqual([]);
		expect(res.repairMode).toEqual({ mode: "range_safe", reasons: [] });
	});
});
