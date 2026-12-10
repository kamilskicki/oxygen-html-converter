---
name: oxygen-builder
description: Converts single-file HTML/CSS or Tailwind pages into native, editable Oxygen Builder 6.2+ WordPress pages using only Oxygen's WordPress Abilities REST API and Playwright verification. Use when asked to import, convert, rebuild, or verify an HTML mockup or landing page in Oxygen 6.2+ without installing any extra WordPress plugin.
---

# Oxygen Builder HTML-to-Page Skill

Build native, editable Oxygen 6.2+ pages from reference HTML (authored CSS or Tailwind Play CDN) using only Oxygen's built-in WordPress Abilities REST API—no extra WordPress plugin, no code blocks, and minimal raw custom CSS.

## When to use

- Turning an approved single-file HTML/CSS or Tailwind mockup (local file or URL) into a native Oxygen 6.2+ page made of editable Container, Heading, Text, Image, TextLink, and SVG Icon elements.
- Iterating on visual/responsive parity against a reference HTML design across desktop, tablet, and mobile viewports.
- Auditing an existing live Oxygen page against a reference HTML design (`scripts/verify.cjs`, read-only).
- Cleaning up test or staging Oxygen pages together with their global CSS selectors and variables (`scripts/cleanup.cjs`).

Do not use this skill to wire live WordPress dynamic templates, WooCommerce loops, or Oxygen Form Builder submissions directly from static HTML—use `oxygen/get-instructions` and `oxygen/edit-post` after importing the static layout.

## Prerequisites

- **WordPress 6.9+** with the Abilities REST API (`/wp-json/wp-abilities/v1/abilities`) and **Oxygen 6.2+** with **Settings → Agents & MCP** enabled.
- **Modern Normalize**: check `modern_normalize_enabled` in `oxygen/site-info`. Enabling it (`oxygen/set-settings`) is recommended for new sites; ask the site owner before toggling it on a site with existing pages.
- **Credentials via environment or `--env-file` only**—never paste passwords into chat, shell history, or git:
  - `OXY_URL` (e.g. `https://example.com`)
  - `OXY_USER` (WordPress username with Oxygen edit permissions)
  - `OXY_APP_PASSWORD` (WordPress Application Password)
  - Optional: `OXY_INSECURE=1` or `--insecure` ONLY for local/staging self-signed TLS certificates (strict TLS is the default).
- **Node.js 18+** and **Playwright** (`playwright` resolvable from `NODE_PATH` or `node_modules`). Set `OXY_CHROMIUM=/path/to/chromium` if not using Playwright's bundled Chromium.

## Workflow

All scripts live in `scripts/` inside this skill directory and are self-contained.

### 1. Inspect site info and registered breakpoints

Fetch the site's exact breakpoint queries first. Oxygen silently drops any `@media` block whose query does not match a registered breakpoint verbatim.

```bash
node scripts/oxy.cjs run oxygen/site-info '{}' --env-file /path/to/site.env
node scripts/oxy.cjs run oxygen/get-breakpoints '{}' --env-file /path/to/site.env > /tmp/breakpoints.json
```

### 2. Convert reference HTML to an Oxygen fragment

Choose a unique class/variable prefix per page (e.g. `lp-home-`) because Oxygen's CSS selector and variable stores are site-wide.

```bash
node scripts/convert.cjs /path/to/reference.html \
  --prefix lp-home- \
  --breakpoints /tmp/breakpoints.json \
  --out /tmp/lp-home
```

Outputs in `/tmp/lp-home/`:
- `fragment.html` — `<style>` + prefixed semantic HTML ready for `oxygen/html-to-page`.
- `payload.json` — `{ html, collection, variables_collection }` payload wrapper.
- `report.json` — mode (`preserve` or `merged`), stats, applied quirk workarounds, dropped rules, and non-native notes (`<button>`, `<form>`, stripped `<script>`s, empty-src `<img>` warnings).

Review `report.json` before uploading—especially `non_native_notes` and `dropped_media`.

### 3. Build and publish the Oxygen page

Creates a draft page, imports `fragment.html` via `oxygen/html-to-page`, and publishes it:

```bash
node scripts/build.cjs /tmp/lp-home \
  --title "Landing Page" \
  --env-file /path/to/site.env \
  --out /tmp/lp-home/build.json
```

To rebuild an existing page after editing the reference or CSS without duplicating sections (also prunes stale prefixed selectors):

```bash
node scripts/build.cjs /tmp/lp-home \
  --post-id 1234 \
  --env-file /path/to/site.env
```

Check `warnings` in the JSON output on every build.

### 4. Verify live page against the reference

Runs headless Chromium across 5 widths (`1440,1100,900,600,390`), disables animations/transitions, waits for fonts and image decode, and returns a compact JSON verdict (`<= 2 KB` by default; pass `--full` for complete details, `--out <dir>` for diff PNGs):

```bash
node scripts/verify.cjs /path/to/reference.html https://example.com/landing-page/
```

Add `--insecure` only for self-signed staging certificates.

### 5. Iterate until verification passes

- **Small targeted fix** (text typo, wrong `href`, image URL, single property): locate `node_id` in the verifier finding and patch it directly with `oxygen/edit-post` (or read back the full class via `oxygen/get-css-selectors` with `include_properties: true` before re-importing via `oxygen/insert-stylesheet`).
- **Structural or CSS rule fix**: adjust the source or fragment and re-run `scripts/build.cjs --post-id <id>`, then re-run `scripts/verify.cjs`.
- **Report non-native limitations** honestly in your final handoff (`<button>` converted to TextLink without `href`, `<form>` rendered as plain inputs without submission wiring, stripped `<script>` behaviors).

## Oxygen Importer Quirks

`scripts/convert.cjs` applies these workarounds automatically. See [references/quirks.md](references/quirks.md) for minimal before/after examples.

| Symptom | Cause | Workaround |
| --- | --- | --- |
| Border disappears completely | `border-width: calc(1px)` makes Oxygen drop width, style, and colour | Simplify trivial `calc(...)` lengths to plain values (`1px`) |
| Border colour lost on hover or utility | Standalone `border-color` / `border-*-color` without width+style is dropped | Restate full per-side shorthand (`border-top: 1px solid ...`) |
| Mobile grid item stays wide/spanned | `grid-column: auto` only resets `grid-column-start` | Rewrite to `grid-column: auto / auto` (same for `grid-row`/`grid-area`) |
| Desktop override bleeds into mobile | `initial` / `unset` / `revert` keywords are dropped by typed controls | Emit concrete reset values (`static`, `auto`, `0px`, tag `display`) |
| Wrong fallback font or missing webfont | Oxygen keeps only the FIRST family in `font-family` | Put the real webfont first; skip leading `ui-*`/OS aliases; never cut to `system-ui` |
| Crushed headings or stray list bullets | Built-in `h1–h6 { line-height: 1.2 }` and Modern Normalize defaults | Explicitly emit heading `line-height` and any relied-on UA defaults / `list-style-type: none` |
| Mobile flex/grid button unaligned | Layout props in the same rule as `display: none` are stripped | Move flex/grid layout props to the breakpoint where the element is shown |
| Breakpoint rule overridden by base class | Oxygen emits each class's `@media` right after that class at `(0,1,0)` | Detect cascade inversions and append a late `.<prefix>fix-N` class |
| Responsive styles missing entirely | Non-verbatim `@media` queries are silently dropped | Map rules onto exact `mediaQuery` strings from `oxygen/get-breakpoints` |
| Heading line-wrap / width drift on webfonts | Oxygen serves variable Google Fonts with auto optical sizing | Set `font-optical-sizing: none` on page root (pin `opsz` where static cut differs, e.g. Newsreader `16`) |
| Whole page scaled wrong | Root `html` `font-size` cannot be set per page | Convert `rem` values to `px` when reference root `font-size != 16px` |
| Inline `<svg>` shrinks to 16px | Oxygen wraps `<svg>` in a `1em` `div.oxy-svg-icon2` | Add explicit `width`/`height` class from SVG attributes or rendered box |
| Grey 540×540 placeholder tile | Empty or missing `<img src>` triggers Oxygen's placeholder (`M0 0h140v140H0z`) | Never leave `<img>` without `src`; pass `data:image/svg+xml` `<img>` through untouched |
| Selector leak / cross-page collision | Selectors and CSS variables live in one site-wide store | Prefix every class and `:root` variable per page; delete them explicitly on cleanup |
| Bloated raw custom CSS | Shorthands like `font: inherit` or `background: none` fall back to `custom_css` | Expand to native longhands; keep unavoidable raw props (`backdrop-filter`, `font-variation-settings`) minimal |

## Verification Loop & Pass Thresholds

`scripts/verify.cjs` returns `verdict: "pass" | "fail" | "inconclusive"` (exit codes `0`, `1`, `2`):

- **Visual & height parity**: `<= 2.0%` pixel mismatch AND `<= 2.0%` height difference at all 5 widths (`1440`, `1100`, `900`, `600`, `390`).
- **Zero blocker findings**: no missing/unloaded/swapped/placeholder images, no altered/missing text, no changed/broken `href` or dead `#anchor`, no introduced horizontal overflow, no visibility flip.
- **Zero verified style regressions**: matched text/control elements match on colour, background, font family/size/weight, alignment, borders, padding, and grid column count.

Full details and blind spots: [references/verification.md](references/verification.md).

## Cleanup

Deleting or trashing a page does **not** remove its global selectors or CSS variables. Use `scripts/cleanup.cjs` (refuses an empty or `<2`-char `--prefix`):

```bash
node scripts/cleanup.cjs \
  --prefix lp-home- \
  --post-id 1234 \
  --env-file /path/to/site.env
```

Use `--dry-run` first to preview matched posts, selectors, and variables. After cleanup, `remaining_selectors` and `remaining_variables` in stdout must both be `0`.

## What NOT to do

- **Never** print, commit, or paste `OXY_APP_PASSWORD` or login URLs in chat, logs, or files.
- **Never** re-run `oxygen/html-to-page` on an existing page without deleting its old root elements first—`html-to-page` only appends.
- **Never** dump the page into an `HtmlCode` / `CssCode` block or inline `<style>` code block; keep elements native and editable.
- **Never** call `oxygen/insert-stylesheet` with a partial rule for an existing selector—it replaces the entire breakpoint rule, dropping omitted properties. Read back the selector first with `oxygen/get-css-selectors` (`include_properties: true`).
- **Never** invent `@media` queries not returned by `oxygen/get-breakpoints`.
- **Never** leave an `<img>` with an empty or missing `src`, and never strip `data:image/svg+xml` from `<img>` tags.
- **Never** omit a unique per-page `--prefix` or run cleanup with a broad prefix shared by other pages.

## Reference Documentation

- [references/quirks.md](references/quirks.md) — Before/after CSS and HTML examples for every Oxygen 6.2 importer quirk.
- [references/abilities.md](references/abilities.md) — Key `oxygen/*` abilities, REST HTTP methods, schemas, and gotchas.
- [references/verification.md](references/verification.md) — Verifier checks, compact JSON schema, Oxygen node-ID mapping, and blind spots.
- [references/troubleshooting.md](references/troubleshooting.md) — Fixing auth/TLS errors, font drift, scroll-reveal animations, and stale selectors.
