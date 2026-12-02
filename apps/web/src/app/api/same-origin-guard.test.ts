import { describe, expect, test } from "bun:test";
import { join } from "node:path";

const HOST = "www.secondlayer.tools";
const URL_ = `https://${HOST}/api/test`;
const SESSION_COOKIE = "sl_session=ss-sl_fixture";
const WRITE_METHODS = ["POST", "PUT", "PATCH", "DELETE"] as const;

type WriteMethod = (typeof WRITE_METHODS)[number];
type Handler = (req: Request, context: unknown) => Promise<Response>;

const CROSS_SITE_WRITE_ALLOWLIST: Record<string, string> = {};

const genericParams = {
	params: Promise.resolve({
		id: "t:0b9c2f6e-1d4a-4c3b-8e7f-5a6d7c8b9e01",
		action: "dismiss",
		code: "ABCD-EFGH",
		path: ["w", "pause"],
	}),
};

function request(method: string, headers: Record<string, string>): Request {
	return new Request(URL_, {
		method,
		headers: {
			host: HOST,
			cookie: SESSION_COOKIE,
			"content-type": "application/json",
			...headers,
		},
		body: "{}",
	});
}

async function discoverWrites(): Promise<
	Array<{ label: string; method: WriteMethod; handler: Handler }>
> {
	const files: string[] = [];
	for await (const file of new Bun.Glob("**/route.ts").scan({
		cwd: import.meta.dir,
	})) {
		files.push(file);
	}
	const writes: Array<{
		label: string;
		method: WriteMethod;
		handler: Handler;
	}> = [];
	for (const file of files.sort()) {
		const mod = (await import(join(import.meta.dir, file))) as Record<
			string,
			unknown
		>;
		const route = `/api/${file.replace(/\/?route\.ts$/, "")}`;
		for (const method of WRITE_METHODS) {
			const handler = mod[method];
			if (typeof handler === "function") {
				writes.push({
					label: `${method} ${route}`,
					method,
					handler: handler as Handler,
				});
			}
		}
	}
	return writes;
}

const discovered = await discoverWrites();
const guarded = discovered.filter(
	({ label }) => !(label in CROSS_SITE_WRITE_ALLOWLIST),
);

describe("write route discovery", () => {
	test("finds the api's write handlers", () => {
		expect(discovered.length).toBeGreaterThan(0);
	});

	test("every allowlist entry names a discovered write handler", () => {
		const labels = new Set(discovered.map(({ label }) => label));
		for (const label of Object.keys(CROSS_SITE_WRITE_ALLOWLIST)) {
			expect(labels.has(label)).toBe(true);
		}
	});
});

describe("every write route refuses a request from another site", () => {
	for (const { label, method, handler } of guarded) {
		test(`${label} without an Origin is 403 and not cached`, async () => {
			const res = await handler(request(method, {}), genericParams);
			expect(res.status).toBe(403);
			expect(res.headers.get("cache-control")).toBe("no-store");
		});

		test(`${label} from another origin is 403`, async () => {
			const res = await handler(
				request(method, {
					origin: "https://evil.example",
					"sec-fetch-site": "cross-site",
				}),
				genericParams,
			);
			expect(res.status).toBe(403);
		});
	}
});
