import { describe, expect, test } from "bun:test";
import { createApiApp } from "../create-app.ts";
import { OPERATION_IDS, SCHEMAS_BY_FILE, openapiSpec } from "./openapi.ts";

type Schema = {
	$ref?: string;
	title?: string;
	type?: string | string[];
	description?: string;
	example?: unknown;
	properties?: Record<string, Schema>;
	items?: Schema;
};
type Param = {
	name?: string;
	in?: string;
	description?: string;
	$ref?: string;
};
type Media = { schema?: Schema };
type Operation = {
	operationId?: string;
	tags?: string[];
	summary?: string;
	"x-nav-title"?: string;
	description?: string;
	parameters?: Param[];
	requestBody?: { content?: Record<string, Media> };
	responses?: Record<
		string,
		{ description?: string; content?: Record<string, Media> }
	>;
};
type Spec = {
	paths: Record<string, Record<string, Operation>>;
	components: {
		parameters?: Record<string, Param>;
		schemas?: Record<string, Schema>;
	};
};

const METHODS = ["get", "post", "put", "patch", "delete"];
const MODES = ["oss", "platform"] as const;

function operations(spec: Spec): Array<[string, Operation]> {
	return Object.entries(spec.paths).flatMap(([path, item]) =>
		METHODS.filter((m) => item[m]).map(
			(m) =>
				[`${m.toUpperCase()} ${path}`, item[m] as Operation] as [
					string,
					Operation,
				],
		),
	);
}

const specs = MODES.map((mode) => openapiSpec(mode) as unknown as Spec);
const oss = specs[0] as Spec;

function component(spec: Spec, ref: string): Schema | undefined {
	return spec.components.schemas?.[ref.split("/").pop() ?? ""];
}

/**
 * A schema the reference can render as an object: named or inline, with a
 * real example and every top-level property described (a property that is
 * itself a `$ref` is described by the component it points at).
 */
function schemaViolations(spec: Spec, schema: Schema, where: string): string[] {
	const resolved = schema.$ref ? component(spec, schema.$ref) : schema;
	if (!resolved) return [`${where}: $ref ${schema.$ref} does not resolve`];
	const out: string[] = [];
	if (resolved.example === undefined && schema.example === undefined) {
		out.push(`${where}: no example`);
	}
	for (const [name, prop] of Object.entries(resolved.properties ?? {})) {
		if (!prop.$ref && !prop.description) {
			out.push(`${where}.${name}: no description`);
		}
	}
	return out;
}

/** A list envelope's row schema, if this success schema is one. */
function envelopeItems(schema: Schema): Schema | undefined {
	for (const prop of Object.values(schema.properties ?? {})) {
		if (prop.type === "array" && prop.items?.$ref) return prop.items;
	}
	return undefined;
}

/** Everything the API reference renders, checked for one operation (plan 041). */
function contractViolations(spec: Spec, op: Operation): string[] {
	const out: string[] = [];
	if (!op.summary) out.push("no summary");
	// The docs sidebar lists each endpoint by this short name under its page
	// and family, so it drops what those already say.
	const nav = op["x-nav-title"];
	if (!nav) out.push("no x-nav-title");
	else if (nav.length > 24) out.push(`x-nav-title over 24 chars: ${nav}`);
	if (!op.description) out.push("no description");
	if (!op.tags?.length) out.push("no tag");

	for (const raw of op.parameters ?? []) {
		const p = raw.$ref
			? spec.components.parameters?.[raw.$ref.split("/").pop() ?? ""]
			: raw;
		if (!p?.description)
			out.push(`param ${p?.name ?? raw.$ref}: no description`);
	}

	const body = op.requestBody?.content?.["application/json"]?.schema;
	if (body) out.push(...schemaViolations(spec, body, "request body"));

	for (const [status, res] of Object.entries(op.responses ?? {})) {
		if (
			!res.description ||
			res.description === "Error" ||
			res.description === "OK"
		) {
			out.push(`${status}: says only "${res.description ?? ""}"`);
		}
	}

	const successCode = Object.keys(op.responses ?? {}).find((c) =>
		c.startsWith("2"),
	);
	const success = successCode ? op.responses?.[successCode] : undefined;
	const json = success?.content?.["application/json"];
	if (json) {
		const schema = json.schema;
		if (!schema || Object.keys(schema).length === 0) {
			out.push(`${successCode}: no schema`);
		} else {
			const items = envelopeItems(schema);
			const named = items?.$ref ?? schema.$ref;
			if (named && !component(spec, named)?.title) {
				out.push(
					`${successCode}: ${named} has no display title (SCHEMA_TITLES)`,
				);
			}
			out.push(
				...schemaViolations(
					spec,
					items ?? schema,
					`${successCode} ${items ? "row" : "body"}`,
				),
			);
		}
	}
	return out;
}

describe("operationIds (the reference's # anchors)", () => {
	for (const [i, mode] of MODES.entries()) {
		test(`every ${mode} operation has one, and they are unique`, () => {
			const ops = operations(specs[i] as Spec);
			expect(ops.filter(([, op]) => !op.operationId).map(([k]) => k)).toEqual(
				[],
			);
			const ids = ops.map(([, op]) => op.operationId);
			expect(new Set(ids).size).toBe(ids.length);
		});
	}

	test("no OPERATION_IDS key outlives its route", () => {
		const live = new Set(specs.flatMap((s) => operations(s).map(([k]) => k)));
		expect(Object.keys(OPERATION_IDS).filter((k) => !live.has(k))).toEqual([]);
	});
});

describe("servers", () => {
	test("the hosted spec points callers at the public API origin, not loopback", () => {
		const prior = process.env.API_PUBLIC_URL;
		delete process.env.API_PUBLIC_URL;
		try {
			expect(openapiSpec("platform").servers).toEqual([
				{ url: "https://api.secondlayer.tools", description: "Hosted" },
			]);
		} finally {
			if (prior !== undefined) process.env.API_PUBLIC_URL = prior;
		}
	});

	test("the self-host spec stays relative to the instance", () => {
		expect(openapiSpec("oss").servers).toEqual([
			{ url: "/", description: "This instance" },
		]);
	});
});

describe("key routes", () => {
	const KEY_OPERATIONS = [
		"GET /api/keys",
		"POST /api/keys",
		"POST /api/keys/docs",
		"DELETE /api/keys/{id}",
		"POST /api/keys/{id}/rotate",
	];

	test("the hosted spec documents all five and the self-host spec none", () => {
		const hosted = new Set(operations(specs[1] as Spec).map(([k]) => k));
		const selfHost = new Set(operations(oss).map(([k]) => k));
		expect(KEY_OPERATIONS.filter((k) => !hosted.has(k))).toEqual([]);
		expect(KEY_OPERATIONS.filter((k) => selfHost.has(k))).toEqual([]);
	});

	test("every hosted key operation meets the reference contract", () => {
		const platform = specs[1] as Spec;
		for (const [key, op] of operations(platform)) {
			if (KEY_OPERATIONS.includes(key)) {
				expect({ key, violations: contractViolations(platform, op) }).toEqual({
					key,
					violations: [],
				});
			}
		}
	});
});

describe("component schemas", () => {
	test("no two tag files define the same schema name", () => {
		const seen = new Map<string, string>();
		const clashes: string[] = [];
		for (const [file, schemas] of Object.entries(SCHEMAS_BY_FILE)) {
			for (const name of Object.keys(schemas)) {
				const prior = seen.get(name);
				if (prior) clashes.push(`${name} in ${prior} and ${file}`);
				seen.set(name, file);
			}
		}
		expect(clashes).toEqual([]);
	});

	test("list envelopes carry the route's real row key", () => {
		const schema =
			oss.paths["/v1/index/blocks"]?.get?.responses?.["200"]?.content?.[
				"application/json"
			]?.schema;
		expect(Object.keys(schema?.properties ?? {})).toContain("blocks");
		expect(Object.keys(schema?.properties ?? {})).not.toContain("events");
	});
});

describe("every operation meets the reference contract (plan 041)", () => {
	for (const [key, op] of operations(oss)) {
		test(key, () => {
			expect(contractViolations(oss, op)).toEqual([]);
		});
	}
});

describe("every platform-only operation meets the reference contract", () => {
	const platform = specs[1] as Spec;
	const ossKeys = new Set(operations(oss).map(([k]) => k));
	for (const [key, op] of operations(platform)) {
		if (ossKeys.has(key)) continue;
		test(key, () => {
			expect(contractViolations(platform, op)).toEqual([]);
		});
	}
});

describe("route-vs-OpenAPI parity", () => {
	const PUBLIC_METHODS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE"]);

	const NON_PUBLIC_ROUTES = new Set([
		"POST /api/subgraphs/{}/halt",
		"POST /api/subgraphs/plan-lapse",
		"POST /api/webhooks/plan-lapse",
		"GET /api/subgraphs/{}/openapi.json",
		"GET /api/subgraphs/{}/schema.json",
		"GET /api/subgraphs/{}/docs.md",
		"GET /api/subgraphs/{}/source",
	]);

	function normalizeRoutePath(path: string): string {
		return path
			.replace(/:([A-Za-z0-9_]+)(?:\{[^}]+\})?/g, "{}")
			.replace(/\{[^}]+\}/g, "{}");
	}

	test("every mounted OSS /v1/* and /api/* route is documented in OpenAPI or explicitly allowlisted", () => {
		const app = createApiApp("oss");
		const documented = new Set(
			operations(oss).map(([key]) => {
				const [method, path] = key.split(" ");
				return `${method} ${normalizeRoutePath(path as string)}`;
			}),
		);

		const mounted = new Set<string>();
		const undocumented: string[] = [];

		for (const route of app.routes) {
			if (!PUBLIC_METHODS.has(route.method)) continue;
			if (route.path === "*" || route.path.endsWith("/*")) continue;
			if (!route.path.startsWith("/v1") && !route.path.startsWith("/api")) {
				continue;
			}
			const key = `${route.method} ${normalizeRoutePath(route.path)}`;
			mounted.add(key);
			if (!documented.has(key) && !NON_PUBLIC_ROUTES.has(key)) {
				undocumented.push(`${route.method} ${route.path}`);
			}
		}

		expect(undocumented).toEqual([]);
		const staleAllowlist = [...NON_PUBLIC_ROUTES].filter(
			(k) => !mounted.has(k),
		);
		expect(staleAllowlist).toEqual([]);
	});

	const PLATFORM_NON_PUBLIC_ROUTES = new Set([
		"GET /api/accounts/me",
		"GET /api/billing/alerts",
		"GET /api/billing/caps",
		"GET /api/billing/credits",
		"GET /api/billing/rows",
		"GET /api/billing/usage",
		"GET /api/cli/device/{}",
		"GET /api/oauth/requests/{}",
		"GET /api/public/credits/packs",
		"GET /api/public/waitlist/{}/demand",
		"GET /api/sentinel/consent",
		"PATCH /api/accounts/me",
		"PATCH /api/billing/caps",
		"POST /api/auth/logout",
		"POST /api/auth/magic-link",
		"POST /api/auth/verify",
		"POST /api/billing/stripe",
		"POST /api/billing/topup",
		"POST /api/cli/device",
		"POST /api/cli/device/token",
		"POST /api/cli/device/{}/approve",
		"POST /api/cli/device/{}/deny",
		"POST /api/oauth/requests/{}/approve",
		"POST /api/oauth/requests/{}/deny",
		"POST /api/public/contact",
		"POST /api/public/docs-key",
		"POST /api/public/waitlist",
		"POST /api/sentinel/consent",
		"POST /v1/chain-read/v2/contracts/call-read/{}/{}/{}",
		"PUT /api/billing/alerts",
	]);

	test("every mounted platform /v1/* and /api/* route is documented in OpenAPI or explicitly allowlisted", () => {
		const platform = specs[1] as Spec;
		const app = createApiApp("platform");
		const documented = new Set(
			operations(platform).map(([key]) => {
				const [method, path] = key.split(" ");
				return `${method} ${normalizeRoutePath(path as string)}`;
			}),
		);

		const mounted = new Set<string>();
		const undocumented: string[] = [];

		for (const route of app.routes) {
			if (!PUBLIC_METHODS.has(route.method)) continue;
			if (route.path === "*" || route.path.endsWith("/*")) continue;
			if (!route.path.startsWith("/v1") && !route.path.startsWith("/api")) {
				continue;
			}
			const key = `${route.method} ${normalizeRoutePath(route.path)}`;
			mounted.add(key);
			if (!documented.has(key) && !PLATFORM_NON_PUBLIC_ROUTES.has(key)) {
				undocumented.push(`${route.method} ${route.path}`);
			}
		}

		expect(undocumented).toEqual([]);
		const staleAllowlist = [...PLATFORM_NON_PUBLIC_ROUTES].filter(
			(k) => !mounted.has(k),
		);
		expect(staleAllowlist).toEqual([]);
	});

	test("platform OpenAPI leaves /v1/proofs unkeyed and /v1 discovery reflects live auth rules", async () => {
		const platform = openapiSpec("platform") as unknown as {
			paths: Record<
				string,
				Record<string, { security?: Array<Record<string, unknown>> }>
			>;
		};
		for (const [path, item] of Object.entries(platform.paths)) {
			if (!path.startsWith("/v1/proofs")) continue;
			for (const method of METHODS) {
				const op = item[method];
				if (op && op.security !== undefined) {
					expect(
						op.security.some((entry) => Object.keys(entry).length === 0),
						`${method} ${path}`,
					).toBe(true);
				}
			}
		}

		const prevMode = process.env.INSTANCE_MODE;
		process.env.INSTANCE_MODE = "platform";
		try {
			const app = createApiApp("platform");
			const res = await app.request("/v1");
			expect(res.status).toBe(200);
			const body = (await res.json()) as {
				surfaces: Array<{ name: string; path: string; auth: string }>;
			};
			expect(body.surfaces.map((s) => s.path)).not.toContain("/v1/api-keys");
			const indexSurface = body.surfaces.find((s) => s.path === "/v1/index");
			expect(indexSurface?.auth).not.toContain("anon allowed");
			expect(indexSurface?.auth).toContain("bearer required");
		} finally {
			if (prevMode === undefined) delete process.env.INSTANCE_MODE;
			else process.env.INSTANCE_MODE = prevMode;
		}
	});
});
