import { hasContractStatePlan } from "@secondlayer/platform/billing/account-tiers";
import { ARCHIVE_DATASETS } from "@secondlayer/shared/archive/datasets";
import type { ArchiveDataset } from "@secondlayer/shared/archive/datasets";
import { getDb } from "@secondlayer/shared/db";
import { type Context, Hono } from "hono";
import {
	ARCHIVE_PRESIGN_TTL_SECONDS,
	type ArchiveR2Config,
	createArchiveS3Client,
	getArchiveR2ConfigFromEnv,
	presignArchiveObject,
} from "../lib/archive-r2.ts";
import { getAccountId } from "../lib/ownership.ts";
import { InvalidJSONError } from "../middleware/error.ts";

const PRICING_URL = "https://www.secondlayer.tools/pricing#plans";

function archiveKeyPrefix(): string {
	return process.env.ARCHIVE_R2_PREFIX ?? "secondlayer/mainnet/canonical/v1";
}

export const ARCHIVE_PARTITION_KEY_RE = new RegExp(
	`^(${ARCHIVE_DATASETS.join("|")})/\\d+-\\d+-[0-9a-f]{16}\\.parquet$`,
);

function stripArchivePrefix(path: string): string {
	const prefix = archiveKeyPrefix();
	return path.startsWith(`${prefix}/`) ? path.slice(prefix.length + 1) : path;
}

export function resolveObjectKey(path: string): string {
	const prefix = archiveKeyPrefix();
	return path.startsWith(`${prefix}/`) ? path : `${prefix}/${path}`;
}

const MAX_FETCH_BATCH = 64;
const MAX_QUOTE_BATCH = 4096;

export function deriveDatasetFromPath(path: string): ArchiveDataset | null {
	const rest = stripArchivePrefix(path);
	const match = ARCHIVE_PARTITION_KEY_RE.exec(rest);
	return match ? (match[1] as ArchiveDataset) : null;
}

type ArchiveFlow = "bootstrap" | "repair";

type ParsedArchiveRequest = { paths: string[]; flow: ArchiveFlow };

function parseArchiveRequestBody(
	body: unknown,
): ParsedArchiveRequest | { error: string } {
	if (typeof body !== "object" || body === null) {
		return { error: "request body must be a JSON object" };
	}
	const { paths, flow } = body as { paths?: unknown; flow?: unknown };
	if (
		!Array.isArray(paths) ||
		paths.length === 0 ||
		!paths.every((p) => typeof p === "string")
	) {
		return { error: "paths must be a non-empty array of strings" };
	}
	if (flow !== "bootstrap" && flow !== "repair") {
		return { error: 'flow must be "bootstrap" or "repair"' };
	}
	return { paths: [...new Set(paths.map(stripArchivePrefix))], flow };
}

async function accountHasContractStatePlan(
	accountId: string | undefined,
): Promise<boolean> {
	if (!accountId) return false;
	const row = await getDb()
		.selectFrom("accounts")
		.select("plan")
		.where("id", "=", accountId)
		.executeTakeFirst();
	return row ? hasContractStatePlan(row) : false;
}

export type ArchiveRouterOptions = {
	getConfig?: () => ArchiveR2Config | null;
	presign?: (params: { bucket: string; key: string }) => Promise<string>;
	now?: () => Date;
};

export function createArchiveRouter(options: ArchiveRouterOptions = {}): Hono {
	const app = new Hono();
	const getConfig = options.getConfig ?? getArchiveR2ConfigFromEnv;
	const now = options.now ?? (() => new Date());
	const presign =
		options.presign ??
		(async (params: { bucket: string; key: string }) => {
			const config = getConfig();
			if (!config) {
				throw new Error("archive R2 not configured");
			}
			const client = createArchiveS3Client(config);
			return presignArchiveObject({
				client,
				bucket: params.bucket,
				key: params.key,
			});
		});

	async function parseBatch(c: Context, maxPaths: number) {
		const body = await c.req.json().catch(() => {
			throw new InvalidJSONError();
		});
		const parsed = parseArchiveRequestBody(body);
		if ("error" in parsed) {
			return { response: c.json({ error: parsed.error }, 400) };
		}
		const { paths, flow } = parsed;
		if (paths.length > maxPaths) {
			return {
				response: c.json(
					{
						error: `batch of ${paths.length} exceeds max ${maxPaths} paths per call`,
					},
					413,
				),
			};
		}
		const invalid = paths.filter((p) => deriveDatasetFromPath(p) === null);
		if (invalid.length > 0) {
			return {
				response: c.json(
					{
						error: `malformed archive path(s): ${invalid.slice(0, 5).join(", ")}`,
					},
					400,
				),
			};
		}
		const needsPlan = paths.some(
			(p) => deriveDatasetFromPath(p) === "state_writes",
		);
		if (needsPlan && !(await accountHasContractStatePlan(getAccountId(c)))) {
			return {
				response: c.json(
					{
						error: "contract_state_plan_required",
						message: `State writes need the Contract state plan: ${PRICING_URL}. Update the CLI to skip them: npm i -g @secondlayer/cli@latest`,
						upgrade_url: PRICING_URL,
					},
					402,
				),
			};
		}
		return { paths, flow };
	}

	app.post("/quote", async (c) => {
		if (!getConfig()) {
			return c.json({ error: "archive_gate_not_configured" }, 503);
		}
		const batch = await parseBatch(c, MAX_QUOTE_BATCH);
		if ("response" in batch) return batch.response;
		const { paths } = batch;

		return c.json({
			partitions: paths.length,
			bundles: paths.length / ARCHIVE_DATASETS.length,
			usd_micros: 0,
			usd: "0.00",
			free_allowance_applied_micros: 0,
			allowance_remaining_bundles: 0,
			balance_usd_micros: 0,
			sufficient: true,
		});
	});

	app.post("/fetch", async (c) => {
		const config = getConfig();
		if (!config) {
			return c.json({ error: "archive_gate_not_configured" }, 503);
		}
		const batch = await parseBatch(c, MAX_FETCH_BATCH);
		if ("response" in batch) return batch.response;
		const { paths } = batch;

		const expiresAt = new Date(
			now().getTime() + ARCHIVE_PRESIGN_TTL_SECONDS * 1000,
		).toISOString();
		const urls = await Promise.all(
			paths.map(async (path) => ({
				path,
				url: await presign({
					bucket: config.bucket,
					key: resolveObjectKey(path),
				}),
				expires_at: expiresAt,
			})),
		);

		return c.json({ urls });
	});

	return app;
}

export default createArchiveRouter();
