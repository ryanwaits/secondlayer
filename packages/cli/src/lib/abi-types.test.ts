import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { AbiContract } from "@secondlayer/stacks/clarity";
import { ABI_TYPES_FILE, renderAbiTypes, writeAbiTypes } from "./abi-types.ts";

const VAULT = "SP1A27KFY4XERQCCRCARCYD1CC5N7M6688BSYADJ7.v0-vault-sbtc";
const POOL = "SP102V8P0F7JX67ARQ77WEA3D3CFB5XW39REDT0AM.amm-vault-v2-01";

const vaultAbi: AbiContract = {
	functions: [
		{
			name: "deposit",
			access: "public",
			args: [{ name: "amount", type: "uint128" }],
			outputs: { response: { ok: "uint128", error: "uint128" } },
		},
	],
	maps: [{ name: "authorized-contracts", key: "principal", value: "bool" }],
	variables: [{ name: "assets", type: "uint128", access: "variable" }],
};
const poolAbi: AbiContract = {
	functions: [],
	maps: [{ name: "reserve", key: "principal", value: "uint128" }],
	variables: [],
};

const dirs: string[] = [];
async function tempDir(): Promise<string> {
	const dir = await mkdtemp(join(tmpdir(), "sl-abi-types-"));
	dirs.push(dir);
	return dir;
}
afterEach(async () => {
	await Promise.all(dirs.splice(0).map((d) => rm(d, { recursive: true })));
});

describe("renderAbiTypes", () => {
	test("registers each contract's abi under its contract id", () => {
		const out = renderAbiTypes(null, { [VAULT]: vaultAbi });
		expect(out).toContain('declare module "@secondlayer/subgraphs"');
		expect(out).toContain(`\t\t"${VAULT}": ${JSON.stringify(vaultAbi)};`);
	});

	test("keeps contracts another subgraph in the folder registered", () => {
		const first = renderAbiTypes(null, { [VAULT]: vaultAbi });
		const merged = renderAbiTypes(first, { [POOL]: poolAbi });
		expect(merged).toContain(`"${VAULT}"`);
		expect(merged).toContain(`"${POOL}"`);
	});

	test("orders contracts by id so output does not depend on fetch order", () => {
		const a = renderAbiTypes(null, { [VAULT]: vaultAbi, [POOL]: poolAbi });
		const b = renderAbiTypes(null, { [POOL]: poolAbi, [VAULT]: vaultAbi });
		expect(a).toBe(b);
		expect(a.indexOf(POOL)).toBeLessThan(a.indexOf(VAULT));
	});

	test("re-rendering its own output with the same abis changes nothing", () => {
		const once = renderAbiTypes(null, { [VAULT]: vaultAbi });
		expect(renderAbiTypes(once, { [VAULT]: vaultAbi })).toBe(once);
	});
});

describe("writeAbiTypes", () => {
	test("writes the types file next to the subgraph", async () => {
		const dir = await tempDir();
		const path = await writeAbiTypes(join(dir, "vault.ts"), {
			[VAULT]: vaultAbi,
		});
		expect(path).toBe(join(dir, ABI_TYPES_FILE));
	});

	test("leaves an up-to-date file untouched", async () => {
		const dir = await tempDir();
		const subgraph = join(dir, "vault.ts");
		await writeAbiTypes(subgraph, { [VAULT]: vaultAbi });
		const before = (await stat(join(dir, ABI_TYPES_FILE))).mtimeMs;
		await Bun.sleep(20);
		expect(await writeAbiTypes(subgraph, { [VAULT]: vaultAbi })).toBeNull();
		expect((await stat(join(dir, ABI_TYPES_FILE))).mtimeMs).toBe(before);
	});

	test("writes nothing when no source names one contract", async () => {
		const dir = await tempDir();
		expect(await writeAbiTypes(join(dir, "x.ts"), {})).toBeNull();
		expect(await Bun.file(join(dir, ABI_TYPES_FILE)).exists()).toBe(false);
	});
});

const SUBGRAPHS_ENTRY = resolve(
	import.meta.dir,
	"../../../subgraphs/src/index.ts",
);
const TSC = require.resolve("typescript/bin/tsc");
const TYPE_ROOTS = resolve(import.meta.dir, "../../../../node_modules/@types");

async function typecheck(dir: string): Promise<{ ok: boolean; out: string }> {
	await writeFile(
		join(dir, "tsconfig.json"),
		JSON.stringify({
			compilerOptions: {
				strict: true,
				noEmit: true,
				skipLibCheck: true,
				typeRoots: [TYPE_ROOTS],
				types: ["bun"],
				target: "ES2022",
				module: "ESNext",
				moduleResolution: "bundler",
				allowImportingTsExtensions: true,
				paths: { "@secondlayer/subgraphs": [SUBGRAPHS_ENTRY] },
			},
			include: ["*.ts"],
		}),
	);
	const proc = Bun.spawnSync([process.execPath, TSC, "-p", dir]);
	return {
		ok: proc.exitCode === 0,
		out: `${proc.stdout.toString()}${proc.stderr.toString()}`,
	};
}

const CAST_FREE_SUBGRAPH = `import { defineSubgraph } from "@secondlayer/subgraphs";
export default defineSubgraph({
	name: "zest-sbtc-vault",
	sources: { assets: { type: "var_set", contractId: "${VAULT}", varName: "assets" } },
	schema: { assets: { columns: { sats: { type: "uint" } } } },
	handlers: {
		assets: (event, ctx) => {
			ctx.insert("assets", { sats: event.value });
		},
	},
});
`;

describe("generated contract abis in the editor", () => {
	test("a var_set source types its value from the generated contract abis", async () => {
		const dir = await tempDir();
		const subgraph = join(dir, "vault.ts");
		await writeFile(subgraph, CAST_FREE_SUBGRAPH);
		await writeAbiTypes(subgraph, { [VAULT]: vaultAbi });
		const result = await typecheck(dir);
		expect(result.out).toBe("");
		expect(result.ok).toBe(true);
	}, 60_000);

	test("without the generated file the same subgraph does not type-check", async () => {
		const dir = await tempDir();
		await writeFile(join(dir, "vault.ts"), CAST_FREE_SUBGRAPH);
		const result = await typecheck(dir);
		expect(result.ok).toBe(false);
		expect(result.out).toContain("unknown");
	}, 60_000);
});
