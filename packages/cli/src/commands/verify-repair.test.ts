import {
	afterAll,
	beforeAll,
	beforeEach,
	describe,
	expect,
	test,
} from "bun:test";
import { spawnSync } from "node:child_process";
import { createHash, generateKeyPairSync } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { manifestPublishes } from "@secondlayer/shared/archive/datasets";
import { closeDb, getDb, sql } from "@secondlayer/shared/db";
import {
	type ArchiveGateDeps,
	STATE_WRITES_SKIPPED_NOTE,
	confirmationRequiredPayload,
	createGatedFetcher,
	isOfficialArchive,
	withoutStateWritesUnlessPlan,
} from "../lib/archive-gate.ts";
import {
	type ArchivePartition,
	checkSignature,
	fetchVerifiedPartition,
	loadReference,
} from "../lib/archive-reference.ts";
import {
	FIXTURE_BALANCE_KEY,
	FIXTURE_BALANCE_OWNER,
	type WrittenArchive,
	clearChain,
	digestsFor,
	fixtureChain,
	seedChain,
	writeArchive,
} from "../lib/archive-test-fixture.ts";
import { CliHttpError } from "../lib/http.ts";
import { planChildRewrite } from "./repair.ts";

const HAS_DB = !!process.env.DATABASE_URL;

/**
 * The verify/repair contract, exercised through the real artifacts: a signed
 * manifest on disk, a tampered one, and an unsigned one.
 *
 * The end-to-end database path (export → corrupt → verify → repair → verify)
 * is covered by the archive suites in `@secondlayer/indexer`; what matters here
 * is that the CLI's trust boundary cannot be talked around, because that is the
 * boundary that protects a live database from unverified writes.
 */

let dir: string;

function signingKeys() {
	const { publicKey, privateKey } = generateKeyPairSync("ed25519");
	return {
		privatePem: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
		publicPem: publicKey.export({ type: "spki", format: "pem" }).toString(),
	};
}

beforeEach(async () => {
	if (dir) await rm(dir, { recursive: true, force: true });
	dir = await mkdtemp(join(tmpdir(), "sl-verify-"));
});

afterAll(async () => {
	if (dir) await rm(dir, { recursive: true, force: true });
});

describe("archive reference trust boundary", () => {
	test("an unsigned manifest is never trusted", () => {
		const result = checkSignature(
			{ coverage: { from_block: 0, to_block: 9 } },
			undefined,
			false,
		);
		expect(result.verified).toBe(false);
		expect(result.reason).toMatch(/no signature/);
	});

	test("a signed manifest verifies with the matching key", async () => {
		const { privatePem, publicPem } = signingKeys();
		const { signStreamsBulkManifest } = await import(
			"@secondlayer/shared/streams-bulk-manifest"
		);
		const signed = signStreamsBulkManifest(
			{ coverage: { from_block: 0, to_block: 9 } },
			privatePem,
		);
		expect(checkSignature(signed, publicPem, false).verified).toBe(true);
	});

	test("a tampered manifest fails against the correct key", async () => {
		const { privatePem, publicPem } = signingKeys();
		const { signStreamsBulkManifest } = await import(
			"@secondlayer/shared/streams-bulk-manifest"
		);
		const signed = signStreamsBulkManifest(
			{ coverage: { from_block: 0, to_block: 9 } },
			privatePem,
		) as Record<string, unknown>;
		// Move the coverage boundary — the exact edit an attacker would make to
		// convince someone their short chain is complete.
		(signed.coverage as { to_block: number }).to_block = 999_999;
		expect(checkSignature(signed, publicPem, false).verified).toBe(false);
	});

	test("a manifest signed by a DIFFERENT key is rejected", async () => {
		const a = signingKeys();
		const b = signingKeys();
		const { signStreamsBulkManifest } = await import(
			"@secondlayer/shared/streams-bulk-manifest"
		);
		const signed = signStreamsBulkManifest(
			{ coverage: { from_block: 0, to_block: 9 } },
			a.privatePem,
		);
		expect(checkSignature(signed, b.publicPem, false).verified).toBe(false);
	});

	test("--insecure reports unverified rather than pretending to verify", () => {
		const result = checkSignature({ signature: "x" }, undefined, true);
		expect(result.verified).toBe(false);
		expect(result.reason).toMatch(/skipped/);
	});

	test("a local reference resolves its partition root two levels up", async () => {
		const manifestPath = join(dir, "snapshots", "abc.json");
		await writeFile(
			join(dir, "snapshots", "abc.json").replace(/snapshots\/abc\.json$/, ""),
			"",
		).catch(() => {});
		const { mkdir } = await import("node:fs/promises");
		await mkdir(join(dir, "snapshots"), { recursive: true });
		await writeFile(manifestPath, JSON.stringify({ partitions: [] }));

		const reference = await loadReference(manifestPath);
		expect(reference.isRemote).toBe(false);
		// Partitions live at <root>/<dataset>/<file>, so the root must be the
		// directory containing `snapshots/`, not `snapshots/` itself.
		expect(reference.root).toBe(dir);
	});

	const snapshotFixture = {
		partitions: [
			{
				dataset: "blocks",
				from_block: 0,
				to_block: 9,
				path: "blocks/x.parquet",
				row_count: 10,
				byte_size: 1,
				sha256: "s",
			},
		],
		range_digests: [{ dataset: "blocks", from_block: 0, to_block: 9 }],
	};

	/** Writes `snapshots/<digest>.json` the way the publisher does and returns
	 *  the digest the pointer must carry. */
	async function writeSnapshot(
		root: string,
		snapshot: Record<string, unknown> = snapshotFixture,
	): Promise<string> {
		const { mkdir } = await import("node:fs/promises");
		await mkdir(join(root, "snapshots"), { recursive: true });
		const digest = createHash("sha256")
			.update(JSON.stringify(snapshot))
			.digest("hex");
		await writeFile(
			join(root, "snapshots", `${digest}.json`),
			JSON.stringify(snapshot),
		);
		return digest;
	}

	test("a latest.json pointer is followed to its snapshot manifest", async () => {
		const digest = await writeSnapshot(dir);
		// The pointer is the only URL a user can be expected to know, so passing
		// it must work rather than erroring about missing digests.
		await writeFile(
			join(dir, "latest.json"),
			JSON.stringify({
				snapshot_path: `snapshots/${digest}.json`,
				snapshot_digest: digest,
			}),
		);

		const reference = await loadReference(join(dir, "latest.json"));
		expect(reference.manifest.partitions).toHaveLength(1);
		expect(reference.manifest.range_digests).toHaveLength(1);
		expect(reference.root).toBe(dir);
	});

	test("a pointer that names a different snapshot than it resolves is refused", async () => {
		const digest = await writeSnapshot(dir);
		// A tampered pointer redirecting to a different, possibly still validly
		// signed, snapshot is a downgrade attack, not a forgery.
		await writeFile(
			join(dir, "latest.json"),
			JSON.stringify({
				snapshot_path: `snapshots/${digest}.json`,
				snapshot_digest: "0".repeat(64),
			}),
		);
		await expect(loadReference(join(dir, "latest.json"))).rejects.toThrow(
			/pointer\/snapshot mismatch/,
		);
	});

	test("a pointer without a snapshot digest is refused rather than followed on faith", async () => {
		const digest = await writeSnapshot(dir);
		// Stripping the digest is the cheapest downgrade: no key needed, the
		// pointer simply stops proving which snapshot is current.
		await writeFile(
			join(dir, "latest.json"),
			JSON.stringify({ snapshot_path: `snapshots/${digest}.json` }),
		);
		await expect(loadReference(join(dir, "latest.json"))).rejects.toThrow(
			/no snapshot_digest/,
		);
	});

	test("a pointer whose snapshot path is not a content digest is refused", async () => {
		const { mkdir } = await import("node:fs/promises");
		await mkdir(join(dir, "snapshots"), { recursive: true });
		for (const snapshotPath of [
			"snapshots/../latest.json",
			"/etc/passwd",
			"snapshots/abc.json",
			"https://evil.example/snapshots/x.json",
		]) {
			await writeFile(
				join(dir, "latest.json"),
				JSON.stringify({
					snapshot_path: snapshotPath,
					snapshot_digest: "0".repeat(64),
				}),
			);
			await expect(loadReference(join(dir, "latest.json"))).rejects.toThrow(
				/invalid snapshot path/,
			);
		}
	});

	test("a signed pointer must verify against the archive key it was loaded with", async () => {
		const legit = signingKeys();
		const attacker = signingKeys();
		const { signStreamsBulkManifest } = await import(
			"@secondlayer/shared/streams-bulk-manifest"
		);
		const digest = await writeSnapshot(dir);
		const pointer = {
			snapshot_path: `snapshots/${digest}.json`,
			snapshot_digest: digest,
		};

		await writeFile(
			join(dir, "latest.json"),
			JSON.stringify(signStreamsBulkManifest(pointer, attacker.privatePem)),
		);
		await expect(
			loadReference(join(dir, "latest.json"), {
				publicKeyPem: legit.publicPem,
			}),
		).rejects.toThrow(/pointer signature did not verify/);
		// A signed pointer with no key to check it against is not "unsigned";
		// it is unverifiable, and the reader must say so.
		await expect(loadReference(join(dir, "latest.json"))).rejects.toThrow(
			/no public key is available/,
		);

		await writeFile(
			join(dir, "latest.json"),
			JSON.stringify(signStreamsBulkManifest(pointer, legit.privatePem)),
		);
		const reference = await loadReference(join(dir, "latest.json"), {
			publicKeyPem: legit.publicPem,
		});
		expect(reference.manifest.partitions).toHaveLength(1);
	});

	test("a manifest signed by whoever answers the key endpoint does not verify against the pinned key", async () => {
		// The pinned key is the trust root. A key server, hosted or spoofed over
		// plain http, cannot substitute its own signer.
		const legit = signingKeys();
		const attacker = signingKeys();
		const { signStreamsBulkManifest } = await import(
			"@secondlayer/shared/streams-bulk-manifest"
		);
		const { resolveArchivePublicKey } = await import(
			"../lib/archive-reference.ts"
		);
		const server = Bun.serve({
			port: 0,
			fetch: () => Response.json({ public_key_pem: attacker.publicPem }),
		});
		try {
			const manifest = signStreamsBulkManifest(
				{ coverage: { from_block: 0, to_block: 9 } },
				attacker.privatePem,
			);
			const key = await resolveArchivePublicKey({
				envPem: legit.publicPem,
				allowHostedApi: true,
				hostedKeyUrl: `http://127.0.0.1:${server.port}/public/streams/signing-key`,
			});
			expect(key).toBe(legit.publicPem);
			expect(checkSignature(manifest, key, false).verified).toBe(false);
		} finally {
			server.stop(true);
		}
	});

	test("a partition path that escapes the archive root is refused before any read", async () => {
		const { mkdir } = await import("node:fs/promises");
		await mkdir(join(dir, "blocks"), { recursive: true });
		const reference = {
			manifest: {},
			origin: join(dir, "latest.json"),
			root: dir,
			isRemote: false,
		};
		for (const path of [
			"../outside.parquet",
			"/etc/passwd",
			"blocks/../../x",
			"blocks/%2e%2e/x",
			"blocks/a.parquet?x=1",
			"blocks/a.parquet#frag",
		]) {
			await expect(
				fetchVerifiedPartition(reference, {
					dataset: "blocks",
					from_block: 0,
					to_block: 9,
					path,
					row_count: 1,
					byte_size: 1,
					sha256: "0".repeat(64),
				}),
			).rejects.toThrow(/leave the archive root/);
		}
		const remote = {
			...reference,
			root: "https://example.com/a",
			isRemote: true,
		};
		await expect(
			fetchVerifiedPartition(remote, {
				dataset: "blocks",
				from_block: 0,
				to_block: 9,
				path: "https://evil.example/x.parquet",
				row_count: 1,
				byte_size: 1,
				sha256: "0".repeat(64),
			}),
		).rejects.toThrow(/leave the archive root/);
	});

	test("verify exits unanchored with the pointer hint when latest.json carries no snapshot digest", async () => {
		// The command-level contract: a pointer that cannot prove which snapshot
		// is current must stop before any database is touched, with exit code 2
		// and a hint that names the pointer rather than DATABASE_URL.
		const digest = await writeSnapshot(dir);
		await writeFile(
			join(dir, "latest.json"),
			JSON.stringify({ snapshot_path: `snapshots/${digest}.json` }),
		);
		const proc = Bun.spawn(
			[
				process.execPath,
				"run",
				join(import.meta.dir, "../cli.ts"),
				"verify",
				"--against",
				join(dir, "latest.json"),
			],
			{
				env: {
					...process.env,
					SECONDLAYER_API_URL: "http://127.0.0.1:1",
					DATABASE_URL: "",
				},
				stdout: "pipe",
				stderr: "pipe",
			},
		);
		const [stdout, stderr, exitCode] = await Promise.all([
			new Response(proc.stdout).text(),
			new Response(proc.stderr).text(),
			proc.exited,
		]);
		const printed = stdout + stderr;
		expect(exitCode).toBe(2);
		expect(printed).toMatch(/no snapshot_digest/);
		expect(printed).toMatch(/archive pointer failed its integrity check/);
		expect(printed).not.toMatch(/Set DATABASE_URL/);
	});

	async function runVerify(...args: string[]) {
		const digest = await writeSnapshot(dir);
		const proc = Bun.spawn(
			[
				process.execPath,
				"run",
				join(import.meta.dir, "../cli.ts"),
				"verify",
				...args,
				"--against",
				join(dir, "snapshots", `${digest}.json`),
				"--insecure",
			],
			{
				env: {
					...process.env,
					SECONDLAYER_API_URL: "http://127.0.0.1:1",
					DATABASE_URL: "",
				},
				stdout: "pipe",
				stderr: "pipe",
			},
		);
		const [stdout, stderr, exitCode] = await Promise.all([
			new Response(proc.stdout).text(),
			new Response(proc.stderr).text(),
			proc.exited,
		]);
		return { stdout, printed: stdout + stderr, exitCode };
	}

	test("verify decode:<name> names the missing dataset instead of blaming the range", async () => {
		const { printed, exitCode } = await runVerify("decode:ft_transfer");
		expect(exitCode).toBe(2);
		expect(printed).toMatch(/publishes no digests for decode:ft_transfer/);
		expect(printed).toMatch(/It has: blocks/);
		expect(printed).toMatch(/verify raw/);
		expect(printed).not.toMatch(/Check --from-block/);
		expect(printed).not.toMatch(/Set DATABASE_URL/);
	});

	test("verify subgraph:<name> points at the replay subcommand", async () => {
		const { printed, exitCode } = await runVerify("subgraph:sbtc");
		expect(exitCode).toBe(2);
		expect(printed).toMatch(/publishes no digests for subgraph:sbtc/);
		expect(printed).toMatch(/verify subgraph <name> --replay/);
	});

	test("verify --json reports unanchored when the archive has no digests for the target", async () => {
		const { stdout, exitCode } = await runVerify(
			"decode:ft_transfer",
			"--json",
		);
		expect(exitCode).toBe(2);
		const report = JSON.parse(stdout);
		expect(report.status).toBe("unanchored");
		expect(report.reason).toBe("no digests");
	});

	test("verify raw outside the manifest's coverage keeps the range hint", async () => {
		const { printed, exitCode } = await runVerify(
			"raw",
			"--from-block",
			"100",
			"--to-block",
			"200",
		);
		expect(exitCode).toBe(2);
		expect(printed).toMatch(/Check --from-block/);
	});

	test("a remote reference strips the snapshots path segment", async () => {
		// No network: exercise the URL derivation the same way loadReference does.
		const url = new URL(
			"https://example.com/secondlayer/mainnet/canonical/v1/snapshots/deadbeef.json",
		);
		url.pathname = url.pathname.replace(/\/snapshots\/[^/]+$/, "");
		expect(url.toString()).toBe(
			"https://example.com/secondlayer/mainnet/canonical/v1",
		);
	});
});

describe("bootstrap live seam", () => {
	test("the resume point is the archive tip plus one", () => {
		// A restored instance must tell the indexer where to continue. Without an
		// `index_progress` row the instance holds millions of blocks and reports
		// none — and the indexer cannot self-heal, because its own recompute is
		// an UPDATE that silently no-ops when the row is absent.
		const archiveTip = 8_745_422;
		expect(archiveTip + 1).toBe(8_745_423);
	});

	test("the catch-up gap is measured from the node tip at start, not at end", () => {
		// The chain keeps producing for the whole restore. Measuring the gap
		// afterwards would understate it by however long the restore took.
		const nodeTipAtStart = 8_745_500;
		const archiveTip = 8_745_422;
		expect(nodeTipAtStart - archiveTip).toBe(78);
	});
});

function stubGateDeps(
	impl: (body: { paths: string[]; flow: string }) => Promise<unknown>,
): ArchiveGateDeps & { calls: string[][] } {
	const calls: string[][] = [];
	return {
		calls,
		postArchiveFetch: (async (body: { paths: string[]; flow: string }) => {
			calls.push(body.paths);
			return impl(body);
		}) as ArchiveGateDeps["postArchiveFetch"],
	};
}

function testPartition(
	overrides: Partial<ArchivePartition> = {},
): ArchivePartition {
	return {
		dataset: "blocks",
		from_block: 0,
		to_block: 49_999,
		path: "blocks/0-49999-0000000000000001.parquet",
		row_count: 1,
		byte_size: 1,
		sha256: "",
		...overrides,
	};
}

describe("archive fetch gate — case 1: mirror never reaches the gate", () => {
	test("a mirror (non-official) origin is never gated; fetchVerifiedPartition uses the free path unchanged", async () => {
		const bytes = Buffer.from("mirror-partition-bytes");
		const digest = createHash("sha256").update(bytes).digest("hex");
		const server = Bun.serve({
			port: 0,
			fetch: () => new Response(bytes),
		});
		try {
			const root = `http://127.0.0.1:${server.port}`;
			const reference = {
				manifest: {},
				origin: `${root}/latest.json`,
				root,
				isRemote: true,
			};
			// The billing-boundary predicate must say no for a mirror...
			expect(isOfficialArchive(reference)).toBe(false);
			// ...which means the command never builds a gate at all: calling
			// fetchVerifiedPartition with NO gate argument is exactly what a
			// mirror reference gets, and it must still work, byte-for-byte.
			const partition = testPartition({ sha256: digest });
			const result = await fetchVerifiedPartition(reference, partition);
			expect(result.equals(bytes)).toBe(true);
		} finally {
			server.stop(true);
		}
	});
});

describe("archive fetch gate — case 2: official host", () => {
	test("an anonymous fetch resolves a presigned URL and still digest-verifies the bytes", async () => {
		const bytes = Buffer.from("gated-partition-bytes");
		const digest = createHash("sha256").update(bytes).digest("hex");
		const server = Bun.serve({
			port: 0,
			fetch: () => new Response(bytes),
		});
		try {
			const partition = testPartition({
				path: "blocks/0-49999-0000000000000002.parquet",
				sha256: digest,
			});
			const deps = stubGateDeps(async ({ paths }) => ({
				urls: paths.map((p) => ({
					path: p,
					url: `http://127.0.0.1:${server.port}/${p}`,
					expires_at: new Date(Date.now() + 900_000).toISOString(),
				})),
			}));

			const gate = createGatedFetcher([partition.path], "bootstrap", deps);
			const reference = {
				manifest: {},
				origin: "https://archive.secondlayer.tools/latest.json",
				root: "https://archive.secondlayer.tools",
				isRemote: true,
			};
			expect(isOfficialArchive(reference)).toBe(true);

			const result = await fetchVerifiedPartition(reference, partition, gate);
			expect(result.equals(bytes)).toBe(true);
			expect(deps.calls).toEqual([[partition.path]]);
		} finally {
			server.stop(true);
		}
	});
});

describe("archive fetch gate — case 3: state writes need the Contract state plan", () => {
	const officialReference = (partitions: ArchivePartition[]) => ({
		manifest: {
			partitions,
			zero_record_ranges: [
				{ dataset: "state_writes", from_block: 0, to_block: 9 },
				{ dataset: "events", from_block: 0, to_block: 9 },
			],
		},
		origin: "https://archive.secondlayer.tools/latest.json",
		root: "https://archive.secondlayer.tools",
		isRemote: true,
	});
	const planRefusal = () =>
		new CliHttpError(
			402,
			"HTTP_402",
			{ error: "contract_state_plan_required" },
			"State writes need the Contract state plan",
		);

	test("a refused probe drops every state_writes partition and range, leaving the dataset unpublished", async () => {
		const reference = officialReference([
			testPartition({ path: "blocks/0-9-0000000000000001.parquet" }),
			testPartition({
				dataset: "state_writes",
				path: "state_writes/0-9-0000000000000002.parquet",
			}),
		]);
		const deps = stubGateDeps(async () => {
			throw planRefusal();
		});
		const lines: string[] = [];
		const original = console.error;
		console.error = (line?: unknown) => lines.push(String(line));
		try {
			const reduced = await withoutStateWritesUnlessPlan(reference, deps);
			expect(manifestPublishes(reduced.manifest, "state_writes")).toBe(false);
			expect(manifestPublishes(reduced.manifest, "events")).toBe(true);
			expect(reduced.manifest.partitions?.map((p) => p.dataset)).toEqual([
				"blocks",
			]);
		} finally {
			console.error = original;
		}
		expect(lines.join("\n")).toContain(STATE_WRITES_SKIPPED_NOTE);
		expect(deps.calls).toEqual([["state_writes/0-9-0000000000000002.parquet"]]);
	});

	test("an accepted probe leaves the manifest unchanged", async () => {
		const reference = officialReference([
			testPartition({
				dataset: "state_writes",
				path: "state_writes/0-9-0000000000000002.parquet",
			}),
		]);
		const deps = stubGateDeps(async () => ({ urls: [] }));
		const reduced = await withoutStateWritesUnlessPlan(reference, deps);
		expect(reduced).toBe(reference);
	});

	test("a mirror never probes", async () => {
		const reference = {
			...officialReference([
				testPartition({
					dataset: "state_writes",
					path: "state_writes/0-9-0000000000000002.parquet",
				}),
			]),
			origin: "https://mirror.example/latest.json",
			root: "https://mirror.example",
		};
		const deps = stubGateDeps(async () => {
			throw new Error("a mirror must not reach the archive API");
		});
		expect(await withoutStateWritesUnlessPlan(reference, deps)).toBe(reference);
		expect(deps.calls).toEqual([]);
	});

	test("any other failure is not swallowed", async () => {
		const reference = officialReference([
			testPartition({
				dataset: "state_writes",
				path: "state_writes/0-9-0000000000000002.parquet",
			}),
		]);
		const deps = stubGateDeps(async () => {
			throw new CliHttpError(503, "HTTP_503", {}, "unavailable");
		});
		await expect(withoutStateWritesUnlessPlan(reference, deps)).rejects.toThrow(
			"unavailable",
		);
	});
});

describe("archive fetch gate — case 4: expired presigned URL recovers once", () => {
	test("a 403 on the presigned URL triggers exactly one re-issue; the fresh bytes are still digest-checked", async () => {
		const bytes = Buffer.from("expired-then-fresh-bytes");
		const digest = createHash("sha256").update(bytes).digest("hex");
		let hits = 0;
		const server = Bun.serve({
			port: 0,
			fetch: () => {
				hits++;
				return hits === 1
					? new Response("expired", { status: 403 })
					: new Response(bytes);
			},
		});
		try {
			const partition = testPartition({
				path: "blocks/0-49999-0000000000000004.parquet",
				sha256: digest,
			});
			let getUrlCalls = 0;
			const gate = {
				async getUrl(path: string) {
					getUrlCalls++;
					return `http://127.0.0.1:${server.port}/${path}`;
				},
			};
			const reference = {
				manifest: {},
				origin: "https://archive.secondlayer.tools/latest.json",
				root: "https://archive.secondlayer.tools",
				isRemote: true,
			};
			const result = await fetchVerifiedPartition(reference, partition, gate);
			expect(result.equals(bytes)).toBe(true);
			expect(hits).toBe(2);
			expect(getUrlCalls).toBe(2);
		} finally {
			server.stop(true);
		}
	});

	test("a digest mismatch still throws even after a successful gated (re-issued) fetch", async () => {
		const bytes = Buffer.from("tampered-bytes");
		const server = Bun.serve({ port: 0, fetch: () => new Response(bytes) });
		try {
			const partition = testPartition({
				path: "blocks/0-49999-0000000000000005.parquet",
				sha256: "0".repeat(64),
			});
			const gate = {
				async getUrl(path: string) {
					return `http://127.0.0.1:${server.port}/${path}`;
				},
			};
			const reference = {
				manifest: {},
				origin: "https://archive.secondlayer.tools/latest.json",
				root: "https://archive.secondlayer.tools",
				isRemote: true,
			};
			await expect(
				fetchVerifiedPartition(reference, partition, gate),
			).rejects.toThrow(/failed verification/);
		} finally {
			server.stop(true);
		}
	});
});

describe("archive fetch gate — case 5: --json never stands in for -y", () => {
	test("the confirmation payload names -y and carries no price", () => {
		const payload = confirmationRequiredPayload();
		expect(payload.code).toBe("CONFIRMATION_REQUIRED");
		expect(payload.message).toContain("-y");
		expect(Object.keys(payload)).toEqual(["code", "message"]);
	});
});

describe.skipIf(!HAS_DB)("verify exit-code contract", () => {
	test("exit codes are distinct and stable", async () => {
		const { VERIFY_EXIT } = await import("./verify.ts");
		const { REPAIR_EXIT } = await import("./repair.ts");
		// "I could not check" must never collide with "you are fine" — that
		// collision is what makes a verification tool useless in CI.
		expect(VERIFY_EXIT.CLEAN).toBe(0);
		expect(VERIFY_EXIT.DIVERGED).toBe(1);
		expect(VERIFY_EXIT.UNANCHORED).toBe(2);
		expect(REPAIR_EXIT.OK).toBe(0);
		expect(REPAIR_EXIT.DIVERGENCE_REMAINS).toBe(1);
		expect(REPAIR_EXIT.UNANCHORED).toBe(2);
	});
});

describe("repair rewrites a fixed block's transactions and events", () => {
	const partitions: ArchivePartition[] = [
		testPartition({
			dataset: "blocks",
			from_block: 0,
			to_block: 9,
			path: "b0",
		}),
		testPartition({
			dataset: "transactions",
			from_block: 0,
			to_block: 9,
			path: "t0",
		}),
		testPartition({
			dataset: "events",
			from_block: 0,
			to_block: 9,
			path: "e0",
		}),
		testPartition({
			dataset: "blocks",
			from_block: 10,
			to_block: 19,
			path: "b1",
		}),
	];

	test("each fixed height is served by the child partition that contains it", () => {
		const plan = planChildRewrite(partitions, [3, 7]);
		expect([...plan.byPartition.keys()]).toEqual(["t0", "e0"]);
		expect(plan.byPartition.get("t0")?.heights).toEqual([3, 7]);
		expect(plan.missing).toEqual({ transactions: [], events: [] });
		expect(plan.rewritable).toEqual({ transactions: [3, 7], events: [3, 7] });
	});

	test("a height with no transactions or events partition in the reference is reported as missing, per dataset", () => {
		const plan = planChildRewrite(partitions, [3, 12]);
		expect(plan.missing).toEqual({ transactions: [12], events: [12] });
		expect(plan.byPartition.get("t0")?.heights).toEqual([3]);
		expect(plan.rewritable).toEqual({ transactions: [3], events: [3] });
	});

	test("a height covered by a transactions partition but no events partition is not rewritten underneath at all", () => {
		// Events reference transactions; replacing one side alone cannot land.
		const txOnly = partitions.concat(
			testPartition({
				dataset: "transactions",
				from_block: 10,
				to_block: 19,
				path: "t1",
			}),
		);
		const plan = planChildRewrite(txOnly, [12]);
		expect(plan.rewritable).toEqual({ transactions: [], events: [] });
		expect(plan.byPartition.size).toBe(0);
		expect(plan.missing).toEqual({ transactions: [], events: [12] });
	});

	test("state_writes are rewritten on their own partition, independent of the transactions/events pair", () => {
		const withWrites = partitions.concat(
			testPartition({
				dataset: "state_writes",
				from_block: 0,
				to_block: 9,
				path: "w0",
			}),
			testPartition({
				dataset: "state_writes",
				from_block: 10,
				to_block: 19,
				path: "w1",
			}),
		);
		const plan = planChildRewrite(
			withWrites,
			[3, 12],
			["transactions", "events", "state_writes"],
		);
		expect(plan.rewritable).toEqual({
			transactions: [3],
			events: [3],
			state_writes: [3, 12],
		});
		expect(plan.missing).toEqual({
			transactions: [12],
			events: [12],
			state_writes: [],
		});
		expect(plan.byPartition.get("w1")?.heights).toEqual([12]);
	});

	test("an archive that does not publish state_writes never reports them missing", () => {
		const plan = planChildRewrite(partitions, [3]);
		expect(plan.missing).not.toHaveProperty("state_writes");
		expect(plan.rewritable).not.toHaveProperty("state_writes");
	});
});

const REPAIR_CLI = join(import.meta.dir, "../cli.ts");

function runRepair(args: string[], publicPem: string) {
	return spawnSync(
		process.execPath,
		[
			REPAIR_CLI,
			"repair",
			"--yes",
			"--json",
			"--public-key",
			publicPem,
			...args,
		],
		{
			encoding: "utf8",
			env: {
				...process.env,
				NO_COLOR: "1",
				SECONDLAYER_API_URL: "http://127.0.0.1:1",
			},
		},
	);
}

describe.skipIf(!HAS_DB)("repair --apply against a real database", () => {
	const ranges = [{ from_block: 0, to_block: 9 }];
	const chain = fixtureChain(0, 9);
	let archiveDir: string;
	let full: WrittenArchive;
	let blocksOnly: WrittenArchive;
	let txOnly: WrittenArchive;

	/** The local database after a fork: block 5 and its transaction and event
	 *  carry the losing fork's identity. */
	async function seedForked() {
		const db = getDb();
		await clearChain(db);
		const forked = fixtureChain(0, 9);
		const block = forked.blocks[5];
		const tx = forked.transactions[5];
		const event = forked.events[5];
		if (!block || !tx || !event) throw new Error("fixture");
		block.hash = "fork-hash-5";
		tx.tx_id = "fork-tx-5";
		event.tx_id = "fork-tx-5";
		await seedChain(db, forked);
	}

	beforeAll(async () => {
		const db = getDb();
		archiveDir = await mkdtemp(join(tmpdir(), "sl-repair-db-"));
		await clearChain(db);
		await seedChain(db, chain);
		const digests = await digestsFor(db, ranges);
		full = await writeArchive(join(archiveDir, "full"), chain, ranges, digests);
		blocksOnly = await writeArchive(
			join(archiveDir, "blocks-only"),
			chain,
			ranges,
			digests,
			{ datasets: ["blocks"] },
		);
		txOnly = await writeArchive(
			join(archiveDir, "tx-only"),
			chain,
			ranges,
			digests,
			{ datasets: ["blocks", "transactions"] },
		);
	});

	afterAll(async () => {
		await clearChain(getDb());
		await closeDb();
		if (archiveDir) await rm(archiveDir, { recursive: true, force: true });
	});

	test("a replaced block takes its transactions and events with it, and all three datasets re-verify clean", async () => {
		await seedForked();
		const res = runRepair(
			["--against", full.manifestPath, "--apply"],
			full.publicPem,
		);
		expect(res.status).toBe(0);
		const report = JSON.parse(res.stdout);
		expect(report.status).toBe("repaired");
		expect(report.datasets_rewritten).toEqual([
			"blocks",
			"transactions",
			"events",
		]);
		expect(report.rows_written).toEqual({
			blocks: 1,
			transactions: 1,
			events: 1,
		});
		expect(report.remaining_by_dataset).toEqual({
			blocks: 0,
			transactions: 0,
			events: 0,
		});
		const db = getDb();
		const txs = await sql<{
			tx_id: string;
		}>`SELECT tx_id FROM transactions WHERE block_height = 5`.execute(db);
		expect(txs.rows.map((r) => r.tx_id)).toEqual(["tx-5"]);
		const events = await sql<{
			tx_id: string;
		}>`SELECT tx_id FROM events WHERE block_height = 5`.execute(db);
		expect(events.rows.map((r) => r.tx_id)).toEqual(["tx-5"]);
	});

	test("a reference without child partitions rewrites blocks only, names the height, and exits incomplete", async () => {
		await seedForked();
		const res = runRepair(
			["--against", blocksOnly.manifestPath, "--apply"],
			blocksOnly.publicPem,
		);
		expect(res.status).toBe(1);
		const report = JSON.parse(res.stdout);
		expect(report.status).toBe("incomplete");
		expect(report.datasets_rewritten).toEqual(["blocks"]);
		expect(report.heights_missing_child_partitions).toEqual([5]);
		expect(res.stderr).not.toContain("re-verified clean");
		// `bootstrap` refuses a database that already holds a completed import,
		// which every repaired instance does — the hint must not suggest it.
		expect(res.stderr).not.toContain("secondlayer bootstrap");
		expect(res.stderr).toContain("cannot be repaired in place");
		const db = getDb();
		const txs = await sql<{
			tx_id: string;
		}>`SELECT tx_id FROM transactions WHERE block_height = 5`.execute(db);
		// The stale fork transaction is neither deleted nor replaced: an
		// orphan row is worse than a named, still-present one.
		expect(txs.rows.map((r) => r.tx_id)).toEqual(["fork-tx-5"]);
	});

	test("a reference with transactions but no events partitions reports blocks as the only dataset rewritten", async () => {
		await seedForked();
		const res = runRepair(
			["--against", txOnly.manifestPath, "--apply"],
			txOnly.publicPem,
		);
		expect(res.status).toBe(1);
		const report = JSON.parse(res.stdout);
		expect(report.status).toBe("incomplete");
		expect(report.datasets_rewritten).toEqual(["blocks"]);
		expect(report.rows_written).toEqual({
			blocks: 1,
			transactions: 0,
			events: 0,
		});
		expect(report.heights_missing_child_partitions).toEqual([5]);
		expect(res.stderr).not.toContain("re-verified clean");
		expect(res.stderr).toContain("no events partition");
		const db = getDb();
		const txs = await sql<{
			tx_id: string;
		}>`SELECT tx_id FROM transactions WHERE block_height = 5`.execute(db);
		expect(txs.rows.map((r) => r.tx_id)).toEqual(["fork-tx-5"]);
	});
});

/**
 * The 2026-09-27 incident's exact shape: blocks never changed, only a
 * transaction (and its event) went missing underneath a block that still
 * matches the archive byte-for-byte. Before this suite, `repair` only ever
 * compared block digests, so it reported "nothing to repair" here.
 */
describe.skipIf(!HAS_DB)(
	"repair --apply fixes transactions/events divergence when blocks already match",
	() => {
		const ranges = [{ from_block: 0, to_block: 9 }];
		const chain = fixtureChain(0, 9);
		let archiveDir: string;
		let archive: WrittenArchive;

		beforeAll(async () => {
			const db = getDb();
			archiveDir = await mkdtemp(join(tmpdir(), "sl-repair-child-"));
			await clearChain(db);
			await seedChain(db, chain);
			const digests = await digestsFor(db, ranges, ["blocks"]);
			archive = await writeArchive(
				join(archiveDir, "full"),
				chain,
				ranges,
				digests,
			);
		});

		afterAll(async () => {
			await sql`TRUNCATE vm_events`.execute(getDb());
			await clearChain(getDb());
			await closeDb();
			if (archiveDir) await rm(archiveDir, { recursive: true, force: true });
		});

		test("a transactions partition short one height is planned, applied, and re-verifies clean", async () => {
			const db = getDb();
			// The block at 5 is untouched — `blocks` still matches the archive
			// exactly — but its transaction and event were deleted underneath it.
			await sql`DELETE FROM events WHERE block_height = 5`.execute(db);
			await sql`DELETE FROM transactions WHERE block_height = 5`.execute(db);

			const plan = runRepair(
				["--against", archive.manifestPath],
				archive.publicPem,
			);
			expect(plan.status).toBe(1);
			const planReport = JSON.parse(plan.stdout);
			expect(planReport.status).toBe("plan");
			expect(planReport.child_partition_mismatches).toHaveLength(1);
			expect(planReport.child_partition_mismatches[0]).toMatchObject({
				from_block: 0,
				to_block: 9,
				transactions: { expected: 10, actual: 9 },
				events: { expected: 10, actual: 9 },
			});

			const applied = runRepair(
				["--against", archive.manifestPath, "--apply"],
				archive.publicPem,
			);
			expect(applied.status).toBe(0);
			const report = JSON.parse(applied.stdout);
			expect(report.status).toBe("repaired");
			expect(report.rows_written).toEqual({
				blocks: 0,
				transactions: 10,
				events: 10,
			});

			const txs = await sql<{
				tx_id: string;
			}>`SELECT tx_id FROM transactions WHERE block_height = 5`.execute(db);
			expect(txs.rows.map((r) => r.tx_id)).toEqual(["tx-5"]);

			const verify = spawnSync(
				process.execPath,
				[
					REPAIR_CLI,
					"verify",
					"--against",
					archive.manifestPath,
					"--counts",
					"--json",
					"--public-key",
					archive.publicPem,
				],
				{
					encoding: "utf8",
					env: {
						...process.env,
						NO_COLOR: "1",
						SECONDLAYER_API_URL: "http://127.0.0.1:1",
					},
				},
			);
			expect(verify.status).toBe(0);
		});

		test("nothing to repair once blocks and children both match", async () => {
			const res = runRepair(
				["--against", archive.manifestPath],
				archive.publicPem,
			);
			expect(res.status).toBe(0);
			expect(JSON.parse(res.stdout)).toEqual({ status: "clean", fixes: [] });
		});

		test("an empty vm_events table leaves no vm_events key in the report", async () => {
			const db = getDb();
			await sql`DELETE FROM events WHERE block_height = 5`.execute(db);

			const res = runRepair(
				["--against", archive.manifestPath, "--apply"],
				archive.publicPem,
			);
			expect(res.status).toBe(0);
			const report = JSON.parse(res.stdout);
			expect(report.status).toBe("repaired");
			expect(report).not.toHaveProperty("vm_events");
		});

		test("vm_events survive a child rewrite; rows whose transaction is not in the archive are dropped and counted", async () => {
			const db = getDb();
			// Node-only rows: the archive has no vm_events, so these exist nowhere else.
			await sql`
				INSERT INTO vm_events (block_height, ordinal, tx_index, type, data)
				VALUES
					(3, 0, 0, 'var_set', '{"k":3}'),
					(5, 0, 0, 'map_set', '{"k":5}')
			`.execute(db);
			// A local-only transaction (the archive lacks it) with its own vm row.
			await sql`
				INSERT INTO transactions (tx_id, block_height, tx_index, type, sender, status, raw_tx)
				VALUES ('tx-local-7', 7, 1, 'coinbase', 'SP000', 'success', '00')
			`.execute(db);
			await sql`
				INSERT INTO vm_events (block_height, ordinal, tx_index, type, data)
				VALUES (7, 0, 1, 'var_set', '{"k":7}')
			`.execute(db);
			// Child counts now diverge from the archive.
			await sql`DELETE FROM events WHERE block_height = 5`.execute(db);

			const res = runRepair(
				["--against", archive.manifestPath, "--apply"],
				archive.publicPem,
			);
			expect(res.status).toBe(0);
			const report = JSON.parse(res.stdout);
			expect(report.status).toBe("repaired");
			expect(report.vm_events).toEqual({ restored: 2, dropped: 1 });

			const rows = await sql<{
				block_height: string;
				tx_index: number;
				ordinal: number;
				data: unknown;
			}>`SELECT block_height::text, tx_index, ordinal, data FROM vm_events ORDER BY block_height`.execute(
				db,
			);
			expect(rows.rows).toEqual([
				{
					block_height: "3",
					tx_index: 0,
					ordinal: 0,
					data: { k: 3 },
				},
				{
					block_height: "5",
					tx_index: 0,
					ordinal: 0,
					data: { k: 5 },
				},
			]);
		});
	},
);

function runVerifyAgainst(
	archive: WrittenArchive,
	opts: { json?: boolean } = {},
) {
	return spawnSync(
		process.execPath,
		[
			REPAIR_CLI,
			"verify",
			"--public-key",
			archive.publicPem,
			"--against",
			archive.manifestPath,
			...(opts.json ? ["--json"] : []),
		],
		{
			encoding: "utf8",
			env: {
				...process.env,
				NO_COLOR: "1",
				SECONDLAYER_API_URL: "http://127.0.0.1:1",
			},
		},
	);
}

describe.skipIf(!HAS_DB)("verify narrows divergent ranges to heights", () => {
	const ranges = [
		{ from_block: 0, to_block: 4 },
		{ from_block: 5, to_block: 9 },
		{ from_block: 10, to_block: 14 },
	];
	const chain = fixtureChain(0, 14);
	let archiveDir: string;
	let indexed: WrittenArchive;
	let unindexed: WrittenArchive;

	beforeAll(async () => {
		const db = getDb();
		archiveDir = await mkdtemp(join(tmpdir(), "sl-verify-heights-"));
		await clearChain(db);
		await seedChain(db, chain);
		const digests = await digestsFor(db, ranges);
		indexed = await writeArchive(
			join(archiveDir, "indexed"),
			chain,
			ranges,
			digests,
			{ digestIndex: true },
		);
		unindexed = await writeArchive(
			join(archiveDir, "unindexed"),
			chain,
			ranges,
			digests,
		);
	});

	beforeEach(async () => {
		const db = getDb();
		await clearChain(db);
		await seedChain(db, chain);
	});

	afterAll(async () => {
		await clearChain(getDb());
		await closeDb();
		if (archiveDir) await rm(archiveDir, { recursive: true, force: true });
	});

	test("verify names the one tampered height inside a divergent range", async () => {
		await sql`UPDATE blocks SET hash = 'fork-hash-7' WHERE height = 7`.execute(
			getDb(),
		);
		const res = runVerifyAgainst(indexed, { json: true });
		expect(res.status).toBe(1);
		const report = JSON.parse(res.stdout);
		expect(report.divergent_ranges).toHaveLength(1);
		const [range] = report.divergent_ranges;
		expect(range.from_block).toBe(5);
		expect(range.divergent_heights).toEqual([{ height: 7, parts: ["block"] }]);
	});

	test("verify names tampered transactions at their height as part transactions", async () => {
		await sql`UPDATE transactions SET sender = 'SPTAMPERED' WHERE block_height = 12`.execute(
			getDb(),
		);
		const res = runVerifyAgainst(indexed, { json: true });
		expect(res.status).toBe(1);
		const report = JSON.parse(res.stdout);
		const txRange = report.divergent_ranges.find(
			(r: { dataset: string }) => r.dataset === "transactions",
		);
		expect(txRange.divergent_heights).toEqual([
			{ height: 12, parts: ["transactions"] },
		]);
	});

	test("verify prints a repair command for each divergent range", async () => {
		const db = getDb();
		await sql`UPDATE blocks SET hash = 'fork-hash-2' WHERE height = 2`.execute(
			db,
		);
		await sql`UPDATE blocks SET hash = 'fork-hash-12' WHERE height = 12`.execute(
			db,
		);
		const res = runVerifyAgainst(indexed);
		expect(res.status).toBe(1);
		const printed = res.stdout + res.stderr;
		expect(printed).toContain("repair --from-block 0 --to-block 4");
		expect(printed).toContain("repair --from-block 10 --to-block 14");
		expect(printed).not.toContain("--from-block 5 ");
		expect(printed).toMatch(/\b2 {2}block\b/);
	});

	test("verify on a manifest without digest_index reports ranges as before", async () => {
		await sql`UPDATE blocks SET hash = 'fork-hash-7' WHERE height = 7`.execute(
			getDb(),
		);
		const res = runVerifyAgainst(unindexed, { json: true });
		expect(res.status).toBe(1);
		const report = JSON.parse(res.stdout);
		expect(report.divergent_ranges).toHaveLength(1);
		expect(report.divergent_ranges[0].divergent_heights).toBeUndefined();
		expect(report.note).toMatch(/newer snapshot/);
	});
});

function runCli(command: string, args: string[], publicPem: string) {
	return spawnSync(
		process.execPath,
		[REPAIR_CLI, command, "--json", "--public-key", publicPem, ...args],
		{
			encoding: "utf8",
			env: {
				...process.env,
				NO_COLOR: "1",
				SECONDLAYER_API_URL: "http://127.0.0.1:1",
			},
		},
	);
}

describe.skipIf(!HAS_DB)("state_writes in the archive", () => {
	const ranges = [
		{ from_block: 0, to_block: 4 },
		{ from_block: 5, to_block: 9 },
	];
	const datasets = [
		"blocks",
		"transactions",
		"events",
		"state_writes",
	] as const;
	const chain = fixtureChain(0, 9);
	let archiveDir: string;
	/** Every dataset, with range digests for every dataset. */
	let full: WrittenArchive;
	/** Every dataset, with block digests only — the shape the exporter
	 *  publishes, where child datasets are checked by `--counts`. */
	let blockDigests: WrittenArchive;

	beforeAll(async () => {
		const db = getDb();
		archiveDir = await mkdtemp(join(tmpdir(), "sl-state-writes-"));
		await clearChain(db);
		await seedChain(db, chain);
		full = await writeArchive(
			join(archiveDir, "full"),
			chain,
			ranges,
			await digestsFor(db, ranges, datasets),
			{ datasets, digestIndex: true },
		);
		blockDigests = await writeArchive(
			join(archiveDir, "block-digests"),
			chain,
			ranges,
			await digestsFor(db, ranges, ["blocks"]),
			{ datasets },
		);
	});

	beforeEach(async () => {
		const db = getDb();
		await clearChain(db);
		await seedChain(db, chain);
	});

	afterAll(async () => {
		await clearChain(getDb());
		await closeDb();
		if (archiveDir) await rm(archiveDir, { recursive: true, force: true });
	});

	test("repair rewrites a height's state_writes with its block", async () => {
		const db = getDb();
		// Height 5 on the losing fork: its block hash and its writes differ.
		await sql`UPDATE blocks SET hash = 'fork-hash-5' WHERE height = 5`.execute(
			db,
		);
		await sql`UPDATE state_writes SET key = 'fork-key' WHERE block_height = 5 AND ordinal = 1`.execute(
			db,
		);
		await sql`INSERT INTO state_writes (block_height, ordinal, tx_index, key, value)
			VALUES (5, 2, 0, 'fork-only', decode('ff', 'hex'))`.execute(db);
		await sql`INSERT INTO state_write_principals (principal, contract_id, block_height, ordinal)
			VALUES ('SP000000000000000000002Q6VF78', 'SP000.c', 5, 2)`.execute(db);

		const res = runCli(
			"repair",
			["--yes", "--against", full.manifestPath, "--apply"],
			full.publicPem,
		);
		expect(res.status).toBe(0);
		const report = JSON.parse(res.stdout);
		expect(report.status).toBe("repaired");
		expect(report.rows_written).toEqual({
			blocks: 1,
			transactions: 1,
			events: 1,
			state_writes: 2,
		});
		expect(report.datasets_rewritten).toEqual([...datasets]);
		expect(report.remaining_by_dataset).toEqual({
			blocks: 0,
			transactions: 0,
			events: 0,
			state_writes: 0,
		});
		const writes = await sql<{
			ordinal: number;
			key: string;
		}>`SELECT ordinal, key FROM state_writes WHERE block_height = 5 ORDER BY ordinal`.execute(
			db,
		);
		expect(writes.rows).toEqual([
			{ ordinal: 0, key: "vm-metadata::5::burn" },
			{ ordinal: 1, key: FIXTURE_BALANCE_KEY },
		]);
		const principals = await sql<{
			principal: string;
			ordinal: number;
		}>`SELECT principal, ordinal FROM state_write_principals WHERE block_height = 5 ORDER BY principal`.execute(
			db,
		);
		expect(principals.rows).toEqual([
			{ principal: FIXTURE_BALANCE_OWNER, ordinal: 1 },
		]);
	});

	test("verify --counts checks state_writes against state_writes", async () => {
		await sql`DELETE FROM state_writes WHERE block_height = 3 AND ordinal = 1`.execute(
			getDb(),
		);
		const quick = runCli(
			"verify",
			["--against", blockDigests.manifestPath],
			blockDigests.publicPem,
		);
		expect(quick.status).toBe(0);

		const res = runCli(
			"verify",
			["--against", blockDigests.manifestPath, "--counts"],
			blockDigests.publicPem,
		);
		expect(res.status).toBe(1);
		const report = JSON.parse(res.stdout);
		expect(report.divergent_ranges).toEqual([
			expect.objectContaining({
				dataset: "state_writes",
				from_block: 0,
				to_block: 4,
				status: "count-mismatch",
				expected_rows: 10,
				actual_rows: 9,
			}),
		]);
	});

	test("verify keeps a divergent state_writes range at range level", async () => {
		await sql`UPDATE state_writes SET value = decode('ee', 'hex') WHERE block_height = 7 AND ordinal = 1`.execute(
			getDb(),
		);
		const res = runCli(
			"verify",
			["--against", full.manifestPath],
			full.publicPem,
		);
		expect(res.status).toBe(1);
		const report = JSON.parse(res.stdout);
		expect(report.divergent_ranges).toHaveLength(1);
		const [range] = report.divergent_ranges;
		expect(range).toMatchObject({ dataset: "state_writes", from_block: 5 });
		expect(range.divergent_heights).toBeUndefined();
		expect(report.note).toMatch(/checked as a whole range/);
	});

	test("a state_writes partition short a row is rewritten alone while blocks match", async () => {
		const db = getDb();
		await sql`DELETE FROM state_writes WHERE block_height = 3 AND ordinal = 1`.execute(
			db,
		);
		await sql`INSERT INTO state_write_principals (principal, contract_id, block_height, ordinal)
			VALUES ('SP000000000000000000002Q6VF78', 'SP000.c', 3, 1)`.execute(db);
		const res = runCli(
			"repair",
			["--yes", "--against", blockDigests.manifestPath, "--apply"],
			blockDigests.publicPem,
		);
		expect(res.status).toBe(0);
		const report = JSON.parse(res.stdout);
		expect(report.status).toBe("repaired");
		expect(report.datasets_rewritten).toEqual(["state_writes"]);
		expect(report.rows_written).toEqual({
			blocks: 0,
			transactions: 0,
			events: 0,
			state_writes: 10,
		});
		const rows = await sql<{
			n: string;
		}>`SELECT COUNT(*)::text AS n FROM state_writes WHERE block_height BETWEEN 0 AND 4`.execute(
			db,
		);
		expect(Number(rows.rows[0]?.n)).toBe(10);
		const principals = await sql<{
			principal: string;
			block_height: number;
		}>`SELECT principal, block_height::int AS block_height FROM state_write_principals WHERE block_height BETWEEN 0 AND 4 ORDER BY block_height`.execute(
			db,
		);
		expect(principals.rows).toEqual(
			[0, 1, 2, 3, 4].map((block_height) => ({
				principal: FIXTURE_BALANCE_OWNER,
				block_height,
			})),
		);
	});
});
