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
  - `OXY_URL` (e.g. `https://example.com`), `OXY_USER`, `OXY_APP_PASSWORD`
  - Optional: `OXY_INSECURE=1` or `--insecure` ONLY for local/staging self-signed TLS certificates (strict TLS is the default; supported by every script below).
- **Node.js 18+** and **Playwright** (`playwright` resolvable from `NODE_PATH` or `node_modules`). Set `OXY_CHROMIUM=/path/to/chromium` if not using Playwright's bundled Chromium.

## Workflow

All scripts live in `scripts/` inside this skill directory. Choose a unique `--prefix` per page (e.g. `lp-home-`) because Oxygen's CSS selector and variable stores are site-wide.

### Fast path: one-command convert → build → verify (`scripts/run.cjs`)

Fetches registered breakpoints automatically (or reuses `--breakpoints`), converts the reference, builds/publishes the page, verifies it (including any remapped breakpoint probe widths), and prints one compact JSON result containing `verdict`, `post_id`, `url`, `summary`, `widths`, `findings`, `breakpoint_remaps`, `non_native_notes`, and `build_warnings`:

```bash
node scripts/run.cjs /path/to/reference.html \
  --prefix lp-home- --title "Landing Page" \
  --out /tmp/lp-home --env-file /path/to/site.env [--insecure]
```

Rebuild and re-verify an existing page after editing CSS (pass `--patch fixes.css` to append CSS after conversion, or edit `/tmp/lp-home/fragment.html` and add `--skip-convert`):

```bash
node scripts/run.cjs /path/to/reference.html \
  --prefix lp-home- --post-id 1234 \
  --out /tmp/lp-home --patch /tmp/lp-home/fixes.css \
  --env-file /path/to/site.env [--insecure]
```

### Step-by-step commands (when running stages separately)

1. **Inspect site info and breakpoints** (Oxygen drops any `@media` query not matching a registered breakpoint verbatim):
   ```bash
   node scripts/oxy.cjs run oxygen/site-info '{}' --env-file /path/to/site.env [--insecure]
   node scripts/oxy.cjs run oxygen/get-breakpoints '{}' --env-file /path/to/site.env [--insecure] > /tmp/breakpoints.json
   ```
2. **Convert reference HTML** (writes `fragment.html`, `report.json`, and convenience `payload.json`; warns on stderr for any remapped `@media` breakpoints):
   ```bash
   node scripts/convert.cjs /path/to/reference.html \
     --prefix lp-home- --breakpoints /tmp/breakpoints.json --out /tmp/lp-home [--insecure]
   ```
3. **Build or rebuild the page** (`fragment.html` is the **single editable source of truth**—`build.cjs` always derives the upload payload from `fragment.html` and ignores any stale `payload.json.html`; pass `--patch <file.css>` to append extra CSS at build time):
   ```bash
   node scripts/build.cjs /tmp/lp-home --title "Landing Page" \
     --env-file /path/to/site.env [--insecure] [--patch fixes.css] --out /tmp/lp-home/build.json
   # Rebuild existing page (deletes old root children and prunes stale prefixed selectors):
   node scripts/build.cjs /tmp/lp-home --post-id 1234 \
     --env-file /path/to/site.env [--insecure] [--patch fixes.css] --out /tmp/lp-home/build.json
   ```
   `build.json` returns `post_id`, `url` (the published page URL), `status`, `warnings` (Oxygen API importer warnings), `non_native_notes` (static conversion limitations), and `breakpoint_remaps`.
4. **Verify live page against reference** (5 standard widths `1440,1100,900,600,390`; pass `--report /tmp/lp-home/report.json` to auto-probe remapped breakpoint ranges, `--extra-widths` for custom widths, `--full` for un-truncated JSON, `--out <dir>` for diff PNGs):
   ```bash
   node scripts/verify.cjs /path/to/reference.html https://example.com/landing-page/ \
     --report /tmp/lp-home/report.json [--insecure] [--out /tmp/lp-home/verify]
   ```
5. **Iterate until verification passes**:
   - **Single element fix** (typo, `href`, image URL): use `node_id` from the finding with `oxygen/edit-post`.
   - **CSS/HTML fix**: add rules in `--patch fixes.css` or edit `fragment.html`, then rebuild with `--post-id <id>` and re-verify.
   - **Report `non_native_notes` and `breakpoint_remaps`** from the final result honestly in your handoff (`<button>` mapped to TextLink/ContainerLink without click handler, plain `<form>` inputs, stripped `<script>`s). Note that `build.json`'s `warnings` reflects Oxygen API warnings only, while `non_native_notes` tracks all static conversion limitations.

## Oxygen Importer Quirks

`scripts/convert.cjs` applies these automatically. See [references/quirks.md](references/quirks.md) for examples.

| Symptom | Cause | Workaround |
| --- | --- | --- |
| Border disappears | `border-width: calc(1px)` drops width, style, and colour | Simplify trivial `calc(...)` lengths to plain values (`1px`) |
| Border colour lost on hover/utility | Standalone `border-color` without width+style is dropped | Restate full per-side shorthand (`border-top: 1px solid ...`) |
| Mobile grid item stays spanned | `grid-column: auto` only resets `grid-column-start` | Rewrite to `grid-column: auto / auto` (`grid-row`/`grid-area` too) |
| Desktop override bleeds into mobile | `initial` / `unset` / `revert` are dropped by typed controls | Emit concrete reset values (`static`, `auto`, `0px`, tag `display`) |
| Wrong font or unwanted Google Font | Oxygen keeps only the FIRST family and auto-loads Google Fonts | Promote only loaded webfonts; resolve system/emoji stacks to safe generics (`system-ui`, `sans-serif`, `serif`, `monospace`) |
| Crushed headings, flat buttons, lost UA spacing | Built-in `h1–h6 { line-height: 1.2 }` + Modern Normalize `* { margin: 0; padding: 0 }` | Restate heading `line-height`, `list-style-type: none`, and un-authored UA padding/border/bg/font on `<button>`, form controls, table cells, `<hr>`, lists |
| Mobile flex/grid button unaligned | Layout props in the same rule as `display: none` are stripped | Move flex/grid layout props to the breakpoint where shown |
| Breakpoint rule overridden by base class | Oxygen emits each class's `@media` right after that class at `(0,1,0)` | Detect cascade inversions and append a late `.<prefix>fix-N` class |
| Responsive styles dropped or shifted | Non-verbatim `@media` queries are dropped | Map rules onto verbatim `oxygen/get-breakpoints` queries and report `breakpoint_remaps` |
| Heading line-wrap / width drift on webfonts | Oxygen serves variable Google Fonts with auto optical sizing | Set `font-optical-sizing: none` on page root (pin `opsz` where static cut differs, e.g. Newsreader `16`) |
| Whole page scaled wrong | Root `html` `font-size` cannot be set per page | Convert `rem` values to `px` when reference root `font-size != 16px` |
| Inline `<svg>` shrinks to 16px | Oxygen wraps `<svg>` in a `1em` `div.oxy-svg-icon2` | Add explicit `width`/`height` class from SVG attributes or rendered box |
| Grey 540×540 placeholder tile | Empty/missing `<img src>` triggers Oxygen's placeholder (`M0 0h140v140H0z`) | Never leave `<img>` without `src`; pass `data:image/svg+xml` through untouched |
| Selector leak / cross-page collision | Selectors and CSS variables live in one site-wide store | Prefix every class and `:root` variable per page; delete explicitly on cleanup |
| Bloated raw custom CSS | Shorthands like `font: inherit` or `background: none` fall back to `custom_css` | Expand to native longhands; keep unavoidable raw props minimal |

## Verification Loop & Pass Thresholds

`scripts/verify.cjs` returns `verdict: "pass" | "fail" | "inconclusive"` (exit codes `0`, `1`, `2`):

- **Visual & height parity**: `<= 2.0%` pixel mismatch AND `<= 2.0%` height difference at all verified widths (`1440, 1100, 900, 600, 390` plus any `--extra-widths`).
- **Zero blocker findings**: no missing/unloaded/swapped/placeholder images, no altered/missing text, no changed/broken `href` or dead `#anchor`, no introduced horizontal overflow, no visibility flip.
- **Zero verified style regressions**: matched elements match on colour, background, effective rendered font, font size/weight, alignment, borders, padding, and grid column count.
- **Shifted breakpoints (`breakpoint_shift`)**: when `--report` is passed and `convert.cjs` remapped a `@media` query onto Oxygen's nearest registered breakpoint, `verify.cjs` probes inside each affected width range and surfaces differences as a distinct `breakpoint_shift` finding class. These are **expected** when the reference uses breakpoints Oxygen does not have—either accept the shifted transition width, or ask the site owner to register a custom breakpoint in Oxygen.

Full details and blind spots: [references/verification.md](references/verification.md).

## Cleanup

Deleting or trashing a page does **not** remove its global selectors or CSS variables. Use `scripts/cleanup.cjs` (refuses an empty or `<2`-char `--prefix`):

```bash
node scripts/cleanup.cjs --prefix lp-home- --post-id 1234 --env-file /path/to/site.env [--insecure]
```

Use `--dry-run` first to preview matched posts, selectors, and variables. After cleanup, `remaining_selectors` and `remaining_variables` in stdout must both be `0`.

## What NOT to do

- **Never** print, commit, or paste `OXY_APP_PASSWORD` or login URLs in chat, logs, or files.
- **Never** re-run `oxygen/html-to-page` on an existing page without deleting its old root elements first—`html-to-page` only appends.
- **Never** dump the page into an `HtmlCode` / `CssCode` block or inline `<style>` code block; keep elements native and editable.
- **Never** call `oxygen/insert-stylesheet` with a partial rule for an existing selector—it replaces the entire breakpoint rule. Read it back first with `oxygen/get-css-selectors` (`include_properties: true`).
- **Never** invent `@media` queries not returned by `oxygen/get-breakpoints`.
- **Never** leave an `<img>` with an empty or missing `src`, and never strip `data:image/svg+xml` from `<img>` tags.
- **Never** omit a unique per-page `--prefix` or run cleanup with a broad prefix shared by other pages.

## Reference Documentation

- [references/quirks.md](references/quirks.md) — Before/after CSS and HTML examples for every Oxygen 6.2 importer quirk.
- [references/abilities.md](references/abilities.md) — Key `oxygen/*` abilities, REST HTTP methods, schemas, and gotchas.
- [references/verification.md](references/verification.md) — Verifier checks, effective font comparison, `breakpoint_shift`, and blind spots.
- [references/troubleshooting.md](references/troubleshooting.md) — Fixing auth/TLS errors, webfont & system-stack drift, scroll-reveal animations, and stale selectors.
