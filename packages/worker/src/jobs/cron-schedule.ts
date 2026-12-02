import { logger } from "@secondlayer/shared";

const inFlight = new Set<Promise<unknown>>();

export function scheduleCron(
	tick: () => Promise<unknown>,
	firstTickMs: number,
	intervalMs: number,
): () => void {
	let running = false;
	const run = () => {
		if (running) {
			logger.warn("Cron tick skipped (previous tick still in flight)");
			return;
		}
		running = true;
		const pending = Promise.resolve()
			.then(() => tick())
			.catch(() => {})
			.finally(() => {
				running = false;
				inFlight.delete(pending);
			});
		inFlight.add(pending);
	};
	const initial = setTimeout(run, firstTickMs);
	const interval = setInterval(run, intervalMs);
	return () => {
		clearTimeout(initial);
		clearInterval(interval);
	};
}

export async function settleInFlightTicks(timeoutMs = 10_000): Promise<number> {
	if (inFlight.size === 0) return 0;
	let timer: ReturnType<typeof setTimeout> | undefined;
	const timedOut = new Promise<"timeout">((resolve) => {
		timer = setTimeout(() => resolve("timeout"), timeoutMs);
	});
	const settled = Promise.allSettled([...inFlight]).then(() => "settled");
	try {
		await Promise.race([settled, timedOut]);
	} finally {
		clearTimeout(timer);
	}
	return inFlight.size;
}

export function resetInFlightTicksForTests(): void {
	inFlight.clear();
}
