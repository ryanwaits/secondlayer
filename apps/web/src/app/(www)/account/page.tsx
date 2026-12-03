import { AccountOverview } from "@/components/account/overview/account-overview";
import {
	FirstRowsCode,
	FirstRowsPrompt,
} from "@/components/account/overview/first-rows-code";
import { type AccountSeed, AccountSeedProvider } from "@/lib/account-data";
import { firstRowsGuideMayShow } from "@/lib/onboarding";
import {
	accountReads,
	subgraphsListReads,
	webhooksListReads,
} from "@/lib/server/dashboard-reads";
import { sessionToken } from "@/lib/server/session";

export const preferredRegion = "fra1";
export const dynamic = "force-dynamic";

export default async function AccountOverviewPage() {
	const token = await sessionToken();
	const [account, webhooks, subgraphs] = token
		? await Promise.all([
				accountReads(token, ["billing", "caps", "keys", "usage", "rows"]),
				webhooksListReads(token),
				subgraphsListReads(token),
			])
		: [{} as AccountSeed, null, null];
	const pushed =
		(webhooks?.list.kind === "ok" && webhooks.list.data.length > 0) ||
		(subgraphs?.kind === "ok" && subgraphs.data.length > 0);
	const guide = firstRowsGuideMayShow(account.keys ?? null, new Date(), pushed);
	return (
		<AccountSeedProvider seed={account}>
			<AccountOverview
				firstRowsCode={guide ? <FirstRowsCode /> : null}
				firstRowsPrompt={guide ? <FirstRowsPrompt /> : null}
				initial={webhooks && subgraphs ? { webhooks, subgraphs } : null}
			/>
		</AccountSeedProvider>
	);
}
