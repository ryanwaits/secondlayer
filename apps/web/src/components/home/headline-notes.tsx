"use client";

import { ChainMark } from "@/components/site/chain-link";
import type { Chain } from "@/components/site/chain-marks";
import {
	type ReactNode,
	useCallback,
	useEffect,
	useId,
	useRef,
	useState,
} from "react";

export type HeadlineNote = { chain: Chain; title: string; body: string };

const OPEN_DELAY_MS = 150;
const CLOSE_DELAY_MS = 120;
const WARM_MS = 400;

export function HeadlineNotes({
	mark,
	label,
	notes,
	children,
}: {
	mark: string;
	label: string;
	notes: readonly HeadlineNote[];
	children: ReactNode;
}) {
	const id = useId();
	const [open, setOpen] = useState(false);
	const [pinned, setPinned] = useState(false);
	const openTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
	const closeTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
	const warmUntil = useRef(0);
	const root = useRef<HTMLDivElement>(null);

	const clearTimers = useCallback(() => {
		clearTimeout(openTimer.current);
		clearTimeout(closeTimer.current);
	}, []);
	const show = () => {
		clearTimers();
		setOpen(true);
	};
	const hide = useCallback(() => {
		clearTimers();
		setOpen(false);
		warmUntil.current = Date.now() + WARM_MS;
	}, [clearTimers]);
	const hoverIn = () => {
		clearTimeout(closeTimer.current);
		if (Date.now() < warmUntil.current) show();
		else openTimer.current = setTimeout(show, OPEN_DELAY_MS);
	};
	const hoverOut = () => {
		clearTimeout(openTimer.current);
		if (!pinned) closeTimer.current = setTimeout(hide, CLOSE_DELAY_MS);
	};

	useEffect(() => clearTimers, [clearTimers]);

	useEffect(() => {
		if (!open) return;
		const unpin = () => {
			setPinned(false);
			hide();
		};
		const onKey = (event: KeyboardEvent) => {
			if (event.key === "Escape") unpin();
		};
		const onPointerDown = (event: PointerEvent) => {
			if (!root.current?.contains(event.target as Node)) unpin();
		};
		document.addEventListener("pointerdown", onPointerDown);
		document.addEventListener("keydown", onKey);
		return () => {
			document.removeEventListener("pointerdown", onPointerDown);
			document.removeEventListener("keydown", onKey);
		};
	}, [open, hide]);

	return (
		<div
			ref={root}
			className="hn"
			data-open={open || undefined}
			onPointerEnter={(event) => {
				if (event.pointerType === "mouse") hoverIn();
			}}
			onPointerLeave={(event) => {
				if (event.pointerType === "mouse") hoverOut();
			}}
			onFocus={(event) => {
				if (event.target.matches(":focus-visible")) show();
			}}
			onBlur={() => {
				if (!pinned) hide();
			}}
		>
			<h1>
				{children}
				<button
					type="button"
					className="fn-mark"
					aria-describedby={id}
					aria-expanded={open}
					onClick={() => {
						if (pinned) {
							setPinned(false);
							hide();
						} else {
							setPinned(true);
							show();
						}
					}}
				>
					<span className="sr">{label}</span>
					{mark}
				</button>
			</h1>
			<div className="hn-notes" id={id} role="note">
				{notes.map((note) => (
					<p className="hn-note" key={note.chain}>
						<span className="cchip">
							<ChainMark chain={note.chain} />
							{note.title}
						</span>
						{note.body}
					</p>
				))}
			</div>
		</div>
	);
}
