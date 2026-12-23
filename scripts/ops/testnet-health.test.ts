import { describe, expect, it } from "bun:test";
import {
	chmodSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const ROOT = resolve(import.meta.dir, "../..");
const SCRIPT = join(ROOT, "docker/scripts/testnet-health.sh");
const TESTNET_COMPOSE = join(ROOT, "docker/hosts/testnet/docker-compose.yml");

const DOCKER_STUB = `#!/bin/bash
case "$1" in
  ps)
    case "$*" in
      *"health=unhealthy"*)
        printf '%s' "\${STUB_UNHEALTHY_CIDS:-}"
        ;;
      *)
        printf '%s\\n' "\${STUB_DOCKER_CIDS:-cid1}"
        ;;
    esac
    ;;
  inspect)
    printf '%s\\n' "\${STUB_DOCKER_INSPECT:-}"
    ;;
esac
`;

const CURL_STUB = `#!/bin/bash
last=""
payload=""
while [ $# -gt 0 ]; do
  if [ "$1" = "-d" ]; then
    payload="$2"
    shift
  fi
  last="$1"
  shift
done
case "$last" in
  */health)
    printf '%s' "\${STUB_HEALTH_JSON:-{\\"lastBlockReceivedSecondsAgo\\":4,\\"lastSeenHeight\\":1234567}}"
    ;;
  */v2/info)
    printf '%s' "\${STUB_HIRO_JSON:-{\\"stacks_tip_height\\":1234567}}"
    ;;
  *slack.stub*)
    printf '%s\\n' "$payload" >> "$SLACK_LOG"
    ;;
esac
`;

const DF_STUB = `#!/bin/bash
printf 'Use%%\\n%s%%\\n' "\${STUB_DISK_PCENT:-40}"
`;

function run(env: Record<string, string> = {}) {
	const dir = mkdtempSync(join(tmpdir(), "testnet-health-"));
	try {
		const binDir = join(dir, "bin");
		const testnetDir = join(dir, "testnet");
		const stateFile = join(dir, "state");
		const slackLog = join(dir, "slack.log");

		mkdirSync(binDir, { recursive: true });
		mkdirSync(testnetDir, { recursive: true });
		writeFileSync(join(testnetDir, ".env"), "TESTNET_IMAGE_TAG=test\n");
		writeFileSync(slackLog, "");

		for (const [name, body] of [
			["docker", DOCKER_STUB],
			["curl", CURL_STUB],
			["df", DF_STUB],
		] as const) {
			const p = join(binDir, name);
			writeFileSync(p, body);
			chmodSync(p, 0o755);
		}

		const result = Bun.spawnSync(["bash", SCRIPT], {
			env: {
				PATH: `${binDir}:${process.env.PATH}`,
				TESTNET_DIR: testnetDir,
				TESTNET_HEALTH_STATE_FILE: stateFile,
				TESTNET_HEALTH_URL: "http://127.0.0.1:3701/health",
				TESTNET_HIRO_INFO_URL: "https://api.testnet.hiro.so/v2/info",
				SLACK_WEBHOOK_URL: "http://slack.stub/hook",
				SLACK_LOG: slackLog,
				BUN_BIN: "/nonexistent",
				...env,
			},
		});

		return {
			code: result.exitCode,
			stderr: result.stderr.toString(),
			state: readFileSync(stateFile, "utf8").trim(),
			slack: readFileSync(slackLog, "utf8").trim(),
		};
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

describe("testnet-health.sh", () => {
	it("alerts on restart loop even when /health is fresh", () => {
		const r = run({
			STUB_DOCKER_CIDS: "cid1\ncid2",
			STUB_DOCKER_INSPECT: [
				"/secondlayer-testnet-testnet-indexer-1 12 false",
				"/secondlayer-testnet-testnet-decoder-1 0 false",
			].join("\n"),
		});
		expect(r.code).toBe(0);
		expect(r.state).toContain("restarts");
		expect(r.slack).toContain("restart/OOM loop detected");
		expect(r.slack).toContain(
			"secondlayer-testnet-testnet-indexer-1(restarts=12,oom=false)",
		);
	});

	it("alerts when any container is OOMKilled even below the restart threshold", () => {
		const r = run({
			STUB_DOCKER_CIDS: "cid1",
			STUB_DOCKER_INSPECT: "/secondlayer-testnet-testnet-indexer-1 1 true",
		});
		expect(r.code).toBe(0);
		expect(r.state).toContain("restarts");
		expect(r.slack).toContain("restart/OOM loop detected");
		expect(r.slack).toContain(
			"secondlayer-testnet-testnet-indexer-1(restarts=1,oom=true)",
		);
	});

	it("stays quiet when /health is fresh and no containers are restarting or OOMKilled", () => {
		const r = run({
			STUB_DOCKER_CIDS: "cid1\ncid2",
			STUB_DOCKER_INSPECT: [
				"/secondlayer-testnet-testnet-indexer-1 0 false",
				"/secondlayer-testnet-testnet-decoder-1 0 false",
			].join("\n"),
		});
		expect(r.code).toBe(0);
		expect(r.state).toBe("");
		expect(r.slack).toBe("");
	});

	it("sets testnet-indexer mem_limit to 2g and testnet-decoder mem_limit to 512m", () => {
		const compose = readFileSync(TESTNET_COMPOSE, "utf8");
		const indexerBlock = compose.match(
			/^\s*testnet-indexer:[\s\S]*?(?=^\s*testnet-decoder:)/m,
		)?.[0];
		const decoderBlock = compose.match(
			/^\s*testnet-decoder:[\s\S]*?(?=^\s*testnet-api:)/m,
		)?.[0];
		expect(indexerBlock).toBeDefined();
		expect(decoderBlock).toBeDefined();
		expect(indexerBlock).toMatch(/^\s*mem_limit:\s*2g$/m);
		expect(indexerBlock).toMatch(/^\s*cpus:\s*1$/m);
		expect(decoderBlock).toMatch(/^\s*mem_limit:\s*512m$/m);
	});
});
