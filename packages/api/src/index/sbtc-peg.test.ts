import { beforeEach, describe, expect, test } from "bun:test";
import { getDb, sql } from "@secondlayer/shared/db";
import type { SbtcEventTopic } from "@secondlayer/shared/db";
import { SBTC_EVENT_TOPICS } from "@secondlayer/stacks/sbtc";
import {
	type ReadSbtcEventsParams,
	SBTC_SUMMARY_CACHE_STALE_MS,
	SBTC_SUMMARY_CACHE_TTL_MS,
	type SbtcDepositsReader,
	type SbtcEventsReader,
	type SbtcSummaryReader,
	type SbtcWithdrawalsReader,
	getSbtcDepositsResponse,
	getSbtcEventsResponse,
	getSbtcSummaryResponse,
	getSbtcWithdrawalsResponse,
	liveBtcConfirmations,
	readSbtcDepositByBitcoinTxid,
	readSbtcDeposits,
	readSbtcEvents,
	readSbtcSummary,
	readSbtcTokenSupply,
	readSbtcWithdrawalById,
	readSbtcWithdrawals,
	resetSbtcSummaryCache,
} from "./sbtc-peg.ts";
import type { IndexTip } from "./tip.ts";

const HAS_DB = !!process.env.DATABASE_URL;

// finalized_height deliberately below block_height so `?confirmed=true` clamps.
const TIP: IndexTip = {
	block_height: 30_000,
	finalized_height: 29_994,
	lag_seconds: 3,
};

function eventsParams(query: string) {
	return new URL(`http://localhost/v1/index/sbtc/events${query}`).searchParams;
}

const EMPTY_EVENTS: SbtcEventsReader = async () => ({
	events: [],
	next_cursor: null,
});
const EMPTY_DEPOSITS: SbtcDepositsReader = async () => ({
	deposits: [],
	next_cursor: null,
});
const NO_BTC_TIP = async () => 0;
const EMPTY_WITHDRAWALS: SbtcWithdrawalsReader = async () => ({
	withdrawals: [],
	next_cursor: null,
});

describe("liveBtcConfirmations", () => {
	test("counts from the confirming block to the Bitcoin tip", () => {
		// request 813: stored froze at 33188 while bitcoind reported 52445.
		expect(liveBtcConfirmations(33_188, 900_000, 952_444)).toBe(52_445);
	});

	test("never drops below the stored count when the tip trails bitcoind", () => {
		expect(liveBtcConfirmations(7, 900_000, 900_005)).toBe(7);
	});

	test("keeps the stored count when the block or tip is unknown", () => {
		expect(liveBtcConfirmations(2, null, 952_444)).toBe(2);
		expect(liveBtcConfirmations(6, 900_000, 0)).toBe(6);
		expect(liveBtcConfirmations(null, null, 952_444)).toBeNull();
	});
});

describe("sBTC peg helpers", () => {
	test("adds a notes hint when the sBTC decoder is disabled", async () => {
		const response = await getSbtcEventsResponse({
			query: eventsParams("?from_height=0"),
			tip: TIP,
			readSbtcEvents: EMPTY_EVENTS,
			decoderEnabled: false,
		});
		expect(response.events).toEqual([]);
		expect(response.notes).toContain("SBTC_DECODER_ENABLED");
	});

	test("omits notes when the decoder is enabled", async () => {
		const response = await getSbtcEventsResponse({
			query: eventsParams("?from_height=0"),
			tip: TIP,
			readSbtcEvents: EMPTY_EVENTS,
			decoderEnabled: true,
		});
		expect(response.notes).toBeUndefined();
	});

	test("a cursor past the tip returns empty and echoes the cursor", async () => {
		const response = await getSbtcEventsResponse({
			query: eventsParams("?from_cursor=40000:0"),
			tip: TIP,
			readSbtcEvents: EMPTY_EVENTS,
			decoderEnabled: true,
		});
		expect(response.events).toEqual([]);
		expect(response.next_cursor).toBe("40000:0");
	});

	test("rejects an unknown topic", async () => {
		await expect(
			getSbtcEventsResponse({
				query: eventsParams("?from_height=0&topic=bogus"),
				tip: TIP,
				readSbtcEvents: EMPTY_EVENTS,
			}),
		).rejects.toThrow(/unknown topic/);
	});

	test("every stacks SBTC_EVENT_TOPICS member is an accepted topic filter", async () => {
		for (const topic of SBTC_EVENT_TOPICS) {
			await getSbtcEventsResponse({
				query: eventsParams(`?from_height=0&topic=${topic}`),
				tip: TIP,
				readSbtcEvents: EMPTY_EVENTS,
			});
		}
	});

	test("rejects an unknown withdrawal status", async () => {
		await expect(
			getSbtcWithdrawalsResponse({
				readTipBurnHeight: NO_BTC_TIP,
				query: eventsParams("?from_height=0&status=PENDING"),
				tip: TIP,
				readSbtcWithdrawals: EMPTY_WITHDRAWALS,
			}),
		).rejects.toThrow(/status must be one of/);
	});

	test("forwards confirmed_after to the withdrawals reader as a Date", async () => {
		let seen: Date | undefined;
		await getSbtcWithdrawalsResponse({
			readTipBurnHeight: NO_BTC_TIP,
			query: eventsParams(
				"?from_height=0&settlement_confirmed=true&confirmed_after=2026-06-29T00:00:00.000Z",
			),
			tip: TIP,
			readSbtcWithdrawals: async (params) => {
				seen = params.confirmedAfter;
				return { withdrawals: [], next_cursor: null };
			},
		});
		expect(seen?.toISOString()).toBe("2026-06-29T00:00:00.000Z");
	});

	test("forwards confirmed_after_seq to the withdrawals reader as a number", async () => {
		let seen: number | undefined;
		await getSbtcWithdrawalsResponse({
			readTipBurnHeight: NO_BTC_TIP,
			query: eventsParams(
				"?from_height=0&settlement_confirmed=true&confirmed_after_seq=41",
			),
			tip: TIP,
			readSbtcWithdrawals: async (params) => {
				seen = params.confirmedAfterSeq;
				return { withdrawals: [], next_cursor: null };
			},
		});
		expect(seen).toBe(41);
	});

	test("rejects a confirmed_after_seq that is not a non-negative integer", async () => {
		await expect(
			getSbtcWithdrawalsResponse({
				readTipBurnHeight: NO_BTC_TIP,
				query: eventsParams("?from_height=0&confirmed_after_seq=-1"),
				tip: TIP,
				readSbtcWithdrawals: EMPTY_WITHDRAWALS,
			}),
		).rejects.toThrow(/confirmed_after_seq must be/);
	});

	test("rejects a confirmed_after that is not a timestamp", async () => {
		await expect(
			getSbtcWithdrawalsResponse({
				readTipBurnHeight: NO_BTC_TIP,
				query: eventsParams("?from_height=0&confirmed_after=yesterday"),
				tip: TIP,
				readSbtcWithdrawals: EMPTY_WITHDRAWALS,
			}),
		).rejects.toThrow(/confirmed_after must be/);
	});

	test("rejects a malformed confirmed value", async () => {
		await expect(
			getSbtcDepositsResponse({
				query: eventsParams("?from_height=0&confirmed=maybe"),
				tip: TIP,
				readSbtcDeposits: EMPTY_DEPOSITS,
			}),
		).rejects.toThrow(/confirmed must be/);
	});

	test("readSbtcTokenSupply: decodes get-total-supply (ok uint) from the node", async () => {
		// (ok u295470281030) serialized: 0x07 01 <16-byte BE uint>
		const okUint = "0x0701000000000000000000000044cb66b146";
		const calls: string[] = [];
		const fetchImpl = (async (url: string) => {
			calls.push(String(url));
			return new Response(JSON.stringify({ okay: true, result: okUint }), {
				status: 200,
			});
		}) as unknown as typeof fetch;

		const supply = await readSbtcTokenSupply({
			rpcUrl: "http://node:20443/",
			fetchImpl,
		});
		expect(supply).toBe("295470281030");
		expect(calls[0]).toContain(
			"/v2/contracts/call-read/SM3VDXK3WZZSA84XXFKAFAF15NNZX32CTSG82JFQ4/sbtc-token/get-total-supply",
		);
	});

	test("readSbtcTokenSupply: returns null when node unset, errors, or non-ok", async () => {
		expect(await readSbtcTokenSupply({ rpcUrl: "" })).toBeNull();

		const throwing = (async () => {
			throw new Error("ECONNREFUSED");
		}) as unknown as typeof fetch;
		expect(
			await readSbtcTokenSupply({
				rpcUrl: "http://node:20443",
				fetchImpl: throwing,
			}),
		).toBeNull();

		const errResp = (async () =>
			new Response(JSON.stringify({ okay: false, cause: "boom" }), {
				status: 200,
			})) as unknown as typeof fetch;
		expect(
			await readSbtcTokenSupply({
				rpcUrl: "http://node:20443",
				fetchImpl: errResp,
			}),
		).toBeNull();
	});

	test("summary: fills supply from the supply reader; notes only when decoder disabled", async () => {
		const SUMMARY = {
			total_deposits: 2,
			total_withdrawals_requested: 1,
			total_withdrawals_accepted: 1,
			total_withdrawals_rejected: 0,
			net_peg_flow_sats: "900",
			total_locked_sats: "900",
			unmatched_withdrawal_accepts: 0,
			sbtc_supply_sats: null, // readSbtcSummary never sets this; the response does
		};
		const reader: SbtcSummaryReader = async () => SUMMARY;
		const enabled = await getSbtcSummaryResponse({
			tip: TIP,
			readSbtcSummary: reader,
			readSbtcSupply: async () => "295470281030",
			decoderEnabled: true,
		});
		// Authoritative supply comes from the node reader, not the DB summary.
		expect(enabled.summary.sbtc_supply_sats).toBe("295470281030");
		expect(enabled.summary.net_peg_flow_sats).toBe("900");
		expect(enabled.tip).toBe(TIP);
		expect(enabled.notes).toBeUndefined();

		// A node hiccup degrades supply to null, never a throw.
		const noNode = await getSbtcSummaryResponse({
			tip: TIP,
			readSbtcSummary: reader,
			readSbtcSupply: async () => null,
			decoderEnabled: true,
		});
		expect(noNode.summary.sbtc_supply_sats).toBeNull();

		const disabled = await getSbtcSummaryResponse({
			tip: TIP,
			readSbtcSummary: reader,
			readSbtcSupply: async () => null,
			decoderEnabled: false,
		});
		expect(disabled.notes).toContain("SBTC_DECODER_ENABLED");

		// Accepts with no create are surfaced as a count and a note.
		const unmatched = await getSbtcSummaryResponse({
			tip: TIP,
			readSbtcSummary: async () => ({
				...SUMMARY,
				unmatched_withdrawal_accepts: 2,
			}),
			readSbtcSupply: async () => null,
			decoderEnabled: true,
		});
		expect(unmatched.summary.unmatched_withdrawal_accepts).toBe(2);
		expect(unmatched.notes).toContain("2 withdrawal-accept events have no");
	});

	test("summary: coalesces concurrent/repeated calls within TTL, refreshes after TTL, and does not cache failures", async () => {
		resetSbtcSummaryCache();
		let nowMs = 1_000_000;
		let summaryCalls = 0;
		let supplyCalls = 0;
		let shouldFail = false;

		const readSummary: SbtcSummaryReader = async () => {
			summaryCalls++;
			await Promise.resolve();
			if (shouldFail) throw new Error("db down");
			return {
				total_deposits: summaryCalls,
				total_withdrawals_requested: 0,
				total_withdrawals_accepted: 0,
				total_withdrawals_rejected: 0,
				net_peg_flow_sats: "100",
				total_locked_sats: "100",
				unmatched_withdrawal_accepts: 0,
				sbtc_supply_sats: null,
			};
		};
		const readSupply = async () => {
			supplyCalls++;
			await Promise.resolve();
			return String(supplyCalls * 100);
		};

		const [first, second] = await Promise.all([
			getSbtcSummaryResponse({
				tip: TIP,
				readSbtcSummary: readSummary,
				readSbtcSupply: readSupply,
				decoderEnabled: true,
				cache: true,
				now: () => nowMs,
			}),
			getSbtcSummaryResponse({
				tip: TIP,
				readSbtcSummary: readSummary,
				readSbtcSupply: readSupply,
				decoderEnabled: true,
				cache: true,
				now: () => nowMs,
			}),
		]);
		expect(summaryCalls).toBe(1);
		expect(supplyCalls).toBe(1);
		expect(first.summary.total_deposits).toBe(1);
		expect(second.summary.sbtc_supply_sats).toBe("100");

		nowMs += SBTC_SUMMARY_CACHE_TTL_MS - 1;
		const cached = await getSbtcSummaryResponse({
			tip: TIP,
			readSbtcSummary: readSummary,
			readSbtcSupply: readSupply,
			decoderEnabled: true,
			cache: true,
			now: () => nowMs,
		});
		expect(summaryCalls).toBe(1);
		expect(supplyCalls).toBe(1);
		expect(cached.summary.total_deposits).toBe(1);

		nowMs += 1;
		shouldFail = true;
		const staleDuringFailure = await getSbtcSummaryResponse({
			tip: TIP,
			readSbtcSummary: readSummary,
			readSbtcSupply: readSupply,
			decoderEnabled: true,
			cache: true,
			now: () => nowMs,
		});
		expect(staleDuringFailure.summary.total_deposits).toBe(1);
		expect(summaryCalls).toBe(2);
		await new Promise((r) => setTimeout(r, 0));

		shouldFail = false;
		const staleTriggeringRefresh = await getSbtcSummaryResponse({
			tip: TIP,
			readSbtcSummary: readSummary,
			readSbtcSupply: readSupply,
			decoderEnabled: true,
			cache: true,
			now: () => nowMs,
		});
		expect(staleTriggeringRefresh.summary.total_deposits).toBe(1);
		expect(summaryCalls).toBe(3);
		await new Promise((r) => setTimeout(r, 0));

		const refreshed = await getSbtcSummaryResponse({
			tip: TIP,
			readSbtcSummary: readSummary,
			readSbtcSupply: readSupply,
			decoderEnabled: true,
			cache: true,
			now: () => nowMs,
		});
		expect(summaryCalls).toBe(3);
		expect(supplyCalls).toBe(3);
		expect(refreshed.summary.total_deposits).toBe(3);
		expect(refreshed.summary.sbtc_supply_sats).toBe("300");

		nowMs += SBTC_SUMMARY_CACHE_STALE_MS;
		shouldFail = true;
		await expect(
			getSbtcSummaryResponse({
				tip: TIP,
				readSbtcSummary: readSummary,
				readSbtcSupply: readSupply,
				decoderEnabled: true,
				cache: true,
				now: () => nowMs,
			}),
		).rejects.toThrow(/db down/);
		expect(summaryCalls).toBe(4);

		shouldFail = false;
		const hardRefreshed = await getSbtcSummaryResponse({
			tip: TIP,
			readSbtcSummary: readSummary,
			readSbtcSupply: readSupply,
			decoderEnabled: true,
			cache: true,
			now: () => nowMs,
		});
		expect(summaryCalls).toBe(5);
		expect(supplyCalls).toBe(5);
		expect(hardRefreshed.summary.total_deposits).toBe(5);
		expect(hardRefreshed.summary.sbtc_supply_sats).toBe("500");

		resetSbtcSummaryCache();
	});

	test("?confirmed=true clamps to_height to finalized_height", async () => {
		const seen: ReadSbtcEventsParams[] = [];
		await getSbtcEventsResponse({
			query: eventsParams("?from_height=0&confirmed=true"),
			tip: TIP,
			readSbtcEvents: async (params) => {
				seen.push(params);
				return { events: [], next_cursor: null };
			},
		});
		expect(seen[0]?.toHeight).toBe(TIP.finalized_height);
	});

	test("default to_height is the tip when not confirmed", async () => {
		const seen: ReadSbtcEventsParams[] = [];
		await getSbtcEventsResponse({
			query: eventsParams("?from_height=0"),
			tip: TIP,
			readSbtcEvents: async (params) => {
				seen.push(params);
				return { events: [], next_cursor: null };
			},
		});
		expect(seen[0]?.toHeight).toBe(TIP.block_height);
	});

	test("reorgs default to [] with no readReorgs wired", async () => {
		const response = await getSbtcEventsResponse({
			query: eventsParams("?from_height=0"),
			tip: TIP,
			readSbtcEvents: async () => ({
				events: [
					{
						cursor: "9000:0",
						block_height: 9000,
						event_index: 0,
						tx_id: "0x9000",
						tx_index: 0,
						topic: "completed-deposit",
						request_id: null,
						amount: "1000",
						sender: null,
						recipient: "SP1",
						recipient_btc_version: 1,
						recipient_btc_hashbytes: "0xab",
						bitcoin_txid: "0xbtc",
						output_index: 0,
						sweep_txid: null,
						burn_hash: null,
						burn_height: null,
						signer_bitmap: null,
						max_fee: null,
						fee: null,
						governance_contract_type: null,
						governance_new_contract: null,
						signer_aggregate_pubkey: null,
						signer_threshold: null,
						signer_address: null,
						signer_keys_count: null,
					},
				],
				next_cursor: "9000:0",
			}),
			decoderEnabled: true,
		});
		expect(response.reorgs).toEqual([]);
		expect(response.events.map((e) => e.cursor)).toEqual(["9000:0"]);
	});

	test("queries readReorgs over the withdrawal create-event range", async () => {
		const seenRanges: Array<{ from: unknown; to: unknown }> = [];
		await getSbtcWithdrawalsResponse({
			readTipBurnHeight: NO_BTC_TIP,
			query: eventsParams("?from_height=0"),
			tip: TIP,
			readSbtcWithdrawals: async () => ({
				withdrawals: [
					{
						cursor: "9000:2",
						request_id: 7,
						status: "ACCEPTED",
						amount: "500",
						sender: "SP1",
						recipient_btc_version: 1,
						recipient_btc_hashbytes: "0xab",
						sweep_txid: "0xsweep",
						settlement_confirmed: null,
						btc_confirmations: null,
						btc_block_height: null,
						confirmed_at: null,
						settlement_seq: null,
						requested_at: null,
						resolved_at: null,
					},
				],
				next_cursor: "9000:2",
			}),
			readReorgs: async (range) => {
				seenRanges.push(range);
				return [];
			},
		});
		expect(seenRanges[0]?.from).toEqual({ block_height: 9000, event_index: 2 });
	});
});

// --- DB-backed reads -------------------------------------------------------

type SeedRow = {
	cursor: string;
	block_height: number;
	tx_id: string;
	tx_index: number;
	event_index: number;
	topic: SbtcEventTopic;
	request_id?: number | null;
	amount?: string | null;
	sender?: string | null;
	bitcoin_txid?: string | null;
	sweep_txid?: string | null;
	fee?: string | null;
	canonical?: boolean;
};

function seed(row: SeedRow) {
	return {
		cursor: row.cursor,
		block_height: row.block_height,
		block_time: new Date("2026-05-01T00:00:00.000Z"),
		tx_id: row.tx_id,
		tx_index: row.tx_index,
		event_index: row.event_index,
		topic: row.topic,
		request_id: row.request_id ?? null,
		amount: row.amount ?? null,
		sender: row.sender ?? null,
		recipient: null,
		recipient_btc_version: null,
		recipient_btc_hashbytes: null,
		bitcoin_txid: row.bitcoin_txid ?? null,
		output_index: null,
		sweep_txid: row.sweep_txid ?? null,
		burn_hash: null,
		burn_height: null,
		signer_bitmap: null,
		max_fee: null,
		fee: row.fee ?? null,
		block_height_at_request: null,
		governance_contract_type: null,
		governance_new_contract: null,
		signer_aggregate_pubkey: null,
		signer_threshold: null,
		signer_address: null,
		signer_keys_count: null,
		canonical: row.canonical ?? true,
		source_cursor: row.cursor,
	};
}

describe.skipIf(!HAS_DB)("sBTC peg DB reads", () => {
	const db = HAS_DB ? getDb() : null;

	beforeEach(async () => {
		if (!db) return;
		await sql`DELETE FROM sbtc_settlements`.execute(db);
		await sql`DELETE FROM sbtc_events`.execute(db);
	});

	test("events: returns only canonical rows, ordered, across topics", async () => {
		if (!db) throw new Error("missing db");
		await db
			.insertInto("sbtc_events")
			.values([
				seed({
					cursor: "100:0",
					block_height: 100,
					tx_id: "0xa",
					tx_index: 0,
					event_index: 0,
					topic: "completed-deposit",
					bitcoin_txid: "0xbtc1",
				}),
				seed({
					cursor: "101:0",
					block_height: 101,
					tx_id: "0xb",
					tx_index: 0,
					event_index: 0,
					topic: "withdrawal-create",
					request_id: 1,
				}),
				seed({
					cursor: "102:0",
					block_height: 102,
					tx_id: "0xc",
					tx_index: 0,
					event_index: 0,
					topic: "key-rotation",
					canonical: false,
				}),
			])
			.execute();

		const result = await readSbtcEvents({
			db,
			fromHeight: 0,
			toHeight: 200,
			limit: 50,
		});
		expect(result.events.map((e) => e.cursor)).toEqual(["100:0", "101:0"]);
		expect(result.events.map((e) => e.topic)).toEqual([
			"completed-deposit",
			"withdrawal-create",
		]);
	});

	test("deposits: only completed-deposit, filterable by bitcoin_txid", async () => {
		if (!db) throw new Error("missing db");
		await db
			.insertInto("sbtc_events")
			.values([
				seed({
					cursor: "100:0",
					block_height: 100,
					tx_id: "0xa",
					tx_index: 0,
					event_index: 0,
					topic: "completed-deposit",
					bitcoin_txid: "0xbtc1",
					amount: "1000",
				}),
				seed({
					cursor: "101:0",
					block_height: 101,
					tx_id: "0xb",
					tx_index: 0,
					event_index: 0,
					topic: "completed-deposit",
					bitcoin_txid: "0xbtc2",
				}),
				seed({
					cursor: "102:0",
					block_height: 102,
					tx_id: "0xc",
					tx_index: 0,
					event_index: 0,
					topic: "withdrawal-create",
					request_id: 9,
				}),
			])
			.execute();

		const all = await readSbtcDeposits({
			db,
			fromHeight: 0,
			toHeight: 200,
			limit: 50,
		});
		expect(all.deposits.map((d) => d.bitcoin_txid)).toEqual([
			"0xbtc1",
			"0xbtc2",
		]);

		const filtered = await readSbtcDeposits({
			db,
			fromHeight: 0,
			toHeight: 200,
			limit: 50,
			bitcoinTxid: "0xbtc2",
		});
		expect(filtered.deposits.map((d) => d.cursor)).toEqual(["101:0"]);
	});

	test("withdrawals: one row per request_id with derived status + sweep_txid", async () => {
		if (!db) throw new Error("missing db");
		await db
			.insertInto("sbtc_events")
			.values([
				// request 1: created only → REQUESTED
				seed({
					cursor: "100:0",
					block_height: 100,
					tx_id: "0x1",
					tx_index: 0,
					event_index: 0,
					topic: "withdrawal-create",
					request_id: 1,
					amount: "111",
				}),
				// request 2: created then accepted → ACCEPTED + sweep_txid
				seed({
					cursor: "101:0",
					block_height: 101,
					tx_id: "0x2",
					tx_index: 0,
					event_index: 0,
					topic: "withdrawal-create",
					request_id: 2,
					amount: "222",
				}),
				seed({
					cursor: "105:0",
					block_height: 105,
					tx_id: "0x2b",
					tx_index: 0,
					event_index: 0,
					topic: "withdrawal-accept",
					request_id: 2,
					sweep_txid: "0xsweep2",
				}),
				// request 3: created then rejected → REJECTED
				seed({
					cursor: "102:0",
					block_height: 102,
					tx_id: "0x3",
					tx_index: 0,
					event_index: 0,
					topic: "withdrawal-create",
					request_id: 3,
					amount: "333",
				}),
				seed({
					cursor: "106:0",
					block_height: 106,
					tx_id: "0x3b",
					tx_index: 0,
					event_index: 0,
					topic: "withdrawal-reject",
					request_id: 3,
				}),
			])
			.execute();

		const result = await readSbtcWithdrawals({
			db,
			fromHeight: 0,
			toHeight: 200,
			limit: 50,
		});
		// One row per request_id, ordered by the create-event cursor.
		expect(
			result.withdrawals.map((w) => [w.request_id, w.status, w.sweep_txid]),
		).toEqual([
			[1, "REQUESTED", null],
			[2, "ACCEPTED", "0xsweep2"],
			[3, "REJECTED", null],
		]);

		const accepted = await readSbtcWithdrawals({
			db,
			fromHeight: 0,
			toHeight: 200,
			limit: 50,
			status: "ACCEPTED",
		});
		expect(accepted.withdrawals.map((w) => w.request_id)).toEqual([2]);
	});

	test("withdrawals: settlement_confirmed filter + summary flag", async () => {
		if (!db) throw new Error("missing db");
		await db
			.insertInto("sbtc_events")
			.values([
				// req 1: accepted, sweep confirmed on Bitcoin
				seed({
					cursor: "100:0",
					block_height: 100,
					tx_id: "0x1",
					tx_index: 0,
					event_index: 0,
					topic: "withdrawal-create",
					request_id: 1,
				}),
				seed({
					cursor: "101:0",
					block_height: 101,
					tx_id: "0x1b",
					tx_index: 0,
					event_index: 0,
					topic: "withdrawal-accept",
					request_id: 1,
					sweep_txid: "0xconfirmed",
				}),
				// req 2: accepted, sweep still pending (no settlement row)
				seed({
					cursor: "102:0",
					block_height: 102,
					tx_id: "0x2",
					tx_index: 0,
					event_index: 0,
					topic: "withdrawal-create",
					request_id: 2,
				}),
				seed({
					cursor: "103:0",
					block_height: 103,
					tx_id: "0x2b",
					tx_index: 0,
					event_index: 0,
					topic: "withdrawal-accept",
					request_id: 2,
					sweep_txid: "0xpending",
				}),
				// req 3: only requested → no sweep
				seed({
					cursor: "104:0",
					block_height: 104,
					tx_id: "0x3",
					tx_index: 0,
					event_index: 0,
					topic: "withdrawal-create",
					request_id: 3,
				}),
			])
			.execute();
		await db
			.insertInto("sbtc_settlements")
			.values([
				// confirmed
				{
					sweep_txid: "0xconfirmed",
					request_id: 1,
					btc_confirmations: 6,
					settlement_confirmed: true,
					block_height: 855000,
					confirmed_at: new Date("2026-06-29T00:00:00.000Z"),
				},
				// observed but not yet confirmed
				{
					sweep_txid: "0xpending",
					request_id: 2,
					btc_confirmations: 2,
					settlement_confirmed: false,
				},
			])
			.execute();

		const base = { db, fromHeight: 0, toHeight: 200, limit: 50 } as const;

		// Unfiltered: summary carries the three settlement states — confirmed (true),
		// observed-but-pending (false), and no settlement record yet (null, req 3
		// has no sweep).
		const all = await readSbtcWithdrawals(base);
		expect(
			all.withdrawals.map((w) => [w.request_id, w.settlement_confirmed]),
		).toEqual([
			[1, true],
			[2, false],
			[3, null],
		]);

		// The confirmed row carries the full settlement detail inline (so the Peg
		// Explorer table renders verified settlement without an N+1 detail fetch).
		const confirmedRow = all.withdrawals.find((w) => w.request_id === 1);
		expect(confirmedRow?.btc_confirmations).toBe(6);
		expect(confirmedRow?.btc_block_height).toBe(855000);
		expect(confirmedRow?.confirmed_at).toBe("2026-06-29T00:00:00.000Z");
		// Pending sweep: confirmations present, no confirmed height/time yet.
		const pendingRow = all.withdrawals.find((w) => w.request_id === 2);
		expect(pendingRow?.btc_confirmations).toBe(2);
		expect(pendingRow?.btc_block_height).toBeNull();
		expect(pendingRow?.confirmed_at).toBeNull();
		// No sweep at all → settlement fields null.
		const noSweepRow = all.withdrawals.find((w) => w.request_id === 3);
		expect(noSweepRow?.btc_confirmations).toBeNull();

		// Past the confirmer's watch depth the stored count freezes; against the
		// Bitcoin tip the confirmed sweep keeps counting. Pending (no block yet)
		// keeps its stored count.
		const live = await readSbtcWithdrawals({ ...base, btcTipHeight: 875_000 });
		expect(
			live.withdrawals.map((w) => [w.request_id, w.btc_confirmations]),
		).toEqual([
			[1, 20_001],
			[2, 2],
			[3, null],
		]);

		// confirmed only → req 1
		const confirmed = await readSbtcWithdrawals({
			...base,
			settlementConfirmed: true,
		});
		expect(confirmed.withdrawals.map((w) => w.request_id)).toEqual([1]);

		// not-confirmed (pending sweep + no sweep both fold in) → req 2, 3
		const unconfirmed = await readSbtcWithdrawals({
			...base,
			settlementConfirmed: false,
		});
		expect(unconfirmed.withdrawals.map((w) => w.request_id)).toEqual([2, 3]);

		// confirmed_after excludes sweeps confirmed at or before it.
		const after = (iso: string) =>
			readSbtcWithdrawals({
				...base,
				settlementConfirmed: true,
				confirmedAfter: new Date(iso),
			});
		expect(
			(await after("2026-06-28T23:59:59.999Z")).withdrawals.map(
				(w) => w.request_id,
			),
		).toEqual([1]);
		expect(
			(await after("2026-06-29T00:00:00.000Z")).withdrawals.map(
				(w) => w.request_id,
			),
		).toEqual([]);
	});

	test("withdrawal by id assembles the full lifecycle; null when absent", async () => {
		if (!db) throw new Error("missing db");
		await db
			.insertInto("sbtc_events")
			.values([
				seed({
					cursor: "100:0",
					block_height: 100,
					tx_id: "0xreq",
					tx_index: 0,
					event_index: 0,
					topic: "withdrawal-create",
					request_id: 42,
					amount: "777",
					sender: "SP9",
				}),
				seed({
					cursor: "110:0",
					block_height: 110,
					tx_id: "0xacc",
					tx_index: 0,
					event_index: 0,
					topic: "withdrawal-accept",
					request_id: 42,
					sweep_txid: "0xsweep42",
				}),
			])
			.execute();

		const lifecycle = await readSbtcWithdrawalById(42, { db });
		expect(lifecycle?.status).toBe("ACCEPTED");
		expect(lifecycle?.requested.tx_id).toBe("0xreq");
		expect(lifecycle?.accepted?.sweep_txid).toBe("0xsweep42");
		expect(lifecycle?.rejected).toBeNull();
		// No sbtc_settlements row seeded → settlement fields stay null.
		expect(lifecycle?.settlement).toEqual({
			sweep_txid: "0xsweep42",
			btc_confirmations: null,
			settlement_confirmed: null,
			btc_block_height: null,
			confirmed_at: null,
		});
		expect(lifecycle?.latest_height).toBe(110);

		expect(await readSbtcWithdrawalById(999, { db })).toBeNull();
	});

	test("lifecycle surfaces BTC L1 settlement once the confirmer records it", async () => {
		if (!db) throw new Error("missing db");
		await db
			.insertInto("sbtc_events")
			.values([
				seed({
					cursor: "200:0",
					block_height: 200,
					tx_id: "0xreq2",
					tx_index: 0,
					event_index: 0,
					topic: "withdrawal-create",
					request_id: 77,
					amount: "9000",
				}),
				seed({
					cursor: "201:0",
					block_height: 201,
					tx_id: "0xacc2",
					tx_index: 0,
					event_index: 0,
					topic: "withdrawal-accept",
					request_id: 77,
					sweep_txid: "0xsweep77",
				}),
			])
			.execute();
		await db
			.insertInto("sbtc_settlements")
			.values({
				sweep_txid: "0xsweep77",
				request_id: 77,
				btc_confirmations: 6,
				settlement_confirmed: true,
				block_hash: "0xbtcblk",
				block_height: 880_123,
				confirmed_at: new Date("2026-06-01T00:00:00.000Z"),
			})
			.execute();

		const lifecycle = await readSbtcWithdrawalById(77, { db });
		expect(lifecycle?.settlement).toEqual({
			sweep_txid: "0xsweep77",
			btc_confirmations: 6,
			settlement_confirmed: true,
			btc_block_height: 880_123,
			confirmed_at: "2026-06-01T00:00:00.000Z",
		});
	});

	test("deposit by bitcoin_txid returns the typed object; null when absent", async () => {
		if (!db) throw new Error("missing db");
		await db
			.insertInto("sbtc_events")
			.values([
				seed({
					cursor: "100:0",
					block_height: 100,
					tx_id: "0xa",
					tx_index: 0,
					event_index: 0,
					topic: "completed-deposit",
					bitcoin_txid: "0xbtcZ",
					amount: "1234",
				}),
			])
			.execute();

		const deposit = await readSbtcDepositByBitcoinTxid("0xbtcZ", { db });
		expect(deposit?.status).toBe("COMPLETED");
		expect(deposit?.amount).toBe("1234");
		expect(await readSbtcDepositByBitcoinTxid("0xnope", { db })).toBeNull();
	});

	test("summary: counts, net flow, and circulating supply over canonical rows", async () => {
		if (!db) throw new Error("missing db");
		await db
			.insertInto("sbtc_events")
			.values([
				// two deposits → 1000 + 500 in
				seed({
					cursor: "100:0",
					block_height: 100,
					tx_id: "0xd1",
					tx_index: 0,
					event_index: 0,
					topic: "completed-deposit",
					bitcoin_txid: "0xb1",
					amount: "1000",
				}),
				seed({
					cursor: "101:0",
					block_height: 101,
					tx_id: "0xd2",
					tx_index: 0,
					event_index: 0,
					topic: "completed-deposit",
					bitcoin_txid: "0xb2",
					amount: "500",
				}),
				// withdrawal req 1: created (700) then accepted. Mainnet accepts carry
				// no amount, only a fee, so 700 + 10 leaves the peg.
				seed({
					cursor: "102:0",
					block_height: 102,
					tx_id: "0xw1",
					tx_index: 0,
					event_index: 0,
					topic: "withdrawal-create",
					request_id: 1,
					amount: "700",
				}),
				seed({
					cursor: "103:0",
					block_height: 103,
					tx_id: "0xw1a",
					tx_index: 0,
					event_index: 0,
					topic: "withdrawal-accept",
					request_id: 1,
					amount: null,
					fee: "10",
				}),
				// withdrawal req 2: rejected (counts, no flow)
				seed({
					cursor: "104:0",
					block_height: 104,
					tx_id: "0xw2",
					tx_index: 0,
					event_index: 0,
					topic: "withdrawal-create",
					request_id: 2,
					amount: "200",
				}),
				seed({
					cursor: "105:0",
					block_height: 105,
					tx_id: "0xw2r",
					tx_index: 0,
					event_index: 0,
					topic: "withdrawal-reject",
					request_id: 2,
				}),
				// non-canonical deposit must not count
				seed({
					cursor: "106:0",
					block_height: 106,
					tx_id: "0xorphan",
					tx_index: 0,
					event_index: 0,
					topic: "completed-deposit",
					bitcoin_txid: "0xb3",
					amount: "9999",
					canonical: false,
				}),
			])
			.execute();

		const summary = await readSbtcSummary({ db });
		expect(summary).toEqual({
			total_deposits: 2,
			total_withdrawals_requested: 2,
			total_withdrawals_accepted: 1,
			total_withdrawals_rejected: 1,
			// (1000 + 500) deposits − (700 create amount + 10 accept fee)
			net_peg_flow_sats: "790",
			total_locked_sats: "790",
			unmatched_withdrawal_accepts: 0,
			// supply is sourced from the node by getSbtcSummaryResponse, not the DB
			sbtc_supply_sats: null,
		});
	});

	test("summary: subtracts create amount + fee only for canonical accepted requests", async () => {
		if (!db) throw new Error("missing db");
		const ev = (
			n: number,
			topic: SbtcEventTopic,
			extra: Partial<SeedRow> = {},
		) =>
			seed({
				cursor: `${n}:0`,
				block_height: n,
				tx_id: `0x${n}`,
				tx_index: 0,
				event_index: 0,
				topic,
				...extra,
			});
		await db
			.insertInto("sbtc_events")
			.values([
				ev(100, "completed-deposit", { bitcoin_txid: "0xb1", amount: "10000" }),
				// req 10: accepted, accept has a null amount and a fee
				ev(101, "withdrawal-create", { request_id: 10, amount: "3000" }),
				ev(102, "withdrawal-accept", { request_id: 10, fee: "25" }),
				// req 11: rejected, never subtracted
				ev(103, "withdrawal-create", { request_id: 11, amount: "2000" }),
				ev(104, "withdrawal-reject", { request_id: 11 }),
				// req 12: pending (created, no accept yet), still in the peg
				ev(105, "withdrawal-create", { request_id: 12, amount: "1000" }),
				// req 13: accept whose create is missing, counted but not subtracted
				ev(106, "withdrawal-accept", { request_id: 13, fee: "40" }),
				// req 14: the only create is non-canonical, so the accept is unmatched
				ev(107, "withdrawal-create", {
					request_id: 14,
					amount: "500",
					canonical: false,
				}),
				ev(108, "withdrawal-accept", { request_id: 14, fee: "30" }),
				// req 15: canonical create, but its accept was orphaned
				ev(109, "withdrawal-create", { request_id: 15, amount: "400" }),
				ev(110, "withdrawal-accept", {
					request_id: 15,
					fee: "20",
					canonical: false,
				}),
				// non-canonical deposit is ignored
				ev(111, "completed-deposit", {
					bitcoin_txid: "0xb2",
					amount: "9999",
					canonical: false,
				}),
			])
			.execute();

		const summary = await readSbtcSummary({ db });
		expect(summary.total_deposits).toBe(1);
		expect(summary.total_withdrawals_requested).toBe(4);
		expect(summary.total_withdrawals_accepted).toBe(3);
		expect(summary.total_withdrawals_rejected).toBe(1);
		// 10000 deposited − (3000 + 25) for req 10 only
		expect(summary.net_peg_flow_sats).toBe("6975");
		expect(summary.total_locked_sats).toBe("6975");
		// reqs 13 and 14
		expect(summary.unmatched_withdrawal_accepts).toBe(2);
	});

	test("summary: counts are zero and supply null over an empty table", async () => {
		if (!db) throw new Error("missing db");
		const summary = await readSbtcSummary({ db });
		expect(summary.total_deposits).toBe(0);
		expect(summary.net_peg_flow_sats).toBe("0");
		expect(summary.unmatched_withdrawal_accepts).toBe(0);
		expect(summary.sbtc_supply_sats).toBeNull();
	});

	test("withdrawals: deduplicates duplicate withdrawal-create rows keeping earliest (block_height, event_index)", async () => {
		if (!db) throw new Error("missing db");
		await db
			.insertInto("sbtc_events")
			.values([
				seed({
					cursor: "100:2",
					block_height: 100,
					tx_id: "0xdup-same-block",
					tx_index: 1,
					event_index: 2,
					topic: "withdrawal-create",
					request_id: 55,
					amount: "8888",
					sender: "SP_LATER_SAME_BLOCK",
				}),
				seed({
					cursor: "100:1",
					block_height: 100,
					tx_id: "0xearliest",
					tx_index: 0,
					event_index: 1,
					topic: "withdrawal-create",
					request_id: 55,
					amount: "1000",
					sender: "SP_EARLIEST",
				}),
				seed({
					cursor: "105:0",
					block_height: 105,
					tx_id: "0xdup-later-block",
					tx_index: 0,
					event_index: 0,
					topic: "withdrawal-create",
					request_id: 55,
					amount: "9999",
					sender: "SP_LATER_BLOCK",
				}),
				seed({
					cursor: "102:0",
					block_height: 102,
					tx_id: "0xother",
					tx_index: 0,
					event_index: 0,
					topic: "withdrawal-create",
					request_id: 56,
					amount: "2000",
					sender: "SP_OTHER",
				}),
			])
			.execute();

		const page = await readSbtcWithdrawals({
			db,
			fromHeight: 0,
			toHeight: 200,
			limit: 50,
		});
		expect(
			page.withdrawals.map((w) => [w.request_id, w.cursor, w.amount, w.sender]),
		).toEqual([
			[55, "100:1", "1000", "SP_EARLIEST"],
			[56, "102:0", "2000", "SP_OTHER"],
		]);

		const afterEarliest = await readSbtcWithdrawals({
			db,
			fromHeight: 0,
			toHeight: 200,
			after: { block_height: 100, event_index: 1 },
			limit: 50,
		});
		expect(afterEarliest.withdrawals.map((w) => w.request_id)).toEqual([56]);
	});
});

describe("sBTC deposits field projection", () => {
	const rows = [
		{
			cursor: "100:0",
			block_height: 100,
			block_time: new Date(0),
			tx_id: "0xabc",
			tx_index: 0,
			event_index: 0,
			amount: "1000",
			recipient: "SP1",
			bitcoin_txid: "0xbtc",
			output_index: 1,
			fee: "129",
			max_fee: "80000",
		},
	];

	test("returns only the requested columns, plus the pagination keys", async () => {
		const envelope = await getSbtcDepositsResponse({
			query: new URLSearchParams("fields=amount,bitcoin_txid"),
			tip: TIP,
			readSbtcDeposits: async (params) => {
				expect(params.fields).toEqual(["amount", "bitcoin_txid"]);
				const fieldSet = new Set(params.fields);
				return {
					deposits: rows.map((r) => {
						const row: Record<string, unknown> = { ...r };
						for (const key of Object.keys(row)) {
							if (
								!["cursor", "block_height"].includes(key) &&
								!fieldSet.has(key)
							)
								delete row[key];
						}
						return row as never;
					}),
					next_cursor: null,
				};
			},
			decoderEnabled: true,
		});

		const row = envelope.deposits[0] as unknown as Record<string, unknown>;
		expect(Object.keys(row).sort()).toEqual([
			"amount",
			"bitcoin_txid",
			"block_height",
			"cursor",
		]);
		// Genuinely absent, not null — that is what makes the narrowed SDK type honest.
		expect("recipient" in row).toBe(false);
	});

	test("an unknown field is refused, not silently dropped", async () => {
		await expect(
			getSbtcDepositsResponse({
				query: new URLSearchParams("fields=amount,sendr"),
				tip: TIP,
				readSbtcDeposits: async () => ({ deposits: [], next_cursor: null }),
				decoderEnabled: true,
			}),
		).rejects.toThrow(/unknown field: sendr/);
	});

	test("omitting fields returns the whole row", async () => {
		const envelope = await getSbtcDepositsResponse({
			query: new URLSearchParams(""),
			tip: TIP,
			readSbtcDeposits: async (params) => {
				expect(params.fields).toBeUndefined();
				return { deposits: rows as never, next_cursor: null };
			},
			decoderEnabled: true,
		});
		expect(envelope.deposits[0]?.recipient).toBe("SP1");
	});

	test("reorg span survives a projection that dropped event_index", async () => {
		const ranges: Array<{
			from: { block_height: number; event_index: number };
			to: { block_height: number; event_index: number };
		}> = [];
		await getSbtcDepositsResponse({
			query: new URLSearchParams("fields=amount"),
			tip: TIP,
			// Projected rows carry no event_index; the span must come from `cursor`.
			readSbtcDeposits: async () => ({
				deposits: [
					{ cursor: "100:3", block_height: 100, amount: "1" } as never,
					{ cursor: "102:7", block_height: 102, amount: "2" } as never,
				],
				next_cursor: "102:7",
			}),
			readReorgs: async (range) => {
				ranges.push(range);
				return [];
			},
			decoderEnabled: true,
		});
		expect(ranges).toEqual([
			{
				from: { block_height: 100, event_index: 3 },
				to: { block_height: 102, event_index: 7 },
			},
		]);
	});
});
