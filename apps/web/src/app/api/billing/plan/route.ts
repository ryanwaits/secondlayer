import { ApiError, apiRequest, getSessionFromRequest } from "@/lib/api";
import { crossSiteRefusal } from "@/lib/same-origin";
import { NextResponse } from "next/server";

export const preferredRegion = "fra1";

export async function POST(req: Request) {
	const refused = crossSiteRefusal(req);
	if (refused) return refused;
	const sessionToken = getSessionFromRequest(req);
	if (!sessionToken) {
		return NextResponse.json({ error: "Sign in first" }, { status: 401 });
	}
	const body = (await req.json().catch(() => ({}))) as {
		plan?: unknown;
		interval?: unknown;
	};
	try {
		const { url } = await apiRequest<{ url: string | null }>(
			"/api/billing/plan",
			{
				method: "POST",
				body: { plan: body.plan, interval: body.interval },
				sessionToken,
			},
		);
		return NextResponse.json({ url });
	} catch (e) {
		if (e instanceof ApiError) {
			return NextResponse.json({ error: e.message }, { status: e.status });
		}
		return NextResponse.json({ error: "Internal error" }, { status: 500 });
	}
}
