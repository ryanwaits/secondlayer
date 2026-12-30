import { isFieldOp } from "../ops.ts";
import type { SubgraphSchema } from "../types.ts";
import {
	type BlockMetaInput,
	type TxMeta,
	type WriteOp,
	withBlockUtcFields,
} from "./context.ts";

export const DEFAULT_SANDBOX_EVENT_TIMEOUT_MS: number = 50;
export const MAX_SANDBOX_EVENT_TIMEOUT_MS: number = 50;
export const MAX_SANDBOX_BATCH_TIMEOUT_MS: number = 2_000;

export type SandboxErrorCode =
	| "TIMEOUT"
	| "NONDETERMINISM"
	| "HANDLER_ERROR"
	| "READ_UNSUPPORTED_ON_SHARED";

export interface SandboxEventInput {
	sourceName: string;
	event: Record<string, unknown>;
	tx: TxMeta;
}

export interface SandboxBlockRequest {
	subgraphId: string;
	handlerCode: string;
	schema: SubgraphSchema;
	block: BlockMetaInput;
	events: SandboxEventInput[];
	timeoutMs: number;
}

export interface SandboxTxOps {
	txId: string;
	ops: WriteOp[];
}

export interface SandboxEventError {
	txId: string;
	sourceName: string;
	error: string;
}

export type SandboxBlockResponse =
	| {
			ok: true;
			ops: SandboxTxOps[];
			processed: number;
			errors: number;
			eventErrors?: SandboxEventError[];
	  }
	| {
			ok: false;
			error: string;
			code: SandboxErrorCode;
	  };

const RESERVED_TAG_KEYS = new Set([
	"__bigint",
	"__uint8array",
	"__date",
	"__escaped",
]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
	if (typeof value !== "object" || value === null || Array.isArray(value)) {
		return false;
	}
	const proto = Object.getPrototypeOf(value);
	return proto === Object.prototype || proto === null;
}

export function encodeSandboxValue(value: unknown): unknown {
	if (
		value === null ||
		value === undefined ||
		typeof value === "boolean" ||
		typeof value === "number" ||
		typeof value === "string"
	) {
		return value;
	}
	if (typeof value === "bigint") {
		return { __bigint: value.toString() };
	}
	if (value instanceof Uint8Array) {
		return {
			__uint8array: Buffer.from(
				value.buffer,
				value.byteOffset,
				value.byteLength,
			).toString("base64"),
		};
	}
	if (value instanceof Date) {
		return { __date: value.toISOString() };
	}
	if (Array.isArray(value)) {
		return value.map((item) => encodeSandboxValue(item));
	}
	if (isFieldOp(value)) {
		return {
			__sl_op: value.__sl_op,
			value: value.value === undefined ? null : encodeSandboxValue(value.value),
		};
	}
	if (typeof value === "object") {
		const entries = Object.entries(value as Record<string, unknown>);
		const encoded: Record<string, unknown> = {};
		for (const [k, v] of entries) {
			if (v !== undefined) {
				encoded[k] = encodeSandboxValue(v);
			}
		}
		const keys = Object.keys(encoded);
		if (keys.length === 1 && RESERVED_TAG_KEYS.has(keys[0] as string)) {
			return { __escaped: encoded };
		}
		return encoded;
	}
	throw new TypeError(`Unsupported sandbox IPC value type: ${typeof value}`);
}

export function decodeSandboxValue(value: unknown): unknown {
	if (
		value === null ||
		value === undefined ||
		typeof value === "boolean" ||
		typeof value === "number" ||
		typeof value === "string"
	) {
		return value;
	}
	if (Array.isArray(value)) {
		return value.map((item) => decodeSandboxValue(item));
	}
	if (isPlainObject(value)) {
		const keys = Object.keys(value);
		if (keys.length === 1) {
			const key = keys[0];
			if (key === "__bigint" && typeof value.__bigint === "string") {
				return BigInt(value.__bigint);
			}
			if (key === "__uint8array" && typeof value.__uint8array === "string") {
				return new Uint8Array(Buffer.from(value.__uint8array, "base64"));
			}
			if (key === "__date" && typeof value.__date === "string") {
				return new Date(value.__date);
			}
			if (key === "__escaped" && isPlainObject(value.__escaped)) {
				const out: Record<string, unknown> = {};
				for (const [k, v] of Object.entries(value.__escaped)) {
					out[k] = decodeSandboxValue(v);
				}
				return out;
			}
		}
		if (
			keys.length === 2 &&
			(value.__sl_op === "add" ||
				value.__sl_op === "min" ||
				value.__sl_op === "max" ||
				value.__sl_op === "once") &&
			"value" in value
		) {
			return {
				__sl_op: value.__sl_op,
				value: decodeSandboxValue(value.value),
			};
		}
		const out: Record<string, unknown> = {};
		for (const [k, v] of Object.entries(value)) {
			out[k] = decodeSandboxValue(v);
		}
		return out;
	}
	return value;
}

export function serializeSandboxJson(value: unknown): string {
	return JSON.stringify(encodeSandboxValue(value));
}

export function deserializeSandboxJson<T = unknown>(raw: string): T {
	return decodeSandboxValue(JSON.parse(raw)) as T;
}

export function parseSandboxBlockRequest(raw: unknown): SandboxBlockRequest {
	if (!isPlainObject(raw)) {
		throw new Error("SandboxBlockRequest must be an object");
	}
	if (typeof raw.subgraphId !== "string" || raw.subgraphId.length === 0) {
		throw new Error(
			"SandboxBlockRequest.subgraphId must be a non-empty string",
		);
	}
	if (typeof raw.handlerCode !== "string" || raw.handlerCode.length === 0) {
		throw new Error(
			"SandboxBlockRequest.handlerCode must be a non-empty string",
		);
	}
	if (!isPlainObject(raw.schema)) {
		throw new Error("SandboxBlockRequest.schema must be an object");
	}
	if (
		!isPlainObject(raw.block) ||
		typeof raw.block.height !== "number" ||
		typeof raw.block.hash !== "string" ||
		typeof raw.block.timestamp !== "number" ||
		typeof raw.block.burnBlockHeight !== "number"
	) {
		throw new Error("SandboxBlockRequest.block is invalid");
	}
	if (!Array.isArray(raw.events)) {
		throw new Error("SandboxBlockRequest.events must be an array");
	}
	const timeoutMs =
		typeof raw.timeoutMs === "number" &&
		Number.isFinite(raw.timeoutMs) &&
		raw.timeoutMs > 0
			? Math.min(Math.floor(raw.timeoutMs), MAX_SANDBOX_EVENT_TIMEOUT_MS)
			: DEFAULT_SANDBOX_EVENT_TIMEOUT_MS;

	const events: SandboxEventInput[] = raw.events.map((item, idx) => {
		if (!isPlainObject(item)) {
			throw new Error(`SandboxBlockRequest.events[${idx}] must be an object`);
		}
		if (typeof item.sourceName !== "string" || item.sourceName.length === 0) {
			throw new Error(
				`SandboxBlockRequest.events[${idx}].sourceName must be a non-empty string`,
			);
		}
		if (!isPlainObject(item.event)) {
			throw new Error(
				`SandboxBlockRequest.events[${idx}].event must be an object`,
			);
		}
		if (
			!isPlainObject(item.tx) ||
			typeof item.tx.txId !== "string" ||
			typeof item.tx.sender !== "string" ||
			typeof item.tx.type !== "string" ||
			typeof item.tx.status !== "string"
		) {
			throw new Error(`SandboxBlockRequest.events[${idx}].tx is invalid`);
		}
		return {
			sourceName: item.sourceName,
			event: item.event,
			tx: item.tx as unknown as TxMeta,
		};
	});

	return {
		subgraphId: raw.subgraphId,
		handlerCode: raw.handlerCode,
		schema: raw.schema as unknown as SubgraphSchema,
		block: withBlockUtcFields(raw.block as unknown as BlockMetaInput),
		events,
		timeoutMs,
	};
}
