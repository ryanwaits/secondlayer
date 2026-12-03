import { ApiError, apiRequest, getSessionFromRequest } from "@/lib/api";
import { type BillingStatusResponse, billingFromStatus } from "@/lib/refill";
import { NextResponse } from "next/server";

export const preferredRegion = "fra1";

export async function GET(req: Request) {
	const sessionToken = getSessionFromRequest(req);
	if (!sessionToken) {
		return NextResponse.json({ error: "Sign in first" }, { status: 401 });
	}
	try {
		const status = await apiRequest<BillingStatusResponse>(
			"/api/billing/status",
			{ sessionToken },
		);
		return NextResponse.json(billingFromStatus(status));
	} catch (e) {
		if (e instanceof ApiError) {
			return NextResponse.json({ error: e.message }, { status: e.status });
		}
		return NextResponse.json({ error: "Internal error" }, { status: 500 });
	}
}
