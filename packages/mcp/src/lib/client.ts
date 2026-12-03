import {
	SecondLayer,
	isHostedApiUrl,
	resolveApiKey,
	resolveBaseUrl,
} from "@secondlayer/sdk";

let instance: SecondLayer | null = null;

/**
 * Read the request credential for the resolved API host: `SECONDLAYER_API_KEY`
 * on api.secondlayer.tools, `INSTANCE_TOKEN` elsewhere. Delegated to the SDK so
 * the MCP server and SDK resolve identically.
 */
export function readApiKey(): string | undefined {
	return resolveApiKey(undefined, resolveBaseUrl());
}

/**
 * Lazy SDK singleton. Built keyless when no key is set so read tools (list,
 * get, query, spec) work during open beta — reads are public. Write tools
 * (deploy/reindex/delete) and account tools hit the API without a key and get
 * a 401, surfaced with a key hint via `keyHint` below.
 */
export function getClient(): SecondLayer {
	if (!instance) {
		const apiKey = readApiKey();
		const baseUrl = resolveBaseUrl();
		instance = new SecondLayer({
			...(apiKey ? { apiKey } : {}),
			origin: "mcp",
			baseUrl,
		});
	}
	return instance;
}

export function keyHint(baseUrl: string = resolveBaseUrl()): string {
	return isHostedApiUrl(baseUrl)
		? " — set SECONDLAYER_API_KEY (an sk-sl_ key from secondlayer.tools/account/keys)"
		: " — set INSTANCE_TOKEN from `sl init` for writes";
}

/** A raw request to an API endpoint the SDK doesn't cover. */
export type ApiRequest = <T>(
	method: string,
	path: string,
	body?: unknown,
) => Promise<T>;

/**
 * An {@link ApiRequest} against `baseUrl` with `apiKey` as the bearer. A
 * 401/403 on a keyless request gets a hint naming the key to set.
 */
export function createApiRequest(config: {
	baseUrl: string;
	apiKey?: string;
	fetchImpl?: typeof fetch;
}): ApiRequest {
	const doFetch = config.fetchImpl ?? ((...args) => fetch(...args));
	return async <T>(method: string, path: string, body?: unknown) => {
		const { baseUrl, apiKey } = config;
		const res = await doFetch(`${baseUrl}${path}`, {
			method,
			headers: {
				"Content-Type": "application/json",
				...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
			},
			body: body ? JSON.stringify(body) : undefined,
		});
		if (!res.ok) {
			const text = await res.text().catch(() => "");
			const needsKey = !apiKey && (res.status === 401 || res.status === 403);
			let parsed: unknown;
			try {
				parsed = text ? JSON.parse(text) : undefined;
			} catch {
				parsed = undefined;
			}
			const code =
				parsed &&
				typeof parsed === "object" &&
				typeof (parsed as { code?: unknown }).code === "string"
					? (parsed as { code: string }).code
					: undefined;
			throw Object.assign(
				new Error(
					(text || `HTTP ${res.status}`) + (needsKey ? keyHint(baseUrl) : ""),
				),
				{
					status: res.status,
					...(parsed !== undefined ? { body: parsed } : {}),
					...(code ? { code } : {}),
				},
			);
		}
		if (res.status === 204) return undefined as T;
		return res.json() as Promise<T>;
	};
}

/** Raw fetch helper for API endpoints not covered by the SDK. Reads the base
 *  URL and key from env on every call. */
export const apiRequest: ApiRequest = (method, path, body) =>
	createApiRequest({ baseUrl: resolveBaseUrl(), apiKey: readApiKey() })(
		method,
		path,
		body,
	);
