# Visual Parity Harness & Dialect Linter

Hermetic acceptance gate for the HTML-to-Oxygen-dialect compiler (no WordPress instance required).

1. **`compare.cjs`** renders pairs of `source.html` and `compiled.html` in headless Chromium across responsive widths, computes pixel diffs, height deltas, and element-level layout/style diffs, and writes diff PNGs + `summary.json`.
2. **`dialect-lint.cjs`** statically verifies that compiled HTML+CSS only uses constructs accepted by Oxygen 6.2's first-party `html-to-page` importer.
3. **`selftest.cjs`** runs end-to-end self-checks against temporary pairs and crafted lint documents.

## Requirements

- Node.js (v20+; tested on v26) with `playwright` already installed in `node_modules/`.
- System Chromium at `/usr/bin/chromium` (override via `OHC_CHROMIUM=/path/to/chromium`).
- Zero extra npm dependencies (`png-util.cjs` handles PNG decode/encode with Node's built-in `zlib`).

## Usage

### Visual comparison (`compare.cjs`)

```bash
node tests/visual/compare.cjs \
  --pairs /path/to/pairs-dir \
  [--widths 1440,1024,768,390] \
  [--out /path/to/output-dir] \
  [--threshold 0.02] \
  [--only <name-substring>] \
  [--offline] \
  [--concurrency 4] \
  [--compiled-root "main#oxy-main"] \
  [--hide ".oxygen-built-with-badge,.oxy-skip-link"]
```

Each sub-directory under `--pairs` must contain `source.html` and either `compiled.html` or `compiled.url` (a text file containing a live URL to render with JavaScript disabled and HTTPS errors ignored).

- **Source page**: JavaScript enabled (`javaScriptEnabled: true`), network allowed by default (so `cdn.tailwindcss.com` and external assets run).
- **Compiled page**: JavaScript disabled (`javaScriptEnabled: false`) because compiled output must not rely on scripts. When `compiled.url` is present, self-signed TLS errors are ignored and the harness waits for network idle and fonts.
- **`--compiled-root <selector>`**: Scopes live-page comparison by hiding fixed-position elements outside the root, skipping unmatched wrapper elements (`main#oxy-main` and `div[data-ohc-import]`) so layout diff compares descendants of source `<body>` against descendants of the compiled content root, and using tag-name LCS alignment when element counts differ (e.g. Oxygen's `.oxy-svg-icon2` wrapper).
- **`--hide <selectors>`**: Comma-separated CSS selectors hidden on the compiled page (defaults to `.oxygen-built-with-badge,.oxy-skip-link` when `--compiled-root` is set).
- **`--offline`**: blocks all non-`file:`/`data:`/`about:` requests in both pages identically for deterministic offline runs.
- **Pass criteria**: `mismatchRatio <= threshold` (default `0.02`) **and** page height diff `<= 2%`.
- **Outputs**: `<out>/<case>/<width>-source.png`, `<width>-compiled.png`, `<width>-diff.png` (magenta mismatches over dimmed source), and `<out>/summary.json`. Exits non-zero on failure.

### Dialect linter (`dialect-lint.cjs`)

```bash
node tests/visual/dialect-lint.cjs <compiled.html> [...more] \
  [--breakpoints 1119,1023,767,479] \
  [--json]
```

Exits non-zero if any **error** rule is violated (warnings do not fail the exit code). Reports byte sizes of dialect CSS vs leftover CSS per file and totals.

### Self-test (`selftest.cjs`)

```bash
node tests/visual/selftest.cjs
```

## Dialect Rules

| # | Key | Severity | Rule |
|---|-----|----------|------|
| 1 | `inline-style` | Error | Any element with a `style` attribute. |
| 2 | `unsafe-script` | Error | Any `<script>` element, `on*` event handler attribute, or `javascript:` URL in `href`/`src`/`action`. |
| 3 | `external-stylesheet` | Error | Any `<link rel="stylesheet">` or CSS `@import`. |
| 4 | `invalid-media` | Error | Any `@media` whose condition is not exactly `(max-width: Npx)` for `N` in `--breakpoints` (optional `screen and ` / `only screen and ` prefix allowed), or any nested `@media`. |
| 5 | `forbidden-at-rule` | Error | Any `@supports`, `@font-face`, `@layer`, `@container`, or `@property` rule. |
| 6 | `duplicate-selector` | Error | Same selector text appearing in more than one rule within the same media context (`base` or same breakpoint). |
| 7 | `comma-selector` | Warning | Top-level comma-separated selector list (importer splits comma lists into unrelated global selectors). Commas inside `:is(...)` or `[attr="a,b"]` are ignored. |
| 8 | `non-class-selector` | Error | Any selector that does not start with `.` (`h1`, `body`, `*`, `#id`, `[attr]`, `::before`, etc.). Exception: `:root` containing **only** `--*` custom properties is allowed. |
| 9 | `uncompiled-tailwind-class` | Warning | `class` attribute tokens containing `:` or `[` (uncompiled Tailwind variants or arbitrary values). |

**Leftover exemption**: `<style data-ohc-leftover>` blocks are exempt from rules **4–8** (deliberate verbatim CSS for Oxygen's CSS Code element), while their UTF-8 byte size is reported per file. Rules 1–3 and 9 still apply.

## Limits & Notes

- Full-page screenshots are capped at **20,000 px** height.
- Per-pixel mismatch flags any RGBA channel differing by **> 24** over the union canvas (shorter image padded as mismatch).
- Layout signature diff tracks every non-`<svg>` element with a non-empty bounding box (`> 2 px` box delta or any difference in computed `color`, `background-color`, `font-size`, `font-weight`, `display`) and prints up to 15 offending elements per failing check.
- Stabilization CSS disables animations, transitions, caret blink, and smooth scroll via `page.evaluate()` (Playwright's `addStyleTag` hangs when `javaScriptEnabled: false`). Lazy images (`loading="lazy"`) are flipped to `eager` before settling.
- In identity runs (`compiled.html === source.html`), fixtures that rely on `<script>` for layout or Tailwind CDN will naturally differ because `compiled.html` runs with JavaScript disabled.
