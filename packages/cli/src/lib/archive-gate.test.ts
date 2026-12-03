import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createGatedFetcher } from "./archive-gate.ts";

const ENV_KEYS = [
	"HOME",
	"SL_CREDITS_API_URL",
	"SECONDLAYER_API_KEY",
	"SL_API_KEY",
	"INSTANCE_TOKEN",
] as const;

describe("the archive fetch request", () => {
	const saved: Record<string, string | undefined> = {};
	let home: string;
	let server: ReturnType<typeof Bun.serve>;
	let seen: Array<string | null>;
	let rejectBearer: boolean;

	beforeEach(async () => {
		for (const key of ENV_KEYS) saved[key] = process.env[key];
		home = await mkdtemp(join(tmpdir(), "sl-archive-gate-"));
		seen = [];
		rejectBearer = false;
		server = Bun.serve({
			port: 0,
			async fetch(req) {
				const auth = req.headers.get("authorization");
				seen.push(auth);
				if (auth && rejectBearer) {
					return Response.json({ error: "Unauthorized" }, { status: 401 });
				}
				const body = (await req.json()) as { paths: string[] };
				return Response.json({
					urls: body.paths.map((path) => ({
						path,
						url: `https://r2.example/${path}`,
						expires_at: new Date(Date.now() + 900_000).toISOString(),
					})),
				});
			},
		});
		process.env.HOME = home;
		process.env.SL_CREDITS_API_URL = `http://127.0.0.1:${server.port}`;
		for (const key of ["SECONDLAYER_API_KEY", "SL_API_KEY", "INSTANCE_TOKEN"]) {
			delete process.env[key];
		}
	});

	afterEach(async () => {
		server.stop(true);
		await rm(home, { recursive: true, force: true });
		for (const key of ENV_KEYS) {
			if (saved[key] === undefined) delete process.env[key];
			else process.env[key] = saved[key];
		}
	});

	test("with no login or key it sends no credential and gets URLs", async () => {
		const gate = createGatedFetcher(
			["blocks/0-9-0000000000000001.parquet"],
			"bootstrap",
		);
		expect(await gate.getUrl("blocks/0-9-0000000000000001.parquet")).toBe(
			"https://r2.example/blocks/0-9-0000000000000001.parquet",
		);
		expect(seen).toEqual([null]);
	});

	test("an account key is sent when present", async () => {
		process.env.SECONDLAYER_API_KEY = "sk-sl_testkey";
		const gate = createGatedFetcher(
			["blocks/0-9-0000000000000001.parquet"],
			"bootstrap",
		);
		await gate.getUrl("blocks/0-9-0000000000000001.parquet");
		expect(seen).toEqual(["Bearer sk-sl_testkey"]);
	});

	test("a rejected credential falls back to an anonymous request", async () => {
		process.env.SECONDLAYER_API_KEY = "sk-sl_stalekey";
		rejectBearer = true;
		const gate = createGatedFetcher(
			["blocks/0-9-0000000000000001.parquet"],
			"bootstrap",
		);
		await gate.getUrl("blocks/0-9-0000000000000001.parquet");
		expect(seen).toEqual(["Bearer sk-sl_stalekey", null]);
	});
});
