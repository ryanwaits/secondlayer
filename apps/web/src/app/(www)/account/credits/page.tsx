import { AccountSeedProvider } from "@/lib/account-data";
import { accountReads } from "@/lib/server/dashboard-reads";
import { sessionToken } from "@/lib/server/session";
import { AccountCreditsPage } from "./credits-page";

export const preferredRegion = "fra1";
export const dynamic = "force-dynamic";

export default async function AccountBillingPage() {
	const token = await sessionToken();
	const account = token
		? await accountReads(token, [
				"billing",
				"caps",
				"credits",
				"usage",
				"alerts",
			])
		: {};
	return (
		<AccountSeedProvider seed={account}>
			<AccountCreditsPage />
		</AccountSeedProvider>
	);
}
