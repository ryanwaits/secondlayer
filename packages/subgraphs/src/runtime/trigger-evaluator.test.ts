import { afterAll, beforeEach, describe, expect, it } from "bun:test";
import { randomUUID } from "node:crypto";
import { getDb } from "@secondlayer/shared/db";
import type {
	Block,
	Event,
	Transaction,
	Webhook,
} from "@secondlayer/shared/db";
import { createWebhook } from "@secondlayer/shared/db/queries/webhooks";
import type { IndexHttpClient } from "@secondlayer/shared/index-http";
import type { ChainTrigger } from "@secondlayer/shared/schemas/webhooks";
import {
	Cl,
	type ClarityValue,
	serializeCV,
} from "@secondlayer/stacks/clarity";
import type { BlockData } from "./batch-loader.ts";
import type { TraitContracts } from "./source-matcher.ts";
import {
	advanceCursor,
	readReorgGeneration,
	runEvaluatorOnce,
} from "./trigger-evaluator-loop.ts";
import {
	buildSourcesMap,
	capRowsPerWebhook,
	chainSubsNeedTransactions,
	chainTriggerToFilter,
	emitChainOutbox,
	evaluateBlock,
	findCappedWebhookIds,
	matchSbtcTrigger,
	pendingOutboxCountCapped,
	referencedEventTypes,
	webhookMaxPendingOutbox,
} from "./trigger-evaluator.ts";

// DB-backed tests use the same local Postgres convention as the queries tests.
process.env.INSTANCE_MODE = process.env.INSTANCE_MODE ?? "oss";
process.env.DATABASE_URL =
	process.env.DATABASE_URL ??
	"postgresql://postgres:postgres@127.0.0.1:5440/secondlayer";

function chainSub(triggers: ChainTrigger[], id = randomUUID()): Webhook {
	return {
		id,
		kind: "chain",
		triggers,
	} as unknown as Webhook;
}

function tx(o: Partial<Transaction>): Transaction {
	return {
		tx_id: "0xtx",
		block_height: 100,
		tx_index: 0,
		type: "contract_call",
		sender: "SP1",
		status: "success",
		contract_id: null,
		function_name: null,
		function_args: null,
		raw_result: null,
		raw_tx: "",
		created_at: new Date(0),
		...o,
	} as Transaction;
}

function ev(o: Partial<Event>): Event {
	return {
		id: "0xtx#0",
		tx_id: "0xtx",
		block_height: 100,
		event_index: 0,
		type: "ft_transfer_event",
		data: {},
		created_at: new Date(0),
		...o,
	} as Event;
}

const hex = (cv: ClarityValue) => `0x${serializeCV(cv)}`;

const POX5 = "SP000000000000000000002Q6VF78.pox-5";
const FASTPOOL_A =
	"SPMPMA1V6P430M8C91QS1G9XJ95S59JS1TZFZ4Q4.fastpool-max500-signer-manager";
const FASTPOOL_B =
	"SP21YTSM60CAY6D011EZVEVNKXVW8FVZE198XEFFP.fastpool-1-signer-manager";
const OTHER_SIGNER = "SP2J6ZY48GV1EZ5V2V5RB9MP66SW86PYKKNRV9EJ7.other-signer";

/** A print event from `contract` whose `raw_value` is `value`'s hex. */
function printEv(
	txId: string,
	eventIndex: number,
	contract: string,
	value: ClarityValue | string,
): Event {
	return ev({
		id: `${txId}#${eventIndex}`,
		tx_id: txId,
		event_index: eventIndex,
		type: "smart_contract_event",
		data: {
			contract_identifier: contract,
			topic: "print",
			raw_value: typeof value === "string" ? value : hex(value),
		},
	});
}

function block(
	txs: Transaction[],
	events: Event[],
	vmEvents: Event[] = [],
): BlockData {
	return { block: { hash: "0xblock" } as Block, txs, events, vmEvents };
}

describe("chainTriggerToFilter", () => {
	it("coerces amount strings/numbers to bigint", () => {
		const f = chainTriggerToFilter({
			type: "stx_transfer",
			minAmount: "1000000",
			maxAmount: 5,
		}) as { minAmount?: bigint; maxAmount?: bigint };
		expect(f.minAmount).toBe(1000000n);
		expect(f.maxAmount).toBe(5n);
	});
});

describe("matchSbtcTrigger txids", () => {
	const hex =
		"5c9ef4e964b7747cc53833d44cd0445aa254f5830eb9a520537fdf297bfc9480";
	const row = {
		topic: "completed-deposit",
		sender: null,
		recipient: "SP1",
		bitcoin_txid: `0x${hex}`,
		request_id: null,
		amount: "1000",
		sweep_txid: null,
		block_height: 1,
		tx_id: "0xtx",
		event_index: 0,
	} as unknown as Parameters<typeof matchSbtcTrigger>[1];

	it("matches a stored bare-hex bitcoinTxid against the 0x-prefixed row", () => {
		expect(
			matchSbtcTrigger({ type: "sbtc_deposit", bitcoinTxid: hex }, row),
		).toBe(true);
	});

	it("matches an uppercase bitcoinTxid", () => {
		expect(
			matchSbtcTrigger(
				{ type: "sbtc_deposit", bitcoinTxid: hex.toUpperCase() },
				row,
			),
		).toBe(true);
	});

	it("still rejects a different txid", () => {
		expect(
			matchSbtcTrigger(
				{ type: "sbtc_deposit", bitcoinTxid: `0x${"0".repeat(64)}` },
				row,
			),
		).toBe(false);
	});
});

describe("buildSourcesMap", () => {
	it("keys each trigger as {subId}#{idx} and records readable meta", () => {
		const sub = chainSub([
			{ type: "contract_call", contractId: "SP1.amm" },
			{ type: "ft_transfer", trait: "sip-010" },
		]);
		const { sources, keyMeta } = buildSourcesMap([sub]);
		expect(Object.keys(sources)).toEqual([`${sub.id}#0`, `${sub.id}#1`]);
		expect(keyMeta.get(`${sub.id}#1`)).toEqual({
			webhookId: sub.id,
			triggerIndex: 1,
			triggerType: "ft_transfer",
		});
	});
});

describe("referencedEventTypes", () => {
	it("returns just the referenced event types for event triggers", () => {
		const types = referencedEventTypes([chainSub([{ type: "ft_transfer" }])]);
		expect(types).toEqual(["ft_transfer"]);
	});

	it("returns ALL index event types when a contract_call trigger is present", () => {
		const types = referencedEventTypes([
			chainSub([{ type: "contract_call" }, { type: "ft_transfer" }]),
		]);
		expect(types.length).toBeGreaterThan(1);
		expect(types).toContain("stx_transfer");
		expect(types).toContain("print");
	});
});

describe("chainSubsNeedTransactions", () => {
	it("false for event-only chain webhooks — no walkTransactions round trip needed", () => {
		expect(
			chainSubsNeedTransactions([
				chainSub([{ type: "ft_transfer" }, { type: "print_event" }]),
			]),
		).toBe(false);
	});

	it("true when a contract_call trigger is present", () => {
		expect(
			chainSubsNeedTransactions([chainSub([{ type: "contract_call" }])]),
		).toBe(true);
	});

	it("true when a contract_deploy trigger is present", () => {
		expect(
			chainSubsNeedTransactions([chainSub([{ type: "contract_deploy" }])]),
		).toBe(true);
	});

	it("true when a tx-level trigger is mixed in among several webhooks", () => {
		expect(
			chainSubsNeedTransactions([
				chainSub([{ type: "ft_transfer" }]),
				chainSub([{ type: "contract_call", contractId: "SP1.amm" }]),
			]),
		).toBe(true);
	});

	it("false for sBTC-only chain webhooks", () => {
		expect(
			chainSubsNeedTransactions([chainSub([{ type: "sbtc_deposit" }])]),
		).toBe(false);
	});

	it("false with no active chain webhooks", () => {
		expect(chainSubsNeedTransactions([])).toBe(false);
	});
});

describe("evaluateBlock", () => {
	it("matches a contract_call trigger and routes by source key", () => {
		const sub = chainSub([
			{ type: "contract_call", contractId: "SP1.amm", functionName: "swap-*" },
		]);
		const { sources, keyMeta } = buildSourcesMap([sub]);
		const matches = evaluateBlock(
			block(
				[
					tx({
						type: "contract_call",
						contract_id: "SP1.amm",
						function_name: "swap-x-for-y",
					}),
				],
				[],
			),
			sources,
			new Map(),
		);
		expect(matches).toHaveLength(1);
		expect(keyMeta.get(matches[0].sourceName)?.webhookId).toBe(sub.id);
	});

	it("honors trait scope via the injected trait→contracts map", () => {
		const sub = chainSub([{ type: "ft_transfer", trait: "sip-010" }]);
		const { sources } = buildSourcesMap([sub]);
		const b = block(
			[tx({ type: "contract_call" })],
			[
				ev({
					type: "ft_transfer_event",
					data: {
						asset_identifier: "SP1.token::tok",
						sender: "SPa",
						recipient: "SPb",
						amount: "100",
					},
				}),
			],
		);
		const conforming: TraitContracts = new Map([
			["sip-010", new Set(["SP1.token"])],
		]);
		expect(evaluateBlock(b, sources, conforming)).toHaveLength(1);
		// Empty trait map → contract doesn't conform → no match.
		expect(evaluateBlock(b, sources, new Map())).toHaveLength(0);
	});

	it("print_event where keeps only matching prints across a 1k-print block with 50 triggers", () => {
		const events = Array.from({ length: 1000 }, (_, i) =>
			printEv(
				`0xt${i % 50}`,
				i,
				POX5,
				Cl.tuple({
					topic: Cl.stringAscii("register-for-bond"),
					signer: Cl.principal(i % 7 === 0 ? FASTPOOL_A : OTHER_SIGNER),
					cycle: Cl.uint(BigInt(i)),
				}),
			),
		);
		const txs = Array.from({ length: 50 }, (_, i) =>
			tx({ tx_id: `0xt${i}`, tx_index: i }),
		);
		const scoped = chainSub(
			Array.from({ length: 50 }, (_, i) => ({
				type: "print_event" as const,
				contractId: POX5,
				where: { signer: [FASTPOOL_A, `${FASTPOOL_B}${i}`] },
			})),
		);
		const { sources } = buildSourcesMap([scoped]);
		const matched = evaluateBlock(block(txs, events), sources, new Map());
		const fastPoolPrints = events.filter((_, i) => i % 7 === 0).length;
		const delivered = matched.reduce((n, m) => n + m.events.length, 0);
		// Every trigger sees the same decoded tuple (decoded once per event),
		// so each of the 50 keeps exactly the Fast Pool prints.
		expect(delivered).toBe(50 * fastPoolPrints);
	});
});

describe("emitChainOutbox (DB)", () => {
	const db = getDb();
	const accountId = randomUUID();
	// OSS mode stores every webhook under account_id "", so cleanup keyed on
	// accountId matches nothing and leaks rows. Tag the NAME with this run's id;
	// the webhook_outbox FK cascades, so outbox rows go with the webhook.
	const NAME_PREFIX = `eval-${accountId}-`;

	afterAll(async () => {
		await db
			.deleteFrom("webhooks")
			.where("name", "like", `${NAME_PREFIX}%`)
			.execute();
	});

	beforeEach(async () => {
		await db
			.deleteFrom("webhooks")
			.where("name", "like", `${NAME_PREFIX}%`)
			.execute();
	});

	async function makeChainSub(triggers: ChainTrigger[]): Promise<Webhook> {
		const { webhook } = await createWebhook(db, {
			accountId,
			name: `${NAME_PREFIX}${randomUUID()}`,
			triggers,
			url: "https://webhook.site/eval",
		});
		return webhook;
	}

	async function outboxRows(webhookId: string) {
		return db
			.selectFrom("webhook_outbox")
			.selectAll()
			.where("webhook_id", "=", webhookId)
			.execute();
	}

	it("print_event topic delivers only prints whose tuple topic matches", async () => {
		const sub = await makeChainSub([
			{ type: "print_event", contractId: "SP1.store", topic: "a" },
		]);
		const { sources, keyMeta } = buildSourcesMap([sub]);
		const b = block(
			[tx({ tx_id: "0xp", type: "contract_call" })],
			[
				printEv(
					"0xp",
					0,
					"SP1.store",
					Cl.tuple({ topic: Cl.stringAscii("a") }),
				),
				printEv(
					"0xp",
					1,
					"SP1.store",
					Cl.tuple({ topic: Cl.stringAscii("b") }),
				),
			],
		);
		const matches = evaluateBlock(b, sources, new Map());
		await emitChainOutbox(db, matches, keyMeta, 100, "0xblock");
		const rows = await outboxRows(sub.id);
		expect(rows).toHaveLength(1);
		expect(rows[0].row_pk).toEqual({ tx_id: "0xp", event_index: 0 });
		expect(rows[0].block_hash).toBe("0xblock");
	});

	it("two print_event triggers on one webhook deliver signer and signer-manager prints once each", async () => {
		const managers = [FASTPOOL_A, FASTPOOL_B];
		const sub = await makeChainSub([
			{ type: "print_event", contractId: POX5, where: { signer: managers } },
			{
				type: "print_event",
				contractId: POX5,
				where: { "signer-manager": managers },
			},
		]);
		const { sources, keyMeta } = buildSourcesMap([sub]);
		const b = block(
			[tx({ tx_id: "0xf", type: "contract_call" })],
			[
				printEv(
					"0xf",
					0,
					POX5,
					Cl.tuple({
						topic: Cl.stringAscii("register-for-bond"),
						signer: Cl.principal(FASTPOOL_A),
					}),
				),
				printEv(
					"0xf",
					1,
					POX5,
					Cl.tuple({
						topic: Cl.stringAscii("set-signer-key"),
						"signer-manager": Cl.principal(FASTPOOL_B),
					}),
				),
				printEv(
					"0xf",
					2,
					POX5,
					Cl.tuple({
						topic: Cl.stringAscii("register-for-bond"),
						signer: Cl.principal(OTHER_SIGNER),
					}),
				),
			],
		);
		const matches = evaluateBlock(b, sources, new Map());
		const n = await emitChainOutbox(db, matches, keyMeta, 100, "0xblock");
		expect(n).toBe(2);
		const rows = await outboxRows(sub.id);
		expect(
			rows.map((r) => (r.row_pk as { event_index: number }).event_index).sort(),
		).toEqual([0, 1]);
	});

	it("emits one apply row per matched contract_call tx (event_index -1) and is idempotent", async () => {
		const sub = await makeChainSub([
			{ type: "contract_call", contractId: "SP1.amm" },
		]);
		const { sources, keyMeta } = buildSourcesMap([sub]);
		const b = block(
			[
				tx({
					tx_id: "0xa",
					type: "contract_call",
					contract_id: "SP1.amm",
					function_name: "swap",
				}),
			],
			[],
		);
		const matches = evaluateBlock(b, sources, new Map());

		const first = await emitChainOutbox(db, matches, keyMeta, 100, "0xblock");
		expect(first).toBe(1);
		// Re-emit the same block → dedup constraint suppresses duplicates.
		await emitChainOutbox(db, matches, keyMeta, 100, "0xblock");

		const rows = await outboxRows(sub.id);
		expect(rows).toHaveLength(1);
		expect(rows[0].kind).toBe("chain");
		expect(rows[0].event_type).toBe("chain.contract_call.apply");
		expect(rows[0].dedup_key).toBe(`chain:${sub.id}:0xa:-1:0xblock`);
		const payload = rows[0].payload as Record<string, unknown>;
		expect(payload.action).toBe("apply");
		expect(payload.block_hash).toBe("0xblock");
	});

	it("stores the block's time on the outbox row when passed", async () => {
		const sub = await makeChainSub([
			{ type: "contract_call", contractId: "SP1.amm" },
		]);
		const { sources, keyMeta } = buildSourcesMap([sub]);
		const b = block(
			[
				tx({
					tx_id: "0xtime",
					type: "contract_call",
					contract_id: "SP1.amm",
					function_name: "swap",
				}),
			],
			[],
		);
		const matches = evaluateBlock(b, sources, new Map());
		const blockTime = new Date("2026-09-25T00:00:00.000Z");

		await emitChainOutbox(db, matches, keyMeta, 100, "0xblock", blockTime);

		const rows = await outboxRows(sub.id);
		expect(rows).toHaveLength(1);
		expect(rows[0].block_time?.toISOString()).toBe(blockTime.toISOString());
		const payload = rows[0].payload as Record<string, unknown>;
		expect(payload.block_time).toBe(blockTime.toISOString());
	});

	it("leaves block_time null when not passed", async () => {
		const sub = await makeChainSub([
			{ type: "contract_call", contractId: "SP1.amm" },
		]);
		const { sources, keyMeta } = buildSourcesMap([sub]);
		const b = block(
			[
				tx({
					tx_id: "0xnotime",
					type: "contract_call",
					contract_id: "SP1.amm",
					function_name: "swap",
				}),
			],
			[],
		);
		const matches = evaluateBlock(b, sources, new Map());

		await emitChainOutbox(db, matches, keyMeta, 100, "0xblock");

		const rows = await outboxRows(sub.id);
		expect(rows).toHaveLength(1);
		expect(rows[0].block_time).toBeNull();
		const payload = rows[0].payload as Record<string, unknown>;
		expect(payload.block_time).toBeNull();
	});

	it("carries the block's time in an event-level payload", async () => {
		const sub = await makeChainSub([{ type: "stx_transfer" }]);
		const { sources, keyMeta } = buildSourcesMap([sub]);
		const b = block(
			[tx({ tx_id: "0xstx", type: "token_transfer" })],
			[
				ev({
					tx_id: "0xstx",
					event_index: 0,
					type: "stx_transfer_event",
					data: { sender: "A", recipient: "B", amount: "5" },
				}),
			],
		);
		const matches = evaluateBlock(b, sources, new Map());
		const blockTime = new Date("2026-05-01T11:59:48.000Z");

		const n = await emitChainOutbox(
			db,
			matches,
			keyMeta,
			100,
			"0xblock",
			blockTime,
		);
		expect(n).toBe(1);

		const rows = await outboxRows(sub.id);
		expect(rows[0].event_type).toBe("chain.stx_transfer.apply");
		const payload = rows[0].payload as Record<string, unknown>;
		expect(payload.block_time).toBe("2026-05-01T11:59:48.000Z");
	});

	it("emits one apply row per matched event for event-level triggers", async () => {
		const sub = await makeChainSub([{ type: "ft_transfer" }]);
		const { sources, keyMeta } = buildSourcesMap([sub]);
		const b = block(
			[tx({ tx_id: "0xb", type: "contract_call" })],
			[
				ev({
					tx_id: "0xb",
					event_index: 3,
					type: "ft_transfer_event",
					data: {
						asset_identifier: "SP1.t::x",
						sender: "A",
						recipient: "B",
						amount: "1",
					},
				}),
			],
		);
		const matches = evaluateBlock(b, sources, new Map());
		const n = await emitChainOutbox(db, matches, keyMeta, 100, "0xblock");
		expect(n).toBe(1);
		const rows = await outboxRows(sub.id);
		expect(rows[0].dedup_key).toBe(`chain:${sub.id}:0xb:3:0xblock`);
		expect(rows[0].event_type).toBe("chain.ft_transfer.apply");
	});

	it("a vm trigger and a classic trigger at the same tx ordinal are two deliveries", async () => {
		// print at event_index 0 and map_set at ordinal 0 in one tx: two
		// clocks. Without a clock namespace the second row collides on
		// (webhook_id, dedup_key) and is silently dropped.
		const sub = await makeChainSub([
			{ type: "print_event", contractId: "SP1.store" },
			{ type: "map_set", contractId: "SP1.store", map: "store" },
		]);
		const { sources, keyMeta } = buildSourcesMap([sub]);
		const b = block(
			[tx({ tx_id: "0xc", type: "contract_call" })],
			[
				ev({
					tx_id: "0xc",
					event_index: 0,
					type: "smart_contract_event",
					data: {
						contract_identifier: "SP1.store",
						topic: "print",
						raw_value: "0x0d0000000568656c6c6f",
					},
				}),
			],
			[
				ev({
					id: "0xc#vm:0",
					tx_id: "0xc",
					event_index: 0,
					type: "map_set",
					data: {
						contract_identifier: "SP1.store",
						map_name: "store",
						raw_key: "0x0a",
						raw_value: "0x0b",
					},
				}),
			],
		);
		const matches = evaluateBlock(b, sources, new Map());
		expect(matches).toHaveLength(2);

		const n = await emitChainOutbox(db, matches, keyMeta, 100, "0xblock");
		expect(n).toBe(2);
		const rows = await outboxRows(sub.id);
		const keys = rows.map((r) => r.dedup_key).sort();
		expect(keys).toEqual([
			`chain:${sub.id}:0xc:0:0xblock`,
			`chain:${sub.id}:0xc:vm:0:0xblock`,
		]);
		const vmRow = rows.find((r) => r.event_type === "chain.map_set.apply");
		expect(vmRow?.row_pk).toEqual({
			tx_id: "0xc",
			event_index: 0,
			clock: "vm",
		});
		const classicRow = rows.find(
			(r) => r.event_type === "chain.print_event.apply",
		);
		expect(classicRow?.row_pk).toEqual({ tx_id: "0xc", event_index: 0 });
	});

	it("replay emits is_replay rows with namespaced keys, coexisting with live, idempotent", async () => {
		const sub = await makeChainSub([
			{ type: "contract_call", contractId: "SP1.amm" },
		]);
		const { sources, keyMeta } = buildSourcesMap([sub]);
		const b = block(
			[
				tx({
					tx_id: "0xa",
					type: "contract_call",
					contract_id: "SP1.amm",
					function_name: "swap",
				}),
			],
			[],
		);
		const matches = evaluateBlock(b, sources, new Map());

		// Live delivery for the block.
		await emitChainOutbox(db, matches, keyMeta, 100, "0xblock");
		// Replay the same block — a distinct, replay-namespaced key, so it
		// re-delivers instead of being suppressed by the live row.
		const replayId = "abc123";
		const replayed = await emitChainOutbox(
			db,
			matches,
			keyMeta,
			100,
			"0xblock",
			undefined,
			{
				replayId,
			},
		);
		expect(replayed).toBe(1);
		// Re-running the same replay is a no-op (same replayId → same key).
		const again = await emitChainOutbox(
			db,
			matches,
			keyMeta,
			100,
			"0xblock",
			undefined,
			{ replayId },
		);
		expect(again).toBe(0);

		const rows = await outboxRows(sub.id);
		expect(rows).toHaveLength(2);
		const replayRow = rows.find((r) => r.is_replay === true);
		const liveRow = rows.find((r) => r.is_replay === false);
		expect(liveRow?.dedup_key).toBe(`chain:${sub.id}:0xa:-1:0xblock`);
		expect(replayRow?.dedup_key).toBe(
			`replay:${replayId}:chain:${sub.id}:0xa:-1:0xblock`,
		);
		expect(replayRow?.event_type).toBe("chain.contract_call.apply");
	});
});

describe("evaluator restart: durable cursor + idempotent outbox", () => {
	const db = getDb();
	const accountId = randomUUID();
	const NAME_PREFIX = `restart-${accountId}-`;

	afterAll(async () => {
		await db
			.deleteFrom("webhooks")
			.where("name", "like", `${NAME_PREFIX}%`)
			.execute();
	});

	async function makeChainSub(triggers: ChainTrigger[]): Promise<Webhook> {
		const { webhook } = await createWebhook(db, {
			accountId,
			name: `${NAME_PREFIX}${randomUUID()}`,
			triggers,
			url: "https://webhook.site/restart",
		});
		return webhook;
	}

	it("a crash before the cursor commits re-evaluates the same blocks without double-delivering", async () => {
		// Three blocks' worth of matching activity — what accumulated on chain
		// while the delivery service was stopped (docker/workload/tenant.compose.yml
		// `stop` only takes down `api`/`webhook-service`/`migrate`; `postgres`,
		// and the `trigger_evaluator_state` cursor it holds, keeps running).
		const sub = await makeChainSub([
			{ type: "contract_call", contractId: "SP1.amm" },
		]);
		const { sources, keyMeta } = buildSourcesMap([sub]);
		const heights = [101, 102, 103];
		const blocks = heights.map((h) =>
			block(
				[
					tx({
						tx_id: `0x${h}`,
						block_height: h,
						type: "contract_call",
						contract_id: "SP1.amm",
						function_name: "swap",
					}),
				],
				[],
			),
		);

		// First pass: the evaluator processes all three blocks and writes their
		// outbox rows, then the process dies before `advanceCursor` (in
		// `trigger-evaluator-loop.ts`) commits the new cursor position — the
		// exact window a container `stop` or crash can land in.
		let emitted = 0;
		for (const [i, b] of blocks.entries()) {
			const matches = evaluateBlock(b, sources, new Map());
			emitted += await emitChainOutbox(
				db,
				matches,
				keyMeta,
				heights[i],
				b.block.hash,
			);
		}
		expect(emitted).toBe(3);

		// Restart: since nothing advanced the cursor, the next process resumes
		// from the same starting point and re-evaluates the identical range —
		// this is what "start the evaluator again" actually replays.
		for (const [i, b] of blocks.entries()) {
			const matches = evaluateBlock(b, sources, new Map());
			await emitChainOutbox(db, matches, keyMeta, heights[i], b.block.hash);
		}

		const rows = await db
			.selectFrom("webhook_outbox")
			.selectAll()
			.where("webhook_id", "=", sub.id)
			.execute();
		// One row per block — the unique (webhook_id, dedup_key) constraint
		// suppressed every duplicate from the replayed pass.
		expect(rows).toHaveLength(3);
		expect(new Set(rows.map((r) => r.dedup_key)).size).toBe(3);
	});

	it("advanceCursor persists past a simulated restart: the next tick reads exactly what the last one committed", async () => {
		await db.deleteFrom("trigger_evaluator_state").execute();
		await db
			.insertInto("trigger_evaluator_state")
			.values({ id: true, last_processed_block: 100 })
			.execute();

		const cursorRow = () =>
			db
				.selectFrom("trigger_evaluator_state")
				.select("last_processed_block")
				.where("id", "=", true)
				.executeTakeFirst();

		// "A fresh process starts" — its cursor read is a plain DB read, so it
		// sees exactly what the last (now-dead) process last committed, not
		// height 0 and not wherever it happened to be mid-batch.
		expect(Number((await cursorRow())?.last_processed_block)).toBe(100);

		const generation = await readReorgGeneration(db);
		const { advanced } = await advanceCursor(db, 103, generation);
		expect(advanced).toBe(true);
		expect(Number((await cursorRow())?.last_processed_block)).toBe(103);
	});
});

describe("per-webhook pending outbox cap (DB)", () => {
	const db = getDb();
	const NAME_PREFIX = `outbox-cap-${randomUUID()}-`;
	const FROM = 2000;
	const TIP = FROM + 2;
	const EVENT_HEIGHT = FROM + 1;
	const saved = {
		cap: process.env.WEBHOOK_MAX_PENDING_OUTBOX,
		source: process.env.SUBGRAPH_SOURCE,
		indexUrl: process.env.SUBGRAPH_INDEX_API_URL,
	};

	async function cleanup(): Promise<void> {
		await db
			.deleteFrom("webhooks")
			.where("name", "like", `${NAME_PREFIX}%`)
			.execute();
	}

	async function makeSub(): Promise<Webhook> {
		const { webhook } = await createWebhook(db, {
			accountId: randomUUID(),
			name: `${NAME_PREFIX}${randomUUID()}`,
			triggers: [{ type: "stx_transfer" }],
			url: "https://webhook.site/outbox-cap",
		});
		return webhook;
	}

	async function seedOutbox(
		webhookId: string,
		status: "pending" | "delivered",
		count: number,
	): Promise<void> {
		if (count === 0) return;
		await db
			.insertInto("webhook_outbox")
			.values(
				Array.from({ length: count }, (_, i) => ({
					webhook_id: webhookId,
					kind: "chain" as const,
					block_height: 1,
					tx_id: `0xseed-${status}-${i}`,
					row_pk: { tx_id: `0xseed-${status}-${i}`, event_index: 0 },
					event_type: "chain.stx_transfer.apply",
					payload: {},
					dedup_key: `seed:${webhookId}:${status}:${i}`,
					status,
					...(status === "delivered" ? { delivered_at: new Date() } : {}),
				})),
			)
			.execute();
	}

	async function outboxCount(webhookId: string): Promise<number> {
		const rows = await db
			.selectFrom("webhook_outbox")
			.select("id")
			.where("webhook_id", "=", webhookId)
			.where("dedup_key", "not like", "seed:%")
			.execute();
		return rows.length;
	}

	function fakeHttp(eventsPerBlock = 1): IndexHttpClient {
		return {
			getIndexTip: async () => TIP,
			getIndexSourceTip: async () => TIP,
			getDecodedHeights: () => ({ stx_transfer: TIP }),
			waitIsSupported: () => true,
			walkBlocks: async (from: number, to: number) => {
				const rows = [];
				for (let h = from; h <= to; h++) {
					rows.push({
						block_height: h,
						block_hash: `0xh${h}`,
						parent_hash: `0xh${h - 1}`,
						burn_block_height: h,
						burn_block_hash: null,
						block_time: "2026-01-01T00:00:00.000Z",
					});
				}
				return rows;
			},
			walkTransactions: async () => [],
			walkEvents: async (_type: string, from: number, to: number) =>
				EVENT_HEIGHT >= from && EVENT_HEIGHT <= to
					? Array.from({ length: eventsPerBlock }, (_, i) => ({
							event_type: "stx_transfer",
							block_height: EVENT_HEIGHT,
							tx_id: "0xtx-cap",
							tx_index: 0,
							event_index: i,
							contract_id: null,
							tx_sender: "SP1",
							tx_type: "token_transfer",
							tx_status: "success",
							sender: "SP1",
							recipient: "SP2",
							amount: "1000",
							memo: null,
						}))
					: [],
		} as unknown as IndexHttpClient;
	}

	async function readCursor(): Promise<number> {
		const row = await db
			.selectFrom("trigger_evaluator_state")
			.select("last_processed_block")
			.where("id", "=", true)
			.executeTakeFirstOrThrow();
		return Number(row.last_processed_block);
	}

	async function writeCursor(height: number): Promise<void> {
		await db
			.updateTable("trigger_evaluator_state")
			.set({ last_processed_block: height })
			.where("id", "=", true)
			.execute();
	}

	beforeEach(cleanup);

	afterAll(async () => {
		await cleanup();
		await writeCursor(0);
		for (const [key, value] of [
			["WEBHOOK_MAX_PENDING_OUTBOX", saved.cap],
			["SUBGRAPH_SOURCE", saved.source],
			["SUBGRAPH_INDEX_API_URL", saved.indexUrl],
		] as const) {
			if (value === undefined) delete process.env[key];
			else process.env[key] = value;
		}
	});

	it("reads the cap from the environment and ignores non-positive values", () => {
		try {
			process.env.WEBHOOK_MAX_PENDING_OUTBOX = "7";
			expect(webhookMaxPendingOutbox()).toBe(7);
			process.env.WEBHOOK_MAX_PENDING_OUTBOX = "0";
			expect(webhookMaxPendingOutbox()).toBe(50_000);
			process.env.WEBHOOK_MAX_PENDING_OUTBOX = "nope";
			expect(webhookMaxPendingOutbox()).toBe(50_000);
			delete process.env.WEBHOOK_MAX_PENDING_OUTBOX;
			expect(webhookMaxPendingOutbox()).toBe(50_000);
		} finally {
			if (saved.cap === undefined)
				delete process.env.WEBHOOK_MAX_PENDING_OUTBOX;
			else process.env.WEBHOOK_MAX_PENDING_OUTBOX = saved.cap;
		}
	});

	it("capRowsPerWebhook keeps rows within each webhook's remaining budget", () => {
		const row = (webhook_id: string, i: number) =>
			({ webhook_id, dedup_key: `${webhook_id}:${i}` }) as never;
		const budget = new Map([["a", 2]]);
		const kept = capRowsPerWebhook(
			[row("a", 0), row("a", 1), row("a", 2), row("b", 0), row("b", 1)],
			budget,
		);
		expect(kept).toHaveLength(4);
		expect(budget.get("a")).toBe(0);
	});

	it("findCappedWebhookIds counts only pending rows toward the cap", async () => {
		const a = await makeSub();
		const b = await makeSub();
		await seedOutbox(a.id, "pending", 5);
		await seedOutbox(b.id, "pending", 2);
		await seedOutbox(b.id, "delivered", 10);

		const capped = await findCappedWebhookIds(db, [a.id, b.id], 5);
		expect(capped.has(a.id)).toBe(true);
		expect(capped.has(b.id)).toBe(false);
		expect(await pendingOutboxCountCapped(db, a.id, 3)).toBe(3);
		expect(await pendingOutboxCountCapped(db, b.id, 5)).toBe(2);
		expect((await findCappedWebhookIds(db, [], 5)).size).toBe(0);
	});

	it("emitChainOutbox stops inserting once a webhook's budget is spent", async () => {
		const sub = await makeSub();
		const { sources, keyMeta } = buildSourcesMap([sub]);
		const events = [0, 1, 2, 3].map((i) =>
			ev({
				tx_id: "0xbudget",
				event_index: i,
				type: "stx_transfer_event",
				data: { sender: "A", recipient: "B", amount: "5" },
			}),
		);
		const matches = evaluateBlock(
			block([tx({ tx_id: "0xbudget", type: "token_transfer" })], events),
			sources,
			new Map(),
		);
		const budget = new Map([[sub.id, 2]]);
		const n = await emitChainOutbox(
			db,
			matches,
			keyMeta,
			100,
			"0xblock",
			undefined,
			{
				budget,
			},
		);
		expect(n).toBe(2);
		expect(await outboxCount(sub.id)).toBe(2);
	});

	it("a tick skips a webhook at its cap, still emits for others, and advances the cursor", async () => {
		process.env.WEBHOOK_MAX_PENDING_OUTBOX = "3";
		process.env.SUBGRAPH_SOURCE = "streams-index";
		process.env.SUBGRAPH_INDEX_API_URL = "http://index.invalid";
		const full = await makeSub();
		const open = await makeSub();
		await seedOutbox(full.id, "pending", 3);
		await writeCursor(FROM);

		const result = await runEvaluatorOnce(db, { httpClient: fakeHttp() });

		expect(result.advanced).toBe(true);
		expect(await readCursor()).toBe(TIP);
		expect(await outboxCount(open.id)).toBe(1);
		expect(await outboxCount(full.id)).toBe(0);
	});

	async function readGap(
		webhookId: string,
	): Promise<{ from: number | null; to: number | null }> {
		const row = await db
			.selectFrom("webhooks")
			.select(["outbox_gap_from", "outbox_gap_to"])
			.where("id", "=", webhookId)
			.executeTakeFirstOrThrow();
		return {
			from: row.outbox_gap_from === null ? null : Number(row.outbox_gap_from),
			to: row.outbox_gap_to === null ? null : Number(row.outbox_gap_to),
		};
	}

	async function drainSeeded(webhookId: string): Promise<void> {
		await db
			.updateTable("webhook_outbox")
			.set({ status: "delivered", delivered_at: new Date() })
			.where("webhook_id", "=", webhookId)
			.where("dedup_key", "like", "seed:%")
			.execute();
	}

	it("a tick that skips a capped webhook records the skipped blocks as its gap", async () => {
		process.env.WEBHOOK_MAX_PENDING_OUTBOX = "3";
		process.env.SUBGRAPH_SOURCE = "streams-index";
		process.env.SUBGRAPH_INDEX_API_URL = "http://index.invalid";
		const full = await makeSub();
		const open = await makeSub();
		await seedOutbox(full.id, "pending", 3);
		await writeCursor(FROM);

		await runEvaluatorOnce(db, { httpClient: fakeHttp() });

		expect(await readGap(full.id)).toEqual({ from: FROM + 1, to: TIP });
		expect(await readGap(open.id)).toEqual({ from: null, to: null });
	});

	it("the gap is backfilled once the queue drains, with no duplicates", async () => {
		process.env.WEBHOOK_MAX_PENDING_OUTBOX = "3";
		process.env.SUBGRAPH_SOURCE = "streams-index";
		process.env.SUBGRAPH_INDEX_API_URL = "http://index.invalid";
		const sub = await makeSub();
		await seedOutbox(sub.id, "pending", 3);
		await writeCursor(FROM);
		const http = fakeHttp();

		await runEvaluatorOnce(db, { httpClient: http });
		expect(await outboxCount(sub.id)).toBe(0);

		await drainSeeded(sub.id);
		await runEvaluatorOnce(db, { httpClient: http });
		expect(await outboxCount(sub.id)).toBe(1);
		expect(await readGap(sub.id)).toEqual({ from: null, to: null });

		await runEvaluatorOnce(db, { httpClient: http });
		expect(await outboxCount(sub.id)).toBe(1);
	});

	it("a budget that runs out mid-batch records a gap", async () => {
		process.env.WEBHOOK_MAX_PENDING_OUTBOX = "2";
		process.env.SUBGRAPH_SOURCE = "streams-index";
		process.env.SUBGRAPH_INDEX_API_URL = "http://index.invalid";
		const sub = await makeSub();
		await writeCursor(FROM);
		const http = fakeHttp(4);

		await runEvaluatorOnce(db, { httpClient: http });
		expect(await outboxCount(sub.id)).toBe(2);
		expect(await readGap(sub.id)).toEqual({ from: FROM + 1, to: TIP });

		await db
			.updateTable("webhook_outbox")
			.set({ status: "delivered", delivered_at: new Date() })
			.where("webhook_id", "=", sub.id)
			.execute();
		await runEvaluatorOnce(db, { httpClient: http });
		expect(await outboxCount(sub.id)).toBe(4);

		await db
			.updateTable("webhook_outbox")
			.set({ status: "delivered", delivered_at: new Date() })
			.where("webhook_id", "=", sub.id)
			.execute();
		await runEvaluatorOnce(db, { httpClient: http });
		expect(await outboxCount(sub.id)).toBe(4);
		expect(await readGap(sub.id)).toEqual({ from: null, to: null });

		await runEvaluatorOnce(db, { httpClient: http });
		expect(await outboxCount(sub.id)).toBe(4);
	});

	it("uncapped webhooks get cap minus pending as their budget", async () => {
		process.env.WEBHOOK_MAX_PENDING_OUTBOX = "5";
		process.env.SUBGRAPH_SOURCE = "streams-index";
		process.env.SUBGRAPH_INDEX_API_URL = "http://index.invalid";
		const sub = await makeSub();
		await seedOutbox(sub.id, "pending", 3);
		await writeCursor(FROM);

		await runEvaluatorOnce(db, { httpClient: fakeHttp(4) });

		expect(await outboxCount(sub.id)).toBe(2);
		expect((await readGap(sub.id)).to).toBe(TIP);
	});
});
