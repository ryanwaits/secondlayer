function parseHeight(value: string, flag: string): number {
	const parsed = Number(value);
	if (!Number.isSafeInteger(parsed) || parsed < 0) {
		throw new Error(`${flag} must be a non-negative integer, got "${value}"`);
	}
	return parsed;
}

export function parseBlockRange(opts: {
	fromBlock?: string;
	toBlock?: string;
}): { fromBlock?: number; toBlock?: number } {
	const fromBlock =
		opts.fromBlock === undefined
			? undefined
			: parseHeight(opts.fromBlock, "--from-block");
	const toBlock =
		opts.toBlock === undefined
			? undefined
			: parseHeight(opts.toBlock, "--to-block");
	if (fromBlock !== undefined && toBlock !== undefined && toBlock < fromBlock) {
		throw new Error("--to-block must be >= --from-block");
	}
	return { fromBlock, toBlock };
}
