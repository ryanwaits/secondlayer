import { isPlatformMode } from "@secondlayer/shared/mode";
import { Hono } from "hono";

const RETAINED_SURFACES = [
	{
		name: "index",
		path: "/v1/index",
		description:
			"Decoded chain events via /v1/index/events?event_type=… (stx/ft/nft transfers, mints, burns, stacking locks, and contract prints), with typed ft-transfers/nft-transfers aliases.",
		auth: "open on this instance",
	},
	{
		name: "streams",
		path: "/v1/streams",
		description:
			"Raw, ordered, cursor-paginated firehose with reorg awareness.",
		auth: "open on this instance",
	},
	{
		name: "subgraphs",
		path: "/v1/subgraphs",
		description:
			"Custom indexed views. Unique local name. Cursor envelope: { rows, next_cursor, tip }.",
		auth: "open on this instance",
	},
	{
		name: "proofs",
		path: "/v1/proofs",
		description:
			"Chain proofs to check Index rows without trusting this API: state witnesses, signed blocks, MARF proofs, burn-block preimages, Bitcoin headers. Proxied unchanged from the node and its proof sidecar. Never metered.",
		auth: "open on this instance",
	},
	{
		name: "bitcoin",
		path: "/v1/bitcoin",
		description:
			"Live reads from this instance's Bitcoin node: GET /v1/bitcoin/outspend/{txid}/{vout} says whether an output is spent, and by which transaction.",
		auth: "open on this instance",
	},
	{
		name: "instance",
		path: "/v1/instance",
		description:
			"Local catalog: instance status, subgraphs, webhooks, and default features. No signup or pricing.",
		auth: "open on this instance",
	},
] as const;

const HOSTED_SURFACES = [
	{
		name: "index",
		path: "/v1/index",
		description:
			"Decoded chain events via /v1/index/events?event_type=… (stx/ft/nft transfers, mints, burns, stacking locks, and contract prints), with typed ft-transfers/nft-transfers aliases.",
		auth: "bearer required (account key sk-sl_*), metered per row",
	},
	{
		name: "streams",
		path: "/v1/streams",
		description:
			"Raw, ordered, cursor-paginated firehose with reorg awareness.",
		auth: "bearer required, metered per row",
	},
	{
		name: "subgraphs",
		path: "/v1/subgraphs",
		description:
			"Your own subgraph tables, deployed and queried through the hosted stack.",
		auth: "bearer required (account key sk-sl_*); private per account",
	},
	{
		name: "webhooks",
		path: "/api/webhooks",
		description: "Signed chain event POSTs to your endpoint.",
		auth: "bearer required (account key sk-sl_*)",
	},
	{
		name: "proofs",
		path: "/v1/proofs",
		description:
			"Chain proofs to check Index rows without trusting this API: state witnesses, signed blocks, MARF proofs, burn-block preimages, Bitcoin headers. Proxied unchanged from the node and its proof sidecar.",
		auth: "no key needed; free; rate limited per IP, higher per account with a key",
	},
	{
		name: "bitcoin",
		path: "/v1/bitcoin",
		description:
			"Live reads from the Bitcoin node: GET /v1/bitcoin/outspend/{txid}/{vout} says whether an output is spent, and by which transaction.",
		auth: "bearer required, metered per answer",
	},
	{
		name: "feedback",
		path: "/v1/feedback",
		description:
			"POST a problem report: the request_id from an error body plus what you were trying to do. The server attaches its record of the failed call.",
		auth: "bearer required (account key)",
	},
] as const;

export function createV1IndexRouter() {
	const router = new Hono();

	router.get("/", (c) =>
		c.json({
			surfaces: isPlatformMode() ? HOSTED_SURFACES : RETAINED_SURFACES,
			openapi: "/v1/openapi.json",
			envelope_examples: {
				cursor_paginated: {
					events: ["..."],
					next_cursor: "7960000:42",
					tip: { block_height: 7978686, lag_seconds: 12 },
					reorgs: [
						{
							detected_at: "2026-05-16T00:00:00Z",
							new_canonical_tip: "7960000:42",
							new_canonical_height: 7960000,
							new_canonical_event_index: 42,
						},
					],
				},
			},
			cursor_format: "<block_height>:<event_index> (opaque resume token)",
		}),
	);

	return router;
}

export default createV1IndexRouter();
