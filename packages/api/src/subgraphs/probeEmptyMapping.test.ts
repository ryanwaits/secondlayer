import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { InferredTopicSchema } from "@secondlayer/subgraphs";
import { probeEmptyMapping } from "./probeEmptyMapping.ts";

const uintField = (name: string) => ({
	name,
	camel_name: name,
	clarity_type: "uint",
	ts_type: "bigint",
	column_type: "uint" as const,
	always_present: true,
});

const actionGroup = (topic: string, fields: string[]): InferredTopicSchema => ({
	topic,
	discriminant: "action",
	count: 1,
	first_height: 1,
	last_height: 2,
	non_tuple: false,
	fields: fields.map(uintField),
});

const lookup = async () => ({
	topics: [
		actionGroup("swap-x-for-y", ["dx"]),
		actionGroup("swap-y-for-x", ["dy"]),
	],
});

let dir: string;
beforeAll(() => {
	dir = mkdtempSync(join(tmpdir(), "probe-action-"));
});
afterAll(() => {
	rmSync(dir, { recursive: true, force: true });
});

function handlerFile(name: string, body: string): string {
	const path = join(dir, `${name}.mjs`);
	writeFileSync(
		path,
		`export default {
  sources: { swap: { type: "print_event", contractId: "SP1.amm", where: { action: "swap-x-for-y" } } },
  schema: { swaps: { columns: { topic: { type: "text" }, dx: { type: "uint" } } } },
  handlers: { swap: (event, ctx) => { ${body} } },
};`,
	);
	return path;
}

const def = {
	sources: {
		swap: {
			type: "print_event" as const,
			contractId: "SP1.amm",
			where: { action: "swap-x-for-y" },
		},
	},
	schema: { swaps: { columns: {} } },
} as never;

describe("probeEmptyMapping on action sources", () => {
	it("passes a handler that writes from the action's fields", async () => {
		const result = await probeEmptyMapping({
			def,
			handlerPath: handlerFile(
				"ok",
				`ctx.insert("swaps", { topic: event.data.action, dx: event.data.dx });`,
			),
			schemaLookup: lookup,
		});
		expect(result).toEqual({
			ok: true,
			skipped: false,
			matched: 1,
			written: 1,
		});
	});

	it("samples only the action the source selects", async () => {
		const result = await probeEmptyMapping({
			def,
			handlerPath: handlerFile(
				"only-matching",
				`if (event.data.action !== "swap-x-for-y") throw new Error("wrong action"); ctx.insert("swaps", { topic: event.data.action, dx: event.data.dx });`,
			),
			schemaLookup: lookup,
		});
		expect(result).toMatchObject({ ok: true, matched: 1, written: 1 });
	});

	it("flags a handler that reads a field the action never carried", async () => {
		const result = await probeEmptyMapping({
			def,
			handlerPath: handlerFile(
				"empty",
				`if (event.data.dy !== undefined) ctx.insert("swaps", { topic: "x", dx: event.data.dy });`,
			),
			schemaLookup: lookup,
		});
		expect(result).toMatchObject({
			ok: false,
			code: "EMPTY_MAPPING",
			matched: 1,
		});
	});
});
