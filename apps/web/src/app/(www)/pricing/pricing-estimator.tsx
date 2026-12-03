"use client";

import { Choice } from "@/components/choice";
import {
	HOURS_PER_MONTH,
	MEMORY_USD_PER_GB_HOUR,
	ROWS_VOLUME_BREAK_USD,
	ROW_USD_PER_M_VOLUME,
	STACK_FLOOR_USD_PER_MONTH,
	estimateMonth,
	usd,
	usdExact,
} from "@/lib/prices";
import { useState } from "react";

const STACK_OPTIONS = [
	{ value: "webhooks", label: "Webhooks only" },
	{ value: "subgraphs", label: "With subgraphs" },
	{ value: "stopped", label: "Stopped" },
	{ value: "none", label: "No stack" },
] as const;
type StackChoice = (typeof STACK_OPTIONS)[number]["value"];
const ROWS = [
	0, 100e3, 250e3, 500e3, 1e6, 2e6, 5e6, 10e6, 20e6, 50e6, 100e6, 250e6, 500e6,
	1e9,
] as const;
const MEMORY_GB = [0.2, 0.5, 1, 1.5, 2, 3, 4] as const;
const STORAGE_GB = [0, 0.1, 0.25, 0.5, 1] as const;
const WEBHOOK_EVENTS = [
	0, 10e3, 100e3, 250e3, 500e3, 1e6, 2e6, 5e6, 10e6, 20e6,
] as const;
const SUBGRAPH_READS = [0, 100e3, 1e6, 2.6e6, 10e6, 26e6] as const;

const count = new Intl.NumberFormat("en-US");

function Slider({
	id,
	label,
	value,
	max,
	display,
	hint,
	disabled,
	onChange,
}: {
	id: string;
	label: string;
	value: number;
	max: number;
	display: string;
	hint?: string;
	disabled?: boolean;
	onChange: (index: number) => void;
}) {
	return (
		<div className="ctl" aria-disabled={disabled ? "true" : undefined}>
			<div className="top">
				<label htmlFor={id}>{label}</label>
				<output htmlFor={id}>{display}</output>
			</div>
			<input
				id={id}
				type="range"
				min={0}
				max={max}
				step={1}
				value={value}
				disabled={disabled}
				onChange={(e) => onChange(Number(e.target.value))}
			/>
			{hint ? <span className="hint">{hint}</span> : null}
		</div>
	);
}

export function PricingEstimator() {
	const [rows, setRows] = useState(6);
	const [stack, setStack] = useState<StackChoice>("webhooks");
	const [memory, setMemory] = useState(0);
	const [storage, setStorage] = useState(2);
	const [hooks, setHooks] = useState(3);
	const [reads, setReads] = useState(1);

	const rowCount = ROWS[rows];
	const memoryGb = MEMORY_GB[memory];
	const hasStack = stack !== "none";
	const storageGb = hasStack ? STORAGE_GB[storage] : 0;
	const webhookEvents = WEBHOOK_EVENTS[hooks];
	const subgraphReads = SUBGRAPH_READS[reads];
	const running = stack === "webhooks" || stack === "subgraphs";
	const hasSubgraphs = stack === "subgraphs";
	const floorUsd =
		STACK_FLOOR_USD_PER_MONTH[hasSubgraphs ? "subgraphs" : "webhooks"];
	const atFloor =
		memoryGb * HOURS_PER_MONTH * MEMORY_USD_PER_GB_HOUR < floorUsd;

	const e = estimateMonth({
		rows: rowCount,
		running,
		hasSubgraphs,
		memoryGb,
		storageGb,
		webhookEvents,
		subgraphReads,
	});
	const freeRows = Math.min(rowCount, 1_000_000);

	return (
		<div className="est">
			<div className="est-in">
				<Slider
					id="est-rows"
					label="Rows delivered per month"
					value={rows}
					max={ROWS.length - 1}
					display={count.format(rowCount)}
					hint="Event and transaction rows from Index or Streams. Block headers don't count."
					onChange={setRows}
				/>
				<div className="ctl">
					<div className="top">
						<span id="est-stack">Hosted stack</span>
					</div>
					<Choice
						name="est-stack"
						labelledBy="est-stack"
						options={STACK_OPTIONS}
						value={stack}
						onChange={(v) => setStack(v as StackChoice)}
					/>
					<span className="hint">
						Needed for hosted webhooks and subgraphs.
					</span>
				</div>
				<Slider
					id="est-memory"
					label="Stack memory"
					value={memory}
					max={MEMORY_GB.length - 1}
					display={`${memoryGb} GB`}
					disabled={!running}
					onChange={setMemory}
				/>
				<Slider
					id="est-storage"
					label="Stack storage"
					value={storage}
					max={STORAGE_GB.length - 1}
					display={`${storageGb} GB`}
					disabled={!hasStack}
					onChange={setStorage}
				/>
				<Slider
					id="est-hooks"
					label="Webhook events per month"
					value={hooks}
					max={WEBHOOK_EVENTS.length - 1}
					display={count.format(webhookEvents)}
					disabled={!running}
					onChange={setHooks}
				/>
				{hasSubgraphs ? (
					<Slider
						id="est-reads"
						label="Subgraph reads per month"
						value={reads}
						max={SUBGRAPH_READS.length - 1}
						display={count.format(subgraphReads)}
						hint="Reads of your tables with an API key. The first 100,000 are free."
						onChange={setReads}
					/>
				) : null}
			</div>
			<div className="est-out" aria-live="polite">
				<span className="eyebrow">Monthly estimate</span>
				<div className="lines">
					<div className="line">
						<span>Rows · {count.format(e.billableRows)} billable</span>
						<span>{usdExact(e.rowsUsd)}</span>
					</div>
					{e.volumeRows > 0 ? (
						<div className="line">
							<span>
								of which {count.format(Math.round(e.volumeRows))} past{" "}
								{usd(ROWS_VOLUME_BREAK_USD)} of rows at{" "}
								{usd(ROW_USD_PER_M_VOLUME)} / 1M
							</span>
							<span>{usdExact(e.volumeUsd)}</span>
						</div>
					) : null}
					<div className="line">
						<span>Free rows this month</span>
						<span>
							<span className="free">{count.format(freeRows)}</span>
						</span>
					</div>
					<div className="line">
						<span>
							{stack === "none"
								? "Stack memory · no stack"
								: stack === "stopped"
									? "Stack memory · stopped"
									: atFloor
										? `Stack memory · ${usd(floorUsd)}/mo minimum`
										: `Stack memory · ${memoryGb} GB`}
						</span>
						<span>{usdExact(e.memoryUsd)}</span>
					</div>
					<div className="line">
						<span>Stack storage</span>
						<span>{usdExact(e.storageUsd)}</span>
					</div>
					<div className="line">
						<span>Webhook events</span>
						<span>{usdExact(e.webhooksUsd)}</span>
					</div>
					{hasSubgraphs ? (
						<div className="line">
							<span>Subgraph reads</span>
							<span>{usdExact(e.readsUsd)}</span>
						</div>
					) : null}
					<div className="line">
						<span>Retries, headers, verify</span>
						<span>
							<span className="free">free</span>
						</span>
					</div>
				</div>
				<div className="total">
					<span>Estimate</span>
					<b>{usdExact(e.totalUsd)}</b>
				</div>
				<p className="note">Estimate. Your statement is the exact figure.</p>
			</div>
		</div>
	);
}
