"use client";

import type { PromptBodies } from "@/components/docs-prompt/bodies";
import {
	DEFAULT_PROMPT_PRODUCT,
	type PromptProductId,
} from "@/components/docs-prompt/prompts";
import {
	type ReactNode,
	createContext,
	useContext,
	useMemo,
	useState,
} from "react";

type Quickstart = {
	product: PromptProductId;
	setProduct: (id: PromptProductId) => void;
	dialogOpen: boolean;
	setDialogOpen: (open: boolean) => void;
	bodies: PromptBodies;
};

const QuickstartContext = createContext<Quickstart | null>(null);

export function QuickstartProvider({
	bodies,
	children,
}: {
	bodies: PromptBodies;
	children: ReactNode;
}) {
	const [product, setProduct] = useState<PromptProductId>(
		DEFAULT_PROMPT_PRODUCT,
	);
	const [dialogOpen, setDialogOpen] = useState(false);
	const value = useMemo(
		() => ({ product, setProduct, dialogOpen, setDialogOpen, bodies }),
		[product, dialogOpen, bodies],
	);
	return (
		<QuickstartContext.Provider value={value}>
			{children}
		</QuickstartContext.Provider>
	);
}

export function useQuickstart(): Quickstart {
	const value = useContext(QuickstartContext);
	if (!value) throw new Error("useQuickstart needs a QuickstartProvider");
	return value;
}
