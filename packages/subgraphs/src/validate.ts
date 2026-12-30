import { PrintWhereSchema } from "@secondlayer/shared/schemas/webhooks";
import { z } from "zod";
import { parseAndValidateGeneratedExpr } from "./schema/generated-expr.ts";
import type {
	ColumnType,
	SubgraphColumn,
	SubgraphDefinition,
	SubgraphFilter,
	SubgraphSchema,
	SubgraphTable,
} from "./types.ts";

export const SubgraphNameSchema: z.ZodType<string> = z
	.string()
	.min(1)
	// `subgraph_<name>` must fit Postgres' 63-byte identifier limit.
	.max(54)
	.regex(
		/^[a-z][a-z0-9-]*$/,
		"Must start with lowercase letter, contain only lowercase alphanumeric and hyphens",
	);

/**
 * A safe SQL identifier (table or column name). Mirrors the runtime guard in
 * runtime/context.ts (validateColumnName) so the schema validator can never
 * accept a name the runtime would reject — and closes the deploy-time DDL
 * injection path in schema/generator.ts, which interpolates these names raw.
 */
export const SqlIdentifierSchema: z.ZodType<string> = z
	.string()
	.min(1)
	.max(63) // Postgres truncates identifiers > 63 bytes; reject rather than collide.
	.regex(
		/^[a-z_][a-z0-9_]*$/i,
		"Must be a valid SQL identifier: start with a letter or underscore, then letters/digits/underscores only",
	);

export const ColumnTypeSchema: z.ZodType<ColumnType> = z.enum([
	"text",
	"uint",
	"int",
	"principal",
	"boolean",
	"timestamp",
	"jsonb",
]);

/**
 * One declared print field: a bare column type, or a composite (optional,
 * nested tuple, list). Recursive — real print payloads nest, and a vocabulary
 * that could only say `"jsonb"` is what let a flat-field declaration pass
 * while every event decoded to null.
 */
export const PrintFieldSchema: z.ZodType<unknown> = z.lazy(() =>
	z.union([
		ColumnTypeSchema,
		z.object({ type: PrintFieldSchema, optional: z.literal(true) }),
		z.object({ tuple: z.record(z.string(), PrintFieldSchema) }),
		z.object({ list: PrintFieldSchema }),
	]),
);

const AbiTypeSchema: z.ZodType<unknown> = z.lazy(() =>
	z.union([
		z.string(),
		z.object({ buff: z.object({ length: z.number() }) }),
		z.object({ "string-ascii": z.object({ length: z.number() }) }),
		z.object({ "string-utf8": z.object({ length: z.number() }) }),
		z.object({ optional: AbiTypeSchema }),
		z.object({
			list: z.object({ type: AbiTypeSchema, length: z.number() }),
		}),
		z.object({
			tuple: z.array(z.object({ name: z.string(), type: AbiTypeSchema })),
		}),
		z.object({
			response: z.object({ ok: AbiTypeSchema, error: AbiTypeSchema }),
		}),
	]),
);

/**
 * The canonical `AbiContract` shape, validated at deploy time.
 *
 * This used to be `z.record(z.string(), z.any())`, which accepted a raw
 * Hiro/Clarinet ABI (`read_only` access, `buffer` types, outputs wrapped as
 * `{ type: … }`) and let it through — the deploy succeeded and `event.input`
 * then mis-decoded at RUNTIME, per event, forever. Reject it here instead,
 * and name the fix: run it through `normalizeAbi` from
 * `@secondlayer/stacks/clarity`.
 */
export const AbiContractSchema: z.ZodType<unknown> = z.object({
	functions: z.array(
		z.object({
			name: z.string(),
			access: z.enum(["public", "read-only", "private"], {
				message:
					"ABI access must be public | read-only | private — a raw Hiro/Clarinet ABI uses `read_only`. Use `read-only` with a hyphen, or let `secondlayer subgraphs deploy` fill in the abi.",
			}),
			args: z.array(z.object({ name: z.string(), type: AbiTypeSchema })),
			// Canonical shape is a bare AbiType; raw ABIs wrap it as `{ type: … }`.
			outputs: AbiTypeSchema,
		}),
	),
	maps: z.array(z.unknown()).optional(),
	variables: z.array(z.unknown()).optional(),
	fungible_tokens: z.array(z.unknown()).optional(),
	non_fungible_tokens: z.array(z.unknown()).optional(),
	implemented_traits: z.array(z.unknown()).optional(),
	defined_traits: z.array(z.unknown()).optional(),
});

export const SubgraphColumnSchema: z.ZodType<SubgraphColumn> = z.object({
	type: ColumnTypeSchema,
	nullable: z.boolean().optional(),
	indexed: z.boolean().optional(),
	search: z.boolean().optional(),
	unique: z.boolean().optional(),
	default: z.union([z.string(), z.number(), z.boolean()]).optional(),
	generated: z.string().optional(),
}) as z.ZodType<SubgraphColumn>;

export const SubgraphTableSchema: z.ZodType<SubgraphTable> = z
	.object({
		columns: z
			.record(SqlIdentifierSchema, SubgraphColumnSchema)
			.refine(
				(c) => Object.keys(c).length > 0,
				"Table must have at least one column",
			),
		indexes: z.array(z.array(SqlIdentifierSchema)).optional(),
		uniqueKeys: z.array(z.array(SqlIdentifierSchema)).optional(),
	})
	.superRefine((table, ctx) => {
		const generatedCols = new Set<string>();
		const nonGeneratedCols = new Set<string>();
		for (const [colName, col] of Object.entries(table.columns)) {
			if (col.generated !== undefined) {
				generatedCols.add(colName);
			} else {
				nonGeneratedCols.add(colName);
			}
		}
		for (const [colName, col] of Object.entries(table.columns)) {
			if (col.generated === undefined) continue;
			if (col.default !== undefined) {
				ctx.addIssue({
					code: "custom",
					path: ["columns", colName, "default"],
					message: `Generated column "${colName}" cannot also specify default`,
				});
			}
			if (col.unique) {
				ctx.addIssue({
					code: "custom",
					path: ["columns", colName, "unique"],
					message: `Generated column "${colName}" cannot be marked unique`,
				});
			}
			try {
				parseAndValidateGeneratedExpr(col.generated, nonGeneratedCols, {
					generatedColumns: generatedCols,
				});
			} catch (err) {
				ctx.addIssue({
					code: "custom",
					path: ["columns", colName, "generated"],
					message: err instanceof Error ? err.message : String(err),
				});
			}
		}
		for (let i = 0; i < (table.uniqueKeys?.length ?? 0); i++) {
			const tuple = table.uniqueKeys?.[i] ?? [];
			for (const colName of tuple) {
				if (generatedCols.has(colName)) {
					ctx.addIssue({
						code: "custom",
						path: ["uniqueKeys", i],
						message: `Generated column "${colName}" cannot appear in uniqueKeys`,
					});
				}
			}
		}
	}) as z.ZodType<SubgraphTable>;

export const SubgraphSchemaSchema: z.ZodType<Record<string, SubgraphTable>> = z
	.record(SqlIdentifierSchema, SubgraphTableSchema)
	.refine(
		(s) => Object.keys(s).length > 0,
		"Schema must have at least one table",
	) as z.ZodType<Record<string, SubgraphTable>>;

export const VALID_FILTER_TYPES = [
	"stx_transfer",
	"stx_mint",
	"stx_burn",
	"stx_lock",
	"ft_transfer",
	"ft_mint",
	"ft_burn",
	"nft_transfer",
	"nft_mint",
	"nft_burn",
	"contract_call",
	"contract_deploy",
	"print_event",
	"nested_contract_call",
	"var_set",
	"map_set",
	"map_insert",
	"map_delete",
] as const;

/** A contract id, or a set of them (max 20, matching the Index API cap). */
const contractIdField = z.union([
	z.string(),
	z.array(z.string()).min(1).max(20),
]);

const traitScope = { trait: z.string().optional() };
const factoryScope = {
	factory: z
		.object({ from: z.string().min(1), field: z.string().min(1) })
		.strict()
		.optional(),
};
const amountRange = {
	minAmount: z.bigint().optional(),
	maxAmount: z.bigint().optional(),
};

/**
 * A REAL discriminated union — one member per source type, each `.strict()`
 * with only the fields that type actually supports.
 *
 * It used to be one flat object with every field optional, so
 * `{ type: "contract_deploy", assetIdentifier: "SP…", minAmount: 1n }`
 * validated clean at deploy and then matched nothing, forever. The runtime
 * union already knew better; only the validator didn't.
 */
const SubgraphFilterUnion = z.discriminatedUnion("type", [
	z
		.object({
			type: z.literal("stx_transfer"),
			sender: z.string().optional(),
			recipient: z.string().optional(),
			...amountRange,
		})
		.strict(),
	z
		.object({
			type: z.literal("stx_mint"),
			recipient: z.string().optional(),
			minAmount: z.bigint().optional(),
		})
		.strict(),
	z
		.object({
			type: z.literal("stx_burn"),
			sender: z.string().optional(),
			minAmount: z.bigint().optional(),
		})
		.strict(),
	z
		.object({
			type: z.literal("stx_lock"),
			lockedAddress: z.string().optional(),
			minAmount: z.bigint().optional(),
		})
		.strict(),
	z
		.object({
			type: z.literal("ft_transfer"),
			assetIdentifier: z.string().optional(),
			sender: z.string().optional(),
			recipient: z.string().optional(),
			minAmount: z.bigint().optional(),
			...traitScope,
		})
		.strict(),
	z
		.object({
			type: z.literal("ft_mint"),
			assetIdentifier: z.string().optional(),
			recipient: z.string().optional(),
			minAmount: z.bigint().optional(),
			...traitScope,
		})
		.strict(),
	z
		.object({
			type: z.literal("ft_burn"),
			assetIdentifier: z.string().optional(),
			sender: z.string().optional(),
			minAmount: z.bigint().optional(),
			...traitScope,
		})
		.strict(),
	z
		.object({
			type: z.literal("nft_transfer"),
			assetIdentifier: z.string().optional(),
			sender: z.string().optional(),
			recipient: z.string().optional(),
			...traitScope,
		})
		.strict(),
	z
		.object({
			type: z.literal("nft_mint"),
			assetIdentifier: z.string().optional(),
			recipient: z.string().optional(),
			...traitScope,
		})
		.strict(),
	z
		.object({
			type: z.literal("nft_burn"),
			assetIdentifier: z.string().optional(),
			sender: z.string().optional(),
			...traitScope,
		})
		.strict(),
	z
		.object({
			type: z.literal("contract_call"),
			contractId: contractIdField.optional(),
			functionName: z.string().optional(),
			caller: z.string().optional(),
			abi: AbiContractSchema.optional(),
			...traitScope,
			...factoryScope,
		})
		.strict(),
	z
		.object({
			type: z.literal("contract_deploy"),
			deployer: z.string().optional(),
			contractName: z.string().optional(),
		})
		.strict(),
	z
		.object({
			type: z.literal("print_event"),
			contractId: contractIdField.optional(),
			topic: z.string().optional(),
			where: PrintWhereSchema.optional(),
			prints: z
				.record(z.string(), z.record(z.string(), PrintFieldSchema))
				.optional(),
			...traitScope,
			...factoryScope,
		})
		.strict(),
	z
		.object({
			type: z.literal("nested_contract_call"),
			contractId: contractIdField.optional(),
			functionName: z.string().optional(),
			caller: z.string().optional(),
			sender: z.string().optional(),
			...traitScope,
			...factoryScope,
		})
		.strict(),
	z
		.object({
			type: z.literal("var_set"),
			contractId: contractIdField.optional(),
			varName: z.string().optional(),
			abi: AbiContractSchema.optional(),
			...traitScope,
			...factoryScope,
		})
		.strict(),
	z
		.object({
			type: z.literal("map_set"),
			contractId: contractIdField.optional(),
			map: z.string().optional(),
			abi: AbiContractSchema.optional(),
			...traitScope,
			...factoryScope,
		})
		.strict(),
	z
		.object({
			type: z.literal("map_insert"),
			contractId: contractIdField.optional(),
			map: z.string().optional(),
			abi: AbiContractSchema.optional(),
			...traitScope,
			...factoryScope,
		})
		.strict(),
	z
		.object({
			type: z.literal("map_delete"),
			contractId: contractIdField.optional(),
			map: z.string().optional(),
			abi: AbiContractSchema.optional(),
			...traitScope,
			...factoryScope,
		})
		.strict(),
]);

/**
 * `trait` and `contractId` compose rather than conflict: the matcher ANDs
 * them, so the pair means "contracts conforming to this trait, narrowed to
 * these ids". (The Index READ API refuses the combination because its query
 * planner picks one index path — that's an API constraint, not a semantic
 * one, and subgraph sources are not bound by it.)
 */
export const SubgraphFilterSchema: z.ZodType<SubgraphFilter> =
	SubgraphFilterUnion as unknown as z.ZodType<SubgraphFilter>;

function hasPinnedContractId(
	contractId: string | readonly string[] | undefined,
): boolean {
	if (typeof contractId === "string") return contractId.length > 0;
	if (Array.isArray(contractId)) return contractId.length > 0;
	return false;
}

function refineDeployGates(
	def: {
		sources: Record<string, SubgraphFilter>;
		handlers: Record<string, unknown>;
		schema: SubgraphSchema;
	},
	ctx: z.RefinementCtx,
): void {
	for (const [name, filter] of Object.entries(def.sources)) {
		if (filter.type === "print_event") {
			// Trait / unpinned (no contractId) may omit prints — no single schema.
			const pinned = hasPinnedContractId(filter.contractId) && !filter.trait;
			if (pinned) {
				const prints = filter.prints;
				if (
					prints === undefined ||
					typeof prints !== "object" ||
					Object.keys(prints).length === 0
				) {
					ctx.addIssue({
						code: "custom",
						path: ["sources", name, "prints"],
						message: `print_event source "${name}" has no prints map — field names would be untyped and empty tables would typecheck. Declare prints from index_print_schema / create --from-contract.`,
					});
				}
			}
		}
		if (filter.type === "contract_call" && filter.functionName !== undefined) {
			if (filter.abi === undefined) {
				ctx.addIssue({
					code: "custom",
					path: ["sources", name, "abi"],
					message: `contract_call source "${name}" has functionName but no abi. \`secondlayer subgraphs deploy\` fills it in from the deployed contract; otherwise paste a literal abi object on the source.`,
				});
			}
		}
	}

	for (const name of Object.keys(def.sources)) {
		if (def.handlers[name] == null) {
			ctx.addIssue({
				code: "custom",
				path: ["handlers", name],
				message: `source "${name}" has no handler. Add handlers.${name}, or its events are skipped and the table stays empty.`,
			});
		}
	}
}

export const SubgraphDefinitionSchema: z.ZodType<SubgraphDefinition> = z
	.object({
		name: SubgraphNameSchema,
		description: z.string().optional(),
		startBlock: z.number().int().nonnegative().optional(),
		// 'concurrent' = tip-first deploy: go live at tip immediately, fill
		// history via a background backfill. Only safe for order-tolerant
		// handlers (commutative or insert-only writes).
		backfillMode: z.enum(["blocking", "concurrent"]).optional(),
		sources: z
			.record(z.string(), SubgraphFilterSchema)
			.refine(
				(s) => Object.keys(s).length > 0,
				"Must have at least one source",
			),
		schema: SubgraphSchemaSchema,
		handlers: z.record(z.string(), z.any()),
	})
	.superRefine((def, ctx) => {
		refineDeployGates(
			def as {
				sources: Record<string, SubgraphFilter>;
				handlers: Record<string, unknown>;
				schema: SubgraphSchema;
			},
			ctx,
		);
	}) as unknown as z.ZodType<SubgraphDefinition>;

/**
 * Validates a subgraph definition and returns the parsed result.
 *
 * It throws when the definition is invalid.
 */
export function validateSubgraphDefinition(def: unknown): SubgraphDefinition {
	return SubgraphDefinitionSchema.parse(def);
}

/**
 * Lists the fields each source filter type accepts.
 *
 * The list is derived from {@link SubgraphFilterSchema}. Agent-facing surfaces
 * such as the MCP filters reference used to keep a parallel copy by hand;
 * deriving it means adding a field to a filter can never leave the
 * documentation behind.
 */
export function filterFieldsByType(): Array<{
	type: string;
	fields: string[];
}> {
	// Read the UNION directly (SubgraphFilterSchema wraps it in superRefine).
	// biome-ignore lint/suspicious/noExplicitAny: reading zod's internal option shapes
	const options = (SubgraphFilterUnion as any)?._def?.options ?? [];
	const out: Array<{ type: string; fields: string[] }> = [];
	for (const option of options) {
		const shape = option?.shape ?? option?._def?.shape;
		if (!shape) continue;
		const literal =
			shape.type?._def?.values?.[0] ?? shape.type?._def?.value ?? undefined;
		if (typeof literal !== "string") continue;
		out.push({
			type: literal,
			fields: Object.keys(shape).filter((k) => k !== "type"),
		});
	}
	return out;
}
