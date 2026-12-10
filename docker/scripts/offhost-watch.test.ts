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

const SCRIPT = resolve(import.meta.dir, "offhost-watch.sh");
const REPO_ROOT = resolve(import.meta.dir, "../..");

const FAKE_CURL = `#!/bin/bash
echo "call" >> "$CURL_LOG"
printf '%s' "\${FAKE_HTTP_CODE:-200}"
`;

const FAKE_SLACK_BUN = `#!/bin/bash
shift
msg=$(cat)
printf '%s\\t%s\\n' "$*" "$msg" >> "$SLACK_LOG"
`;

const tempDirs: string[] = [];

afterEach(() => {
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop();
		if (dir) rmSync(dir, { recursive: true, force: true });
	}
});

function createHarness() {
	const dir = mkdtempSync(join(tmpdir(), "offhost-watch-"));
	tempDirs.push(dir);
	const binDir = join(dir, "bin");
	const stateFile = join(dir, "offhost.state");
	const slackLog = join(dir, "slack.log");
	const curlLog = join(dir, "curl.log");
	const slackGate = join(dir, "slack-gate.ts");
	const fakeBun = join(dir, "fake-bun");

	mkdirSync(binDir);
	writeFileSync(join(binDir, "curl"), FAKE_CURL);
	chmodSync(join(binDir, "curl"), 0o755);
	writeFileSync(fakeBun, FAKE_SLACK_BUN);
	chmodSync(fakeBun, 0o755);
	writeFileSync(slackGate, "");

	const run = (httpCode = "200") => {
		const proc = Bun.spawnSync(["bash", SCRIPT], {
			env: {
				PATH: `${binDir}:${process.env.PATH ?? ""}`,
				HOME: dir,
				REPO_ROOT,
				OFFHOST_RETRY_DELAY: "0",
				OFFHOST_STATE_FILE: stateFile,
				OFFHOST_HOST_LABEL: "watch-test",
				SLACK_WEBHOOK_URL: "https://hooks.slack.test/services/T/B/X",
				BUN_BIN: fakeBun,
				SLACK_GATE: slackGate,
				SLACK_LOG: slackLog,
				CURL_LOG: curlLog,
				FAKE_HTTP_CODE: httpCode,
			},
		});
		return proc.exitCode;
	};

	const lines = (file: string) =>
		existsSync(file)
			? readFileSync(file, "utf8").split("\n").filter(Boolean)
			: [];

	const slackPosts = () =>
		lines(slackLog).map((line) => {
			const tab = line.indexOf("\t");
			return { flags: line.slice(0, tab), message: line.slice(tab + 1) };
		});

	return { stateFile, run, slackPosts, curlCalls: () => lines(curlLog).length };
}

describe("offhost-watch.sh", () => {
	it("healthy run posts nothing and exits 0", () => {
		const h = createHarness();
		expect(h.run("200")).toBe(0);
		expect(h.slackPosts()).toEqual([]);
		expect(existsSync(h.stateFile)).toBe(false);
	});

	it("a single failed run posts nothing", () => {
		const h = createHarness();
		expect(h.run("503")).toBe(1);
		expect(h.slackPosts()).toEqual([]);
	});

	it("two failed runs in a row post one forced page naming the host and HTTP code", () => {
		const h = createHarness();
		h.run("503");
		expect(h.run("503")).toBe(1);
		const posts = h.slackPosts();
		expect(posts).toHaveLength(1);
		expect(posts[0]?.flags).toBe("--force");
		expect(posts[0]?.message).toContain("watch-test");
		expect(posts[0]?.message).toContain("HTTP 503");
	});

	it("a standing failure re-pages every six runs, not every run", () => {
		const h = createHarness();
		const pagedRuns: number[] = [];
		let seen = 0;
		for (let run = 1; run <= 8; run++) {
			h.run("503");
			const total = h.slackPosts().length;
			if (total > seen) pagedRuns.push(run);
			seen = total;
		}
		expect(pagedRuns).toEqual([2, 8]);
	});

	it("recovery after a page posts one recovery message and clears state", () => {
		const h = createHarness();
		h.run("503");
		h.run("503");
		expect(h.run("200")).toBe(0);
		const posts = h.slackPosts();
		expect(posts).toHaveLength(2);
		expect(posts[1]?.flags).toBe("--recovery");
		expect(posts[1]?.message).toContain("reachable again");
		expect(existsSync(h.stateFile)).toBe(false);
	});

	it("recovery without a page posts nothing", () => {
		const h = createHarness();
		h.run("503");
		expect(h.run("200")).toBe(0);
		expect(h.slackPosts()).toEqual([]);
		expect(existsSync(h.stateFile)).toBe(false);
	});

	it("an unreachable endpoint is retried three times per run while a 503 is not retried", () => {
		const h = createHarness();
		h.run("000");
		expect(h.curlCalls()).toBe(3);
		const h2 = createHarness();
		h2.run("503");
		expect(h2.curlCalls()).toBe(1);
	});
});
