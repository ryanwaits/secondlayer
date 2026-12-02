const INGEST_HOST = "https://us.i.posthog.com";
const ASSETS_HOST = "https://us-assets.i.posthog.com";
const INGEST_PREFIX = "/ingest/";
const STATIC_PREFIX = "static/";

export const MAX_INGEST_BODY_BYTES = 2 * 1024 * 1024;

const FORWARDED_HEADERS = [
	"content-type",
	"content-encoding",
	"accept",
	"accept-language",
	"user-agent",
	"x-forwarded-for",
	"origin",
];

export function ingestUpstreamUrl(pathname: string, search: string): string {
	if (!pathname.startsWith(INGEST_PREFIX)) {
		throw new Error("not an ingest path");
	}
	const rest = pathname.slice(INGEST_PREFIX.length);
	const trimmed = rest.endsWith("/") ? rest.slice(0, -1) : rest;
	if (trimmed.length === 0) {
		throw new Error("invalid ingest path");
	}
	for (const segment of trimmed.split("/")) {
		if (segment.length === 0) {
			throw new Error("invalid ingest path");
		}
		let decoded: string;
		try {
			decoded = decodeURIComponent(segment);
		} catch {
			throw new Error("invalid ingest path");
		}
		if (
			decoded.length === 0 ||
			decoded === "." ||
			decoded === ".." ||
			decoded.includes("/") ||
			decoded.includes("\\")
		) {
			throw new Error("invalid ingest path");
		}
	}
	if (rest.startsWith(STATIC_PREFIX)) {
		return `${ASSETS_HOST}/${rest}${search}`;
	}
	return `${INGEST_HOST}/${rest}${search}`;
}

export function ingestRequestHeaders(incoming: Headers): Headers {
	const headers = new Headers();
	for (const name of FORWARDED_HEADERS) {
		const value = incoming.get(name);
		if (value !== null) headers.set(name, value);
	}
	return headers;
}

const DROPPED_RESPONSE_HEADERS = [
	"content-encoding",
	"content-length",
	"transfer-encoding",
	"connection",
	"set-cookie",
	"location",
	"refresh",
];

export function ingestResponseHeaders(upstream: Headers): Headers {
	const headers = new Headers(upstream);
	for (const name of DROPPED_RESPONSE_HEADERS) headers.delete(name);
	return headers;
}

export async function readBoundedBody(
	request: Request,
	maxBytes: number = MAX_INGEST_BODY_BYTES,
): Promise<Uint8Array<ArrayBuffer> | null> {
	const declared = request.headers.get("content-length");
	if (declared !== null) {
		const length = Number(declared);
		if (Number.isFinite(length) && length > maxBytes) {
			return null;
		}
	}
	if (!request.body) {
		return new Uint8Array(new ArrayBuffer(0));
	}
	const reader = request.body.getReader();
	const chunks: Uint8Array[] = [];
	let total = 0;
	try {
		while (true) {
			const { done, value } = await reader.read();
			if (done) break;
			total += value.byteLength;
			if (total > maxBytes) {
				await reader.cancel();
				return null;
			}
			chunks.push(value);
		}
	} finally {
		reader.releaseLock();
	}
	const buffer = new ArrayBuffer(total);
	const merged = new Uint8Array(buffer);
	let offset = 0;
	for (const chunk of chunks) {
		merged.set(chunk, offset);
		offset += chunk.byteLength;
	}
	return merged;
}
