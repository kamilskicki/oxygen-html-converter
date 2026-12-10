# HTML-to-Oxygen Build Benchmark Kit (`bench/`)

Minimal benchmark kit for evaluating build arms (converting unseen HTML pages into published, editable Oxygen 6.2+ pages) and archiving past parity benchmark results.

## Directory Layout

- `bench/holdout/` — 12 unseen single-file marketing pages (`pages/*.html`, 6 Tailwind Play CDN + 6 authored CSS) and manifest `index.json`. **Evaluation set only—do not tune converters or verifiers against these pages.**
- `bench/oxy.cjs` — Thin wrapper around [skills/oxygen-builder/scripts/oxy.cjs](../skills/oxygen-builder/scripts/oxy.cjs) that defaults to `~/.config/parity-bench/oxytest.env` and `--insecure` for the local self-signed staging site.
- `bench/score-build.cjs` — Neutral build-arm scorer measuring 5-width visual + height parity (`1440, 1100, 900, 600, 390`) and Oxygen editability metrics via `bench/oxy.cjs`.
- `bench/holdout2/` — 4 further pages written after the skill's converter existed, used as a cleaner test.
- `bench/results/` — Archived benchmark runs: `2026-12-10/RESULTS.md` (naked agents vs compiler vs harness) and `2026-12-10-skill/RESULTS.md` (agent skill vs naked agents).

---

## 1. Oxygen Abilities CLI (`bench/oxy.cjs`)

Delegates directly to `skills/oxygen-builder/scripts/oxy.cjs`. For general use outside the benchmark harness, call `skills/oxygen-builder/scripts/oxy.cjs` with an explicit `--env-file` (strict TLS is enabled there by default).

```bash
# List available oxygen/* abilities
node bench/oxy.cjs list

# Inspect an ability's JSON schema
node bench/oxy.cjs schema oxygen/html-to-page

# Run an ability with inline JSON or --input-file
node bench/oxy.cjs run oxygen/site-info '{}'
node bench/oxy.cjs run oxygen/html-to-page --input-file /path/to/payload.json
```

---

## 2. Scoring a Build Arm (`bench/score-build.cjs`)

Evaluates any build arm given a JSON map of `{ "<holdout_id>": "<published_live_url>" }`.

```bash
node bench/score-build.cjs --map /path/to/arm-map.json --arm skill-v1 --out /tmp/score-skill-v1.json
```

### Pre-Registered Build-Arm Metrics

- **Visual parity** (`tests/visual/compare.cjs` at `[1440, 1100, 900, 600, 390]`, `--compiled-root "main#oxy-main"`):
  - **Pass**: pixel mismatch **<= 2.0%** AND height difference **<= 2.0%** at **all 5 widths**.
- **Neutral Oxygen editability** (read via `bench/oxy.cjs` using `oxygen/search-posts`, `oxygen/get-post-tree`, `oxygen/get-css-selectors`, and `oxygen/get-post-css-files`):
  - **Element count**: total non-root Oxygen elements in the post tree.
  - **Code/HTML-block share**: percentage of elements that are raw code/HTML/CSS/JS/shortcode blocks vs native Oxygen elements.
  - **Selectors created**: count of unique global Oxygen CSS selectors referenced by the post tree.
  - **Raw custom CSS vs Total CSS**: UTF-8 bytes of raw `custom_css` / `css_code` / inline `<style>` compared against the post's published CSS bytes (`post-<id>.css` plus the post's rules in `selectors.css`).

## Notes

- The retired verifier-benchmark harness (`verify-harness.cjs`, `score.cjs`, `seed-defects.cjs`, `defects/`) was removed after the 2026-12-10 pivot gate (`bench/results/2026-12-10/RESULTS.md`); offline verification tests now live in `tests/skill/run.cjs`.
