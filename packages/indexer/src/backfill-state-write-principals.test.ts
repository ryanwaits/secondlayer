import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { getRawClient } from "@secondlayer/shared/db";
import { runStateWritePrincipalBackfill } from "./backfill-state-write-principals.ts";

const HAS_DB = !!process.env.DATABASE_URL;
const FROM = 990_583;
const TO = FROM + 4;
const OWNER = "SP182A5TQC0E1BNPKKXQW5Y17ACJC0PNM007AKY4Q";
const BALANCE = `vm::SP3.token::2::coin::{"Standard":[22,[80,37,23,87,96,28,21,214,211,159,111,194,248,39,83,36,192,90,180,0]]}`;

describe.skipIf(!HAS_DB)("state-write principal backfill", () => {
	const sql = HAS_DB ? getRawClient("source") : null;

	async function clean() {
		await sql?.unsafe("DELETE FROM blocks WHERE height BETWEEN $1 AND $2", [
			FROM,
			TO,
		]);
	}

	beforeEach(async () => {
		if (!sql) throw new Error("missing db");
		await clean();
		for (let height = FROM; height <= TO; height++) {
			await sql.unsafe(
				"INSERT INTO blocks (height, hash, parent_hash, burn_block_height, timestamp) VALUES ($1, $2, $3, $1, 1700000000)",
				[height, `0xbf${height}`, `0xbf${height - 1}`],
			);
			await sql.unsafe(
				"INSERT INTO state_writes (block_height, ordinal, tx_index, key, value) VALUES ($1, 0, 0, $2, '\\x01'), ($1, 1, 0, $3, '\\x01')",
				[height, BALANCE, `vm::SP3.token::1::v${height}`],
			);
		}
	});

	afterAll(clean);

	async function sideRows(): Promise<number> {
		if (!sql) throw new Error("missing db");
		const [row] = await sql.unsafe(
			"SELECT count(*)::int AS n FROM state_write_principals WHERE block_height BETWEEN $1 AND $2 AND principal = $3",
			[FROM, TO, OWNER],
		);
		return Number(row?.n);
	}

	test("walks the range in height batches and a second run inserts nothing", async () => {
		if (!sql) throw new Error("missing db");
		const lines: string[] = [];
		const first = await runStateWritePrincipalBackfill(
			sql,
			{ from: FROM, to: TO },
			{ batchHeights: 2, log: (line) => lines.push(line) },
		);
		expect(first).toEqual({
			from: FROM,
			to: TO,
			inserted: 5,
			lastFinishedHeight: TO,
		});
		expect(lines).toHaveLength(3);
		expect(lines[2]).toContain(`last finished height ${TO}`);

		const second = await runStateWritePrincipalBackfill(
			sql,
			{ from: FROM, to: TO },
			{ batchHeights: 2 },
		);
		expect(second.inserted).toBe(0);
		expect(await sideRows()).toBe(5);
	});

	test("the command fills only --from through --to and resumes where it stopped", () => {
		const run = (from: number, to: number) =>
			spawnSync(
				process.execPath,
				[
					join(import.meta.dir, "backfill-state-write-principals.ts"),
					"--from",
					String(from),
					"--to",
					String(to),
				],
				{ encoding: "utf8", env: process.env },
			);
		const head = run(FROM, FROM + 1);
		expect(head.status).toBe(0);
		expect(head.stdout).toContain("done: 2 rows inserted");
		const rest = run(FROM, TO);
		expect(rest.status).toBe(0);
		expect(rest.stdout).toContain("done: 3 rows inserted");
	});

	test("the command refuses an unknown argument", () => {
		const res = spawnSync(
			process.execPath,
			[join(import.meta.dir, "backfill-state-write-principals.ts"), "--apply"],
			{ encoding: "utf8", env: process.env },
		);
		expect(res.status).toBe(1);
		expect(res.stderr).toContain("unknown argument --apply");
	});
});
