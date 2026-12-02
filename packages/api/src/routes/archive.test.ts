import {
	afterAll,
	afterEach,
	beforeAll,
	describe,
	expect,
	test,
} from "bun:test";
import {
	creditCredits,
	getCredits,
} from "@secondlayer/platform/db/queries/account-credits";
import type { ArchiveDataset } from "@secondlayer/shared/archive/datasets";
import { getDb } from "@secondlayer/shared/db";
import { Hono, type MiddlewareHandler } from "hono";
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

/** The relative form the router stores and answers with for a full key. */
function relativeOf(fullKey: string): string {
	return fullKey.slice(PREFIX.length + 1);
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

async function makeAccount(): Promise<string> {
	const row = await db
		.insertInto("accounts")
		.values({ email: null, ghost: true })
		.returning("id")
		.executeTakeFirstOrThrow();
	accountIds.push(row.id);
	return row.id;
}

afterEach(async () => {
	if (!HAS_DB) return;
	if (accountIds.length > 0) {
		await db
			.deleteFrom("archive_fetches")
			.where("account_id", "in", accountIds)
			.execute();
	}
});

afterAll(async () => {
	if (!HAS_DB) return;
	if (accountIds.length > 0) {
		await db.deleteFrom("accounts").where("id", "in", accountIds).execute();
	}
});

/** Builds a minimal test app: a fake-accountId middleware in front of the
 * router under test, plus the real error handler (so `InvalidJSONError` etc.
 * map the same way they do in the mounted app). Never touches real R2 —
 * `getConfig`/`presign` are injected per the router's option seam. */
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
			// The signed manifest's `partition.path` is relative — the CLI never
			// learns the R2 prefix, so this bare form must resolve identically
			// to its full-key twin.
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
			// Right dataset name, wrong shape (no hash suffix) — must not pass.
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
	test("prices a mixed batch correctly", async () => {
		const accountId = await makeAccount();
		await creditCredits(db, accountId, 10_000_000n);
		const app = buildTestApp({ accountId });

		const res = await postJson(app, "/quote", {
			flow: "bootstrap",
			paths: [
				partitionPath("blocks", 0, 50_000, "0000000000000001"),
				partitionPath("blocks", 50_000, 100_000, "0000000000000002"),
				partitionPath("transactions", 0, 50_000, "0000000000000003"),
				partitionPath("transactions", 50_000, 100_000, "0000000000000004"),
				partitionPath("events", 0, 50_000, "0000000000000005"),
				partitionPath("events", 50_000, 100_000, "0000000000000006"),
			],
		});

		expect(res.status).toBe(200);
		const body = (await res.json()) as {
			partitions: number;
			usd_micros: number;
			usd: string;
			sufficient: boolean;
		};
		expect(body.partitions).toBe(6);
		expect(body.usd_micros).toBe(500_000);
		expect(body.usd).toBe("0.50");
		expect(body.sufficient).toBe(true);
	});

	test("a manifest-relative path quotes identically to its full-key twin", async () => {
		const fullAccountId = await makeAccount();
		const relativeAccountId = await makeAccount();
		await creditCredits(db, fullAccountId, 10_000_000n);
		await creditCredits(db, relativeAccountId, 10_000_000n);

		const suffix = "5000000000000001";
		const fullRes = await postJson(
			buildTestApp({ accountId: fullAccountId }),
			"/quote",
			{
				flow: "bootstrap",
				paths: [partitionPath("events", 0, 50_000, suffix)],
			},
		);
		const relativeRes = await postJson(
			buildTestApp({ accountId: relativeAccountId }),
			"/quote",
			{
				flow: "bootstrap",
				paths: [relativePartitionPath("events", 0, 50_000, suffix)],
			},
		);

		expect(fullRes.status).toBe(200);
		expect(relativeRes.status).toBe(200);
		const fullBody = (await fullRes.json()) as { usd_micros: number };
		const relativeBody = (await relativeRes.json()) as { usd_micros: number };
		expect(relativeBody.usd_micros).toBe(fullBody.usd_micros);
		expect(relativeBody.usd_micros).toBe(150_000);
	});

	test("malformed path → 400", async () => {
		const accountId = await makeAccount();
		const app = buildTestApp({ accountId });

		const res = await postJson(app, "/quote", {
			flow: "bootstrap",
			paths: ["not/a/real/archive/key.parquet"],
		});
		expect(res.status).toBe(400);
	});

	test("batch of 4097 paths → 413", async () => {
		const accountId = await makeAccount();
		const app = buildTestApp({ accountId });
		const paths = Array.from({ length: 4097 }, (_, i) =>
			partitionPath(
				"blocks",
				i * 50_000,
				(i + 1) * 50_000,
				i.toString(16).padStart(16, "0"),
			),
		);
		const res = await postJson(app, "/quote", { flow: "bootstrap", paths });
		expect(res.status).toBe(413);
		const body = (await res.json()) as { error: string };
		expect(body.error).toContain("4096");
	});
});

describe.skipIf(!HAS_DB)("POST /fetch", () => {
	test("debits and returns URLs; balance decreases by exactly the quote", async () => {
		const accountId = await makeAccount();
		await creditCredits(db, accountId, 10_000_000n);
		const presignCalls: string[] = [];
		const app = buildTestApp({ accountId, presignCalls });

		const paths = [
			partitionPath("blocks", 0, 50_000, "1000000000000001"),
			partitionPath("events", 0, 50_000, "1000000000000002"),
		];
		const res = await postJson(app, "/fetch", { flow: "bootstrap", paths });

		expect(res.status).toBe(200);
		const body = (await res.json()) as {
			urls: Array<{ path: string; url: string; charged_usd_micros: number }>;
			charged_total_usd_micros: number;
			balance_after_usd_micros: number;
		};
		expect(body.urls).toHaveLength(2);
		expect(body.charged_total_usd_micros).toBe(50_000 + 150_000);
		expect(body.balance_after_usd_micros).toBe(10_000_000 - 200_000);
		expect(presignCalls).toEqual(paths);

		const balance = await getCredits(db, accountId);
		expect(balance).toBe(9_800_000n);
	});

	test("a manifest-relative path fetches identically to its full-key twin, and the presigned key carries the prefix", async () => {
		const accountId = await makeAccount();
		await creditCredits(db, accountId, 10_000_000n);
		const presignCalls: string[] = [];
		const app = buildTestApp({ accountId, presignCalls });

		const relative = relativePartitionPath(
			"blocks",
			0,
			50_000,
			"5500000000000001",
		);
		const res = await postJson(app, "/fetch", {
			flow: "bootstrap",
			paths: [relative],
		});

		expect(res.status).toBe(200);
		const body = (await res.json()) as {
			urls: Array<{ path: string; charged_usd_micros: number }>;
			charged_total_usd_micros: number;
		};
		expect(body.urls).toHaveLength(1);
		expect(body.urls[0]?.path).toBe(relative);
		expect(body.charged_total_usd_micros).toBe(50_000);
		// The server presigns the FULL R2 key — the CLI never learns the prefix.
		expect(presignCalls).toEqual([`${PREFIX}/${relative}`]);
	});

	test("a relative path with a bogus dataset segment → 400", async () => {
		const accountId = await makeAccount();
		const app = buildTestApp({ accountId });

		const res = await postJson(app, "/fetch", {
			flow: "bootstrap",
			paths: ["mempool/0-50000-0000000000000000.parquet"],
		});
		expect(res.status).toBe(400);
	});

	test("a duplicate path within one batch is charged once, not twice", async () => {
		const accountId = await makeAccount();
		await creditCredits(db, accountId, 10_000_000n);
		const app = buildTestApp({ accountId });

		const path = partitionPath("blocks", 0, 50_000, "1500000000000001");
		const res = await postJson(app, "/fetch", {
			flow: "bootstrap",
			paths: [path, path],
		});

		expect(res.status).toBe(200);
		const body = (await res.json()) as {
			urls: Array<{ path: string; charged_usd_micros: number }>;
			charged_total_usd_micros: number;
		};
		expect(body.urls).toHaveLength(1);
		expect(body.charged_total_usd_micros).toBe(50_000);

		const rows = await db
			.selectFrom("archive_fetches")
			.select("id")
			.where("account_id", "=", accountId)
			.where("path", "=", relativeOf(path))
			.execute();
		expect(rows).toHaveLength(1);
		expect(await getCredits(db, accountId)).toBe(10_000_000n - 50_000n);
	});

	test("a partition sent as both its full key and its relative path is charged once", async () => {
		const accountId = await makeAccount();
		await creditCredits(db, accountId, 10_000_000n);
		const app = buildTestApp({ accountId });

		const relative = relativePartitionPath(
			"blocks",
			0,
			50_000,
			"2500000000000001",
		);
		const res = await postJson(app, "/fetch", {
			flow: "bootstrap",
			paths: [`${PREFIX}/${relative}`, relative],
		});

		expect(res.status).toBe(200);
		const body = (await res.json()) as {
			urls: Array<{ path: string }>;
			charged_total_usd_micros: number;
		};
		expect(body.urls).toHaveLength(1);
		expect(body.charged_total_usd_micros).toBe(50_000);

		const rows = await db
			.selectFrom("archive_fetches")
			.select("id")
			.where("account_id", "=", accountId)
			.execute();
		expect(rows).toHaveLength(1);
		expect(await getCredits(db, accountId)).toBe(10_000_000n - 50_000n);
	});

	test("a charged partition re-fetched under its other spelling inside 24h is free", async () => {
		const accountId = await makeAccount();
		await creditCredits(db, accountId, 10_000_000n);
		const appAtT0 = buildTestApp({
			accountId,
			options: { now: () => new Date("2026-08-16T12:00:00.000Z") },
		});
		const app = buildTestApp({
			accountId,
			options: { now: () => new Date("2026-08-16T13:00:00.000Z") },
		});

		const relative = relativePartitionPath(
			"blocks",
			0,
			50_000,
			"3500000000000001",
		);
		await postJson(appAtT0, "/fetch", { flow: "bootstrap", paths: [relative] });
		const again = await postJson(app, "/fetch", {
			flow: "bootstrap",
			paths: [`${PREFIX}/${relative}`],
		});

		expect(again.status).toBe(200);
		expect(await getCredits(db, accountId)).toBe(10_000_000n - 50_000n);
	});

	test("insufficient balance → 402, zero archive_fetches rows, balance unchanged", async () => {
		const accountId = await makeAccount();
		// No credits given — balance is 0.
		const app = buildTestApp({ accountId });

		const paths = [partitionPath("blocks", 0, 50_000, "2000000000000001")];
		const res = await postJson(app, "/fetch", { flow: "bootstrap", paths });

		expect(res.status).toBe(402);
		const body = (await res.json()) as {
			shortfall_usd_micros: number;
			hint: string;
			top_up_url: string;
		};
		expect(body.shortfall_usd_micros).toBe(50_000);
		expect(body.hint).toBe("Add usage credits to fetch archive partitions.");
		expect(body.top_up_url).toEndWith("/account/credits");

		const rows = await db
			.selectFrom("archive_fetches")
			.select("id")
			.where("account_id", "=", accountId)
			.execute();
		expect(rows).toHaveLength(0);
		expect(await getCredits(db, accountId)).toBe(0n);
	});

	test("re-fetch of a charged path within 24h re-presigns for free", async () => {
		const accountId = await makeAccount();
		await creditCredits(db, accountId, 10_000_000n);
		const t0 = new Date("2026-08-16T12:00:00.000Z");
		// An hour later — still inside the 24h window, but a distinct
		// `charged_at` so the second (free) log row doesn't collide with the
		// first on the (account_id, path, charged_at) unique constraint, same
		// as two real requests always land at different instants.
		const t1 = new Date("2026-08-16T13:00:00.000Z");
		const appAtT0 = buildTestApp({ accountId, options: { now: () => t0 } });
		const appAtT1 = buildTestApp({ accountId, options: { now: () => t1 } });

		const path = partitionPath("blocks", 0, 50_000, "3000000000000001");

		const first = await postJson(appAtT0, "/fetch", {
			flow: "bootstrap",
			paths: [path],
		});
		expect(first.status).toBe(200);
		const firstBody = (await first.json()) as {
			urls: Array<{ charged_usd_micros: number }>;
		};
		expect(firstBody.urls[0]?.charged_usd_micros).toBe(50_000);

		const second = await postJson(appAtT1, "/fetch", {
			flow: "bootstrap",
			paths: [path],
		});
		expect(second.status).toBe(200);
		const secondBody = (await second.json()) as {
			urls: Array<{ path: string; url: string; charged_usd_micros: number }>;
		};
		expect(secondBody.urls[0]?.charged_usd_micros).toBe(0);
		expect(secondBody.urls[0]?.url).toBeTruthy();

		// Only the first fetch actually debited.
		expect(await getCredits(db, accountId)).toBe(10_000_000n - 50_000n);
	});

	test("a state_writes partition path is accepted and metered as archive.partition.events", async () => {
		const accountId = await makeAccount();
		await creditCredits(db, accountId, 10_000_000n);
		const app = buildTestApp({ accountId });
		const path = relativePartitionPath(
			"state_writes",
			0,
			50_000,
			"5000000000000001",
		);

		const quote = await postJson(app, "/quote", {
			flow: "bootstrap",
			paths: [path],
		});
		expect(quote.status).toBe(200);
		expect(((await quote.json()) as { usd_micros: number }).usd_micros).toBe(
			150_000,
		);

		const res = await postJson(app, "/fetch", {
			flow: "bootstrap",
			paths: [path],
		});
		expect(res.status).toBe(200);
		const body = (await res.json()) as {
			urls: Array<{ charged_usd_micros: number }>;
		};
		expect(body.urls[0]?.charged_usd_micros).toBe(150_000);
		const ledger = await db
			.selectFrom("usage_ledger")
			.select(["unit", "usd_micros"])
			.where("account_id", "=", accountId)
			.execute();
		expect(ledger.map((r) => [r.unit, Number(r.usd_micros)])).toEqual([
			["archive.partition.events", 150_000],
		]);
	});

	test("repair flow: allowance covers up to 24 partitions/month, the 25th is charged", async () => {
		const accountId = await makeAccount();
		await creditCredits(db, accountId, 10_000_000n);
		const now = new Date("2026-08-16T12:00:00.000Z");

		// Seed 23 already-allowance-used partitions this calendar month.
		const { recordFetch } = await import(
			"@secondlayer/platform/db/queries/archive-fetches"
		);
		for (let i = 0; i < 23; i++) {
			await recordFetch(
				db,
				{
					accountId,
					path: partitionPath(
						"blocks",
						i * 50_000,
						(i + 1) * 50_000,
						"4000000000000000",
					),
					dataset: "blocks",
					usdMicros: 0n,
					viaAllowance: true,
				},
				now,
			);
		}

		const app = buildTestApp({ accountId });
		const twentyFourth = partitionPath(
			"events",
			1_200_000,
			1_250_000,
			"4000000000000024",
		);
		const twentyFifth = partitionPath(
			"state_writes",
			1_250_000,
			1_300_000,
			"4000000000000025",
		);

		const res = await postJson(app, "/fetch", {
			flow: "repair",
			paths: [twentyFourth, twentyFifth],
		});
		expect(res.status).toBe(200);
		const body = (await res.json()) as {
			urls: Array<{ path: string; charged_usd_micros: number }>;
		};
		const byPath = new Map(
			body.urls.map((u) => [u.path, u.charged_usd_micros]),
		);
		expect(byPath.get(relativeOf(twentyFourth))).toBe(0);
		expect(byPath.get(relativeOf(twentyFifth))).toBe(150_000);

		const rows = await db
			.selectFrom("archive_fetches")
			.select(["path", "via_allowance", "usd_micros"])
			.where("account_id", "=", accountId)
			.where("path", "in", [relativeOf(twentyFourth), relativeOf(twentyFifth)])
			.execute();
		const rowByPath = new Map(rows.map((r) => [r.path, r]));
		expect(rowByPath.get(relativeOf(twentyFourth))?.via_allowance).toBe(true);
		expect(Number(rowByPath.get(relativeOf(twentyFourth))?.usd_micros)).toBe(0);
		expect(rowByPath.get(relativeOf(twentyFifth))?.via_allowance).toBe(false);
		expect(Number(rowByPath.get(relativeOf(twentyFifth))?.usd_micros)).toBe(
			150_000,
		);
	});

	test("concurrent repair fetches serialize allowance accounting per account", async () => {
		const accountId = await makeAccount();
		const app = buildTestApp({ accountId });

		const batchA = Array.from({ length: 15 }, (_, i) =>
			partitionPath(
				"blocks",
				i * 50_000,
				(i + 1) * 50_000,
				`60000000000000${i.toString(16).padStart(2, "0")}`,
			),
		);
		const batchB = Array.from({ length: 15 }, (_, i) =>
			partitionPath(
				"blocks",
				(i + 15) * 50_000,
				(i + 16) * 50_000,
				`60000000000000${(i + 15).toString(16).padStart(2, "0")}`,
			),
		);

		const responses = await Promise.all([
			postJson(app, "/fetch", { flow: "repair", paths: batchA }),
			postJson(app, "/fetch", { flow: "repair", paths: batchB }),
		]);

		const okRes = responses.find((r) => r.status === 200);
		const deniedRes = responses.find((r) => r.status === 402);
		expect(responses.map((r) => r.status).sort((a, b) => a - b)).toEqual([
			200, 402,
		]);
		expect(okRes).toBeDefined();
		expect(deniedRes).toBeDefined();

		const okBody = (await okRes?.json()) as {
			urls: Array<{ path: string; charged_usd_micros: number }>;
			charged_total_usd_micros: number;
		};
		expect(okBody.urls).toHaveLength(15);
		expect(okBody.charged_total_usd_micros).toBe(0);

		const deniedBody = (await deniedRes?.json()) as { error: string };
		expect(deniedBody.error).toBe("insufficient_credits");

		const allowanceRows = await db
			.selectFrom("archive_fetches")
			.select("id")
			.where("account_id", "=", accountId)
			.where("via_allowance", "=", true)
			.execute();
		expect(allowanceRows.length).toBeLessThanOrEqual(24);
		expect(allowanceRows).toHaveLength(15);
	});

	test("batch of 65 paths → 413", async () => {
		const accountId = await makeAccount();
		const app = buildTestApp({ accountId });
		const paths = Array.from({ length: 65 }, (_, i) =>
			partitionPath(
				"blocks",
				i * 50_000,
				(i + 1) * 50_000,
				i.toString(16).padStart(16, "0"),
			),
		);
		const res = await postJson(app, "/fetch", { flow: "bootstrap", paths });
		expect(res.status).toBe(413);
	});
});

describe.skipIf(!HAS_DB)("unauthenticated + unconfigured", () => {
	let prevDevMode: string | undefined;

	beforeAll(() => {
		prevDevMode = process.env.DEV_MODE;
		// DEV_MODE bypasses auth entirely — this test exercises the real
		// requireAuth() 401 path via the PLATFORM_PATHS middleware.
		process.env.DEV_MODE = "false";
	});

	afterAll(() => {
		if (prevDevMode === undefined) delete process.env.DEV_MODE;
		else process.env.DEV_MODE = prevDevMode;
	});

	test("unauthenticated request 401s from PLATFORM_PATHS middleware, not the route", async () => {
		const app = createApiApp("platform");
		const res = await app.request("/api/archive/quote", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({
				flow: "bootstrap",
				paths: [partitionPath("blocks", 0, 50_000)],
			}),
		});
		expect(res.status).toBe(401);
	});

	test("router 503s (does not crash) when R2 env is unset", async () => {
		const accountId = "00000000-0000-0000-0000-000000000000";
		const app = buildTestApp({
			accountId,
			options: { getConfig: () => null },
		});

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
