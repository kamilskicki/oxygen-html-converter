# Oxygen 6.2 HTML/CSS Importer Quirks

Workarounds applied automatically by `scripts/convert.cjs` for Oxygen 6.2+ (`oxygen/html-to-page` and `oxygen/insert-stylesheet`). Consult this guide when writing manual `--patch` CSS.

---

## 1. `calc(1px)` border widths drop border style and colour

Tailwind v4 and some CSS serializers emit `border-top-width: calc(1px)`. Oxygen's typed border control rejects `calc()` in border width and drops width, style, and colour together.

```css
/* Before */ .p-card { border-width: calc(1px); border-style: solid; border-color: #e2e8f0; }
/* After  */ .p-card { border-width: 1px; border-style: solid; border-color: #e2e8f0; }
```

## 2. Standalone `border-color` without width/style is dropped

Rules overriding only `border-color` or `border-bottom-color` (common in `:hover` states) are discarded because Oxygen stores borders as full side groups. Restate the full per-side shorthand (`border-top: 1px solid #0f172a; ...`).

## 3. `grid-column: auto` only resets `grid-column-start`

When desktop sets `grid-column: span 2 / span 2` and mobile sets `grid-column: auto`, Oxygen writes only `grid-column-start: auto`, leaving `grid-column-end: span 2` active. Rewrite to `grid-column: auto / auto` (same for `grid-row` and `grid-area`).

## 4. `initial` / `unset` / `revert` keyword resets

Typed CSS controls can reject CSS-wide reset keywords inside `@media` overrides. `convert.cjs` replaces `initial`/`unset`/`revert` with concrete values (`position: static`, `max-width: none`, `margin: 0px`, tag default `display`, or `inherit` for inherited properties).

## 5. Font stack: Oxygen keeps only the FIRST family

Oxygen inspects only the first family in `font-family` (and `:root` font variables): if it matches a Google Font, Oxygen auto-loads it; otherwise Oxygen emits only that bare first name.

- Promote the first family in the stack that the reference actually loaded as a webfont (`@font-face` / Google Fonts).
- Never promote emoji/symbol fallbacks (`"Apple Color Emoji"`, `"Segoe UI Emoji"`) or unloaded named families like `Roboto` from a system stack (`-apple-system, ..., Roboto, sans-serif`)—emit a safe generic (`system-ui`, `sans-serif`, `serif`, `monospace`).

## 6. Built-in `h1–h6 { line-height: 1.2 }` and Modern Normalize defaults

- Oxygen's base CSS sets `h1–h6 { line-height: 1.2 }`. Headings relying on inherited body `line-height` need explicit `line-height: inherit`.
- Modern Normalize zeroes UA margins/padding on headings, paragraphs, lists, blockquotes, figures, `<hr>`, table cells, and form controls, and forces `font-family: inherit` on `<button>`/`<input>`/`<select>`/`<textarea>` and `ui-monospace` on `pre`/`code`/`kbd`/`samp`. It keeps list markers (`list-style-type`).
- `convert.cjs` derives un-authored UA defaults from reference computed styles and only emits an explicit `font-family` on an element when authored in the reference or when Oxygen's Modern Normalize inheritance would otherwise differ (e.g. unstyled `<button>` or reset `<code>`). Inherited fonts on `<li>`, `<td>`, `<summary>`, `<blockquote>`, `<figcaption>`, etc. stay inherited.
- Oxygen maps container tags like `<li>` to `<li class="oxy-container">` and wraps direct text in a block `<div class="oxy-text">`. When such an element has a static inline `::before`/`::after` (`content` non-empty, `display: inline`), `convert.cjs` wraps the direct text node in `<span>` so Oxygen emits an inline `<span class="oxy-text">` instead of forcing a line break.

## 7. Layout properties next to `display: none`

Flex/grid layout properties (`align-items`, `justify-content`, `gap`, `grid-template-columns`) declared in the same breakpoint rule as `display: none` can be dropped by Oxygen's layout serializer. `convert.cjs` moves those layout properties to the breakpoint rule that shows the element (e.g. `display: inline-flex` at `@media (max-width: 767px)`).

## 8. Per-selector `@media` emission order causes cascade inversions

Oxygen emits each global selector's `@media` rules right after that selector's base rule, all flattened to `(0,1,0)`. If an element carries `.p-grid` and a later `.p-grid-wide`, `.p-grid`'s `@media (max-width: 767px)` loses to `.p-grid-wide`'s base rule. `convert.cjs` detects inversions and appends a late `.p-fix-N` class with an empty base rule so its `@media` comes last.

## 9. Non-verbatim `@media` queries are dropped or remapped

`oxygen/html-to-page` only imports `@media` blocks matching a registered breakpoint from `oxygen/get-breakpoints` verbatim (default built-ins: `1119px`, `1023px`, `767px`, `479px`). Unmatched queries and mobile-first `min-width` rules are mapped onto Oxygen's nearest registered breakpoints; every shift is recorded in `report.json` → `breakpoint_remaps`.

## 10. Variable Google Fonts optical sizing (`opsz`)

Oxygen auto-loads the variable build of Google Fonts (including any `opsz` axis), which scales glyph strokes automatically with font size when `font-optical-sizing: auto`.

**General rule applied by `convert.cjs`**:
- If the reference links a Google Font **without** an `opsz` axis in its URL (a static/non-`opsz` request, e.g. `family=Inter:wght@400;700` or `family=Newsreader:wght@400;700`), `convert.cjs` emits `font-optical-sizing: none;` on rules using that family (unless the rule already authored `font-optical-sizing`), keeping glyph widths aligned with the reference's fixed optical cut.
- If the reference itself requests a variable `opsz` axis (e.g. `family=Newsreader:opsz,wght@6..72,400`), or uses system/local fonts without Google Fonts, `convert.cjs` does **not** force `font-optical-sizing: none` and pins no default `opsz` value.
- `font-optical-sizing: none` alone is not enough for every family: the variable build's resting optical size can differ from the cut Google serves for a static request. `convert.cjs` therefore also pins `font-variation-settings: 'opsz' N` from a small measured table (currently `Newsreader=16`; without the pin its headings render about 4% narrower and wrap differently). For any other family that shows text-width drift, pass `--opsz "Family=N"`.

## 11. Root `html` `font-size` cannot be set per page

`html { font-size: 18px; }` is site-wide and ignored by `html-to-page`. When reference root `font-size != 16px`, `convert.cjs` converts `rem` values to `px` using the reference's computed root `font-size` per breakpoint and sets the base `font-size` on `.<prefix>page`.

## 12. Images, data-URI SVGs, and inline `<svg>` sizing

- `<img src="data:image/svg+xml,...">` passes through `oxygen/html-to-page` cleanly.
- Empty/missing `<img src>` causes Oxygen to substitute a 540×540 grey placeholder SVG (`M0 0h140v140H0z`).
- Inline `<svg>` becomes `<div class="oxy-svg-icon2 <cls>"><svg>...</svg></div>` defaulting to `1em`; `convert.cjs` synthesizes explicit `width`/`height` classes from the SVG's attributes or rendered box.
- Shorthands like `font: inherit` and `background: none` are expanded to native longhands (`font-family/font-size/...: inherit`, `background-color: transparent; background-image: none`) so they map to native Oxygen controls instead of `custom_css`.
