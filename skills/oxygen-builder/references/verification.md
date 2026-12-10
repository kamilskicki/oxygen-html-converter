# Verification Guide (`scripts/verify.cjs`)

`scripts/verify.cjs` is a read-only Playwright comparator for `<reference.html|url>` vs `<live-url|file>`.

## Usage & Exit Codes

```bash
# Default compact JSON verdict (<= 2 KB)
node scripts/verify.cjs /path/to/reference.html https://example.com/my-page/

# Full JSON + ref/live/diff PNGs + convert report remaps
node scripts/verify.cjs /path/to/reference.html https://example.com/my-page/ \
  --report ./work/hero-v1/report.json --full --out ./work/hero-v1/verify [--insecure]
```

`scripts/run.cjs` automatically passes `--out <out>/verify`, so `ref-<width>.png`, `live-<width>.png`, `diff-<width>.png`, and full `report.json` are always saved under `<out>/verify/`.

Exit codes: `0` = `pass`, `1` = `fail`, `2` = `inconclusive`, `3` = CLI/Playwright/runtime error.

## Checks & Severity Classes

1. **Load health (`inconclusive`, exit `2`)**: HTTP ≥ 400, navigation/browser error page (`chrome-error://`), missing file, or an empty content root (0 elements and no visible text). Draft URLs (`--status draft`) are not publicly readable and return `inconclusive`.
2. **Gate widths (default `1440, 1100, 900, 600, 390` + `--extra-widths`)**:
   - **Pixel diff** (`pixel_mismatch`, `visual`, default threshold `<= 2.0%`, channel tolerance `24`, screenshot cap 20,000px). When `pixel_mismatch` is `summary.first_failure`, it names the width, the topmost differing vertical band (`y=<start>-<end>px`), and the `diff-<width>.png` path.
   - **Height diff** (`height_mismatch`, `visual`, default threshold `<= 2.0%`).
   - **Horizontal overflow** (`horizontal_overflow`, `blocker`): live `scrollWidth > clientWidth + 1` exceeding reference overflow by `> 2px`.
   - **Images (`blocker`)**: Oxygen grey placeholder SVG (`M0 0h140v140H0z`), `missing_image`, unexpected extra visible image (`extra_image`), image newly wrapped in an `<a href>` (`extra_link` on `img.link`, ignoring href-less Oxygen button wrappers), `image_not_loaded`, hidden/zero-size image (`visibility_mismatch`), swapped/altered pixels via 32×32 decoded RGBA hash (`image_pixel_mismatch`, falling back to URL equivalence when cross-origin tainted), and changed `alt` (`alt_mismatch`).
   - **Text (`blocker`)**: altered/missing visible text (`text_mismatch`) and unexpected extra visible text nodes on the live page (`extra_text`), handling Oxygen's `<li class="oxy-container"><div class="oxy-text">` text wrappers cleanly without false positives.
   - **Links (`blocker`)**: changed/dropped `href` (`href_mismatch`), link whose host differs from the reference or introduces an unexpected external host (`link_host_mismatch`, ignoring href-less Oxygen button wrappers), missing links (`missing_link`), and dead `#anchor` targets.
   - **Visibility & computed styles**: `visibility_mismatch` (`blocker`), and `style_mismatch` (`visual`) across color, background-color, effective rendered font (loaded `@font-face` + 72px canvas glyph metrics probe), font-size (`>1.5px`), font-weight (`>=100`), text-align, text-transform, borders, padding (`>4px`), and CSS grid column count.
   - **Accessibility (`a11y`, non-blocker)**: changed `title` or `aria-label` (`a11y_attr_mismatch`).
3. **Breakpoint probes (`breakpoint_shift`)**:
   - Even **without** `--report`, `verify.cjs` reads `@media` width boundaries from the reference's own CSS and probes just above/below each boundary (deduped, capped at 12 extra widths).
   - With `--report <report.json>`, `verify.cjs` also probes every convert remap range and always emits either a shift entry or an explicit `probed, no difference` (`info`) entry so no remap warning disappears silently.
   - Range `≤1px` (e.g. `1024` vs `1023`, `768` vs `767`) or clean remap → `sev: "info"`; larger shifted range → `sev: "warn"` (counted in `summary.warnings`). Breakpoint shifts do **not** fail a gate-passing page.

Multi-section live pages (`<main id="oxy-main">` with multiple top-level children) are walked in full—only a single `<div>` root wrapper is unwrapped.

## Reading Compact Output & Locating Oxygen Nodes

Default output stays `<= 2048` bytes. Text snippets show a diff window around the first differing character, and the `widths` table is budgeted (with `probed_breakpoints` summarized separately) so extra widths cannot crowd out findings:

```json
{
  "verdict": "fail",
  "summary": {
    "gate_widths_passed": 5, "gate_widths_total": 5,
    "max_pixel_mismatch_pct": 0.03, "max_height_diff_pct": 0,
    "blockers": 1, "style_findings": 0, "warnings": 0, "info": 0, "a11y": 0,
    "findings_count": 1,
    "first_failure": "text_mismatch: textContent at section > p (...99.9% uptime... vs ...95.0% uptime...)"
  },
  "widths": { "1440": { "pass": true, "px_pct": 0.01, "ht_pct": 0, "ht_px": 0, "overflow": false } },
  "probed_breakpoints": { "total": 2, "shifted": 0, "clean": 2 },
  "findings": [
    { "sev": "blocker", "kind": "text_mismatch", "w": [1440, 1100, 900, 600, 390], "sel": "section > p", "node_id": 105, "prop": "textContent", "ref": "...99.9% uptime SLA...", "live": "...95.0% uptime SLA..." }
  ],
  "truncated_findings": 0
}
```

- `node_id` (or `oxygen_node_id` in `--full`) is parsed from Oxygen's `<base>-<postId>-<nodeId>` class. Remember that direct `oxygen/edit-post` changes are overwritten by the next rebuild from `fragment.html`.
- When `truncated_findings > 0` or `truncated_widths > 0`, re-run with `--full` or inspect `--out <dir>/report.json` and `diff-<width>.png`.

## Known Blind Spots

- **Hover, focus, and active states**: static capture does not trigger `:hover`/`:focus`; verify interactive states separately if critical.
- **JavaScript interactions & form submissions**: menus, tabs, accordions driven by JS, and form posts are not exercised.
- **Variable font micro-rendering**: subtle stroke differences within the 24-channel tolerance can pass.
- **Cross-origin images without CORS**: canvas hashing is skipped when tainted; only URL equivalence, load state, visibility, and `alt` are checked.
- **Un-ID'd empty non-grid decorative containers**: caught via the 2% pixel threshold rather than a dedicated style finding.
