/**
 * Page scrolls that feel instant. Native smooth scrolling runs 500 to 800 ms
 * and can't be tuned, so in-page moves glide for at most 180 ms (ease-out:
 * the jump is visible at once and settles), and anything farther than about
 * two screens jumps, since a long glide only paints content nobody reads.
 * Reduced-motion readers always jump.
 */

const MIN_MS = 90;
const MAX_MS = 180;
const MAX_GLIDE_SCREENS = 2;

const easeOutQuart = (t: number) => 1 - (1 - t) ** 4;

let frame = 0;

function prefersReducedMotion(): boolean {
	return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function scrollWindowTo(top: number): void {
	cancelAnimationFrame(frame);
	const startY = window.scrollY;
	const distance = top - startY;
	if (
		distance === 0 ||
		prefersReducedMotion() ||
		Math.abs(distance) > window.innerHeight * MAX_GLIDE_SCREENS
	) {
		window.scrollTo({ top, left: 0, behavior: "instant" });
		return;
	}
	const duration = Math.min(MAX_MS, MIN_MS + Math.abs(distance) * 0.06);
	const started = performance.now();
	const step = (now: number) => {
		const t = Math.min(1, (now - started) / duration);
		window.scrollTo({
			top: startY + distance * easeOutQuart(t),
			left: 0,
			behavior: "instant",
		});
		if (t < 1) frame = requestAnimationFrame(step);
	};
	frame = requestAnimationFrame(step);
}

const SECTION_MIN_MS = 320;
const SECTION_MAX_MS = 720;

const easeInOutQuart = (t: number) =>
	t < 0.5 ? 8 * t ** 4 : 1 - (-2 * t + 2) ** 4 / 2;

export const sectionTravelMs = (distance: number): number =>
	Math.max(
		SECTION_MIN_MS,
		Math.min(SECTION_MAX_MS, 260 + Math.abs(distance) * 0.18),
	);

const INTERRUPTS = ["wheel", "touchstart", "keydown", "mousedown"] as const;

let releaseInput = () => {};

function stopOnInput(): () => void {
	const release = () => {
		for (const name of INTERRUPTS) window.removeEventListener(name, stop);
	};
	const stop = () => {
		cancelAnimationFrame(frame);
		release();
	};
	for (const name of INTERRUPTS) {
		window.addEventListener(name, stop, { passive: true });
	}
	return release;
}

export function travelToSection(el: Element): void {
	cancelAnimationFrame(frame);
	releaseInput();
	const margin = Number.parseFloat(getComputedStyle(el).scrollMarginTop) || 0;
	const limit = document.documentElement.scrollHeight - window.innerHeight;
	const end = Math.max(
		0,
		Math.min(el.getBoundingClientRect().top + window.scrollY - margin, limit),
	);
	const startY = window.scrollY;
	const distance = end - startY;
	if (prefersReducedMotion() || Math.abs(distance) < 2) {
		window.scrollTo({ top: end, left: 0, behavior: "instant" });
		return;
	}
	const duration = sectionTravelMs(distance);
	const started = performance.now();
	releaseInput = stopOnInput();
	const step = (now: number) => {
		const t = Math.min(1, (now - started) / duration);
		window.scrollTo({
			top: startY + distance * easeInOutQuart(t),
			left: 0,
			behavior: "instant",
		});
		if (t < 1) frame = requestAnimationFrame(step);
		else releaseInput();
	};
	frame = requestAnimationFrame(step);
}

export function scrollToElement(el: Element): void {
	const pad =
		Number.parseFloat(
			getComputedStyle(document.documentElement).scrollPaddingTop,
		) || 0;
	scrollWindowTo(el.getBoundingClientRect().top + window.scrollY - pad);
}
