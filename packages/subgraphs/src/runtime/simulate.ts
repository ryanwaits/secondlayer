import type { ChainApplyEnvelope } from "@secondlayer/shared";
import type { Database, InsertWebhookOutbox } from "@secondlayer/shared/db";
import type {
	ChainTrigger,
	SimulateWebhookSample,
} from "@secondlayer/shared/schemas/webhooks";
import type { Kysely } from "kysely";
import { type BlockData, loadBlockRange } from "./batch-loader.ts";
import {
	type ChainDataReader,
	databaseChainDataReader,
} from "./chain-data-reader.ts";
import {
	type TriggerOwner,
	blockTimeOf,
	buildSourcesMap,
	buildTraitContracts,
	chainApplyRows,
	evaluateBlock,
	loadSbtcEventsForRange,
	sbtcApplyRows,
} from "./trigger-evaluator.ts";

/** Triggers that do not fire on a Stacks block: settlement waits on a Bitcoin
 *  confirmation, and Runes run on Bitcoin heights. */
export const SIMULATE_UNSUPPORTED_TRIGGERS: ReadonlySet<ChainTrigger["type"]> =
	new Set([
		"sbtc_withdrawal_swept_confirmed",
		"rune_etch",
		"rune_mint",
		"rune_transfer",
		"rune_burn",
	]);

const VM_TRIGGERS: ReadonlySet<string> = new Set([
	"nested_contract_call",
	"var_set",
	"map_set",
	"map_insert",
	"map_delete",
]);
const TX_TRIGGERS: ReadonlySet<string> = new Set([
	"contract_call",
	"contract_deploy",
]);
const PRINT_EVENT_TYPES = ["smart_contract_event", "contract_event"];
const BATCH_BLOCKS = 200;

export interface SimulateResult {
	from_height: number;
	to_height: number;
	scanned_blocks: number;
	matched_count: number;
	samples: SimulateWebhookSample[];
	/** Rows of the event types the triggers read: Stacks events, transactions
	 *  and sBTC rows (`classic`), contract state rows (`vm`). */
	scanned_rows: { classic: number; vm: number };
}

export interface SimulateInput {
	triggers: ChainTrigger[];
	fromHeight: number;
	toHeight: number;
	limit: number;
}

export interface SimulateSources {
	loadBlockRange(
		fromHeight: number,
		toHeight: number,
	): Promise<Map<number, BlockData>>;
	reader: ChainDataReader;
}

function classicEventTypes(triggers: ChainTrigger[]): Set<string> {
	const types = new Set<string>();
	for (const { type } of triggers) {
		if (type === "print_event") for (const t of PRINT_EVENT_TYPES) types.add(t);
		else if (!VM_TRIGGERS.has(type) && !TX_TRIGGERS.has(type))
			types.add(`${type}_event`);
	}
	return types;
}

function scannedRows(
	block: BlockData,
	triggers: ChainTrigger[],
	classicTypes: Set<string>,
): { classic: number; vm: number } {
	const vmTypes = new Set<string>(
		triggers.filter((t) => VM_TRIGGERS.has(t.type)).map((t) => t.type),
	);
	const readsTxs = triggers.some((t) => TX_TRIGGERS.has(t.type));
	const events = block.events.filter((e) => classicTypes.has(e.type)).length;
	const vm = (block.vmEvents ?? []).filter((e) => vmTypes.has(e.type)).length;
	return { classic: events + (readsTxs ? block.txs.length : 0), vm };
}

function toSample(row: InsertWebhookOutbox): SimulateWebhookSample {
	return {
		block_height: Number(row.block_height),
		tx_id: row.tx_id ?? "",
		event_type: row.event_type,
		payload: row.payload as ChainApplyEnvelope,
	};
}

/**
 * Run webhook triggers over a historical block range with the live matcher and
 * return the apply envelopes they would have produced. Reads only: nothing is
 * written to the outbox and nothing is sent.
 */
export async function simulateTriggers(
	input: SimulateInput,
	sources: SimulateSources,
): Promise<SimulateResult> {
	const owner: TriggerOwner = { id: "simulate", triggers: input.triggers };
	const { sources: filters, keyMeta } = buildSourcesMap([owner]);
	const classicTypes = classicEventTypes(input.triggers);
	const result: SimulateResult = {
		from_height: input.fromHeight,
		to_height: input.toHeight,
		scanned_blocks: 0,
		matched_count: 0,
		samples: [],
		scanned_rows: { classic: 0, vm: 0 },
	};

	for (
		let from = input.fromHeight;
		from <= input.toHeight;
		from += BATCH_BLOCKS
	) {
		const to = Math.min(from + BATCH_BLOCKS - 1, input.toHeight);
		const blocks = await sources.loadBlockRange(from, to);
		const traitContracts = await buildTraitContracts([owner], to, {
			reader: sources.reader,
		});
		const sbtcByHeight = await loadSbtcEventsForRange([owner], from, to, {
			reader: sources.reader,
		});
		for (let height = from; height <= to; height++) {
			const block = blocks.get(height);
			if (!block) continue;
			result.scanned_blocks++;
			const rows = scannedRows(block, input.triggers, classicTypes);
			const sbtcRows = sbtcByHeight.get(height) ?? [];
			result.scanned_rows.classic += rows.classic + sbtcRows.length;
			result.scanned_rows.vm += rows.vm;
			const blockTime = blockTimeOf(block.block);
			const applied = [
				...chainApplyRows(
					evaluateBlock(block, filters, traitContracts),
					keyMeta,
					height,
					block.block.hash,
					blockTime,
				),
				...sbtcApplyRows(
					[owner],
					height,
					block.block.hash,
					sbtcRows,
					blockTime,
				),
			];
			result.matched_count += applied.length;
			for (const row of applied) {
				if (result.samples.length >= input.limit) break;
				result.samples.push(toSample(row));
			}
		}
	}
	return result;
}

/** Sources that read the chain Postgres directly: no HTTP, read-only. */
export function databaseSimulateSources(db: Kysely<Database>): SimulateSources {
	return {
		loadBlockRange: (from, to) => loadBlockRange(db, from, to),
		reader: databaseChainDataReader(db),
	};
}
