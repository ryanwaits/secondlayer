#!/usr/bin/env bun
/**
 * Devnet reorg smoke: a real Stacks reorg, end to end, down to the webhook.
 *
 *   bun scripts/devnet/reorg-smoke.ts [--keep]
 *
 * Prerequisites: docker (Docker Desktop / OrbStack), clarinet 3.x on PATH, and
 * free host ports 13700, 13800, 15432, 18999, 18443-18444, 20443-20445,
 * 28332-28333.
 *
 * Steps:
 *   1. Build this checkout and start the OSS stack (docker/oss compose + the
 *      devnet override) as compose project `sl-reorg-smoke`.
 *   2. `clarinet new` a scratch project and `clarinet devnet start` it with the
 *      node's event observer pointed at the stack's indexer.
 *   3. Subscribe a webhook (stx_transfer from wallet_1) to a receiver this
 *      script serves on :18999.
 *   4. Send the transfer and wait for its apply delivery.
 *   5. `invalidateblock` the burn block that elected the transfer's tenure on
 *      bitcoind and mine a longer burn branch. The node orphans that tenure
 *      (its tenure-change block plus the transfer's block: Nakamoto never puts
 *      mempool txs in a tenure's first block) and builds a replacement.
 *   6. Assert: the chain_reorgs row for the transfer's height (via
 *      /v1/streams/reorgs) orphans just that block and names its header hash as
 *      old_block_hash; the receiver gets a chain.reorg.rollback naming that
 *      height, hash and tx; the indexer's canonical block at the height is a
 *      different block on the node's chain.
 *
 * Prints PASS or FAIL, then tears down the devnet, the compose project (with
 * volumes) and the scratch dir. `--keep` leaves everything running.
 */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { $, type Subprocess } from "bun";
import { privateKeyToAccount } from "../../packages/stacks/src/accounts/index.ts";
import { devnet } from "../../packages/stacks/src/chains/index.ts";
import {
	buildTokenTransfer,
	serializeTransactionHex,
	signTransaction,
} from "../../packages/stacks/src/transactions/index.ts";

const REPO = resolve(import.meta.dir, "../..");
const OSS_DIR = join(REPO, "docker/oss");
const PROJECT = "sl-reorg-smoke";
const API = "http://127.0.0.1:13800";
const NODE_RPC = "http://127.0.0.1:20443";
const BITCOIN_RPC = "http://127.0.0.1:18443";
const RECEIVER_PORT = 18999;
const INSTANCE_TOKEN = "dev-instance-token";
const BURN_ADDRESS = "mjSrB3wS4xab3kYqFktwBzfTdPg367ZJ2d";

const WALLET_1_KEY =
	"7287ba251d44a4d3fd9276c88ce34c5c52a038955511cccaf77e61068649c17801";
const WALLET_2 = "ST2CY5V39NHDPWSXMW9QDT3HC3GD6Q6XX4CFRK9AG";

const keep = process.argv.includes("--keep");
const scratch = mkdtempSync(join(tmpdir(), `${PROJECT}-`));
const composeFiles = [
	"-f",
	join(OSS_DIR, "docker-compose.yml"),
	"-f",
	join(OSS_DIR, "docker-compose.devnet.yml"),
	"-f",
	join(scratch, "compose.smoke.yml"),
];
const composeEnv = {
	...process.env,
	POSTGRES_PASSWORD: "secondlayer",
	INSTANCE_TOKEN,
	API_PORT: "127.0.0.1:13800",
	INDEXER_PORT: "127.0.0.1:13700",
	POSTGRES_PORT: "127.0.0.1:15432",
	SECONDLAYER_VERSION: PROJECT,
};

type Delivery = { type: string; data: Record<string, unknown> };
type Block = { block_height: number; block_hash: string; parent_hash: string };
type BlockRow = Block & { burn_block_height: number; burn_block_hash: string };
type ReorgRow = {
	fork_point_height: number;
	old_block_hash?: string | null;
	orphaned_range: { from: string; to: string };
};

const deliveries: Delivery[] = [];
let clarinet: Subprocess | null = null;
const failures: string[] = [];

function log(message: string): void {
	console.log(`[${new Date().toISOString().slice(11, 19)}] ${message}`);
}

function check(label: string, ok: boolean, observed: unknown): void {
	console.log(
		`  ${ok ? "ok  " : "FAIL"} ${label}: ${JSON.stringify(observed)}`,
	);
	if (!ok) failures.push(label);
}

const bare = (hash: string) => hash.replace(/^0x/, "").toLowerCase();

async function waitFor<T>(
	label: string,
	timeoutMs: number,
	probe: () => Promise<T | null | undefined>,
	intervalMs = 2000,
): Promise<T> {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		const value = await probe().catch(() => null);
		if (value !== null && value !== undefined) return value;
		await Bun.sleep(intervalMs);
	}
	throw new Error(`timed out after ${timeoutMs / 1000}s waiting for ${label}`);
}

async function getJson<T>(url: string, init?: RequestInit): Promise<T> {
	const res = await fetch(url, init);
	if (!res.ok) throw new Error(`${url} -> ${res.status} ${await res.text()}`);
	return (await res.json()) as T;
}

async function bitcoin<T>(method: string, params: unknown[] = []): Promise<T> {
	const body = await getJson<{ result: T; error: unknown }>(BITCOIN_RPC, {
		method: "POST",
		headers: {
			authorization: `Basic ${btoa("devnet:devnet")}`,
			"content-type": "text/plain",
		},
		body: JSON.stringify({ jsonrpc: "1.0", id: PROJECT, method, params }),
	});
	if (body.error) throw new Error(`${method}: ${JSON.stringify(body.error)}`);
	return body.result;
}

async function nodeTip(): Promise<{ height: number; hash: string }> {
	const info = await getJson<{ stacks_tip_height: number; stacks_tip: string }>(
		`${NODE_RPC}/v2/info`,
	);
	return { height: info.stacks_tip_height, hash: bare(info.stacks_tip) };
}

async function evaluatorCursor(): Promise<number> {
	const out =
		await $`docker compose -p ${PROJECT} ${composeFiles} exec -T postgres psql -U secondlayer -tAc ${"SELECT last_processed_block FROM trigger_evaluator_state"}`
			.env(composeEnv)
			.quiet()
			.text();
	return Number(out.trim() || 0);
}

async function indexedBlocks(from: number, to: number): Promise<BlockRow[]> {
	const body = await getJson<{ blocks: BlockRow[] }>(
		`${API}/v1/index/blocks?from_height=${from}&to_height=${to}&limit=200`,
	);
	return body.blocks;
}

async function reorgs(): Promise<ReorgRow[]> {
	const body = await getJson<{ reorgs: ReorgRow[] }>(
		`${API}/v1/streams/reorgs?since=1970-01-01T00:00:00Z&limit=100`,
	);
	return body.reorgs;
}

function startReceiver() {
	return Bun.serve({
		port: RECEIVER_PORT,
		hostname: "0.0.0.0",
		async fetch(req) {
			const delivery = (await req.json()) as Delivery;
			deliveries.push(delivery);
			log(`receiver <- ${delivery.type}`);
			return new Response("ok");
		},
	});
}

async function startStack(): Promise<void> {
	// docker/oss/docker-compose.yml hands the runtime ARCHIVE_SIGNING_PUBLIC_KEY,
	// BITCOIN_RPC_URL and BITCOIN_RPC_USERNAME, which the runtime's config guard
	// (packages/shared/src/runtime/config.ts) refuses as unknown keys. Unset them
	// so the one-box boots; drop this once the guard accepts them.
	writeFileSync(
		join(scratch, "compose.smoke.yml"),
		[
			"services:",
			"  secondlayer:",
			"    environment:",
			"      ARCHIVE_SIGNING_PUBLIC_KEY: null",
			"      BITCOIN_RPC_URL: null",
			"      BITCOIN_RPC_USERNAME: null",
			"",
		].join("\n"),
	);
	log("building and starting the OSS stack");
	await $`docker compose -p ${PROJECT} ${composeFiles} up -d --build postgres secondlayer`
		.env(composeEnv)
		.quiet();
	await waitFor("api /health", 180_000, async () =>
		(await fetch(`${API}/health`)).ok ? true : null,
	);
}

async function startDevnet(): Promise<void> {
	log(`clarinet new ${PROJECT} in ${scratch}`);
	await $`clarinet new ${PROJECT} --disable-telemetry`.cwd(scratch).quiet();
	const project = join(scratch, PROJECT);
	const devnetToml = join(project, "settings/Devnet.toml");
	const toml = (await Bun.file(devnetToml).text())
		.replace(/^disable_stacks_(api|explorer) = false\n/gm, "")
		.replace(
			/^\[devnet\]\n/m,
			[
				"[devnet]",
				"disable_stacks_api = true",
				"disable_stacks_explorer = true",
				"disable_bitcoin_explorer = true",
				"disable_postgres = true",
				'stacks_node_events_observers = ["host.docker.internal:13700"]',
				"",
			].join("\n"),
		);
	if (!toml.includes("stacks_node_events_observers = ["))
		throw new Error(`unexpected clarinet Devnet.toml template: ${devnetToml}`);
	await Bun.write(devnetToml, toml);
	log("clarinet devnet start");
	clarinet = Bun.spawn(["clarinet", "devnet", "start", "--no-dashboard"], {
		cwd: project,
		stdout: Bun.file(join(scratch, "devnet.log")),
		stderr: "inherit",
	});
	const tip = await waitFor(
		"devnet node tip indexed",
		600_000,
		async () => {
			const node = await nodeTip();
			const [indexed] = await indexedBlocks(node.height, node.height);
			return node.height > 0 &&
				indexed &&
				bare(indexed.block_hash) === node.hash
				? node
				: null;
		},
		5000,
	);
	log(`devnet live: stacks tip ${tip.height} indexed`);
}

async function subscribe(sender: string): Promise<void> {
	const res = await fetch(`${API}/api/webhooks`, {
		method: "POST",
		headers: {
			authorization: `Bearer ${INSTANCE_TOKEN}`,
			"content-type": "application/json",
		},
		body: JSON.stringify({
			name: PROJECT,
			url: `http://host.docker.internal:${RECEIVER_PORT}/hook`,
			triggers: [{ type: "stx_transfer", sender }],
		}),
	});
	if (res.status !== 201)
		throw new Error(`webhook create -> ${res.status} ${await res.text()}`);
	log(`webhook subscribed: stx_transfer from ${sender}`);
}

async function sendTransfer(): Promise<string> {
	const account = privateKeyToAccount(WALLET_1_KEY, {
		addressVersion: devnet.addressVersion.singleSig,
	});
	const { nonce } = await getJson<{ nonce: number }>(
		`${NODE_RPC}/v2/accounts/${account.address}?proof=0`,
	);
	const signed = signTransaction(
		buildTokenTransfer({
			recipient: WALLET_2,
			amount: 1_000_000n,
			fee: 10_000n,
			nonce: BigInt(nonce),
			publicKey: account.publicKey,
			chain: devnet,
		}),
		WALLET_1_KEY,
	);
	const res = await fetch(`${NODE_RPC}/v2/transactions`, {
		method: "POST",
		headers: { "content-type": "application/octet-stream" },
		body: Buffer.from(serializeTransactionHex(signed), "hex"),
	});
	const body = await res.text();
	if (!res.ok) throw new Error(`broadcast -> ${res.status} ${body}`);
	return bare(JSON.parse(body) as string);
}

async function induceReorg(): Promise<void> {
	const account = privateKeyToAccount(WALLET_1_KEY, {
		addressVersion: devnet.addressVersion.singleSig,
	});
	await subscribe(account.address);

	// A fresh evaluator fast-forwards to the tip on its first tick, so a transfer
	// sent before it holds a cursor would be skipped as history.
	const subscribedAt = await nodeTip();
	await waitFor("trigger evaluator at the tip", 120_000, async () =>
		(await evaluatorCursor()) >= subscribedAt.height ? true : null,
	);

	const txid = await sendTransfer();
	log(`transfer broadcast: 0x${txid}`);
	const apply = await waitFor("apply delivery", 300_000, async () =>
		deliveries.find(
			(d) =>
				d.type === "chain.stx_transfer.apply" &&
				bare(String(d.data.tx_id)) === txid,
		),
	);
	const height = Number(apply.data.block_height);
	const orphanedHash = bare(String(apply.data.block_hash));
	log(`apply delivered: height ${height} hash 0x${orphanedHash}`);

	// Orphan the burn block that elected the transfer's tenure. Nakamoto keeps
	// mempool txs out of a tenure's first block, so the tenure orphans with its
	// tenure-change block too; the indexer settles that one height at a time and
	// writes one chain_reorgs row per height, the transfer's included.
	const tip = await nodeTip();
	const blocks = await indexedBlocks(height - 10, tip.height);
	const block = blocks.find((b) => b.block_height === height);
	if (!block) throw new Error(`block ${height} not indexed`);
	const tenure = blocks.filter(
		(b) => b.burn_block_hash === block.burn_block_hash,
	);
	const burnHeight = block.burn_block_height;
	const burnCount = await bitcoin<number>("getblockcount");
	log(
		`orphaning burn block ${burnHeight}: its tenure is stacks ${tenure[0]?.block_height}..${tenure.at(-1)?.block_height}; stacks tip ${tip.height}, burn tip ${burnCount}`,
	);
	await bitcoin("invalidateblock", [bare(block.burn_block_hash)]);
	await bitcoin("generatetoaddress", [
		burnCount - burnHeight + 2,
		BURN_ADDRESS,
	]);

	await assertReorg({ txid, height, orphanedHash });
}

async function assertReorg(input: {
	txid: string;
	height: number;
	orphanedHash: string;
}): Promise<void> {
	const { txid, height, orphanedHash } = input;

	const reorg = await waitFor("chain_reorgs row", 300_000, async () =>
		(await reorgs()).find(
			(r) =>
				r.fork_point_height === height &&
				bare(r.old_block_hash ?? "") === orphanedHash,
		),
	);
	const rollback = await waitFor(
		"chain.reorg.rollback delivery",
		180_000,
		async () =>
			deliveries.find(
				(d) =>
					d.type === "chain.reorg.rollback" &&
					JSON.stringify(d.data.orphaned ?? []).includes(txid),
			),
	);
	const tip = await waitFor("indexer at node tip", 120_000, async () => {
		const node = await nodeTip();
		const [indexed] = await indexedBlocks(node.height, node.height);
		return node.height > height &&
			indexed &&
			bare(indexed.block_hash) === node.hash
			? node
			: null;
	});
	const canonical = await indexedBlocks(height, tip.height);
	const byHeight = new Map(canonical.map((b) => [b.block_height, b]));
	let cursor = byHeight.get(tip.height);
	while (cursor && cursor.block_height > height) {
		const parent = byHeight.get(cursor.block_height - 1);
		cursor =
			parent && bare(parent.block_hash) === bare(cursor.parent_hash)
				? parent
				: undefined;
	}

	const orphaned = (rollback.data.orphaned ?? []) as Array<{
		tx_id: string | null;
		block_hash: string | null;
		block_height: number;
	}>;
	const entry = orphaned.find((o) => bare(o.tx_id ?? "") === txid);
	const reapply = deliveries.find(
		(d) =>
			d.type === "chain.stx_transfer.apply" &&
			bare(String(d.data.tx_id)) === txid &&
			bare(String(d.data.block_hash)) !== orphanedHash,
	);

	console.log("\nassertions");
	check(
		"chain_reorgs.old_block_hash = orphaned header hash",
		bare(reorg.old_block_hash ?? "") === orphanedHash,
		{
			fork_point_height: reorg.fork_point_height,
			old_block_hash: reorg.old_block_hash,
			orphaned_range: reorg.orphaned_range,
		},
	);
	check(
		"chain_reorgs row orphans exactly the transfer's block",
		reorg.orphaned_range.from === `${height}:0` &&
			reorg.orphaned_range.to.startsWith(`${height}:`),
		reorg.orphaned_range,
	);
	check(
		"rollback names the fork height",
		rollback.data.fork_point_height === height,
		{ fork_point_height: rollback.data.fork_point_height },
	);
	check(
		"rollback recalls the transfer at the orphaned block",
		entry !== undefined &&
			bare(entry.block_hash ?? "") === orphanedHash &&
			entry.block_height === height,
		{ orphaned, truncated: rollback.data.truncated },
	);
	check(
		"indexer canonical block at the height is a new block on the node's chain",
		cursor !== undefined &&
			cursor.block_height === height &&
			bare(cursor.block_hash) !== orphanedHash,
		{
			height,
			canonical: cursor?.block_hash ?? null,
			orphaned: `0x${orphanedHash}`,
			node_tip: { height: tip.height, hash: `0x${tip.hash}` },
		},
	);
	console.log(
		`  info re-apply on the new chain: ${
			reapply
				? JSON.stringify({
						block_height: reapply.data.block_height,
						block_hash: reapply.data.block_hash,
					})
				: "none (transfer not re-mined yet)"
		}`,
	);
	for (const row of await reorgs()) {
		console.log(
			`  info chain_reorgs: fork ${row.fork_point_height} old_block_hash ${row.old_block_hash} range ${row.orphaned_range.from}..${row.orphaned_range.to}`,
		);
	}
	const rollbacks = deliveries.filter((d) => d.type === "chain.reorg.rollback");
	console.log(`  info rollback deliveries: ${JSON.stringify(rollbacks)}`);
}

async function teardown(): Promise<void> {
	if (keep) {
		log(`--keep: leaving devnet, ${PROJECT} and ${scratch} running`);
		return;
	}
	log("tearing down");
	if (clarinet && clarinet.exitCode === null) {
		clarinet.kill("SIGINT");
		await Promise.race([clarinet.exited, Bun.sleep(60_000)]);
		if (clarinet.exitCode === null) clarinet.kill("SIGKILL");
	}
	const leftovers = (
		await $`docker ps -aq --filter name=${`.${PROJECT}.devnet`}`.quiet().text()
	)
		.split("\n")
		.filter(Boolean);
	if (leftovers.length > 0) await $`docker rm -f ${leftovers}`.quiet();
	await $`docker network rm ${`${PROJECT}.devnet`}`.quiet().nothrow();
	await $`docker compose -p ${PROJECT} ${composeFiles} down -v --remove-orphans`
		.env(composeEnv)
		.quiet()
		.nothrow();
	rmSync(scratch, { recursive: true, force: true });
}

const receiver = startReceiver();
for (const signal of ["SIGINT", "SIGTERM"] as const) {
	process.on(signal, async () => {
		receiver.stop(true);
		await teardown();
		process.exit(130);
	});
}
let crashed: unknown = null;
try {
	await startStack();
	await startDevnet();
	await induceReorg();
} catch (error) {
	crashed = error;
	console.error(`\nerror: ${error instanceof Error ? error.message : error}`);
} finally {
	receiver.stop(true);
	await teardown();
}

const passed = crashed === null && failures.length === 0;
console.log(`\n${passed ? "PASS" : "FAIL"} devnet reorg smoke`);
if (!passed && !keep) console.log("rerun with --keep to inspect the stack");
process.exit(passed ? 0 : 1);
