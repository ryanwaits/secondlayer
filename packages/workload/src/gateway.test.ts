import { describe, expect, test } from "bun:test";
import {
	DEFAULT_CODE_BY_STATUS,
	type FailedRequestRecord,
} from "@secondlayer/shared/error-envelope";
import { resolveAccountSubgraphPlacement } from "./control-db.ts";
import {
	ACCOUNT_PLAN_HEADER,
	type GatewayDeps,
	PLACEMENT_HEADER,
	classifyRequest,
	handleGatewayRequest,
} from "./gateway.ts";
import { IntrospectClient } from "./introspect-client.ts";
import {
	assertSharedFlag,
	isSharedStackAccount,
	isSharedSubgraphStackAccount,
	runsWebhookService,
	sharedStackEnvOverride,
	sharedSubgraphStackFromEnv,
} from "./provisioner.ts";
import { createRateLimiter } from "./rate-limiter.ts";

function baseDeps(overrides: Partial<GatewayDeps> = {}): GatewayDeps {
	return {
		introspect: new IntrospectClient({
			appServerUrl: "https://api.secondlayer.tools",
			workloadHostKey: "wh-key",
			fetchImpl: async () =>
				new Response(
					JSON.stringify({ account_id: "acct_1", credits_ok: true }),
					{
						status: 200,
						headers: { "content-type": "application/json" },
					},
				),
		}),
		resolveTenant: async () => "running",
		startProvisioning: () => {},
		startTenant: () => {},
		stopReason: async () => null,
		tenantUpstream: async () => ({
			baseUrl: "http://127.0.0.1:20001",
			instanceToken: "tenant-instance-token",
		}),
		fetchImpl: async () => new Response("ok", { status: 200 }),
		sleep: async () => {},
		...overrides,
	};
}

function req(
	opts: { method?: string; path?: string; auth?: string } = {},
): Request {
	return new Request(
		`https://gateway.internal${opts.path ?? "/api/webhooks"}`,
		{
			method: opts.method ?? "GET",
			headers: opts.auth ? { authorization: opts.auth } : {},
		},
	);
}

describe("classifyRequest", () => {
	test("GET is a read", () => {
		expect(classifyRequest("GET", "/api/webhooks")).toBe("read");
	});
	test("POST .../test is a test", () => {
		expect(classifyRequest("POST", "/api/webhooks/wh_1/test")).toBe("test");
	});
	test("POST .../replay is a replay", () => {
		expect(classifyRequest("POST", "/api/webhooks/wh_1/replay")).toBe("replay");
	});
	test("POST otherwise is a write", () => {
		expect(classifyRequest("POST", "/api/webhooks")).toBe("write");
	});
	test("subgraph paths get the same buckets", () => {
		expect(classifyRequest("GET", "/v1/subgraphs/s/t")).toBe("read");
		expect(classifyRequest("HEAD", "/api/subgraphs")).toBe("read");
		expect(classifyRequest("POST", "/api/subgraphs")).toBe("write");
		expect(classifyRequest("DELETE", "/api/subgraphs/s")).toBe("write");
	});
});

describe("GET /healthz", () => {
	test("returns 200 with the injected sha and needs no API key", async () => {
		const sha = "c".repeat(40);
		const res = await handleGatewayRequest(
			baseDeps({ sha }),
			req({ path: "/healthz" }),
		);
		expect(res.status).toBe(200);
		expect(await res.json()).toEqual({ status: "ok", sha, busy: false });
	});

	test("an unknown sha is reported as null", async () => {
		const res = await handleGatewayRequest(
			baseDeps({ sha: null }),
			req({ path: "/healthz" }),
		);
		expect(res.status).toBe(200);
		expect(await res.json()).toEqual({ status: "ok", sha: null, busy: false });
	});
});

describe("GET /healthz busy", () => {
	test("reports busy from isBusy()", async () => {
		let busy = true;
		const deps = baseDeps({ isBusy: () => busy });
		const first = await handleGatewayRequest(deps, req({ path: "/healthz" }));
		expect(((await first.json()) as { busy: boolean }).busy).toBe(true);
		busy = false;
		const second = await handleGatewayRequest(deps, req({ path: "/healthz" }));
		expect(((await second.json()) as { busy: boolean }).busy).toBe(false);
	});
});

describe("handleGatewayRequest", () => {
	test("no Authorization header → 401 missing_api_key", async () => {
		const res = await handleGatewayRequest(baseDeps(), req());
		expect(res.status).toBe(401);
		expect(((await res.json()) as { error: string }).error).toBe(
			"missing_api_key",
		);
	});

	test("an invalid key → 401 invalid_api_key, upstream never called", async () => {
		let upstreamCalled = false;
		const deps = baseDeps({
			introspect: new IntrospectClient({
				appServerUrl: "https://api.secondlayer.tools",
				workloadHostKey: "wh-key",
				fetchImpl: async () => new Response("{}", { status: 401 }),
			}),
			fetchImpl: async () => {
				upstreamCalled = true;
				return new Response("ok");
			},
		});
		const res = await handleGatewayRequest(
			deps,
			req({ auth: "Bearer sk-sl_bad" }),
		);
		expect(res.status).toBe(401);
		expect(upstreamCalled).toBe(false);
	});

	test("a docs key → 403 saying which key to use, upstream never called", async () => {
		let upstreamCalled = false;
		const deps = baseDeps({
			introspect: new IntrospectClient({
				appServerUrl: "https://api.secondlayer.tools",
				workloadHostKey: "wh-key",
				fetchImpl: async () =>
					new Response(JSON.stringify({ error: "docs_key" }), { status: 403 }),
			}),
			fetchImpl: async () => {
				upstreamCalled = true;
				return new Response("ok");
			},
		});
		const res = await handleGatewayRequest(
			deps,
			req({ auth: "Bearer sk-sl_docs", path: "/testnet/api/webhooks" }),
		);
		expect(res.status).toBe(403);
		const body = (await res.json()) as {
			error: string;
			code: string;
			details: { reason: string; hint: string };
		};
		expect(body.error).toBe(
			"Trial keys can only read Streams and Index. Sign in or create an account key for account, subgraph, and webhook endpoints.",
		);
		expect(body.code).toBe("AUTHORIZATION_ERROR");
		expect(body.details.reason).toBe("trial_key_read_only");
		expect(body.details.hint).toContain("account key");
		expect(upstreamCalled).toBe(false);
	});

	const noCredits = () =>
		new IntrospectClient({
			appServerUrl: "https://api.secondlayer.tools",
			workloadHostKey: "wh-key",
			fetchImpl: async () =>
				new Response(
					JSON.stringify({ account_id: "acct_1", credits_ok: false }),
					{
						status: 200,
						headers: { "content-type": "application/json" },
					},
				),
		});

	test("credits_ok:false, existing stack → 402 insufficient_credits, upstream never called", async () => {
		let upstreamCalled = false;
		const deps = baseDeps({
			introspect: noCredits(),
			resolveTenant: async () => "running",
			fetchImpl: async () => {
				upstreamCalled = true;
				return new Response("ok");
			},
		});
		const res = await handleGatewayRequest(
			deps,
			req({ auth: "Bearer sk-sl_good" }),
		);
		expect(res.status).toBe(402);
		const body = (await res.json()) as { error: string; top_up_url: string };
		expect(body.error).toBe("insufficient_credits");
		expect(body.top_up_url).toBe(
			"https://www.secondlayer.tools/account/credits",
		);
		expect(upstreamCalled).toBe(false);
	});

	test("credits_ok:false with a spend cap stop → 402 spend_cap_reached", async () => {
		let upstreamCalled = false;
		const deps = baseDeps({
			introspect: new IntrospectClient({
				appServerUrl: "https://api.secondlayer.tools",
				workloadHostKey: "wh-key",
				fetchImpl: async () =>
					new Response(
						JSON.stringify({
							account_id: "acct_1",
							credits_ok: false,
							credits_stop_reason: "cap",
						}),
						{
							status: 200,
							headers: { "content-type": "application/json" },
						},
					),
			}),
			resolveTenant: async () => "running",
			fetchImpl: async () => {
				upstreamCalled = true;
				return new Response("ok");
			},
		});
		const res = await handleGatewayRequest(
			deps,
			req({ auth: "Bearer sk-sl_good" }),
		);
		expect(res.status).toBe(402);
		const body = (await res.json()) as { error: string; top_up_url: string };
		expect(body.error).toBe("spend_cap_reached");
		expect(body.top_up_url).toBe(
			"https://www.secondlayer.tools/account/credits#cap",
		);
		expect(upstreamCalled).toBe(false);
	});

	test("credits_ok:false, no tenant yet, list read → 200 empty, not 402", async () => {
		const deps = baseDeps({
			introspect: noCredits(),
			resolveTenant: async () => undefined,
		});
		const res = await handleGatewayRequest(
			deps,
			req({ method: "GET", path: "/api/webhooks", auth: "Bearer sk-sl_good" }),
		);
		expect(res.status).toBe(200);
		expect(await res.json()).toEqual({ data: [] });
	});

	test("credits_ok:false, no tenant yet, write → 402, never provisions", async () => {
		let provisionCalls = 0;
		const deps = baseDeps({
			introspect: noCredits(),
			resolveTenant: async () => undefined,
			startProvisioning: () => {
				provisionCalls++;
			},
		});
		const res = await handleGatewayRequest(
			deps,
			req({ method: "POST", auth: "Bearer sk-sl_good" }),
		);
		expect(res.status).toBe(402);
		expect(provisionCalls).toBe(0);
	});

	test("no tenant yet → 503 + Retry-After, kicks off provisioning exactly once (write)", async () => {
		let provisionCalls = 0;
		const deps = baseDeps({
			resolveTenant: async () => undefined,
			startProvisioning: () => {
				provisionCalls++;
			},
		});
		const res = await handleGatewayRequest(
			deps,
			req({ method: "POST", auth: "Bearer sk-sl_good" }),
		);
		expect(res.status).toBe(503);
		expect(res.headers.get("Retry-After")).toBe("30");
		expect(provisionCalls).toBe(1);
	});

	test("no tenant yet, list read → 200 empty, never provisions", async () => {
		let provisionCalls = 0;
		const deps = baseDeps({
			resolveTenant: async () => undefined,
			startProvisioning: () => {
				provisionCalls++;
			},
		});
		const res = await handleGatewayRequest(
			deps,
			req({ method: "GET", path: "/api/webhooks", auth: "Bearer sk-sl_good" }),
		);
		expect(res.status).toBe(200);
		expect(await res.json()).toEqual({ data: [] });
		expect(provisionCalls).toBe(0);
	});

	test("no tenant yet, a webhook detail read → 404, never provisions", async () => {
		let provisionCalls = 0;
		const deps = baseDeps({
			resolveTenant: async () => undefined,
			startProvisioning: () => {
				provisionCalls++;
			},
		});
		const res = await handleGatewayRequest(
			deps,
			req({
				method: "GET",
				path: "/api/webhooks/wh_1",
				auth: "Bearer sk-sl_good",
			}),
		);
		expect(res.status).toBe(404);
		expect(((await res.json()) as { error: string }).error).toBe(
			"Webhook not found",
		);
		expect(provisionCalls).toBe(0);
	});

	test("no tenant yet, a deliveries read → 404, never provisions", async () => {
		let provisionCalls = 0;
		const deps = baseDeps({
			resolveTenant: async () => undefined,
			startProvisioning: () => {
				provisionCalls++;
			},
		});
		const res = await handleGatewayRequest(
			deps,
			req({
				method: "GET",
				path: "/api/webhooks/wh_1/deliveries",
				auth: "Bearer sk-sl_good",
			}),
		);
		expect(res.status).toBe(404);
		expect(provisionCalls).toBe(0);
	});

	test("no tenant yet, a write still provisions and 503s", async () => {
		let provisionCalls = 0;
		const deps = baseDeps({
			resolveTenant: async () => undefined,
			startProvisioning: () => {
				provisionCalls++;
			},
		});
		const res = await handleGatewayRequest(
			deps,
			req({
				method: "POST",
				path: "/api/webhooks/wh_1/pause",
				auth: "Bearer sk-sl_good",
			}),
		);
		expect(res.status).toBe(503);
		expect(res.headers.get("Retry-After")).toBe("30");
		expect(provisionCalls).toBe(1);
	});

	test.each(["/api/subgraphs", "/v1/subgraphs", "/api/subgraphs/"])(
		"no tenant yet, subgraph list read %s → 200 empty, never provisions",
		async (path) => {
			let provisionCalls = 0;
			const deps = baseDeps({
				resolveTenant: async () => undefined,
				startProvisioning: () => {
					provisionCalls++;
				},
			});
			const res = await handleGatewayRequest(
				deps,
				req({ method: "GET", path, auth: "Bearer sk-sl_good" }),
			);
			expect(res.status).toBe(200);
			expect(await res.json()).toEqual({ data: [] });
			expect(provisionCalls).toBe(0);
		},
	);

	test.each([
		"/api/subgraphs/my-subgraph",
		"/v1/subgraphs/my-subgraph/transfers",
		"/api/subgraphs/my-subgraph/gaps",
	])(
		"no tenant yet, subgraph read %s → 404 Subgraph not found, never provisions",
		async (path) => {
			let provisionCalls = 0;
			const deps = baseDeps({
				resolveTenant: async () => undefined,
				startProvisioning: () => {
					provisionCalls++;
				},
			});
			const res = await handleGatewayRequest(
				deps,
				req({ method: "GET", path, auth: "Bearer sk-sl_good" }),
			);
			expect(res.status).toBe(404);
			expect(((await res.json()) as { error: string }).error).toBe(
				"Subgraph not found",
			);
			expect(provisionCalls).toBe(0);
		},
	);

	test("no tenant yet, a subgraph deploy (write) provisions and 503s", async () => {
		let provisionCalls = 0;
		const deps = baseDeps({
			resolveTenant: async () => undefined,
			startProvisioning: () => {
				provisionCalls++;
			},
		});
		const res = await handleGatewayRequest(
			deps,
			req({
				method: "POST",
				path: "/api/subgraphs",
				auth: "Bearer sk-sl_good",
			}),
		);
		expect(res.status).toBe(503);
		expect(res.headers.get("Retry-After")).toBe("30");
		expect(provisionCalls).toBe(1);
	});

	test("a successful subgraph deploy reconciles the processor right away; a failed one or a read doesn't", async () => {
		const deployed: string[] = [];
		let status = 201;
		const deps = baseDeps({
			fetchImpl: async () => new Response("{}", { status }),
			onSubgraphDeployed: (accountId) => deployed.push(accountId),
		});
		const call = (method: string, path: string) =>
			handleGatewayRequest(
				deps,
				new Request(`https://gateway.internal${path}`, {
					method,
					headers: { authorization: "Bearer sk-sl_good" },
					body: method === "POST" ? "{}" : undefined,
				}),
			);

		await call("POST", "/api/subgraphs");
		expect(deployed).toEqual(["acct_1"]);

		await call("GET", "/api/subgraphs");
		await call("POST", "/api/subgraphs/bundle");
		status = 400;
		await call("POST", "/api/subgraphs");
		expect(deployed).toEqual(["acct_1"]);
	});

	test("running tenant: a subgraph read is forwarded with the path and query intact", async () => {
		let forwarded: { url: string; auth: string | null } | undefined;
		const deps = baseDeps({
			fetchImpl: async (input, init) => {
				forwarded = {
					url: String(input),
					auth: new Headers(init?.headers).get("authorization"),
				};
				return new Response("{}", { status: 200 });
			},
		});
		const res = await handleGatewayRequest(
			deps,
			new Request("https://gateway.internal/v1/subgraphs/s/t?limit=5", {
				headers: { authorization: "Bearer sk-sl_good" },
			}),
		);
		expect(res.status).toBe(200);
		expect(forwarded?.url).toBe(
			"http://127.0.0.1:20001/v1/subgraphs/s/t?limit=5",
		);
		expect(forwarded?.auth).toBe("Bearer tenant-instance-token");
	});

	test("tenant mid-provisioning → 503 + Retry-After, and asks the provisioner to retry a leftover row (it ignores one already in flight)", async () => {
		let provisionCalls = 0;
		const deps = baseDeps({
			resolveTenant: async () => "provisioning",
			startProvisioning: () => {
				provisionCalls++;
			},
		});
		const res = await handleGatewayRequest(
			deps,
			req({ auth: "Bearer sk-sl_good" }),
		);
		expect(res.status).toBe(503);
		expect(res.headers.get("Retry-After")).toBe("30");
		expect(provisionCalls).toBe(1);
	});

	test("stopped tenant + creditsOk (topped up) → 503 starting, kicks a background start (review fix 3b)", async () => {
		let startCalls = 0;
		const deps = baseDeps({
			resolveTenant: async () => "stopped",
			startTenant: () => {
				startCalls++;
			},
		});
		const res = await handleGatewayRequest(
			deps,
			req({ auth: "Bearer sk-sl_good" }),
		);
		expect(res.status).toBe(503);
		expect(res.headers.get("Retry-After")).toBe("30");
		expect((await res.json()) as { error: string }).toEqual(
			expect.objectContaining({ error: "starting" }),
		);
		expect(startCalls).toBe(1);
	});

	describe("idle-stopped stack", () => {
		function idleDeps(record: unknown[] = []) {
			const calls = { start: 0 };
			const deps = baseDeps({
				resolveTenant: async () => "stopped",
				stopReason: async () => "idle",
				startTenant: () => {
					calls.start++;
				},
				recordFailure: (r) => record.push(r),
			});
			return { deps, calls };
		}

		test("a webhooks read answers 503 asleep, starts nothing and records no failure", async () => {
			const recorded: unknown[] = [];
			const { deps, calls } = idleDeps(recorded);
			const res = await handleGatewayRequest(
				deps,
				req({ auth: "Bearer sk-sl_good" }),
			);
			expect(res.status).toBe(503);
			expect(res.headers.get("Retry-After")).toBeNull();
			expect(((await res.json()) as { error: string }).error).toBe("asleep");
			expect(calls.start).toBe(0);
			expect(recorded).toHaveLength(0);
		});

		test("the asleep body names how to start the stack, and keeps the error the dashboard matches on", async () => {
			const { deps } = idleDeps();
			const res = await handleGatewayRequest(
				deps,
				req({ auth: "Bearer sk-sl_good" }),
			);
			expect(res.headers.get("X-Stack-State")).toBe("stopped");
			const body = (await res.json()) as {
				error: string;
				code: string;
				stack_state: string;
				message: string;
			};
			expect(body.error).toBe("asleep");
			expect(body.code).toBe("STACK_ASLEEP");
			expect(body.stack_state).toBe("stopped");
			expect(body.message).toContain("wake=1");
			expect(body.message).toContain("any write");
		});

		test("a subgraphs list read answers empty with X-Stack-State: stopped, since idle means no subgraphs", async () => {
			for (const path of ["/api/subgraphs", "/v1/subgraphs"]) {
				const { deps, calls } = idleDeps();
				const res = await handleGatewayRequest(
					deps,
					req({ auth: "Bearer sk-sl_good", path }),
				);
				expect(res.status, path).toBe(200);
				expect(res.headers.get("X-Stack-State"), path).toBe("stopped");
				expect(await res.json(), path).toEqual({ data: [] });
				expect(calls.start, path).toBe(0);
			}
		});

		test("a subgraph detail or table read on an idle-stopped stack returns 503 STACK_ASLEEP and X-Stack-State: stopped", async () => {
			for (const path of [
				"/v1/subgraphs/foo/transfers",
				"/api/subgraphs/foo",
			]) {
				const recorded: unknown[] = [];
				const { deps, calls } = idleDeps(recorded);
				const res = await handleGatewayRequest(
					deps,
					req({ auth: "Bearer sk-sl_good", path }),
				);
				expect(res.status, path).toBe(503);
				expect(res.headers.get("X-Stack-State"), path).toBe("stopped");
				const body = (await res.json()) as {
					error: string;
					code: string;
					stack_state: string;
					message: string;
				};
				expect(body.error, path).toBe("asleep");
				expect(body.code, path).toBe("STACK_ASLEEP");
				expect(body.stack_state, path).toBe("stopped");
				expect(calls.start, path).toBe(0);
				expect(recorded, path).toHaveLength(0);
			}
		});

		test("never-provisioned account reads return emptyRead (200 [] / 404), never STACK_ASLEEP", async () => {
			const deps = baseDeps({ resolveTenant: async () => undefined });
			const listRes = await handleGatewayRequest(
				deps,
				req({ auth: "Bearer sk-sl_good", path: "/v1/subgraphs" }),
			);
			expect(listRes.status).toBe(200);
			expect(listRes.headers.get("X-Stack-State")).toBeNull();
			expect(await listRes.json()).toEqual({ data: [] });

			for (const path of [
				"/v1/subgraphs/foo/transfers",
				"/api/subgraphs/foo",
			]) {
				const res = await handleGatewayRequest(
					deps,
					req({ auth: "Bearer sk-sl_good", path }),
				);
				expect(res.status, path).toBe(404);
				expect(res.headers.get("X-Stack-State"), path).toBeNull();
				const body = (await res.json()) as { error: string; code?: string };
				expect(body.error, path).toBe("Subgraph not found");
				expect(body.code, path).not.toBe("STACK_ASLEEP");
			}
		});

		test("a read with ?wake starts it", async () => {
			const { deps, calls } = idleDeps();
			const res = await handleGatewayRequest(
				deps,
				req({ auth: "Bearer sk-sl_good", path: "/api/webhooks?wake=1" }),
			);
			expect(res.status).toBe(503);
			expect(((await res.json()) as { error: string }).error).toBe("starting");
			expect(calls.start).toBe(1);
		});

		test("a write starts it", async () => {
			const { deps, calls } = idleDeps();
			await handleGatewayRequest(
				deps,
				req({
					auth: "Bearer sk-sl_good",
					method: "POST",
					path: "/api/webhooks/wh_1/resume",
				}),
			);
			expect(calls.start).toBe(1);
		});
	});

	test("stopped tenant never reaches here with creditsOk:false — that 402s earlier from introspect", async () => {
		// Documents the invariant handleGatewayRequest relies on: by the time
		// state === "stopped" is checked, introspected.creditsOk is already
		// true (the creditsOk:false branch returns 402 before resolveTenant is
		// even called — see the "credits_ok:false" test above).
		let startCalls = 0;
		const deps = baseDeps({
			introspect: new IntrospectClient({
				appServerUrl: "https://api.secondlayer.tools",
				workloadHostKey: "wh-key",
				fetchImpl: async () =>
					new Response(
						JSON.stringify({ account_id: "acct_1", credits_ok: false }),
						{ status: 200, headers: { "content-type": "application/json" } },
					),
			}),
			resolveTenant: async () => "stopped",
			startTenant: () => {
				startCalls++;
			},
		});
		const res = await handleGatewayRequest(
			deps,
			req({ auth: "Bearer sk-sl_good" }),
		);
		expect(res.status).toBe(402);
		expect(startCalls).toBe(0);
	});

	test("destroyed tenant → 401 invalid_api_key", async () => {
		const deps = baseDeps({ resolveTenant: async () => "destroyed" });
		const res = await handleGatewayRequest(
			deps,
			req({ auth: "Bearer sk-sl_good" }),
		);
		expect(res.status).toBe(401);
	});

	test("destroyed tenant answers 401 on a write even with no credits, and never provisions or starts", async () => {
		let provisions = 0;
		let starts = 0;
		const deps = baseDeps({
			resolveTenant: async () => "destroyed",
			introspect: new IntrospectClient({
				appServerUrl: "https://api.secondlayer.tools",
				workloadHostKey: "wh-key",
				fetchImpl: async () =>
					Response.json({ account_id: "acct_1", credits_ok: false }),
			}),
			startProvisioning: () => {
				provisions++;
			},
			startTenant: () => {
				starts++;
			},
		});
		const res = await handleGatewayRequest(
			deps,
			req({ method: "POST", auth: "Bearer sk-sl_good" }),
		);
		expect(res.status).toBe(401);
		expect(provisions).toBe(0);
		expect(starts).toBe(0);
	});

	test("running tenant: forwards with the stack's own INSTANCE_TOKEN, never the customer key", async () => {
		const seen: { auth: string | null; url: string } = { auth: null, url: "" };
		const deps = baseDeps({
			fetchImpl: async (url, init) => {
				seen.url = String(url);
				seen.auth = (init?.headers as Headers).get("authorization");
				return new Response("upstream-body", { status: 200 });
			},
		});
		const res = await handleGatewayRequest(
			deps,
			req({
				auth: "Bearer sk-sl_customer_key",
				path: "/api/webhooks?limit=10",
			}),
		);
		expect(res.status).toBe(200);
		expect(await res.text()).toBe("upstream-body");
		expect(seen.auth).toBe("Bearer tenant-instance-token");
		expect(seen.url).toBe("http://127.0.0.1:20001/api/webhooks?limit=10");
	});

	test("rate limited → 429 with Retry-After, upstream never called", async () => {
		let upstreamCalled = false;
		const deps = baseDeps({
			rateLimit: () => ({ allowed: false, retryAfterSeconds: 12 }),
			fetchImpl: async () => {
				upstreamCalled = true;
				return new Response("ok");
			},
		});
		const res = await handleGatewayRequest(
			deps,
			req({ auth: "Bearer sk-sl_good" }),
		);
		expect(res.status).toBe(429);
		expect(res.headers.get("Retry-After")).toBe("12");
		expect(upstreamCalled).toBe(false);
	});

	test("upstream network failure → 502, not a crash", async () => {
		const deps = baseDeps({
			fetchImpl: async () => {
				throw new Error("ECONNREFUSED");
			},
		});
		const res = await handleGatewayRequest(
			deps,
			req({ auth: "Bearer sk-sl_good" }),
		);
		expect(res.status).toBe(502);
	});

	test("a read retries through a stack swap and succeeds", async () => {
		let calls = 0;
		const deps = baseDeps({
			fetchImpl: async () => {
				calls++;
				if (calls <= 2) throw new Error("ECONNREFUSED");
				return new Response("ok", { status: 200 });
			},
		});
		const res = await handleGatewayRequest(
			deps,
			req({ auth: "Bearer sk-sl_good" }),
		);
		expect(res.status).toBe(200);
		expect(calls).toBe(3);
	});

	test("a write is never retried", async () => {
		let calls = 0;
		const deps = baseDeps({
			fetchImpl: async () => {
				calls++;
				throw new Error("ECONNREFUSED");
			},
		});
		const res = await handleGatewayRequest(
			deps,
			req({ method: "POST", auth: "Bearer sk-sl_good" }),
		);
		expect(res.status).toBe(502);
		expect(calls).toBe(1);
	});

	test("a read gives up with 502 after the retry budget", async () => {
		let slept = 0;
		const deps = baseDeps({
			fetchImpl: async () => {
				throw new Error("ECONNREFUSED");
			},
			sleep: async (ms) => {
				slept += ms;
			},
		});
		const res = await handleGatewayRequest(
			deps,
			req({ auth: "Bearer sk-sl_good" }),
		);
		expect(res.status).toBe(502);
		expect(slept).toBeGreaterThanOrEqual(10_000);
	});
});

type EnvelopeBody = {
	error: string;
	hint?: string;
	top_up_url?: string;
	code: string;
	request_id: string;
	feedback: { url: string };
};

describe("error envelope", () => {
	const GOOD = "Bearer sk-sl_good";

	function gw(overrides: Partial<GatewayDeps> = {}): {
		deps: GatewayDeps;
		rows: FailedRequestRecord[];
	} {
		const rows: FailedRequestRecord[] = [];
		return {
			rows,
			deps: baseDeps({ recordFailure: (r) => rows.push(r), ...overrides }),
		};
	}

	function call(
		deps: GatewayDeps,
		opts: { path?: string; headers?: Record<string, string> } = {},
	) {
		return handleGatewayRequest(
			deps,
			new Request(
				`https://gateway.internal${opts.path ?? "/v1/subgraphs/s/t"}`,
				{ headers: { authorization: GOOD, ...opts.headers } },
			),
		);
	}

	function jsonRes(body: unknown, status: number): Response {
		return new Response(JSON.stringify(body), {
			status,
			headers: { "content-type": "application/json" },
		});
	}

	test("missing bearer: enveloped, header matches body, not recorded", async () => {
		const { deps, rows } = gw();
		const res = await handleGatewayRequest(deps, req());
		const body = (await res.json()) as EnvelopeBody;
		expect(res.status).toBe(401);
		expect(body.error).toBe("missing_api_key");
		expect(body.hint).toBeString();
		expect(body.code).toBe(DEFAULT_CODE_BY_STATUS[401]);
		expect(body.request_id).toBe(res.headers.get("x-request-id") as string);
		expect(body.feedback.url).toBe("/v1/feedback");
		expect(rows).toHaveLength(0);
	});

	test("402 is enveloped and recorded", async () => {
		const { deps, rows } = gw({
			introspect: new IntrospectClient({
				appServerUrl: "https://api.secondlayer.tools",
				workloadHostKey: "wh-key",
				fetchImpl: async () =>
					jsonRes({ account_id: "acct_1", credits_ok: false }, 200),
			}),
		});
		const res = await call(deps);
		const body = (await res.json()) as EnvelopeBody;
		expect(res.status).toBe(402);
		expect(body.top_up_url).toBeString();
		expect(body.code).toBe(DEFAULT_CODE_BY_STATUS[402]);
		expect(rows).toHaveLength(1);
		expect(rows[0]?.account_id).toBe("acct_1");
		expect(rows[0]?.code).toBe(DEFAULT_CODE_BY_STATUS[402]);
	});

	test("429 is enveloped, keeps Retry-After, not recorded", async () => {
		const { deps, rows } = gw({
			rateLimit: () => ({ allowed: false, retryAfterSeconds: 7 }),
		});
		const res = await call(deps);
		const body = (await res.json()) as EnvelopeBody;
		expect(res.status).toBe(429);
		expect(res.headers.get("retry-after")).toBe("7");
		expect(body.request_id).toBe(res.headers.get("x-request-id") as string);
		expect(rows).toHaveLength(0);
	});

	test("upstream JSON error keeps its code, feedback pointer is replaced, row recorded", async () => {
		const { deps, rows } = gw({
			fetchImpl: async () =>
				jsonRes(
					{
						error: "Unknown column: foo",
						code: "INVALID_COLUMN",
						feedback: { url: "https://github.com/x/y/issues/new" },
					},
					400,
				),
		});
		const res = await call(deps, {
			path: "/v1/subgraphs/s/t?where=foo&api_key=secret",
		});
		const body = (await res.json()) as EnvelopeBody;
		expect(body.code).toBe("INVALID_COLUMN");
		expect(body.feedback.url).toBe("/v1/feedback");
		expect(rows).toHaveLength(1);
		expect(rows[0]).toMatchObject({
			request_id: body.request_id,
			code: "INVALID_COLUMN",
			path: "/v1/subgraphs/s/t",
			status: 400,
			method: "GET",
			query: { where: "foo" },
			message: "Unknown column: foo",
		});
	});

	test("long upstream message is truncated to 200 in the record", async () => {
		const { deps, rows } = gw({
			fetchImpl: async () => jsonRes({ error: "e".repeat(500) }, 400),
		});
		await call(deps);
		expect(rows[0]?.message).toHaveLength(200);
	});

	test("request id is forwarded upstream and matches the response", async () => {
		let seen: string | null = null;
		const { deps } = gw({
			fetchImpl: async (_url, init) => {
				seen = new Headers(init?.headers).get("x-request-id");
				return new Response("ok", { status: 200 });
			},
		});
		const res = await call(deps);
		expect(seen as string | null).toBe(res.headers.get("x-request-id"));
		expect(seen as string | null).toStartWith("req_");
	});

	test("a valid incoming request id is reused end to end; an invalid one is replaced", async () => {
		let seen: string | null = null;
		const { deps } = gw({
			fetchImpl: async (_url, init) => {
				seen = new Headers(init?.headers).get("x-request-id");
				return new Response("ok", { status: 200 });
			},
		});
		const kept = await call(deps, {
			headers: { "x-request-id": "agent-turn-123" },
		});
		expect(kept.headers.get("x-request-id")).toBe("agent-turn-123");
		expect(seen as string | null).toBe("agent-turn-123");
		const replaced = await call(deps, { headers: { "x-request-id": "<x>" } });
		expect(replaced.headers.get("x-request-id")).toStartWith("req_");
	});

	test("success bodies are untouched and carry the request id", async () => {
		const raw = '{"data":[1,2,3],"error":null}';
		const { deps, rows } = gw({
			fetchImpl: async () =>
				new Response(raw, {
					status: 200,
					headers: { "content-type": "application/json" },
				}),
		});
		const res = await call(deps);
		expect(await res.text()).toBe(raw);
		expect(res.headers.get("x-request-id")).toStartWith("req_");
		expect(rows).toHaveLength(0);
	});

	test("non-JSON upstream error passes through and is recorded with defaults", async () => {
		const { deps, rows } = gw({
			fetchImpl: async () =>
				new Response("boom", {
					status: 500,
					headers: { "content-type": "text/plain" },
				}),
		});
		const res = await call(deps);
		expect(await res.text()).toBe("boom");
		expect(res.headers.get("x-request-id")).toStartWith("req_");
		expect(rows[0]).toMatchObject({
			code: DEFAULT_CODE_BY_STATUS[500],
			message: "",
		});
	});

	test("upstream failure is a recorded, enveloped 502", async () => {
		const { deps, rows } = gw({
			fetchImpl: async () => {
				throw new Error("refused");
			},
		});
		const res = await call(deps);
		const body = (await res.json()) as EnvelopeBody;
		expect(res.status).toBe(502);
		expect(body.error).toBe("upstream_unavailable");
		expect(body.feedback.url).toBe("/v1/feedback");
		expect(rows).toHaveLength(1);
		expect(rows[0]?.status).toBe(502);
	});

	test("a throwing recorder does not change the response", async () => {
		const { deps } = gw({
			fetchImpl: async () => jsonRes({ error: "bad" }, 400),
			recordFailure: () => {
				throw new Error("recorder down");
			},
		});
		const res = await call(deps);
		expect(res.status).toBe(400);
		expect(((await res.json()) as { error: string }).error).toBe("bad");
	});

	test("x-sl-origin is recorded only when known", async () => {
		const { deps, rows } = gw({
			fetchImpl: async () => jsonRes({ error: "bad" }, 400),
		});
		await call(deps, { headers: { "x-sl-origin": "MCP" } });
		await call(deps, { headers: { "x-sl-origin": "evil" } });
		expect(rows.map((r) => r.origin)).toEqual(["mcp", null]);
	});
});

describe("testnet webhook path", () => {
	const STACK = "testnet-stack-account";
	const introspectAs = (creditsOk: boolean, accountId = "acct_1") =>
		new IntrospectClient({
			appServerUrl: "https://api.secondlayer.tools",
			workloadHostKey: "wh-key",
			fetchImpl: async () =>
				new Response(
					JSON.stringify({ account_id: accountId, credits_ok: creditsOk }),
					{ status: 200, headers: { "content-type": "application/json" } },
				),
		});

	function setup(overrides: Partial<GatewayDeps> = {}) {
		const forwarded: { url: string; headers: Headers }[] = [];
		const upstreamFor: string[] = [];
		const resolved: string[] = [];
		const deps = baseDeps({
			testnetAccountId: STACK,
			resolveTenant: async (id) => {
				resolved.push(id);
				return "running";
			},
			tenantUpstream: async (id) => {
				upstreamFor.push(id);
				return {
					baseUrl:
						id === STACK ? "http://127.0.0.1:29999" : "http://127.0.0.1:20001",
					instanceToken: id === STACK ? "stack-token" : "tenant-instance-token",
				};
			},
			fetchImpl: async (input, init) => {
				forwarded.push({
					url: String(input),
					headers: new Headers(init?.headers),
				});
				return new Response("ok", { status: 200 });
			},
			...overrides,
		});
		return { deps, forwarded, upstreamFor, resolved };
	}

	const get = (
		deps: GatewayDeps,
		path: string,
		extra: { method?: string; headers?: Record<string, string> } = {},
	) =>
		handleGatewayRequest(
			deps,
			new Request(`https://gateway.internal${path}`, {
				method: extra.method ?? "GET",
				headers: { authorization: "Bearer sk-sl_x", ...extra.headers },
			}),
		);

	test("a no-credit account can create on the testnet path", async () => {
		const { deps, forwarded } = setup({ introspect: introspectAs(false) });
		const res = await get(deps, "/testnet/api/webhooks", { method: "POST" });
		expect(res.status).toBe(200);
		expect(forwarded).toHaveLength(1);
	});

	test("the forwarded path has no /testnet prefix and keeps the query", async () => {
		const { deps, forwarded } = setup();
		await get(deps, "/testnet/api/webhooks/wh_1/deliveries?from=1");
		expect(forwarded[0]?.url).toBe(
			"http://127.0.0.1:29999/api/webhooks/wh_1/deliveries?from=1",
		);
	});

	test("the forwarded header is the introspected account, ignoring a spoofed one", async () => {
		const { deps, forwarded } = setup();
		await get(deps, "/testnet/api/webhooks", {
			headers: { "x-secondlayer-account-id": "someone-else" },
		});
		expect(forwarded[0]?.headers.get("x-secondlayer-account-id")).toBe(
			"acct_1",
		);
	});

	test("the upstream is the shared stack's, with the stack's token", async () => {
		const { deps, forwarded, upstreamFor, resolved } = setup();
		await get(deps, "/testnet/api/webhooks");
		expect(upstreamFor).toEqual([STACK]);
		expect(resolved).toEqual([STACK]);
		expect(forwarded[0]?.headers.get("authorization")).toBe(
			"Bearer stack-token",
		);
	});

	test("an invalid key gets 401", async () => {
		const { deps, forwarded } = setup({
			introspect: new IntrospectClient({
				appServerUrl: "https://api.secondlayer.tools",
				workloadHostKey: "wh-key",
				fetchImpl: async () => new Response("{}", { status: 401 }),
			}),
		});
		const res = await get(deps, "/testnet/api/webhooks");
		expect(res.status).toBe(401);
		expect(forwarded).toHaveLength(0);
	});

	test.each([
		"/testnet/api/subgraphs",
		"/testnet/v1/index/blocks",
		"/testnet/api/webhooks-extra",
		"/testnet/",
	])("%s is 404 here", async (path) => {
		const { deps, forwarded } = setup();
		const res = await get(deps, path);
		expect(res.status).toBe(404);
		expect(forwarded).toHaveLength(0);
	});

	test("an unset testnetAccountId makes the testnet webhook path 404", async () => {
		const { deps, forwarded } = setup({ testnetAccountId: undefined });
		const res = await get(deps, "/testnet/api/webhooks");
		expect(res.status).toBe(404);
		expect(forwarded).toHaveLength(0);
	});

	test("a no-credit account on /api/webhooks still gets the same 402", async () => {
		const { deps, forwarded } = setup({ introspect: introspectAs(false) });
		const res = await get(deps, "/api/webhooks", { method: "POST" });
		expect(res.status).toBe(402);
		expect(forwarded).toHaveLength(0);
	});

	test("a mainnet request's spoofed account header is removed", async () => {
		const { deps, forwarded, upstreamFor } = setup();
		await get(deps, "/api/webhooks", {
			headers: { "x-secondlayer-account-id": "someone-else" },
		});
		expect(upstreamFor).toEqual(["acct_1"]);
		expect(forwarded[0]?.headers.has("x-secondlayer-account-id")).toBe(false);
	});

	test("a testnet read before the stack exists provisions it and 503s, never an empty list", async () => {
		const provisioned: string[] = [];
		const { deps } = setup({
			resolveTenant: async () => undefined,
			startProvisioning: (id) => provisioned.push(id),
		});
		const res = await get(deps, "/testnet/api/webhooks");
		expect(res.status).toBe(503);
		expect(provisioned).toEqual([STACK]);
	});

	test("a stopped stack answers 503 starting and starts the stack, not the customer's", async () => {
		const started: string[] = [];
		const { deps } = setup({
			resolveTenant: async () => "stopped",
			stopReason: async () => "idle",
			startTenant: (id) => started.push(id),
		});
		const res = await get(deps, "/testnet/api/webhooks");
		expect(res.status).toBe(503);
		expect(((await res.json()) as { error: string }).error).toBe("starting");
		expect(started).toEqual([STACK]);
	});

	test("the rate limit is per customer account", async () => {
		const seen: string[] = [];
		const { deps } = setup({
			rateLimit: (accountId) => {
				seen.push(accountId);
				return { allowed: true };
			},
		});
		await get(deps, "/testnet/api/webhooks");
		expect(seen).toEqual(["acct_1"]);
	});

	test("a failed testnet request is recorded against the customer's account", async () => {
		const rows: FailedRequestRecord[] = [];
		const { deps } = setup({
			recordFailure: (row) => rows.push(row),
			fetchImpl: async () =>
				new Response(JSON.stringify({ error: "bad" }), {
					status: 400,
					headers: { "content-type": "application/json" },
				}),
		});
		await get(deps, "/testnet/api/webhooks", { method: "POST" });
		expect(rows.map((r) => r.account_id)).toEqual(["acct_1"]);
	});
});

describe("mainnet shared webhook stack", () => {
	const STACK = "mainnet-webhook-stack";
	const introspectAs = (body: Record<string, unknown>) =>
		new IntrospectClient({
			appServerUrl: "https://api.secondlayer.tools",
			workloadHostKey: "wh-key",
			fetchImpl: async () =>
				new Response(
					JSON.stringify({ account_id: "acct_1", credits_ok: true, ...body }),
					{ status: 200, headers: { "content-type": "application/json" } },
				),
		});

	function setup(overrides: Partial<GatewayDeps> = {}) {
		const forwarded: { url: string; method: string; headers: Headers }[] = [];
		const upstreamFor: string[] = [];
		const provisioned: string[] = [];
		const started: string[] = [];
		const deps = baseDeps({
			mainnetWebhookAccountId: STACK,
			resolveTenant: async (id) => (id === STACK ? "running" : undefined),
			startProvisioning: (id) => provisioned.push(id),
			startTenant: (id) => started.push(id),
			tenantUpstream: async (id) => {
				upstreamFor.push(id);
				return {
					baseUrl:
						id === STACK ? "http://127.0.0.1:29998" : "http://127.0.0.1:20001",
					instanceToken: id === STACK ? "stack-token" : "tenant-token",
				};
			},
			fetchImpl: async (input, init) => {
				forwarded.push({
					url: String(input),
					method: init?.method ?? "GET",
					headers: new Headers(init?.headers),
				});
				return Response.json({ data: [] });
			},
			...overrides,
		});
		return { deps, forwarded, upstreamFor, provisioned, started };
	}

	const call = (
		deps: GatewayDeps,
		path: string,
		extra: { method?: string; headers?: Record<string, string> } = {},
	) =>
		handleGatewayRequest(
			deps,
			new Request(`https://gateway.internal${path}`, {
				method: extra.method ?? "GET",
				headers: { authorization: "Bearer sk-sl_x", ...extra.headers },
			}),
		);

	test("every webhooks request goes to the shared stack with its token", async () => {
		const { deps, forwarded, upstreamFor } = setup();
		await call(deps, "/api/webhooks/wh_1/deliveries?limit=5");
		await call(deps, "/api/webhooks", { method: "POST" });
		expect(upstreamFor).toEqual([STACK, STACK]);
		expect(forwarded.map((f) => f.url)).toEqual([
			"http://127.0.0.1:29998/api/webhooks/wh_1/deliveries?limit=5",
			"http://127.0.0.1:29998/api/webhooks",
		]);
		expect(forwarded[0]?.headers.get("authorization")).toBe(
			"Bearer stack-token",
		);
	});

	test("the account and tier headers come from the key, never the caller", async () => {
		const { deps, forwarded } = setup({
			introspect: introspectAs({ account_tier: "production" }),
		});
		await call(deps, "/api/webhooks", {
			headers: {
				"x-secondlayer-account-id": "someone-else",
				"x-secondlayer-account-tier": "production_xl",
			},
		});
		expect(forwarded[0]?.headers.get("x-secondlayer-account-id")).toBe(
			"acct_1",
		);
		expect(forwarded[0]?.headers.get("x-secondlayer-account-tier")).toBe(
			"production",
		);
	});

	test("the plan header comes from the key on the shared stack, never the caller", async () => {
		const { deps, forwarded } = setup({
			introspect: introspectAs({ plan: "build" }),
		});
		await call(deps, "/api/webhooks", {
			method: "POST",
			headers: { "x-secondlayer-account-plan": "contract_state" },
		});
		expect(forwarded[0]?.headers.get(ACCOUNT_PLAN_HEADER)).toBe("build");
	});

	test("an api that sends no plan forwards the build plan", async () => {
		const { deps, forwarded } = setup();
		await call(deps, "/api/webhooks", { method: "POST" });
		expect(forwarded[0]?.headers.get(ACCOUNT_PLAN_HEADER)).toBe("build");
	});

	test("a customer's own stack receives the plan from the key, not the caller", async () => {
		const { deps, forwarded } = setup({
			resolveTenant: async () => "running",
			introspect: introspectAs({ plan: "production" }),
		});
		await call(deps, "/api/subgraphs", {
			method: "POST",
			headers: { "x-secondlayer-account-plan": "contract_state" },
		});
		expect(forwarded[0]?.headers.get(ACCOUNT_PLAN_HEADER)).toBe("production");
	});

	test("subgraph requests stay on the customer's own stack without scope headers", async () => {
		const { deps, forwarded, upstreamFor } = setup({
			resolveTenant: async () => "running",
		});
		await call(deps, "/api/subgraphs", {
			headers: {
				"x-secondlayer-account-id": "someone-else",
				"x-secondlayer-account-tier": "production",
			},
		});
		expect(upstreamFor).toEqual(["acct_1"]);
		expect(forwarded[0]?.headers.has("x-secondlayer-account-id")).toBe(false);
		expect(forwarded[0]?.headers.has("x-secondlayer-account-tier")).toBe(false);
	});

	test("an account with no stack reads its real, empty list and provisions nothing", async () => {
		const { deps, forwarded, provisioned } = setup();
		const res = await call(deps, "/api/webhooks");
		expect(res.status).toBe(200);
		expect(forwarded).toHaveLength(1);
		expect(provisioned).toEqual([]);
	});

	test("a webhook write never provisions the customer's own stack", async () => {
		const { deps, provisioned } = setup();
		const res = await call(deps, "/api/webhooks", { method: "POST" });
		expect(res.status).toBe(200);
		expect(provisioned).toEqual([]);
	});

	test.each([
		[{ credits_ok: false }, "insufficient_credits"],
		[{ credits_ok: false, credits_stop_reason: "cap" }, "spend_cap_reached"],
		[
			{ credits_ok: false, credits_stop_reason: "key_cap" },
			"key_spend_cap_reached",
		],
	])("the customer's credit gate still applies: %o", async (body, error) => {
		const { deps, forwarded } = setup({ introspect: introspectAs(body) });
		const res = await call(deps, "/api/webhooks", { method: "POST" });
		expect(res.status).toBe(402);
		expect(((await res.json()) as { error: string }).error).toBe(error);
		expect(forwarded).toHaveLength(0);
	});

	test("a read-scoped key lists but cannot write", async () => {
		const { deps, forwarded } = setup({
			introspect: introspectAs({ scopes: ["read"] }),
		});
		expect((await call(deps, "/api/webhooks")).status).toBe(200);
		const res = await call(deps, "/api/webhooks", { method: "POST" });
		expect(res.status).toBe(403);
		expect(((await res.json()) as { error: string }).error).toBe(
			"key_scope_denied",
		);
		expect(forwarded).toHaveLength(1);
	});

	test("an MCP read-only credential lists webhooks on the shared stack but cannot write", async () => {
		const { deps, forwarded } = setup({
			introspect: introspectAs({ read_only: true }),
		});
		const list = await call(deps, "/api/webhooks", {
			headers: { "x-secondlayer-mcp-proof": "proof" },
		});
		expect(list.status).toBe(200);
		expect(forwarded[0]?.headers.get("x-secondlayer-account-id")).toBe(
			"acct_1",
		);
		expect(forwarded[0]?.headers.has("x-secondlayer-mcp-proof")).toBe(false);
		for (const method of ["POST", "PATCH", "DELETE"]) {
			const res = await call(deps, "/api/webhooks/wh_1", {
				method,
				headers: { "x-secondlayer-mcp-proof": "proof" },
			});
			expect(res.status).toBe(403);
			expect(((await res.json()) as { error: string }).error).toBe(
				"read_only_credential",
			);
		}
		expect(forwarded).toHaveLength(1);
	});

	test("a stopped shared stack is started, never answered as asleep", async () => {
		const { deps, started } = setup({
			resolveTenant: async () => "stopped",
			stopReason: async () => "idle",
		});
		const res = await call(deps, "/api/webhooks");
		expect(res.status).toBe(503);
		expect(((await res.json()) as { error: string }).error).toBe("starting");
		expect(started).toEqual([STACK]);
	});

	test("unset, webhooks stay on each account's own stack exactly as before", async () => {
		const { deps, forwarded, upstreamFor, provisioned } = setup({
			mainnetWebhookAccountId: undefined,
			resolveTenant: async () => "running",
		});
		await call(deps, "/api/webhooks", {
			headers: { "x-secondlayer-account-id": "someone-else" },
		});
		expect(upstreamFor).toEqual(["acct_1"]);
		expect(forwarded[0]?.headers.has("x-secondlayer-account-id")).toBe(false);
		expect(forwarded[0]?.headers.has("x-secondlayer-account-tier")).toBe(false);

		const fresh = setup({ mainnetWebhookAccountId: undefined });
		const read = await call(fresh.deps, "/api/webhooks");
		expect(await read.json()).toEqual({ data: [] });
		expect(fresh.forwarded).toHaveLength(0);
		await call(fresh.deps, "/api/webhooks", { method: "POST" });
		expect(fresh.provisioned).toEqual(["acct_1"]);
		expect(provisioned).toEqual([]);
	});
});

describe("subgraph read counting", () => {
	const ACCOUNT = crypto.randomUUID();
	const KEY_ID = crypto.randomUUID();

	type Counted = { accountId: string; apiKeyId: string | null; n: number };

	function introspectWith(apiKeyId: string | null, meterReads?: boolean) {
		return new IntrospectClient({
			appServerUrl: "https://api.secondlayer.tools",
			workloadHostKey: "wh-key",
			fetchImpl: async () =>
				new Response(
					JSON.stringify({
						account_id: ACCOUNT,
						credits_ok: true,
						api_key_id: apiKeyId,
						...(meterReads === undefined ? {} : { meter_reads: meterReads }),
					}),
					{ status: 200, headers: { "content-type": "application/json" } },
				),
		});
	}

	function setup(overrides: Partial<GatewayDeps> = {}, apiKeyId = KEY_ID) {
		const counted: Counted[] = [];
		const deps = baseDeps({
			introspect: introspectWith(apiKeyId),
			countRead: (accountId, key, n) =>
				counted.push({ accountId, apiKeyId: key, n }),
			...overrides,
		});
		return { deps, counted };
	}

	const total = (counted: Counted[]) =>
		counted.reduce((sum, c) => sum + c.n, 0);

	function get(deps: GatewayDeps, path: string) {
		return handleGatewayRequest(deps, req({ path, auth: "Bearer sk-sl_key" }));
	}

	test("a successful table read with an account key counts one read", async () => {
		const { deps, counted } = setup();
		const res = await get(deps, "/v1/subgraphs/swaps/trades?limit=10");
		expect(res.status).toBe(200);
		expect(counted).toEqual([{ accountId: ACCOUNT, apiKeyId: KEY_ID, n: 1 }]);
	});

	test("a dashboard session read never counts", async () => {
		const { deps, counted } = setup({ introspect: introspectWith(null) });
		const res = await get(deps, "/v1/subgraphs/swaps/trades");
		expect(res.status).toBe(200);
		expect(counted).toEqual([]);
	});

	test("a CLI session read counts without a key id", async () => {
		const { deps, counted } = setup({
			introspect: introspectWith(null, true),
		});
		const res = await get(deps, "/v1/subgraphs/swaps/trades");
		expect(res.status).toBe(200);
		expect(counted).toEqual([{ accountId: ACCOUNT, apiKeyId: null, n: 1 }]);
	});

	test("an explicit non-metered dashboard session never counts", async () => {
		const { deps, counted } = setup({
			introspect: introspectWith(null, false),
		});
		await get(deps, "/v1/subgraphs/swaps/trades");
		expect(counted).toEqual([]);
	});

	test("a 404 from the stack never counts", async () => {
		const { deps, counted } = setup({
			fetchImpl: async () => new Response("nope", { status: 404 }),
		});
		const res = await get(deps, "/v1/subgraphs/swaps/trades");
		expect(res.status).toBe(404);
		expect(counted).toEqual([]);
	});

	test("a rate-limited read never counts", async () => {
		const { deps, counted } = setup({
			rateLimit: () => ({ allowed: false, retryAfterSeconds: 3 }),
		});
		const res = await get(deps, "/v1/subgraphs/swaps/trades");
		expect(res.status).toBe(429);
		expect(counted).toEqual([]);
	});

	test("metadata reads never count", async () => {
		const { deps, counted } = setup();
		for (const path of [
			"/v1/subgraphs",
			"/v1/subgraphs/swaps",
			"/v1/subgraphs/swaps/openapi.json",
			"/v1/subgraphs/swaps/schema.json",
			"/v1/subgraphs/swaps/docs.md",
			"/api/subgraphs/swaps/health",
		]) {
			const res = await get(deps, path);
			expect(res.status).toBe(200);
		}
		expect(counted).toEqual([]);
	});

	test("a recent-rows read counts one read", async () => {
		const { deps, counted } = setup();
		await get(deps, "/api/subgraphs/swaps/recent");
		expect(total(counted)).toBe(1);
	});

	test("a count failure never breaks the read", async () => {
		const { deps } = setup({
			countRead: () => {
				throw new Error("boom");
			},
		});
		const res = await get(deps, "/v1/subgraphs/swaps/trades");
		expect(res.status).toBe(200);
		expect(await res.text()).toBe("ok");
	});

	test("a stream counts each delivered batch and reaches the client byte for byte", async () => {
		const frame = (id: number) => `id: ${id}\ndata: {"_id":${id}}\n\n`;
		const ping = "event: ping\ndata: \n\n";
		// Two batches of two rows (a poll apart on the fake clock) with a heartbeat
		// between, the second row of the first batch split across two chunks.
		const second = frame(2);
		const pieces = [
			frame(1),
			second.slice(0, 5),
			second.slice(5),
			ping,
			frame(3),
			frame(4),
		];
		const upstreamText = pieces.join("");
		// Fake clock, read once per row: rows 1 and 2 at t=0, rows 3 and 4 a
		// poll later at t=1500, so two batches without any real waiting.
		const rowTimes = [0, 0, 1500, 1500];
		let rowsSeen = 0;
		const { deps, counted } = setup({
			now: () => rowTimes[rowsSeen++] ?? 1500,
			fetchImpl: async () =>
				new Response(
					new ReadableStream<Uint8Array>({
						start(controller) {
							const enc = new TextEncoder();
							for (const piece of pieces) {
								controller.enqueue(enc.encode(piece));
							}
							controller.close();
						},
					}),
					{ status: 200, headers: { "content-type": "text/event-stream" } },
				),
		});
		const res = await get(deps, "/v1/subgraphs/swaps/trades/stream");
		const clientText = await res.text();
		expect(clientText).toBe(upstreamText);
		expect(total(counted)).toBe(2);
	});
});

describe("upstream isolation", () => {
	function capturing(response: () => Response = () => new Response("ok")) {
		const forwarded: string[] = [];
		const deps = baseDeps({
			testnetAccountId: "testnet-stack-account",
			fetchImpl: async (input) => {
				forwarded.push(String(input));
				return response();
			},
		});
		return { deps, forwarded };
	}

	test("a protocol-relative path → 400 invalid_path, upstream never called", async () => {
		const { deps, forwarded } = capturing();
		const request = req({
			path: "//evil.example/api/webhooks",
			auth: "Bearer sk-sl_ok",
		});
		expect(new URL(request.url).pathname).toBe("//evil.example/api/webhooks");
		const res = await handleGatewayRequest(deps, request);
		expect(res.status).toBe(400);
		expect(((await res.json()) as { error: string }).error).toBe(
			"invalid_path",
		);
		expect(forwarded).toEqual([]);
	});

	test("a protocol-relative testnet path never reaches upstream", async () => {
		const { deps, forwarded } = capturing();
		const request = req({
			path: "/testnet//evil.example/api/webhooks",
			auth: "Bearer sk-sl_ok",
		});
		expect(new URL(request.url).pathname).toBe(
			"/testnet//evil.example/api/webhooks",
		);
		const res = await handleGatewayRequest(deps, request);
		expect(res.status).toBe(404);
		expect(forwarded).toEqual([]);
	});

	test("a normal path still forwards to the tenant origin", async () => {
		const { deps, forwarded } = capturing();
		const res = await handleGatewayRequest(
			deps,
			req({ path: "/api/webhooks", auth: "Bearer sk-sl_ok" }),
		);
		expect(res.status).toBe(200);
		expect(forwarded).toEqual(["http://127.0.0.1:20001/api/webhooks"]);
	});

	test("upstream Set-Cookie headers are stripped, other headers kept", async () => {
		const { deps } = capturing(() => {
			const headers = new Headers({
				"content-type": "application/json",
				"x-request-id": "agent-turn-123",
				"x-upstream-trace": "t-1",
				connection: "keep-alive",
				"keep-alive": "timeout=5",
				upgrade: "websocket",
				"proxy-authenticate": "Basic",
			});
			headers.append("set-cookie", "session=evil; Domain=.secondlayer.tools");
			headers.append("set-cookie", "other=evil; Domain=.secondlayer.tools");
			return new Response("{}", { status: 200, headers });
		});
		const res = await handleGatewayRequest(
			deps,
			new Request("https://gateway.internal/api/webhooks", {
				headers: {
					authorization: "Bearer sk-sl_ok",
					"x-request-id": "agent-turn-123",
				},
			}),
		);
		expect(res.status).toBe(200);
		expect(res.headers.get("set-cookie")).toBeNull();
		expect(res.headers.getSetCookie()).toEqual([]);
		expect(res.headers.get("connection")).toBeNull();
		expect(res.headers.get("keep-alive")).toBeNull();
		expect(res.headers.get("upgrade")).toBeNull();
		expect(res.headers.get("proxy-authenticate")).toBeNull();
		expect(res.headers.get("content-type")).toBe("application/json");
		expect(res.headers.get("x-request-id")).toBe("agent-turn-123");
		expect(res.headers.get("x-upstream-trace")).toBe("t-1");
	});
});

describe("scoped and capped account keys", () => {
	function introspectBody(body: Record<string, unknown>) {
		return new IntrospectClient({
			appServerUrl: "https://api.secondlayer.tools",
			workloadHostKey: "wh-key",
			fetchImpl: async () =>
				Response.json({ account_id: "acct_1", credits_ok: true, ...body }),
		});
	}

	function upstreamSpy() {
		const calls: string[] = [];
		return {
			calls,
			fetchImpl: async (url: string | URL | Request) => {
				calls.push(String(url));
				return new Response("ok");
			},
		};
	}

	test("a read-only key is refused on a webhook write before the stack is reached", async () => {
		const upstream = upstreamSpy();
		const deps = baseDeps({
			introspect: introspectBody({ scopes: ["read"] }),
			fetchImpl: upstream.fetchImpl,
		});
		const res = await handleGatewayRequest(
			deps,
			req({ method: "POST", auth: "Bearer sk-sl_ro" }),
		);
		expect(res.status).toBe(403);
		const body = (await res.json()) as { error: string };
		expect(body.error).toBe("key_scope_denied");
		expect(upstream.calls).toHaveLength(0);
	});

	test("a read-only key is refused on a subgraph deploy", async () => {
		const deps = baseDeps({ introspect: introspectBody({ scopes: ["read"] }) });
		const res = await handleGatewayRequest(
			deps,
			req({ method: "POST", path: "/api/subgraphs", auth: "Bearer sk-sl_ro" }),
		);
		expect(res.status).toBe(403);
	});

	test("a read-only key still reads", async () => {
		const upstream = upstreamSpy();
		const deps = baseDeps({
			introspect: introspectBody({ scopes: ["read"] }),
			fetchImpl: upstream.fetchImpl,
		});
		const res = await handleGatewayRequest(
			deps,
			req({ auth: "Bearer sk-sl_ro" }),
		);
		expect(res.status).toBe(200);
		expect(upstream.calls).toHaveLength(1);
	});

	test("a builder key writes", async () => {
		const deps = baseDeps({
			introspect: introspectBody({ scopes: ["read", "write"] }),
		});
		const res = await handleGatewayRequest(
			deps,
			req({ method: "POST", auth: "Bearer sk-sl_b" }),
		);
		expect(res.status).toBe(200);
	});

	test("an answer without scopes keeps full access", async () => {
		const deps = baseDeps();
		const res = await handleGatewayRequest(
			deps,
			req({ method: "POST", auth: "Bearer sk-sl_old" }),
		);
		expect(res.status).toBe(200);
	});

	test("a key past its own spend cap gets 402 key_spend_cap_reached", async () => {
		const upstream = upstreamSpy();
		const deps = baseDeps({
			introspect: introspectBody({
				credits_ok: false,
				credits_stop_reason: "key_cap",
			}),
			fetchImpl: upstream.fetchImpl,
		});
		const res = await handleGatewayRequest(
			deps,
			req({ auth: "Bearer sk-sl_capped" }),
		);
		expect(res.status).toBe(402);
		const body = (await res.json()) as { error: string; message: string };
		expect(body.error).toBe("key_spend_cap_reached");
		expect(body.message).toContain("/account/keys");
		expect(upstream.calls).toHaveLength(0);
	});
});

describe("subgraph-scoped keys and /v1/subgraphs CORS", () => {
	function introspectBody(body: Record<string, unknown>) {
		return new IntrospectClient({
			appServerUrl: "https://api.secondlayer.tools",
			workloadHostKey: "wh-key",
			fetchImpl: async () =>
				Response.json({ account_id: "acct_1", credits_ok: true, ...body }),
		});
	}

	function upstreamSpy() {
		const calls: string[] = [];
		return {
			calls,
			fetchImpl: async (url: string | URL | Request) => {
				calls.push(String(url));
				return new Response(JSON.stringify({ data: [] }), {
					status: 200,
					headers: { "content-type": "application/json" },
				});
			},
		};
	}

	test("OPTIONS /v1/subgraphs/* returns 204 with CORS headers and needs no auth", async () => {
		const upstream = upstreamSpy();
		const deps = baseDeps({ fetchImpl: upstream.fetchImpl });
		for (const path of ["/v1/subgraphs", "/v1/subgraphs/my-app/transfers"]) {
			const res = await handleGatewayRequest(
				deps,
				new Request(`https://gateway.internal${path}`, { method: "OPTIONS" }),
			);
			expect(res.status, path).toBe(204);
			expect(res.headers.get("access-control-allow-origin"), path).toBe("*");
			expect(res.headers.get("access-control-allow-methods"), path).toBe(
				"GET, HEAD, OPTIONS",
			);
			expect(res.headers.get("access-control-allow-headers"), path).toBe(
				"Authorization, Cache-Control, If-None-Match",
			);
			expect(res.headers.get("access-control-max-age"), path).toBe("86400");
		}
		expect(upstream.calls).toHaveLength(0);
	});

	test("a subgraph-scoped key reads its assigned subgraph with CORS headers", async () => {
		const upstream = upstreamSpy();
		const deps = baseDeps({
			introspect: introspectBody({
				scopes: ["read"],
				allowed_subgraph: "my-app",
			}),
			fetchImpl: upstream.fetchImpl,
		});
		for (const [method, path] of [
			["GET", "/v1/subgraphs/my-app"],
			["GET", "/v1/subgraphs/my-app/transfers"],
			["HEAD", "/v1/subgraphs/my-app/transfers"],
			["GET", "/v1/subgraphs/my-app/transfers/aggregate"],
			["GET", "/v1/subgraphs/my-app/transfers/count"],
			["GET", "/v1/subgraphs/my-app/openapi.json"],
			["GET", "/v1/subgraphs/my-app/transfers/stream"],
		] as const) {
			const res = await handleGatewayRequest(
				deps,
				req({ method, path, auth: "Bearer sk-sl_scoped" }),
			);
			expect(res.status, `${method} ${path}`).toBe(200);
			expect(res.headers.get("access-control-allow-origin"), path).toBe("*");
			expect(res.headers.get("access-control-expose-headers"), path).toBe(
				"X-Stack-State, X-Request-Id, ETag",
			);
		}
		expect(upstream.calls).toHaveLength(7);
	});

	test("a subgraph-scoped key is refused on other subgraphs, list, management, webhooks, and writes", async () => {
		const upstream = upstreamSpy();
		const deps = baseDeps({
			introspect: introspectBody({
				scopes: ["read"],
				allowed_subgraph: "my-app",
			}),
			fetchImpl: upstream.fetchImpl,
		});
		for (const [method, path] of [
			["GET", "/v1/subgraphs/other-app/transfers"],
			["GET", "/v1/subgraphs"],
			["GET", "/api/subgraphs/my-app"],
			["DELETE", "/api/subgraphs/my-app"],
			["GET", "/api/webhooks"],
			["POST", "/v1/subgraphs/my-app/transfers"],
		] as const) {
			const res = await handleGatewayRequest(
				deps,
				req({ method, path, auth: "Bearer sk-sl_scoped" }),
			);
			expect(res.status, `${method} ${path}`).toBe(403);
			const body = (await res.json()) as {
				error: string;
				allowed_subgraph: string;
			};
			expect(body.error, `${method} ${path}`).toBe("key_scope_denied");
			expect(body.allowed_subgraph, `${method} ${path}`).toBe("my-app");
			if (path.startsWith("/v1/subgraphs")) {
				expect(res.headers.get("access-control-allow-origin"), path).toBe("*");
			}
		}
		expect(upstream.calls).toHaveLength(0);
	});

	test("prefix spoofing and path traversal are rejected", async () => {
		const upstream = upstreamSpy();
		const deps = baseDeps({
			introspect: introspectBody({
				scopes: ["read"],
				allowed_subgraph: "app",
			}),
			fetchImpl: upstream.fetchImpl,
		});
		for (const path of [
			"/v1/subgraphs/app-evil/transfers",
			"/v1/subgraphs/app_evil/transfers",
			"/v1/subgraphs/app/../other/transfers",
			"/v1/subgraphs/app%2fother/transfers",
			"/v1/subgraphs/app%2F..%2Fother/transfers",
		]) {
			const res = await handleGatewayRequest(
				deps,
				req({ path, auth: "Bearer sk-sl_scoped" }),
			);
			expect(res.status, path).toBe(403);
			const body = (await res.json()) as { error: string };
			expect(body.error, path).toBe("key_scope_denied");
		}
		expect(upstream.calls).toHaveLength(0);
	});

	test("a subgraph-scoped key never wakes a stopped dedicated stack", async () => {
		const started: string[] = [];
		const deps = baseDeps({
			introspect: introspectBody({
				scopes: ["read"],
				allowed_subgraph: "my-app",
			}),
			resolveTenant: async () => "stopped",
			stopReason: async () => "idle",
			startTenant: (id) => started.push(id),
		});
		const res = await handleGatewayRequest(
			deps,
			req({
				path: "/v1/subgraphs/my-app/transfers?wake=1",
				auth: "Bearer sk-sl_scoped",
			}),
		);
		expect(res.status).toBe(503);
		expect(res.headers.get("access-control-allow-origin")).toBe("*");
		expect(started).toEqual([]);
	});
});

describe("gateway reads per account tier", () => {
	function tierDeps(accountTier: string | undefined) {
		return baseDeps({
			introspect: new IntrospectClient({
				appServerUrl: "https://api.secondlayer.tools",
				workloadHostKey: "wh-key",
				fetchImpl: async () =>
					Response.json({
						account_id: "acct_1",
						credits_ok: true,
						...(accountTier ? { account_tier: accountTier } : {}),
					}),
			}),
			fetchImpl: async () => new Response("ok"),
			rateLimit: createRateLimiter({}, () => 0),
		});
	}

	async function readsAllowed(accountTier: string | undefined) {
		const deps = tierDeps(accountTier);
		for (let n = 0; n < 4_000; n++) {
			const res = await handleGatewayRequest(
				deps,
				req({ auth: "Bearer sk-sl_tier" }),
			);
			if (res.status === 429) return n;
		}
		return Number.POSITIVE_INFINITY;
	}

	test("a standard account is limited at 600 reads a minute", async () => {
		expect(await readsAllowed("standard")).toBe(600);
	});

	test("an api that sends no tier keeps the 600 limit", async () => {
		expect(await readsAllowed(undefined)).toBe(600);
	});

	test("a production account reads 3,000 a minute", async () => {
		expect(await readsAllowed("production")).toBe(3_000);
	});
});

describe("hosted MCP reads with an OAuth token", () => {
	const TOKEN = "oat-sl_mcp-token";
	const PROOF = `1800000000.${"a".repeat(64)}`;
	const PROOF_HEADER = "x-secondlayer-mcp-proof";

	function apiIntrospect(overrides: Record<string, unknown> = {}) {
		const bodies: Record<string, unknown>[] = [];
		const client = new IntrospectClient({
			appServerUrl: "https://api.secondlayer.tools",
			workloadHostKey: "wh-key",
			fetchImpl: async (_url, init) => {
				const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
				bodies.push(body);
				if (body.mcp_proof !== PROOF) {
					return Response.json({ error: "invalid_key" }, { status: 401 });
				}
				return Response.json({
					account_id: "acct_mcp",
					credits_ok: true,
					api_key_id: null,
					meter_reads: true,
					credits_stop_reason: null,
					scopes: ["read"],
					read_only: true,
					account_tier: "standard",
					...overrides,
				});
			},
		});
		return { client, bodies };
	}

	function upstreamSpy() {
		const calls: { url: string; headers: Headers }[] = [];
		return {
			calls,
			fetchImpl: async (url: string | URL | Request, init?: RequestInit) => {
				calls.push({ url: String(url), headers: new Headers(init?.headers) });
				return Response.json({ rows: [] });
			},
		};
	}

	function mcpRequest(
		opts: { method?: string; path?: string; proof?: string | null } = {},
	): Request {
		const headers: Record<string, string> = {
			authorization: `Bearer ${TOKEN}`,
		};
		const proof = opts.proof === undefined ? PROOF : opts.proof;
		if (proof !== null) headers[PROOF_HEADER] = proof;
		return new Request(
			`https://gateway.internal${opts.path ?? "/v1/subgraphs/swaps/trades"}`,
			{ method: opts.method ?? "GET", headers },
		);
	}

	test("a proven GET reaches the stack and counts as a metered read", async () => {
		const introspect = apiIntrospect();
		const upstream = upstreamSpy();
		const counted: { accountId: string; apiKeyId: string | null; n: number }[] =
			[];
		const res = await handleGatewayRequest(
			baseDeps({
				introspect: introspect.client,
				fetchImpl: upstream.fetchImpl,
				countRead: (accountId, apiKeyId, n) =>
					counted.push({ accountId, apiKeyId, n }),
			}),
			mcpRequest(),
		);
		expect(res.status).toBe(200);
		expect(introspect.bodies).toEqual([{ key: TOKEN, mcp_proof: PROOF }]);
		expect(counted).toEqual([{ accountId: "acct_mcp", apiKeyId: null, n: 1 }]);
	});

	test("the proof and the token never reach the stack or the response", async () => {
		const upstream = upstreamSpy();
		const res = await handleGatewayRequest(
			baseDeps({
				introspect: apiIntrospect().client,
				fetchImpl: upstream.fetchImpl,
			}),
			mcpRequest(),
		);
		const sent = upstream.calls[0]?.headers;
		expect(sent?.get(PROOF_HEADER)).toBeNull();
		expect(sent?.get("authorization")).toBe("Bearer tenant-instance-token");
		expect(res.headers.get(PROOF_HEADER)).toBeNull();
		expect(await res.text()).not.toContain(PROOF);
	});

	test("every non-GET method is refused before the stack is reached", async () => {
		for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
			const upstream = upstreamSpy();
			const res = await handleGatewayRequest(
				baseDeps({
					introspect: apiIntrospect().client,
					fetchImpl: upstream.fetchImpl,
				}),
				mcpRequest({ method, path: "/api/subgraphs" }),
			);
			expect(res.status, method).toBe(403);
			expect(((await res.json()) as { code: string }).code, method).toBe(
				"READ_ONLY_CREDENTIAL",
			);
			expect(upstream.calls, method).toHaveLength(0);
		}
	});

	test("a read-only answer refuses writes even if the api forgot read_only", async () => {
		const upstream = upstreamSpy();
		const res = await handleGatewayRequest(
			baseDeps({
				introspect: apiIntrospect({ read_only: undefined }).client,
				fetchImpl: upstream.fetchImpl,
			}),
			mcpRequest({ method: "POST", path: "/api/webhooks" }),
		);
		expect(res.status).toBe(403);
		expect(((await res.json()) as { error: string }).error).toBe(
			"key_scope_denied",
		);
		expect(upstream.calls).toHaveLength(0);
	});

	test("an OAuth token without a proof gets 401, as before", async () => {
		const introspect = apiIntrospect();
		const upstream = upstreamSpy();
		const res = await handleGatewayRequest(
			baseDeps({
				introspect: introspect.client,
				fetchImpl: upstream.fetchImpl,
			}),
			mcpRequest({ proof: null }),
		);
		expect(res.status).toBe(401);
		expect(((await res.json()) as { error: string }).error).toBe(
			"invalid_api_key",
		);
		expect(introspect.bodies).toEqual([{ key: TOKEN }]);
		expect(upstream.calls).toHaveLength(0);
	});

	test("a proven answer is never reused for the same token without its proof", async () => {
		const introspect = apiIntrospect();
		const upstream = upstreamSpy();
		const deps = baseDeps({
			introspect: introspect.client,
			fetchImpl: upstream.fetchImpl,
		});
		expect((await handleGatewayRequest(deps, mcpRequest())).status).toBe(200);
		for (const proof of [null, `1800000000.${"b".repeat(64)}`]) {
			const res = await handleGatewayRequest(deps, mcpRequest({ proof }));
			expect(res.status, String(proof)).toBe(401);
		}
		expect(upstream.calls).toHaveLength(1);
	});

	test("an idle-stopped stack stays asleep even with ?wake", async () => {
		let starts = 0;
		const res = await handleGatewayRequest(
			baseDeps({
				introspect: apiIntrospect().client,
				resolveTenant: async () => "stopped",
				stopReason: async () => "idle",
				startTenant: () => {
					starts++;
				},
			}),
			mcpRequest({ path: "/api/webhooks/wh_1/deliveries?wake=1" }),
		);
		expect(res.status).toBe(503);
		const body = (await res.json()) as { code: string; message: string };
		expect(body.code).toBe("STACK_ASLEEP");
		expect(body.message).toContain("never start it");
		expect(starts).toBe(0);
	});

	test("a stack stopped for another reason is not started by a read", async () => {
		let starts = 0;
		const res = await handleGatewayRequest(
			baseDeps({
				introspect: apiIntrospect().client,
				resolveTenant: async () => "stopped",
				stopReason: async () => "credits",
				startTenant: () => {
					starts++;
				},
			}),
			mcpRequest({ path: "/api/subgraphs" }),
		);
		expect(res.status).toBe(503);
		expect(res.headers.get("X-Stack-State")).toBe("stopped");
		const body = (await res.json()) as { code: string; stack_state: string };
		expect(body.code).toBe("STACK_ASLEEP");
		expect(body.stack_state).toBe("stopped");
		expect(starts).toBe(0);
	});

	test("hosted MCP with an sk-sl_* key and MCP proof on a credits-stopped stack returns 503 STACK_ASLEEP and does not startTenant", async () => {
		let starts = 0;
		const skKey = "sk-sl_mcp_account_key";
		const skProof = `1800000000.${"c".repeat(64)}`;
		const introspect = new IntrospectClient({
			appServerUrl: "https://api.secondlayer.tools",
			workloadHostKey: "wh-key",
			fetchImpl: async (_url, init) => {
				const parsed = JSON.parse(String(init?.body)) as {
					key: string;
					mcp_proof?: string;
				};
				return Response.json({
					account_id: "acct_mcp_sk",
					credits_ok: true,
					api_key_id: "key_1",
					meter_reads: true,
					credits_stop_reason: null,
					scopes: ["read", "write"],
					read_only: parsed.mcp_proof === skProof,
				});
			},
		});
		const res = await handleGatewayRequest(
			baseDeps({
				introspect,
				resolveTenant: async () => "stopped",
				stopReason: async () => "credits",
				startTenant: () => {
					starts++;
				},
			}),
			new Request("http://gw/v1/subgraphs/foo/transfers", {
				method: "GET",
				headers: {
					authorization: `Bearer ${skKey}`,
					[PROOF_HEADER]: skProof,
				},
			}),
		);
		expect(res.status).toBe(503);
		expect(res.headers.get("X-Stack-State")).toBe("stopped");
		const body = (await res.json()) as { code: string; stack_state: string };
		expect(body.code).toBe("STACK_ASLEEP");
		expect(body.stack_state).toBe("stopped");
		expect(starts).toBe(0);
	});

	test("a read never provisions, whether or not a stack exists yet", async () => {
		for (const tenant of [undefined, "provisioning"] as const) {
			let provisions = 0;
			await handleGatewayRequest(
				baseDeps({
					introspect: apiIntrospect().client,
					resolveTenant: async () => tenant,
					startProvisioning: () => {
						provisions++;
					},
				}),
				mcpRequest({ path: "/api/webhooks" }),
			);
			expect(provisions, String(tenant)).toBe(0);
		}
	});

	test("an account out of credits gets the same 402 as its keys", async () => {
		const res = await handleGatewayRequest(
			baseDeps({
				introspect: apiIntrospect({
					credits_ok: false,
					credits_stop_reason: "cap",
				}).client,
			}),
			mcpRequest(),
		);
		expect(res.status).toBe(402);
		expect(((await res.json()) as { error: string }).error).toBe(
			"spend_cap_reached",
		);
	});
});

describe("shared subgraph stack routing", () => {
	const SHARED_SG = "shared-subgraph-stack";
	const KEY_ID = "key_shared_1";

	const introspectAs = (body: Record<string, unknown> = {}) =>
		new IntrospectClient({
			appServerUrl: "https://api.secondlayer.tools",
			workloadHostKey: "wh-key",
			fetchImpl: async () =>
				Response.json({
					account_id: "acct_1",
					credits_ok: true,
					api_key_id: KEY_ID,
					meter_reads: true,
					credits_stop_reason: null,
					scopes: ["read", "write"],
					account_tier: "standard",
					plan: "build",
					...body,
				}),
		});

	function setup(overrides: Partial<GatewayDeps> = {}) {
		const forwarded: { url: string; method: string; headers: Headers }[] = [];
		const upstreamFor: string[] = [];
		const provisioned: string[] = [];
		const deployed: string[] = [];
		const counted: { accountId: string; apiKeyId: string | null; n: number }[] =
			[];
		const deps = baseDeps({
			sharedSubgraphAccountId: SHARED_SG,
			hasDedicatedSubgraphs: async () => false,
			introspect: introspectAs(),
			resolveTenant: async (id) => (id === SHARED_SG ? "running" : undefined),
			startProvisioning: (id) => provisioned.push(id),
			onSubgraphDeployed: (id) => deployed.push(id),
			countRead: (accountId, apiKeyId, n) =>
				counted.push({ accountId, apiKeyId, n }),
			tenantUpstream: async (id) => {
				upstreamFor.push(id);
				return {
					baseUrl:
						id === SHARED_SG
							? "http://127.0.0.1:29997"
							: "http://127.0.0.1:20001",
					instanceToken: id === SHARED_SG ? "shared-sg-token" : "tenant-token",
				};
			},
			fetchImpl: async (input, init) => {
				forwarded.push({
					url: String(input),
					method: init?.method ?? "GET",
					headers: new Headers(init?.headers),
				});
				return Response.json({ rows: [] });
			},
			...overrides,
		});
		return { deps, forwarded, upstreamFor, provisioned, deployed, counted };
	}

	const call = (
		deps: GatewayDeps,
		path: string,
		extra: { method?: string; headers?: Record<string, string> } = {},
	) =>
		handleGatewayRequest(
			deps,
			new Request(`https://gateway.internal${path}`, {
				method: extra.method ?? "GET",
				headers: { authorization: "Bearer sk-sl_x", ...extra.headers },
			}),
		);

	test("zero-balance account deploys and reads on shared subgraph stack without 402 or dedicated provisioning", async () => {
		const { deps, forwarded, upstreamFor, provisioned, deployed, counted } =
			setup({
				introspect: introspectAs({
					credits_ok: false,
					credits_stop_reason: "credits",
				}),
			});

		const postRes = await call(deps, "/api/subgraphs", { method: "POST" });
		expect(postRes.status).toBe(200);
		const readRes = await call(deps, "/v1/subgraphs/transfers/rows");
		expect(readRes.status).toBe(200);

		expect(upstreamFor).toEqual([SHARED_SG, SHARED_SG]);
		expect(provisioned).toEqual([]);
		expect(deployed).toEqual([]);
		expect(forwarded[0]?.headers.get("authorization")).toBe(
			"Bearer shared-sg-token",
		);
		expect(forwarded[0]?.headers.get("x-secondlayer-account-id")).toBe(
			"acct_1",
		);
		expect(counted).toEqual([{ accountId: "acct_1", apiKeyId: KEY_ID, n: 1 }]);
	});

	test.each([
		["cap", "spend_cap_reached"],
		["key_cap", "key_spend_cap_reached"],
	] as const)(
		"spend-capped account (%s) still gets 402 on shared subgraph stack",
		async (reason, expectedError) => {
			const { deps, forwarded } = setup({
				introspect: introspectAs({
					credits_ok: false,
					credits_stop_reason: reason,
				}),
			});
			const res = await call(deps, "/api/subgraphs", { method: "POST" });
			expect(res.status).toBe(402);
			expect(((await res.json()) as { error: string }).error).toBe(
				expectedError,
			);
			expect(forwarded).toHaveLength(0);
		},
	);

	test("key scopes and rate limits remain enforced on shared subgraph stack", async () => {
		const { deps, forwarded } = setup({
			introspect: introspectAs({
				credits_ok: false,
				credits_stop_reason: "credits",
				scopes: ["read"],
			}),
		});
		const writeRes = await call(deps, "/api/subgraphs", { method: "POST" });
		expect(writeRes.status).toBe(403);
		expect(forwarded).toHaveLength(0);

		const rl = setup({
			rateLimit: () => ({ allowed: false, retryAfterSeconds: 2 }),
		});
		const limited = await call(rl.deps, "/v1/subgraphs/transfers/rows");
		expect(limited.status).toBe(429);
		expect(rl.forwarded).toHaveLength(0);
	});

	test("account with existing dedicated has_subgraphs stays routed to dedicated stack", async () => {
		const { deps, forwarded, upstreamFor, deployed } = setup({
			hasDedicatedSubgraphs: async () => true,
			resolveTenant: async () => "running",
		});
		const res = await call(deps, "/api/subgraphs", { method: "POST" });
		expect(res.status).toBe(200);
		expect(upstreamFor).toEqual(["acct_1"]);
		expect(deployed).toEqual(["acct_1"]);
		expect(forwarded[0]?.headers.has("x-secondlayer-account-id")).toBe(false);

		const zeroCredits = setup({
			hasDedicatedSubgraphs: async () => true,
			resolveTenant: async () => "running",
			introspect: introspectAs({
				credits_ok: false,
				credits_stop_reason: "credits",
			}),
		});
		const refused = await call(zeroCredits.deps, "/api/subgraphs", {
			method: "POST",
		});
		expect(refused.status).toBe(402);
		expect(zeroCredits.forwarded).toHaveLength(0);
	});

	test("placement=dedicated query param or header routes to dedicated stack", async () => {
		const byQuery = setup({ resolveTenant: async () => "running" });
		await call(byQuery.deps, "/api/subgraphs?placement=dedicated", {
			method: "POST",
		});
		expect(byQuery.upstreamFor).toEqual(["acct_1"]);
		expect(byQuery.forwarded[0]?.headers.has("x-secondlayer-account-id")).toBe(
			false,
		);

		const byHeader = setup({ resolveTenant: async () => "running" });
		await call(byHeader.deps, "/api/subgraphs", {
			method: "POST",
			headers: { [PLACEMENT_HEADER]: "dedicated" },
		});
		expect(byHeader.upstreamFor).toEqual(["acct_1"]);
		expect(byHeader.forwarded[0]?.headers.has(PLACEMENT_HEADER)).toBe(false);
	});

	test("caller-spoofed scope, tier, plan, and placement headers are stripped", async () => {
		const { deps, forwarded } = setup({
			introspect: introspectAs({ account_tier: "production", plan: "build" }),
		});
		await call(deps, "/v1/subgraphs", {
			headers: {
				"x-secondlayer-account-id": "spoofed-acct",
				"x-secondlayer-account-tier": "production_xl",
				[ACCOUNT_PLAN_HEADER]: "contract_state",
				[PLACEMENT_HEADER]: "shared",
			},
		});
		expect(forwarded[0]?.headers.get("x-secondlayer-account-id")).toBe(
			"acct_1",
		);
		expect(forwarded[0]?.headers.get("x-secondlayer-account-tier")).toBe(
			"production",
		);
		expect(forwarded[0]?.headers.get(ACCOUNT_PLAN_HEADER)).toBe("build");
		expect(forwarded[0]?.headers.has(PLACEMENT_HEADER)).toBe(false);
	});

	test("SHARED_SUBGRAPH_STACK_ACCOUNT_ID unset preserves exact legacy dedicated behavior", async () => {
		const { deps, provisioned } = setup({
			sharedSubgraphAccountId: undefined,
			resolveTenant: async () => undefined,
			introspect: introspectAs({
				credits_ok: false,
				credits_stop_reason: "credits",
			}),
		});
		const read = await call(deps, "/api/subgraphs");
		expect(read.status).toBe(200);
		expect(await read.json()).toEqual({ data: [] });

		const write = await call(deps, "/api/subgraphs", { method: "POST" });
		expect(write.status).toBe(402);
		expect(provisioned).toEqual([]);
	});

	test("provisioner and control-db shared subgraph helpers enforce isolation invariants", () => {
		expect(
			sharedSubgraphStackFromEnv({
				SHARED_SUBGRAPH_STACK_ACCOUNT_ID: `  ${SHARED_SG}  `,
			}),
		).toBe(SHARED_SG);
		expect(sharedSubgraphStackFromEnv({})).toBeUndefined();

		const cfg = { sharedSubgraphStackAccountId: SHARED_SG };
		expect(isSharedSubgraphStackAccount(cfg, SHARED_SG)).toBe(true);
		expect(isSharedStackAccount(cfg, SHARED_SG)).toBe(true);
		expect(runsWebhookService(cfg, SHARED_SG)).toBe(false);
		expect(sharedStackEnvOverride(cfg, SHARED_SG)).toEqual({
			SHARED_SUBGRAPH_STACK: "true",
		});
		expect(() => assertSharedFlag(cfg, SHARED_SG, {})).toThrow(
			/SHARED_SUBGRAPH_STACK=true/,
		);
		expect(() =>
			assertSharedFlag(cfg, SHARED_SG, { SHARED_SUBGRAPH_STACK: "true" }),
		).not.toThrow();

		expect(
			resolveAccountSubgraphPlacement(undefined, {
				sharedSubgraphAccountId: SHARED_SG,
			}),
		).toBe("shared");
		expect(
			resolveAccountSubgraphPlacement(
				{ state: "running", has_subgraphs: true },
				{ sharedSubgraphAccountId: SHARED_SG },
			),
		).toBe("dedicated");
		expect(
			resolveAccountSubgraphPlacement(
				{ state: "running", has_subgraphs: false },
				{ sharedSubgraphAccountId: SHARED_SG, requestPlacement: "dedicated" },
			),
		).toBe("dedicated");
		expect(
			resolveAccountSubgraphPlacement(undefined, {
				sharedSubgraphAccountId: undefined,
			}),
		).toBe("dedicated");
	});
});
