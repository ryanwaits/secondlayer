import { ApiError, apiRequest, getSessionFromRequest } from "@/lib/api";
import { crossSiteRefusal } from "@/lib/same-origin";
import { NextResponse } from "next/server";

export const preferredRegion = "fra1";

const NO_STORE = { "Cache-Control": "no-store" };

export async function POST(req: Request) {
	const refused = crossSiteRefusal(req);
	if (refused) return refused;
	const sessionToken = getSessionFromRequest(req);
	if (!sessionToken) {
		return NextResponse.json({ error: "Sign in first" }, { status: 401 });
	}
	const body = (await req.json().catch(() => ({}))) as { ghostKey?: unknown };
	if (typeof body.ghostKey !== "string") {
		return NextResponse.json(
			{ error: "ghostKey is required" },
			{ status: 400 },
		);
	}
	try {
		const claimed = await apiRequest<{
			key: string;
			name: string;
			claimedFrom: { prefix: string; rowsRead: number };
		}>("/api/keys/claim", {
			method: "POST",
			body: { ghostKey: body.ghostKey },
			sessionToken,
		});
		return NextResponse.json(
			{
				key: claimed.key,
				name: claimed.name,
				rowsRead: claimed.claimedFrom.rowsRead,
			},
			{ status: 201, headers: NO_STORE },
		);
	} catch (e) {
		if (e instanceof ApiError) {
			return NextResponse.json(
				{ error: e.message },
				{ status: e.status, headers: NO_STORE },
			);
		}
		return NextResponse.json({ error: "Internal error" }, { status: 500 });
	}
}
