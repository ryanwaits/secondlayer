export function CopyIcon({ strokeWidth = 1.3 }: { strokeWidth?: number }) {
	return (
		<svg
			className="ic-copy"
			viewBox="0 0 16 16"
			fill="none"
			stroke="currentColor"
			strokeWidth={strokeWidth}
			aria-hidden="true"
		>
			<rect x="5.5" y="5.5" width="8" height="8" rx="1.5" />
			<path d="M10.5 5.5v-2a1 1 0 0 0-1-1h-6a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2" />
		</svg>
	);
}

export function CheckIcon({ strokeWidth = 1.5 }: { strokeWidth?: number }) {
	return (
		<svg
			className="ic-done"
			viewBox="0 0 16 16"
			fill="none"
			stroke="currentColor"
			strokeWidth={strokeWidth}
			strokeLinecap="round"
			strokeLinejoin="round"
			aria-hidden="true"
		>
			<path d="M3.5 8.5l3 3 6-7" />
		</svg>
	);
}
