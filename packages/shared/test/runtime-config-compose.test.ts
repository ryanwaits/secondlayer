import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { parseRuntimeConfig } from "../src/runtime/config.ts";

const OSS = join(import.meta.dir, "../../../docker/oss");

type ComposeService = { environment?: Record<string, unknown> | string[] };

async function serviceEnvKeys(file: string): Promise<Map<string, string[]>> {
	const doc = Bun.YAML.parse(await Bun.file(join(OSS, file)).text()) as {
		services: Record<string, ComposeService>;
	};
	const out = new Map<string, string[]>();
	for (const [name, service] of Object.entries(doc.services)) {
		const env = service.environment ?? {};
		out.set(
			name,
			Array.isArray(env)
				? env.map((entry) => entry.split("=")[0] ?? entry)
				: Object.keys(env),
		);
	}
	return out;
}

function unknownKeys(keys: string[]): string[] {
	const result = parseRuntimeConfig(
		Object.fromEntries(keys.map((key) => [key, "set"])),
	);
	return result.ok
		? []
		: result.errors.filter((error) => error.startsWith("unknown config"));
}

describe("OSS compose environment", () => {
	for (const file of ["docker-compose.yml", "docker-compose.devnet.yml"]) {
		test(`${file} passes only config keys the runtime accepts`, async () => {
			for (const [service, keys] of await serviceEnvKeys(file)) {
				expect({ file, service, unknown: unknownKeys(keys) }).toEqual({
					file,
					service,
					unknown: [],
				});
			}
		});
	}
});
