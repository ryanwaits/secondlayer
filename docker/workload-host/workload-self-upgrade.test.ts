import { afterEach, describe, expect, it } from "bun:test";
import {
	chmodSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const SCRIPT = resolve(import.meta.dir, "workload-self-upgrade.sh");

const STUB_EGRESS = `#!/usr/bin/env bash
printf '%s %s\\n' "$APP_SERVER_IP" "\${APP_SERVER_IPV6:-none}" >> "$EGRESS_LOG"
exit "\${FAKE_EGRESS_EXIT:-0}"
`;

const FAKE_CURL = `#!/bin/bash
printf '{"status":"ok","image_sha":"%s"}\\n' "$FAKE_IMAGE_SHA"
`;

const FAKE_GETENT = `#!/bin/bash
echo "$*" >> "$GETENT_LOG"
case "$1" in
	ahostsv4) echo "65.21.135.94    STREAM $2" ;;
	ahostsv6) echo "::ffff:65.21.135.94 STREAM $2" ;;
esac
`;

const FAKE_FLOCK = `#!/bin/bash
exit 0
`;

const tempDirs: string[] = [];

afterEach(() => {
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop();
		if (dir) rmSync(dir, { recursive: true, force: true });
	}
});

function writeExecutable(path: string, content: string) {
	writeFileSync(path, content);
	chmodSync(path, 0o755);
}

function setup() {
	const root = mkdtempSync(join(tmpdir(), "workload-self-upgrade-"));
	tempDirs.push(root);
	const checkout = join(root, "checkout");
	const bin = join(root, "bin");
	const state = join(root, "state");
	mkdirSync(join(checkout, "docker/workload-host"), { recursive: true });
	mkdirSync(bin);
	writeExecutable(
		join(checkout, "docker/workload-host/docker-user-egress.sh"),
		STUB_EGRESS,
	);
	const git = (...args: string[]) =>
		Bun.spawnSync(["git", "-C", checkout, ...args], {
			stdout: "pipe",
			stderr: "pipe",
		})
			.stdout.toString()
			.trim();
	git("init", "--quiet");
	git("add", ".");
	git(
		"-c",
		"user.name=test",
		"-c",
		"user.email=test@example.com",
		"commit",
		"--quiet",
		"-m",
		"init",
	);
	const head = git("rev-parse", "HEAD");

	writeExecutable(join(bin, "curl"), FAKE_CURL);
	writeExecutable(join(bin, "getent"), FAKE_GETENT);
	writeExecutable(join(bin, "flock"), FAKE_FLOCK);
	const envFile = join(root, "workload.env");
	writeFileSync(envFile, "APP_SERVER_URL=https://api.example.test\n");

	const egressLog = join(root, "egress.log");
	const getentLog = join(root, "getent.log");
	const run = (extraEnv: Record<string, string> = {}) => {
		const proc = Bun.spawnSync(["bash", SCRIPT], {
			env: {
				PATH: `${bin}:${process.env.PATH}`,
				HOME: root,
				WORKLOAD_CHECKOUT_DIR: checkout,
				WORKLOAD_STATE_DIR: state,
				WORKLOAD_UPGRADE_LOCK: join(root, "upgrade.lock"),
				WORKLOAD_ENV_FILE: envFile,
				FAKE_IMAGE_SHA: head,
				EGRESS_LOG: egressLog,
				GETENT_LOG: getentLog,
				...extraEnv,
			},
			stdout: "pipe",
			stderr: "pipe",
		});
		return {
			code: proc.exitCode,
			output: proc.stdout.toString() + proc.stderr.toString(),
		};
	};
	const lines = (path: string) =>
		existsSync(path)
			? readFileSync(path, "utf8").trim().split("\n").filter(Boolean)
			: [];
	const hashFile = join(state, "egress_applied_sha256");

	return {
		run,
		egressRuns: () => lines(egressLog),
		getentCalls: () => lines(getentLog),
		hashFile,
	};
}

describe("workload-self-upgrade egress convergence", () => {
	it("applies egress rules with the IP resolved from APP_SERVER_URL when no hash is recorded", () => {
		const t = setup();
		const result = t.run();
		expect(result.code).toBe(0);
		expect(t.egressRuns()).toEqual(["65.21.135.94 none"]);
		expect(t.getentCalls()).toEqual([
			"ahostsv4 api.example.test",
			"ahostsv6 api.example.test",
		]);
		expect(readFileSync(t.hashFile, "utf8").trim()).toMatch(/^[0-9a-f]{64}$/);
	});

	it("does not re-apply egress rules whose hash is already recorded", () => {
		const t = setup();
		expect(t.run().code).toBe(0);
		expect(t.run().code).toBe(0);
		expect(t.egressRuns()).toHaveLength(1);
	});

	it("fails the run and leaves the hash unrecorded when the egress script fails", () => {
		const t = setup();
		const result = t.run({ FAKE_EGRESS_EXIT: "1" });
		expect(result.code).not.toBe(0);
		expect(result.output).toContain("egress rules NOT converged");
		expect(existsSync(t.hashFile)).toBe(false);

		expect(t.run().code).toBe(0);
		expect(t.egressRuns()).toHaveLength(2);
		expect(existsSync(t.hashFile)).toBe(true);
	});

	it("prefers APP_SERVER_IP and APP_SERVER_IPV6 from the environment over resolution", () => {
		const t = setup();
		const result = t.run({
			APP_SERVER_IP: "203.0.113.7/32",
			APP_SERVER_IPV6: "2001:db8::7",
		});
		expect(result.code).toBe(0);
		expect(t.egressRuns()).toEqual(["203.0.113.7/32 2001:db8::7"]);
		expect(t.getentCalls()).toEqual([]);
	});
});
