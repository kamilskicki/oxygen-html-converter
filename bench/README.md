# HTML-to-Oxygen Parity Benchmark Kit (`bench/`)

Self-contained benchmark kit for evaluating both **verifier arms** (comparing a reference HTML page against a live published Oxygen page) and **build arms** (converting unseen HTML pages into published Oxygen pages) on neutral, reproducible metrics without modifying the frozen compiler.

## Directory Layout

- `bench/oxy.cjs` — Thin CLI wrapper over the WordPress Abilities REST API restricted strictly to the `oxygen/` namespace.
- `bench/holdout/` — 12 unseen single-file marketing pages (`pages/*.html`, 150–350 elements each; 6 Tailwind Play CDN + 6 authored CSS) and manifest `index.json`.
- `bench/seed-defects.cjs` — Deterministic PRNG defect seeder, live importer, live twin-diff verifier, and cleanup CLI.
- `bench/defects/cases.json` — **Blinded** 10-case verifier input list (`case_id`, `reference_html`, `live_url`). Safe to hand to benchmarked verifier agents.
- `bench/defects/clean-map.json` — Holdout ID → live URL map for the 12 clean compiler-arm pages.
- `bench/defects/truth.json` — Ground-truth catalogue of the 30 live-verified defects (6 per defective page × 5 pages). **Do not expose to benchmarked verifier agents.**
- `bench/defects/private/key.json` — **PRIVATE ANSWER KEY** mapping blinded `case_id` → `clean | defective` + `defect_ids`. **Benchmarked agents MUST NOT be pointed at `bench/defects/private/` or `bench/defects/truth.json`.**
- `bench/verify-harness.cjs` — Existing verification harness arm (`tests/visual/compare.cjs` + `tests/live/live-computed-diff.cjs` using reference HTML + live URL only).
- `bench/score.cjs` — Deterministic arm-agnostic verifier scorer emitting metrics and `needs-human-review.json`.
- `bench/score-build.cjs` — Neutral build-arm scorer measuring visual parity at 5 widths plus Oxygen editability via `bench/oxy.cjs`.

---

## 1. Oxygen Abilities CLI (`bench/oxy.cjs`)

Reads `OXY_URL`, `OXY_USER`, and `OXY_APP_PASSWORD` at runtime from `~/.config/parity-bench/oxytest.env` (overrideable via `OXY_ENV_FILE`). Refuses any ability outside `oxygen/` and any subcommand other than `list`, `schema`, and `run`.

```bash
# List available oxygen/* abilities (name + one-line description)
node bench/oxy.cjs list

# Inspect an ability's full JSON schema
node bench/oxy.cjs schema oxygen/change-post-status

# Run an ability with inline JSON or --input-file
node bench/oxy.cjs run oxygen/site-info '{}'
node bench/oxy.cjs run oxygen/change-post-status '{"post_id":1234,"status":"publish"}'
node bench/oxy.cjs run oxygen/html-to-page --input-file /path/to/input.json

# Budget accounting: append one JSON line per call (timestamp, ability, input_bytes, output_bytes, ms, ok)
OXY_CALL_LOG=.overhaul/tmp/w21/calls.jsonl node bench/oxy.cjs run oxygen/site-info '{}'
```

HTTP verb selection follows WordPress Abilities REST API annotations automatically:
- `readonly: true` → `GET` with PHP query-array `input[...]` parameters (`?input=` for `{}`).
- `destructive: true` + `idempotent: true` → `DELETE` with query-array `input[...]` parameters.
- All other abilities → `POST` with JSON body `{"input": {...}}`.

---

## 2. Seeding & Cleanup (`bench/seed-defects.cjs`)

Compiles all 12 holdout pages cleanly (prefixed `ohcb-cl-01-`..`ohcb-cl-12-`), generates 5 clean twins + 5 defective variants (6 independent, non-overlapping defects per page = 30 total; 10 blockers + 20 visual; all 12 catalogue kinds covered; ≥1 mobile-only and ≥1 desktop-only per page), imports all 22 published pages to `https://oxytest.lab`, and verifies every defect live against its clean twin at `[1440, 1100, 900, 600, 390]`.

```bash
# Re-seed (cleans prior zz-converter-test-bench-* posts & ohcb-* selectors first)
node bench/seed-defects.cjs [--seed 20261210]

# Remove all benchmark pages (zz-converter-test-bench-*) and ohcb-* selectors/variables
node bench/seed-defects.cjs --cleanup
```

---

## 3. Verifier Benchmark (`verify-harness.cjs` & `score.cjs`)

Benchmarked verifier arms receive **only** `bench/defects/cases.json` (plus the referenced `bench/holdout/pages/*.html` files) and emit a findings JSON file matching the schema below.

### Findings JSON Schema

```json
{
  "arm": "my-verifier-arm",
  "generated_at": "2026-12-10T07:00:00.000Z",
  "cases": [
    {
      "case_id": "case-92ed",
      "verdict": "fail",
      "findings": [
        {
          "id": "f-001",
          "locator": "#capabilities h2",
          "text_snippet": "Built for finance teams that outgrew fragile CSV macros.",
          "property": "font-size",
          "kind": "typography_change",
          "source": "30px",
          "live": "19px",
          "width": 1440,
          "severity": "visual",
          "description": "Core Architecture H2 shrank from 30px/800 to 19px/400."
        }
      ]
    }
  ]
}
```

Field notes:
- `cases`: array of case objects (or an object keyed by `case_id`).
- `verdict`: `"pass" | "fail" | "inconclusive"`.
- `findings[]`:
  - `locator` *(string, recommended)*: CSS selector valid in the reference HTML (or element descriptor). Avoid bare tags like `"div"` or `"h2"` when multiple matches exist; include an `#id`, class, `:nth-of-type`, or `text_snippet`.
  - `text_snippet` *(string, optional)*: distinctive visible text or `alt` string from the affected element in the reference HTML.
  - `property` *(string, recommended)*: CSS property (e.g. `padding-top`, `background-color`, `font-size`, `display`, `grid-template-columns`, `border-radius`, `text-align`), HTML attribute (`href`, `img`), or structural property (`textContent`, `element`, `overflow-x`).
  - `kind` *(string, optional)*: one of the 12 catalogue kinds (`spacing_change`, `color_change`, `typography_change`, `breakpoint_hidden`, `element_removed`, `text_altered`, `layout_breakpoint`, `mobile_overflow`, `broken_link`, `missing_media`, `decoration_removed`, `alignment_change`).
  - `source` / `live` *(string, optional)*: observed reference vs live value.
  - `width` *(number | number[] | `"all"` | `null`)*: viewport width(s) where the defect occurs. Omit or use `"all"` when present at all widths.
  - `description` *(string, recommended)*: concise human description of the discrepancy.

### Running & Scoring

```bash
# Run the existing harness arm (reference HTML + live URL only)
node bench/verify-harness.cjs --out .overhaul/tmp/w21/harness-findings.json

# Score any verifier arm against private/key.json and truth.json
node bench/score.cjs --findings .overhaul/tmp/w21/harness-findings.json --arm harness
```

### Pre-Registered Verifier Metrics & Matching Rules

- **Page-level**: defective pages flagged (`verdict === "fail"`), defective pages marked `inconclusive` or missed (`pass`), clean pages wrongly failed (`fail`), clean pages passed (`pass`) or `inconclusive`.
- **Defect-level recall** (and **Blocker recall** over the 10 blocker defects): a finding deterministically matches a truth defect when:
  1. **Element match**: (a) its CSS selector resolves uniquely in the reference HTML to the target element or an ancestor/descendant within ≤2 DOM levels (excluding root wrappers `html`/`body`/`main`, and restricting generic `layout-box` geometry diffs to ≤1 level with actual width/height/x change rather than vertical-shift cascades), OR (b) its `text_snippet`/`locator`/`description` matches the target's identifying visible text/`alt`/altered text/href, OR (c) a qualified multi-element selector (2–8 matches, not a bare tag) contains the target and `source`/`live` values confirm the mutation; AND
  2. **Property/kind compatibility**: `property`, `kind`, or `description` matches the defect kind's compatibility map; AND
  3. **Width overlap**: reported `width` overlaps `truth.widths` (or is omitted/`"all"`).
- **Localisation rate**: share of the 30 truth defects where an auto-matched finding identifies **both** the exact target element (`exact` selector or unique `text_match`) **and** an exact property for that defect kind.
- **False findings per clean page**: mean number of findings emitted across the 5 clean blinded cases.
- **Ambiguous review (`<arm>-needs-human-review.json`)**: findings on unmatched truth defects that have partial/ambiguous evidence (such as a bare tag locator like `h2` with matching `source -> live` values, a matched element with an unmapped property, or a width mismatch) are written for human adjudication rather than silently dropped or falsely credited.

---

## 4. Build-Arm Benchmark (`bench/score-build.cjs`)

Evaluates any build arm given a JSON map of `{ "<holdout_id>": "<published_live_url>" }`. Uses zero `ohc-*` class alignment.

```bash
# Score the frozen compiler arm on the 12 clean holdout pages
node bench/score-build.cjs --map bench/defects/clean-map.json --arm compiler
```

### Pre-Registered Build-Arm Metrics

- **Visual parity** (`tests/visual/compare.cjs` at `[1440, 1100, 900, 600, 390]`, `--compiled-root "main#oxy-main"`):
  - **Pass**: pixel mismatch **≤ 2.0%** AND height difference **≤ 2.0%** at **all 5 widths**.
- **Neutral Oxygen editability** (read strictly through `node bench/oxy.cjs` via `oxygen/search-posts`, `oxygen/get-post-tree`, `oxygen/get-css-selectors`, and `oxygen/get-post-css-files`):
  - **Element count**: total non-root Oxygen elements in the post tree.
  - **Code/HTML-block share**: fraction of elements that are generic code/HTML/CSS/JS/shortcode blocks (`CssCode`, `HtmlCode`, `CodeBlock`, `JavaScriptCode`, `Shortcode`, etc.) vs native Oxygen elements.
  - **Selectors created**: count of unique global Oxygen CSS selectors referenced by the post tree.
  - **Raw custom CSS vs Total CSS**: UTF-8 bytes of raw custom CSS (`CssCode` element code + element-level `custom_css` + referenced selectors' `custom_css` blocks + inline `<style>` in HTML blocks) compared against the post's published CSS bytes (`post-<id>.css` plus the rules in `selectors.css` belonging to the post's referenced selectors).

---

## Known Limitations

1. **`tests/live/live-computed-diff.cjs` without `compiled.html`**: The existing computed-style diff tool expects `compiled.html` to pair source and live elements by compiler-generated `ohc-*` class names. When evaluated fairly from `(reference HTML, live URL)` alone, it falls back to `(tag, id)` LCS alignment and emits bare tag names (`h2`, `article`, `div`) without selectors or text snippets, preventing deterministic element localisation on multi-instance tags and causing one false unmatched-`div` noise entry per width on clean `01-tw-fintech`.
2. **Existing harness blind spots**: Neither `tests/visual/compare.cjs` nor `tests/live/live-computed-diff.cjs` checks link `href` attributes, text content diffs (e.g., same-width altered prices), or viewport `scrollWidth > innerWidth` horizontal overflow.
3. **Custom CSS byte ratio**: Raw custom CSS bytes are measured from unminified JSON store strings (including `:selector { ... }` wrappers and whitespace), whereas Oxygen's published `post-<id>.css` and `selectors.css` are minified; thus the raw-custom-CSS percentage slightly overstates custom CSS share relative to minified output, uniformly across all build arms.
4. **Static deterministic scope**: All 12 holdout pages intentionally avoid JS animations, timers, and remote image hosts so visual comparisons are repeatable across runs and arms.
