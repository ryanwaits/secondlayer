import { getErrorMessage } from "@secondlayer/shared";
import { logger } from "@secondlayer/shared/logger";
import type { SubgraphDefinition, SubgraphFilter } from "../types.ts";
import { decodeEventData } from "./clarity.ts";
import type { SubgraphContext } from "./context.ts";
import { recordHandlerError } from "./error-groups.ts";
import { buildEventPayload } from "./payload.ts";
import { validatePrintPayload } from "./print-validate.ts";
import { abortsBlock } from "./realm.ts";
import type { MatchedTx } from "./source-matcher.ts";
import { recordPrintViolation } from "./violations.ts";

export {
	buildContractCallInput,
	buildEventPayload,
	decodeFunctionArgs,
	decodeRawResult,
	decodeStateHex,
	mapAbiTypes,
} from "./payload.ts";

const DEFAULT_ERROR_THRESHOLD = 50;

export interface RunResult {
	processed: number;
	errors: number;
	/** Events that survived the post-decode topic filter, i.e. what a handler
	 *  was actually offered (whether it then ran, errored, or failed `prints`).
	 *  The matcher cannot see topics (payload is raw hex there), so its match
	 *  count over-reports for a topic-filtered source. */
	delivered: number;
	/** Print events skipped because their decoded payload did not match the
	 *  source's declared `prints` schema. Never an error: skipping keeps the
	 *  block committable, which the checkpoint model requires. */
	skipped?: number;
}

/**
 * Run a subgraph's keyed handlers against all matched transactions/events.
 *
 * Each MatchedTx carries a sourceName from the matcher. The runner looks up
 * the handler of the same name in subgraph.handlers.
 *
 * Does NOT flush — caller is responsible for flushing ctx after run.
 */
export async function runHandlers(
	subgraph: SubgraphDefinition,
	matched: MatchedTx[],
	ctx: SubgraphContext,
	opts?: { errorThreshold?: number; subgraphId?: string },
): Promise<RunResult> {
	let processed = 0;
	let errors = 0;
	let skipped = 0;
	let delivered = 0;
	const threshold = opts?.errorThreshold ?? DEFAULT_ERROR_THRESHOLD;

	const filterLookup = new Map<string, SubgraphFilter>();
	if (!Array.isArray(subgraph.sources)) {
		for (const [name, filter] of Object.entries(
			subgraph.sources as Record<string, SubgraphFilter>,
		)) {
			filterLookup.set(name, filter);
		}
	}

	// Flatten matches to per-event dispatch units and sort into CHAIN order
	// (tx_index, then event_index; tx-level matches first within their tx).
	// The matcher groups results by source, so without this a block's mints
	// all run before (or after) its transfers — a debit could apply before
	// the same block's funding credit, which on-chain ordering forbids. Chain
	// order makes per-statement invariants (e.g. uint CHECK >= 0) sound.
	type DispatchUnit = {
		tx: MatchedTx["tx"];
		sourceName: string;
		event: MatchedTx["events"][0] | null;
	};
	const units: DispatchUnit[] = [];
	for (const { tx, events, sourceName } of matched) {
		if (events.length === 0) {
			units.push({ tx, sourceName, event: null });
		} else {
			for (const event of events) units.push({ tx, sourceName, event });
		}
	}
	// Within a tx the classic clock runs first, then the vm clock: the two
	// ordinals are not comparable, so they are never interleaved.
	const clockRank = (e: DispatchUnit["event"]) => (e?.clock === "vm" ? 1 : 0);
	units.sort(
		(a, b) =>
			(a.tx.tx_index ?? 0) - (b.tx.tx_index ?? 0) ||
			clockRank(a.event) - clockRank(b.event) ||
			(a.event?.event_index ?? -1) - (b.event?.event_index ?? -1),
	);

	for (const { tx, event, sourceName } of units) {
		if (errors >= threshold) {
			logger.error(
				"Subgraph error threshold reached, skipping remaining events",
				{
					subgraph: subgraph.name,
					errors,
					threshold,
				},
			);
			return {
				processed,
				errors,
				delivered,
				...(skipped > 0 ? { skipped } : {}),
			};
		}

		const filter = filterLookup.get(sourceName);
		const handler = subgraph.handlers[sourceName] ?? null;
		if (!handler) {
			logger.warn("No handler found for source", {
				subgraph: subgraph.name,
				sourceName,
				txId: tx.tx_id,
			});
			continue;
		}

		ctx.setTx({
			txId: tx.tx_id,
			sender: tx.sender,
			type: tx.type,
			status: tx.status,
			contractId: tx.contract_id ?? null,
			functionName: tx.function_name ?? null,
		});

		// Checkpoint the ops queue: a handler that throws mid-way must
		// contribute nothing — a partial flush (e.g. a debit without its
		// credit) silently corrupts accumulator tables (fix-f040 B6).
		const checkpoint = ctx.opsCheckpoint();
		try {
			let payload: Record<string, unknown>;
			if (event === null) {
				payload = filter
					? buildEventPayload(filter, tx, null)
					: {
							tx: {
								txId: tx.tx_id,
								sender: tx.sender,
								type: tx.type,
								status: tx.status,
								contractId: tx.contract_id,
								functionName: tx.function_name,
							},
						};
			} else if (filter) {
				payload = buildEventPayload(filter, tx, event);
			} else {
				const decoded = decodeEventData(event.data) as Record<string, unknown>;
				payload = {
					...decoded,
					_eventId: event.id,
					_eventType: event.type,
					_eventIndex: event.event_index,
					tx: {
						txId: tx.tx_id,
						sender: tx.sender,
						type: tx.type,
						status: tx.status,
						contractId: tx.contract_id,
						functionName: tx.function_name,
					},
				};
			}

			// Post-decode topic filter for print_event — source-matcher defers this
			// because data.value is raw hex at match time; apply it now after decode.
			if (
				event !== null &&
				filter?.type === "print_event" &&
				filter.topic &&
				payload.topic !== filter.topic
			) {
				continue;
			}
			delivered++;

			// Declared `prints` is the developer's stated payload shape, so a
			// mismatch is a real defect (a contract upgrade, or a declaration
			// that never matched — the bns-names class, where every event
			// decoded to null for an entire deploy). Skip + log rather than
			// write nulls; never throw, which would wedge the block.
			if (event !== null && filter?.type === "print_event" && filter.prints) {
				const printPayload = payload as {
					topic?: string;
					data?: Record<string, unknown>;
				};
				const verdict = validatePrintPayload(
					filter.prints,
					printPayload.topic ?? "",
					printPayload.data ?? {},
				);
				if (!verdict.ok) {
					skipped++;
					logger.warn("Print payload does not match declared prints schema", {
						subgraph: subgraph.name,
						sourceName,
						topic: printPayload.topic,
						txId: tx.tx_id,
						reason: verdict.reason,
					});
					void recordPrintViolation({
						subgraphId: opts?.subgraphId,
						subgraphName: subgraph.name,
						sourceName,
						blockHeight: ctx.block.height,
						txId: tx.tx_id,
						reason: verdict.reason,
						samplePayload: {
							topic: printPayload.topic ?? "",
							data: printPayload.data ?? {},
						},
					});
					continue;
				}
			}

			await handler(payload, ctx);
			processed++;
		} catch (err) {
			// Determinism breaks (verifiable subgraphs) and reads the
			// processor couldn't complete (DB, node): the output would depend
			// on the run, so abort the block and retry rather than commit it
			// without this event.
			if (abortsBlock(err)) throw err;
			ctx.rollbackTo(checkpoint);
			errors++;
			recordHandlerError({
				subgraphId: opts?.subgraphId,
				subgraphName: subgraph.name,
				sourceName,
				eventType: event?.type ?? null,
				txId: tx.tx_id,
				blockHeight: ctx.block.height,
				err,
			});
			logger.error("Subgraph handler error", {
				subgraph: subgraph.name,
				sourceName,
				txId: tx.tx_id,
				...(event !== null ? { eventId: event.id, eventType: event.type } : {}),
				error: getErrorMessage(err),
			});
		}
	}

	return { processed, errors, delivered, ...(skipped > 0 ? { skipped } : {}) };
}
