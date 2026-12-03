"use client";

import { SessionUnreachable } from "@/components/session-unreachable";
import { useAuth } from "@/lib/auth";

export function AccountFrame({
	children,
	signedOut = false,
}: {
	children: React.ReactNode;
	signedOut?: boolean;
}) {
	const { account, loading, unreachable } = useAuth();
	// Signed out is the one case that still blocks: nothing account-specific
	// ever mounts for a visitor who isn't authenticated. While `loading` is
	// still resolving, though, the shell and its children render right away
	// instead of waiting on `/auth/me` — `children` start their own fetches
	// immediately, and a proxy 401 just reads as "signed out" once loading
	// catches up (each page's own store/notice handling covers that).
	if (unreachable && !signedOut) return <SessionUnreachable />;
	if (signedOut || (!loading && !account)) {
		return (
			<div className="login-page">
				<div className="login-card">
					<span className="login-eyebrow">Account</span>
					<h1 className="login-title">Sign in to get a key</h1>
					<p className="login-disclaimer">
						Your API key reads the hosted API at api.secondlayer.tools.
					</p>
					<a href="/signin" className="login-submit account-link-button">
						Sign in
					</a>
				</div>
			</div>
		);
	}

	return (
		<div className="acct-page">
			<main className="acct-main">{children}</main>
		</div>
	);
}
