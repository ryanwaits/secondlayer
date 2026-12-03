import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { ArchiveDataset } from "@secondlayer/shared/archive/datasets";
import { getDb } from "@secondlayer/shared/db";
import { Hono, type MiddlewareHandler } from "hono";
import { generateApiKey } from "../auth/keys.ts";
import { createApiApp } from "../create-app.ts";
import { errorHandler } from "../middleware/error.ts";
import {
	ARCHIVE_PARTITION_KEY_RE,
	type ArchiveRouterOptions,
	createArchiveRouter,
	deriveDatasetFromPath,
	resolveObjectKey,
} from "./archive.ts";

const HAS_DB = !!process.env.DATABASE_URL;

const db = HAS_DB ? getDb() : (null as never);

const FAKE_CONFIG = {
	endpoint: "https://fake.r2.example",
	accessKeyId: "test-access-key",
	secretAccessKey: "test-secret-key",
	bucket: "test-archive-bucket",
};

const PREFIX = "secondlayer/mainnet/canonical/v1";

function partitionPath(
	dataset: ArchiveDataset,
	from: number,
	to: number,
	suffix = "0000000000000000",
): string {
	return `${PREFIX}/${dataset}/${from}-${to}-${suffix}.parquet`;
}

/** The manifest-relative form the CLI actually sends (`export-snapshot.ts`'s
 *  `partition.path` — no archive prefix). */
function relativePartitionPath(
	dataset: ArchiveDataset,
	from: number,
	to: number,
	suffix = "0000000000000000",
): string {
	return `${dataset}/${from}-${to}-${suffix}.parquet`;
}

const accountIds: string[] = [];

async function makeAccount(
	plan: "build" | "production" | "contract_state" = "build",
): Promise<string> {
	const row = await db
		.insertInto("accounts")
		.values({ email: null, ghost: true, plan })
		.returning("id")
		.executeTakeFirstOrThrow();
	accountIds.push(row.id);
	return row.id;
}

afterAll(async () => {
	if (!HAS_DB) return;
	if (accountIds.length > 0) {
		await db.deleteFrom("accounts").where("id", "in", accountIds).execute();
	}
});

function buildTestApp(params: {
	accountId?: string;
	options?: ArchiveRouterOptions;
	presignCalls?: string[];
}): Hono {
	const app = new Hono();
	const setAccountId: MiddlewareHandler = async (c, next) => {
		if (params.accountId) c.set("accountId", params.accountId);
		await next();
	};
	app.use("*", setAccountId);
	app.onError(errorHandler);
	const router = createArchiveRouter({
		getConfig: () => FAKE_CONFIG,
		presign: async ({ key }) => {
			params.presignCalls?.push(key);
			return `https://fake.r2.example/${key}?sig=test`;
		},
		now: () => new Date("2026-08-16T12:00:00.000Z"),
		...params.options,
	});
	app.route("/", router);
	return app;
}

async function postJson(
	app: Hono,
	path: string,
	body: unknown,
): Promise<Response> {
	return await app.request(path, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(body),
	});
}

describe.skipIf(!HAS_DB)(
	"deriveDatasetFromPath / ARCHIVE_PARTITION_KEY_RE",
	() => {
		test("accepts a well-formed partition key for each dataset", () => {
			expect(deriveDatasetFromPath(partitionPath("blocks", 0, 50_000))).toBe(
				"blocks",
			);
			expect(
				deriveDatasetFromPath(partitionPath("transactions", 0, 50_000)),
			).toBe("transactions");
			expect(deriveDatasetFromPath(partitionPath("events", 0, 50_000))).toBe(
				"events",
			);
			expect(
				deriveDatasetFromPath(partitionPath("state_writes", 0, 50_000)),
			).toBe("state_writes");
		});

		test("an unknown dataset path is still rejected", () => {
			for (const dataset of ["vm_events", "state_write", "state_writes_x"]) {
				expect(
					deriveDatasetFromPath(`${dataset}/0-50000-0000000000000000.parquet`),
				).toBeNull();
			}
		});

		test("accepts a manifest-relative path (no archive prefix)", () => {
			expect(
				deriveDatasetFromPath("blocks/0-50000-0000000000000000.parquet"),
			).toBe("blocks");
		});

		test("rejects a relative path with a bogus dataset segment", () => {
			expect(
				deriveDatasetFromPath("mempool/0-50000-0000000000000000.parquet"),
			).toBeNull();
		});

		test("rejects a key with an unrecognized dataset segment", () => {
			expect(
				deriveDatasetFromPath(
					`${PREFIX}/mempool/0-50000-0000000000000000.parquet`,
				),
			).toBeNull();
		});

		test("rejects a client-claimed cheap dataset for a malformed suffix", () => {
			expect(
				deriveDatasetFromPath(`${PREFIX}/blocks/0-50000.parquet`),
			).toBeNull();
		});

		test("regex is anchored (no partial match)", () => {
			expect(
				ARCHIVE_PARTITION_KEY_RE.test(
					"blocks/0-50000-0000000000000000.parquet",
				),
			).toBe(true);
			expect(
				ARCHIVE_PARTITION_KEY_RE.test(
					"nested/blocks/0-50000-0000000000000000.parquet",
				),
			).toBe(false);
		});
	},
);

describe.skipIf(!HAS_DB)("resolveObjectKey", () => {
	test("passes an already-prefixed key through unchanged", () => {
		const key = partitionPath("blocks", 0, 50_000);
		expect(resolveObjectKey(key)).toBe(key);
	});

	test("prepends the archive prefix to a relative path", () => {
		const relative = relativePartitionPath("blocks", 0, 50_000);
		expect(resolveObjectKey(relative)).toBe(`${PREFIX}/${relative}`);
	});
});

describe.skipIf(!HAS_DB)("POST /quote", () => {
	test("answers zero for every price field and sufficient", async () => {
		const app = buildTestApp({});

		const res = await postJson(app, "/quote", {
			flow: "bootstrap",
			paths: [
				partitionPath("blocks", 0, 50_000, "0000000000000001"),
				partitionPath("events", 0, 50_000, "0000000000000005"),
			],
		});

		expect(res.status).toBe(200);
		expect(await res.json()).toEqual({
			partitions: 2,
			bundles: 0.5,
			usd_micros: 0,
			usd: "0.00",
			free_allowance_applied_micros: 0,
			allowance_remaining_bundles: 0,
			balance_usd_micros: 0,
			sufficient: true,
		});
	});

	test("malformed path → 400", async () => {
		const res = await postJson(buildTestApp({}), "/quote", {
			flow: "bootstrap",
			paths: ["not/a/real/archive/key.parquet"],
		});
		expect(res.status).toBe(400);
	});

	test("batch of 4097 paths → 413", async () => {
		const paths = Array.from({ length: 4097 }, (_, i) =>
			partitionPath(
				"blocks",
				i * 50_000,
				(i + 1) * 50_000,
				i.toString(16).padStart(16, "0"),
			),
		);
		const res = await postJson(buildTestApp({}), "/quote", {
			flow: "bootstrap",
			paths,
		});
		expect(res.status).toBe(413);
		const body = (await res.json()) as { error: string };
		expect(body.error).toContain("4096");
	});

	test("a state_writes path from a build-plan account → 402", async () => {
		const accountId = await makeAccount();
		const res = await postJson(buildTestApp({ accountId }), "/quote", {
			flow: "bootstrap",
			paths: [partitionPath("state_writes", 0, 50_000, "7000000000000001")],
		});
		expect(res.status).toBe(402);
	});
});

describe.skipIf(!HAS_DB)("POST /fetch", () => {
	test("an anonymous caller gets presigned URLs for blocks, transactions and events", async () => {
		const presignCalls: string[] = [];
		const app = buildTestApp({ presignCalls });
		const paths = [
			relativePartitionPath("blocks", 0, 50_000, "1000000000000001"),
			relativePartitionPath("transactions", 0, 50_000, "1000000000000002"),
			relativePartitionPath("events", 0, 50_000, "1000000000000003"),
		];

		const res = await postJson(app, "/fetch", { flow: "bootstrap", paths });

		expect(res.status).toBe(200);
		const body = (await res.json()) as {
			urls: Array<{ path: string; url: string; expires_at: string }>;
		};
		expect(body.urls.map((u) => u.path)).toEqual(paths);
		expect(presignCalls).toEqual(paths.map((p) => `${PREFIX}/${p}`));
		for (const u of body.urls) {
			expect(u.url).toContain("sig=test");
			expect(Date.parse(u.expires_at)).toBeGreaterThan(
				Date.parse("2026-08-16T12:00:00.000Z"),
			);
		}
	});

	test("an authed account on the build plan fetches the same URLs and nothing is charged", async () => {
		const accountId = await makeAccount();
		const app = buildTestApp({ accountId });

		const res = await postJson(app, "/fetch", {
			flow: "repair",
			paths: [partitionPath("events", 0, 50_000, "2000000000000001")],
		});

		expect(res.status).toBe(200);
		const ledger = await db
			.selectFrom("usage_ledger")
			.select("id")
			.where("account_id", "=", accountId)
			.execute();
		expect(ledger).toHaveLength(0);
	});

	test("a full key and its relative spelling collapse to one URL", async () => {
		const presignCalls: string[] = [];
		const app = buildTestApp({ presignCalls });
		const suffix = "3000000000000001";

		const res = await postJson(app, "/fetch", {
			flow: "bootstrap",
			paths: [
				partitionPath("blocks", 0, 50_000, suffix),
				relativePartitionPath("blocks", 0, 50_000, suffix),
			],
		});

		expect(res.status).toBe(200);
		const body = (await res.json()) as { urls: unknown[] };
		expect(body.urls).toHaveLength(1);
		expect(presignCalls).toHaveLength(1);
	});

	test("a path with a bogus dataset segment → 400", async () => {
		const res = await postJson(buildTestApp({}), "/fetch", {
			flow: "bootstrap",
			paths: ["mempool/0-50000-0000000000000000.parquet"],
		});
		expect(res.status).toBe(400);
	});

	test("a malformed flow → 400", async () => {
		const res = await postJson(buildTestApp({}), "/fetch", {
			flow: "purchase",
			paths: [partitionPath("blocks", 0, 50_000)],
		});
		expect(res.status).toBe(400);
	});

	test("batch of 65 paths → 413", async () => {
		const paths = Array.from({ length: 65 }, (_, i) =>
			partitionPath(
				"blocks",
				i * 50_000,
				(i + 1) * 50_000,
				i.toString(16).padStart(16, "0"),
			),
		);
		const res = await postJson(buildTestApp({}), "/fetch", {
			flow: "bootstrap",
			paths,
		});
		expect(res.status).toBe(413);
	});
});

describe.skipIf(!HAS_DB)("POST /fetch of state_writes", () => {
	const mixed = [
		partitionPath("blocks", 0, 50_000, "4000000000000001"),
		partitionPath("state_writes", 0, 50_000, "4000000000000002"),
	];

	test("an anonymous batch with a state_writes path → 402 contract_state_plan_required", async () => {
		const presignCalls: string[] = [];
		const res = await postJson(buildTestApp({ presignCalls }), "/fetch", {
			flow: "bootstrap",
			paths: mixed,
		});

		expect(res.status).toBe(402);
		const body = (await res.json()) as {
			error: string;
			message: string;
			upgrade_url: string;
		};
		expect(body.error).toBe("contract_state_plan_required");
		expect(body.message).toContain("npm i -g @secondlayer/cli@latest");
		expect(body.upgrade_url).toBe(
			"https://www.secondlayer.tools/pricing#plans",
		);
		expect(presignCalls).toEqual([]);
	});

	test("a build-plan account → 402", async () => {
		const accountId = await makeAccount("build");
		const res = await postJson(buildTestApp({ accountId }), "/fetch", {
			flow: "bootstrap",
			paths: mixed,
		});
		expect(res.status).toBe(402);
	});

	test("a production-plan account → 402", async () => {
		const accountId = await makeAccount("production");
		const res = await postJson(buildTestApp({ accountId }), "/fetch", {
			flow: "bootstrap",
			paths: mixed,
		});
		expect(res.status).toBe(402);
	});

	test("a contract_state account gets presigned URLs and no ledger row", async () => {
		const accountId = await makeAccount("contract_state");
		const presignCalls: string[] = [];
		const res = await postJson(
			buildTestApp({ accountId, presignCalls }),
			"/fetch",
			{ flow: "bootstrap", paths: mixed },
		);

		expect(res.status).toBe(200);
		const body = (await res.json()) as { urls: unknown[] };
		expect(body.urls).toHaveLength(2);
		expect(presignCalls).toHaveLength(2);
		const ledger = await db
			.selectFrom("usage_ledger")
			.select("id")
			.where("account_id", "=", accountId)
			.execute();
		expect(ledger).toHaveLength(0);
	});
});

describe.skipIf(!HAS_DB)("mounted archive routes", () => {
	const R2_ENV = {
		STREAMS_BULK_R2_ENDPOINT: "https://fake.r2.example",
		STREAMS_BULK_R2_ACCESS_KEY_ID: "test-access-key",
		STREAMS_BULK_R2_SECRET_ACCESS_KEY: "test-secret-key",
		STREAMS_BULK_R2_BUCKET: "test-archive-bucket",
	};
	const previous: Record<string, string | undefined> = {};

	beforeAll(() => {
		for (const [key, value] of Object.entries(R2_ENV)) {
			previous[key] = process.env[key];
			process.env[key] = value;
		}
		previous.DEV_MODE = process.env.DEV_MODE;
		process.env.DEV_MODE = "false";
	});

	afterAll(() => {
		for (const [key, value] of Object.entries(previous)) {
			if (value === undefined) delete process.env[key];
			else process.env[key] = value;
		}
	});

	function mountedFetch(
		headers: Record<string, string> = {},
		paths?: string[],
	) {
		return createApiApp("platform").request("/api/archive/fetch", {
			method: "POST",
			headers: { "content-type": "application/json", ...headers },
			body: JSON.stringify({
				flow: "bootstrap",
				paths: paths ?? [partitionPath("blocks", 0, 50_000)],
			}),
		});
	}

	test("a request with no Authorization header reaches the route anonymously", async () => {
		const res = await mountedFetch();
		expect(res.status).toBe(200);
		const body = (await res.json()) as { urls: Array<{ url: string }> };
		expect(body.urls).toHaveLength(1);
	});

	test("a read-scope key on a contract_state account fetches state_writes", async () => {
		const owner = await db
			.insertInto("accounts")
			.values({
				email: `archive-read-key-${crypto.randomUUID()}@example.test`,
				ghost: false,
				plan: "contract_state",
			})
			.returning("id")
			.executeTakeFirstOrThrow();
		accountIds.push(owner.id);
		const accountId = owner.id;
		const minted = generateApiKey();
		await db
			.insertInto("api_keys")
			.values({
				key_hash: minted.hash,
				key_prefix: minted.prefix,
				ip_address: "127.0.0.1",
				account_id: accountId,
				product: "account",
				tier: "free",
				scopes: ["read"],
			})
			.execute();

		const res = await mountedFetch({ authorization: `Bearer ${minted.raw}` }, [
			partitionPath("state_writes", 0, 50_000, "8000000000000001"),
		]);

		expect(res.status).toBe(200);
		const body = (await res.json()) as { urls: unknown[] };
		expect(body.urls).toHaveLength(1);
	});

	test("an invalid bearer credential still answers 401", async () => {
		const res = await mountedFetch({
			authorization: "Bearer sk-sl_not-a-real-key",
		});
		expect(res.status).toBe(401);
	});

	test("an anonymous state_writes request answers 402 through the mounted app", async () => {
		const res = await mountedFetch({}, [
			partitionPath("state_writes", 0, 50_000, "6000000000000001"),
		]);
		expect(res.status).toBe(402);
	});

	test("quote and fetch answer from the same anonymous mount", async () => {
		const res = await createApiApp("platform").request("/api/archive/quote", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({
				flow: "bootstrap",
				paths: [partitionPath("blocks", 0, 50_000)],
			}),
		});
		expect(res.status).toBe(200);
	});
});

describe.skipIf(!HAS_DB)("unconfigured", () => {
	test("router 503s (does not crash) when R2 env is unset", async () => {
		const app = buildTestApp({ options: { getConfig: () => null } });

		const quoteRes = await postJson(app, "/quote", {
			flow: "bootstrap",
			paths: [partitionPath("blocks", 0, 50_000)],
		});
		expect(quoteRes.status).toBe(503);

		const fetchRes = await postJson(app, "/fetch", {
			flow: "bootstrap",
			paths: [partitionPath("blocks", 0, 50_000)],
		});
		expect(fetchRes.status).toBe(503);
	});
});
