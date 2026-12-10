# Verification Guide (`scripts/verify.cjs`)

`scripts/verify.cjs` is a read-only Playwright comparator for `<reference.html|url>` vs `<live-url|file>`.

## Usage

```bash
# Default compact JSON verdict (<= 2 KB, exit 0=pass, 1=fail, 2=inconclusive)
node scripts/verify.cjs /path/to/reference.html https://example.com/my-page/

# Full detailed JSON + save ref/live/diff PNGs
node scripts/verify.cjs /path/to/reference.html https://example.com/my-page/ \
  --full --out /tmp/verify-out

# Custom widths, extra widths, convert report remap probing, or --insecure (self-signed staging TLS only)
node scripts/verify.cjs /path/to/reference.html https://staging.local/my-page/ \
  --widths 1440,1100,900,600,390 --extra-widths 814 \
  --report /tmp/lp-home/report.json \
  --pixel-threshold 2.0 --height-threshold 2.0 --insecure
```

## Determinism Controls

Before capturing screenshots or DOM metrics on either side, `verify.cjs`:
1. Sets `deviceScaleFactor: 1` and `reducedMotion: 'reduce'`.
2. Injects `*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important;scroll-behavior:auto!important}`.
3. Hides Oxygen chrome (`.oxygen-built-with-badge`, `.oxy-skip-link`, and fixed elements outside `main#oxy-main`) on the live side.
4. Forces `loading="eager"` on lazy images, waits for `networkidle`, `document.fonts.ready`, image completion + `img.decode()`, and two animation frames.

## What It Checks

1. **Load health (`inconclusive`)**: HTTP >= 400, navigation timeout/error, missing file, or empty content root returns `verdict: "inconclusive"` (exit code `2`).
2. **Pixel diff** (`pixel_mismatch`, threshold `<= 2.0%` per width): full-page PNG comparison with channel tolerance `24` (suppresses subpixel anti-aliasing noise). Screenshots are capped at 20,000px height.
3. **Height diff** (`height_mismatch`, threshold `<= 2.0%` per width): compares full document height.
4. **Horizontal overflow** (`horizontal_overflow`, blocker): flags any width where live `scrollWidth > clientWidth + 1` and exceeds the reference's overflow by `> 2px`, reporting the rightmost overflowing element.
5. **Image integrity** (blocker):
   - Detects Oxygen's 540×540 grey placeholder SVG (`M0 0h140v140H0z`, raw/percent-encoded/base64).
   - Flags missing images (`missing_image`), unloaded images (`image_not_loaded`), and swapped/altered images via 32×32 decoded RGBA pixel hash (`image_pixel_mismatch`—catches small 28×28 logo swaps that stay well below the 2% full-page pixel threshold).
   - Falls back to URL equivalence for cross-origin tainted images.
6. **Text content** (`text_mismatch`, blocker): aligns text-bearing elements and flags missing or altered visible text (e.g. price/heading typos).
7. **Links (`href`)** (`href_mismatch`, `missing_link`, blocker): compares `href` attributes on matched `<a>` elements (including dropped `href`) and checks that `#anchor` targets exist in the live DOM.
8. **Visibility & computed styles** (`visibility_mismatch` blocker; `style_mismatch` visual): compares matched text/control/ID'd elements on visibility (`display`/`opacity`), `color`, `background-color`, **effective rendered font** (loaded `@font-face` family + 72px canvas glyph metrics probe so pixel-identical system stacks pass while genuinely different rendered faces fail), `font-size` (>1.5px), `font-weight` (>=100), `text-align`, `text-transform`, borders, padding (>4px), and grid column count.
9. **Breakpoint shifts** (`breakpoint_shift`, informational/expected): when `--report <report.json>` is provided, `verify.cjs` automatically probes a width inside each `breakpoint_remaps` affected range. Layout differences inside those remapped ranges are reported with `sev: "breakpoint_shift", kind: "breakpoint_shift"` (and marked `breakpoint_shift: true` in `widths`) without failing the standard verified widths, so you can decide whether to accept the shift or ask the site owner to register a custom breakpoint in Oxygen.

## Reading Findings & Locating Oxygen Nodes

Compact default output (capped at 2048 bytes):

```json
{
  "verdict": "fail",
  "summary": { "widths_passed": 4, "widths_total": 5, "max_pixel_mismatch_pct": 2.41, "max_height_diff_pct": 0.0, "findings_count": 2, "blocker_count": 1 },
  "widths": { "1440": { "pass": true, "px_pct": 0.18, "ht_pct": 0, "ht_px": 0, "overflow": false } },
  "findings": [
    { "sev": "blocker", "kind": "href_mismatch", "w": [1440, 1100, 900, 600, 390], "sel": "nav > a:nth-of-type(2)", "node_id": 109, "prop": "href", "ref": "/pricing", "live": "#" }
  ],
  "truncated_findings": 0
}
```

- `node_id` (or `oxygen_node_id` in `--full`) is parsed from Oxygen's `<base>-<postId>-<nodeId>` class (e.g. `oxy-text-link-1310-109` → `109`). Pass that `element_id` directly to `oxygen/edit-post` to fix the element in place.
- When `truncated_findings > 0`, re-run with `--full` or inspect `--out <dir>/report.json` and `diff-<width>.png`.

## Known Blind Spots

- **Hover, focus, and active states**: static capture does not trigger `:hover`/`:focus`; verify interactive states manually or with a targeted Playwright script if critical.
- **JavaScript interactions & forms**: menus, tabs, accordions driven by JS, and form submissions are not exercised.
- **Variable font micro-rendering**: subtle stroke-weight differences between static and variable font cuts can pass the 24-channel pixel tolerance and primary-family check.
- **Cross-origin images without CORS**: canvas pixel hashing is skipped when tainted; only `src` URL equivalence and load state are checked.
- **Un-ID'd empty decorative containers**: style checks focus on text-bearing, control, image, link, and ID'd elements; pure decorative `<div>` diffs are caught via the 2% pixel diff (so tiny decorative boxes under 2% area may not emit a dedicated style finding).
