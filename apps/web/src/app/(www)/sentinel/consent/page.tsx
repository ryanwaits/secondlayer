"use client";

import { useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useState } from "react";

const HEADING = "Allow Sentinel to use your secondlayer account";
const SCOPE =
	"If you allow it, Sentinel can create keys on this account and read with them, billed to your balance.";
const GONE =
	"This link expired or was already used. Start again from Sentinel.";

interface ConsentDetails {
	email: string;
	requestedAt: string;
	expiresAt: string;
	requesterIp: string | null;
}

type View =
	| { kind: "loading" }
	| { kind: "review"; details: ConsentDetails }
	| { kind: "declined" }
	| { kind: "leaving" }
	| { kind: "gone" };

function formatUtcMinute(iso: string): string {
	return `${new Date(iso).toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

function ConsentContent() {
	const searchParams = useSearchParams();
	const [token] = useState(() => searchParams.get("token"));
	const [view, setView] = useState<View>(
		token ? { kind: "loading" } : { kind: "gone" },
	);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);

	useEffect(() => {
		if (!token) return;
		window.history.replaceState(window.history.state, "", "/sentinel/consent");
		let live = true;
		(async () => {
			try {
				const res = await fetch(
					`/api/sentinel/consent?token=${encodeURIComponent(token)}`,
					{ cache: "no-store" },
				);
				if (!res.ok) throw new Error("gone");
				const details = (await res.json()) as ConsentDetails;
				if (live) setView({ kind: "review", details });
			} catch {
				if (live) setView({ kind: "gone" });
			}
		})();
		return () => {
			live = false;
		};
	}, [token]);

	const answer = useCallback(
		async (decision: "allow" | "decline") => {
			if (!token) return;
			setBusy(true);
			setError(null);
			try {
				const res = await fetch("/api/sentinel/consent", {
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify({ token, decision }),
				});
				if (res.status === 410) {
					setView({ kind: "gone" });
					return;
				}
				const data = (await res.json().catch(() => ({}))) as {
					redirect?: string | null;
				};
				if (!res.ok) throw new Error("failed");
				if (decision === "decline") {
					setView({ kind: "declined" });
					return;
				}
				if (!data.redirect) throw new Error("failed");
				setView({ kind: "leaving" });
				window.location.href = data.redirect;
			} catch {
				setError("Something went wrong. Try again.");
				setBusy(false);
			}
		},
		[token],
	);

	return (
		<div className="login-page">
			<div className="login-card">
				{view.kind === "loading" && (
					<p className="login-sent-desc">Loading the request…</p>
				)}
				{view.kind === "review" && (
					<form
						onSubmit={(e) => {
							e.preventDefault();
							void answer("allow");
						}}
					>
						<span className="login-eyebrow">Sentinel</span>
						<h1 className="login-title">{HEADING}</h1>
						<p className="cli-login-lead">
							Account <strong>{view.details.email}</strong>
						</p>
						<p className="cli-login-lead">
							Requested {formatUtcMinute(view.details.requestedAt)}
							{view.details.requesterIp
								? ` from ${view.details.requesterIp}`
								: ""}
						</p>
						<p className="cli-login-warn">{SCOPE}</p>
						{error && <p className="login-error">{error}</p>}
						<button type="submit" className="login-submit" disabled={busy}>
							{busy ? "Allowing..." : "Allow"}
						</button>
						<button
							type="button"
							className="cli-login-cancel"
							onClick={() => void answer("decline")}
							disabled={busy}
						>
							Not now
						</button>
					</form>
				)}
				{view.kind === "leaving" && (
					<div className="login-sent">
						<p className="login-sent-title">Allowed.</p>
						<p className="login-sent-desc">Returning you to Sentinel.</p>
					</div>
				)}
				{view.kind === "declined" && (
					<div className="login-sent">
						<p className="login-sent-desc">
							No change. You can close this page.
						</p>
					</div>
				)}
				{view.kind === "gone" && (
					<div className="login-sent">
						<p className="login-sent-desc">{GONE}</p>
					</div>
				)}
			</div>
		</div>
	);
}

export default function SentinelConsentPage() {
	return (
		<Suspense>
			<ConsentContent />
		</Suspense>
	);
}
