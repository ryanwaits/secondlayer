import ts from "typescript";

/**
 * Declarative subgraph metadata read via AST parsing — never executed.
 *
 * `handlerSources` holds each handler's SOURCE TEXT (never the function
 * itself) keyed by source name; it exists only for the advisory print-field
 * lint, which just regex-scans stringified handler bodies either way.
 */
export interface ExtractedSubgraph {
	name?: unknown;
	description?: unknown;
	startBlock?: unknown;
	backfillMode?: unknown;
	sources?: unknown;
	schema?: unknown;
	/** Per-key handler SOURCE TEXT (never executed). Used only by the print lint. */
	handlerSources: Record<string, string>;
}

/** Thrown when the definition isn't statically analyzable. Callers map to 400. */
export class SubgraphNotStaticError extends Error {}

const META_KEYS = [
	"name",
	"description",
	"startBlock",
	"backfillMode",
	"sources",
	"schema",
] as const;

/**
 * Parse subgraph source (raw TS or esbuild-bundled ESM) and return its
 * declarative metadata WITHOUT executing a single line of user code. The
 * source must contain exactly one `defineSubgraph({...})` call with an
 * object-literal argument whose relevant properties are static literals.
 */
export function extractSubgraphDefinition(code: string): ExtractedSubgraph {
	const sf = ts.createSourceFile(
		"subgraph.ts",
		code,
		ts.ScriptTarget.Latest,
		true,
		ts.ScriptKind.TS,
	);
	const arg = findSoleDefineSubgraphArg(sf);
	const bindings = collectTopLevelStaticBindings(sf);

	const out: ExtractedSubgraph = { handlerSources: {} };
	for (const prop of arg.properties) {
		if (ts.isShorthandPropertyAssignment(prop)) {
			const key = prop.name.text;
			if (key !== "schema" && key !== "sources") {
				throw new SubgraphNotStaticError(
					`non-literal property in defineSubgraph({...}) (${ts.SyntaxKind[prop.kind]})`,
				);
			}
			const resolved = resolveHoistedProperty(prop.name, key, bindings);
			(out as unknown as Record<string, unknown>)[key] = evalLiteral(
				resolved,
				sf,
			);
			continue;
		}
		if (!ts.isPropertyAssignment(prop)) {
			throw new SubgraphNotStaticError(
				`non-literal property in defineSubgraph({...}) (${ts.SyntaxKind[prop.kind]})`,
			);
		}
		const key = keyText(prop.name, sf);
		if (key === "handlers") {
			if (ts.isObjectLiteralExpression(prop.initializer)) {
				for (const h of prop.initializer.properties) {
					const hKey =
						ts.isPropertyAssignment(h) ||
						ts.isMethodDeclaration(h) ||
						ts.isShorthandPropertyAssignment(h)
							? keyText(h.name, sf)
							: undefined;
					if (hKey) out.handlerSources[hKey] = h.getText(sf);
				}
			}
			continue;
		}
		if ((META_KEYS as readonly string[]).includes(key)) {
			const expr =
				key === "schema" || key === "sources"
					? resolveHoistedProperty(prop.initializer, key, bindings)
					: prop.initializer;
			(out as unknown as Record<string, unknown>)[key] = evalLiteral(expr, sf);
		}
		// Unknown keys are ignored (validator's .strict() on filters still guards sources).
	}
	return out;
}

/**
 * Write `abi` literals into named sources of the sole `defineSubgraph({...})`
 * call, as if the author had typed them. Lets a deploy fill in a derived ABI
 * (the deployed contract's interface) while the bundle stays statically
 * readable. Sources that already declare `abi` are left untouched.
 */
export function injectSourceAbis(
	code: string,
	abis: Record<string, unknown>,
): string {
	if (Object.keys(abis).length === 0) return code;
	const sf = ts.createSourceFile(
		"subgraph.ts",
		code,
		ts.ScriptTarget.Latest,
		true,
		ts.ScriptKind.TS,
	);
	const arg = findSoleDefineSubgraphArg(sf);
	const bindings = collectTopLevelStaticBindings(sf);
	const sourcesObj = findSourcesObjectLiteral(arg, sf, bindings);
	if (!sourcesObj) {
		throw new SubgraphNotStaticError(
			"defineSubgraph({...}) has no object-literal `sources` to add an abi to",
		);
	}
	const inserts: Array<{ pos: number; text: string }> = [];
	for (const [name, abi] of Object.entries(abis)) {
		const src = sourcesObj.properties.find(
			(p): p is ts.PropertyAssignment =>
				ts.isPropertyAssignment(p) && keyText(p.name, sf) === name,
		);
		const srcObj = src ? unwrapStaticExpr(src.initializer, false) : undefined;
		if (!srcObj || !ts.isObjectLiteralExpression(srcObj)) {
			throw new SubgraphNotStaticError(
				`source "${name}" is not an object literal; add its abi by hand`,
			);
		}
		const hasAbi = srcObj.properties.some(
			(p) =>
				!ts.isSpreadAssignment(p) &&
				p.name !== undefined &&
				keyText(p.name, sf) === "abi",
		);
		if (hasAbi) continue;
		inserts.push({
			pos: srcObj.getStart(sf) + 1,
			text: ` abi: ${JSON.stringify(abi)},`,
		});
	}
	let out = code;
	for (const { pos, text } of inserts.sort((a, b) => b.pos - a.pos)) {
		out = out.slice(0, pos) + text + out.slice(pos);
	}
	return out;
}

function keyText(name: ts.PropertyName, sf: ts.SourceFile): string {
	if (ts.isStringLiteralLike(name) || ts.isNumericLiteral(name)) {
		return name.text;
	}
	return name.getText(sf);
}

function unwrapStaticExpr(
	node: ts.Expression,
	allowDefineSchema: boolean,
): ts.Expression {
	let cur = node;
	while (true) {
		if (ts.isParenthesizedExpression(cur)) {
			cur = cur.expression;
			continue;
		}
		if (ts.isAsExpression(cur) || ts.isSatisfiesExpression(cur)) {
			cur = cur.expression;
			continue;
		}
		if (
			allowDefineSchema &&
			ts.isCallExpression(cur) &&
			ts.isIdentifier(cur.expression) &&
			cur.expression.text === "defineSchema" &&
			cur.arguments.length === 1 &&
			cur.arguments[0]
		) {
			cur = cur.arguments[0];
			continue;
		}
		return cur;
	}
}

function invalidateAssignedNames(
	node: ts.Node,
	bindings: Map<string, ts.Expression | null>,
): void {
	if (ts.isIdentifier(node)) {
		if (bindings.has(node.text)) bindings.set(node.text, null);
		return;
	}
	if (
		ts.isObjectLiteralExpression(node) ||
		ts.isArrayLiteralExpression(node) ||
		ts.isParenthesizedExpression(node) ||
		ts.isShorthandPropertyAssignment(node) ||
		ts.isPropertyAssignment(node) ||
		ts.isSpreadAssignment(node) ||
		ts.isSpreadElement(node)
	) {
		ts.forEachChild(node, (child) => invalidateAssignedNames(child, bindings));
	}
}

function collectTopLevelStaticBindings(
	sf: ts.SourceFile,
): Map<string, ts.Expression | null> {
	const bindings = new Map<string, ts.Expression | null>();
	for (const stmt of sf.statements) {
		if (!ts.isVariableStatement(stmt)) continue;
		const isLet = (stmt.declarationList.flags & ts.NodeFlags.Let) !== 0;
		for (const decl of stmt.declarationList.declarations) {
			if (!ts.isIdentifier(decl.name)) continue;
			const name = decl.name.text;
			if (isLet || !decl.initializer || bindings.has(name)) {
				bindings.set(name, null);
			} else {
				bindings.set(name, decl.initializer);
			}
		}
	}
	if (bindings.size === 0) return bindings;
	const scan = (node: ts.Node): void => {
		if (
			ts.isBinaryExpression(node) &&
			node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
			node.operatorToken.kind <= ts.SyntaxKind.LastAssignment
		) {
			invalidateAssignedNames(node.left, bindings);
		} else if (
			(ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) &&
			(node.operator === ts.SyntaxKind.PlusPlusToken ||
				node.operator === ts.SyntaxKind.MinusMinusToken)
		) {
			invalidateAssignedNames(node.operand, bindings);
		}
		ts.forEachChild(node, scan);
	};
	scan(sf);
	return bindings;
}

function resolveHoistedProperty(
	node: ts.Expression,
	key: "schema" | "sources",
	bindings: Map<string, ts.Expression | null>,
): ts.Expression {
	const allowDefineSchema = key === "schema";
	const unwrapped = unwrapStaticExpr(node, allowDefineSchema);
	if (!ts.isIdentifier(unwrapped)) return unwrapped;
	const init = bindings.get(unwrapped.text);
	if (!init) {
		throw new SubgraphNotStaticError(
			`non-static identifier "${unwrapped.text}" for "${key}"`,
		);
	}
	const resolved = unwrapStaticExpr(init, allowDefineSchema);
	if (!ts.isObjectLiteralExpression(resolved)) {
		throw new SubgraphNotStaticError(
			`non-literal "${key}" binding "${unwrapped.text}" (${ts.SyntaxKind[resolved.kind]})`,
		);
	}
	return resolved;
}

function findSourcesObjectLiteral(
	arg: ts.ObjectLiteralExpression,
	sf: ts.SourceFile,
	bindings: Map<string, ts.Expression | null>,
): ts.ObjectLiteralExpression | undefined {
	for (const prop of arg.properties) {
		if (
			ts.isShorthandPropertyAssignment(prop) &&
			prop.name.text === "sources"
		) {
			const resolved = resolveHoistedProperty(prop.name, "sources", bindings);
			return ts.isObjectLiteralExpression(resolved) ? resolved : undefined;
		}
		if (ts.isPropertyAssignment(prop) && keyText(prop.name, sf) === "sources") {
			const resolved = resolveHoistedProperty(
				prop.initializer,
				"sources",
				bindings,
			);
			return ts.isObjectLiteralExpression(resolved) ? resolved : undefined;
		}
	}
	return undefined;
}

/**
 * Statically evaluate a literal subset of expressions. Throws
 * `SubgraphNotStaticError` on anything that isn't a plain literal — this is
 * the security boundary: no branch here may execute user code.
 */
function evalLiteral(rawNode: ts.Expression, sf: ts.SourceFile): unknown {
	const node = unwrapStaticExpr(rawNode, false);
	if (ts.isStringLiteralLike(node)) return node.text;
	if (ts.isNumericLiteral(node)) return Number(node.text);
	if (ts.isBigIntLiteral(node)) return BigInt(node.text.replace(/n$/, ""));
	if (node.kind === ts.SyntaxKind.TrueKeyword) return true;
	if (node.kind === ts.SyntaxKind.FalseKeyword) return false;
	if (node.kind === ts.SyntaxKind.NullKeyword) return null;

	if (
		ts.isPrefixUnaryExpression(node) &&
		node.operator === ts.SyntaxKind.MinusToken
	) {
		const operand = node.operand;
		if (ts.isNumericLiteral(operand)) return -Number(operand.text);
		if (ts.isBigIntLiteral(operand))
			return -BigInt(operand.text.replace(/n$/, ""));
		throw new SubgraphNotStaticError(
			`non-literal expression: ${ts.SyntaxKind[node.kind]}`,
		);
	}

	if (ts.isArrayLiteralExpression(node)) {
		return node.elements.map((el) => {
			if (
				!ts.isExpression(el) ||
				ts.isSpreadElement(el) ||
				ts.isOmittedExpression(el)
			) {
				throw new SubgraphNotStaticError(
					`non-literal array element: ${ts.SyntaxKind[el.kind]}`,
				);
			}
			return evalLiteral(el, sf);
		});
	}

	if (ts.isObjectLiteralExpression(node)) {
		const obj: Record<string, unknown> = {};
		for (const prop of node.properties) {
			if (!ts.isPropertyAssignment(prop)) {
				throw new SubgraphNotStaticError(
					`non-literal object property: ${ts.SyntaxKind[prop.kind]}`,
				);
			}
			obj[keyText(prop.name, sf)] = evalLiteral(prop.initializer, sf);
		}
		return obj;
	}

	throw new SubgraphNotStaticError(
		`non-literal expression: ${ts.SyntaxKind[node.kind]}`,
	);
}

function findSoleDefineSubgraphArg(
	sf: ts.SourceFile,
): ts.ObjectLiteralExpression {
	const matches: ts.ObjectLiteralExpression[] = [];

	function visit(node: ts.Node): void {
		if (
			ts.isCallExpression(node) &&
			ts.isIdentifier(node.expression) &&
			node.expression.text === "defineSubgraph" &&
			node.arguments.length === 1 &&
			ts.isObjectLiteralExpression(node.arguments[0])
		) {
			matches.push(node.arguments[0] as ts.ObjectLiteralExpression);
		}
		ts.forEachChild(node, visit);
	}
	visit(sf);

	if (matches.length === 0) {
		throw new SubgraphNotStaticError(
			"no defineSubgraph({...}) call with an object-literal argument found",
		);
	}
	if (matches.length > 1) {
		throw new SubgraphNotStaticError(
			"multiple defineSubgraph({...}) calls found; expected exactly one",
		);
	}
	const match = matches[0];
	if (!match) {
		throw new SubgraphNotStaticError(
			"no defineSubgraph({...}) call with an object-literal argument found",
		);
	}
	return match;
}
