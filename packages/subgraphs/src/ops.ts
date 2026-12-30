/** Supported upsert field operation kinds. */
export type FieldOpKind = "add" | "min" | "max" | "once";

/** Serializable field operation wrapper for upsert values. */
export interface FieldOp<Kind extends FieldOpKind = FieldOpKind, T = unknown> {
	readonly __sl_op: Kind;
	readonly value: T;
}

/** Adds a signed numeric delta on conflict. */
export function add<T extends bigint | number>(value: T): FieldOp<"add", T> {
	return { __sl_op: "add", value };
}

/** Keeps the smaller value on conflict. */
export function min<T extends bigint | number | string>(
	value: T,
): FieldOp<"min", T> {
	return { __sl_op: "min", value };
}

/** Keeps the larger value on conflict. */
export function max<T extends bigint | number | string>(
	value: T,
): FieldOp<"max", T> {
	return { __sl_op: "max", value };
}

/** Sets a value on insert and preserves it on conflict. */
export function once<T>(value: T): FieldOp<"once", T> {
	return { __sl_op: "once", value };
}

/** Returns true when a value is an upsert field operation. */
export function isFieldOp(
	value: unknown,
): value is FieldOp<FieldOpKind, unknown> {
	if (typeof value !== "object" || value === null || Array.isArray(value)) {
		return false;
	}
	const op = (value as Record<string, unknown>).__sl_op;
	return (
		(op === "add" || op === "min" || op === "max" || op === "once") &&
		"value" in value &&
		Object.keys(value).length === 2
	);
}
