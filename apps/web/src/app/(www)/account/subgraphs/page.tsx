import { SubgraphsListSection } from "@/components/account/subgraphs/list-screen";
import { subgraphsListReads } from "@/lib/server/dashboard-reads";
import { savedIndexViews } from "@/lib/server/index-view";
import { sessionToken } from "@/lib/server/session";

export const preferredRegion = "fra1";
export const dynamic = "force-dynamic";

export default async function AccountSubgraphsPage() {
	const [token, views] = await Promise.all([sessionToken(), savedIndexViews()]);
	const initial = token ? await subgraphsListReads(token) : null;
	return (
		<SubgraphsListSection
			initial={initial}
			initialView={views.subgraphs ?? "rows"}
		/>
	);
}
