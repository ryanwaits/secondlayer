import { AccountFrame } from "@/components/account/account-frame";
import { AccountSeedProvider } from "@/lib/account-data";
import { AuthSeed } from "@/lib/auth";
import { accountRead, accountReads } from "@/lib/server/dashboard-reads";
import { sessionToken } from "@/lib/server/session";
import { warmHighlighter } from "@/lib/server/warm-instance";
import { after } from "next/server";

// Next to the API, and per request: the HTML carries one account's data, so
// no page under /account is ever prerendered or shared.
export const preferredRegion = "fra1";
export const dynamic = "force-dynamic";

export default async function AccountLayout({
	children,
}: {
	children: React.ReactNode;
}) {
	// The highlighter loads once the response is out, so no first request waits
	// on it; the account pages that render code find it warm afterwards.
	after(warmHighlighter);
	const token = await sessionToken();
	const [seed, read] = token
		? await Promise.all([accountReads(token, ["billing"]), accountRead(token)])
		: ([{}, null] as const);
	// No cookie, or one the API rejected, is signed out. An API that is slow or
	// down isn't: the browser asks /api/auth/me.
	const signedOut = !token || read?.kind === "rejected";
	const account = read?.kind === "ok" ? read.account : null;
	return (
		<>
			{/* First, so a different account drops the old data before the new seed lands. */}
			<AuthSeed account={account} />
			<AccountSeedProvider seed={seed}>
				<AccountFrame signedOut={signedOut}>{children}</AccountFrame>
			</AccountSeedProvider>
		</>
	);
}
