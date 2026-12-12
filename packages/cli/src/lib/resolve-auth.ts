import { resolveAccountKey, resolveApiKey } from "@secondlayer/sdk";
import {
	assertInstanceUrl,
	isMerchantUrl,
	resolveApiUrl,
	resolveArchiveOpsUrl,
} from "./api-url.ts";
import { readSession, sessionKey } from "./session.ts";

export {
	ARCHIVE_OPS_API_URL,
	LOCAL_API_URL,
	assertInstanceUrl,
	isMerchantUrl,
	resolveApiUrl,
	resolveArchiveOpsUrl,
} from "./api-url.ts";

export interface ResolvedAuth {
	apiUrl: string;
	/** Bearer token — an env API key (CI/OSS) or the session token. */
	ephemeralKey: string;
	/** `true` when the credential came from an env var rather than the session. */
	fromEnv: boolean;
}

/**
 * Resolve an env-provided *instance* credential. Precedence, highest first:
 *
 *   1. the global `--api-key` flag when it is hex, which `cli.ts` funnels into
 *      `INSTANCE_TOKEN` so it beats whatever is already exported;
 *   2. `INSTANCE_TOKEN` — the canonical instance credential, written by
 *      `secondlayer init` and validated by the instance API.
 *
 * Does not read `SECONDLAYER_API_KEY` (that is the hosted account key).
 * Empty values count as unset. Delegated to the SDK's `resolveApiKey` so the
 * CLI, SDK, and MCP server can never disagree.
 */
export function resolveEnvKey(): string | undefined {
	return resolveApiKey();
}

/**
 * Shape-route a `--api-key` flag value into the correct env var. Hex →
 * `INSTANCE_TOKEN`; `sk-sl_*` / `ss-sl_*` → `SECONDLAYER_API_KEY`. Exported
 * for tests; `cli.ts` preAction calls the same rules inline.
 */
export function applyApiKeyFlag(apiKey: string): void {
	if (/^s[ks]-sl_/.test(apiKey)) {
		process.env.SECONDLAYER_API_KEY = apiKey;
	} else {
		process.env.INSTANCE_TOKEN = apiKey;
	}
}

export async function resolveAuth(): Promise<ResolvedAuth> {
	const apiUrl = resolveApiUrl();

	if (!isMerchantUrl(apiUrl)) {
		const envKey = resolveApiKey(undefined, apiUrl);
		return { apiUrl, ephemeralKey: envKey ?? "", fromEnv: true };
	}

	const session =
		sessionKey(apiUrl) === sessionKey(resolveArchiveOpsUrl())
			? await readSession()
			: null;
	if (!session) {
		const err = new Error("Not logged in — run `secondlayer login`");
		(err as unknown as { code: string }).code = "SESSION_EXPIRED";
		throw err;
	}

	return { apiUrl, ephemeralKey: session.token, fromEnv: false };
}

/**
 * `true` when the CLI is not pointed at the merchant hostname. Same refuse
 * list as `isMerchantUrl` — one hostname check, not two.
 */
export function isOssMode(): boolean {
	return !isMerchantUrl();
}

/**
 * Credential for Index/Streams reads: account key on the merchant host,
 * instance token everywhere else.
 */
export function resolveDataPlaneKey(): string | undefined {
	if (isMerchantUrl()) return resolveAccountKey();
	return resolveApiKey();
}

/**
 * Auth for a command allowed against BOTH self-host and the hosted merchant
 * (`webhooks`, `subgraphs`). Account key
 * (`SECONDLAYER_API_KEY`, `sk-sl_*`) on the merchant host — same host
 * routing as `resolveDataPlaneKey`, but returns the full `ResolvedAuth`
 * shape `getWebhookClient` needs. Falls back to `resolveAuth()` (instance
 * token / session) whenever no account key is set, so self-host and
 * `secondlayer login` keep working unchanged.
 */
export async function resolveHostedAuth(): Promise<ResolvedAuth> {
	if (isMerchantUrl()) {
		const accountKey = resolveAccountKey();
		if (accountKey) {
			return {
				apiUrl: resolveApiUrl(),
				ephemeralKey: accountKey,
				fromEnv: true,
			};
		}
	}
	return resolveAuth();
}

/**
 * Throw unless the command is either off the merchant host, or on it with a
 * hosted account key (`sk-sl_*`). Same refusal `assertInstanceUrl` gives
 * every other instance-only command, minus the "merchant + account key"
 * exception `webhooks` and `subgraphs` get.
 */
export async function assertInstanceOrAccountKey(
	url: string = resolveApiUrl(),
): Promise<void> {
	if (resolveAccountKey()) return;
	if (
		isMerchantUrl(url) &&
		sessionKey(url) === sessionKey(resolveArchiveOpsUrl()) &&
		(await readSession())
	) {
		return;
	}
	assertInstanceUrl(url);
}
