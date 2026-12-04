"use client";

import { useQuickstart } from "@/components/docs-prompt/quickstart";
import { QuickstartSetup } from "@/components/docs-prompt/quickstart-prompt";
import { useEffect, useRef } from "react";

export function QuickstartDialog() {
	const { dialogOpen, setDialogOpen } = useQuickstart();
	const ref = useRef<HTMLDialogElement>(null);

	useEffect(() => {
		const dialog = ref.current;
		if (!dialog) return;
		if (dialogOpen && !dialog.open) dialog.showModal();
		if (!dialogOpen && dialog.open) dialog.close();
	}, [dialogOpen]);

	return (
		// biome-ignore lint/a11y/useKeyWithClickEvents: backdrop click; Escape closes the native dialog
		<dialog
			ref={ref}
			className="qs-dialog"
			aria-labelledby="qs-title"
			onClose={() => setDialogOpen(false)}
			onClick={(e) => {
				if (e.target === e.currentTarget) setDialogOpen(false);
			}}
		>
			<div className="qs-sheet">
				<h2 id="qs-title" className="section-heading">
					Quick Start
				</h2>
				<p>Copy this prompt into your agent.</p>
				<QuickstartSetup />
			</div>
		</dialog>
	);
}
