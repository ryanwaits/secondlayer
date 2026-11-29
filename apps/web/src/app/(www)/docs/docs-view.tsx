"use client";

import { githubSourcePath } from "@/lib/docs-agent";
import { GITHUB_URL } from "@/lib/site";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { type ReactNode, useEffect } from "react";
import { docsSidebarPages, docsTabOf } from "./nav";

function lookup(pathname: string) {
	const route = pathname.replace(/\/$/, "") || "/docs";
	const tab = docsTabOf(route);
	const pages = docsSidebarPages().filter((p) => p.tab === tab);
	const at = pages.findIndex((p) => p.href === route);
	if (at < 0) return null;
	return { prev: pages[at - 1], next: pages[at + 1] };
}

function Arrow({ direction }: { direction: "prev" | "next" }) {
	return (
		<svg
			viewBox="0 0 16 16"
			fill="none"
			stroke="currentColor"
			strokeWidth="1.4"
			aria-hidden="true"
		>
			<path
				d={direction === "prev" ? "M13 8H3M7 4 3 8l4 4" : "M3 8h10M9 4l4 4-4 4"}
			/>
		</svg>
	);
}

function openHashTarget(hash: string) {
	const id = decodeURIComponent(hash.replace(/^#/, ""));
	const target = id ? document.getElementById(id) : null;
	if (!target) return;
	let opened = false;
	for (
		let d = target.closest("details");
		d;
		d = d.parentElement?.closest("details") ?? null
	) {
		if (!d.open) {
			d.open = true;
			opened = true;
		}
	}
	if (opened) target.scrollIntoView();
}

export function DocsView({ children }: { children: ReactNode }) {
	const pathname = usePathname();
	const info = lookup(pathname);

	// Deep links open the collapsed row they point at: on load, on hash/history
	// navigation, and on same-page link clicks (client-side links fire neither event).
	// biome-ignore lint/correctness/useExhaustiveDependencies: re-run on every page change
	useEffect(() => {
		const fromLocation = () => openHashTarget(window.location.hash);
		const fromClick = (e: MouseEvent) => {
			const a = (e.target as Element).closest<HTMLAnchorElement>(
				"a[href*='#']",
			);
			if (!a) return;
			const url = new URL(a.href, window.location.href);
			if (url.pathname === window.location.pathname) openHashTarget(url.hash);
		};
		const article = document.getElementById("docs-article");
		fromLocation();
		window.addEventListener("hashchange", fromLocation);
		window.addEventListener("popstate", fromLocation);
		article?.addEventListener("click", fromClick);
		return () => {
			window.removeEventListener("hashchange", fromLocation);
			window.removeEventListener("popstate", fromLocation);
			article?.removeEventListener("click", fromClick);
		};
	}, [pathname]);

	return (
		<article className="docs-article" id="docs-article">
			{info && (info.prev || info.next) ? (
				<div className="docs-titlenav">
					{info.prev ? (
						<Link
							href={info.prev.href}
							rel="prev"
							aria-label={`Previous: ${info.prev.title}`}
						>
							<Arrow direction="prev" />
						</Link>
					) : null}
					{info.next ? (
						<Link
							href={info.next.href}
							rel="next"
							aria-label={`Next: ${info.next.title}`}
						>
							<Arrow direction="next" />
						</Link>
					) : null}
				</div>
			) : null}
			{children}
			{info && (info.prev || info.next) ? (
				<nav className="docs-pn" aria-label="Previous and next">
					{info.prev ? (
						<Link href={info.prev.href} rel="prev">
							<span>Previous</span>
							<b>{info.prev.title}</b>
						</Link>
					) : (
						<span />
					)}
					{info.next ? (
						<Link href={info.next.href} rel="next">
							<span>Next</span>
							<b>{info.next.title}</b>
						</Link>
					) : null}
				</nav>
			) : null}
			<a
				className="docs-edit"
				href={`${GITHUB_URL}/blob/main/apps/web/src/app/(www)/${githubSourcePath(pathname)}`}
				target="_blank"
				rel="noopener noreferrer"
			>
				Edit on GitHub
			</a>
		</article>
	);
}
