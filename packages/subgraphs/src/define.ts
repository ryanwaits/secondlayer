import type { EventForFilter } from "./events.ts";
import type { TypedSubgraphContext } from "./infer.ts";
import type {
	SubgraphDefinition,
	SubgraphFilter,
	SubgraphSchema,
} from "./types.ts";

type HandlerFn<F extends SubgraphFilter, S extends SubgraphSchema> = (
	event: EventForFilter<F>,
	ctx: TypedSubgraphContext<S>,
) => void | Promise<void>;

/**
 * Handlers keyed by source name, one per source. Each handler's `event` is
 * typed from the matching source's filter `type` (e.g. a `print_event` source
 * gives `event.topic: string`), and `ctx` is typed against the subgraph
 * `schema` (table names + row columns checked).
 */
export type TypedHandlers<
	Sources extends Record<string, SubgraphFilter>,
	S extends SubgraphSchema,
> = { [K in keyof Sources]-?: HandlerFn<Sources[K], S> };

/**
 * A subgraph definition that keeps `sources` and `schema` literals typed.
 *
 * Preserved for typed handlers and downstream query-client inference (`getSubgraph`).
 */
export type TypedSubgraphDefinition<
	Sources extends Record<string, SubgraphFilter>,
	S extends SubgraphSchema,
> = Omit<SubgraphDefinition, "sources" | "schema" | "handlers"> & {
	sources: Sources;
	schema: S;
	handlers: TypedHandlers<Sources, S>;
};

/**
 * Declares a subgraph and keeps its source and schema literal types.
 *
 * Handlers are typed per source, and the schema drives query-client inference.
 * It returns its argument unchanged.
 *
 * @example
 * ```ts
 * export default defineSubgraph({
 *   name: "my-subgraph",
 *   sources: { transfer: { type: "ft_transfer", assetIdentifier: "SP...::token" } },
 *   schema: { transfers: { columns: { amount: { type: "uint" } } } },
 *   handlers: {
 *     transfer: (event, ctx) => {
 *       // event: FtTransferPayload → event.amount is bigint, no cast
 *       ctx.insert("transfers", { amount: event.amount });
 *     },
 *   },
 * });
 * ```
 */
export function defineSubgraph<
	const Sources extends Record<string, SubgraphFilter>,
	const S extends SubgraphSchema,
>(
	def: TypedSubgraphDefinition<Sources, S>,
): TypedSubgraphDefinition<Sources, S> {
	return def;
}

/**
 * Typed handler context inferred from a subgraph definition.
 *
 * ```ts
 * const def = defineSubgraph({ … });
 * function credit(ctx: InferContext<typeof def>) { … }
 * ```
 */
export type InferContext<D> = D extends {
	schema: infer S extends SubgraphSchema;
}
	? TypedSubgraphContext<S>
	: never;
