"use client";

import { useEffect, useRef, useState } from "react";
import { CheckIcon, CopyIcon } from "./copy-icons";

const CARD = ".copyable[data-label]";
const OFFSET_X = 14;
const OFFSET_Y = 18;

type Pill = { label: string; copied: boolean; shown: boolean };

const HIDDEN: Pill = { label: "", copied: false, shown: false };

export function CursorPill() {
	const ref = useRef<HTMLDivElement>(null);
	const [pill, setPill] = useState<Pill>(HIDDEN);

	useEffect(() => {
		let active: Element | null = null;
		let x = 0;
		let y = 0;
		let frame = 0;
		const place = () => {
			frame = 0;
			if (ref.current) {
				ref.current.style.transform = `translate(${x + OFFSET_X}px, ${y + OFFSET_Y}px)`;
			}
		};
		const show = (card: Element) =>
			setPill({
				label: card.getAttribute("data-label") ?? "",
				copied: card.hasAttribute("data-copied"),
				shown: true,
			});
		const hide = () => {
			active = null;
			setPill((current) => ({ ...current, shown: false }));
		};
		const onMove = (event: PointerEvent) => {
			if (event.pointerType !== "mouse") return;
			x = event.clientX;
			y = event.clientY;
			const card = (event.target as Element | null)?.closest?.(CARD) ?? null;
			if (card !== active) {
				if (card === null) {
					hide();
					return;
				}
				active = card;
				place();
				show(card);
				return;
			}
			if (card && !frame) frame = requestAnimationFrame(place);
		};
		const onLeave = () => hide();
		const copiedChanged = new MutationObserver((records) => {
			for (const record of records) {
				if (record.target === active) show(record.target as Element);
			}
		});
		copiedChanged.observe(document.body, {
			subtree: true,
			attributeFilter: ["data-copied"],
		});
		document.addEventListener("pointermove", onMove, { passive: true });
		document.documentElement.addEventListener("pointerleave", onLeave);
		window.addEventListener("scroll", hide, { passive: true });
		return () => {
			cancelAnimationFrame(frame);
			copiedChanged.disconnect();
			document.removeEventListener("pointermove", onMove);
			document.documentElement.removeEventListener("pointerleave", onLeave);
			window.removeEventListener("scroll", hide);
		};
	}, []);

	return (
		<div
			ref={ref}
			className="cursor-tip"
			aria-hidden="true"
			data-show={pill.shown ? "" : undefined}
			data-copied={pill.copied ? "" : undefined}
		>
			<CopyIcon strokeWidth={1.5} />
			<CheckIcon strokeWidth={1.75} />
			<span>{pill.label}</span>
		</div>
	);
}
