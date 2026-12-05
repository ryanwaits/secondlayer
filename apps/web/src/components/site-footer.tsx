"use client";

import { IntentLink } from "@/components/intent-link";
import { Logo } from "@/components/logo";
import { GITHUB_URL } from "@/lib/site";
import { usePathname } from "next/navigation";

interface FooterLink {
	label: string;
	href: string;
	external?: boolean;
}

const COLS: { title: string; links: readonly FooterLink[] }[] = [
	{
		title: "Build",
		links: [
			{ label: "Read decoded data", href: "/docs/index" },
			{ label: "Define tables", href: "/docs/subgraphs" },
			{ label: "Get webhooks", href: "/docs/webhooks" },
			{ label: "Stream raw blocks", href: "/docs/streams" },
			{ label: "Download history", href: "/docs/archive" },
		],
	},
	{
		title: "Data",
		links: [
			{ label: "Contract state", href: "/data/contract-state" },
			{ label: "PoX-5", href: "/data/pox5" },
			{ label: "sBTC", href: "/data/sbtc" },
			{ label: "Runes", href: "/data/runes" },
		],
	},
	{
		title: "Developers",
		links: [
			{ label: "Docs", href: "/docs" },
			{ label: "API reference", href: "/docs/api-reference" },
			{ label: "CLI", href: "/docs/cli" },
			{ label: "Self-host", href: "/docs/self-host" },
			{ label: "Verify", href: "/docs/verification" },
			{ label: "llms.txt", href: "/llms.txt", external: true },
		],
	},
	{
		title: "Company",
		links: [
			{ label: "Pricing", href: "/pricing" },
			{ label: "Blog", href: "/blog" },
			{ label: "Changelog", href: "/docs/changelog" },
			{ label: "GitHub", href: GITHUB_URL, external: true },
			{ label: "About", href: "/about" },
			{ label: "Privacy", href: "/privacy" },
			{ label: "Terms", href: "/terms" },
		],
	},
];

export function SiteFooter() {
	const pathname = usePathname();
	if (pathname.startsWith("/docs")) return null;

	return (
		<footer className="site-footer">
			<div className="site-footer-in">
				<div className="site-footer-grid">
					<div className="site-footer-brand">
						<IntentLink href="/" className="b">
							<Logo size={22} />
							<span>secondlayer</span>
						</IntentLink>
						<p className="site-footer-copy">
							© {new Date().getFullYear()} Secondlayer
						</p>
					</div>
					{COLS.map((col) => (
						<div className="site-footer-col" key={col.title}>
							<h5>{col.title}</h5>
							<ul>
								{col.links.map((l) => (
									<li key={l.label}>
										{l.external ? (
											<a href={l.href} rel="noopener noreferrer">
												{l.label}
											</a>
										) : (
											<IntentLink href={l.href}>{l.label}</IntentLink>
										)}
									</li>
								))}
							</ul>
						</div>
					))}
				</div>
			</div>
		</footer>
	);
}
