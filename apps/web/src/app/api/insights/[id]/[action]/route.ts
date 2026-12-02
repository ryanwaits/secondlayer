import { ApiError, apiRequest, getSessionFromRequest } from "@/lib/api";
import { crossSiteRefusal } from "@/lib/same-origin";
import { NextResponse } from "next/server";

export const preferredRegion = "fra1";

const UUID_RE = /^[0-9a-f-]{36}$/;

type Params = { params: Promise<{ id: string; action: string }> };

function invalid(error: string) {
	return NextResponse.json({ error }, { status: 400 });
}

async function handle(
	req: Request,
	method: "POST" | "DELETE",
	{ params }: Params,
): Promise<Response> {
	const refused = crossSiteRefusal(req);
	if (refused) return refused;
	const sessionToken = getSessionFromRequest(req);
	if (!sessionToken) {
		return NextResponse.json({ error: "Sign in first" }, { status: 401 });
	}

	const { id: prefixed, action } = await params;
	const allowed =
		method === "POST"
			? action === "dismiss" || action === "expected" || action === "snooze"
			: action === "expected" || action === "dismiss" || action === "snooze";
	if (!allowed) return invalid("Invalid action");

	let decoded: string;
	try {
		decoded = decodeURIComponent(prefixed);
	} catch {
		return invalid("Invalid insight id");
	}
	const parts = decoded.split(":");
	const [prefix, id] = parts;
	if (parts.length !== 2 || (prefix !== "t" && prefix !== "a")) {
		return invalid("Invalid insight id");
	}
	if (!id || !UUID_RE.test(id)) return invalid("Invalid insight id");

	let body: { until: string } | undefined;
	if (method === "POST" && action === "snooze") {
		let raw: { until?: unknown } | null;
		try {
			raw = await req.json();
		} catch {
			return invalid("Invalid body");
		}
		if (typeof raw?.until !== "string") return invalid("Invalid body");
		body = { until: raw.until };
	}

	const base = prefix === "t" ? "/api/insights" : "/api/accounts/insights";
	try {
		const result = await apiRequest<unknown>(`${base}/${id}/${action}`, {
			method,
			sessionToken,
			body,
		});
		return NextResponse.json(result);
	} catch (e) {
		if (e instanceof ApiError) {
			return NextResponse.json({ error: e.message }, { status: e.status });
		}
		return NextResponse.json({ error: "Internal error" }, { status: 500 });
	}
}

export function POST(req: Request, context: Params) {
	return handle(req, "POST", context);
}

export function DELETE(req: Request, context: Params) {
	return handle(req, "DELETE", context);
}
