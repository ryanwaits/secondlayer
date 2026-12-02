import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getConfigPath, loadConfig, setConfigValue } from "./config.ts";
import { getSessionPath, writeSession } from "./session.ts";

let savedHome: string | undefined;
let savedNetwork: string | undefined;
let tempHome: string;

beforeEach(() => {
	savedHome = process.env.HOME;
	savedNetwork = process.env.STACKS_NETWORK;
	Reflect.deleteProperty(process.env, "STACKS_NETWORK");
	tempHome = mkdtempSync(join(tmpdir(), "sl-persistence-"));
	process.env.HOME = tempHome;
});

afterEach(() => {
	if (savedHome === undefined) Reflect.deleteProperty(process.env, "HOME");
	else process.env.HOME = savedHome;
	if (savedNetwork === undefined)
		Reflect.deleteProperty(process.env, "STACKS_NETWORK");
	else process.env.STACKS_NETWORK = savedNetwork;
	rmSync(tempHome, { recursive: true, force: true });
});

function session(n: number) {
	return {
		token: `ss-sl_token_${n}`,
		email: "dev@example.com",
		accountId: "11111111-1111-4111-8111-111111111111",
		expiresAt: "2030-01-01T00:00:00.000Z",
	};
}

describe("config persistence", () => {
	it("concurrent writes leave one valid file and no temp files", async () => {
		const networks = ["local", "testnet", "mainnet"];
		await Promise.all(
			Array.from({ length: 20 }, (_, i) =>
				setConfigValue("network", networks[i % 3] as string),
			),
		);
		const stored = JSON.parse(readFileSync(getConfigPath(), "utf-8"));
		expect(networks).toContain(stored.network);
		expect(readdirSync(join(tempHome, ".secondlayer"))).toEqual([
			"config.json",
		]);
	});

	it("a rejected value leaves the stored file untouched", async () => {
		await setConfigValue("network", "testnet");
		const before = readFileSync(getConfigPath(), "utf-8");
		await expect(setConfigValue("network", "nowhere")).rejects.toThrow();
		expect(readFileSync(getConfigPath(), "utf-8")).toBe(before);
	});

	it("an environment override applies on read but never reaches the file", async () => {
		await setConfigValue("network", "testnet");
		process.env.STACKS_NETWORK = "mainnet";
		expect((await loadConfig()).network).toBe("mainnet");
		await setConfigValue("network", "local");
		Reflect.deleteProperty(process.env, "STACKS_NETWORK");
		expect((await loadConfig()).network).toBe("local");
	});
});

describe("session persistence", () => {
	it("concurrent writes in one process never collide on a shared temp file", async () => {
		await Promise.all(
			Array.from({ length: 20 }, (_, i) =>
				writeSession(session(i), "https://api.secondlayer.tools"),
			),
		);
		const stored = JSON.parse(readFileSync(getSessionPath(), "utf-8"));
		expect(Object.keys(stored.sessions)).toHaveLength(1);
		expect(readdirSync(join(tempHome, ".secondlayer"))).toEqual([
			"session.json",
		]);
	});
});
