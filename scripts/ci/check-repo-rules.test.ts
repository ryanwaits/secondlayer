import { describe, expect, test } from "bun:test";
import {
	checkBlogPost,
	checkDecoderNamesInSource,
	checkDockerTimeoutPlacement,
	checkL2NamingInCode,
	checkMigrationPlaneWrapping,
	checkStaleBoilerplate,
	checkWebTestPolicy,
	checkWritingRegistry,
	checkX402InCode,
} from "./check-repo-rules.ts";

describe("check-repo-rules", () => {
	test("no-l2-naming flags l2/layer2 identifiers and ignores clean decoder names", () => {
		expect(
			checkL2NamingInCode(
				"packages/indexer/src/x.ts",
				"const l2_checkpoint = 1;",
			),
		).toHaveLength(1);
		expect(
			checkL2NamingInCode(
				"packages/indexer/src/x.ts",
				'const name = "l2.ft_transfer.v1";',
			),
		).toHaveLength(1);
		expect(
			checkL2NamingInCode(
				"packages/indexer/src/x.ts",
				"const LAYER2_URL = '';",
			),
		).toHaveLength(1);
		expect(
			checkL2NamingInCode(
				"packages/indexer/src/x.ts",
				'const name = "decode.ft_transfer.v1"; // Stacks is a Bitcoin L2',
			),
		).toEqual([]);
	});

	test("decoder-checkpoint-naming enforces decode.<event>.v<major>", () => {
		expect(
			checkDecoderNamesInSource(
				"packages/indexer/src/decode/a.ts",
				'export const FOO_DECODER_NAME = "decode.foo.v1";',
			),
		).toEqual([]);
		expect(
			checkDecoderNamesInSource(
				"packages/indexer/src/decode/a.ts",
				'export const FOO_DECODER_NAME = "l2.foo.v1";',
			),
		).toHaveLength(1);
	});

	test("migration-plane-wrapper enforces onChainPlane / onControlPlane for new migrations", () => {
		expect(
			checkMigrationPlaneWrapping(
				"packages/shared/migrations/0241_test.ts",
				"await sql`ALTER TABLE accounts ADD COLUMN x int`.execute(db);",
			),
		).toHaveLength(1);
		expect(
			checkMigrationPlaneWrapping(
				"packages/shared/migrations/0241_test.ts",
				"await onControlPlane(() => sql`ALTER TABLE accounts ADD COLUMN x int`.execute(db));",
			),
		).toEqual([]);
		expect(
			checkMigrationPlaneWrapping(
				"packages/shared/migrations/0241_test.ts",
				"await sql`CREATE INDEX idx ON blocks (height)`.execute(db);",
			),
		).toHaveLength(1);
		expect(
			checkMigrationPlaneWrapping(
				"packages/shared/migrations/0241_test.ts",
				"await onChainPlane(() => sql`CREATE INDEX idx ON blocks (height)`.execute(db));",
			),
		).toEqual([]);
		expect(
			checkMigrationPlaneWrapping(
				"packages/shared/migrations/0050_old.ts",
				"await sql`ALTER TABLE accounts ADD COLUMN x int`.execute(db);",
			),
		).toEqual([]);
	});

	test("blog-rules flags em dashes, CodeSteps, budget overflows, slop, and allows code fences", () => {
		expect(
			checkBlogPost("post.mdx", "Plain text.\n```ts\n// ok — in fence\n```\n"),
		).toEqual([]);
		expect(
			checkBlogPost("post.mdx", "A sentence — with em dash."),
		).toHaveLength(1);
		expect(checkBlogPost("post.mdx", "<CodeSteps />")).toHaveLength(1);
		expect(
			checkBlogPost(
				"post.mdx",
				"<Sidenote n={1} /><Sidenote n={2} /><Sidenote n={3} /><Sidenote n={4} />",
			),
		).toHaveLength(1);
		expect(
			checkBlogPost("post.mdx", "Let us delve into Secondlayer vs Hiro."),
		).toHaveLength(2);
	});

	test("writing registry checks slug parity and dek word cap", () => {
		expect(
			checkWritingRegistry(["a"], [{ slug: "a", dek: "Short dek." }]),
		).toEqual([]);
		expect(
			checkWritingRegistry(
				["a", "b"],
				[{ slug: "a", dek: Array(31).fill("word").join(" ") }],
			),
		).toHaveLength(2);
	});

	test("web-test-policy rejects DOM testing-library and snapshots", () => {
		expect(
			checkWebTestPolicy(
				"apps/web/src/a.test.tsx",
				'import { render } from "@testing-library/react";',
			),
		).toHaveLength(1);
		expect(
			checkWebTestPolicy(
				"apps/web/src/a.test.ts",
				"expect(x).toMatchSnapshot();",
			),
		).toHaveLength(1);
		expect(
			checkWebTestPolicy("apps/web/src/a.test.ts", "expect(1 + 1).toBe(2);"),
		).toEqual([]);
	});

	test("no-x402-code catches reintroduction while exempting route-manifest.ts", () => {
		expect(
			checkX402InCode("packages/api/src/routes/foo.ts", "const x402 = true;"),
		).toHaveLength(1);
		expect(
			checkX402InCode(
				"packages/api/src/route-manifest.ts",
				'path: "/v1/x402/deposit"',
			),
		).toEqual([]);
	});

	test("docker-timeout-in-container flags host-side timeouts around docker exec and compose run", () => {
		expect(
			checkDockerTimeoutPlacement(
				"docker/scripts/a.sh",
				'out=$(timeout "$T" docker exec c bun run x.ts)',
			),
		).toHaveLength(1);
		expect(
			checkDockerTimeoutPlacement(
				"docker/scripts/a.sh",
				"out=$(cd d && timeout 60 docker compose run --rm svc bun x.ts)",
			),
		).toHaveLength(1);
		expect(
			checkDockerTimeoutPlacement(
				"docker/scripts/a.sh",
				'out=$(docker exec c timeout "$T" bun run x.ts)',
			),
		).toEqual([]);
	});

	test("no-stale-agent-boilerplate flags bun init CLAUDE.md and dead refs", () => {
		expect(
			checkStaleBoilerplate(
				"packages/stacks/CLAUDE.md",
				"Use Bun.serve() and bun:sqlite",
			),
		).toHaveLength(1);
		expect(
			checkStaleBoilerplate(
				".agents/skills/quality-of-life/SKILL.md",
				"@secondlayer/clarity-types",
			),
		).toHaveLength(1);
	});
});
