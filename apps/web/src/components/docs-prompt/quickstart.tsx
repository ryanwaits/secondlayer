"use client";

import type { PromptBodies } from "@/components/docs-prompt/bodies";
import {
	type PromptProductId,
	promptProductForPath,
} from "@/components/docs-prompt/prompts";
import { usePathname } from "next/navigation";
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
	const pathname = usePathname();
	const [picked, setPicked] = useState<{
		pathname: string;
		id: PromptProductId;
	} | null>(null);
	const [dialogOpen, setDialogOpen] = useState(false);
	const product =
		picked?.pathname === pathname ? picked.id : promptProductForPath(pathname);
	const value = useMemo(
		() => ({
			product,
			setProduct: (id: PromptProductId) => setPicked({ pathname, id }),
			dialogOpen,
			setDialogOpen,
			bodies,
		}),
		[product, pathname, dialogOpen, bodies],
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
