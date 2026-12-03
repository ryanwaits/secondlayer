"use client";

import type { ReactNode } from "react";
import { type OverviewInitial, OverviewSection } from "./overview-section";

export function AccountOverview(props: {
	firstRowsCode: ReactNode;
	firstRowsPrompt: ReactNode;
	initial?: OverviewInitial | null;
}) {
	return <OverviewSection {...props} />;
}
