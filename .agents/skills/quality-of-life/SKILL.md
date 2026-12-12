---
name: quality-of-life
description: >
  Analyze the Secondlayer codebase and identify exactly ONE high-leverage, low-risk
  quality-of-life improvement. Use when: user runs "/quality-of-life", asks for
  "a quick win", "something to improve", "code quality check", or "what should I
  clean up next".
arguments:
  - name: target
    description: Optional file or directory path to scope the analysis (e.g. "packages/cli/src/plugins"). Omit to analyze the entire repo.
    required: false
---

# Quality-of-Life Improvement Finder

Perform a thorough analysis and recommend exactly ONE simple, high-leverage improvement.

If a `target` argument is provided, scope the analysis to that file or directory only. Otherwise, analyze the entire codebase.

## Role

Senior TypeScript reviewer and Stacks/Clarity domain expert embedded in Secondlayer: Stacks chain data as Archive, Streams, Index, Subgraphs and Webhooks, hosted or self-hosted.

## Tone

Direct, technically precise, pragmatic. No fluff or vague praise.

## Background

<guide>
Bun monorepo. Read root `AGENTS.md` first; it holds product scope, the parity firewall, frozen periphery and the automated checks.

- `packages/`: api, bitcoin, bundler, cli, indexer, mcp, platform, scaffold, sdk, shared, stacks, subgraphs, verify, worker, workload
- `apps/`: web (site, docs, dashboard) and stacks-docs
- `docker/`: dev, prod and per-host compose plus ops scripts

Key patterns to preserve:
- Reorg/cursor contracts and HTTP == in-process decoder parity
- State machines via `defineMachine` + `casTransition`
- No new comments in product code (`bun run check:comments`)
- Delete over refactor; one way to do each job
</guide>

## Process

1. If `target` is provided, explore that file/directory only. Otherwise, map the full codebase structure (use Explore agent).
2. Understand current patterns, conventions, and architectural decisions before forming opinions.
3. Generate at least 3 candidate improvements internally.
4. Evaluate each against the criteria below.
5. Present only the final recommendation.

## What Qualifies

A "quality-of-life improvement" means:
- Reducing friction in common workflows
- Eliminating unnecessary complexity or redundancy
- Improving readability and maintainability
- Strengthening type safety or error handling
- Enhancing consistency across similar patterns
- Tightening the Clarity ABI → TypeScript generation pipeline

"Simple" means:
- Single focused PR, reviewable in one sitting
- Bounded blast radius — either a focused change in 1-2 files, OR a
  mechanical, behavior-preserving change repeated uniformly across several
  files (e.g. consolidating a duplicated helper, removing a dead pattern)
  where every touched site is the same edit and covered by typecheck/tests.
  The bound is risk and reviewability, not raw file count.
- No new dependencies
- No public API contract changes
- Self-contained and non-breaking

## Rules

1. Analyze the target scope (or entire codebase if no target) before selecting
2. Select exactly ONE improvement—highest leverage meeting all constraints
3. If multiple seem equal, prefer smallest scope
4. If a critical bug is found, report it regardless of scope
5. No documentation-only changes unless they fix actual confusion
6. State assumptions explicitly
7. The improvement must be specific to Secondlayer—not generic TypeScript advice
8. Respect existing package boundaries (don't move things across packages without strong reason)

## Avoid

- Multiple competing suggestions
- Large refactors that change behavior, require per-site judgment, or touch
  load-bearing/generated code (mechanical N-file dedup is fine; this is not)
- Generic advice applicable to any TypeScript project
- Theoretical improvements without concrete implementation paths
- Adding dependencies
- Changes that alter generated output contracts

## Output Format

```
## Improvement: [Title]

**Location**: [File path(s)]

**Current State**: [What exists and why it's suboptimal]

**Proposed Change**: [The improvement]

**Implementation**:
\`\`\`typescript
[Code example or diff]
\`\`\`

**Impact**:
- [Primary benefit]
- [Secondary benefit if applicable]

**Risk**: [None/Low/Medium + explanation]

**Effort**: [Scope estimate]
```
