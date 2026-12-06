import { createHash, generateKeyPairSync } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { ParquetSchema, ParquetWriter } from "@dsnp/parquetjs";
import { assertNeverDataset } from "@secondlayer/shared/archive/datasets";
import {
	PerHeightDigestAccumulator,
	type PerHeightDigestRow,
} from "@secondlayer/shared/archive/per-height-digest";
import type {
	RangeDigest,
	RangeDigestDataset,
} from "@secondlayer/shared/archive/range-digest";
import { computeRangeDigest } from "@secondlayer/shared/archive/range-digest";
import {
	SEMANTIC_DIGEST_SPEC_V1,
	semanticDigest,
} from "@secondlayer/shared/archive/semantic-digest";
import type { getDb } from "@secondlayer/shared/db";
import { sql } from "@secondlayer/shared/db";
import { signStreamsBulkManifest } from "@secondlayer/shared/streams-bulk-manifest";

/**
 * A tiny signed archive on disk plus the rows it was cut from, for the
 * database-gated bootstrap and repair suites. One block, one transaction, one
 * event and two state writes (one block-level, one from the transaction) per
 * height; partition boundaries are shared across datasets the way the
 * publisher cuts them. Archives carry the core three datasets unless a test
 * asks for `state_writes`, the way an archive cut before it was collected
 * does.
 */

export type FixtureBlock = {
	height: number;
	hash: string;
	parent_hash: string;
	burn_block_height: number;
	burn_block_hash: string | null;
	index_block_hash: string | null;
	timestamp: number;
};

export type FixtureTx = {
	tx_id: string;
	block_height: number;
	tx_index: number;
	type: string;
	sender: string;
	status: string;
	contract_id: string | null;
	function_name: string | null;
	function_args_json: string | null;
	raw_result: string | null;
	raw_tx: string;
};

export type FixtureEvent = {
	tx_id: string;
	block_height: number;
	event_index: number;
	event_type: string;
	data_json: string;
};

export type FixtureStateWrite = {
	block_height: number;
	ordinal: number;
	tx_index: number | null;
	key: string;
	value_hex: string;
};

export type FixtureChain = {
	blocks: FixtureBlock[];
	transactions: FixtureTx[];
	events: FixtureEvent[];
	state_writes: FixtureStateWrite[];
};

/** The datasets an archive carried before `state_writes` existed. */
export const CORE_DATASETS = ["blocks", "transactions", "events"] as const;

export const FIXTURE_BALANCE_OWNER =
	"SP182A5TQC0E1BNPKKXQW5Y17ACJC0PNM007AKY4Q";
export const FIXTURE_BALANCE_KEY = `vm::SP000.c::2::t::{"Standard":[22,[80,37,23,87,96,28,21,214,211,159,111,194,248,39,83,36,192,90,180,0]]}`;

export function fixtureChain(
	fromHeight: number,
	toHeight: number,
): FixtureChain {
	const chain: FixtureChain = {
		blocks: [],
		transactions: [],
		events: [],
		state_writes: [],
	};
	for (let h = fromHeight; h <= toHeight; h++) {
		chain.blocks.push({
			height: h,
			hash: `hash-${h}`,
			parent_hash: h === 0 ? "genesis" : `hash-${h - 1}`,
			burn_block_height: 100_000 + h,
			burn_block_hash: null,
			index_block_hash: null,
			timestamp: 1_700_000_000 + h,
		});
		chain.transactions.push({
			tx_id: `tx-${h}`,
			block_height: h,
			tx_index: 0,
			type: "coinbase",
			sender: "SP000",
			status: "success",
			contract_id: null,
			function_name: null,
			function_args_json: null,
			raw_result: null,
			raw_tx: "00",
		});
		chain.events.push({
			tx_id: `tx-${h}`,
			block_height: h,
			event_index: 0,
			event_type: "stx_transfer",
			data_json: JSON.stringify({ amount: String(h) }),
		});
		chain.state_writes.push(
			{
				block_height: h,
				ordinal: 0,
				tx_index: null,
				key: `vm-metadata::${h}::burn`,
				value_hex: "00",
			},
			{
				block_height: h,
				ordinal: 1,
				tx_index: 0,
				key: FIXTURE_BALANCE_KEY,
				value_hex: h.toString(16).padStart(4, "0"),
			},
		);
	}
	return chain;
}

const STRING = { type: "UTF8" } as const;
const INT32 = { type: "INT32" } as const;
const INT64 = { type: "INT64" } as const;

function schemaFor(dataset: RangeDigestDataset): ParquetSchema {
	switch (dataset) {
		case "blocks":
			return new ParquetSchema({
				height: INT64,
				hash: STRING,
				parent_hash: STRING,
				burn_block_height: INT64,
				burn_block_hash: { ...STRING, optional: true },
				index_block_hash: { ...STRING, optional: true },
				timestamp: INT64,
			});
		case "transactions":
			return new ParquetSchema({
				tx_id: STRING,
				block_height: INT64,
				tx_index: INT32,
				type: STRING,
				sender: STRING,
				status: STRING,
				contract_id: { ...STRING, optional: true },
				function_name: { ...STRING, optional: true },
				function_args_json: { ...STRING, optional: true },
				raw_result: { ...STRING, optional: true },
				raw_tx: STRING,
			});
		case "events":
			return new ParquetSchema({
				tx_id: STRING,
				block_height: INT64,
				event_index: INT32,
				event_type: STRING,
				data_json: STRING,
			});
		case "state_writes":
			return new ParquetSchema({
				block_height: INT64,
				ordinal: INT32,
				tx_index: { ...INT32, optional: true },
				key: STRING,
				value_hex: STRING,
			});
		default:
			return assertNeverDataset(dataset);
	}
}

/**
 * The per-height sidecar rows for a range, derived from fixture rows alone
 * (no database): the same row digests, fed to the same accumulator, in the
 * exporter's order.
 */
export function fixtureHeightRows(
	chain: FixtureChain,
	range: { from_block: number; to_block: number },
): PerHeightDigestRow[] {
	const inRange = (h: number) => h >= range.from_block && h <= range.to_block;
	const accumulator = new PerHeightDigestAccumulator();
	for (const b of chain.blocks.filter((r) => inRange(r.height))) {
		accumulator.setBlockDigest(b.height, semanticDigest.v1.block(b));
	}
	const txs = chain.transactions
		.filter((t) => inRange(t.block_height))
		.sort(
			(a, b) =>
				a.block_height - b.block_height ||
				a.tx_index - b.tx_index ||
				a.tx_id.localeCompare(b.tx_id),
		);
	for (const t of txs) {
		accumulator.appendTransactionDigest(
			t.block_height,
			semanticDigest.v1.transaction({
				tx_id: t.tx_id,
				block_height: t.block_height,
				tx_index: t.tx_index,
				type: t.type,
				sender: t.sender,
				status: t.status,
				contract_id: t.contract_id,
				function_name: t.function_name,
				function_args: t.function_args_json
					? JSON.parse(t.function_args_json)
					: null,
				raw_result: t.raw_result,
				raw_tx: t.raw_tx,
			}),
		);
	}
	const events = chain.events
		.filter((e) => inRange(e.block_height))
		.sort(
			(a, b) =>
				a.block_height - b.block_height ||
				a.event_index - b.event_index ||
				a.tx_id.localeCompare(b.tx_id),
		);
	for (const e of events) {
		accumulator.appendEventDigest(
			e.block_height,
			semanticDigest.v1.event({
				tx_id: e.tx_id,
				block_height: e.block_height,
				event_index: e.event_index,
				type: e.event_type,
				data: JSON.parse(e.data_json),
			}),
		);
	}
	return accumulator.drain(range.from_block, range.to_block);
}

const DIGEST_INDEX_SCHEMA = new ParquetSchema({
	height: INT64,
	block_digest: STRING,
	transactions_rollup: { ...STRING, optional: true },
	events_rollup: { ...STRING, optional: true },
});

export async function seedChain(
	db: ReturnType<typeof getDb>,
	chain: FixtureChain,
): Promise<void> {
	for (const b of chain.blocks) {
		await sql`INSERT INTO blocks (height, hash, parent_hash, burn_block_height, burn_block_hash, index_block_hash, timestamp, canonical)
			VALUES (${b.height}, ${b.hash}, ${b.parent_hash}, ${b.burn_block_height}, ${b.burn_block_hash}, ${b.index_block_hash}, ${b.timestamp}, true)`.execute(
			db,
		);
	}
	for (const t of chain.transactions) {
		await sql`INSERT INTO transactions (tx_id, block_height, tx_index, type, sender, status, contract_id, function_name, raw_tx)
			VALUES (${t.tx_id}, ${t.block_height}, ${t.tx_index}, ${t.type}, ${t.sender}, ${t.status}, ${t.contract_id}, ${t.function_name}, ${t.raw_tx})`.execute(
			db,
		);
	}
	for (const e of chain.events) {
		await sql`INSERT INTO events (tx_id, block_height, event_index, type, data)
			VALUES (${e.tx_id}, ${e.block_height}, ${e.event_index}, ${e.event_type}, ${e.data_json}::text::jsonb)`.execute(
			db,
		);
	}
	for (const w of chain.state_writes) {
		await sql`INSERT INTO state_writes (block_height, ordinal, tx_index, key, value)
			VALUES (${w.block_height}, ${w.ordinal}, ${w.tx_index}, ${w.key}, decode(${w.value_hex}, 'hex'))`.execute(
			db,
		);
	}
}

export async function clearChain(db: ReturnType<typeof getDb>): Promise<void> {
	await sql`TRUNCATE state_writes, events, transactions, blocks, index_progress, sync_scopes CASCADE`.execute(
		db,
	);
}

export type WrittenArchive = {
	manifestPath: string;
	publicPem: string;
	root: string;
};

/**
 * Write the archive the way the publisher lays it out: `<root>/<dataset>/…`
 * partitions and a signed `<root>/snapshots/<digest>.json`. `digests` are
 * the range digests the manifest publishes; compute them from a database
 * that holds the fixture rows so they describe exactly this chain.
 */
export async function writeArchive(
	root: string,
	chain: FixtureChain,
	ranges: readonly { from_block: number; to_block: number }[],
	digests: readonly RangeDigest[],
	options: {
		datasets?: readonly RangeDigestDataset[];
		/** Also write `digests/` sidecars and register them as `digest_index`. */
		digestIndex?: boolean;
	} = {},
): Promise<WrittenArchive> {
	const datasets = options.datasets ?? CORE_DATASETS;
	const partitions: Array<Record<string, unknown>> = [];
	for (const dataset of datasets) {
		await mkdir(join(root, dataset), { recursive: true });
		for (const range of ranges) {
			const rows = (chain[dataset] as Array<Record<string, unknown>>).filter(
				(r) => {
					const h = Number(dataset === "blocks" ? r.height : r.block_height);
					return h >= range.from_block && h <= range.to_block;
				},
			);
			const relative = `${dataset}/${range.from_block}-${range.to_block}.parquet`;
			const path = join(root, relative);
			const writer = await ParquetWriter.openFile(schemaFor(dataset), path);
			for (const row of rows) await writer.appendRow(row);
			await writer.close();
			const bytes = await readFile(path);
			partitions.push({
				dataset,
				from_block: range.from_block,
				to_block: range.to_block,
				path: relative,
				row_count: rows.length,
				byte_size: bytes.length,
				sha256: createHash("sha256").update(bytes).digest("hex"),
			});
		}
	}

	const digestIndex: Array<Record<string, unknown>> = [];
	if (options.digestIndex) {
		await mkdir(join(root, "digests"), { recursive: true });
		for (const range of ranges) {
			const rows = fixtureHeightRows(chain, range);
			const tmp = join(root, "digests", `.tmp-${range.from_block}.parquet`);
			const writer = await ParquetWriter.openFile(DIGEST_INDEX_SCHEMA, tmp);
			for (const row of rows) await writer.appendRow({ ...row });
			await writer.close();
			const bytes = await readFile(tmp);
			const sha256 = createHash("sha256").update(bytes).digest("hex");
			const relative = `digests/${range.from_block}-${range.to_block}-${sha256.slice(0, 16)}.parquet`;
			await rename(tmp, join(root, relative));
			digestIndex.push({
				from_block: range.from_block,
				to_block: range.to_block,
				path: relative,
				row_count: rows.length,
				byte_size: bytes.length,
				sha256,
				digest_spec: SEMANTIC_DIGEST_SPEC_V1,
			});
		}
	}

	const { publicKey, privateKey } = generateKeyPairSync("ed25519");
	const privatePem = privateKey
		.export({ type: "pkcs8", format: "pem" })
		.toString();
	const publicPem = publicKey
		.export({ type: "spki", format: "pem" })
		.toString();
	const manifest = signStreamsBulkManifest(
		{
			network: "mainnet",
			coverage: {
				from_block: Math.min(...ranges.map((r) => r.from_block)),
				to_block: Math.max(...ranges.map((r) => r.to_block)),
			},
			partitions,
			...(options.digestIndex ? { digest_index: digestIndex } : {}),
			range_digests: digests,
		},
		privatePem,
	);
	await mkdir(join(root, "snapshots"), { recursive: true });
	const digest = createHash("sha256")
		.update(JSON.stringify(manifest))
		.digest("hex");
	const manifestPath = join(root, "snapshots", `${digest}.json`);
	await writeFile(manifestPath, JSON.stringify(manifest));
	return { manifestPath, publicPem, root };
}

export async function digestsFor(
	db: ReturnType<typeof getDb>,
	ranges: readonly { from_block: number; to_block: number }[],
	datasets: readonly RangeDigestDataset[] = CORE_DATASETS,
): Promise<RangeDigest[]> {
	const out: RangeDigest[] = [];
	for (const dataset of datasets) {
		for (const range of ranges) {
			out.push(
				await computeRangeDigest(db, dataset, range.from_block, range.to_block),
			);
		}
	}
	return out;
}
