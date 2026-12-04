"use client";

import { type ReactNode, useEffect, useId, useState } from "react";

export function Footnote({
	mark,
	label,
	children,
}: {
	mark: string;
	label: string;
	children: ReactNode;
}) {
	const id = useId();
	const [open, setOpen] = useState(false);

	useEffect(() => {
		if (!open) return;
		const close = () => setOpen(false);
		const onKey = (event: KeyboardEvent) => {
			if (event.key === "Escape") close();
		};
		document.addEventListener("click", close);
		document.addEventListener("keydown", onKey);
		return () => {
			document.removeEventListener("click", close);
			document.removeEventListener("keydown", onKey);
		};
	}, [open]);

	return (
		<span className="fn" data-open={open || undefined}>
			<button
				type="button"
				className="fn-mark"
				aria-describedby={id}
				aria-expanded={open}
				onClick={(event) => {
					event.stopPropagation();
					setOpen((value) => !value);
				}}
			>
				<span className="sr">{label}</span>
				{mark}
			</button>
			<span className="fn-tip" role="tooltip" id={id}>
				{children}
			</span>
		</span>
	);
}
