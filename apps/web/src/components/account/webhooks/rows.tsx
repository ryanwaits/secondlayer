"use client";

import { type WebhooksSeed, useWebhooksCache } from "@/lib/webhooks-store";
import type { WebhookSummary } from "@secondlayer/sdk";
import { type HourlySeries, type RowState, listRowState } from "./view";

export interface WebhookRowModel {
	webhook: WebhookSummary;
	series: HourlySeries | undefined;
	state: RowState;
}

export function rowModel(
	webhook: WebhookSummary,
	series: HourlySeries | undefined,
	hours: readonly string[],
	summaryLoaded = true,
): WebhookRowModel {
	return {
		webhook,
		series,
		state: listRowState(webhook, series, hours, !summaryLoaded),
	};
}

export function useWebhookRows(seed?: WebhooksSeed): {
	rows: WebhookRowModel[] | null;
	hours: readonly string[];
	summaryLoaded: boolean;
} {
	const cache = useWebhooksCache(seed);
	const list = cache.list?.data ?? null;
	const hours = cache.summary?.data.hours ?? [];
	const seriesById = new Map(
		(cache.summary?.data.webhooks ?? []).map((w) => [w.id, w] as const),
	);

	const summaryLoaded = cache.summary !== undefined;

	if (!list) return { rows: null, hours, summaryLoaded };
	return {
		hours,
		summaryLoaded,
		rows: list.map((w) =>
			rowModel(w, seriesById.get(w.id), hours, summaryLoaded),
		),
	};
}
