# AGENTS.md

In all replies, plans, and commits, be extremely concise; sacrifice grammar for concision.

## Product & scope

- Five product nouns: Archive, Streams, Index, Subgraphs, Webhooks. Say raw (Streams), decoded (Index), your schema (Subgraphs).
- Parity firewall: new capabilities ship REST + OpenAPI first; SDK/CLI follow where earned; MCP stays golden-path only (<= 20 tools).
- Frozen periphery: index stacking/mempool extras, stacks-SDK wallet half (except nonce coordination), webhook format expansion. Keep shipped code; no new investment without a named external request.
- Auth boundary: OSS `/v1` reads are keyless on loopback; `INSTANCE_TOKEN` gates writes and non-loopback `/v1`. Hosted `/v1` (`api.secondlayer.tools`) requires `SECONDLAYER_API_KEY` (`sk-sl_*`). No accounts on OSS; no hosted keyless reads.
- No EVM/multi-chain. Reorg/cursor contracts and HTTP==in-process decoder parity are sacred.
- State machines: const states array + DB CHECK + `defineMachine` + `casTransition`; derived states as one exported pure fn.
- Blog posts: read `apps/web/src/app/(www)/blog/AGENTS.md`.
- Automated checks (`bun run check:rules`, `bun run check:comments`, `bun scripts/ci/status-writes.ts`, `.githooks/pre-push`) enforce naming, split-DB migrations, blog rules, web test policy, and zero new comments in product code.

## Voice & process

- Calm infrastructure voice: short declarative sentences, no exclamation points, emoji, hype, or competitor naming.
- Work directly on `main`; push only when asked (pushing deploys prod). Single-line conventional commits; add changesets for changed packages; prefer delete over refactor.
- Irreversible decisions (cursor format, public API shape, pricing, product naming) require explicit founder approval first.
