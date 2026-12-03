import {
	groupDigits,
	haltLine,
	subgraphSync,
	subgraphTone,
} from "@/lib/subgraph-view";
import type { SubgraphListItem } from "@/lib/subgraphs-store";
import type { WebhookRowModel } from "../webhooks/rows";
import { displayStatus } from "../webhooks/shared";

export type StatusGroup = "ok" | "hi" | "alarm" | "idle";
export type RowStatus = { group: StatusGroup; label: string | null };

export const WEBHOOK_GROUP_LABELS: Record<StatusGroup, string> = {
	ok: "Healthy",
	hi: "Needs a look",
	alarm: "Failing",
	idle: "Paused",
};
export const SUBGRAPH_GROUP_LABELS: Record<StatusGroup, string> = {
	ok: "Healthy",
	hi: "Needs a look",
	alarm: "Halted or failing",
	idle: "Catching up",
};

export function webhookStatus(model: WebhookRowModel): RowStatus {
	if (displayStatus(model.webhook) === "paused") {
		return { group: "idle", label: "Paused" };
	}
	if (model.state.tone === "alarm") return { group: "alarm", label: "Failing" };
	if (model.state.tone === "hi") return { group: "hi", label: "Needs a look" };
	return { group: "ok", label: null };
}

const blocksToGo = (n: number) =>
	`${groupDigits(String(n))} ${n === 1 ? "block" : "blocks"} to go`;

/** Lag is progress, never "behind". */
export function subgraphStatus(
	item: SubgraphListItem,
	errors24h: number | null,
): RowStatus {
	// Halted (watchdog, operator, or repeated block failures) is not the same
	// as handler errors: it stays stopped until a redeploy or reindex.
	if (item.status === "error") return { group: "alarm", label: "Halted" };
	const tone = subgraphTone(item.status, errors24h);
	if (tone === "alarm") return { group: "alarm", label: "Failing" };
	if (tone === "hi") return { group: "hi", label: "Needs a look" };
	const remaining = item.blocksRemaining ?? 0;
	switch (subgraphSync(item)) {
		case "reindexing":
			return {
				group: "idle",
				label:
					remaining > 0
						? `Reindexing · ${blocksToGo(remaining)}`
						: "Reindexing",
			};
		case "catching_up":
			return {
				group: "idle",
				label: `Catching up · ${blocksToGo(remaining)}`,
			};
		default:
			// A status this dashboard doesn't know (a newer tenant API) reads as
			// its own name instead of as healthy.
			return item.status === "active" || item.status === "error"
				? { group: "ok", label: null }
				: {
						group: "idle",
						label: item.status.charAt(0).toUpperCase() + item.status.slice(1),
					};
	}
}

export function webhookWhyLine(model: WebhookRowModel): string | null {
	const { tone, text } = model.state;
	return tone === "alarm" || text === "Counting…" ? text : null;
}

export function subgraphWhyLine(
	name: string,
	errors24h: number | null,
	item?: { status: string; lastError?: string | null },
): string | null {
	const halt = item ? haltLine(item) : null;
	if (halt) return halt;
	if (errors24h && errors24h > 0) {
		return `${errors24h} handler ${errors24h === 1 ? "error" : "errors"} in 24h`;
	}
	return null;
}
