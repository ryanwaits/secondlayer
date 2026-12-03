import { RowsSection } from "@/components/account/rows/rows-panel";
import { AccountSeedProvider } from "@/lib/account-data";
import { accountReads } from "@/lib/server/dashboard-reads";
import { sessionToken } from "@/lib/server/session";

export const preferredRegion = "fra1";
export const dynamic = "force-dynamic";

export default async function AccountRowsPage() {
	const token = await sessionToken();
	const account = token ? await accountReads(token, ["rows", "keys"]) : {};
	return (
		<AccountSeedProvider seed={account}>
			<RowsSection />
		</AccountSeedProvider>
	);
}
