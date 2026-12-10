---
name: oxygen-builder
description: Converts single-file HTML/CSS or Tailwind pages into native, editable Oxygen Builder 6.2+ WordPress pages using only Oxygen's WordPress Abilities REST API and Playwright verification. Use when asked to import, convert, rebuild, or verify an HTML mockup or landing page in Oxygen 6.2+ without installing any extra WordPress plugin.
---

# Oxygen Builder HTML-to-Page Skill

Convert reference HTML/CSS or Tailwind pages into editable Oxygen 6.2+ pages using only Oxygen's built-in WordPress Abilities REST API—no extra WordPress plugin and no HTML/CSS code blocks.

## Prerequisites & Install

- **WordPress 6.9+** + **Oxygen 6.2+** with **Settings → Agents & MCP** enabled.
- **Credentials via env vars or `--env-file` only** (`OXY_URL`, `OXY_USER`, `OXY_APP_PASSWORD`). Pass `--insecure` (or `OXY_INSECURE=1`) **only** for local/staging self-signed TLS; strict TLS is the default.
- **Node.js 18+ and Playwright**:
  ```bash
  npm i playwright && npx playwright install chromium
  # Or use a system Chromium binary (with playwright on NODE_PATH):
  export OXY_CHROMIUM=/usr/bin/chromium
  ```

## Workflow

All scripts live in `scripts/` inside this skill directory. Pick a unique `--prefix` ending with `-` for every page so no page's prefix is a prefix of another page's prefix (e.g. `hero-v1-`, `pricing-v1-`, never `lp-` alongside `lp-home-`) and so the target collection does not collide with existing site selectors/variables/keyframes (new builds refuse pre-existing collections containing foreign records unless `--force`).

### One-command convert → build → verify (`scripts/run.cjs`)

`run.cjs` publishes by default (`--status publish`) because `--status draft` creates a non-public page that cannot be verified (pass `--no-verify` while iterating in draft). It writes `fragment.html`, `report.json`, `build.json`, and all verification screenshots/diff images (`ref-*.png`, `live-*.png`, `diff-*.png`) into `<out>/verify/`. For multi-page batches, cache breakpoints in `<out>/breakpoints.json` or a caller-chosen private path (not a shared `/tmp/breakpoints.json`):

```bash
node scripts/oxy.cjs run oxygen/get-breakpoints '{}' --env-file /path/to/site.env [--insecure] > ./work/breakpoints.json
node scripts/run.cjs /path/to/reference.html \
  --prefix hero-v1- --title "Hero Landing" --status publish \
  --breakpoints ./work/breakpoints.json --out ./work/hero-v1 \
  --env-file /path/to/site.env [--insecure]
```

### Rebuild an existing page

`fragment.html` is the sole editable source of truth. Append CSS fixes via `--patch fixes.css`, or edit `./work/hero-v1/fragment.html` and add `--skip-convert`. Rebuilds import new content **before** deleting old root elements, refuse unmarked posts unless `--force`, apply `--status` via `oxygen/change-post-status`, and conservatively prune stale selectors/keyframes owned by this prefix:

```bash
node scripts/run.cjs /path/to/reference.html \
  --prefix hero-v1- --post-id 1234 \
  --out ./work/hero-v1 --patch ./work/hero-v1/fixes.css \
  --env-file /path/to/site.env [--insecure]
```

### Verify-only & step-by-step commands

```bash
# Read-only audit of any live Oxygen page against reference HTML:
node scripts/verify.cjs /path/to/reference.html https://example.com/hero-landing/ [--report ./work/hero-v1/report.json] [--insecure] [--out ./work/hero-v1/verify]
# Manual stage-by-stage equivalents:
node scripts/convert.cjs /path/to/reference.html --prefix hero-v1- --breakpoints ./work/breakpoints.json --out ./work/hero-v1 [--insecure]
node scripts/build.cjs ./work/hero-v1 --title "Hero Landing" --status publish --out ./work/hero-v1/build.json --env-file /path/to/site.env [--insecure]
```

### Cleanup

Trashing a post leaves its global selectors, keyframes, and variables behind. Preview matched names with `--dry-run`, then delete by `build.json` manifest (live records verified against prefix/collection before deletion) or marked `--post-id`. `--collection <name>` always requires `--prefix <pfx>` (no unscoped wipe); prefix-only fallback requires `--force-prefix`:

```bash
node scripts/cleanup.cjs --manifest ./work/hero-v1/build.json --dry-run --env-file /path/to/site.env [--insecure]
node scripts/cleanup.cjs --manifest ./work/hero-v1/build.json --env-file /path/to/site.env [--insecure]
# Without local files (reads marker & collection from the post tree):
node scripts/cleanup.cjs --post-id 1234 --env-file /path/to/site.env [--insecure]
```

## Exit Codes & Verdict Meaning

- **Exit codes (`run.cjs`, `verify.cjs`)**: `0` = `pass` (or `built` with `--no-verify`); `1` = `fail`; `2` = `inconclusive` (HTTP ≥ 400, empty root, or non-public `--status draft` URL); `3` = error (bad flags, missing Playwright, API/runtime crash, partial rebuild delete failure, or failed fresh-post import; JSON preserves `post_id` and recovery details).
- **Pass/fail rules**: default gate widths (`1440, 1100, 900, 600, 390` + `--extra-widths`) decide `pass`/`fail` on default pixel/height thresholds (`<= 2.0%`), overflow, `blockers` (text/extra text, images/extra image/alt/visibility, links/image links/host diffs), and `style_findings`. Check `summary.first_failure` (for pixel mismatches it names width, top differing vertical band, and diff PNG path).
- **Breakpoint-remap warnings**: do **nothing by default**; a remap warning only matters if the design must match inside the listed px range. Registering custom breakpoints changes the site globally and requires the site owner's consent.

## Limits & Automatic Quirk Handling

- **Static markup & active-content defence**: `<button>` maps to TextLink/ContainerLink without click handlers; `<form>` inputs are plain HTML (not wired to Oxygen Form Builder). Known active-content vectors (`<script>`, `on*`, unsafe URL schemes, SMIL `href`/`on*` animations, `<iframe>`/`<object>`/`<embed>`/`<portal>`/`<template>`, `<base>`, `<meta http-equiv>`, body `<link>`, CSS `@import`, raw `<` in CSS) are removed and reported in `removed_active_content` (external `<form action>` targets are flagged). This is defence in depth for trusted input, **not** a sanitiser for hostile HTML; Oxygen's `html-to-page` itself does not sanitise for admin users.
- **Breakpoints**: Oxygen imports only `@media` queries matching its registered `max-width` set verbatim; mobile-first `min-width` CSS (e.g. Tailwind) maps to desktop base plus `max-width` overrides.
- **Local assets & edits**: relative asset paths (`img/hero.png`) trigger per-asset warnings—host them at absolute `https://` URLs or inline small SVG/PNG assets as data URIs. Targeted `oxygen/edit-post` edits are overwritten by the next rebuild from `fragment.html`; persist fixes in `fragment.html` or `--patch`.
- **Importer quirks**: `convert.cjs` automatically handles Oxygen 6.2 CSS/DOM quirks (trivial `calc()`, standalone `border-color`, `grid-*: auto`, reset keywords, font stack promotion, UA defaults, `display:none` layout props, cascade order, `rem` scaling, inline `<svg>` sizing, prefixed `@keyframes`, optical sizing). See [references/quirks.md](references/quirks.md) when writing manual `--patch` CSS.

## Never Do

- **Never** print, commit, or paste `OXY_APP_PASSWORD` or login URLs in chat, logs, or files.
- **Never** re-run raw `oxygen/html-to-page` on an existing page without rebuilding via `build.cjs`/`run.cjs` (`html-to-page` only appends).
- **Never** dump pages into `HtmlCode`/`CssCode` blocks or invent `@media` queries absent from `oxygen/get-breakpoints`.
- **Never** call `oxygen/insert-stylesheet` with a partial rule (it replaces the whole breakpoint rule—read it first with `include_properties: true`).
- **Never** leave `<img src="">` empty (triggers Oxygen's grey placeholder SVG) or strip `data:image/svg+xml` from `<img>`.
- **Never** reuse a prefix that is a prefix of another page's prefix or collides with an existing site collection.

## References

- [references/quirks.md](references/quirks.md) — Automatic Oxygen 6.2 CSS/HTML workarounds and manual `--patch` patterns.
- [references/abilities.md](references/abilities.md) — Key `oxygen/*` abilities, stored selector formats, inputs, and gotchas.
- [references/verification.md](references/verification.md) — Verifier checks, `breakpoint_shift` rules, compact format, and blind spots.
- [references/troubleshooting.md](references/troubleshooting.md) — Auth/TLS, Modern Normalize, font drift, local assets, scroll-reveal fixes.
