"use client";

import {
	type ChainState,
	type ChainTip,
	chainState,
	useChainTip,
} from "@/lib/chain-tip";
import NumberFlow from "@number-flow/react";
import { usePathname } from "next/navigation";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ChainMark } from "./chain-link";

const fmt = (n: number) => n.toLocaleString("en-US");

const GROUPED = { useGrouping: true } as const;

function Height({ value }: { value: number }) {
	return (
		<span className="cstat-n cstat-fade">
			#<NumberFlow value={value} format={GROUPED} locales="en-US" />
		</span>
	);
}

function Mark({ chain, beat }: { chain: "stacks" | "bitcoin"; beat: number }) {
	return (
		<span key={beat} className={beat > 0 ? "cstat-mark pulse" : "cstat-mark"}>
			<ChainMark chain={chain} />
		</span>
	);
}

type Row = [label: string, value: string];

function label(state: ChainState, tip: ChainTip): string {
	const heights = `Stacks block ${fmt(tip.height ?? 0)}${tip.bitcoin !== null ? `, Bitcoin block ${fmt(tip.bitcoin)}` : ""}`;
	if (state.kind === "stalled")
		return `Stacks has stalled for ${state.minutes} minutes. ${heights}.`;
	if (state.kind === "behind")
		return `Secondlayer is ${state.blocks} blocks behind the chain. ${heights}.`;
	if (state.kind === "unreachable")
		return `Can't reach Secondlayer. Last known: ${heights}.`;
	return `${heights}.`;
}

const REST_PX = 30;

function useRestWidth(shown: boolean) {
	const body = useRef<HTMLDivElement>(null);
	const cause = useRef<HTMLSpanElement>(null);
	useLayoutEffect(() => {
		const el = body.current;
		if (!shown || !el) return;
		const measure = () =>
			el.style.setProperty(
				"--rest",
				`${REST_PX + (cause.current?.offsetWidth ?? 0)}px`,
			);
		measure();
		const ro = new ResizeObserver(measure);
		ro.observe(el);
		return () => ro.disconnect();
	}, [shown]);
	return { body, cause };
}

export function ChainStatusView({
	tip,
	now,
	open = false,
	onToggle,
}: {
	tip: ChainTip;
	now: number;
	open?: boolean;
	onToggle?: () => void;
}) {
	const { body, cause } = useRestWidth(tip.height !== null);
	if (tip.height === null) return null;
	const state = chainState(tip, now);
	return (
		// biome-ignore lint/a11y/useKeyWithClickEvents: keyboard focus already opens it; the click is the touch path
		<div
			className={`chain-status is-${state.kind}${open ? " is-open" : ""}`}
			// biome-ignore lint/a11y/noNoninteractiveTabindex: focus expands it like hover, and the label carries the details
			tabIndex={0}
			aria-label={label(state, tip)}
			onClick={onToggle}
		>
			<div className="cstat-shell">
				<div className="cstat-body" ref={body}>
					{tip.bitcoin !== null ? (
						<span className="cstat-seg cstat-bitcoin cstat-fade">
							<Height value={tip.bitcoin} />
							<Mark
								chain="bitcoin"
								beat={state.kind === "unreachable" ? 0 : tip.bitcoinBeat}
							/>
						</span>
					) : null}
					<span className="cstat-seg cstat-stacks">
						<Height value={tip.height} />
						<Mark chain="stacks" beat={state.kind === "live" ? tip.beat : 0} />
					</span>
					{state.kind !== "live" ? (
						<span className="cstat-seg cstat-cause" ref={cause}>
							<span className="cstat-dot" />
							{state.kind === "stalled" ? (
								<>Stacks stalled · {state.minutes}m</>
							) : state.kind === "behind" ? (
								<>
									We're{" "}
									<NumberFlow
										value={state.blocks}
										format={GROUPED}
										locales="en-US"
									/>{" "}
									blocks behind
								</>
							) : (
								<>Can't reach Secondlayer</>
							)}
						</span>
					) : null}
				</div>
			</div>
		</div>
	);
}

export function showsChainStatus(pathname: string): boolean {
	return pathname === "/" || pathname === "/pricing";
}

export function ChainStatus() {
	const pathname = usePathname();
	return showsChainStatus(pathname) ? <LiveChainStatus /> : null;
}

function LiveChainStatus() {
	const tip = useChainTip();
	const [now, setNow] = useState(() => Date.now());
	const [open, setOpen] = useState(false);
	useEffect(() => {
		const id = setInterval(() => setNow(Date.now()), 1000);
		return () => clearInterval(id);
	}, []);
	useEffect(() => {
		if (!open) return;
		const close = (e: PointerEvent) => {
			if (!(e.target as Element).closest(".chain-status")) setOpen(false);
		};
		document.addEventListener("pointerdown", close);
		return () => document.removeEventListener("pointerdown", close);
	}, [open]);
	const onToggle = () => {
		if (!matchMedia("(hover: hover)").matches) setOpen((o) => !o);
	};
	return (
		<ChainStatusView tip={tip} now={now} open={open} onToggle={onToggle} />
	);
}
