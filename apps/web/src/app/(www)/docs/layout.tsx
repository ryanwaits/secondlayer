import { promptBodies } from "@/components/docs-prompt/bodies";
import { QuickstartProvider } from "@/components/docs-prompt/quickstart";
import { QuickstartDialog } from "@/components/docs-prompt/quickstart-dialog";
import { DocsTopNav } from "@/components/docs-top-nav";
import { ogImage } from "@/lib/og";
import { GITHUB_URL } from "@/lib/site";
import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { DocsDrawerProvider } from "./docs-drawer";
import { DocsRail } from "./docs-rail";
import { DocsSidebar } from "./docs-sidebar";
import { DocsView } from "./docs-view";
import { DocsMovedAnchor } from "./moved-anchor";
import { DOCS_FOOTER } from "./nav";
import "./docs.css";
import { DocsScrollTop } from "./scroll-top";
import { DocsTrail } from "./trail";

// The docs index's share card. Every other docs page has its own
// opengraph-image.png beside it (bun run og), which overrides this; no
// twitter image here, so X falls back to that per-page og:image. Title and
// description fall through to each page's own metadata export.
export const metadata: Metadata = {
	title: {
		default: "Stacks data API, webhooks and indexers · secondlayer docs",
		template: "%s · secondlayer docs",
	},
	openGraph: {
		siteName: "secondlayer",
		type: "website",
		images: [
			{
				url: ogImage("/og/docs.png"),
				width: 1200,
				height: 630,
				alt: "secondlayer docs",
			},
		],
	},
	twitter: {
		card: "summary_large_image",
	},
};

export default async function DocsLayout({
	children,
}: { children: ReactNode }) {
	const bodies = await promptBodies();
	return (
		<QuickstartProvider bodies={bodies}>
			<DocsDrawerProvider>
				<DocsScrollTop />
				<DocsMovedAnchor />
				<DocsTopNav />
				<div className="docs-shell">
					<DocsSidebar />
					<main className="docs-content">
						<DocsView>{children}</DocsView>
						<DocsTrail />
					</main>
					<DocsRail />
				</div>
				<footer className="docs-foot">
					<div className="docs-foot-in">
						<span>
							The{" "}
							<a href={GITHUB_URL} target="_blank" rel="noopener noreferrer">
								source code
							</a>{" "}
							is on GitHub.
						</span>
						{DOCS_FOOTER.map((item) => (
							<Link key={item.href} href={item.href}>
								{item.title}
							</Link>
						))}
					</div>
				</footer>
				<QuickstartDialog />
			</DocsDrawerProvider>
		</QuickstartProvider>
	);
}
