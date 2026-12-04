import { ApiError, apiRequest } from "@/lib/api";
import { crossSiteRefusal } from "@/lib/same-origin";
import { NextResponse } from "next/server";

export const preferredRegion = "fra1";

const NO_STORE = { "Cache-Control": "no-store" };

function failure(e: unknown) {
	if (e instanceof ApiError) {
		return NextResponse.json(
			{ error: e.message },
			{ status: e.status, headers: NO_STORE },
		);
	}
	return NextResponse.json(
		{ error: "Internal error" },
		{ status: 500, headers: NO_STORE },
	);
}

export async function GET(req: Request) {
	const token = new URL(req.url).searchParams.get("token") ?? "";
	try {
		const data = await apiRequest<unknown>(
			`/api/sentinel/consent?token=${encodeURIComponent(token)}`,
		);
		return NextResponse.json(data, { headers: NO_STORE });
	} catch (e) {
		return failure(e);
	}
}

export async function POST(req: Request) {
	const refused = crossSiteRefusal(req);
	if (refused) return refused;
	if (
		!req.headers
			.get("content-type")
			?.toLowerCase()
			.startsWith("application/json")
	) {
		return NextResponse.json(
			{ error: "Content-Type must be application/json" },
			{ status: 415, headers: NO_STORE },
		);
	}
	try {
		const body = await req.json();
		const data = await apiRequest<{ redirect: string | null }>(
			"/api/sentinel/consent",
			{ method: "POST", body },
		);
		return NextResponse.json(data, { headers: NO_STORE });
	} catch (e) {
		return failure(e);
	}
}
