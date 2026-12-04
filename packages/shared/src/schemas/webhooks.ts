import { z } from "zod";
import { normalizeBtcTxid } from "../btc-txid";
import type { ChainApplyEnvelope } from "../webhooks/chain-envelopes";
import type { WebhookHealth, WebhookPauseReason } from "../webhooks/health";

export {
	CHAIN_TRIGGER_FIELDS,
	CHAIN_TRIGGER_TYPES,
} from "./chain-triggers";
export type { ChainTriggerType } from "./chain-triggers";

export const WEBHOOK_FORMATS = [
	"standard-webhooks",
	"inngest",
	"trigger",
	"cloudflare",
	"cloudevents",
	"raw",
] as const;

/** The database accepts only `active` and `paused`; a failing receiver is
 *  `health`, not a status. */
export const WEBHOOK_STATUSES = ["active", "paused"] as const;

/**
 * Delivery-cap ceilings. Self-host defaults keep today's hardcoded limits
 * (100 retries, 300s timeout); an operator raises or lowers them per env.
 * Read live (not baked in at import) so a changed env var takes effect on
 * the next request without a process restart, and so tests can override
 * per-case.
 */
export const WEBHOOK_MAX_RETRIES_CEILING_DEFAULT = 100;
export const WEBHOOK_TIMEOUT_MS_CEILING_DEFAULT = 300_000;

function ceilingFromEnv(envVar: string, fallback: number): number {
	const raw = process.env[envVar];
	if (raw === undefined) return fallback;
	const parsed = Number.parseInt(raw, 10);
	return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function webhookMaxRetriesCeiling(): number {
	return ceilingFromEnv(
		"WEBHOOK_MAX_RETRIES_CEILING",
		WEBHOOK_MAX_RETRIES_CEILING_DEFAULT,
	);
}

export function webhookTimeoutMsCeiling(): number {
	return ceilingFromEnv(
		"WEBHOOK_TIMEOUT_MS_CEILING",
		WEBHOOK_TIMEOUT_MS_CEILING_DEFAULT,
	);
}

function maxRetriesField() {
	return z
		.number()
		.int()
		.min(0)
		.optional()
		.superRefine((v, ctx) => {
			if (v === undefined) return;
			const ceiling = webhookMaxRetriesCeiling();
			if (v > ceiling) {
				ctx.addIssue({
					code: "custom",
					message: `maxRetries exceeds ceiling (${ceiling})`,
				});
			}
		});
}

function timeoutMsField() {
	return z
		.number()
		.int()
		.min(100)
		.optional()
		.superRefine((v, ctx) => {
			if (v === undefined) return;
			const ceiling = webhookTimeoutMsCeiling();
			if (v > ceiling) {
				ctx.addIssue({
					code: "custom",
					message: `timeoutMs exceeds ceiling (${ceiling})`,
				});
			}
		});
}

const webhookUrl = z
	.string()
	.trim()
	.min(1)
	.refine(
		(value) => value.startsWith("http://") || value.startsWith("https://"),
		"must be an http(s) URL",
	);

const name = z.string().trim().min(1).max(128);

/** Webhook names another first-party product owns and looks up by name.
 *  Renaming one breaks that product's reconcile, so the API refuses it and
 *  the dashboard shows the owner instead of Rename. Prefix -> display name. */
export const MANAGED_NAME_PREFIXES: Readonly<Record<string, string>> = {
	"sentinel:": "Sentinel",
};

export function managedByForName(name: string): string | null {
	for (const [prefix, owner] of Object.entries(MANAGED_NAME_PREFIXES)) {
		if (name.startsWith(prefix)) return owner;
	}
	return null;
}

export const WebhookStatusSchema: z.ZodType<WebhookStatus> =
	z.enum(WEBHOOK_STATUSES);
export const WebhookFormatSchema: z.ZodType<WebhookFormat> =
	z.enum(WEBHOOK_FORMATS);

// Defined here (not imported from @secondlayer/subgraphs) to avoid a shared→subgraphs
// cycle; the evaluator maps these to `SubgraphFilter` at match time. Amounts are
// non-negative integer strings (uint128 can exceed JS safe-int) or numbers.

const runeRef = z.string().trim().min(1);

const triggerAmount = z.union([
	z.string().trim().regex(/^\d+$/, "must be a non-negative integer string"),
	z.number().int().nonnegative(),
]);
const triggerPattern = z.string().trim().min(1);
const triggerExact = z.string().trim().min(1);
const btcTxid = z.string().transform((value, ctx) => {
	const txid = normalizeBtcTxid(value);
	if (txid === null) {
		ctx.addIssue({
			code: "custom",
			message: "must be a 64-character hex Bitcoin txid (0x optional)",
		});
		return z.NEVER;
	}
	return txid;
});
const trait = z.string().trim().min(1);

/**
 * `print_event` `where`: equality on top-level keys of the decoded print
 * tuple, spelled as the contract prints them. An array is any-of; multiple
 * keys AND. Values compare against the field's JSON-normalized form.
 */
const printWhereValue = z.string().min(1).max(256);
export const PrintWhereSchema: z.ZodType<Record<string, string | string[]>> = z
	.record(
		z.string().trim().min(1).max(64),
		z.union([printWhereValue, z.array(printWhereValue).min(1).max(20)]),
	)
	.refine((o) => {
		const n = Object.keys(o).length;
		return n >= 1 && n <= 10;
	}, "where takes 1 to 10 keys");

export const ChainTriggerSchema: z.ZodType<ChainTrigger> = z.discriminatedUnion(
	"type",
	[
		z
			.object({
				type: z.literal("stx_transfer"),
				sender: triggerPattern.optional(),
				recipient: triggerPattern.optional(),
				minAmount: triggerAmount.optional(),
				maxAmount: triggerAmount.optional(),
			})
			.strict(),
		z
			.object({
				type: z.literal("stx_mint"),
				recipient: triggerPattern.optional(),
				minAmount: triggerAmount.optional(),
			})
			.strict(),
		z
			.object({
				type: z.literal("stx_burn"),
				sender: triggerPattern.optional(),
				minAmount: triggerAmount.optional(),
			})
			.strict(),
		z
			.object({
				type: z.literal("stx_lock"),
				lockedAddress: triggerPattern.optional(),
				minAmount: triggerAmount.optional(),
			})
			.strict(),
		z
			.object({
				type: z.literal("ft_transfer"),
				assetIdentifier: triggerPattern.optional(),
				sender: triggerPattern.optional(),
				recipient: triggerPattern.optional(),
				minAmount: triggerAmount.optional(),
				trait: trait.optional(),
			})
			.strict(),
		z
			.object({
				type: z.literal("ft_mint"),
				assetIdentifier: triggerPattern.optional(),
				recipient: triggerPattern.optional(),
				minAmount: triggerAmount.optional(),
				trait: trait.optional(),
			})
			.strict(),
		z
			.object({
				type: z.literal("ft_burn"),
				assetIdentifier: triggerPattern.optional(),
				sender: triggerPattern.optional(),
				minAmount: triggerAmount.optional(),
				trait: trait.optional(),
			})
			.strict(),
		z
			.object({
				type: z.literal("nft_transfer"),
				assetIdentifier: triggerPattern.optional(),
				sender: triggerPattern.optional(),
				recipient: triggerPattern.optional(),
				trait: trait.optional(),
			})
			.strict(),
		z
			.object({
				type: z.literal("nft_mint"),
				assetIdentifier: triggerPattern.optional(),
				recipient: triggerPattern.optional(),
				trait: trait.optional(),
			})
			.strict(),
		z
			.object({
				type: z.literal("nft_burn"),
				assetIdentifier: triggerPattern.optional(),
				sender: triggerPattern.optional(),
				trait: trait.optional(),
			})
			.strict(),
		z
			.object({
				type: z.literal("contract_call"),
				contractId: triggerPattern.optional(),
				functionName: triggerPattern.optional(),
				caller: triggerPattern.optional(),
				trait: trait.optional(),
			})
			.strict(),
		z
			.object({
				type: z.literal("contract_deploy"),
				deployer: triggerPattern.optional(),
				contractName: triggerPattern.optional(),
			})
			.strict(),
		z
			.object({
				type: z.literal("print_event"),
				contractId: triggerPattern.optional(),
				topic: triggerPattern.optional(),
				trait: trait.optional(),
				where: PrintWhereSchema.optional(),
			})
			.strict(),
		z
			.object({
				type: z.literal("nested_contract_call"),
				contractId: triggerPattern.optional(),
				functionName: triggerPattern.optional(),
				caller: triggerPattern.optional(),
				sender: triggerPattern.optional(),
				trait: trait.optional(),
			})
			.strict(),
		z
			.object({
				type: z.literal("var_set"),
				contractId: triggerPattern.optional(),
				varName: triggerPattern.optional(),
				trait: trait.optional(),
			})
			.strict(),
		z
			.object({
				type: z.literal("map_set"),
				contractId: triggerPattern.optional(),
				map: triggerPattern.optional(),
				trait: trait.optional(),
			})
			.strict(),
		z
			.object({
				type: z.literal("map_insert"),
				contractId: triggerPattern.optional(),
				map: triggerPattern.optional(),
				trait: trait.optional(),
			})
			.strict(),
		z
			.object({
				type: z.literal("map_delete"),
				contractId: triggerPattern.optional(),
				map: triggerPattern.optional(),
				trait: trait.optional(),
			})
			.strict(),
		z
			.object({
				type: z.literal("sbtc_deposit"),
				recipient: triggerExact.optional(),
				minAmount: triggerAmount.optional(),
				maxAmount: triggerAmount.optional(),
				bitcoinTxid: btcTxid.optional(),
			})
			.strict(),
		z
			.object({
				type: z.literal("sbtc_withdrawal_create"),
				sender: triggerExact.optional(),
				minAmount: triggerAmount.optional(),
				maxAmount: triggerAmount.optional(),
				requestId: z.number().int().nonnegative().optional(),
			})
			.strict(),
		z
			.object({
				type: z.literal("sbtc_withdrawal_accept"),
				requestId: z.number().int().nonnegative().optional(),
				sweepTxid: btcTxid.optional(),
			})
			.strict(),
		z
			.object({
				type: z.literal("sbtc_withdrawal_reject"),
				requestId: z.number().int().nonnegative().optional(),
			})
			.strict(),
		z
			.object({
				type: z.literal("sbtc_withdrawal_swept_confirmed"),
				requestId: z.number().int().nonnegative().optional(),
				sweepTxid: btcTxid.optional(),
			})
			.strict(),
		z
			.object({
				type: z.literal("rune_etch"),
				rune: runeRef.optional(),
			})
			.strict(),
		z
			.object({
				type: z.literal("rune_mint"),
				rune: runeRef.optional(),
			})
			.strict(),
		z
			.object({
				type: z.literal("rune_transfer"),
				rune: runeRef.optional(),
				address: triggerExact.optional(),
				minAmount: triggerAmount.optional(),
			})
			.strict(),
		z
			.object({
				type: z.literal("rune_burn"),
				rune: runeRef.optional(),
			})
			.strict(),
	],
);

export const ChainTriggersSchema: z.ZodType<ChainTrigger[]> = z
	.array(ChainTriggerSchema)
	.min(1)
	.max(50);

export const CreateWebhookRequestSchema: z.ZodType<ParsedCreateWebhookRequest> =
	z.object({
		name,
		triggers: ChainTriggersSchema,
		url: webhookUrl,
		format: WebhookFormatSchema.default("standard-webhooks"),
		authConfig: z.record(z.string(), z.unknown()).optional(),
		maxRetries: maxRetriesField(),
		timeoutMs: timeoutMsField(),
		concurrency: z.number().int().min(1).max(100).optional(),
	});

export const UpdateWebhookRequestSchema: z.ZodType<UpdateWebhookRequest> = z
	.object({
		name: name.optional(),
		url: webhookUrl.optional(),
		format: WebhookFormatSchema.optional(),
		authConfig: z.record(z.string(), z.unknown()).optional(),
		maxRetries: maxRetriesField(),
		timeoutMs: timeoutMsField(),
		concurrency: z.number().int().min(1).max(100).optional(),
	})
	.refine((value) => Object.keys(value).length > 0, {
		message: "At least one field must be provided",
	});

export const ReplayWebhookRequestSchema: z.ZodType<ReplayWebhookRequest> = z
	.object({
		fromBlock: z.number().int().nonnegative(),
		toBlock: z.number().int().nonnegative(),
		force: z.string().trim().min(1).max(64).optional(),
	})
	.refine((value) => value.fromBlock <= value.toBlock, {
		message: "fromBlock must be less than or equal to toBlock",
		path: ["toBlock"],
	});

/** Widest block range one `POST /v1/webhooks/simulate` scans. */
export const SIMULATE_MAX_BLOCKS = 1_000;
/** Most sample envelopes one simulation returns. */
export const SIMULATE_MAX_LIMIT = 50;
export const SIMULATE_DEFAULT_LIMIT = 10;

export const SimulateWebhookRequestSchema: z.ZodType<SimulateWebhookRequest> = z
	.object({
		triggers: ChainTriggersSchema,
		from_height: z.number().int().nonnegative().optional(),
		to_height: z.number().int().nonnegative().optional(),
		recent_blocks: z.number().int().min(1).max(SIMULATE_MAX_BLOCKS).optional(),
		limit: z.number().int().min(1).max(SIMULATE_MAX_LIMIT).optional(),
	})
	.strict()
	.refine(
		(value) =>
			value.recent_blocks === undefined ||
			(value.from_height === undefined && value.to_height === undefined),
		{
			message: "recent_blocks cannot be combined with from_height or to_height",
			path: ["recent_blocks"],
		},
	)
	.refine(
		(value) =>
			value.from_height === undefined ||
			value.to_height === undefined ||
			value.from_height <= value.to_height,
		{
			message: "from_height must be less than or equal to to_height",
			path: ["to_height"],
		},
	);

export const RequeueDeadRequestSchema: z.ZodType<RequeueDeadRequest> = z.object(
	{
		replayId: z
			.string()
			.regex(/^[0-9a-f]{16}$/, "replayId must be 16 hex characters")
			.optional(),
		since: z.iso.datetime({ offset: true }).optional(),
	},
);

export type { WebhookHealth, WebhookPauseReason };
export type WebhookStatus = (typeof WEBHOOK_STATUSES)[number];
/** Webhook kind (mirrors db/types `WebhookKind`). Chain events only. */
export type WebhookKind = "chain";
export type WebhookFormat = (typeof WEBHOOK_FORMATS)[number];

/** Non-negative integer amount over JSON (string for uint128 safety, or number). */
export type ChainTriggerAmount = string | number;

interface TraitScoped {
	trait?: string;
}

/** JSON mirror of the subgraph runtime's `SubgraphFilter` union. */
export type ChainTrigger =
	| {
			type: "stx_transfer";
			sender?: string;
			recipient?: string;
			minAmount?: ChainTriggerAmount;
			maxAmount?: ChainTriggerAmount;
	  }
	| { type: "stx_mint"; recipient?: string; minAmount?: ChainTriggerAmount }
	| { type: "stx_burn"; sender?: string; minAmount?: ChainTriggerAmount }
	| {
			type: "stx_lock";
			lockedAddress?: string;
			minAmount?: ChainTriggerAmount;
	  }
	| ({
			type: "ft_transfer";
			assetIdentifier?: string;
			sender?: string;
			recipient?: string;
			minAmount?: ChainTriggerAmount;
	  } & TraitScoped)
	| ({
			type: "ft_mint";
			assetIdentifier?: string;
			recipient?: string;
			minAmount?: ChainTriggerAmount;
	  } & TraitScoped)
	| ({
			type: "ft_burn";
			assetIdentifier?: string;
			sender?: string;
			minAmount?: ChainTriggerAmount;
	  } & TraitScoped)
	| ({
			type: "nft_transfer";
			assetIdentifier?: string;
			sender?: string;
			recipient?: string;
	  } & TraitScoped)
	| ({
			type: "nft_mint";
			assetIdentifier?: string;
			recipient?: string;
	  } & TraitScoped)
	| ({
			type: "nft_burn";
			assetIdentifier?: string;
			sender?: string;
	  } & TraitScoped)
	| ({
			type: "contract_call";
			contractId?: string;
			functionName?: string;
			caller?: string;
	  } & TraitScoped)
	| { type: "contract_deploy"; deployer?: string; contractName?: string }
	| ({
			type: "print_event";
			contractId?: string;
			topic?: string;
			/** Equality on top-level keys of the decoded print tuple; array = any-of, keys AND. */
			where?: Record<string, string | readonly string[]>;
	  } & TraitScoped)
	| ({
			type: "nested_contract_call";
			contractId?: string;
			functionName?: string;
			caller?: string;
			sender?: string;
	  } & TraitScoped)
	| ({
			type: "var_set";
			contractId?: string;
			varName?: string;
	  } & TraitScoped)
	| ({
			type: "map_set";
			contractId?: string;
			map?: string;
	  } & TraitScoped)
	| ({
			type: "map_insert";
			contractId?: string;
			map?: string;
	  } & TraitScoped)
	| ({
			type: "map_delete";
			contractId?: string;
			map?: string;
	  } & TraitScoped)
	| {
			type: "sbtc_deposit";
			recipient?: string;
			minAmount?: ChainTriggerAmount;
			maxAmount?: ChainTriggerAmount;
			bitcoinTxid?: string;
	  }
	| {
			type: "sbtc_withdrawal_create";
			sender?: string;
			minAmount?: ChainTriggerAmount;
			maxAmount?: ChainTriggerAmount;
			requestId?: number;
	  }
	| {
			type: "sbtc_withdrawal_accept";
			requestId?: number;
			sweepTxid?: string;
	  }
	| { type: "sbtc_withdrawal_reject"; requestId?: number }
	| {
			type: "sbtc_withdrawal_swept_confirmed";
			requestId?: number;
			sweepTxid?: string;
	  }
	| { type: "rune_etch"; rune?: string }
	| { type: "rune_mint"; rune?: string }
	| {
			type: "rune_transfer";
			rune?: string;
			address?: string;
			minAmount?: ChainTriggerAmount;
	  }
	| { type: "rune_burn"; rune?: string };

type TriggerArgs<T extends ChainTrigger["type"]> = Omit<
	Extract<ChainTrigger, { type: T }>,
	"type"
>;

/**
 * Ergonomic chain-trigger constructors for `webhooks.create({ triggers })`.
 * Each returns a bare `ChainTrigger` (the wire shape the API expects):
 *
 * ```ts
 * client.webhooks.create({
 *   url: "https://my.app/webhook",
 *   triggers: [trigger.contractCall({ contractId: "SP....amm", functionName: "swap-*" })],
 * });
 * ```
 */
export const trigger = {
	stxTransfer: (f: TriggerArgs<"stx_transfer"> = {}): ChainTrigger => ({
		type: "stx_transfer",
		...f,
	}),
	stxMint: (f: TriggerArgs<"stx_mint"> = {}): ChainTrigger => ({
		type: "stx_mint",
		...f,
	}),
	stxBurn: (f: TriggerArgs<"stx_burn"> = {}): ChainTrigger => ({
		type: "stx_burn",
		...f,
	}),
	stxLock: (f: TriggerArgs<"stx_lock"> = {}): ChainTrigger => ({
		type: "stx_lock",
		...f,
	}),
	ftTransfer: (f: TriggerArgs<"ft_transfer"> = {}): ChainTrigger => ({
		type: "ft_transfer",
		...f,
	}),
	ftMint: (f: TriggerArgs<"ft_mint"> = {}): ChainTrigger => ({
		type: "ft_mint",
		...f,
	}),
	ftBurn: (f: TriggerArgs<"ft_burn"> = {}): ChainTrigger => ({
		type: "ft_burn",
		...f,
	}),
	nftTransfer: (f: TriggerArgs<"nft_transfer"> = {}): ChainTrigger => ({
		type: "nft_transfer",
		...f,
	}),
	nftMint: (f: TriggerArgs<"nft_mint"> = {}): ChainTrigger => ({
		type: "nft_mint",
		...f,
	}),
	nftBurn: (f: TriggerArgs<"nft_burn"> = {}): ChainTrigger => ({
		type: "nft_burn",
		...f,
	}),
	contractCall: (f: TriggerArgs<"contract_call"> = {}): ChainTrigger => ({
		type: "contract_call",
		...f,
	}),
	contractDeploy: (f: TriggerArgs<"contract_deploy"> = {}): ChainTrigger => ({
		type: "contract_deploy",
		...f,
	}),
	printEvent: (f: TriggerArgs<"print_event"> = {}): ChainTrigger => ({
		type: "print_event",
		...f,
	}),
	nestedContractCall: (
		f: TriggerArgs<"nested_contract_call"> = {},
	): ChainTrigger => ({
		type: "nested_contract_call",
		...f,
	}),
	varSet: (f: TriggerArgs<"var_set"> = {}): ChainTrigger => ({
		type: "var_set",
		...f,
	}),
	mapSet: (f: TriggerArgs<"map_set"> = {}): ChainTrigger => ({
		type: "map_set",
		...f,
	}),
	mapInsert: (f: TriggerArgs<"map_insert"> = {}): ChainTrigger => ({
		type: "map_insert",
		...f,
	}),
	mapDelete: (f: TriggerArgs<"map_delete"> = {}): ChainTrigger => ({
		type: "map_delete",
		...f,
	}),
	sbtcDeposit: (f: TriggerArgs<"sbtc_deposit"> = {}): ChainTrigger => ({
		type: "sbtc_deposit",
		...f,
	}),
	sbtcWithdrawalCreate: (
		f: TriggerArgs<"sbtc_withdrawal_create"> = {},
	): ChainTrigger => ({
		type: "sbtc_withdrawal_create",
		...f,
	}),
	sbtcWithdrawalAccept: (
		f: TriggerArgs<"sbtc_withdrawal_accept"> = {},
	): ChainTrigger => ({
		type: "sbtc_withdrawal_accept",
		...f,
	}),
	sbtcWithdrawalReject: (
		f: TriggerArgs<"sbtc_withdrawal_reject"> = {},
	): ChainTrigger => ({
		type: "sbtc_withdrawal_reject",
		...f,
	}),
	sbtcWithdrawalSweptConfirmed: (
		f: TriggerArgs<"sbtc_withdrawal_swept_confirmed"> = {},
	): ChainTrigger => ({
		type: "sbtc_withdrawal_swept_confirmed",
		...f,
	}),
	runeEtch: (f: TriggerArgs<"rune_etch"> = {}): ChainTrigger => ({
		type: "rune_etch",
		...f,
	}),
	runeMint: (f: TriggerArgs<"rune_mint"> = {}): ChainTrigger => ({
		type: "rune_mint",
		...f,
	}),
	runeTransfer: (f: TriggerArgs<"rune_transfer"> = {}): ChainTrigger => ({
		type: "rune_transfer",
		...f,
	}),
	runeBurn: (f: TriggerArgs<"rune_burn"> = {}): ChainTrigger => ({
		type: "rune_burn",
		...f,
	}),
} as const;

/** The body for creating a webhook: name, triggers, URL, delivery options. */
export interface CreateWebhookRequest {
	name: string;
	triggers: ChainTrigger[];
	url: string;
	format?: WebhookFormat;
	authConfig?: Record<string, unknown>;
	maxRetries?: number;
	timeoutMs?: number;
	concurrency?: number;
}

export interface ParsedCreateWebhookRequest
	extends Omit<CreateWebhookRequest, "format"> {
	format: WebhookFormat;
}

/** The fields of a webhook you can change. */
export interface UpdateWebhookRequest {
	name?: string;
	url?: string;
	format?: WebhookFormat;
	authConfig?: Record<string, unknown>;
	maxRetries?: number;
	timeoutMs?: number;
	concurrency?: number;
}

export type ParsedUpdateWebhookRequest = UpdateWebhookRequest;

export interface ReplayWebhookRequest {
	fromBlock: number;
	toBlock: number;
	force?: string;
}

export type ParsedReplayWebhookRequest = ReplayWebhookRequest;

/** Body of `POST /v1/webhooks/simulate`: a range, or the newest `recent_blocks`. */
export interface SimulateWebhookRequest {
	triggers: ChainTrigger[];
	from_height?: number;
	to_height?: number;
	recent_blocks?: number;
	limit?: number;
}

/** One envelope a webhook with these triggers would have received. */
export interface SimulateWebhookSample {
	block_height: number;
	tx_id: string;
	event_type: string;
	payload: ChainApplyEnvelope;
}

/** What a set of triggers matched over a past block range. */
export interface SimulateWebhookResult {
	from_height: number;
	to_height: number;
	scanned_blocks: number;
	scanned_rows: number;
	matched_count: number;
	samples: SimulateWebhookSample[];
}

/** Body of `POST /:id/dead/requeue`. Both fields narrow which dead rows requeue. */
export interface RequeueDeadRequest {
	replayId?: string;
	/** ISO datetime; only dead rows that failed at or after it. */
	since?: string;
}

/** A webhook's name, status, format, and URL. */
export interface WebhookSummary {
	id: string;
	name: string;
	status: WebhookStatus;
	kind: WebhookKind;
	format: WebhookFormat;
	url: string;
	lastDeliveryAt: string | null;
	lastSuccessAt: string | null;
	/** When the circuit breaker paused this webhook (20 straight failures);
	 *  cleared on resume. Present on the list summary (not detail-only) so a
	 *  numbers-only insight can be shown per row without a per-row fetch. */
	circuitOpenedAt: string | null;
	/** Why the webhook is paused: `user` (you paused it), `circuit` (20
	 *  straight failures tripped the breaker) or `plan` (it reads contract
	 *  state and the Contract state plan ended). Null while `active`. Absent
	 *  from servers that predate it. */
	pauseReason?: WebhookPauseReason | null;
	/** One verdict from the state above: `ok`, `failing` (recent failures),
	 *  `down` (5+ failures in a row and no success for 15 minutes),
	 *  `paused_user`, `paused_circuit` or `paused_plan`. Absent from servers
	 *  that predate it. */
	health?: WebhookHealth;
	/** Consecutive failed deliveries (reset to 0 on a success). On the
	 *  summary so the list can show a failing receiver per row without a
	 *  per-row fetch. */
	circuitFailures: number;
	/** Owning product, derived from the name prefix (`MANAGED_NAME_PREFIXES`).
	 *  When non-null the API refuses to rename the webhook. */
	managedBy: string | null;
	createdAt: string;
	updatedAt: string;
}

/** What a webhook's receiver credentials look like once redacted for a
 *  response — never the bearer token, basic-auth string, or header values
 *  themselves, only enough to show what's set. `authConfig` on create/update
 *  is unaffected (write-only: the API still accepts it, just never echoes
 *  it back). */
export interface WebhookAuth {
	type: "bearer" | "basic" | "none";
	/** Keys of any extra headers the receiver expects — never their values. */
	headerNames: string[];
	/** True when a bearer token or basic-auth string is set, whatever it is. */
	hasSecret: boolean;
}

/** A webhook with its triggers, auth, retry, and timeout settings. */
export interface WebhookDetail extends WebhookSummary {
	/** Chain-trigger filters. */
	triggers: ChainTrigger[];
	auth: WebhookAuth;
	maxRetries: number;
	timeoutMs: number;
	concurrency: number;
	lastError: string | null;
	/** When the receiver's TLS certificate expires, from the periodic probe.
	 *  Null for http receivers, refused or unreachable hosts, and webhooks not
	 *  probed yet. */
	receiverCertExpiresAt: string | null;
	/** Set when this instance's chain-trigger
	 *  evaluator isn't running (`SUBGRAPH_SOURCE` != `streams-index`) — the
	 *  webhook will never fire until that's fixed. Null otherwise. Surfaced
	 *  on create (so it's seen immediately) and on every read (so `secondlayer
	 *  webhooks doctor` reports it for a webhook created before the mismatch,
	 *  or on an instance whose config changed since). */
	warning: string | null;
}

/** The new webhook and its signing secret, shown once. */
export interface CreateWebhookResponse {
	webhook: WebhookDetail;
	/** Plaintext signing secret — surfaced ONCE. Store it server-side. */
	signingSecret: string;
}

/** The webhook and its new signing secret. */
export interface RotateSecretResponse {
	webhook: WebhookDetail;
	signingSecret: string;
}

/** One delivery attempt: status code, error, duration, and response. */
export interface DeliveryRow {
	id: string;
	attempt: number;
	statusCode: number | null;
	errorMessage: string | null;
	durationMs: number | null;
	/** First 512 characters; the full body is on `deliveries.get`. */
	responseBody: string | null;
	dispatchedAt: string;
	/** Block of the delivered event. Null for test deliveries. */
	blockHeight: number | null;
	/** ISO timestamp of the delivered event's block. Null for test
	 *  deliveries. */
	blockTime: string | null;
	/** Transaction of the delivered event. Null for test deliveries and
	 *  Bitcoin events without one. */
	txId: string | null;
	/** The event's index in its transaction. Null for test deliveries and
	 *  transaction-level triggers. */
	eventIndex: number | null;
}

/** Filters and paging for `GET /api/webhooks/:id/deliveries`. */
export interface DeliveriesQuery {
	/** Dispatch window start, ISO timestamp, inclusive. Needs `to`; at most
	 *  31 days before it. */
	from?: string;
	/** Dispatch window end, ISO timestamp, exclusive. Needs `from`. */
	to?: string;
	/** Only attempts for events of this transaction. */
	txId?: string;
	/** Only attempts for events at or above this block height. */
	fromHeight?: number;
	/** Only attempts for events at or below this block height. */
	toHeight?: number;
	/** `next_cursor` from the previous page, with the same filters. */
	cursor?: string;
	/** Attempts per page, 1 to 100. Default 100. */
	limit?: number;
}

/** One page of delivery attempts, newest first. */
export interface DeliveriesPage {
	/** Every attempt that matches the filters. */
	total: number;
	/** Pass as `cursor` for the next page. Null on the last page. */
	next_cursor: string | null;
	data: DeliveryRow[];
}

/** One hour of `webhook_outbox` activity (`GET /:id/activity`), zero-filled
 *  so the events chart always has 168 bars. */
export interface WebhookActivityHour {
	/** ISO timestamp, UTC hour start. */
	hour: string;
	delivered: number;
	waiting: number;
	gaveUp: number;
	/** Failed attempts in the hour (no response or non-2xx), from
	 *  `webhook_deliveries`. Attempts, not events: a retried-then-delivered
	 *  event counts here but is `delivered` above. */
	failed: number;
}

/** A week of hourly delivery counts and what is waiting now. */
export interface WebhookActivity {
	/** 168 hours, oldest first. */
	hours: WebhookActivityHour[];
	/** Pending rows right now, no time bound. */
	waiting: number;
	nextAttemptAt: string | null;
	lastSuccessAt: string | null;
	/** 7-day counts per `event_type` (same 168-hour window as `hours`), e.g.
	 *  `chain.stx_transfer.apply` — the config card's per-trigger volume. */
	byEventType: Record<string, number>;
	/** Typical delivered attempts for each UTC hour of day (p10 and p90 of the
	 *  last 28 days, from `webhook_deliveries`). Null at low volume, where
	 *  "usual" is not meaningful. */
	usualByHourOfDay: Array<{ lo: number; hi: number }> | null;
	/** 30 UTC days, oldest first, from the hourly delivery counts (2xx is
	 *  delivered, everything else failed). */
	days: WebhookActivityDay[];
}

/** One UTC day of delivery attempts (`GET /:id/activity`). */
export interface WebhookActivityDay {
	/** YYYY-MM-DD, UTC. */
	day: string;
	delivered: number;
	failed: number;
}

/** Heat data for every webhook on the account (`GET /api/webhooks/activity`),
 *  from `webhook_deliveries` attempts. */
export interface WebhooksActivitySummary {
	/** 168 ISO UTC hour starts, oldest first. */
	hours: string[];
	/** Arrays are aligned to `hours` and zero-filled. */
	webhooks: Array<{ id: string; delivered: number[]; failed: number[] }>;
}

/**
 * One delivery attempt with its outbox context.
 *
 * Serves the delivery card (`GET /:id/deliveries/:deliveryId`). `payload`,
 * `outboxId`, `eventType`, `txId`, `blockHeight`, `blockTime`, and `eventIndex`
 * are null once the outbox row is gone (compacted after 7 days) or for a test
 * delivery, which never had one.
 */
export interface WebhookDeliveryDetail {
	id: string;
	attempt: number;
	statusCode: number | null;
	durationMs: number | null;
	dispatchedAt: string;
	errorMessage: string | null;
	responseBody: string | null;
	responseHeaders: Record<string, string> | null;
	outboxId: string | null;
	/** The outbox row's own status — `null` once it's gone (compacted after
	 *  delivery, or never had one, e.g. a test delivery). Only `"dead"` means
	 *  a resend is possible: it's the one status `POST /:id/dead/:outboxId/
	 *  requeue` accepts. */
	outboxStatus: "pending" | "delivered" | "dead" | null;
	eventType: string | null;
	txId: string | null;
	blockHeight: number | null;
	blockTime: string | null;
	/** The row's position within its block/tx, from the outbox's `row_pk`
	 *  (`event_index` for a chain-trigger row). Null when `row_pk` carries
	 *  none — a settlement or reorg outbox row, or no outbox row at all. */
	eventIndex: number | null;
	payload: unknown | null;
}

/** How many events a replay scanned and enqueued. */
export interface ReplayResult {
	replayId: string;
	enqueuedCount: number;
	scannedCount: number;
}

/** Live state of one stored replay. */
export interface ReplayProgress {
	replayId: string;
	webhookId: string;
	status: "scanning" | "running" | "done" | "failed";
	fromBlock: number;
	toBlock: number;
	/** Events the replay enqueued. */
	total: number;
	/** Delivered or gave up (`total - pending`). */
	processed: number;
	pending: number;
	/** Null until the replay finishes. */
	delivered: number | null;
	/** Null until the replay finishes. */
	gaveUp: number | null;
	startedAt: string;
	finishedAt: string | null;
	error: string | null;
}

/** Range presets for starting a replay, from `GET /:id/replays`. */
export interface ReplayRanges {
	/** Last evaluated block; null when the webhook has no evaluator state yet. */
	tip: number | null;
	presets: Array<{
		blocks: 100 | 1000 | 10000;
		fromBlock: number;
		toBlock: number;
		/** Lower bound: delivered rows are deleted after 7 days. */
		knownEvents: number;
	}>;
	/** Dead rows since the webhook last succeeded (all dead rows when it never has). */
	deadSinceFailing: { since: string | null; count: number };
}

/** Result of a one-off test delivery (`POST /:id/test`). Logged as a delivery
 *  row (with a null outbox_id) so it shows up under the webhook's deliveries. */
export interface WebhookTestResult {
	ok: boolean;
	statusCode: number | null;
	error: string | null;
	durationMs: number;
	deliveryId: string;
}

/** A delivery that ran out of retries. */
export interface DeadRow {
	id: string;
	eventType: string;
	attempt: number;
	blockHeight: number;
	txId: string | null;
	payload: Record<string, unknown>;
	failedAt: string | null;
	createdAt: string;
}

function formatIssuePath(path: PropertyKey[]): string {
	return path.length > 0 ? `${path.map(String).join(".")}: ` : "";
}

export function formatWebhookSchemaErrors(error: z.ZodError): string[] {
	return error.issues.map(
		(issue) => `${formatIssuePath(issue.path)}${issue.message}`,
	);
}
