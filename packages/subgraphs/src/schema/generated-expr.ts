import type { ColumnType } from "../types.ts";
import { quotePgIdent } from "./utils.ts";

const MAX_EXPR_LENGTH = 1024;
const MAX_EXPR_DEPTH = 16;

const ALLOWED_FUNCTIONS: Record<string, { min: number; max: number }> = {
	COALESCE: { min: 2, max: 16 },
	NULLIF: { min: 2, max: 2 },
	GREATEST: { min: 2, max: 16 },
	LEAST: { min: 2, max: 16 },
	ABS: { min: 1, max: 1 },
	FLOOR: { min: 1, max: 1 },
	CEIL: { min: 1, max: 1 },
	LOWER: { min: 1, max: 1 },
	UPPER: { min: 1, max: 1 },
};

const GRAMMAR_KEYWORDS = new Set([
	"AND",
	"OR",
	"NOT",
	"IS",
	"NULL",
	"TRUE",
	"FALSE",
	"CASE",
	"WHEN",
	"THEN",
	"ELSE",
	"END",
]);

const FORBIDDEN_KEYWORDS = new Set([
	"SELECT",
	"DROP",
	"DELETE",
	"INSERT",
	"UPDATE",
	"ALTER",
	"CREATE",
	"TRUNCATE",
	"UNION",
	"INTERSECT",
	"EXCEPT",
	"WITH",
	"VALUES",
	"INTO",
	"FROM",
	"WHERE",
	"HAVING",
	"GROUP",
	"ORDER",
	"LIMIT",
	"OFFSET",
	"JOIN",
	"LATERAL",
	"OVER",
	"PARTITION",
	"WINDOW",
	"RETURNING",
	"GRANT",
	"REVOKE",
	"COPY",
	"EXECUTE",
	"EXEC",
	"PREPARE",
	"DEALLOCATE",
	"DO",
	"BEGIN",
	"COMMIT",
	"ROLLBACK",
	"SET",
	"RESET",
	"SHOW",
	"CALL",
	"MERGE",
	"EXPLAIN",
	"ANALYZE",
	"VACUUM",
	"LOCK",
	"LISTEN",
	"NOTIFY",
	"TABLE",
	"SCHEMA",
	"DATABASE",
	"FUNCTION",
	"TRIGGER",
	"PROCEDURE",
	"EXISTS",
	"IN",
	"BETWEEN",
	"LIKE",
	"ILIKE",
	"SIMILAR",
	"CAST",
	"ARRAY",
	"ROW",
	"INTERVAL",
	"EXTRACT",
	"SUBSTRING",
	"TRIM",
	"POSITION",
	"OVERLAY",
	"DISTINCT",
	"ANY",
	"ALL",
	"SOME",
	"FILTER",
	"WITHIN",
	"CURRENT_TIMESTAMP",
	"CURRENT_DATE",
	"CURRENT_TIME",
	"CURRENT_USER",
	"SESSION_USER",
	"LOCALTIME",
	"LOCALTIMESTAMP",
	"NOW",
]);

/** Binary operators permitted in a generated column expression. */
export type GeneratedBinaryOp =
	| "+"
	| "-"
	| "*"
	| "/"
	| "="
	| "<>"
	| "<"
	| "<="
	| ">"
	| ">="
	| "AND"
	| "OR";

/** Validated AST node for an allowlisted generated SQL expression. */
export type GeneratedExprNode =
	| { kind: "number"; raw: string; isDecimal: boolean }
	| { kind: "string"; value: string }
	| { kind: "boolean"; value: boolean }
	| { kind: "null" }
	| { kind: "column"; name: string }
	| { kind: "unary"; op: "-" | "NOT"; operand: GeneratedExprNode }
	| {
			kind: "binary";
			op: GeneratedBinaryOp;
			left: GeneratedExprNode;
			right: GeneratedExprNode;
	  }
	| { kind: "is_null"; operand: GeneratedExprNode; negated: boolean }
	| {
			kind: "case";
			whens: Array<{ cond: GeneratedExprNode; then: GeneratedExprNode }>;
			elseExpr: GeneratedExprNode | null;
	  }
	| { kind: "call"; fn: string; args: GeneratedExprNode[] };

/** Optional context for validating generated expressions against table columns. */
export interface ValidateGeneratedExprOptions {
	generatedColumns?: ReadonlySet<string>;
}

type Token =
	| { kind: "number"; raw: string; isDecimal: boolean }
	| { kind: "string"; value: string }
	| { kind: "keyword"; value: string }
	| { kind: "ident"; value: string }
	| { kind: "op"; value: string }
	| { kind: "lparen" }
	| { kind: "rparen" }
	| { kind: "comma" };

function isWhitespace(ch: string): boolean {
	return ch === " " || ch === "\t" || ch === "\n" || ch === "\r";
}

function isDigit(ch: string): boolean {
	return ch >= "0" && ch <= "9";
}

function isIdentStart(ch: string): boolean {
	return (ch >= "a" && ch <= "z") || (ch >= "A" && ch <= "Z") || ch === "_";
}

function isIdentContinue(ch: string): boolean {
	return isIdentStart(ch) || isDigit(ch);
}

function tokenize(expr: string): Token[] {
	if (typeof expr !== "string") {
		throw new Error("Generated expression must be a string");
	}
	if (expr.length > MAX_EXPR_LENGTH) {
		throw new Error(
			`Generated expression exceeds maximum length of ${MAX_EXPR_LENGTH} characters`,
		);
	}
	if (expr.trim().length === 0) {
		throw new Error("Generated expression cannot be empty");
	}
	if (expr.includes("\0")) {
		throw new Error("Null bytes are not allowed in generated expressions");
	}

	const tokens: Token[] = [];
	let i = 0;
	const len = expr.length;

	while (i < len) {
		const ch = expr[i] ?? "";
		if (isWhitespace(ch)) {
			i++;
			continue;
		}
		if (ch === ";") {
			throw new Error("Semicolons are not allowed in generated expressions");
		}
		if (ch === "$") {
			throw new Error(
				"Parameters and dollar-quoting are not allowed in generated expressions",
			);
		}
		if (ch === "-" && expr[i + 1] === "-") {
			throw new Error("SQL comments are not allowed in generated expressions");
		}
		if (
			(ch === "/" && expr[i + 1] === "*") ||
			(ch === "*" && expr[i + 1] === "/")
		) {
			throw new Error("SQL comments are not allowed in generated expressions");
		}
		if (ch === '"' || ch === "`") {
			throw new Error(
				"Quoted identifiers are not allowed in generated expressions",
			);
		}
		if (ch === ":" && expr[i + 1] === ":") {
			throw new Error("Type casts are not allowed in generated expressions");
		}
		if (ch === "-" && expr[i + 1] === ">") {
			throw new Error(
				"JSONB operators are not allowed in generated expressions",
			);
		}
		if (ch === "'") {
			i++;
			let value = "";
			let closed = false;
			while (i < len) {
				const c = expr[i] ?? "";
				if (c === "'") {
					if (expr[i + 1] === "'") {
						value += "'";
						i += 2;
						continue;
					}
					i++;
					closed = true;
					break;
				}
				value += c;
				i++;
			}
			if (!closed) {
				throw new Error("Unterminated string literal in generated expression");
			}
			tokens.push({ kind: "string", value });
			continue;
		}
		if (isDigit(ch)) {
			const start = i;
			while (i < len && isDigit(expr[i] ?? "")) i++;
			let isDecimal = false;
			if (expr[i] === ".") {
				isDecimal = true;
				i++;
				if (i >= len || !isDigit(expr[i] ?? "")) {
					throw new Error(
						`Invalid numeric literal in generated expression near "${expr.slice(start, i + 1)}"`,
					);
				}
				while (i < len && isDigit(expr[i] ?? "")) i++;
			}
			const next = expr[i] ?? "";
			if (next === "." || isIdentStart(next)) {
				throw new Error(
					`Invalid numeric literal in generated expression near "${expr.slice(start, i + 1)}"`,
				);
			}
			tokens.push({
				kind: "number",
				raw: expr.slice(start, i),
				isDecimal,
			});
			continue;
		}
		if (isIdentStart(ch)) {
			const start = i;
			i++;
			while (i < len && isIdentContinue(expr[i] ?? "")) i++;
			const raw = expr.slice(start, i);
			const upper = raw.toUpperCase();
			if (GRAMMAR_KEYWORDS.has(upper)) {
				tokens.push({ kind: "keyword", value: upper });
			} else {
				tokens.push({ kind: "ident", value: raw });
			}
			continue;
		}
		const two = expr.slice(i, i + 2);
		if (two === "!=" || two === "<>" || two === "<=" || two === ">=") {
			tokens.push({ kind: "op", value: two });
			i += 2;
			continue;
		}
		if (
			ch === "+" ||
			ch === "-" ||
			ch === "*" ||
			ch === "/" ||
			ch === "=" ||
			ch === "<" ||
			ch === ">"
		) {
			tokens.push({ kind: "op", value: ch });
			i++;
			continue;
		}
		if (ch === "(") {
			tokens.push({ kind: "lparen" });
			i++;
			continue;
		}
		if (ch === ")") {
			tokens.push({ kind: "rparen" });
			i++;
			continue;
		}
		if (ch === ",") {
			tokens.push({ kind: "comma" });
			i++;
			continue;
		}
		throw new Error(`Unexpected character "${ch}" in generated expression`);
	}

	return tokens;
}

class GeneratedExprParser {
	private pos = 0;

	constructor(
		private readonly tokens: Token[],
		private readonly allowedColumns: ReadonlySet<string>,
		private readonly generatedColumns?: ReadonlySet<string>,
	) {}

	private peek(offset = 0): Token | undefined {
		return this.tokens[this.pos + offset];
	}

	private consume(): Token {
		const tok = this.tokens[this.pos];
		if (!tok) {
			throw new Error("Unexpected end of generated expression");
		}
		this.pos++;
		return tok;
	}

	private matchKeyword(kw: string): boolean {
		const tok = this.peek();
		if (tok?.kind === "keyword" && tok.value === kw) {
			this.pos++;
			return true;
		}
		return false;
	}

	private expectKeyword(kw: string): void {
		if (!this.matchKeyword(kw)) {
			const tok = this.peek();
			throw new Error(
				`Expected "${kw}" in generated expression, got ${tok ? describeToken(tok) : "end of input"}`,
			);
		}
	}

	private checkDepth(depth: number): void {
		if (depth > MAX_EXPR_DEPTH) {
			throw new Error(
				`Generated expression exceeds maximum nesting depth of ${MAX_EXPR_DEPTH}`,
			);
		}
	}

	parse(): GeneratedExprNode {
		const ast = this.parseOr(0);
		const trailing = this.peek();
		if (trailing) {
			throw new Error(
				`Unexpected token ${describeToken(trailing)} in generated expression`,
			);
		}
		return ast;
	}

	private parseOr(depth: number): GeneratedExprNode {
		let left = this.parseAnd(depth);
		while (this.matchKeyword("OR")) {
			const right = this.parseAnd(depth);
			left = { kind: "binary", op: "OR", left, right };
		}
		return left;
	}

	private parseAnd(depth: number): GeneratedExprNode {
		let left = this.parseNot(depth);
		while (this.matchKeyword("AND")) {
			const right = this.parseNot(depth);
			left = { kind: "binary", op: "AND", left, right };
		}
		return left;
	}

	private parseNot(depth: number): GeneratedExprNode {
		if (this.matchKeyword("NOT")) {
			this.checkDepth(depth + 1);
			return {
				kind: "unary",
				op: "NOT",
				operand: this.parseNot(depth + 1),
			};
		}
		return this.parseIsNull(depth);
	}

	private parseIsNull(depth: number): GeneratedExprNode {
		const expr = this.parseComparison(depth);
		if (this.matchKeyword("IS")) {
			const negated = this.matchKeyword("NOT");
			this.expectKeyword("NULL");
			return { kind: "is_null", operand: expr, negated };
		}
		return expr;
	}

	private parseComparison(depth: number): GeneratedExprNode {
		const left = this.parseAdd(depth);
		const tok = this.peek();
		if (
			tok?.kind === "op" &&
			(tok.value === "=" ||
				tok.value === "!=" ||
				tok.value === "<>" ||
				tok.value === "<" ||
				tok.value === "<=" ||
				tok.value === ">" ||
				tok.value === ">=")
		) {
			this.consume();
			const op: GeneratedBinaryOp =
				tok.value === "!=" ? "<>" : (tok.value as GeneratedBinaryOp);
			const right = this.parseAdd(depth);
			return { kind: "binary", op, left, right };
		}
		return left;
	}

	private parseAdd(depth: number): GeneratedExprNode {
		let left = this.parseMul(depth);
		for (;;) {
			const tok = this.peek();
			if (tok?.kind === "op" && (tok.value === "+" || tok.value === "-")) {
				this.consume();
				const right = this.parseMul(depth);
				left = {
					kind: "binary",
					op: tok.value,
					left,
					right,
				};
				continue;
			}
			break;
		}
		return left;
	}

	private parseMul(depth: number): GeneratedExprNode {
		let left = this.parseUnary(depth);
		for (;;) {
			const tok = this.peek();
			if (tok?.kind === "op" && (tok.value === "*" || tok.value === "/")) {
				this.consume();
				const right = this.parseUnary(depth);
				left = {
					kind: "binary",
					op: tok.value,
					left,
					right,
				};
				continue;
			}
			break;
		}
		return left;
	}

	private parseUnary(depth: number): GeneratedExprNode {
		const tok = this.peek();
		if (tok?.kind === "op" && tok.value === "-") {
			this.checkDepth(depth + 1);
			this.consume();
			return {
				kind: "unary",
				op: "-",
				operand: this.parseUnary(depth + 1),
			};
		}
		return this.parsePrimary(depth);
	}

	private parsePrimary(depth: number): GeneratedExprNode {
		const tok = this.peek();
		if (!tok) {
			throw new Error("Unexpected end of generated expression");
		}
		if (tok.kind === "number") {
			this.consume();
			return { kind: "number", raw: tok.raw, isDecimal: tok.isDecimal };
		}
		if (tok.kind === "string") {
			this.consume();
			return { kind: "string", value: tok.value };
		}
		if (tok.kind === "keyword") {
			if (tok.value === "TRUE") {
				this.consume();
				return { kind: "boolean", value: true };
			}
			if (tok.value === "FALSE") {
				this.consume();
				return { kind: "boolean", value: false };
			}
			if (tok.value === "NULL") {
				this.consume();
				return { kind: "null" };
			}
			if (tok.value === "CASE") {
				return this.parseCase(depth);
			}
			throw new Error(
				`Unexpected keyword "${tok.value}" in generated expression`,
			);
		}
		if (tok.kind === "lparen") {
			this.checkDepth(depth + 1);
			this.consume();
			const inner = this.parseOr(depth + 1);
			const close = this.peek();
			if (close?.kind !== "rparen") {
				throw new Error(
					`Expected ")" in generated expression, got ${close ? describeToken(close) : "end of input"}`,
				);
			}
			this.consume();
			return inner;
		}
		if (tok.kind === "ident") {
			const next = this.peek(1);
			if (next?.kind === "lparen") {
				return this.parseCall(depth);
			}
			this.consume();
			const upper = tok.value.toUpperCase();
			if (FORBIDDEN_KEYWORDS.has(upper)) {
				throw new Error(
					`Disallowed SQL keyword "${tok.value}" in generated expression`,
				);
			}
			if (this.generatedColumns?.has(tok.value)) {
				throw new Error(
					`Generated column cannot reference another generated column "${tok.value}"`,
				);
			}
			if (!this.allowedColumns.has(tok.value)) {
				throw new Error(
					`Unknown column "${tok.value}" in generated expression`,
				);
			}
			if (!/^[a-z_][a-z0-9_]*$/i.test(tok.value)) {
				throw new Error(
					`Invalid column identifier "${tok.value}" in generated expression`,
				);
			}
			return { kind: "column", name: tok.value };
		}
		throw new Error(
			`Unexpected token ${describeToken(tok)} in generated expression`,
		);
	}

	private parseCase(depth: number): GeneratedExprNode {
		this.checkDepth(depth + 1);
		this.expectKeyword("CASE");
		const whens: Array<{ cond: GeneratedExprNode; then: GeneratedExprNode }> =
			[];
		while (this.matchKeyword("WHEN")) {
			const cond = this.parseOr(depth + 1);
			this.expectKeyword("THEN");
			const then = this.parseOr(depth + 1);
			whens.push({ cond, then });
		}
		if (whens.length === 0) {
			throw new Error("CASE expression must have at least one WHEN branch");
		}
		let elseExpr: GeneratedExprNode | null = null;
		if (this.matchKeyword("ELSE")) {
			elseExpr = this.parseOr(depth + 1);
		}
		this.expectKeyword("END");
		return { kind: "case", whens, elseExpr };
	}

	private parseCall(depth: number): GeneratedExprNode {
		const identTok = this.consume();
		if (identTok.kind !== "ident") {
			throw new Error("Expected function name");
		}
		const fnName = identTok.value.toUpperCase();
		const spec = ALLOWED_FUNCTIONS[fnName];
		if (!spec) {
			throw new Error(
				`Disallowed function "${identTok.value}" in generated expression`,
			);
		}
		this.checkDepth(depth + 1);
		this.consume();
		const args: GeneratedExprNode[] = [];
		if (this.peek()?.kind !== "rparen") {
			for (;;) {
				args.push(this.parseOr(depth + 1));
				if (this.peek()?.kind === "comma") {
					this.consume();
					continue;
				}
				break;
			}
		}
		const close = this.peek();
		if (close?.kind !== "rparen") {
			throw new Error(
				`Expected ")" after ${fnName} arguments, got ${close ? describeToken(close) : "end of input"}`,
			);
		}
		this.consume();
		if (args.length < spec.min || args.length > spec.max) {
			const expected =
				spec.min === spec.max ? `${spec.min}` : `${spec.min} to ${spec.max}`;
			throw new Error(
				`${fnName}() expects ${expected} argument(s), got ${args.length}`,
			);
		}
		return { kind: "call", fn: fnName, args };
	}
}

function describeToken(tok: Token): string {
	switch (tok.kind) {
		case "number":
			return `"${tok.raw}"`;
		case "string":
			return `'${tok.value}'`;
		case "keyword":
		case "ident":
		case "op":
			return `"${tok.value}"`;
		case "lparen":
			return `"("`;
		case "rparen":
			return `")"`;
		case "comma":
			return `","`;
	}
}

function quoteColumnIdent(name: string): string {
	const safe = quotePgIdent(name);
	if (safe.startsWith('"') && safe.endsWith('"')) return safe;
	return `"${safe}"`;
}

function serializeNode(node: GeneratedExprNode, wrapCompound: boolean): string {
	switch (node.kind) {
		case "number":
			return node.raw;
		case "string":
			return `'${node.value.replace(/'/g, "''")}'`;
		case "boolean":
			return node.value ? "TRUE" : "FALSE";
		case "null":
			return "NULL";
		case "column":
			return quoteColumnIdent(node.name);
		case "unary": {
			const inner = serializeNode(node.operand, false);
			return node.op === "-" ? `-(${inner})` : `NOT (${inner})`;
		}
		case "binary": {
			const body = `${serializeNode(node.left, true)} ${node.op} ${serializeNode(node.right, true)}`;
			return wrapCompound ? `(${body})` : body;
		}
		case "is_null": {
			const body = `${serializeNode(node.operand, true)} ${node.negated ? "IS NOT NULL" : "IS NULL"}`;
			return wrapCompound ? `(${body})` : body;
		}
		case "case": {
			const branches = node.whens
				.map(
					(w) =>
						`WHEN ${serializeNode(w.cond, false)} THEN ${serializeNode(w.then, false)}`,
				)
				.join(" ");
			const tail = node.elseExpr
				? ` ELSE ${serializeNode(node.elseExpr, false)}`
				: "";
			return `CASE ${branches}${tail} END`;
		}
		case "call":
			return `${node.fn}(${node.args.map((a) => serializeNode(a, false)).join(", ")})`;
	}
}

/** Parse, validate, and serialize an allowlisted generated SQL expression. */
export function parseAndValidateGeneratedExpr(
	expr: string,
	allowedColumns: ReadonlySet<string>,
	opts?: ValidateGeneratedExprOptions,
): { ast: GeneratedExprNode; sql: string } {
	const tokens = tokenize(expr);
	const parser = new GeneratedExprParser(
		tokens,
		allowedColumns,
		opts?.generatedColumns,
	);
	const ast = parser.parse();
	const sql = serializeNode(ast, false);
	return { ast, sql };
}

type EvalValue = bigint | number | string | boolean | null;

function normalizeRuntimeValue(val: unknown): EvalValue {
	if (val === null || val === undefined) return null;
	if (typeof val === "bigint") return val;
	if (typeof val === "number") {
		return Number.isSafeInteger(val) ? BigInt(val) : val;
	}
	if (typeof val === "boolean" || typeof val === "string") return val;
	if (val instanceof Date) return val.toISOString();
	return String(val);
}

function toNumeric(val: EvalValue): bigint | number {
	if (typeof val === "bigint") return val;
	if (typeof val === "number") return val;
	if (typeof val === "string") {
		const trimmed = val.trim();
		if (/^-?\d+$/.test(trimmed)) return BigInt(trimmed);
		if (/^-?\d+\.\d+$/.test(trimmed)) return Number(trimmed);
	}
	throw new Error(
		`Expected numeric value in generated expression, got ${typeof val}`,
	);
}

function unifyNumbers(
	a: bigint | number,
	b: bigint | number,
):
	| { kind: "bigint"; a: bigint; b: bigint }
	| { kind: "number"; a: number; b: number } {
	if (typeof a === "bigint" && typeof b === "bigint") {
		return { kind: "bigint", a, b };
	}
	if (
		typeof a === "bigint" &&
		typeof b === "number" &&
		Number.isSafeInteger(b)
	) {
		return { kind: "bigint", a, b: BigInt(b) };
	}
	if (
		typeof b === "bigint" &&
		typeof a === "number" &&
		Number.isSafeInteger(a)
	) {
		return { kind: "bigint", a: BigInt(a), b };
	}
	return { kind: "number", a: Number(a), b: Number(b) };
}

function compareValues(a: EvalValue, b: EvalValue): number {
	if (a === null || b === null) return 0;
	if (
		(typeof a === "bigint" || typeof a === "number") &&
		(typeof b === "bigint" || typeof b === "number")
	) {
		const u = unifyNumbers(a, b);
		return u.a < u.b ? -1 : u.a > u.b ? 1 : 0;
	}
	if (
		(typeof a === "bigint" || typeof a === "number") &&
		typeof b === "string"
	) {
		const u = unifyNumbers(a, toNumeric(b));
		return u.a < u.b ? -1 : u.a > u.b ? 1 : 0;
	}
	if (
		typeof a === "string" &&
		(typeof b === "bigint" || typeof b === "number")
	) {
		const u = unifyNumbers(toNumeric(a), b);
		return u.a < u.b ? -1 : u.a > u.b ? 1 : 0;
	}
	if (typeof a === "boolean" && typeof b === "boolean") {
		return Number(a) - Number(b);
	}
	const sa = String(a);
	const sb = String(b);
	return sa < sb ? -1 : sa > sb ? 1 : 0;
}

function evalBigIntDiv(
	a: bigint,
	b: bigint,
	mode: "trunc" | "floor" | "ceil",
): bigint {
	if (b === 0n) {
		throw new Error("division by zero in generated expression");
	}
	const q = a / b;
	const rem = a % b;
	if (rem === 0n || mode === "trunc") return q;
	const sameSign = (a > 0n && b > 0n) || (a < 0n && b < 0n);
	if (mode === "floor") return sameSign ? q : q - 1n;
	return sameSign ? q + 1n : q;
}

function evalNode(
	node: GeneratedExprNode,
	row: Record<string, unknown>,
	integerDivision: boolean,
): EvalValue {
	switch (node.kind) {
		case "number":
			return node.isDecimal ? Number(node.raw) : BigInt(node.raw);
		case "string":
			return node.value;
		case "boolean":
			return node.value;
		case "null":
			return null;
		case "column":
			return normalizeRuntimeValue(row[node.name]);
		case "unary": {
			const v = evalNode(node.operand, row, integerDivision);
			if (v === null) return null;
			if (node.op === "NOT") return !v;
			const n = toNumeric(v);
			return typeof n === "bigint" ? -n : -n;
		}
		case "is_null": {
			const v = evalNode(node.operand, row, integerDivision);
			return node.negated ? v !== null : v === null;
		}
		case "binary": {
			if (node.op === "AND") {
				const l = evalNode(node.left, row, integerDivision);
				if (l === false) return false;
				const r = evalNode(node.right, row, integerDivision);
				if (r === false) return false;
				if (l === true && r === true) return true;
				return null;
			}
			if (node.op === "OR") {
				const l = evalNode(node.left, row, integerDivision);
				if (l === true) return true;
				const r = evalNode(node.right, row, integerDivision);
				if (r === true) return true;
				if (l === false && r === false) return false;
				return null;
			}
			const l = evalNode(node.left, row, integerDivision);
			const r = evalNode(node.right, row, integerDivision);
			if (l === null || r === null) return null;

			if (
				node.op === "+" ||
				node.op === "-" ||
				node.op === "*" ||
				node.op === "/"
			) {
				const u = unifyNumbers(toNumeric(l), toNumeric(r));
				if (u.kind === "bigint") {
					switch (node.op) {
						case "+":
							return u.a + u.b;
						case "-":
							return u.a - u.b;
						case "*":
							return u.a * u.b;
						case "/":
							if (integerDivision) return evalBigIntDiv(u.a, u.b, "trunc");
							if (u.b === 0n) {
								throw new Error("division by zero in generated expression");
							}
							return u.a % u.b === 0n ? u.a / u.b : Number(u.a) / Number(u.b);
					}
				}
				switch (node.op) {
					case "+":
						return u.a + u.b;
					case "-":
						return u.a - u.b;
					case "*":
						return u.a * u.b;
					case "/":
						if (u.b === 0) {
							throw new Error("division by zero in generated expression");
						}
						return u.a / u.b;
				}
			}

			const cmp = compareValues(l, r);
			switch (node.op) {
				case "=":
					return cmp === 0;
				case "<>":
					return cmp !== 0;
				case "<":
					return cmp < 0;
				case "<=":
					return cmp <= 0;
				case ">":
					return cmp > 0;
				case ">=":
					return cmp >= 0;
				default:
					throw new Error(`Unsupported binary operator "${String(node.op)}"`);
			}
		}
		case "case": {
			for (const branch of node.whens) {
				const cond = evalNode(branch.cond, row, integerDivision);
				if (cond === true) {
					return evalNode(branch.then, row, integerDivision);
				}
			}
			return node.elseExpr
				? evalNode(node.elseExpr, row, integerDivision)
				: null;
		}
		case "call": {
			switch (node.fn) {
				case "COALESCE": {
					for (const arg of node.args) {
						const v = evalNode(arg, row, integerDivision);
						if (v !== null) return v;
					}
					return null;
				}
				case "NULLIF": {
					const [aNode, bNode] = node.args;
					if (!aNode || !bNode) return null;
					const a = evalNode(aNode, row, integerDivision);
					if (a === null) return null;
					const b = evalNode(bNode, row, integerDivision);
					if (b !== null && compareValues(a, b) === 0) return null;
					return a;
				}
				case "GREATEST": {
					let best: EvalValue = null;
					for (const arg of node.args) {
						const v = evalNode(arg, row, integerDivision);
						if (v === null) continue;
						if (best === null || compareValues(v, best) > 0) best = v;
					}
					return best;
				}
				case "LEAST": {
					let best: EvalValue = null;
					for (const arg of node.args) {
						const v = evalNode(arg, row, integerDivision);
						if (v === null) continue;
						if (best === null || compareValues(v, best) < 0) best = v;
					}
					return best;
				}
				case "ABS": {
					const [argNode] = node.args;
					if (!argNode) return null;
					const v = evalNode(argNode, row, integerDivision);
					if (v === null) return null;
					const n = toNumeric(v);
					return typeof n === "bigint" ? (n < 0n ? -n : n) : Math.abs(n);
				}
				case "FLOOR":
				case "CEIL": {
					const [argNode] = node.args;
					if (!argNode) return null;
					if (argNode.kind === "binary" && argNode.op === "/") {
						const l = evalNode(argNode.left, row, false);
						const r = evalNode(argNode.right, row, false);
						if (l === null || r === null) return null;
						const u = unifyNumbers(toNumeric(l), toNumeric(r));
						if (u.kind === "bigint") {
							return evalBigIntDiv(
								u.a,
								u.b,
								node.fn === "FLOOR" ? "floor" : "ceil",
							);
						}
						if (u.b === 0) {
							throw new Error("division by zero in generated expression");
						}
						return node.fn === "FLOOR"
							? BigInt(Math.floor(u.a / u.b))
							: BigInt(Math.ceil(u.a / u.b));
					}
					const v = evalNode(argNode, row, false);
					if (v === null) return null;
					const n = toNumeric(v);
					if (typeof n === "bigint") return n;
					return node.fn === "FLOOR"
						? BigInt(Math.floor(n))
						: BigInt(Math.ceil(n));
				}
				case "LOWER": {
					const [argNode] = node.args;
					if (!argNode) return null;
					const v = evalNode(argNode, row, integerDivision);
					return v === null ? null : String(v).toLowerCase();
				}
				case "UPPER": {
					const [argNode] = node.args;
					if (!argNode) return null;
					const v = evalNode(argNode, row, integerDivision);
					return v === null ? null : String(v).toUpperCase();
				}
				default:
					throw new Error(`Disallowed function "${node.fn}"`);
			}
		}
	}
}

/** Evaluate a parsed generated expression AST against a row in JS. */
export function evaluateGeneratedExpr(
	ast: GeneratedExprNode,
	row: Record<string, unknown>,
	targetType: ColumnType,
): unknown {
	const integerDivision = targetType === "uint" || targetType === "int";
	const raw = evalNode(ast, row, integerDivision);
	if (raw === null || raw === undefined) return null;
	if (targetType === "uint" || targetType === "int") {
		if (typeof raw === "bigint") return raw;
		if (typeof raw === "number") return BigInt(Math.trunc(raw));
		if (typeof raw === "string") return BigInt(raw);
		throw new Error(
			`Generated expression produced non-numeric value for ${targetType} column`,
		);
	}
	if (
		targetType === "text" ||
		targetType === "principal" ||
		targetType === "timestamp"
	) {
		return String(raw);
	}
	if (targetType === "boolean") {
		return Boolean(raw);
	}
	return raw;
}
