import type { ReactNode } from "react";

export default function LegalLayout({ children }: { children: ReactNode }) {
	return (
		<main className="writing-shell">
			<div className="writing-grid">
				<article className="writing-article">{children}</article>
			</div>
		</main>
	);
}
