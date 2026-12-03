import Link from "next/link";

export function SelfHostLink() {
	return (
		<div className="shell selfhost">
			<Link className="more" href="/docs/self-host">
				Or self-host under MIT →
			</Link>
		</div>
	);
}
