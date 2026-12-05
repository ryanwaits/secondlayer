import { AuthBar } from "@/components/auth-bar";
import { LazyCommandPalette } from "@/components/command-palette/lazy";
import { FastAnchorScroll } from "@/components/fast-anchor-scroll";
import { JsonLd } from "@/components/json-ld";
import { AuthProvider } from "@/lib/auth";
import { ogImage } from "@/lib/og";
import { ORGANIZATION, WEBSITE } from "@/lib/structured-data";
import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";

export const viewport: Viewport = {
	width: "device-width",
	initialScale: 1,
	viewportFit: "cover",
};

const geist = Geist({
	subsets: ["latin"],
	variable: "--font-sans",
});

const geistMono = Geist_Mono({
	subsets: ["latin"],
	variable: "--font-mono",
});

export const metadata: Metadata = {
	// Without this, per-page `openGraph.images` like "/og/home.png" resolve
	// relative to the request URL, which breaks Twitter/Slack/iMessage card
	// previews on shared links.
	metadataBase: new URL("https://www.secondlayer.tools"),
	title: {
		default: "secondlayer · Stacks indexer: decoded data, webhooks, proofs",
		template: "%s · secondlayer",
	},
	description:
		"Stacks, fully indexed. Hand your coding agent a scoped key: it builds on real data, verifies it against the chain, and deploys.",
	appleWebApp: {
		capable: true,
		title: "secondlayer",
		statusBarStyle: "default",
	},
	openGraph: {
		title: "secondlayer",
		description:
			"Stacks, fully indexed. Hand your coding agent a scoped key: it builds on real data, verifies it against the chain, and deploys.",
		siteName: "secondlayer",
		type: "website",
		images: [
			{
				url: ogImage("/og/home.png"),
				width: 1200,
				height: 630,
				alt: "secondlayer",
			},
		],
	},
	twitter: {
		card: "summary_large_image",
		title: "secondlayer",
		description:
			"Stacks, fully indexed. Hand your coding agent a scoped key: it builds on real data, verifies it against the chain, and deploys.",
		images: [ogImage("/og/home.png")],
	},
};

export default function RootLayout({
	children,
}: {
	children: React.ReactNode;
}) {
	return (
		<html lang="en">
			<head>
				<JsonLd data={ORGANIZATION} />
				<JsonLd data={WEBSITE} />
			</head>
			<body
				className={`${geist.className} ${geist.variable} ${geistMono.variable}`}
			>
				<AuthProvider>
					{children}
					<AuthBar />
					<LazyCommandPalette />
					<FastAnchorScroll />
				</AuthProvider>
			</body>
		</html>
	);
}
