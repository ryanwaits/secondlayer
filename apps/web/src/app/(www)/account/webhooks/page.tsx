import { WebhooksListSection } from "@/components/account/webhooks/list-panel";
import { webhooksListReads } from "@/lib/server/dashboard-reads";
import { savedIndexViews } from "@/lib/server/index-view";
import { sessionToken } from "@/lib/server/session";

export const preferredRegion = "fra1";
export const dynamic = "force-dynamic";

export default async function AccountWebhooksPage() {
	const [token, views] = await Promise.all([sessionToken(), savedIndexViews()]);
	const initial = token ? await webhooksListReads(token) : null;
	return (
		<WebhooksListSection
			initial={initial}
			initialView={views.webhooks ?? "rows"}
		/>
	);
}
