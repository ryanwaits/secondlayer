import { opensNewKeyFlow } from "@/components/account/keys/key-view";
import { KeysScreen } from "@/components/account/keys/keys-screen";
import { AccountSeedProvider } from "@/lib/account-data";
import { accountReads } from "@/lib/server/dashboard-reads";
import { sessionToken } from "@/lib/server/session";

export const preferredRegion = "fra1";
export const dynamic = "force-dynamic";

export default async function AccountKeysPage({
	searchParams,
}: {
	searchParams: Promise<{ new?: string | string[] }>;
}) {
	const token = await sessionToken();
	const account = token ? await accountReads(token, ["keys", "apps"]) : {};
	const params = await searchParams;
	return (
		<AccountSeedProvider seed={account}>
			<KeysScreen openNew={opensNewKeyFlow(params)} />
		</AccountSeedProvider>
	);
}
