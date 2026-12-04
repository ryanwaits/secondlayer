"use client";

import { markdownPath } from "@/lib/docs-agent";
import { copyMarkdown } from "@/lib/docs-clipboard";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { docsNavPages } from "./nav";
import { activeHeading, isAtScrollEnd } from "./outline-spy";

const FLASH_MS = 1500;

interface Head {
	id: string;
	text: string;
}

function readHeadings(): Head[] {
	const article = document.getElementById("docs-article");
	return Array.from(article?.querySelectorAll<HTMLElement>("h2[id]") ?? [])
		.filter((h) => !h.closest("details, .sdkr"))
		.map((h) => ({
			id: h.id,
			text: h.dataset.outline ?? h.textContent ?? "",
		}));
}

function useScrollspy(heads: Head[], held: { current: string }) {
	const [activeId, setActiveId] = useState("");

	useEffect(() => {
		setActiveId(heads[0]?.id ?? "");
		if (heads.length === 0) return;
		const spyLine = () => {
			const first = document.getElementById(heads[0].id);
			return (
				Number.parseFloat(
					getComputedStyle(document.documentElement).scrollPaddingTop,
				) +
				(first
					? Number.parseFloat(getComputedStyle(first).scrollMarginTop)
					: 0) +
				8
			);
		};
		let line = spyLine();
		let frame = 0;
		const read = () => {
			frame = 0;
			if (held.current) return;
			const tops = heads.map(
				(h) => document.getElementById(h.id)?.getBoundingClientRect().top ?? 0,
			);
			const at = activeHeading(
				tops,
				line,
				isAtScrollEnd(
					window.scrollY,
					window.innerHeight,
					document.documentElement.scrollHeight,
				),
			);
			if (at >= 0) setActiveId(heads[at].id);
		};
		const onScroll = () => {
			if (!frame) frame = requestAnimationFrame(read);
		};
		const onResize = () => {
			line = spyLine();
			onScroll();
		};
		const release = () => {
			held.current = "";
		};
		const onKey = (e: KeyboardEvent) => {
			if (
				[
					"ArrowDown",
					"ArrowUp",
					"PageDown",
					"PageUp",
					"Home",
					"End",
					" ",
				].includes(e.key)
			)
				release();
		};
		read();
		window.addEventListener("scroll", onScroll, { passive: true });
		window.addEventListener("resize", onResize);
		window.addEventListener("wheel", release, { passive: true });
		window.addEventListener("touchstart", release, { passive: true });
		window.addEventListener("keydown", onKey);
		return () => {
			if (frame) cancelAnimationFrame(frame);
			window.removeEventListener("scroll", onScroll);
			window.removeEventListener("resize", onResize);
			window.removeEventListener("wheel", release);
			window.removeEventListener("touchstart", release);
			window.removeEventListener("keydown", onKey);
		};
	}, [heads, held]);

	return [activeId, setActiveId] as const;
}

export function DocsRail() {
	const pathname = usePathname();
	const [heads, setHeads] = useState<Head[]>([]);
	const [copy, setCopy] = useState<"idle" | "done" | "failed">("idle");
	const held = useRef("");
	const timer = useRef(0);
	const [activeId, setActiveId] = useScrollspy(heads, held);

	// biome-ignore lint/correctness/useExhaustiveDependencies: pathname is a trigger — re-read headings on route change
	useEffect(() => {
		held.current = "";
		setHeads(readHeadings());
	}, [pathname]);

	useEffect(() => () => clearTimeout(timer.current), []);

	const route = pathname.replace(/\/$/, "");
	const hasMarkdown = docsNavPages().some((page) => page.href === route);
	const md = markdownPath(pathname);
	const label =
		copy === "done"
			? "Copied"
			: copy === "failed"
				? "Couldn't copy"
				: "Copy page for agent";

	return (
		<aside className="docs-rail" aria-label="On this page">
			<div className="docs-rail-in">
				{heads.length > 0 ? (
					<>
						<h6>On this page</h6>
						<ul>
							{heads.map((h) => (
								<li key={h.id}>
									<a
										href={`#${h.id}`}
										aria-current={h.id === activeId ? "location" : undefined}
										onClick={() => {
											held.current = h.id;
											setActiveId(h.id);
										}}
									>
										{h.text}
									</a>
								</li>
							))}
						</ul>
						<hr />
					</>
				) : null}
				<ul>
					{hasMarkdown ? (
						<>
							<li>
								<a
									className="docs-rail-act"
									href={md}
									target="_blank"
									rel="noopener noreferrer"
								>
									<svg viewBox="0 0 16 16" aria-hidden="true">
										<path d="M5 11 11 5M6 5h5v5" />
									</svg>
									Open as Markdown
								</a>
							</li>
							<li>
								<button
									type="button"
									className="docs-rail-act"
									onClick={async () => {
										const ok = await copyMarkdown(md).catch(() => false);
										setCopy(ok ? "done" : "failed");
										clearTimeout(timer.current);
										timer.current = window.setTimeout(
											() => setCopy("idle"),
											FLASH_MS,
										);
									}}
								>
									<svg viewBox="0 0 16 16" aria-hidden="true">
										<rect x="5" y="5" width="8" height="8" rx="1.5" />
										<path d="M3 11V4.5A1.5 1.5 0 0 1 4.5 3H11" />
									</svg>
									<span aria-live="polite">{label}</span>
								</button>
							</li>
						</>
					) : null}
					<li>
						<button
							type="button"
							className="docs-rail-act"
							onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}
						>
							<svg viewBox="0 0 16 16" aria-hidden="true">
								<circle cx="8" cy="8" r="6" />
								<path d="M8 11V5M5.5 7.5 8 5l2.5 2.5" />
							</svg>
							Scroll to top
						</button>
					</li>
				</ul>
				<hr />
				<p>
					Hosted reads use a key; start with a trial key, no account. 1M rows
					free a month.{" "}
					<Link href="/docs/authentication">Keys and billing</Link>
				</p>
			</div>
		</aside>
	);
}
