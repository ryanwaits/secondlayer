"use client";

import { PromptBox } from "@/components/docs-prompt/prompt-box";
import {
	PROMPT_PRODUCTS,
	isPromptProductId,
	promptProduct,
} from "@/components/docs-prompt/prompts";
import { useQuickstart } from "@/components/docs-prompt/quickstart";

export function QuickstartSetup() {
	const { product, setProduct, bodies } = useQuickstart();
	const current = promptProduct(product);

	return (
		<PromptBox
			code={current.setup}
			html={bodies[product].setup}
			picker={
				<label className="pblock-pick">
					<select
						aria-label="Product"
						value={product}
						onChange={(e) => {
							if (isPromptProductId(e.target.value)) setProduct(e.target.value);
						}}
					>
						{PROMPT_PRODUCTS.map((p) => (
							<option key={p.id} value={p.id}>
								{p.label}
							</option>
						))}
					</select>
				</label>
			}
		/>
	);
}

export function QuickstartPrompt() {
	const { product, bodies } = useQuickstart();

	return (
		<>
			<QuickstartSetup />
			<p>Then ask your agent to build something:</p>
			<PromptBox code={promptProduct(product).ask} html={bodies[product].ask} />
		</>
	);
}
