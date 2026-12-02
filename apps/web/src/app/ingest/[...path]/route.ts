import {
	MAX_INGEST_BODY_BYTES,
	ingestRequestHeaders,
	ingestResponseHeaders,
	ingestUpstreamUrl,
	readBoundedBody,
} from "@/lib/posthog-ingest";
import type { NextRequest } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UPSTREAM_TIMEOUT_MS = 10_000;

async function forward(request: NextRequest): Promise<Response> {
	let url: string;
	try {
		url = ingestUpstreamUrl(request.nextUrl.pathname, request.nextUrl.search);
	} catch {
		return new Response(null, { status: 404 });
	}
	const hasBody = request.method !== "GET" && request.method !== "HEAD";
	let body: Uint8Array<ArrayBuffer> | undefined;
	if (hasBody) {
		const read = await readBoundedBody(request, MAX_INGEST_BODY_BYTES);
		if (read === null) {
			return new Response(null, { status: 413 });
		}
		body = read;
	}
	const upstream = await fetch(url, {
		method: request.method,
		headers: ingestRequestHeaders(request.headers),
		body,
		redirect: "manual",
		signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
	});
	if (upstream.status >= 300 && upstream.status < 400) {
		await upstream.body?.cancel();
		return new Response(null, { status: 502 });
	}
	return new Response(upstream.body, {
		status: upstream.status,
		headers: ingestResponseHeaders(upstream.headers),
	});
}

export const GET = forward;
export const POST = forward;
export const HEAD = forward;
export const OPTIONS = forward;
