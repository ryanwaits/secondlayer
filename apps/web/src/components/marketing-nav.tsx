"use client";

import { AccountAvatar, AccountMenu } from "@/components/account-menu";
import { countByDisplayStatus } from "@/components/account/webhooks/shared";
import {
	DASHBOARD_TABS,
	DashboardTabs,
} from "@/components/dashboard/shell/dashboard-tabs";
import { ViewCommand } from "@/components/dashboard/shell/view-command";
import { HomeLink } from "@/components/home-link";
import { IntentLink } from "@/components/intent-link";
import { Logo } from "@/components/logo";
import {
	clearAccountData,
	formatUsd,
	useAccountData,
} from "@/lib/account-data";
import { accountLabel } from "@/lib/account-label";
import { useAuth } from "@/lib/auth";
import { travelToSection } from "@/lib/scroll";
import { SITE_LINKS, type SiteLink, isActive, siteLinkHref } from "@/lib/site";
import { useSubgraphsCache } from "@/lib/subgraphs-store";
import { commandForPath } from "@/lib/terminal-command";
import { useWebhooksCache } from "@/lib/webhooks-store";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";

export function MarketingNav() {
	const pathname = usePathname();
	const { account, loading, logout } = useAuth();
	const { billing } = useAccountData();
	const { list, detail, missing } = useWebhooksCache();
	const { missing: missingSubgraphs } = useSubgraphsCache();
	const [open, setOpen] = useState(false);

	// biome-ignore lint/correctness/useExhaustiveDependencies: pathname is the close trigger
	useEffect(() => {
		setOpen(false);
	}, [pathname]);
	useEffect(() => {
		if (!open) return;
		const onKey = (e: KeyboardEvent) => {
			if (e.key === "Escape") setOpen(false);
		};
		document.addEventListener("keydown", onKey);
		const prev = document.body.style.overflow;
		document.body.style.overflow = "hidden";
		return () => {
			document.removeEventListener("keydown", onKey);
			document.body.style.overflow = prev;
		};
	}, [open]);

	if (pathname.startsWith("/docs")) return null;

	const onAccount = pathname === "/account" || pathname.startsWith("/account/");
	const dash = onAccount && (loading || account !== null);
	const failingWebhooks = list
		? countByDisplayStatus(list.data, "error")
		: undefined;
	const command = dash
		? commandForPath(
				pathname,
				(id) =>
					detail[id]?.data.name ?? list?.data.find((w) => w.id === id)?.name,
				(kind, key) =>
					key in (kind === "webhooks" ? missing : missingSubgraphs),
			)
		: null;

	return (
		<nav
			className={dash ? "marketing-nav is-dash" : "marketing-nav"}
			aria-label="Main"
		>
			<HomeLink signedIn={account !== null} className="marketing-nav-brand">
				<Logo size={22} />
				<span>secondlayer</span>
			</HomeLink>
			{dash ? (
				<DashboardTabs pathname={pathname} failingWebhooks={failingWebhooks} />
			) : (
				<>
					<div className="mnav-links">
						{SITE_LINKS.map((l) => (
							<SiteNavLink
								key={l.href}
								link={l}
								pathname={pathname}
								className="mnav-plain"
							/>
						))}
					</div>
					<span className="marketing-nav-spacer" />
				</>
			)}
			<div className="mnav-right">
				{dash && command ? <ViewCommand command={command} /> : null}
				{!loading && !account ? (
					<IntentLink
						href="/signin"
						className="mnav-plain"
						aria-current={pathname === "/signin" ? "page" : undefined}
					>
						Sign in
					</IntentLink>
				) : null}
				{loading ? (
					<span className="acct-chip-skeleton" aria-hidden="true" />
				) : account ? (
					<>
						<AccountMenu account={account} onSignOut={logout} />
						<span className="acct-mobile-avatar">
							<AccountAvatar account={account} size={28} />
						</span>
					</>
				) : null}
				<button
					type="button"
					className="mnav-burger"
					aria-expanded={open}
					aria-label={open ? "Close menu" : "Open menu"}
					onClick={() => setOpen((v) => !v)}
				>
					<svg
						width="16"
						height="16"
						viewBox="0 0 16 16"
						stroke="currentColor"
						strokeWidth="1.5"
						strokeLinecap="round"
						aria-hidden="true"
					>
						{open ? (
							<path d="M3 3l10 10M13 3L3 13" />
						) : (
							<path d="M2 5h12M2 11h12" />
						)}
					</svg>
				</button>
			</div>
			{open ? (
				<div className="mnav-sheet">
					{SITE_LINKS.map((l) => (
						<SiteNavLink
							key={l.href}
							link={l}
							pathname={pathname}
							onTravel={() => setOpen(false)}
						/>
					))}
					{account ? (
						<div className="mnav-sheet-account">
							<div className="acct-panel-head">
								<AccountAvatar account={account} size={36} />
								<div className="acct-panel-who">
									<span className="acct-panel-email">
										{accountLabel(account)}
									</span>
									<span className="acct-muted">
										{billing
											? `Balance ${formatUsd(billing.creditsUsdMicros)}`
											: "Hosted account"}
									</span>
								</div>
							</div>
							{dash ? (
								DASHBOARD_TABS.filter((t) => t.ready).map((t) => (
									<Link
										key={t.href}
										href={t.href}
										onClick={() => setOpen(false)}
									>
										{t.label}
									</Link>
								))
							) : (
								<Link href="/account" className="acct-btn solid full">
									Dashboard
								</Link>
							)}
							<Link href="/account/credits" className="acct-btn line full">
								Add credits
							</Link>
							<button
								type="button"
								className="mnav-sheet-quiet"
								onClick={() => {
									clearAccountData();
									logout();
								}}
							>
								Sign out
							</button>
						</div>
					) : loading ? null : (
						<div className="mnav-sheet-actions">
							<Link href="/signin" className="acct-btn solid full">
								Get an API key
							</Link>
							<Link href="/docs/cli" className="acct-btn line full">
								Install the CLI
							</Link>
							<Link href="/signin" className="mnav-sheet-quiet">
								Already have an account? Sign in
							</Link>
						</div>
					)}
				</div>
			) : null}
		</nav>
	);
}

function SiteNavLink({
	link,
	pathname,
	className,
	onTravel,
}: {
	link: SiteLink;
	pathname: string;
	className?: string;
	onTravel?: () => void;
}) {
	const href = siteLinkHref(link, pathname);
	if (href.startsWith("#")) {
		return (
			<a
				href={href}
				className={className}
				onClick={(event) => {
					const section = document.getElementById(href.slice(1));
					if (!section) return;
					event.preventDefault();
					onTravel?.();
					travelToSection(section);
				}}
			>
				{link.label}
			</a>
		);
	}
	return (
		<IntentLink
			href={href}
			className={className}
			aria-current={isActive(pathname, href) ? "page" : undefined}
		>
			{link.label}
		</IntentLink>
	);
}
