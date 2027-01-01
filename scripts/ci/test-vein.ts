import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

const ROOT = resolve(import.meta.dir, "../..");

function resolveVeinBinary(): string | null {
	const explicit = process.env.VEIN_BIN;
	if (explicit && existsSync(explicit)) return explicit;
	const onPath = Bun.which("vein");
	if (onPath) return onPath;
	const localBin = join(homedir(), ".local", "bin", "vein");
	if (existsSync(localBin)) return localBin;
	return null;
}

async function waitForReadyUrl(
	stdout: ReadableStream<Uint8Array>,
	timeoutMs: number,
): Promise<string> {
	const reader = stdout.getReader();
	const decoder = new TextDecoder();
	let buf = "";
	const deadline = Date.now() + timeoutMs;
	try {
		while (true) {
			const remaining = deadline - Date.now();
			if (remaining <= 0) {
				throw new Error(`Timed out waiting for vein READY (${timeoutMs}ms)`);
			}
			const next = await Promise.race([
				reader.read(),
				new Promise<never>((_, reject) =>
					setTimeout(
						() =>
							reject(
								new Error(`Timed out waiting for vein READY (${timeoutMs}ms)`),
							),
						remaining,
					),
				),
			]);
			if (next.done) {
				throw new Error("vein exited before emitting READY URL");
			}
			buf += decoder.decode(next.value, { stream: true });
			const match = buf.match(/^READY\s+(postgresql:\/\/\S+)/m);
			if (match?.[1]) return match[1];
		}
	} finally {
		reader.releaseLock();
	}
}

async function main(): Promise<number> {
	const veinBin = resolveVeinBinary();
	if (!veinBin) {
		console.error(
			"vein binary not found. Install: curl -fsSL https://raw.githubusercontent.com/ryanwaits/vein/main/scripts/install.sh | sh",
		);
		return 1;
	}

	const server = Bun.spawn(
		[veinBin, "serve", "--memory", "--port", "0", "--quiet"],
		{
			cwd: ROOT,
			stdin: "ignore",
			stdout: "pipe",
			stderr: "inherit",
		},
	);

	const shutdown = () => {
		try {
			server.kill("SIGTERM");
		} catch {}
	};
	process.on("SIGINT", shutdown);
	process.on("SIGTERM", shutdown);

	try {
		const url = await waitForReadyUrl(server.stdout, 5000);
		const env = { ...process.env, DATABASE_URL: url, VEIN: "1" };

		const migrate = Bun.spawn(
			["bun", "run", "packages/shared/src/db/migrate.ts"],
			{
				cwd: ROOT,
				env,
				stdin: "ignore",
				stdout: "inherit",
				stderr: "inherit",
			},
		);
		const migrateCode = await migrate.exited;
		if (migrateCode !== 0) return migrateCode;

		const runner = Bun.spawn(
			[
				"bun",
				"--no-env-file",
				"scripts/ci/test-packages.ts",
				...process.argv.slice(2),
			],
			{
				cwd: ROOT,
				env,
				stdin: "ignore",
				stdout: "inherit",
				stderr: "inherit",
			},
		);
		return await runner.exited;
	} finally {
		shutdown();
		await server.exited.catch(() => {});
	}
}

if (import.meta.main) process.exit(await main());
