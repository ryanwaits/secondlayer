const IDENT_RE = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

/**
 * Escaped body for a single-quoted JS literal or line comment. JSON.stringify
 * handles backslashes, control chars, and newlines; we then swap its
 * double-quote escaping for single-quote, and escape U+2028/U+2029 (legal in
 * JSON output but line terminators inside a `//` comment).
 */
export function escapeJs(s: string): string {
	return JSON.stringify(s)
		.slice(1, -1)
		.replace(/\\"/g, '"')
		.replace(/'/g, "\\'")
		.replace(/[\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16)}`);
}

export function str(s: string): string {
	return `'${escapeJs(s)}'`;
}

export function key(k: string): string {
	return IDENT_RE.test(k) ? k : str(k);
}

export function propAccess(k: string): string {
	return IDENT_RE.test(k) ? `.${k}` : `[${str(k)}]`;
}
