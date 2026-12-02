export interface GuardedTick {
	(): Promise<void>;
	drain(timeoutMs: number): Promise<boolean>;
}

export function skipWhileRunning(
	tick: () => Promise<void>,
	onSkip: () => void = () => {},
): GuardedTick {
	let inFlight: Promise<void> | null = null;
	const wrapped = (async () => {
		if (inFlight) {
			onSkip();
			return;
		}
		const run = (async () => {
			await tick();
		})();
		inFlight = run;
		try {
			await run;
		} finally {
			if (inFlight === run) inFlight = null;
		}
	}) as GuardedTick;

	wrapped.drain = async (timeoutMs: number): Promise<boolean> => {
		const active = inFlight;
		if (!active) return true;
		let timer: ReturnType<typeof setTimeout> | undefined;
		const timedOut = new Promise<false>((resolve) => {
			timer = setTimeout(() => resolve(false), timeoutMs);
		});
		const finished = active.then(
			() => true as const,
			() => true as const,
		);
		try {
			return await Promise.race([finished, timedOut]);
		} finally {
			clearTimeout(timer);
		}
	};

	return wrapped;
}
