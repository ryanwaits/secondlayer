import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
	title: "Allow Sentinel",
	robots: { index: false, follow: false },
};

export default function SentinelConsentLayout({
	children,
}: {
	children: ReactNode;
}) {
	return children;
}
