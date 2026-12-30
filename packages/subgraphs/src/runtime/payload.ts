import { normalizeMemoHex } from "@secondlayer/shared/streams-rows";
import {
	clarityValueToJS,
	deserializeCV,
	toCamelCase,
} from "@secondlayer/stacks/clarity";
import { camelizeKeys } from "../print-schema.ts";
import type { ContractCallFilter, SubgraphFilter } from "../types.ts";
import { decodeClarityValue, decodeEventData } from "./clarity.ts";
import { type MatchedTx, printContractId } from "./source-matcher.ts";

export function decodeFunctionArgs(args: unknown): unknown[] {
	let parsed = args;
	if (typeof parsed === "string") {
		try {
			parsed = JSON.parse(parsed);
		} catch {
			return [];
		}
	}
	if (!Array.isArray(parsed)) return [];
	return parsed.map((arg) => {
		if (typeof arg === "string") return decodeClarityValue(arg);
		return arg;
	});
}

export function decodeRawResult(raw: unknown): unknown {
	if (typeof raw === "string" && raw.length > 2) {
		return decodeClarityValue(raw);
	}
	return null;
}

function decodeRawHex(hex: string): unknown {
	if (hex.startsWith("0x") && hex.length > 2) {
		return decodeClarityValue(hex);
	}
	return hex;
}

/**
 * Decode a state-write hex value against the type the source `abi` declares
 * for that map key/value or data-var, so runtime values equal the types
 * `MapWritePayload` / `VarSetPayload` promise (camelCase tuple keys, wrapped
 * optionals and responses). Falls back to the untyped {@link decodeRawHex}
 * when there is no declared type or the hex does not decode.
 */
export function decodeStateHex(hex: string, abiType: unknown): unknown {
	if (abiType === undefined || !hex.startsWith("0x") || hex.length <= 2) {
		return decodeRawHex(hex);
	}
	try {
		const decode = clarityValueToJS as unknown as (
			type: unknown,
			cv: unknown,
		) => unknown;
		return decode(abiType, deserializeCV(hex.slice(2)));
	} catch {
		return decodeRawHex(hex);
	}
}

export function mapAbiTypes(filter: SubgraphFilter, name: string): unknown[] {
	const abi = "abi" in filter ? filter.abi : undefined;
	const def = abi?.maps?.find((m) => m.name === name);
	return def ? [def.key, def.value] : [];
}

function safeBigInt(val: unknown): bigint {
	if (typeof val === "bigint") return val;
	if (typeof val === "number") return BigInt(val);
	if (typeof val === "string") {
		try {
			return BigInt(val);
		} catch {
			return 0n;
		}
	}
	return 0n;
}

/**
 * Build the named, ABI-decoded `event.input` for a contract_call source that
 * declares an `abi`. Each function arg is decoded via `clarityValueToJS` so the
 * values match the types `ExtractFunctionArgs` promises (Uint8Array buffers,
 * camelCase tuple keys, wrapped responses). Returns undefined when no abi /
 * function match, leaving handlers with the positional `args` only.
 */
export function buildContractCallInput(
	filter: ContractCallFilter,
	tx: MatchedTx["tx"],
): Record<string, unknown> | undefined {
	const abi = filter.abi;
	const fnName = tx.function_name;
	if (!abi || !fnName) return undefined;
	const fn = abi.functions?.find((f) => f.name === fnName);
	if (!fn || !Array.isArray(fn.args)) return undefined;

	let rawArgs: unknown = tx.function_args;
	if (typeof rawArgs === "string") {
		try {
			rawArgs = JSON.parse(rawArgs);
		} catch {
			return undefined;
		}
	}
	if (!Array.isArray(rawArgs)) return undefined;

	const decodeArg = clarityValueToJS as unknown as (
		type: unknown,
		cv: unknown,
	) => unknown;
	const input: Record<string, unknown> = {};
	fn.args.forEach((arg, i) => {
		const hex = rawArgs[i];
		if (typeof hex !== "string") return;
		try {
			const clean = hex.startsWith("0x") ? hex.slice(2) : hex;
			input[toCamelCase(arg.name)] = decodeArg(arg.type, deserializeCV(clean));
		} catch {}
	});
	return input;
}

/**
 * Build a typed event payload based on the source filter type.
 * Returns the payload the handler will receive.
 */
export function buildEventPayload(
	filter: SubgraphFilter,
	tx: MatchedTx["tx"],
	event: MatchedTx["events"][0] | null,
): Record<string, unknown> {
	const txMeta = {
		txId: tx.tx_id,
		sender: tx.sender,
		type: tx.type,
		status: tx.status,
		contractId: tx.contract_id ?? null,
		functionName: tx.function_name ?? null,
	};

	if (!event) {
		switch (filter.type) {
			case "contract_call": {
				const input = buildContractCallInput(filter, tx);
				return {
					type: "contract_call",
					contractId: tx.contract_id ?? "",
					functionName: tx.function_name ?? "",
					sender: tx.sender,
					args: decodeFunctionArgs(tx.function_args),
					...(input !== undefined ? { input } : {}),
					result: decodeRawResult(tx.raw_result),
					resultHex: tx.raw_result ?? null,
					tx: txMeta,
				};
			}
			case "contract_deploy":
				return {
					contractId: tx.contract_id ?? "",
					deployer: tx.sender,
					tx: txMeta,
				};
			default:
				return { tx: txMeta };
		}
	}

	const decoded = decodeEventData(event.data) as Record<string, unknown>;

	switch (filter.type) {
		case "ft_transfer":
			return {
				sender: decoded.sender as string,
				recipient: decoded.recipient as string,
				amount: safeBigInt(decoded.amount),
				assetIdentifier: decoded.asset_identifier as string,
				tx: txMeta,
			};
		case "ft_mint":
			return {
				recipient: decoded.recipient as string,
				amount: safeBigInt(decoded.amount),
				assetIdentifier: decoded.asset_identifier as string,
				tx: txMeta,
			};
		case "ft_burn":
			return {
				sender: decoded.sender as string,
				amount: safeBigInt(decoded.amount),
				assetIdentifier: decoded.asset_identifier as string,
				tx: txMeta,
			};

		case "nft_transfer":
			return {
				sender: decoded.sender as string,
				recipient: decoded.recipient as string,
				tokenId: decoded.raw_value ?? decoded.value,
				assetIdentifier: decoded.asset_identifier as string,
				tx: txMeta,
			};
		case "nft_mint":
			return {
				recipient: decoded.recipient as string,
				tokenId: decoded.raw_value ?? decoded.value,
				assetIdentifier: decoded.asset_identifier as string,
				tx: txMeta,
			};
		case "nft_burn":
			return {
				sender: decoded.sender as string,
				tokenId: decoded.raw_value ?? decoded.value,
				assetIdentifier: decoded.asset_identifier as string,
				tx: txMeta,
			};

		case "stx_transfer":
			return {
				sender: decoded.sender as string,
				recipient: decoded.recipient as string,
				amount: safeBigInt(decoded.amount),
				memo: normalizeMemoHex(decoded.memo) ?? "",
				tx: txMeta,
			};
		case "stx_mint":
			return {
				recipient: decoded.recipient as string,
				amount: safeBigInt(decoded.amount),
				tx: txMeta,
			};
		case "stx_burn":
			return {
				sender: decoded.sender as string,
				amount: safeBigInt(decoded.amount),
				tx: txMeta,
			};
		case "stx_lock":
			return {
				lockedAddress: decoded.locked_address as string,
				lockedAmount: safeBigInt(decoded.locked_amount),
				unlockHeight: safeBigInt(decoded.unlock_height),
				tx: txMeta,
			};

		case "print_event": {
			const rawHex = (event.data as Record<string, unknown> | null)?.raw_value;
			const rawValue =
				typeof rawHex === "string" && rawHex.startsWith("0x")
					? rawHex.length > 10
						? decoded.raw_value
						: decodeClarityValue(rawHex)
					: decoded.value;
			const clarityObj =
				rawValue && typeof rawValue === "object" && !Array.isArray(rawValue)
					? (rawValue as Record<string, unknown>)
					: null;
			const topic = clarityObj?.topic
				? String(clarityObj.topic)
				: ((decoded.topic as string) ?? "");
			const { topic: _, ...rest } = clarityObj ?? {};
			const data =
				Object.keys(rest).length > 0
					? (camelizeKeys(rest) as Record<string, unknown>)
					: rawValue && typeof rawValue !== "object"
						? rawValue
						: {};
			return {
				contractId: printContractId(decoded) ?? tx.contract_id ?? "",
				topic,
				data: data ?? {},
				tx: txMeta,
			};
		}

		case "contract_call": {
			const ccRawHex = (event.data as Record<string, unknown> | null)
				?.raw_value;
			const normalized =
				typeof ccRawHex === "string" && ccRawHex.startsWith("0x")
					? { ...decoded, value: decodeClarityValue(ccRawHex) }
					: decoded;
			const input = buildContractCallInput(filter, tx);
			return {
				...normalized,
				type: "contract_call",
				_eventType: event.type,
				contractId: tx.contract_id ?? "",
				functionName: tx.function_name ?? "",
				sender: tx.sender,
				args: decodeFunctionArgs(tx.function_args),
				...(input !== undefined ? { input } : {}),
				result: decodeRawResult(tx.raw_result),
				resultHex: tx.raw_result ?? null,
				tx: txMeta,
			};
		}

		case "contract_deploy":
			return {
				contractId: tx.contract_id ?? "",
				deployer: tx.sender,
				tx: txMeta,
			};

		case "nested_contract_call": {
			const data = (event.data ?? {}) as Record<string, unknown>;
			const argsHex = Array.isArray(data.function_args)
				? data.function_args.filter((a): a is string => typeof a === "string")
				: [];
			return {
				contractId: printContractId(data) ?? "",
				sender: typeof data.sender === "string" ? data.sender : null,
				caller: typeof data.caller === "string" ? data.caller : "",
				functionName:
					typeof data.function_name === "string" ? data.function_name : "",
				args: decodeFunctionArgs(argsHex),
				arguments: argsHex,
				rawResult: typeof data.raw_result === "string" ? data.raw_result : "",
				result: decodeRawResult(data.raw_result),
				tx: txMeta,
			};
		}
		case "var_set": {
			const data = (event.data ?? {}) as Record<string, unknown>;
			const rawValue = typeof data.raw_value === "string" ? data.raw_value : "";
			const varName = typeof data.var_name === "string" ? data.var_name : "";
			const abi = "abi" in filter ? filter.abi : undefined;
			const varType = abi?.variables?.find((v) => v.name === varName)?.type;
			return {
				contractId: printContractId(data) ?? "",
				varName,
				rawValue,
				value: decodeStateHex(rawValue, varType),
				tx: txMeta,
			};
		}
		case "map_set":
		case "map_insert": {
			const data = (event.data ?? {}) as Record<string, unknown>;
			const rawKey = typeof data.raw_key === "string" ? data.raw_key : "";
			const rawValue = typeof data.raw_value === "string" ? data.raw_value : "";
			const map = typeof data.map_name === "string" ? data.map_name : "";
			const [keyType, valueType] = mapAbiTypes(filter, map);
			return {
				contractId: printContractId(data) ?? "",
				map,
				rawKey,
				key: decodeStateHex(rawKey, keyType),
				rawValue,
				value: decodeStateHex(rawValue, valueType),
				tx: txMeta,
			};
		}
		case "map_delete": {
			const data = (event.data ?? {}) as Record<string, unknown>;
			const rawKey = typeof data.raw_key === "string" ? data.raw_key : "";
			const map = typeof data.map_name === "string" ? data.map_name : "";
			return {
				contractId: printContractId(data) ?? "",
				map,
				rawKey,
				key: decodeStateHex(rawKey, mapAbiTypes(filter, map)[0]),
				tx: txMeta,
			};
		}

		default:
			return {
				...decoded,
				_eventType: event.type,
				tx: txMeta,
			};
	}
}
