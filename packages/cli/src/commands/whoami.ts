import { resolveAccountKey, resolveApiKey } from "@secondlayer/sdk";
import type { Command } from "commander";
import {
	isMerchantUrl,
	resolveApiUrl,
	resolveArchiveOpsUrl,
} from "../lib/api-url.ts";
import {
	ARCHIVE_AUTH_HINT,
	CliHttpError,
	httpArchiveOps,
	resolveArchiveOpsBearer,
} from "../lib/http.ts";
import { formatKeyValue, note, output } from "../lib/output.ts";

export type AccountAuthStatus =
	| "set"
	| "trial"
	| "invalid"
	| "missing"
	| "unreachable";

export type WhoamiResult = {
	instance: {
		url: string;
		credential: "INSTANCE_TOKEN" | "SECONDLAYER_API_KEY" | "session" | null;
		status: AccountAuthStatus;
	};
	account: {
		url: string;
		credential: "SECONDLAYER_API_KEY" | "session" | null;
		status: AccountAuthStatus;
		email: string | null;
	};
};

function isTrialKeyError(err: CliHttpError): boolean {
	if (err.status !== 403) return false;
	const details =
		err.body.details && typeof err.body.details === "object"
			? (err.body.details as { reason?: unknown })
			: undefined;
	const reason = typeof details?.reason === "string" ? details.reason : "";
	if (reason === "trial_key_read_only" || reason === "docs_key_read_only") {
		return true;
	}
	if (err.code === "trial_key_read_only" || err.code === "docs_key_read_only") {
		return true;
	}
	const text = `${err.message} ${typeof err.body.error === "string" ? err.body.error : ""}`;
	return /\b(?:trial|docs)\s+keys?\b/i.test(text);
}

function formatStatusLabel(status: AccountAuthStatus): string {
	return status === "trial" ? "trial (read-only)" : status;
}

/**
 * Instance + account targets. Account identity is best-effort: a missing
 * login does not fail the command (self-host default is instance-only).
 */
export async function runWhoami(): Promise<WhoamiResult> {
	const instanceUrl = resolveApiUrl();
	const accountUrl = resolveArchiveOpsUrl();
	const hosted = isMerchantUrl(instanceUrl);
	const instanceSet = resolveApiKey(undefined, instanceUrl) !== undefined;

	const { source } = await resolveArchiveOpsBearer();
	const rawEnvAccountKey = resolveAccountKey();
	let email: string | null = null;
	let accountStatus: AccountAuthStatus = "missing";
	let accountCredential: "SECONDLAYER_API_KEY" | "session" | null =
		source === "env"
			? "SECONDLAYER_API_KEY"
			: source === "session"
				? "session"
				: null;

	if (source === null) {
		if (rawEnvAccountKey) {
			accountCredential = "SECONDLAYER_API_KEY";
			accountStatus = "invalid";
		} else {
			accountStatus = "missing";
		}
	} else {
		try {
			const account = await httpArchiveOps<{ email: string | null }>(
				"/api/accounts/me",
			);
			email = account.email;
			accountStatus = "set";
		} catch (err) {
			if (err instanceof CliHttpError) {
				if (isTrialKeyError(err)) {
					accountStatus = "trial";
				} else if (err.status === 401 || err.status === 403) {
					accountStatus = "invalid";
				} else {
					accountStatus = "unreachable";
				}
			} else {
				accountStatus = "unreachable";
			}
		}
	}

	return {
		instance: hosted
			? {
					url: instanceUrl,
					credential: accountCredential ?? "SECONDLAYER_API_KEY",
					status: accountStatus,
				}
			: {
					url: instanceUrl,
					credential: "INSTANCE_TOKEN",
					status: instanceSet ? "set" : "missing",
				},
		account: {
			url: accountUrl,
			credential: accountCredential,
			status: accountStatus,
			email,
		},
	};
}

/**
 * `whoami` shows which instance and account targets the CLI will hit.
 */
export function registerWhoamiCommand(program: Command): void {
	program
		.command("whoami")
		.description("Show instance and account targets.")
		.option("--json", "Output as JSON")
		.action(async (options: { json?: boolean }) => {
			const result = await runWhoami();

			output({
				json: options.json,
				data: result,
				human: () => {
					const rows: [string, string][] = [];
					if (!isMerchantUrl(result.instance.url)) {
						rows.push([
							"instance",
							`${result.instance.url}  ${result.instance.credential}  ${formatStatusLabel(result.instance.status)}`,
						]);
					}
					const accountCred =
						result.account.credential ?? "SECONDLAYER_API_KEY|session";
					const statusLabel = formatStatusLabel(result.account.status);
					const accountValue = result.account.email
						? `${result.account.url}  ${accountCred}  ${statusLabel}  (${result.account.email})`
						: `${result.account.url}  ${accountCred}  ${statusLabel}`;
					rows.push(["account", accountValue]);
					console.log(formatKeyValue(rows));
					if (result.account.status === "missing") {
						note(`account identity missing. ${ARCHIVE_AUTH_HINT}`);
					} else if (result.account.status === "trial") {
						note(
							"Trial key can read Streams and Index only. Sign in with `secondlayer login` or create an account key for full access.",
						);
					} else if (result.account.status === "invalid") {
						note(`account credential invalid. ${ARCHIVE_AUTH_HINT}`);
					}
				},
			});
		});
}
