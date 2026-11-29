"use client";

import { PromptBody } from "@/components/docs-prompt/prompt-box";
import {
	PROMPT_PRODUCTS,
	type PromptProductId,
	promptProduct,
} from "@/components/docs-prompt/prompts";
import { useQuickstart } from "@/components/docs-prompt/quickstart";
import { useCopied } from "@/lib/use-copied";
import { type ReactNode, useEffect, useRef } from "react";

const ICONS: Record<PromptProductId, ReactNode> = {
	index: <path d="M3 5h14M3 10h14M3 15h9" />,
	subgraphs: (
		<>
			<rect x="3" y="4" width="14" height="12" rx="1.5" />
			<path d="M3 8h14M8 8v8" />
		</>
	),
	webhooks: <path d="M2 11h4l2-5 4 9 2-4h4" />,
	streams: <path d="M2 7c3-2 5 2 8 0s5-2 8 0M2 12c3-2 5 2 8 0s5-2 8 0" />,
};

export function QuickstartDialog() {
	const { product, setProduct, dialogOpen, setDialogOpen, bodies } =
		useQuickstart();
	const ref = useRef<HTMLDialogElement>(null);
	const { copied, copy } = useCopied(1400);
	const current = promptProduct(product);

	useEffect(() => {
		const dialog = ref.current;
		if (!dialog) return;
		if (dialogOpen && !dialog.open) dialog.showModal();
		if (!dialogOpen && dialog.open) dialog.close();
	}, [dialogOpen]);

	return (
		<dialog
			ref={ref}
			className="qs-dialog"
			aria-labelledby="qs-title"
			onClose={() => setDialogOpen(false)}
		>
			<div className="qs-inner">
				<div className="qs-top">
					<div>
						<h3 id="qs-title">Copy Prompt</h3>
						<p>
							Pick what you're building, then copy this prompt into your agent.
						</p>
					</div>
					<button
						type="button"
						className="qs-x"
						aria-label="Close"
						onClick={() => setDialogOpen(false)}
					>
						<svg
							width="14"
							height="14"
							viewBox="0 0 14 14"
							fill="none"
							stroke="currentColor"
							strokeWidth="1.4"
							aria-hidden="true"
						>
							<path d="M2 2l10 10M12 2 2 12" />
						</svg>
					</button>
				</div>
				<div className="qs-label">Product</div>
				<div className="qs-tiles">
					{PROMPT_PRODUCTS.map((p) => (
						<label key={p.id} className="qs-tile">
							<input
								type="radio"
								name="quickstart-product"
								className="qs-radio"
								checked={p.id === product}
								onChange={() => setProduct(p.id)}
							/>
							<svg
								viewBox="0 0 20 20"
								fill="none"
								stroke="currentColor"
								strokeWidth="1.4"
								aria-hidden="true"
							>
								{ICONS[p.id]}
							</svg>
							{p.label}
							<span className="qs-box" aria-hidden="true" />
						</label>
					))}
				</div>
				<div className="qs-prompt">
					<PromptBody code={current.setup} html={bodies[product].setup} />
				</div>
				<div className="qs-foot">
					<button
						type="button"
						className="qs-close"
						onClick={() => setDialogOpen(false)}
					>
						Close
					</button>
					<button
						type="button"
						className="qs-copy"
						onClick={() => copy(current.setup)}
					>
						{copied ? "Copied" : "Copy Prompt"}
					</button>
				</div>
			</div>
		</dialog>
	);
}
