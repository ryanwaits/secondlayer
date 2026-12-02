import { describe, expect, it, setDefaultTimeout } from "bun:test";
import {
	chmodSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const WRAPPER = resolve(import.meta.dir, "remote-rollback-systemd.sh");
const ROLLBACK_SH = resolve(
	import.meta.dir,
	"../../docker/scripts/rollback.sh",
);

const FAKE_SYSTEMCTL = `#!/bin/bash
prop=""
for arg in "$@"; do
	case "$arg" in --property=*) prop="\${arg#--property=}" ;; esac
done
n=$(cat "$STATE_DIR/n" 2>/dev/null || echo 0)
if [[ "$prop" == "ActiveState" ]]; then
	n=$((n + 1))
	echo "$n" > "$STATE_DIR/n"
fi
if (( n < DONE_AFTER )); then
	case "$prop" in
		ActiveState) echo active ;;
		SubState) echo running ;;
		Result) echo success ;;
		ExecMainStatus) echo 0 ;;
	esac
else
	case "$prop" in
		ActiveState) echo active ;;
		SubState) echo exited ;;
		Result) echo success ;;
		ExecMainStatus) echo "\${FINAL_STATUS:-0}" ;;
	esac
fi
`;

type Options = {
	doneAfter: number;
	finalStatus?: number;
	timeout: number;
	unit?: string;
};

function run(options: Options) {
	const dir = mkdtempSync(join(tmpdir(), "rollback-wrapper-"));
	for (const [name, body] of [
		["systemd-run", "#!/bin/bash\nexit 0\n"],
		["systemctl", FAKE_SYSTEMCTL],
		["journalctl", "#!/bin/bash\nexit 0\n"],
		["rollback.sh", ""],
	] as const) {
		writeFileSync(join(dir, name), body);
		chmodSync(join(dir, name), 0o755);
	}
	const result = Bun.spawnSync(["bash", WRAPPER], {
		env: {
			PATH: `${dir}:${process.env.PATH ?? ""}`,
			HOME: dir,
			STATE_DIR: dir,
			ROLLBACK_UNIT: options.unit ?? "secondlayer-rollback-test",
			ROLLBACK_SCRIPT: join(dir, "rollback.sh"),
			ROLLBACK_POLL_INTERVAL_SECONDS: "1",
			ROLLBACK_POLL_TIMEOUT_SECONDS: String(options.timeout),
			DONE_AFTER: String(options.doneAfter),
			FINAL_STATUS: String(options.finalStatus ?? 0),
		},
	});
	return {
		code: result.exitCode,
		out: result.stdout.toString() + result.stderr.toString(),
	};
}

setDefaultTimeout(30_000);

describe("remote rollback watcher", () => {
	it("exits 0 when the unit finishes before the timeout", () => {
		const { code, out } = run({ doneAfter: 2, timeout: 10 });
		expect(code).toBe(0);
		expect(out).toContain("completed successfully");
	});

	it("exits 1 and reports the failure when the unit exits non-zero", () => {
		const { code, out } = run({ doneAfter: 1, finalStatus: 75, timeout: 10 });
		expect(code).toBe(1);
		expect(out).toContain("failed");
	});

	it("exits 124 when the unit is still running at the timeout", () => {
		const { code, out } = run({ doneAfter: 9999, timeout: 2 });
		expect(code).toBe(124);
		expect(out).toContain("Timed out");
	});

	it("exits 2 when the unit name has unsupported characters", () => {
		const { code } = run({
			doneAfter: 1,
			timeout: 10,
			unit: "bad name;rm",
		});
		expect(code).toBe(2);
	});
});

describe("rollback.sh .env pin", () => {
	function runRollback(opts: {
		envContent: string;
		previousTag: string;
		decoderHealth?: string;
	}) {
		const dir = mkdtempSync(join(tmpdir(), "rollback-pin-"));
		const binDir = join(dir, "bin");
		const prodDir = join(dir, "prod");
		const stateDir = join(dir, "state");
		const dataDir = join(dir, "data");
		mkdirSync(binDir, { recursive: true });
		mkdirSync(prodDir, { recursive: true });
		mkdirSync(stateDir, { recursive: true });
		mkdirSync(dataDir, { recursive: true });

		writeFileSync(join(prodDir, ".env"), opts.envContent);
		writeFileSync(join(stateDir, "previous"), `${opts.previousTag}\n`);
		writeFileSync(join(stateDir, "current"), "broken-sha\n");

		const fakeDocker = `#!/bin/bash
if [[ "$1" == "compose" ]]; then
	case "$*" in
		*"ps -q api"*) echo "cid-api-1" ;;
		*) exit 0 ;;
	esac
	exit 0
fi
if [[ "$1" == "inspect" ]]; then
	echo "${opts.decoderHealth ?? "healthy"}"
	exit 0
fi
exit 0
`;
		for (const [name, body] of [
			["docker", fakeDocker],
			["curl", "#!/bin/bash\nexit 0\n"],
			["flock", "#!/bin/bash\nexit 0\n"],
			["sleep", "#!/bin/bash\nexit 0\n"],
		] as const) {
			writeFileSync(join(binDir, name), body);
			chmodSync(join(binDir, name), 0o755);
		}

		const result = Bun.spawnSync(["bash", ROLLBACK_SH], {
			env: {
				PATH: `${binDir}:${process.env.PATH ?? ""}`,
				HOME: dir,
				DEPLOY_PROD_DIR: prodDir,
				DEPLOY_STATE_DIR: stateDir,
				DATA_DIR: dataDir,
			},
		});
		return {
			code: result.exitCode,
			out: result.stdout.toString() + result.stderr.toString(),
			envText: readFileSync(join(prodDir, ".env"), "utf8"),
		};
	}

	it("pins DEPLOY_IMAGE_TAG and monotonically bumps DEPLOY_SEQUENCE in .env", () => {
		const prevSeq = 9_999_999_999;
		const { code, envText } = runRollback({
			envContent: [
				"POSTGRES_PASSWORD=keep-me",
				"DEPLOY_IMAGE_OWNER=secondlayer-labs",
				"DEPLOY_IMAGE_TAG=broken-sha",
				`DEPLOY_SEQUENCE=${prevSeq}`,
				"",
			].join("\n"),
			previousTag: "good-sha",
		});
		expect(code).toBe(0);
		expect(envText).toContain("POSTGRES_PASSWORD=keep-me\n");
		expect(envText).toContain("DEPLOY_IMAGE_TAG=good-sha\n");
		const seqMatch = envText.match(/^DEPLOY_SEQUENCE=(\d+)$/m);
		expect(seqMatch).not.toBeNull();
		expect(Number(seqMatch?.[1])).toBeGreaterThan(prevSeq);
	});

	it("still pins .env when post-recreate health check fails", () => {
		const { code, envText } = runRollback({
			envContent: "DEPLOY_IMAGE_TAG=broken-sha\n",
			previousTag: "good-sha",
			decoderHealth: "unhealthy",
		});
		expect(code).toBe(1);
		expect(envText).toContain("DEPLOY_IMAGE_TAG=good-sha\n");
		expect(envText).toMatch(/^DEPLOY_SEQUENCE=\d+$/m);
	});
});
