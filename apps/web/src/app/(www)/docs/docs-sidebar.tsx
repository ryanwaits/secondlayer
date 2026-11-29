"use client";

import docsNewPages from "@/generated/docs-new.json";
import { clearAccountData } from "@/lib/account-data";
import { useAuth } from "@/lib/auth";
import { isFresh } from "@/lib/docs-new.mjs";
import { DOCS_STRIP } from "@/lib/nav";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { useDocsDrawer } from "./docs-drawer";
import { DOCS_TABS, docsGroupLabel, docsTabGroups, docsTabOf } from "./nav";

const REVEAL_MARGIN = 8;

function revealNearest(nav: HTMLElement, row: HTMLElement) {
	const r = row.getBoundingClientRect();
	const n = nav.getBoundingClientRect();
	if (r.top < n.top) nav.scrollTop -= n.top + REVEAL_MARGIN - r.top;
	else if (r.bottom > n.bottom) {
		nav.scrollTop += r.bottom - (n.bottom - REVEAL_MARGIN);
	}
}

const NEW_PAGES: Record<string, string> = docsNewPages;

export function DocsSidebar() {
	const pathname = usePathname();
	const { account, loading, logout } = useAuth();
	const { open, setOpen } = useDocsDrawer();
	const [now, setNow] = useState(0);
	useEffect(() => setNow(Date.now()), []);
	const tab = docsTabOf(pathname);
	const groups = docsTabGroups(tab);

	// biome-ignore lint/correctness/useExhaustiveDependencies: pathname is a trigger — reveal the active row per page
	useEffect(() => {
		const nav = document.querySelector<HTMLElement>(".docs-nav-in");
		const row = nav?.querySelector<HTMLElement>(".docs-nav-item.active");
		if (!nav || !row) return;
		revealNearest(nav, row);
	}, [pathname]);

	// biome-ignore lint/correctness/useExhaustiveDependencies: pathname is a trigger — close the drawer on navigation
	useEffect(() => {
		setOpen(false);
	}, [pathname, setOpen]);

	useEffect(() => {
		if (!open) return;
		function onKey(e: KeyboardEvent) {
			if (e.key === "Escape") setOpen(false);
		}
		document.addEventListener("keydown", onKey);
		return () => document.removeEventListener("keydown", onKey);
	}, [open, setOpen]);

	return (
		<>
			{open && (
				<button
					type="button"
					className="docs-nav-overlay"
					aria-label="Close navigation"
					onClick={() => setOpen(false)}
				/>
			)}
			<aside className={`docs-nav${open ? " open" : ""}`} aria-label="Docs">
				<div className="docs-nav-in">
					<div className="docs-nav-group docs-nav-phone">
						<div className="docs-nav-grouplabel">Sections</div>
						<div className="docs-nav-phone-grid">
							{DOCS_TABS.map((t) => (
								<Link
									key={t.tab}
									href={t.href}
									className={`docs-nav-item${t.tab === tab ? " active" : ""}`}
								>
									{t.label}
								</Link>
							))}
						</div>
						<div className="docs-nav-grouplabel">Site</div>
						<div className="docs-nav-phone-grid">
							{DOCS_STRIP.map((p) => (
								<Link key={p.href} href={p.href} className="docs-nav-item">
									{p.label}
								</Link>
							))}
							{!loading && !account ? (
								<Link href="/signin" className="docs-nav-item">
									Sign in
								</Link>
							) : null}
							{account ? (
								<Link href="/account/keys" className="docs-nav-item">
									Account
								</Link>
							) : null}
							{account ? (
								<button
									type="button"
									className="docs-nav-item"
									onClick={() => {
										clearAccountData();
										logout();
									}}
								>
									Sign out
								</button>
							) : null}
						</div>
					</div>
					{groups.map((group) => {
						const label = docsGroupLabel(group, groups.length);
						return (
							<div className="docs-nav-group" key={group.label}>
								{label ? (
									<div className="docs-nav-grouplabel">{label}</div>
								) : null}
								{group.items.map((item) => {
									const current = pathname === item.href;
									return (
										<Link
											key={item.href}
											href={item.href}
											aria-current={current ? "page" : undefined}
											className={`docs-nav-item${current ? " active" : ""}`}
										>
											{item.title}
											{isFresh(NEW_PAGES[item.href], now) ? (
												<span className="docs-nav-new">New</span>
											) : null}
										</Link>
									);
								})}
							</div>
						);
					})}
				</div>
			</aside>
		</>
	);
}
