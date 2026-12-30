import { expectTypeOf } from "expect-type";
import { defineSubgraph } from "./define.ts";
import type { InferContext } from "./define.ts";
import type { TypedSubgraphContext } from "./infer.ts";
import { add, max, min, once } from "./ops.ts";
import type { SubgraphSchema } from "./types.ts";

export const schema = {
	balances: {
		columns: {
			asset_identifier: { type: "text" },
			holder: { type: "principal" },
			amount: { type: "uint" },
			first_seen_height: { type: "uint" },
			last_active_height: { type: "uint" },
			first_day: { type: "text" },
			last_tx_id: { type: "text" },
			is_active: { type: "boolean", nullable: true },
		},
		uniqueKeys: [["asset_identifier", "holder"]],
	},
} as const satisfies SubgraphSchema;

function adjust(
	ctx: TypedSubgraphContext<typeof schema>,
	assetIdentifier: string,
	holder: string,
	delta: bigint,
): void {
	ctx.upsert(
		"balances",
		{ asset_identifier: assetIdentifier, holder },
		{
			amount: add(delta),
			first_seen_height: min(ctx.block.height),
			last_active_height: max(ctx.block.height),
			first_day: once(ctx.block.utcDate),
			last_tx_id: ctx.tx.txId,
		},
	);

	ctx.upsert(
		"balances",
		{ asset_identifier: assetIdentifier, holder },
		{
			amount: add(delta),
		},
	);

	// @ts-expect-error — unknown table
	ctx.upsert("nope", { holder }, { amount: add(delta) });
	// @ts-expect-error — unknown column
	ctx.upsert("balances", { holder }, { nope: add(delta) });
	// @ts-expect-error — add rejects non-numeric input
	ctx.upsert("balances", { holder }, { first_day: add("nope") });
	// @ts-expect-error — add rejected on text column
	ctx.upsert("balances", { holder }, { first_day: add(1n) });
	// @ts-expect-error — min rejected on boolean column
	ctx.upsert("balances", { holder }, { is_active: min(1) });
	// @ts-expect-error — min string rejected on uint column
	ctx.upsert("balances", { holder }, { amount: min("nope") });
}

export function _hoistedSchemaChecks(): void {
	const def = defineSubgraph({
		name: "balances",
		schema,
		sources: { xfer: { type: "ft_transfer" } },
		handlers: {
			xfer: (event, ctx) => {
				adjust(ctx, event.assetIdentifier, event.recipient, event.amount);
			},
		},
	});

	expectTypeOf<InferContext<typeof def>>().toEqualTypeOf<
		TypedSubgraphContext<typeof schema>
	>();
	void def;
}
