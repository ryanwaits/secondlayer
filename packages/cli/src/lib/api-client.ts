import {
	ApiError,
	ContractStatePlanRequiredError,
	SecondLayer,
	resolveAccountKey,
} from "@secondlayer/sdk";
import type {
	PrintSchemaResponse,
	SubgraphOperationStatus,
	Subgraphs,
} from "@secondlayer/sdk";
import type {
	ReindexResponse,
	SubgraphDetail,
	SubgraphGapsResponse,
	SubgraphQueryParams,
	SubgraphSummary,
} from "@secondlayer/shared/schemas";
import type {
	DeploySubgraphRequest,
	DeploySubgraphResponse,
} from "@secondlayer/shared/schemas/subgraphs";
import type {
	SubgraphAgentSchema,
	SubgraphSpecOptions,
} from "@secondlayer/shared/subgraphs/spec";
import { CliHttpError } from "./http.ts";
import { printError, writeData } from "./output.ts";
import {
	isMerchantUrl,
	isOssMode,
	resolveApiUrl,
	resolveArchiveOpsUrl,
	resolveEnvKey,
	resolveHostedAuth,
} from "./resolve-auth.ts";
import { readSession, sessionKey } from "./session.ts";

export { ApiError };
export type { SubgraphQueryParams } from "@secondlayer/shared/schemas";
export type { SubgraphOperationStatus } from "@secondlayer/sdk";

/** Deployed source of a subgraph, as returned by GET /api/subgraphs/:name/source. */
export type SubgraphSourceResponse = Awaited<
	ReturnType<Subgraphs["getSource"]>
>;

const CREDITS_URL = "https://www.secondlayer.tools/account/credits";
const SIGNIN_URL = "https://www.secondlayer.tools/signin";
const KEYS_URL = "https://www.secondlayer.tools/account/keys";

const SHARED_TIER_UPGRADE_CODES = new Set([
	"SHARED_SUBGRAPH_LIMIT",
	"SHARED_BACKFILL_LIMIT",
	"SHARED_PURE_HANDLER_REQUIRED",
]);

/** Map an HTTP status to an actionable next-step hint, when one is obvious.
 *  `detail` is the API's error text; a 402 says which billing limit hit. */
export function nextStepHint(
	status: number | undefined,
	detail?: string,
	code?: string,
	file?: string,
): string | undefined {
	if (status === undefined) return undefined;
	if (code && SHARED_TIER_UPGRADE_CODES.has(code)) {
		const target = file ? `${file} ` : "<file> ";
		return `Deploy on a dedicated stack ($10/mo prorated, ~$0.014/hr while running): secondlayer subgraphs deploy ${target}--dedicated`;
	}
	if (code === "STACK_ASLEEP")
		return "Any write starts it, such as creating or updating a webhook.";
	if (status === 402) {
		if (detail === "spend_cap_reached")
			return `You reached your monthly spend cap. Raise it: ${CREDITS_URL}`;
		if (detail === "key_spend_cap_reached")
			return `This key reached its own monthly spend cap. Raise it or use another key: ${KEYS_URL}`;
		if (detail === "rows_limit_reached")
			return `This docs key read all its rows. Make a lasting key: ${SIGNIN_URL}`;
		return `Add credits to create webhooks and deploy subgraphs: ${CREDITS_URL}`;
	}
	if (status === 403)
		return "You may not have access — check your active project with `secondlayer whoami`.";
	if (status === 404)
		return "Check the name/slug — run the matching `list` command to see what exists.";
	if (status === 400 || status === 422)
		return "Check the command arguments and flags — see `--help` for the expected format.";
	if (status === 429) return "Rate limited — wait a moment and retry.";
	if (status >= 500)
		return "Server error — retry shortly, or check `secondlayer status`.";
	return undefined;
}

/** The message for a rejected credential, or null when the failure is not an auth one. */
export function authFailureMessage(
	code: string | undefined,
	status: number | undefined,
	ossMode: boolean,
): { message: string; hint: string } | null {
	if (code === "KEY_REVOKED") {
		return {
			message: "Your saved login was revoked.",
			hint: "Run `secondlayer login` to sign in again. If you set SECONDLAYER_API_KEY, replace it with a key from /account/keys.",
		};
	}
	if (code === "SESSION_EXPIRED" || status === 401) {
		return {
			message: "Authentication required.",
			hint: ossMode
				? "Set INSTANCE_TOKEN from `secondlayer init`."
				: "Run `secondlayer login` to re-authenticate.",
		};
	}
	return null;
}

/**
 * Shared error handler. Maps typed codes to user-facing, actionable hints.
 */
export function handleApiError(
	err: unknown,
	action: string,
	options: { json?: boolean; file?: string } = {},
): never {
	if (err instanceof ContractStatePlanRequiredError) {
		if (options.json) {
			writeData(
				JSON.stringify(
					{
						error: "contract_state_plan_required",
						message: err.message,
						upgrade_url: err.upgradeUrl,
					},
					null,
					2,
				),
			);
		} else {
			printError(
				`Contract state webhooks and subgraphs need the Contract state plan: ${err.upgradeUrl ?? "https://www.secondlayer.tools/pricing#plans"}.`,
				{
					hint: "Testing with `webhooks simulate` and `subgraphs test` stays open.",
				},
			);
		}
		process.exit(1);
	}

	const status =
		err instanceof ApiError || err instanceof CliHttpError
			? err.status
			: undefined;

	const code =
		err instanceof ApiError || err instanceof CliHttpError
			? err.code
			: undefined;

	const auth = authFailureMessage(code, status, isOssMode());
	if (auth) {
		printError(auth.message, { hint: auth.hint });
		process.exit(1);
	}

	const detail = err instanceof Error ? err.message : String(err);
	printError(`Failed to ${action}: ${detail}`, {
		hint: nextStepHint(status, detail, code, options.file),
	});
	process.exit(1);
}

/**
 * Wrap async command handlers with standardized error handling.
 */
export function withErrorHandling<TArgs extends unknown[]>(
	fn: (...args: TArgs) => Promise<void>,
	options?: {
		action?: string;
		onError?: (err: unknown) => void;
	},
): (...args: TArgs) => Promise<void> {
	return async (...args: TArgs) => {
		try {
			await fn(...args);
		} catch (err) {
			if (options?.onError) {
				options.onError(err);
			} else {
				handleApiError(err, options?.action ?? "execute command");
			}
		}
	};
}

export async function assertOk(res: Response): Promise<void> {
	if (res.ok) return;
	const body = await res.text();
	try {
		const parsed = JSON.parse(body);
		if (typeof parsed.error === "string" && parsed.error)
			throw new Error(parsed.error);
	} catch (e) {
		if (e instanceof Error && e.message !== body) throw e;
	}
	throw new Error(`HTTP ${res.status}`);
}

async function getPlatformClient(): Promise<SecondLayer> {
	const { apiUrl, ephemeralKey } = await resolveHostedAuth();
	return new SecondLayer({ baseUrl: apiUrl, apiKey: ephemeralKey });
}

export async function listSubgraphsApi(): Promise<{ data: SubgraphSummary[] }> {
	return (await getPlatformClient()).subgraphs.list();
}

export async function getSubgraphApi(name: string): Promise<SubgraphDetail> {
	return (await getPlatformClient()).subgraphs.status(name);
}

export async function getSubgraphOpenApi(
	name: string,
	options?: SubgraphSpecOptions,
): Promise<Record<string, unknown>> {
	return (await getPlatformClient()).subgraphs.openapi(name, options);
}

export async function getSubgraphAgentSchema(
	name: string,
	options?: SubgraphSpecOptions,
): Promise<SubgraphAgentSchema> {
	return (await getPlatformClient()).subgraphs.schema(name, options);
}

export async function getSubgraphMarkdown(
	name: string,
	options?: SubgraphSpecOptions,
): Promise<string> {
	return (await getPlatformClient()).subgraphs.markdown(name, options);
}

export async function reindexSubgraphApi(
	name: string,
): Promise<ReindexResponse> {
	return (await getPlatformClient()).subgraphs.reindex(name);
}

export async function backfillSubgraphApi(
	name: string,
	options: { fromBlock: number; toBlock: number },
): Promise<ReindexResponse> {
	return (await getPlatformClient()).subgraphs.backfill(name, options);
}

export async function stopSubgraphApi(
	name: string,
): Promise<{ message: string }> {
	return (await getPlatformClient()).subgraphs.stop(name);
}

export async function deleteSubgraphApi(
	name: string,
	options?: { force?: boolean },
): Promise<{ message: string }> {
	return (await getPlatformClient()).subgraphs.delete(name, options);
}

export async function deploySubgraphApi(
	data: DeploySubgraphRequest,
	options?: { placement?: "shared" | "dedicated" },
): Promise<DeploySubgraphResponse> {
	return (await getPlatformClient()).subgraphs.deploy(data, options);
}

/** Open `/v1` read: cursor-paginated rows. `params.offset` is not accepted —
 *  pass `cursor` (the previous page's `next_cursor`) to resume instead. */
export async function querySubgraphTableRows(
	name: string,
	table: string,
	params: Omit<SubgraphQueryParams, "offset"> & { cursor?: string } = {},
): Promise<{
	rows: unknown[];
	next_cursor: string | null;
	tip: { block_height: number; subgraph_height: number; blocks_behind: number };
}> {
	return (await getPlatformClient()).subgraphs.rows(name, table, params);
}

export async function querySubgraphTableCount(
	name: string,
	table: string,
	params: Pick<SubgraphQueryParams, "filters"> = {},
): Promise<{ count: number }> {
	return (await getPlatformClient()).subgraphs.count(name, table, params);
}

export async function getSubgraphGaps(
	name: string,
	opts?: { limit?: number; offset?: number; resolved?: boolean },
): Promise<SubgraphGapsResponse> {
	return (await getPlatformClient()).subgraphs.gaps(name, opts);
}

export async function listSubgraphOperationsApi(
	name: string,
): Promise<{ operations: SubgraphOperationStatus[] }> {
	return (await getPlatformClient()).subgraphs.operations(name);
}

export async function getSubgraphOperationApi(
	name: string,
	operationId: string,
): Promise<SubgraphOperationStatus> {
	return (await getPlatformClient()).subgraphs.getOperation(name, operationId);
}

export async function getSubgraphSourceApi(
	name: string,
): Promise<SubgraphSourceResponse> {
	return (await getPlatformClient()).subgraphs.getSource(name);
}

/** One page of a subgraph table over `/v1` (free reads), oldest `_id` first. */
export async function getSubgraphRowsApi(
	name: string,
	table: string,
	opts: { cursor?: string; limit?: number } = {},
): Promise<{
	rows: Record<string, unknown>[];
	next_cursor: string | null;
	tip: { block_height: number; subgraph_height: number };
}> {
	return (await getPlatformClient()).subgraphs.rows<Record<string, unknown>>(
		name,
		table,
		opts,
	);
}

async function fetchPublicPrintSchema(
	baseUrl: string,
	contractId: string,
): Promise<PrintSchemaResponse | null> {
	const url = `${baseUrl.replace(/\/+$/, "")}/public/contracts/${encodeURIComponent(contractId)}/print-schema`;
	const res = await fetch(url);
	if (res.status === 404) return null;
	if (!res.ok) {
		const body = (await res.json().catch(() => ({}))) as {
			error?: string;
			code?: string;
		};
		throw new ApiError(
			res.status,
			body.error ?? `HTTP ${res.status}`,
			body,
			body.code,
		);
	}
	return (await res.json()) as PrintSchemaResponse;
}

/** Empirical per-topic print schema for a contract (anon-ok read; 404 → null). */
export async function getContractPrintSchema(
	contractId: string,
): Promise<PrintSchemaResponse | null> {
	const explicitUrl = process.env.SECONDLAYER_API_URL?.trim() || undefined;
	const instanceToken = resolveEnvKey();

	if (explicitUrl && !isMerchantUrl(explicitUrl)) {
		let client: SecondLayer;
		try {
			client = await getPlatformClient();
		} catch {
			client = new SecondLayer({ baseUrl: explicitUrl });
		}
		return client.index.printSchema(contractId);
	}

	if (!explicitUrl && instanceToken) {
		let client: SecondLayer;
		try {
			client = await getPlatformClient();
		} catch {
			client = new SecondLayer({ baseUrl: resolveApiUrl() });
		}
		return client.index.printSchema(contractId);
	}

	const hostedUrl = explicitUrl ?? resolveArchiveOpsUrl();
	const accountKey = resolveAccountKey();
	if (accountKey) {
		const client = new SecondLayer({ baseUrl: hostedUrl, apiKey: accountKey });
		return client.index.printSchema(contractId);
	}

	const session =
		sessionKey(hostedUrl) === sessionKey(resolveArchiveOpsUrl())
			? await readSession()
			: null;
	if (session) {
		const client = new SecondLayer({
			baseUrl: hostedUrl,
			apiKey: session.token,
		});
		return client.index.printSchema(contractId);
	}

	return fetchPublicPrintSchema(hostedUrl, contractId);
}
