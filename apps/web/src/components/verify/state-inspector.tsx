"use client";

import { readDocsKey } from "@/lib/code/docs-key-store";
import { PUBLIC_API_URL } from "@/lib/public-api";
import {
	type ProvenWrite,
	type WriteGroup,
	contractName,
	groupWrites,
	parseInspectRef,
	sentAsAnother,
	shortPrincipal,
} from "@/lib/state-inspect";
import { type FormEvent, type ReactNode, useId, useState } from "react";

const DEFAULT_REF =
	"0xe8b2ac705dcbb35d487a4efd7a0fe384bbad1d1d97ea970410ad82a3cd0d9daf";
const WRITE_TYPES = ["map_set", "map_insert", "map_delete", "var_set"] as const;

type NestedCall = {
	event_index: number;
	contract_id: string;
	function_name: string;
	sender: string | null;
	caller: string;
};

type StateWrite = {
	event_index: number;
	event_type: (typeof WRITE_TYPES)[number];
	contract_id: string;
	map?: string;
	var_name?: string;
	decoded?: { key?: unknown; value?: unknown };
};

type OuterCall = {
	tx_id: string;
	block_height: number;
	sender: string;
	status: string;
	contract_call?: { contract_id: string; function_name: string } | null;
};

type View =
	| { kind: "idle"; hint?: string }
	| { kind: "loading" }
	| { kind: "needs-key" }
	| { kind: "block"; height: number; groups: WriteGroup[]; total: number }
	| {
			kind: "tx";
			outer: OuterCall;
			calls: NestedCall[];
			writes: StateWrite[];
	  }
	| { kind: "error"; message: string };

async function readJson<T>(url: string, key?: string): Promise<T> {
	const res = await fetch(url, {
		headers: key ? { Authorization: `Bearer ${key}` } : undefined,
	});
	if (res.status === 429)
		throw new Error("The free proofs quota for this hour is used. Try later.");
	if (!res.ok) {
		const body = (await res.json().catch(() => null)) as {
			error?: string;
		} | null;
		throw new Error(body?.error ?? `HTTP ${res.status}`);
	}
	return (await res.json()) as T;
}

async function inspectBlock(height: number): Promise<View> {
	const body = await readJson<{ state_writes: ProvenWrite[] }>(
		`${PUBLIC_API_URL}/v1/proofs/writes/${height}`,
	);
	return {
		kind: "block",
		height,
		groups: groupWrites(body.state_writes),
		total: body.state_writes.length,
	};
}

async function inspectTx(txId: string, key: string): Promise<View> {
	const events = <T,>(type: string) =>
		readJson<{ events: T[] }>(
			`${PUBLIC_API_URL}/v1/index/events?event_type=${type}&tx_id=${txId}&limit=200`,
			key,
		).then((body) => body.events);
	const [tx, calls, ...writes] = await Promise.all([
		readJson<{ transaction: OuterCall }>(
			`${PUBLIC_API_URL}/v1/index/transactions/${txId}`,
			key,
		),
		events<NestedCall>("nested_contract_call"),
		...WRITE_TYPES.map((type) => events<StateWrite>(type)),
	]);
	return {
		kind: "tx",
		outer: tx.transaction,
		calls,
		writes: writes.flat().sort((a, b) => a.event_index - b.event_index),
	};
}

const brief = (value: unknown) => {
	const text = typeof value === "string" ? value : JSON.stringify(value);
	return text && text.length > 96 ? `${text.slice(0, 95)}…` : (text ?? "");
};

function CheckButton({
	height,
	onCheck,
}: {
	height: number;
	onCheck: (height: number) => void;
}) {
	return (
		<p className="bc-verdict">
			<button
				type="button"
				className="btn btn-sec"
				onClick={() => onCheck(height)}
			>
				Check block {height.toLocaleString("en-US")} against Bitcoin
			</button>
		</p>
	);
}

function BlockWrites({
	view,
	onCheck,
}: {
	view: Extract<View, { kind: "block" }>;
	onCheck: (height: number) => void;
}) {
	return (
		<>
			<p className="bc-verdict">
				{view.total} proven state writes in block{" "}
				{view.height.toLocaleString("en-US")}.
			</p>
			<div className="rows bc-rows si-rows">
				<table>
					<thead>
						<tr>
							<th>owner</th>
							<th>store</th>
							<th>name</th>
							<th>writes</th>
						</tr>
					</thead>
					<tbody>
						{view.groups.map((group) => (
							<tr key={`${group.owner}:${group.kind}:${group.name}`}>
								<td title={group.owner}>{shortPrincipal(group.owner)}</td>
								<td>{group.kind}</td>
								<td>{group.name ?? ""}</td>
								<td>{group.count}</td>
							</tr>
						))}
					</tbody>
				</table>
			</div>
			<CheckButton height={view.height} onCheck={onCheck} />
		</>
	);
}

function TxRows({
	view,
	onCheck,
}: {
	view: Extract<View, { kind: "tx" }>;
	onCheck: (height: number) => void;
}) {
	const { outer, calls, writes } = view;
	const call = outer.contract_call;
	const borrowed = calls.filter(sentAsAnother).length;
	return (
		<>
			<p className="bc-verdict">
				{call
					? `${contractName(call.contract_id)}::${call.function_name}`
					: "Transaction"}{" "}
				<span className="bc-mute">
					signed by {shortPrincipal(outer.sender)}, {outer.status}, block{" "}
					{outer.block_height.toLocaleString("en-US")}
				</span>
			</p>
			<p className="bc-meta">
				{calls.length} calls ran inside it, {borrowed} sent as a contract that
				is not the caller. It wrote {writes.length} map and variable entries.
			</p>
			{calls.length ? (
				<div className="rows bc-rows si-rows">
					<table>
						<thead>
							<tr>
								<th>#</th>
								<th>call</th>
								<th>sender</th>
								<th>caller</th>
							</tr>
						</thead>
						<tbody>
							{calls.map((row) => (
								<tr
									key={row.event_index}
									className={sentAsAnother(row) ? "si-flag" : undefined}
								>
									<td>{row.event_index}</td>
									<td title={row.contract_id}>
										{contractName(row.contract_id)}::{row.function_name}
									</td>
									<td title={row.sender ?? ""}>
										{row.sender ? contractName(row.sender) : ""}
									</td>
									<td title={row.caller}>{contractName(row.caller)}</td>
								</tr>
							))}
						</tbody>
					</table>
				</div>
			) : null}
			{writes.length ? (
				<div className="rows bc-rows si-rows">
					<table>
						<thead>
							<tr>
								<th>#</th>
								<th>write</th>
								<th>key</th>
								<th>value</th>
							</tr>
						</thead>
						<tbody>
							{writes.map((row) => (
								<tr key={row.event_index}>
									<td>{row.event_index}</td>
									<td title={row.contract_id}>
										{contractName(row.contract_id)}.
										{row.map ?? row.var_name ?? ""}
									</td>
									<td>{brief(row.decoded?.key)}</td>
									<td>{brief(row.decoded?.value)}</td>
								</tr>
							))}
						</tbody>
					</table>
				</div>
			) : null}
			<CheckButton height={outer.block_height} onCheck={onCheck} />
		</>
	);
}

export function StateInspector({
	keyless,
	onCheck,
}: {
	keyless: ReactNode;
	onCheck: (height: number) => void;
}) {
	const [input, setInput] = useState(DEFAULT_REF);
	const [view, setView] = useState<View>({ kind: "idle" });
	const inputId = useId();
	const loading = view.kind === "loading";

	async function inspect(e: FormEvent) {
		e.preventDefault();
		if (loading) return;
		const ref = parseInspectRef(input);
		if (!ref) {
			setView({
				kind: "idle",
				hint: "Enter a block height or a 0x transaction id (64 hex).",
			});
			return;
		}
		const key = ref.kind === "tx" ? readDocsKey() : null;
		if (ref.kind === "tx" && !key) {
			setView({ kind: "needs-key" });
			return;
		}
		setView({ kind: "loading" });
		try {
			setView(
				ref.kind === "height"
					? await inspectBlock(ref.height)
					: await inspectTx(ref.txId, key ?? ""),
			);
		} catch (err) {
			setView({
				kind: "error",
				message: err instanceof Error ? err.message : String(err),
			});
		}
	}

	return (
		<div className="site block-checker">
			<form className="bc-form" onSubmit={inspect}>
				<label htmlFor={inputId}>Block or tx</label>
				<input
					id={inputId}
					className="bc-input"
					value={input}
					onChange={(e) => setInput(e.target.value)}
					aria-label="Block height or transaction id"
					placeholder="height or 0x tx id"
					spellCheck={false}
					autoComplete="off"
					autoCapitalize="off"
					disabled={loading}
				/>
				<button type="submit" className="btn btn-pri bc-go" disabled={loading}>
					{loading ? "Reading…" : "Inspect"}
				</button>
			</form>
			<div aria-live="polite">
				{view.kind === "idle" ? (
					<div className="bc-meta">
						{view.hint ? <p className="bc-fail">{view.hint}</p> : null}
						<p>
							A height reads the block's proven state writes.{" "}
							<b>No key, no account.</b>
						</p>
						<p>A transaction id reads its inner calls and writes from Index.</p>
					</div>
				) : null}
				{view.kind === "needs-key" ? (
					<div className="si-key">
						<p className="bc-meta">
							A transaction reads Index, which takes a key. Fill one in below,
							then Inspect again. A block height needs none.
						</p>
						{keyless}
					</div>
				) : null}
				{view.kind === "block" ? (
					<BlockWrites view={view} onCheck={onCheck} />
				) : null}
				{view.kind === "tx" ? <TxRows view={view} onCheck={onCheck} /> : null}
				{view.kind === "error" ? (
					<p className="bc-verdict bc-fail">
						{"✗ Could not read it: "}
						{view.message}
					</p>
				) : null}
			</div>
		</div>
	);
}
