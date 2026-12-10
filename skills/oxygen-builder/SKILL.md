---
name: oxygen-builder
description: Converts single-file HTML/CSS or Tailwind pages into native, editable Oxygen Builder 6.2+ WordPress pages using only Oxygen's WordPress Abilities REST API and Playwright verification. Use when asked to import, convert, rebuild, or verify an HTML mockup or landing page in Oxygen 6.2+ without installing any extra WordPress plugin.
---

# Oxygen Builder HTML-to-Page Skill

Convert reference HTML/CSS or Tailwind pages into editable Oxygen 6.2+ pages using only Oxygen's built-in WordPress Abilities REST API—no extra WordPress plugin and no HTML/CSS code blocks.

## Prerequisites & Install

- **WordPress 6.9+** + **Oxygen 6.2+** with **Settings → Agents & MCP** enabled. Check `modern_normalize_enabled` via `oxygen/site-info`; ask the site owner before enabling it on a site with existing pages.
- **Credentials via env vars or `--env-file` only** (`OXY_URL`, `OXY_USER`, `OXY_APP_PASSWORD`). Pass `--insecure` (or `OXY_INSECURE=1`) **only** for local/staging self-signed TLS; strict TLS is the default.
- **Node.js 18+ and Playwright**:
  ```bash
  npm i playwright && npx playwright install chromium
  # Or use a system Chromium binary (with playwright on NODE_PATH):
  export OXY_CHROMIUM=/usr/bin/chromium
  ```

## Workflow

All scripts live in `scripts/` inside this skill directory. Pick a unique `--prefix` ending with `-` for every page so no page's prefix is a prefix of another page's prefix (e.g. `hero-v1-`, `pricing-v1-`, never `lp-` alongside `lp-home-`), because Oxygen's selector and variable stores are site-wide.

### One-command convert → build → verify (`scripts/run.cjs`)

Cache registered breakpoints once across multi-page batches to save an API call per page:

```bash
node scripts/oxy.cjs run oxygen/get-breakpoints '{}' --env-file /path/to/site.env [--insecure] > /tmp/breakpoints.json
node scripts/run.cjs /path/to/reference.html \
  --prefix hero-v1- --title "Hero Landing" \
  --breakpoints /tmp/breakpoints.json --out /tmp/hero-v1 \
  --env-file /path/to/site.env [--insecure]
```

### Rebuild an existing page

`fragment.html` is the sole editable source of truth. Append CSS fixes via `--patch fixes.css`, or edit `/tmp/hero-v1/fragment.html` and add `--skip-convert`. Rebuilds import new content **before** deleting old root elements, refuse posts without the skill's root marker unless `--force` is passed, and prune stale selectors only within this page's collection/manifest:

```bash
node scripts/run.cjs /path/to/reference.html \
  --prefix hero-v1- --post-id 1234 \
  --out /tmp/hero-v1 --patch /tmp/hero-v1/fixes.css \
  --env-file /path/to/site.env [--insecure]
```

### Verify-only & step-by-step commands

```bash
# Read-only audit of any live Oxygen page against reference HTML:
node scripts/verify.cjs /path/to/reference.html https://example.com/hero-landing/ [--report /tmp/hero-v1/report.json] [--insecure] [--out /tmp/verify]
# Manual stage-by-stage equivalents:
node scripts/convert.cjs /path/to/reference.html --prefix hero-v1- --breakpoints /tmp/breakpoints.json --out /tmp/hero-v1 [--insecure]
node scripts/build.cjs /tmp/hero-v1 --title "Hero Landing" --out /tmp/hero-v1/build.json --env-file /path/to/site.env [--insecure]
```

### Cleanup

Trashing a post leaves its global selectors and variables behind. Preview matched names first with `--dry-run`, then delete by `build.json` manifest or marked `--post-id` (prefix-only fallback requires `--force-prefix` and refuses colliding prefix families):

```bash
node scripts/cleanup.cjs --manifest /tmp/hero-v1/build.json --dry-run --env-file /path/to/site.env [--insecure]
node scripts/cleanup.cjs --manifest /tmp/hero-v1/build.json --env-file /path/to/site.env [--insecure]
# Without local files (reads marker & collection from the post tree):
node scripts/cleanup.cjs --post-id 1234 --env-file /path/to/site.env [--insecure]
```

## Exit Codes & Verdict Meaning

- **Exit codes (`run.cjs`, `verify.cjs`)**: `0` = `pass` (or `built` with `--no-verify`); `1` = `fail`; `2` = `inconclusive` (HTTP ≥ 400, empty root, or non-public `--status draft` URL); `3` = error (bad flags, missing Playwright, API/runtime crash; `run.cjs` still prints JSON with `post_id`/`url` if the build already succeeded).
- **Pass/fail rules**: gate widths (`1440, 1100, 900, 600, 390` + `--extra-widths`) decide `pass`/`fail` on pixel/height thresholds (`<= 2.0%`), overflow, `blockers` (text/extra text/href/image/alt/visibility), and `style_findings`. A page with `gate_widths_passed: 5/5` still fails if `blockers > 0` or `style_findings > 0`—check `summary.first_failure`.
- **Breakpoint shifts**: `verify.cjs` probes convert remaps and the reference's own `@media` boundaries. `≤1px` shifts and clean probes are `info`; larger shifts are `warn` (`summary.warnings`) and do **not** fail a gate-passing page.

## Limits & Automatic Quirk Handling

- **Static markup limits**: `<button>` maps to TextLink/ContainerLink without click handlers; `<form>` inputs are plain HTML (not wired to Oxygen Form Builder); `<script>`, `on*`, `javascript:`/`vbscript:`/unsafe `data:` URLs, `<iframe>`/`<object>`/`<embed>`/`<template>`, `<base>`, and `<meta http-equiv>` are stripped and listed in `removed_active_content` (external `<form action>` targets are flagged, not silently dropped).
- **Breakpoints**: Oxygen only imports `@media` queries matching its registered `max-width` set verbatim. Mobile-first `min-width` CSS (e.g. Tailwind) is converted to desktop base styles plus `max-width` overrides, which shifts transitions between reference and Oxygen widths unless custom breakpoints are registered.
- **Local assets & edits**: relative asset paths (`img/hero.png`) trigger per-asset warnings—host them at absolute `https://` URLs or inline small SVG/PNG assets as data URIs. Targeted `oxygen/edit-post` edits are overwritten by the next rebuild from `fragment.html`; persist fixes in `fragment.html` or `--patch`.
- **Importer quirks**: `convert.cjs` automatically handles Oxygen 6.2 CSS/DOM quirks (trivial `calc()`, standalone `border-color`, `grid-*: auto`, reset keywords, font stack promotion, UA defaults, `display:none` layout props, cascade order, `rem` scaling, inline `<svg>` sizing, optical sizing). See [references/quirks.md](references/quirks.md) when writing manual `--patch` CSS.

## Never Do

- **Never** print, commit, or paste `OXY_APP_PASSWORD` or login URLs in chat, logs, or files.
- **Never** re-run raw `oxygen/html-to-page` on an existing page without rebuilding via `build.cjs`/`run.cjs` (`html-to-page` only appends).
- **Never** dump pages into `HtmlCode`/`CssCode` blocks or invent `@media` queries absent from `oxygen/get-breakpoints`.
- **Never** call `oxygen/insert-stylesheet` with a partial rule (it replaces the whole breakpoint rule—read it first with `include_properties: true`).
- **Never** leave `<img src="">` empty (triggers Oxygen's grey placeholder SVG) or strip `data:image/svg+xml` from `<img>`.
- **Never** reuse a prefix that is a prefix of another page's prefix.

## References

- [references/quirks.md](references/quirks.md) — Automatic Oxygen 6.2 CSS/HTML workarounds and manual `--patch` patterns.
- [references/abilities.md](references/abilities.md) — Key `oxygen/*` abilities, inputs, and gotchas.
- [references/verification.md](references/verification.md) — Verifier checks, `breakpoint_shift` rules, compact format, and blind spots.
- [references/troubleshooting.md](references/troubleshooting.md) — Auth/TLS, Modern Normalize, font drift, local assets, scroll-reveal fixes.
