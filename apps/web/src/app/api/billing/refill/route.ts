import { ApiError, apiRequest, getSessionFromRequest } from "@/lib/api";
import type { Refill } from "@/lib/refill";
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
		belowUsd?: unknown;
		packUsd?: unknown;
	};
	try {
		const refill = await apiRequest<Refill>("/api/billing/refill", {
			method: "POST",
			body: { belowUsd: body.belowUsd ?? null, packUsd: body.packUsd },
			sessionToken,
		});
		return NextResponse.json(refill);
	} catch (e) {
		if (e instanceof ApiError) {
			return NextResponse.json({ error: e.message }, { status: e.status });
		}
		return NextResponse.json({ error: "Internal error" }, { status: 500 });
	}
}
