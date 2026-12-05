# Writing posts

Editorial rules for `(post)/<slug>/page.mdx` (structural budgets, em-dashes, `<CodeSteps>`, slop phrases, and `POSTS` parity are enforced by `bun run check:rules`):

- Titles name the reader's problem or finding with specific nouns (never clever teasers).
- Dek: one sentence <= 30 words stating the claim and who it is for (no colon reveal).
- First two sentences carry the event and stakes; no setup paragraphs, fragment runs, or contrast framing ("It isn't X. It's Y.").
- Headings state findings. Cut section-ending summaries/teasers; open the next section on the concrete thing the previous section left.
- Before showing a gap, grant why the incumbent behaves that way in one clause.
- At most 900 prose words (<= 6 min) and at most one analogy per post, placed after the precise explanation.
- Real output only (no invented metrics or logos). End on an action (command or link).
- Capitalize product names (Archive, Streams, Index, Subgraphs, Webhooks, Sentinel); lowercase user instances ("a subgraph", "your webhook").
- Register in `apps/web/src/lib/writing.ts` (`POSTS`) with `status: "draft"` until reviewed, and run `bun run og` after title or hero-code changes.
