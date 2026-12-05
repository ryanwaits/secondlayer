---
name: Secondlayer
description: Stacks, fully indexed. Geist + Geist Mono, "Primaries" color roles (blue acts, yellow marks, red fails), neutrals everywhere else, code figures as the product stage.
register: brand
colors:
  light:
    paper: "#fbfaf7"
    ink: "#14110d"
    sub: "#63605c"
    faint: "#9d9b97"
    line: "#e8e6e3"
    soft: "#f5f3f0"
    pri: "#1f45e0"
    on-pri: "#fbfaf7"
    hi: "#ffcc00"
    on-hi: "#14110d"
    ok: "#128a43"
    alarm: "#e3301e"
  dark:
    paper: "#1e1b17"
    ink: "#e8e6e3"
    sub: "#b3b1ad"
    faint: "#7c7a76"
    line: "#393632"
    soft: "#272520"
    pri: "#3a5bff"
    on-pri: "#fbfaf7"
    hi: "#efc54a"
    on-hi: "#14110d"
    ok: "#5cc28f"
    alarm: "#ff5a47"
  scale:
    n-25: "#fbfaf7"
    n-50: "#f5f3f0"
    n-100: "#e8e6e3"
    n-200: "#d6d4d1"
    n-300: "#b3b1ad"
    n-400: "#9d9b97"
    n-500: "#7c7a76"
    n-600: "#63605c"
    n-700: "#4a4743"
    n-800: "#393632"
    n-900: "#272520"
    n-950: "#1e1b17"
    n-975: "#14110d"
  terminal:
    fg: "#d9dbe0"
    muted: "#8b9099"
    ok: "#3ccb7f"
    accent: "#ffd21f"
typography:
  display:
    fontFamily: "Geist, ui-sans-serif, system-ui, sans-serif"
    fontSize: "clamp(2.25rem, 6vw, 3.75rem)"
    fontWeight: 500
    lineHeight: 1.0
    letterSpacing: "-0.025em"
  headline:
    fontFamily: "Geist, ui-sans-serif, system-ui, sans-serif"
    fontSize: "clamp(1.875rem, 4vw, 3rem)"
    fontWeight: 500
    lineHeight: 1.0
    letterSpacing: "-0.025em"
  body:
    fontFamily: "Geist, ui-sans-serif, system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.5
    letterSpacing: "0"
  caption:
    fontFamily: "Geist, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 400
    lineHeight: 1.33
    letterSpacing: "0"
  mono:
    fontFamily: "Geist Mono, ui-monospace, SFMono-Regular, Menlo, monospace"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.43
    letterSpacing: "0"
  terminal:
    fontFamily: "Geist Mono, ui-monospace, SFMono-Regular, Menlo, monospace"
    fontSize: "0.75rem"
    fontWeight: 400
    lineHeight: 1.625
    letterSpacing: "0"
rounded:
  sm: "4px"
  md: "8px"
  full: "999px"
spacing:
  xxs: "0.5rem"
  xs: "1rem"
  sm: "1.5rem"
  md: "2rem"
  lg: "3rem"
  xl: "4rem"
  section: "3rem"
  block: "50vh"
components:
  button-solid:
    backgroundColor: "{colors.light.pri}"
    textColor: "{colors.light.on-pri}"
    rounded: "{rounded.sm}"
    padding: "0 18px"
    height: "42px"
  button-outline:
    backgroundColor: "transparent"
    textColor: "{colors.light.ink}"
    border: "1px solid {colors.light.line}"
    rounded: "{rounded.sm}"
    padding: "0 18px"
    height: "42px"
  command-pill:
    backgroundColor: "transparent"
    border: "1px solid {colors.light.line}"
    rounded: "{rounded.md}"
    padding: "12px 16px"
  code-figure:
    backgroundColor: "{colors.light.paper}"
    border: "1px solid {colors.light.line}"
    rounded: "{rounded.md}"
---

# Design System: Secondlayer

## 0. Token names and CSS variable names

The `colors:` block above is the brand palette. `globals.css` exposes the same roles
as custom properties and keeps its older names as aliases, so existing docs, account and
writing markup restyles without edits. Grep `apps/web/src/app/globals.css` for the real
name before writing CSS; an unknown `var(--x)` silently voids the whole declaration.

| This doc | CSS variable | Legacy aliases |
| --- | --- | --- |
| `paper` | `--paper` | `--bg`, `--bg-elevated` |
| `soft` | `--soft` | `--bg-chrome`, `--bg-tab-active` |
| `ink` | `--ink` | `--text-main`, `--text-prose` |
| `sub` | `--sub` | `--text-muted` (alpha ramp) |
| `faint` | `--faint` | none; code punctuation, comments, line numbers |
| `scale.n-*` | `--n-25` … `--n-975` | none; the neutral scale every role above reads |
| `line` | `--line` | `--border` |
| `pri` / `on-pri` | `--pri` / `--on-pri` | `--accent`, `--accent-contrast`, `--blue`, `--teal` |
| `pri-tint` / `pri-ink` | `--pri-tint` / `--pri-ink` | none; chosen values only |
| `hi` / `on-hi` | `--hi` / `--on-hi` | none; yellow fills only |
| `ok` / `alarm` | `--ok` / `--alarm` | `--green` / `--red` |
| `verb-*` / `on-verb` | `--verb-get` … `--verb-delete`, `--on-verb`, `--on-verb-post` | none; method pills only |
| `terminal.*` | `--term`, `--term-line`, `--term-fg`, `--term-mute`, `--term-ok`, `--term-acc` | `--term-bg`, `--term-border`, `--term-muted` |

`--yellow` is a readable status TEXT color (`#a37800` light, `#ffd21f` dark). Yellow
FILLS use `--hi`. New work reads the role tokens, never literals.

## 1. Overview

**Creative North Star: "Stacks, fully indexed."**

One brand, one system. A near-silent page in ink on paper, one family of type, three
color roles that each mean exactly one thing, and the product itself, shown as code
figures, as the only imagery. The page whispers; the code demonstrates. Nothing decorates.

**Key characteristics:**
- Geist for everything proportional, Geist Mono for data and code. Weights 400 and
  500 only. Hierarchy is size, one weight step, and tracking.
- Radii are 4 / 8 / 999px. Nothing else, except the marketing panel (16px): the one surface
  that holds every section below the hero on home and pricing, inset from the viewport edges.
- No gradients, bevels, glows, or dot-grids. Flat SVG assets and code figures are the only
  imagery.
- Motion is scroll-position opacity, the home hero's drift and card-figure hover motion.
  Everything else is instant.

## 2. Colors

### Roles
| Role | Light | Dark | Means |
|---|---|---|---|
| paper | `#fbfaf7` | `#1e1b17` | the page |
| ink | `#14110d` | `#e8e6e3` | text, solid structure |
| sub | `#63605c` | `#b3b1ad` | muted text |
| faint | `#9d9b97` | `#7c7a76` | code punctuation, comments, line numbers |
| line | `#e8e6e3` | `#393632` | hairlines |
| soft | `#f5f3f0` | `#272520` | raised surface |
| pri / on-pri | `#1f45e0` / `#fbfaf7` | `#3a5bff` / `#fbfaf7` | action: links, primary buttons, focus; one part of a product glyph |
| hi / on-hi | `#ffcc00` / `#14110d` | `#efc54a` / `#14110d` | highlight: new, finalized, signed |
| ok | `#128a43` | `#5cc28f` | success state |
| alarm | `#e3301e` | `#ff5a47` | failures and reorgs only |
| sbtc | `#fc6432` | `#fc6432` | sBTC in figures (its own brand orange) |

### Code surfaces
One renderer (`<Code>`, `components/code/`) draws every code block: paper ground, one
`line` hairline, 8px radius, Geist Mono 13px on a 22px row. No syntax hue.

**Syntax is a four-step ladder.** Calls, commands and env vars: `ink` at 500. Identifiers,
strings, numbers: `ink`. Keywords, object keys, flags: `sub`. Punctuation, quotes,
comments, line numbers: `faint`. Structure comes from the ladder and one weight step, so
color stays free to mean something.

**Roles inside code.**
- `hi` (yellow) marks: a `!mark` token fill or soft row, a lit reference.
- `pri` (blue) acts: links, Copy on hover, the selected tab, the figure cursor pill.
  `!mark … blue` exists in figures only.
- `alarm` (red) is output and errors only: `⚠`/`✗` lines, a non-zero exit chip,
  `!mark … red` in `text` blocks. Never in source code.
- `ok` (green) is the diff `+` sign, `✓` output and an exit 0 chip. Removed diff lines are
  `faint`, never red.
- No tinted rows, with one exception: `!mark` lines and lit references take the `soft` row.
- A product page's code is a figure (see §6, Code figure); there is no separate terminal ground.

**Authoring a fence.** The info string after the language sets the frame:

| Option | Does |
|---|---|
| `consumer.ts` (a bare word with `.`, `/` or `~`) | Title bar with language and Copy. No title: no bar, Copy floats in on hover. |
| `lines` / `lines=31` | Line numbers, starting at 1 or at N. |
| `nocopy` | No Copy button. `text` blocks and any block with `!error` never have one. |
| `wrap` | Soft-wrap with the prompt as its own column. |
| `max=N` | Clamp to N lines (default 30) with "Show more", only when 4 or more lines would hide. |
| `exit=N` | Exit chip in the bar: green for 0, red otherwise. |
| `status=N` | HTTP status chip in the bar: green below 300, red from 400. |
| `base` | The hosted origin and credential in the source follow the API reference's Base URL switch. |
| `figure` | A figure: numbered source, callouts as margin notes, no wrap/collapse/error. Docs product pages' hero fence only. |

An annotation is a whole comment line, `<comment> !name(range)[/regex/flags] value`, that
targets the next line and then leaves the output, the `.md` twin and the Copy text.
`(2:4)` picks lines relative to the comment, `[/re/]` the first match per line, `[/re/g]`
all of them. The comment token is `//` (ts, js, json), `#` (sh, toml, text), `--` (sql) or
`;;` (clarity).

| Annotation | Renders | Limit per fence |
|---|---|---|
| `!mark` | Lines: soft row. Tokens: yellow fill. `red` for `text` output. | 2 |
| `!callout[/re/] text` | A note under the line: a faint `^` at the token's column and the words in `faint`, no box | 3 |
| `!diff +` / `!diff -` | Gutter sign; removed lines faint and left out of Copy | none |
| `!collapse(1:12)` | One summary row with the line count, opens on click | none |
| `!tip[/re/] text` | Dotted underline; the words in a tooltip on hover or focus. First match only, guides only, no link inside | 2 |
| `!error[/re/] message` | Wavy red underline and the compiler's `✗ message` under the line; turns Copy off | none |
| `!ref(1:3) name` / `!ref[/re/g] name` | Nothing until prose or a step reaches it; then `hi` on the tokens and `soft` on the rows | none |
| `!pick[/re/] name: a \| b \| c` | The token is a `hi` value the `<Pick>` chips rewrite; Copy follows. Options are declared once, later fences repeat just `name` | 1 name per section |

`!error` is for compile-time errors only: a mistake the compiler really reports, with its
words. A runtime failure is a `text` transcript, which colors itself (below).

`ts` fences that import `@secondlayer/*` are CI-checked (`bun run docs:check-examples`,
also in web `bun test`): each is type-checked against the built packages, and a line marked
`!error` must really fail to compile. Snippets that only lean on names the page never shows
(`db`, `req`) or are a function body are skipped as fragments; the changelog is not checked.

**Tips, not links.** A code block never links to the reference. A name the build knows
(`generated/tips.json`, from the reference and the OpenAPI description) carries a dotted
`faint` underline instead: hover or focus shows its one-sentence summary in a tooltip, and
when there is more (a method's signature, a type's fields) the tooltip says "Click for
details" and a click pins a popover. Esc, an outside click or another tip closes it; a tap
opens the popover. A tip never contains a link and never navigates. On the reference page
a tip belongs to, hovering it lights that entry's row. Prose gets the same
tip with `[text](tip "words")`: the author writes the line. The words are required,
plain text (no backticks), 120 characters at most, two short sentences at most, with no
em dash, URL or `/docs` path; the build fails otherwise. A name without a summary has no tip.

| Surface | Tips | Rule |
|---|---|---|
| Guides (`/docs/*` hand-written) | ~25 | Methods and endpoints, first mention on the page, at most 2 per `##` |
| SDK and package reference | ~160 | Types in signatures that have a summary, first on the page, at most 1 per entry; examples, helpers and cURL none |
| Marketing (`/`, `/pricing`) | 0 | None |
| API pages, changelog, writing, `/docs` hub | 0 | None |

One channel per token: `!error` > `!callout` > `!ref` > `!mark` > hand `!tip` > automatic
tip. A name a `!callout` points at gets no automatic tip anywhere in its fence, and a line
with a `!callout`, `!mark`, `!error`, `!pick`, `!diff` or `!tip`, or a trailing comment,
gets none: the author already explained it. Output (`text`) is never tipped.

**Peeks borrow a section.** A prose link in a guide to another docs page opens what it points
at in a hairline frame under its block, so the sentence never moves: a `section` link shows
the heading's section, a `page` link the page's lede, an `api` link the endpoint's route,
summary and parameters (never the request and response column). The bar names it (page /
section) and holds Save, Open page → (`pri`) and ×. The body clamps at about ten lines with
"Show all", and counts what is left (examples, tables, lists); a body that fits is shown whole.
One frame at a time; a second click on the link, `Esc` or a page change closes it. With focus
in the frame, `S` saves and `O` opens. ⌘, Ctrl, Shift and middle clicks keep the real link.
A link that cannot be fetched just navigates. A frame is a scope of its own, instant, with
no shadow because it sits in the flow. Guides only; the build tags the links (`data-link`).

Three jobs, three surfaces: tips explain a name, peeks borrow a section, the trail holds
your place.

**Output reads itself.** In `text` blocks a line takes its color from what it says:
`⚠`, `✗` and `error` lines are `alarm`, `✓` lines `ok`, ALL-CAPS header rows `faint`, the
rest `sub`; a `$ ` line is a prompt and shell tokens (`lib/code/output.ts`).

**Tabs.** `<CodeTabs sync="lang">` turns consecutive fences into tabs labeled from the
language (`sh` is cURL) or the fence's title, with one Copy for the visible pane. A choice
switches every group with the same `sync` key on that page; nothing is stored. The API
reference's request and the intro quickstart are `<CodeTabs>`.

**Prose drives code.** Names resolve by DOM within one scope: a docs `##` section, or a
whole writing post. Without JavaScript all of it reads as prose beside complete code; the
scope script (`scope-runtime.ts`) loads only on pages that render one of these.
- `[text](hover:name)` is a mention: hover, keyboard focus or a tap (on `hover: none`
  screens) lights every `!ref name` token and row in the scope, and its sibling mentions,
  in `hi`.
- `[text](focus:name)` is a focus link, `pri` because it changes the code: it dims the
  rows that do not hold `name`; again clears.
- `<Pick name="x" />` renders chips for the section's `!pick x`; the selected chip takes
  the `ink` border. Choosing rewrites the tokens, so Copy follows.
- `<CodeSteps>` with `<Step ref="x" title="…">` and one fence, **writing posts only**: the
  block sticks while steps scroll past, the step crossing mid-viewport focuses and lights
  its `ref`, inactive steps sit at 0.4 opacity, swaps are instant (the sticky-terminal
  rule), a click or Enter jumps to a step. Under 880px the block sticks above the steps.

`lib/code/budget.test.ts` fails the build past those limits, on a `hover:`, `focus:`,
`<Step ref>` or `<Pick>` name with no matching `!ref`/`!pick` in its scope, on a second
`!pick` name in a scope, on `<CodeSteps>` outside `writing/`, on an unknown name, on `blue`
outside figures and on `red` outside `text`. It also fails on a `!tip` or `[text](tip "…")`
outside guides, more than two prose tips under one `##`, prose tip words that break the
rules above, any tip on a marketing page, and more than 33 automatic tips across the
guides. A callout counts toward its section's 120-word lead. Most blocks stay plain: annotate only when the paragraph points at a token or line.

**Prose rule (scan, don't read).** Model pages: Cursors and Pages, Transfers, Connect an Agent (see Docs shell and page anatomy).

| Rule | Limit |
|---|---|
| Sentences per paragraph | 3 |
| Inline code spans per paragraph | 2 |
| Parallel values | a table |
| Caveats | a list |
| Reference detail | linked, not narrated |

Docs never use `!callout` (the feature stays for blog posts): a note that carries a fact goes in the lead sentence as a `[text](focus:name)` or `[text](hover:name)` link with `!ref`, or in the caveat list under the code. Install and CLI commands are bare blocks. `docs/prose-budget.test.ts` fails on any new paragraph past the limits and on any allowlisted paragraph that no longer breaks them: the allowlist only shrinks (`PROSE_BUDGET_WRITE=1` regenerates it after a rewrite).

**Which format when.**

| Pattern | When | Treatment |
|---|---|---|
| Hero | The section's one working example | Title = file, `!ref` focus links, no callouts |
| Setup | Install, export, 1-3 line commands | `sh`, no title |
| Command, output | A command and what it prints | One `text` transcript (`$` line, then output), titled with the cwd |
| Request, response | curl and SDK for the same call, then JSON | `<CodeTabs>` plus a `json status=200` block |
| Payload | JSON over 12 lines | `!collapse` the parts the section skips, `!mark` the one it discusses |
| Variants | Same shape per event type or option | One block each, or tabs |
| Before, after | Migration or breaking change | One block with `!diff` |
| Long file | More than 20 lines of a real file | Title = path, default clamp, `lines=N` for excerpts |

### Neutral scale
Every grey is one step of one scale: OKLCH hue 82 (warm), lightness 0.985 → 0.18 in 13
steps (`n-25` … `n-975`), chroma 0.004 at the light end rising to 0.010 at the dark end.
Nothing is pure white or pure black: paper is `n-25`, ink `n-975`, and text on blue or red
takes `on-pri` (`n-25`). The tint sits under notice, so the brand reads through every
surface without competing with blue, yellow and red.

| Role | Light | Dark |
|---|---|---|
| paper | `n-25` | `n-950` |
| soft | `n-50` | `n-900` |
| line | `n-100` | `n-800` |
| faint | `n-400` | `n-500` |
| sub | `n-600` | `n-300` |
| ink | `n-975` | `n-100` |

Translucent greys (muted text, scrims, shadows, washes) mix `ink` or `n-975` toward
transparent; never `rgba(0,0,0,…)` or a fresh hex. Dark mode is warm charcoal, lifted off
black so long copy reads comfortably for `sub`.

### Named rules
**Blue acts, and marks data in figures.** Blue marks what you can click or do. Inside a
figure it may also mark the datum the figure is about: a chart's current bar, the selected
chip, a meter's fill. A product glyph may draw one part in blue, the part its claim is
about, the way the logo's top layer is blue (see Product glyphs). sBTC in a figure uses
`--sbtc`, its own orange; no other chain color enters a figure.
**Yellow marks.** Yellow never signals status. It marks new, finalized, signed.
**Headlines do not invert.** A headline names its chain with an inline chain chip (mark, then
name) and puts qualifiers in a blue footnote mark. On the home hero its notes are three
separate cards around the headline, one per chain chip, each readable alone; they open on
headline hover (150ms intent delay), a tap on the mark (pinned) or keyboard focus.
No highlighted beat, never yellow. Pages still on `<Highlight>` / `.hl` move off it when next touched.
**Red fails.** Red appears only for failures and reorgs.
Dashboard: attention/failing color the row's chart; values get the `.hl` / inverted mark; rows stay plain. Healthy shows nothing.
**Neutrals carry the rest.** If it is not an action, a mark, or a failure, it is ink, sub,
line, or soft, all steps of the neutral scale. Muted text uses the `sub` role or the ink alpha
ramp, never an invented gray.
**Verbs are not roles.** API method pills use the HTTP verb palette (`--verb-*`): GET green, POST amber, PUT blue, PATCH violet, DELETE red, the convention API tools share. It appears on method pills only and never stands in for pri, hi, ok or alarm.

## 3. Typography

**Sans:** Geist, 400/500 only. **Mono:** Geist Mono, 400/500, `tabular-nums` for values.
**Caveat:** installed for opt-in rough-notation only (writing); never on default surfaces.
Headings and body are one family; headings differ by weight 500 and tracking.

### Scale
- **Hero display** — 60px / 1.0, 500, −0.025em. Two lines max. `text-wrap: balance`. Mobile floor 36px.
- **Closing headline** — 48px / 1.0, 500, −0.025em. One line.
- **Section heading** — 30px / 1.2, 500, −0.025em.
- **Subhead** — 18px / 1.625, `sub`, max-width 576px.
- **Body** — 16px / 24px, 400.
- **Checklist / feature list** — 14px / 1.625, `sub`.
- **Caption** — 12px, `sub`.
- **Mono command** — 14px / 20px Geist Mono.
- **Terminal body** — 12px / 1.625; inner chrome 11px.

### Named rules
**The Two-Weight Rule.** 400 and 500 are the entire weight vocabulary. Emphasis beyond that
is size or color role, never 600+.
**The Tight-Display Rule.** Everything ≥30px carries −0.025em tracking. Body carries none.
**The Mono-Is-Data Rule.** Values, hashes, endpoints, heights, commands: Geist Mono with
`tabular-nums`. Prose never mono; data never proportional.

## 4. Shell & Layout

### Header
Fixed, `height 64px`, full-width, background `paper/85` + `backdrop-blur 12px`, no border at
rest, `transition 200ms`. Contents: wordmark left; center nav links 16px/400 (Products,
Developers, Company, Pricing pattern); right: one primary "Start free" button (`.btn-sm` size, 34px)
with a chevron that opens the install menu.

### Containers
- Hero and closing copy: `max-width 768px`, centered, text-center.
- Page content: `max-width 1200px`.
- Feature grid: `grid-cols [1fr 1.3fr]`, `gap 64px`. Copy left, terminal right.

### Hero rhythm (top → bottom, extracted)
announcement pill (38px tall, radius-full, border `ink/8`, pad `6px 6px 6px 10px`, gap 10px;
NEW chip = accent-outline pill 26px) → **44px** → display headline → **24px** (`mt-6`) →
subhead → **40px** → command pill (46px tall: mono 14px, pad `12px 16px`, radius 12px, border
`ink/10`, hover `ink/20`, copy icon behind a hairline divider) → **12px** (`mt-3`) → caption
12px `ink/40` → **28px** → hero link row (16px/400, `›` suffix in a fixed-width slot; hover =
soft `ink/5` radius-full pill behind the link and the chevron morphs to `→`; hover styles
gated behind `@media (hover: hover)`). First section starts ~64–80px below the header.

### Feature stack (the scroll section)
- Left column: N copy blocks, each `min-height 50vh`, flex-centered, `padding-y 48px`.
  Block = icon+heading row → pitch (`ink/45`, `mt-5`) → checklist (`space-y-2`).
- Right column: **one** sticky terminal window, `position: sticky; top: calc(50vh − H/2)` where
  H = window height (440px → `top: calc(50vh − 220px)`), so it stays optically centered while
  the copy column scrolls.
- Mobile: terminal instances render inline under each copy block (`mt-6`), sticky column hidden.

### Closing CTA
Centered 768px: headline 48/400 → subhead → command pill → **36px** → button pair (primary
"Start free" + secondary "Verify a block", both 42px, 4px radius, gap 10px).

### Footer
Top hairline. Left identity block (wordmark, © line) + **dashed** vertical rule
(`border-l border-dashed ink/10`) + link-column grid: columns ~104px wide, `gap 40px 56px`,
groups may stack two-deep (Products + Download, Company + Trust). Column headings 16px ink;
links 16px `fog`, hover ink, 4–6px row rhythm. Bottom-left ghosts at `ink/25`: theme toggle,
"built with" pill (10px/500, radius-full, border `ink/6`).

### Scrollbar
6px, thumb `dove`, track `paper`.

## 5. Motion

One mechanism owns the page: **scroll-position opacity**.

- Feature copy blocks idle at `opacity 0.2` and lift to `1` when the block enters the
  viewport-center band (IntersectionObserver, `rootMargin` ≈ −35%/−35%).
- Transition: `opacity 500ms cubic-bezier(0.4, 0, 0.2, 1)`. Opacity only — no translate, no
  scale.
- The sticky terminal swaps its content per active section **instantly** (no crossfade); the
  fading copy provides all the perceived motion. See
  `design/reference/xai-build/xai-scroll-sequence.webm` and `still-transition.png` for the
  captured behavior mid-swap.
- Header transitions at 200ms. Hovers are color/border/opacity at 150–200ms ease-out.
- The docs Trail bar appears and disappears instantly; its hover is the 150ms color shift.
- The chain status pill: its heights roll with NumberFlow and each chain mark rings once per new block (0.9s); reduced motion drops both.
- The home hero's ground drifts at a constant rate, full width, under a mask that fades all
  four edges.
- The home headline notes enter in sequence (0 / 60 / 130ms), 200ms ease-out from
  `scale(.96)` toward the headline; they leave together in 120ms. Reduced motion: opacity only.
- Card figures move on hover (fine pointers only): a row rolls in, bars cascade, a dot
  flows along a wire, checks pop row by row, a meter grows. Transform and opacity only;
  the card itself never shifts, lifts or changes border.
- Everything else is instant. `prefers-reduced-motion`: copy blocks render at full opacity,
  the drift and figure motion stop, transitions off.

**The One-Motion Rule.** If a proposed animation is not the scroll-opacity mechanism, the
hero drift, the headline notes, a card-figure hover, a hover color shift, or the header retract, it does not
ship on brand surfaces.

## 6. Components

### Logo
One mark, one component: `<Logo />` (`components/logo.tsx`), layered parallelograms, one
geometry (`viewBox="6 9 36 24"`). The top layer is primary blue (`.logo-primary` fills
`var(--pri)`); the back layer is ink at 24% (`.logo-echo`). Static exports: `app/icon.svg`
(adapts to dark tabs), `public/logo-light.svg`, `public/logo-dark.svg`. Wordmark beside it
is ink, 16px/500, −0.01em.

### Product glyphs
One set, `components/site/icons.tsx`, for the props rows on the product pages. Common
shapes (lock, terminal, branch, shield), never invented ones, each used once across the
pages. 20-unit grid with 2 of padding, rendered at 20px; 1.2 stroke, round caps and
joins, 2-unit corners, currentColor, no fills except the play mark. At most one accent
part per glyph: `glyph-pri` (blue) for what the claim is about, `glyph-alarm` (red) for
a failure. Some glyphs carry none. Only the layers glyph uses the logo's slant.

### Buttons
- **Primary** (`.btn-pri`): `pri` fill, `on-pri` text, 42px, 4px radius, pad `0 18px`,
  Geist 15px/500. Hover mixes 14% paper into `pri`.
- **Secondary** (`.btn-sec`): `line` border, ink text, hover border ink.
- **Ghost** (`.btn-ghost`): `line` border, transparent, hover border `sub`.
- **Small** (`.btn-sm`): 34px, pad `0 13px`, 14px. The nav "Start free" uses this size.
- **Register.** Marketing and docs use the 42px primary. Account pages (`/account/*`) use `.acct-btn … small` (34px, 13px, `0 14px`).
- Disabled is 50% opacity. Press scales to 0.97 (off under reduced motion).
- Focus: `:focus-visible` 2px `pri` outline, 2px offset — never animated, never a glow.

### Choice (pick one value)
`<Choice>`: a radio fieldset drawn as cells inside one 1px `line` frame: 8px corner, 3px inset,
2px gaps, 5px cells, no dividers, cells `8px 14px`, Geist 13.5px/500 `sub`. The chosen cell is a pri tint: `--pri-tint` wash, 1px `pri` inset edge, `--pri-ink` text; hover turns
text ink; focus is a 2px `pri` outline inside the cell. Form fields pass `defaultValue` and
submit as radios; view switches pass `value` + `onChange`. Three rules hold across Choice,
Amount picker and Tabs:
- **A chosen value is a blue tint.** A solid `pri` fill stays the action's alone; the current tab keeps its underline.
- **Typing into a cell** (an Other amount box): the cell gets a 2px `pri` inset edge; the input inside has no ring of its own. The cell turns tint once the value is valid.
- **The current tab is blue** (see Tabs).
- **One shape: one framed row (8px frame, 3px inset).** Full-radius pills stay only for inline prose chips (`<Pick>`).
`fill` spans the column, cells share the width.
Narrow rule: a container under 310px stacks into one column (labels left-aligned), however many options it has. It is a container query on the
fieldset; no script measures anything.

### Amount picker (pick one amount)
`<AmountPicker>`: same radios as Choice, laid out as a grid of 4px boxes, 52px tall, Geist
20px/500 tabular, four columns and two under 480px of container width. An optional caption
sits under the amount in 12px `sub`. Selected is the same pri tint as Choice.

### Tabs
`.tabbar`: `gap 20px` over a 1px `line` baseline. Inside a code block's bar the gap is 14px, so six tabs and the key chip fit at 1440px; the strip scrolls sideways when it still overflows. A tab has no radius, `sub` at rest, ink on
hover; the selected tab is ink with a 2px `pri` underline on the baseline. Label font follows
the content: `.tabbar.mono` (Geist Mono 12px) for code bars, Geist 14px for panels; a `.n`
count badge is supported. The strip scrolls sideways when it overflows. Markup stays the
caller's (`role=tablist` / `tab`, `aria-selected`). The 2px tab underline is the only
exception to "No borders heavier than 1px".

### Announcement pill (hero)
Radius-full container, border `ink/8`, 38px: accent-outline NEW chip (26px, 11.5px/600 caps) +
16px message (`b` 500 + `ink/50` detail) + 28px circular chevron button.

### Command pill
46px, radius 12px, border `ink/10` hover `ink/20`: `$ ` at `ink/40` + Geist Mono 14px command +
hairline divider + copy icon button (aria-labelled, 44px hit area). Click copies, icon swaps to
a check for 1.2s, no toast.

### Checklist
No bullets, no rules: 14px check glyph `#999` + 14px/1.625 text at `ink/45`, `gap 10px`,
rows `space-y-2`. Items state facts, never invented metrics.

### Method pills
Geist Mono 11.5px/500, 4px radius, `--verb-*` fill (GET green, POST amber, PUT blue, PATCH
violet, DELETE red), white text except POST (ink). Objects keep the neutral outline pill.

### Code figure (the product stage)
Product pages show the product as `<Code variant="figure">` on paper with the `line`
hairline, the same renderer as docs. Rules:
- Source files are figures: numbered lines, at most three margin callouts, each callout's
  token marked yellow. Callouts leave the block and sit in a 16rem margin column on a 28px
  `faint` hairline leader at their row, in Geist 13px with the line number in mono ink. At
  1100px and below the notes stack under the block and leaders drop. A figure takes no
  `wrap`, `!collapse` or `!error` (notes align to rows by index) and never clamps.
- `!mark … blue` only where the page's own diagram already draws the cursor in blue (Streams).
- Transcripts are `text` fences, not figures: no line numbers, `$` prompt column, output
  tones by rule (`✓` ok, `⚠`/`✗` alarm, headers faint), `exit=N` when the code matters. No
  traffic dots and no hand-built spans. A shell command carries on while a line ends in a
  backslash or a single quote is open.
- A figure beside copy takes the wide split (`<Split wide>`, copy 0.7fr, figure 1.8fr) so
  the code and its notes both fit; long source lines scroll inside the block.
- No client interaction on marketing pages: no `ref`, `pick` or focus links, so the scope
  script never loads. Copy and tabs are the page's single delegated listener.
- `<CodeTabs variant="figure">`: each tab pane is its own figure. The tab bar sits above
  the pane's code and notes inside one frame, and the notes live in the pane, so they swap
  with the tab. Same 1100px stacking, with the notes under the code and a hairline above them.
- Languages: ts, tsx, js, bash, json, sql, toml, markdown, clarity and solidity (`sol`).
- Docs product pages also open with a figure as their hero (`figure` in the fence). There the
  focus and hover links are allowed (docs, not marketing), and the article widens to the
  frame for the notes column while its prose stays at the reading measure.
- The live block checker on `/docs/verification` is the one interactive transcript: the same frame
  and tokens (`.cb`, `.cb-bar`, `ink`/`sub`/`ok`), no dots.
This is a **product depiction**, not decorative chrome: it must always show plausible real
output (real heights, real commands). Never wrap it in a fake browser frame.

### Docs shell and page anatomy
The shell is the ui-sdk.dev/docs layout on our tokens. Mock:
https://claude.ai/artifact/VfuzuYNY49rY3CNSkYZmvQ.

```
logo | Docs  Guides  Agents  Reference | [Quickstart] [Search /] [GitHub]   56px bar
sidebar 255 | column <=594, centered      [<][>]  | rail 252
  group label |  H1, lede, H2 + hairline          |  On this page
  page        |  ...                              |  Open as Markdown
  page        |  Previous ------------- Next      |  Copy page for agent
              |                                   |  Scroll to top
footer: source link left, System / Light / Dark right
```

| Part | Rule |
|---|---|
| Header | 56px bar, full-width `--line` bottom border, 15px/500 brand, 14px/460 links. Tabs: Docs, Guides, Agents, Reference. No Products tab: product pages live under Docs. Active tab = `--ink`. |
| Header actions | Right side, in order: Quickstart (`--pri` button, 32px, radius 4px), search (34px, radius 8px, `--line` border, `/` keycap), GitHub icon button (32px, `--line` border). Quickstart opens the Copy Prompt dialog. |
| Sidebar | Flat list of pages for the active tab. Mono uppercase group label (11px, `--faint`, letter-spacing .06em) only when the tab has 2+ groups, never repeating the tab name. Row pitch 28px. Sections never appear here. |
| Column | Max 594px, centered. H1 28px/500. Title row carries prev/next arrow buttons (28px, `--soft`, radius 4px). H2 = text plus a hairline filling the row. Pager above the footer. |
| Rail | "On this page" lists the page's `##` headings with scrollspy, then Open as Markdown, Copy page for agent, Scroll to top, one key/billing line. Full-height `--line` left border, sticky inner block. Hidden under 1180px; the sidebar becomes the drawer under 760px. |
| Corners and lines | Our radii (4/6/8/12), never square. Borders are `--line`, never ink. |
| Code | A docs change never alters code rendering or the syntax theme. Code Hike annotations, `<Code>`, figures and `lib/syntax-theme.ts` stay as shipped. |

Tab to sidebar groups:

| Tab | Groups |
|---|---|
| Docs | OVERVIEW, CORE, PRODUCTS, DATA, RUN IT |
| Guides | none (end-to-end builds only) |
| Agents | BUILD WITH AN AGENT, CONNECT AN AGENT |
| Reference | none (API, SDK, CLI) |

**Prompt vocabulary.** "Prompt" and "Ask your agent" are allowed on agent hand-off
controls only: Copy Prompt, Copy page for agent, prompt blocks, the Quickstart dialog.
Product claims and headlines never sound like an LLM product; we ship a database.

**Prompt components.**
- `PromptBlock`: bordered box, header with the label `Prompt` (or a product picker) on the
  left and **Copy Prompt** on the right, body below. The body renders through the existing
  markdown highlighter. It adds no theme scopes and no new code styling.
- `QuickstartPrompt`: a `PromptBlock` with a product `<select>` that drives a second block
  ("Then ask your agent to build something").
- Quickstart dialog: title "Copy Prompt", a PRODUCT label, 2x2 tiles (icon, name, checkbox;
  selected = `--pri` border and tint), the prompt, Close and Copy Prompt (`--pri`). Shares its
  selection with `QuickstartPrompt`.
- `CardGrid` / `Card`: two-column bordered link cards (title, description clamped to 2 lines),
  radius 8px, hover border `--faint`, one column under 520px.
- Marketing figure cards (home Data and Keys): a `soft` stage with a small figure over a
  name and one line. Hover is the figure's motion, never a border, fill or lift. A card that
  copies a prompt keeps the default cursor; a pill follows a fine pointer with its label,
  and touch shows a dashed "Copy prompt" chip.

**Page shape.** One job per page. Model pages: Cursors and Pages (CORE), Transfers (DATA),
Connect an Agent (hub).

| Kind | Shape | Prose words |
|---|---|---|
| CORE, DATA, RUN IT | H1, one-sentence lede, main example in the first screen, at most 4 `##`, tradeoff line | 400 |
| PRODUCTS | H1, one-sentence lede, one short paragraph (tradeoff + sibling product), `## Ask Your Agent` (one `PromptBlock`), the hero `##` (one fence, `!ref` + focus links), `## What You Can Read` (or Do: one table linking the owning pages), then at most a `## Reference` of `###` tables. At most 4 authored `##`. Model: Index | 250 visible |
| Hubs (Get Started, Connect an Agent, Guides) | lede, prompt or command, card grids | 250 |
| Guides | step by step, Code Hike annotations kept | 800 |

Get Started runs H1, lede, Quick Start (prompt, with one line linking Keys and Billing), Pick a Product, Core Concepts, Run It Yourself, Work with Agents (card sections). Keys and Billing is its own CORE page at `/docs/authentication`. The docs
total stays at or under 8,900 prose words (API, SDK reference and changelog not counted).
"Visible" prose skips the prompt text, `export const agent` notes and `metadata`. Product pages have no `## Check it`; proofs live on Verify.

### Trail (docs Back bar)
A prose link in a docs guide that scrolls its own sentence off screen leaves a **Back** at the
bottom of the reading column: `← Back to <heading>`, one 40px bar, `paper` with a 1px `line`
hairline and 8px radius. It carries the dropdown shadow allowance (one soft shadow) because it
floats over the text. It appears instantly and clears when you scroll back to the link or press
Back. Back restores the exact scroll offset and lights the sentence: the link in `hi`/`on-hi`,
its row in `soft` (a lit reference), until the next click.
- One slot, newest wins; it survives navigation within the tab.
- Guides only; reference, API and changelog pages, blog and `/p/*` never get it.
- Only links the build tags `data-link="jump"` (same-page `#` links) set it, and a peek's
  Open page → or a link inside its frame (which leave the sentence); sidebar and outline
  links are navigation, not prose.

**Saved** sits right of Back after a hairline `line` divider (shown only with both):
`Saved 2`, count in Geist Mono. Save in a peek keeps the section in `localStorage`
(`sl.docs.saved`): deduped by link, newest last, 50 at most. Saved opens a list above the bar,
newest first, one row per item: title (500), page (`sub`), "from <heading>" (`faint`), and a ×
to remove. A row opens its page and leaves a Back to the heading you were under. `Esc` or an
outside click closes the list. The bar is hidden when it has neither a Back nor any Saved.

### Chain status (bottom-right pill)
`<ChainStatus />` (`components/site/chain-status.tsx`), fixed bottom-right on every site and
docs page; the footer carries no heartbeat. One row: the Stacks mark and height, then the
Bitcoin mark and height (the node's own Bitcoin view, so it keeps moving through a Stacks
stall). Brand colors stay on the marks; heights are Geist Mono 500 `ink`, tabular. 8px card,
`line` hairline, the float shadow; the cursor stays the arrow.
- **Live** or **down**, no stale state. Down adds a cause segment with an `alarm` dot:
  "Stacks stalled · 14m" (no block for 3 min while our node is level), "We're N blocks behind"
  (the node 10+ blocks ahead of our index), "Can't reach Secondlayer" (two failed polls). What
  stopped turns gray and holds.
- The tooltip (hover or focus, never a link) gives the details. Down tooltips name the owner
  above the title (`Stacks network`, `Secondlayer`, `Us or your connection`) and end with what
  it means for your data; the live tooltip has no title.
- Phones: a down pill drops the Bitcoin segment. Under 1280px the docs trail rides one row
  above the pill; toasts sit above it too.

### Nav
Wordmark + dropdown labels (16px/400, chevron 12px) + text links + button pair. Dropdowns open
instantly, close on `Esc` and outside-click, items 16px with 8px pad rows.

### Footer link column
Heading 16px ink 400 (not bold — column position does the work), links 16px `fog` hover ink.

### OG share cards
1200×630, Geist, Primaries, per-page cards from `apps/web/scripts/generate-og.tsx`
(`bun run og`). Same tokens as the site; an OG card is a page in miniature.
Blog posts and docs pages share one frame: title and lede left, the page's first
code block right. Docs cards land beside each page as `opengraph-image.png`; re-run
`bun run og` after adding a docs page or changing its H1, lede or first code block.

## 7. Registers

- **Brand register** (`app/(www)`, landing, docs shells): everything above.
- **Product register** (data tables): keeps its density and data-table DNA, adopts
  the new palette (paper/ink/alpha ramp) and the two-weight rule. Tables:
  12px Geist Mono rows, 10px caps headers at `ink/40` with 0.06em tracking, hairline `ink/8`
  dividers, hover wash `ink/2`. Density never leaks into brand; whitespace never leaks into
  tables.

## 8. Do's and Don'ts

### Do
- Use the color roles for what they mean: blue acts, yellow marks, red fails.
- Set muted text with `sub` or the ink alpha ramp.
- Use 4px for buttons, controls and inputs; 8px for cards, code figures, command. Full radius
  only for the non-button pills: announcement pill, hero link hover, "built with", `<Pick>` chips.
- Put real CLI output in every transcript (heights, commands, verify results). Honest copy only,
  no invented metrics, counts, or logos.
- Ship the scroll-opacity mechanism exactly: 0.2 to 1, 500ms, opacity only, reduced-motion safe.
- Keep hero headlines at most 2 lines, 50 characters, both lines ink.

### Don't
- **No new families.** Geist + Geist Mono, full stop. Caveat only for opt-in notation.
- **Blue never decorates data. Yellow never signals status. Red only for failures and reorgs.** Method pills are the one exception (see Verbs are not roles).
- **No gradients, bevels, glows, dot-grids**, no gradient text, no glassmorphism (the 12px
  header blur is the one sanctioned blur), no card grids of identical feature tiles, no
  hero-metric blocks.
- **No motion beyond the mechanism** — no fade-up-on-scroll for every element, no parallax, no
  bouncy hovers, no `transition: all`.
- **No borders heavier than 1px** (the 2px selected-tab underline is the one exception); no shadows on static surfaces (terminal and dropdowns may
  carry one soft shadow; nothing else).

## 9. Provenance

Shell structure was extracted from https://x.ai/build on 2026-08-14 via agent-browser
(sizing, tracking, weight discipline, spacing, motion). Palette, type and logo were replaced
by the founder-locked Primaries brand on 2026-10-12; the house stack is Geist + Geist Mono.
Structural facts (grid `1fr/1.3fr` gap 64, sticky `top: calc(50vh − 220px)`, fade
`opacity .2 → 1 @ 500ms cubic-bezier(0.4,0,0.2,1)`, header `64px + blur 12px @ 85% paper`)
are measured, not eyeballed. Reference captures: `design/reference/xai-build/`. The DNA is
structural; copy, content, and product voice remain Secondlayer's.
