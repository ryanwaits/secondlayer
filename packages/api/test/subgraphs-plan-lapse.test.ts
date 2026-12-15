import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { getDb } from "@secondlayer/shared/db";
import { registerSubgraph } from "@secondlayer/shared/db/queries/subgraphs";
import { Hono } from "hono";
import { errorHandler } from "../src/middleware/error.ts";
import subgraphsRouter, {
	PLAN_LAPSE_HALT_REASON,
	cache,
} from "../src/routes/subgraphs.ts";

const SKIP = !process.env.DATABASE_URL;
const PLAN_HEADER = "x-secondlayer-account-plan";
const STATE = "plan-lapse-var-set";
const PRINT = "plan-lapse-print";

function register(name: string, type: string) {
	return registerSubgraph(getDb(), {
		name,
		version: "1.0.0",
		definition: {
			name,
			sources: {
				main: { type, contract: "SP000000000000000000002Q6VF78.pox-4" },
			},
			schema: { rows: { columns: { value: { type: "text" } } } },
		},
		schemaHash: `${name}-hash`,
		handlerPath: `/tmp/${name}.js`,
	});
}

async function statusOf(name: string) {
	return getDb()
		.selectFrom("subgraphs")
		.select(["status", "last_error"])
		.where("name", "=", name)
		.executeTakeFirstOrThrow();
}

describe.skipIf(SKIP)("subgraph plan lapse", () => {
	const app = new Hono();
	app.onError(errorHandler);
	app.route("/api/subgraphs", subgraphsRouter);

	const lapse = (headers: Record<string, string> = {}) =>
		app.request("/api/subgraphs/plan-lapse", { method: "POST", headers });

	beforeAll(async () => {
		await getDb()
			.deleteFrom("subgraphs")
			.where("name", "in", [STATE, PRINT])
			.execute();
		await register(STATE, "var_set");
		await register(PRINT, "print_event");
		await cache.refresh();
	});

	afterAll(async () => {
		await getDb()
			.deleteFrom("subgraphs")
			.where("name", "in", [STATE, PRINT])
			.execute();
	});

	test("a request through the gateway, which carries the plan header, is refused", async () => {
		const res = await lapse({ [PLAN_HEADER]: "build" });
		expect(res.status).toBe(404);
		expect((await statusOf(STATE)).status).toBe("active");
	});

	test("a lapse stops the var_set subgraph and leaves the print_event subgraph running", async () => {
		const res = await lapse();
		expect(res.status).toBe(200);
		expect(await res.json()).toEqual({ stopped: [STATE] });
		expect(await statusOf(STATE)).toEqual({
			status: "error",
			last_error: PLAN_LAPSE_HALT_REASON,
		});
		expect((await statusOf(PRINT)).status).toBe("active");
	});

	test("a repeated lapse reports the same stopped subgraph and changes nothing", async () => {
		const res = await lapse();
		expect(await res.json()).toEqual({ stopped: [STATE] });
		expect((await statusOf(STATE)).status).toBe("error");
		expect((await statusOf(PRINT)).status).toBe("active");
	});

	test("reindex and backfill of a state subgraph are refused without the plan", async () => {
		await cache.refresh();
		for (const action of ["reindex", "backfill"]) {
			const res = await app.request(`/api/subgraphs/${STATE}/${action}`, {
				method: "POST",
				headers: { [PLAN_HEADER]: "build" },
				body: "{}",
			});
			expect(res.status).toBe(402);
			expect(await res.json()).toMatchObject({
				error: "contract_state_plan_required",
			});
		}
		expect((await statusOf(STATE)).status).toBe("error");
	});

	test("halt rejects requests carrying the gateway plan header", async () => {
		const res = await app.request(`/api/subgraphs/${PRINT}/halt`, {
			method: "POST",
			headers: {
				[PLAN_HEADER]: "build",
				"content-type": "application/json",
			},
			body: JSON.stringify({ reason: "forged" }),
		});
		expect(res.status).toBe(404);
		expect((await statusOf(PRINT)).status).toBe("active");
	});
});
