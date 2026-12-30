import { describe, expect, test } from "bun:test";
import { mdxToMarkdown, readDocsMarkdown } from "./docs-source";

describe("mdxToMarkdown", () => {
	test("strips top-level single-line and multiline imports while preserving fenced code imports", () => {
		const mdx = `import {
\tPackageReferencePage,
\tSdkClientSurface,
} from "../sdk-reference/sdk-reference";
import type {
\tMetadata,
} from "next";
import Foo from "./foo";

# SDK

\`\`\`ts
import { SecondLayer } from "@secondlayer/sdk";
import {
\tverifyBlock,
\tSecondlayerProofSource,
} from "@secondlayer/verify";
\`\`\`
`;
		const md = mdxToMarkdown(mdx);
		expect(md.startsWith("# SDK")).toBe(true);
		expect(md).not.toContain("PackageReferencePage");
		expect(md).not.toContain("sdk-reference");
		expect(md).not.toContain("Metadata");
		expect(md).not.toContain("./foo");
		expect(md).toContain('import { SecondLayer } from "@secondlayer/sdk";');
		expect(md).toContain('from "@secondlayer/verify";');
	});
});

describe("readDocsMarkdown", () => {
	test("/docs/sdk starts with # SDK without MDX import leaks and keeps TS imports", async () => {
		const md = await readDocsMarkdown("/docs/sdk");
		expect(md).not.toBeNull();
		expect(md?.startsWith("# SDK\n")).toBe(true);
		expect(md).not.toContain("PackageReferencePage");
		expect(md).not.toContain('from "../sdk-reference/sdk-reference"');
		expect(md).not.toContain("<blink>");
		expect(md).toContain('import { SecondLayer } from "@secondlayer/sdk";');
	});
});
