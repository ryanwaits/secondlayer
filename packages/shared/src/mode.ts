/**
 * Instance modes for the Secondlayer platform.
 *
 * - `oss`: self-hosted, single-tenant. No auth middleware, no platform routes
 *   (projects, admin). Everything runs against a single `DATABASE_URL`.
 *   Intended for `docker compose up`.
 *
 * - `platform`: the metered archive deployment. Magic-link auth, API keys,
 *   accounts, credits, and metered `/v1` reads (Index + Streams + subgraphs)
 *   against a single shared DB. No paid tier ladder — one metered `free`
 *   tier plus first-party internal service credentials.
 */

import { stacksNetwork } from "./env.ts";

export type InstanceMode = "oss" | "platform";

const VALID_MODES: readonly InstanceMode[] = ["oss", "platform"];

/**
 * Resolve the active instance mode from `process.env.INSTANCE_MODE`.
 * Defaults to `"oss"` — the safest default for self-hosters who deploy
 * without setting the variable. Any unrecognized value also resolves to
 * `"oss"`.
 */
export function getInstanceMode(): InstanceMode {
	const raw = process.env.INSTANCE_MODE?.trim().toLowerCase();
	if (raw && (VALID_MODES as readonly string[]).includes(raw)) {
		return raw as InstanceMode;
	}
	return "oss";
}

/** True when the active mode is `"platform"` (shared multi-tenant). */
export function isPlatformMode(): boolean {
	return getInstanceMode() === "platform";
}

/** True when the active mode is `"oss"` (self-hosted). */
export function isOssMode(): boolean {
	return getInstanceMode() === "oss";
}

/** A hosted webhook stack shared by many accounts, scoped per request by the
 *  gateway's account header. Off everywhere else. */
export function isSharedWebhookStack(): boolean {
	return process.env.SHARED_WEBHOOK_STACK === "true";
}

/** The shared stack serving testnet. Testnet is free, so it carries the
 *  testnet-only rules (trigger allowlist, caps, no replay). */
export function isTestnetWebhookStack(): boolean {
	return isSharedWebhookStack() && stacksNetwork() === "testnet";
}

/** Webhook rows are per-account: platform, or a shared webhook stack. */
export function isWebhookAccountScoped(): boolean {
	return isPlatformMode() || isSharedWebhookStack();
}

export function isSharedSubgraphStack(): boolean {
	return process.env.SHARED_SUBGRAPH_STACK === "true";
}

export function isSubgraphAccountScoped(): boolean {
	return isPlatformMode() || isSharedSubgraphStack();
}
