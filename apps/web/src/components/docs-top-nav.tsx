"use client";

import { AccountAvatar, AccountMenu } from "@/components/account-menu";
import { useQuickstart } from "@/components/docs-prompt/quickstart";
import { DocsSearch } from "@/components/docs-search";
import { HomeLink } from "@/components/home-link";
import { Logo } from "@/components/logo";
import { useAuth } from "@/lib/auth";
import { GITHUB_URL } from "@/lib/site";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useDocsDrawer } from "../app/(www)/docs/docs-drawer";
import { DOCS_TABS, docsTabOf } from "../app/(www)/docs/nav";

export function DocsTopNav() {
	const { account, loading, logout } = useAuth();
	const { setDialogOpen } = useQuickstart();
	const { open, setOpen } = useDocsDrawer();
	const tab = docsTabOf(usePathname());

	return (
		<header className="docs-top">
			<div className="docs-top-in">
				<button
					type="button"
					className="docs-burger"
					aria-label="Open docs menu"
					aria-expanded={open}
					onClick={() => setOpen(!open)}
				>
					<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
						<path
							d="M2 4h12M2 8h12M2 12h12"
							stroke="currentColor"
							strokeWidth="1.5"
							fill="none"
						/>
					</svg>
				</button>
				<HomeLink
					signedIn={account !== null}
					className="docs-mark"
					label={account ? "secondlayer, Overview" : "secondlayer home"}
				>
					<Logo size={22} />
					<span className="docs-mark-name">secondlayer</span>
				</HomeLink>
				<nav className="docs-tabs" aria-label="Sections">
					{DOCS_TABS.map((t) => (
						<Link
							key={t.tab}
							href={t.href}
							aria-current={t.tab === tab ? "page" : undefined}
						>
							{t.label}
						</Link>
					))}
				</nav>
				<div className="docs-top-actions">
					<button
						type="button"
						className="docs-quickstart"
						onClick={() => setDialogOpen(true)}
					>
						Quickstart
					</button>
					<DocsSearch />
					<a
						className="docs-gh"
						href={GITHUB_URL}
						target="_blank"
						rel="noopener noreferrer"
						aria-label="GitHub"
					>
						<svg
							width="16"
							height="16"
							viewBox="0 0 16 16"
							fill="currentColor"
							role="img"
						>
							<title>GitHub</title>
							<path d="M8 0a8 8 0 0 0-2.5 15.6c.4 0 .5-.2.5-.4v-1.5c-2.2.5-2.7-1-2.7-1-.4-.9-.9-1.2-.9-1.2-.7-.5.1-.5.1-.5.8.1 1.2.8 1.2.8.7 1.3 1.9.9 2.3.7.1-.5.3-.9.5-1.1-1.8-.2-3.6-.9-3.6-4 0-.9.3-1.6.8-2.1-.1-.2-.4-1 .1-2.1 0 0 .7-.2 2.2.8a7.5 7.5 0 0 1 4 0c1.5-1 2.2-.8 2.2-.8.4 1.1.2 1.9.1 2.1.5.6.8 1.3.8 2.1 0 3.1-1.9 3.8-3.6 4 .3.3.6.8.6 1.5v2.2c0 .2.1.5.6.4A8 8 0 0 0 8 0z" />
						</svg>
					</a>
					{loading ? (
						<span className="acct-chip-skeleton" aria-hidden="true" />
					) : account ? (
						<>
							<AccountMenu account={account} onSignOut={logout} />
							<span className="acct-mobile-avatar">
								<AccountAvatar account={account} size={28} />
							</span>
						</>
					) : (
						<Link href="/signin" className="docs-signin">
							Sign in
						</Link>
					)}
				</div>
			</div>
		</header>
	);
}
