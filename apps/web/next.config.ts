import { resolve } from "node:path";
import createMDX from "@next/mdx";
import type { NextConfig } from "next";
import { docsRedirects } from "./src/lib/docs-redirects";

const nextConfig: NextConfig = {
	// .mdx files are first-class pages (docs site lives at /docs).
	pageExtensions: ["ts", "tsx", "mdx"],
	// PostHog's ingest paths must not be trailing-slash-redirected out from
	// under the SDK.
	skipTrailingSlashRedirect: true,
	experimental: {
		// Account pages carry per-visit data: a navigation never replays an older
		// payload. Intent prefetches (`router.prefetch` full) live 30 s, the
		// framework's minimum.
		staleTimes: {
			dynamic: 0,
			static: 30,
		},
		optimizePackageImports: ["@tanstack/react-query"],
	},
	async headers() {
		// This is an authenticated console that performs one-click destructive
		// and financial actions (revoke key, cancel plan), and the magic-link
		// verify page reads its token from the URL. Nothing in this app
		// legitimately iframes it (grep for "iframe" across src/ turns up
		// nothing), so denying framing outright is safe. One exception: the
		// Lab's 400px viewport frames its own /lab/frame/* pages, same-origin
		// only, and those routes 404 outside dev/preview (labEnabled()).
		//
		// The CSP below ships report-only. A strict enforcing policy can break
		// inline styles — enforcing it is a follow-up, not part of this change.
		return [
			{
				source: "/:path*",
				headers: [
					{
						key: "Referrer-Policy",
						value: "strict-origin-when-cross-origin",
					},
					{ key: "X-Frame-Options", value: "DENY" },
					{ key: "X-Content-Type-Options", value: "nosniff" },
					{
						key: "Content-Security-Policy-Report-Only",
						value: [
							"default-src 'self'",
							"script-src 'self' 'unsafe-inline' 'unsafe-eval' https://*.posthog.com",
							"style-src 'self' 'unsafe-inline'",
							"img-src 'self' data: https:",
							"font-src 'self' data:",
							// Wildcard rather than ${NEXT_PUBLIC_POSTHOG_HOST}: the SDK talks
							// to more than the ingestion host (assets and replay bundles come
							// from us-assets.i.posthog.com), and interpolating an env var into
							// a security header means an unset var silently renders a policy
							// with no PostHog origin at all.
							// The browser calls the API directly for public forms, the status
							// odometer and the block checker.
							"connect-src 'self' https://*.posthog.com https://api.secondlayer.tools",
							"worker-src 'self' blob: data:",
							"frame-ancestors 'none'",
							"base-uri 'self'",
						].join("; "),
					},
				],
			},
			{
				source: "/api/:path*",
				headers: [{ key: "Cache-Control", value: "no-store" }],
			},
			{
				source: "/lab/frame/:path*",
				headers: [{ key: "X-Frame-Options", value: "SAMEORIGIN" }],
			},
		];
	},
	async redirects() {
		const docsRedirectRules = docsRedirects();
		// Workflow + sentry packages were deprecated in the 2026-04-23 pivot;
		// inbound traffic lands on Subscriptions or the migration guide.
		// (The former /docs → / collapse was reverted: /docs is now the docs site.)
		return [
			...docsRedirectRules,
			// Stripe returns issued before /account/credits existed (?topup=…)
			// still land on it. /account itself is the Overview page. Query
			// strings carry over to the destination.
			{
				source: "/account",
				has: [{ type: "query", key: "topup" }],
				destination: "/account/credits",
				permanent: false,
			},
			// Agents look for the API description at the site root.
			{
				source: "/openapi.json",
				destination: "https://api.secondlayer.tools/v1/openapi.json",
				permanent: false,
			},
			// Sign-in moved from /login to match its label; shipped links follow.
			{
				source: "/login",
				destination: "/signin",
				permanent: true,
			},
			// The bridge guide is one page that always covers the current phase.
			{
				source: "/robinhood/guides/:path*",
				destination: "/robinhood/guide",
				permanent: true,
			},
			// The blog moved from /writing; shared links and feed readers follow.
			{
				source: "/writing",
				destination: "/blog",
				permanent: true,
			},
			{
				source: "/writing/:slug",
				destination: "/blog/:slug",
				permanent: true,
			},
			{
				source: "/index-api",
				destination: "/docs/index",
				permanent: true,
			},
			{
				source: "/indexes",
				destination: "/docs/index",
				permanent: true,
			},
			// Product pages moved to their docs pages. No /index redirect: Next maps
			// /index to /, so it would redirect home.
			{
				source: "/p/:product(archive|index|streams|subgraphs|webhooks)",
				destination: "/docs/:product",
				permanent: true,
			},
			{
				source: "/archive",
				destination: "/docs/archive",
				permanent: true,
			},
			{
				source: "/streams",
				destination: "/docs/streams",
				permanent: true,
			},
			{
				source: "/webhooks",
				destination: "/docs/webhooks",
				permanent: true,
			},
			{
				source: "/subgraphs",
				destination: "/docs/subgraphs",
				permanent: true,
			},
			{
				source: "/subgraphs/explore",
				destination: "/docs/subgraphs",
				permanent: true,
			},
			{
				source: "/subgraphs/explore/:path*",
				destination: "/docs/subgraphs",
				permanent: true,
			},
			{
				source: "/subscriptions",
				destination: "/docs/webhooks",
				permanent: true,
			},
			{
				source: "/docs/subscriptions/:path*",
				destination: "/docs/webhooks",
				permanent: true,
			},
			{
				source: "/sbtc",
				destination: "/data/sbtc",
				permanent: true,
			},
			// Shared on X; the home page is the Stacks story.
			{
				source: "/stacks",
				destination: "/",
				permanent: true,
			},
			{
				source: "/claim/:token",
				destination: "/docs/archive",
				permanent: true,
			},
			// Sign-in links already in inboxes point at /verify?token=; the
			// token handler now lives at /auth/verify.
			{
				source: "/verify",
				has: [{ type: "query", key: "token" }],
				destination: "/auth/verify",
				permanent: false,
			},
			{
				source: "/verify",
				destination: "/docs/verification",
				permanent: true,
			},
			// No hosted status page: it lands on the archive.
			{
				source: "/status",
				destination: "/docs/archive",
				permanent: true,
			},
			{
				source: "/docs/sbtc-settlement",
				destination: "/data/sbtc",
				permanent: true,
			},
			{
				source: "/workflows",
				destination: "/docs/webhooks",
				permanent: true,
			},
			{
				source: "/workflows/:path*",
				destination: "/docs/webhooks",
				permanent: true,
			},
			{
				source: "/sentries",
				destination: "/docs/webhooks",
				permanent: true,
			},
			{
				source: "/sentries/:path*",
				destination: "/docs/webhooks",
				permanent: true,
			},
			// Library pages moved to stacks.secondlayer.tools (plan 012).
			{
				source: "/docs/stacks",
				destination: "https://stacks.secondlayer.tools/",
				permanent: true,
			},
			{
				source: "/docs/bitcoin-spv",
				destination: "https://stacks.secondlayer.tools/guide/bitcoin-spv",
				permanent: true,
			},
		];
	},
};

// Turbopack requires string-form remark/rehype plugins (functions can't be
// serialized into its pipeline). Code highlighting is handled per-block by a
// custom `pre` component (mdx-components.tsx), which renders `<Code>`.
// The local remark plugins are registered by absolute path: the
// loader resolves string plugins from node_modules, so a relative "./src/…"
// path is not found in dev. Tips run after meta, so a fence has its info string first.
const withMDX = createMDX({
	options: {
		remarkPlugins: [
			["remark-gfm"],
			[resolve(process.cwd(), "src/lib/remark-code-meta.mjs")],
			[resolve(process.cwd(), "src/lib/remark-code-tips.mjs")],
			[resolve(process.cwd(), "src/lib/remark-docs-links.mjs")],
		],
		rehypePlugins: [["rehype-slug"]],
	},
});

export default withMDX(nextConfig);
