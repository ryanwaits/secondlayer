import Link from "next/link";
import type { ReactNode } from "react";

export function CardGrid({ children }: { children: ReactNode }) {
	return <div className="cards">{children}</div>;
}

export function Card({
	title,
	href,
	children,
}: {
	title: string;
	href: string;
	children: ReactNode;
}) {
	return (
		<Link className="card" href={href}>
			<b>{title}</b>
			<span>{children}</span>
		</Link>
	);
}
