import type { Plugin } from "esbuild";

/**
 * Intercepts bare imports of `@secondlayer/subgraphs` inside user-supplied
 * TypeScript source, replacing them with a tiny inline stub.
 *
 * User source imports two runtime values: `defineSubgraph`, a pure identity
 * function, and `readContractAt`, which forwards to `ctx.client.contract` (so
 * the determinism scan still sees `ctx.client`). Everything else is types,
 * erased at compile. Stubbing avoids esbuild filesystem resolution (which
 * breaks in Vercel serverless where `process.cwd()` has no node_modules) and
 * avoids pulling transitive dependencies into the bundled handler.
 */
export function stubPackagesPlugin(): Plugin {
	return {
		name: "secondlayer-stub-packages",
		setup(build) {
			const filter = /^@secondlayer\/subgraphs$/;

			build.onResolve({ filter }, (args) => ({
				path: args.path,
				namespace: "secondlayer-stub",
			}));

			build.onResolve({ filter: /.*/ }, (args) => ({
				errors: [
					{
						text: `Import "${args.path}" is not allowed in single-file subgraph source; only "@secondlayer/subgraphs" may be imported`,
					},
				],
			}));

			build.onLoad({ filter: /.*/, namespace: "secondlayer-stub" }, () => ({
				contents: [
					"export function defineSubgraph(def) { return def; }",
					'export function add(value) { return { __sl_op: "add", value }; }',
					'export function min(value) { return { __sl_op: "min", value }; }',
					'export function max(value) { return { __sl_op: "max", value }; }',
					'export function once(value) { return { __sl_op: "once", value }; }',
					"export function readContractAt(ctx, contractId, abi, options) { return ctx.client.contract(contractId, abi, options); }",
					"",
				].join("\n"),
				loader: "js",
			}));
		},
	};
}
