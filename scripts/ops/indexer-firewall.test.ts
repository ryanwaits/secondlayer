import { describe, expect, it } from "bun:test";
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const ROOT = resolve(import.meta.dir, "../..");
const SCRIPT = join(ROOT, "docker/scripts/firewall-indexer.sh");
const TESTNET_COMPOSE = join(ROOT, "docker/hosts/testnet/docker-compose.yml");

const IPTABLES = `#!/bin/bash
echo "$*" >> "$IPT_LOG"
case "$1" in
  -D) exit 0 ;;
  -I) exit "\${INSERT_EXIT:-0}" ;;
  -C) exit "\${CHECK_EXIT:-0}" ;;
esac
exit 0
`;

const IP6TABLES = `#!/bin/bash
echo "$*" >> "$IP6T_LOG"
case "$1" in
  -D) exit 0 ;;
  -I) exit "\${IP6_INSERT_EXIT:-0}" ;;
  -C) exit "\${IP6_CHECK_EXIT:-0}" ;;
esac
exit 0
`;

function run(
	env: Record<string, string> = {},
	opts: { withIp6tables?: boolean } = {},
) {
	const dir = mkdtempSync(join(tmpdir(), "indexer-firewall-"));
	const stub = join(dir, "iptables");
	writeFileSync(stub, IPTABLES);
	chmodSync(stub, 0o755);
	const log = join(dir, "iptables.log");
	writeFileSync(log, "");
	const log6 = join(dir, "ip6tables.log");
	writeFileSync(log6, "");
	if (opts.withIp6tables !== false) {
		const stub6 = join(dir, "ip6tables");
		writeFileSync(stub6, IP6TABLES);
		chmodSync(stub6, 0o755);
	}
	const result = Bun.spawnSync(["bash", SCRIPT], {
		env: {
			PATH: `${dir}:${process.env.PATH}`,
			IPT_LOG: log,
			IP6T_LOG: log6,
			...env,
		},
	});
	return {
		code: result.exitCode,
		stderr: result.stderr.toString(),
		log: readFileSync(log, "utf8").split("\n"),
		log6: readFileSync(log6, "utf8").split("\n"),
	};
}

describe("firewall-indexer.sh", () => {
	it("restricts the ingest port to the node IP derived from STACKS_NODE_RPC_URL", () => {
		const r = run({ STACKS_NODE_RPC_URL: "http://10.1.2.3:20443" });
		expect(r.code).toBe(0);
		expect(r.log).toContain(
			"-I DOCKER-USER 1 -p tcp --dport 3700 -s 10.1.2.3 -j RETURN",
		);
		expect(r.log).toContain("-I DOCKER-USER 3 -p tcp --dport 3700 -j DROP");
		expect(r.log6).toContain("-I DOCKER-USER 1 -p tcp --dport 3700 -j DROP");
		expect(r.log6).toContain("-C DOCKER-USER -p tcp --dport 3700 -j DROP");
	});

	it("maps host.docker.internal to 127.0.0.1 instead of passing a hostname to iptables", () => {
		const r = run({ STACKS_NODE_RPC_URL: "http://host.docker.internal:20443" });
		expect(r.code).toBe(0);
		expect(r.log).toContain(
			"-I DOCKER-USER 1 -p tcp --dport 3700 -s 127.0.0.1 -j RETURN",
		);
		expect(r.log.some((line) => line.includes("host.docker.internal"))).toBe(
			false,
		);
	});

	it("allows INDEXER_ALLOW_IPV6 before dropping IPv6 traffic", () => {
		const r = run({ INDEXER_ALLOW_IPV6: "2001:db8::1" });
		expect(r.code).toBe(0);
		expect(r.log6).toContain(
			"-I DOCKER-USER 1 -p tcp --dport 3700 -s 2001:db8::1 -j RETURN",
		);
		expect(r.log6).toContain("-I DOCKER-USER 2 -p tcp --dport 3700 -j DROP");
		expect(r.log6).toContain(
			"-C DOCKER-USER -p tcp --dport 3700 -s 2001:db8::1 -j RETURN",
		);
		expect(r.log6).toContain("-C DOCKER-USER -p tcp --dport 3700 -j DROP");
	});

	it("takes the port from a publish spec with a bind address", () => {
		const r = run({ INDEXER_PORT: "0.0.0.0:3700" });
		expect(r.code).toBe(0);
		expect(r.log).toContain("-I DOCKER-USER 3 -p tcp --dport 3700 -j DROP");
		expect(r.log6).toContain("-I DOCKER-USER 1 -p tcp --dport 3700 -j DROP");
	});

	it("fails when a rule is missing after insert", () => {
		const r = run({ CHECK_EXIT: "1" });
		expect(r.code).toBe(1);
		expect(r.stderr).toContain("rule missing");
	});

	it("fails when an insert fails", () => {
		const r = run({ INSERT_EXIT: "1" });
		expect(r.code).toBe(1);
	});

	it("fails when an ip6tables rule is missing after insert", () => {
		const r = run({ IP6_CHECK_EXIT: "1" });
		expect(r.code).toBe(1);
		expect(r.stderr).toContain("ip6tables rule missing");
	});

	it("fails when an ip6tables insert fails", () => {
		const r = run({ IP6_INSERT_EXIT: "1" });
		expect(r.code).toBe(1);
	});

	it("skips ip6tables cleanly when IPv6 is disabled", () => {
		const dir = mkdtempSync(join(tmpdir(), "indexer-firewall-ipv6-"));
		const flag = join(dir, "disable_ipv6");
		writeFileSync(flag, "1\n");
		const r = run({ IPV6_DISABLE_FILE: flag }, { withIp6tables: false });
		expect(r.code).toBe(0);
		expect(r.log6).toEqual([""]);
	});

	it("testnet ingest is covered by the same rule", () => {
		const compose = readFileSync(TESTNET_COMPOSE, "utf8");
		// The single allow rule admits one node host. If the testnet node moves,
		// the allowlist must grow, and this test is what notices.
		expect(compose).toContain('"3701:3700"');
		const testnetHost = compose.match(
			/STACKS_NODE_RPC_URL:\s*https?:\/\/([^:/\s]+)/,
		)?.[1];
		const fallback = readFileSync(SCRIPT, "utf8").match(
			/NODE_IP="\$\{NODE_IP:-([0-9.]+)\}"/,
		)?.[1];
		expect(testnetHost).toBeDefined();
		expect(testnetHost).toBe(fallback);
	});
});
