/**
 * The node's own view of both chains: the Stacks tip it holds and the newest
 * Bitcoin block it has seen. `/public/status` carries it so a reader can tell
 * "Stacks stopped making blocks" (the node is level with our index and Bitcoin
 * kept moving) from "we fell behind" (the node is ahead of our index). The
 * Bitcoin height also keeps moving through a Stacks stall, which the burn
 * height on our last indexed block cannot.
 *
 * Every open tab polls `/public/status`, so the node is read at most once per
 * `ttlMs` (concurrent requests share one read) with a short timeout. A failed
 * read is null and is not cached, so the next request tries again.
 */
export type NodeTip = {
	stacksTip: number;
	bitcoinTip: number;
};

export type NodeTipOptions = {
	fetchInfo?: () => Promise<unknown>;
	now?: () => number;
	ttlMs?: number;
	timeoutMs?: number;
};

const TIMEOUT_MS = 4_000;

function fetchNodeInfo(timeoutMs: number = TIMEOUT_MS): Promise<unknown> {
	const url = process.env.STACKS_NODE_RPC_URL || "http://localhost:20443";
	return fetch(`${url}/v2/info`, {
		signal: AbortSignal.timeout(timeoutMs),
	}).then((res) => (res.ok ? res.json() : null));
}

export function readNodeInfo(body: unknown): NodeTip | null {
	const info = body as {
		stacks_tip_height?: unknown;
		burn_block_height?: unknown;
	} | null;
	const stacksTip = info?.stacks_tip_height;
	const bitcoinTip = info?.burn_block_height;
	if (
		typeof stacksTip !== "number" ||
		!Number.isFinite(stacksTip) ||
		typeof bitcoinTip !== "number" ||
		!Number.isFinite(bitcoinTip)
	)
		return null;
	return { stacksTip, bitcoinTip };
}

export function createNodeTipReader({
	fetchInfo,
	now = Date.now,
	ttlMs = 3_000,
	timeoutMs = TIMEOUT_MS,
}: NodeTipOptions = {}): () => Promise<NodeTip | null> {
	const read = fetchInfo ?? (() => fetchNodeInfo(timeoutMs));
	let cached: { at: number; tip: NodeTip } | null = null;
	let inflight: Promise<NodeTip | null> | null = null;
	return () => {
		if (cached && now() - cached.at < ttlMs) return Promise.resolve(cached.tip);
		if (inflight) return inflight;
		let timer: ReturnType<typeof setTimeout> | undefined;
		const attempt = (async () => read())().then(readNodeInfo);
		const deadline = new Promise<null>((resolve) => {
			timer = setTimeout(() => resolve(null), timeoutMs);
			timer.unref?.();
		});
		const run = Promise.race([attempt, deadline])
			.catch(() => null)
			.then((tip) => {
				if (tip) cached = { at: now(), tip };
				return tip;
			})
			.finally(() => {
				clearTimeout(timer);
				if (inflight === run) inflight = null;
			});
		attempt.catch(() => {});
		inflight = run;
		return run;
	};
}

export const readNodeTip = createNodeTipReader();
