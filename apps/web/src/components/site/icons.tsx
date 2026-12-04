import type { ReactNode } from "react";

function Glyph({ children }: { children: ReactNode }) {
	return (
		<svg
			viewBox="0 0 20 20"
			fill="none"
			stroke="currentColor"
			strokeWidth="1.2"
			strokeLinecap="round"
			strokeLinejoin="round"
			aria-hidden="true"
		>
			{children}
		</svg>
	);
}

export function LockIcon() {
	return (
		<Glyph>
			<rect x="4" y="9" width="12" height="8.5" rx="2" />
			<path d="M7 9V6.5a3 3 0 0 1 6 0V9" />
			<path className="glyph-pri" d="M10 12.25v2" />
		</Glyph>
	);
}

export function LayersIcon() {
	return (
		<Glyph>
			<path d="M3 6 11.75 2.5 17 6 8.25 9.5ZM3 14 8.25 17.5 17 14" />
			<path className="glyph-pri" d="M3 10 8.25 13.5 17 10" />
		</Glyph>
	);
}

export function ShieldCheckIcon() {
	return (
		<Glyph>
			<path d="M10 2.5 16 5v5c0 3.6-2.6 6.2-6 7.5-3.4-1.3-6-3.9-6-7.5V5Z" />
			<path className="glyph-pri" d="m7.25 10 2 2 3.5-3.75" />
		</Glyph>
	);
}

export function PulseIcon() {
	return (
		<Glyph>
			<path d="M4 11h4l2-5 3 9 2-4h1" />
			<circle className="glyph-pri" cx="16.5" cy="11" r="1.2" />
		</Glyph>
	);
}

export function TableIcon() {
	return (
		<Glyph>
			<rect x="3" y="4" width="14" height="12" rx="2" />
			<path className="glyph-pri" d="M3 8h14M8 8v8" />
		</Glyph>
	);
}

export function RowsIcon() {
	return (
		<Glyph>
			<path d="M4 6h12M4 10h12M4 14h8" />
			<path className="glyph-pri" d="M14 14h2" />
		</Glyph>
	);
}

export function WavesIcon() {
	return (
		<Glyph>
			<path d="M3 7c2.5-2 4.5 2 7 0s4.5-2 7 0M3 13c2.5-2 4.5 2 7 0s4.5-2 7 0" />
			<path className="glyph-pri" d="M3 10c2.5-2 4.5 2 7 0s4.5-2 7 0" />
		</Glyph>
	);
}

export function UndoIcon() {
	return (
		<Glyph>
			<path d="M7 4 3.5 7.5 7 11" />
			<path d="M3.5 7.5h8.5a4.5 4.5 0 0 1 0 9H8" />
		</Glyph>
	);
}

export function HistoryIcon() {
	return (
		<Glyph>
			<path d="M3.5 10a6.5 6.5 0 1 0 1.9-4.6L3.5 7.3M3.5 3.5v3.8h3.8" />
			<path className="glyph-pri" d="M10 6.5V10l2.5 1.5" />
		</Glyph>
	);
}
