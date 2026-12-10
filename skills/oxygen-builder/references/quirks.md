# Oxygen 6.2 HTML/CSS Importer Quirks

Empirical quirks observed when building pages with `oxygen/html-to-page` and `oxygen/insert-stylesheet` on Oxygen 6.2.3. `scripts/convert.cjs` applies all of these workarounds automatically.

---

## 1. `calc(1px)` border widths drop border style and colour

**Observed**: Tailwind v4 and some CSS serializers emit `border-top-width: calc(1px)` (or `calc(var(--tw-...) * 1px)`). Oxygen's typed border control rejects `calc()` in border width and drops the border's style and colour too.

```css
/* Before (dropped by Oxygen) */
.p-card { border-width: calc(1px); border-style: solid; border-color: #e2e8f0; }

/* After */
.p-card { border-width: 1px; border-style: solid; border-color: #e2e8f0; }
```

---

## 2. Standalone `border-color` without width/style is dropped

**Observed**: Rules that override only `border-color` or `border-bottom-color` (common in `:hover` states and theme modifiers) are silently discarded because Oxygen stores borders as full side groups.

```css
/* Before (border-color dropped) */
.p-btn:hover { border-color: #0f172a; }

/* After (restated with the element's computed width and style) */
.p-btn:hover {
  border-top: 1px solid #0f172a;
  border-right: 1px solid #0f172a;
  border-bottom: 1px solid #0f172a;
  border-left: 1px solid #0f172a;
}
```

---

## 3. `grid-column: auto` only resets `grid-column-start`

**Observed**: When a desktop rule sets `grid-column: span 2 / span 2` and a mobile rule sets `grid-column: auto`, Oxygen writes only `grid-column-start: auto`, leaving `grid-column-end: span 2` active on mobile and breaking the single-column stack. Same applies to `grid-row: auto` and `grid-area: auto`.

```css
/* Before (span persists on mobile) */
@media (max-width: 767px) { .p-wide { grid-column: auto; } }

/* After */
@media (max-width: 767px) { .p-wide { grid-column: auto / auto; } }
```

---

## 4. `initial` / `unset` / `revert` keyword resets are dropped

**Observed**: Emitting `position: initial`, `max-width: unset`, or `display: revert` inside a `@media` block causes Oxygen's typed controls to reject the value, letting the desktop value cascade down to mobile.

```css
/* Before */
@media (max-width: 767px) { .p-sidebar { position: initial; max-width: unset; display: revert; } }

/* After */
@media (max-width: 767px) { .p-sidebar { position: static; max-width: none; display: block; } }
```

---

## 5. Font stack: Oxygen keeps only the FIRST family

**Observed**: Oxygen inspects only the first family in `font-family` (and in `:root` font variables): if that name matches a Google Font, Oxygen auto-loads it; otherwise Oxygen emits only that bare first name. Three traps arise:
1. Stacks starting with `ui-sans-serif`, `-apple-system`, or `"Segoe UI"` fail to auto-load a linked webfont further down the stack.
2. Promoting an emoji/symbol fallback (`"Apple Color Emoji"`, `"Segoe UI Emoji"`) ahead of `system-ui` makes Oxygen drop `system-ui` and render the wrong fallback font.
3. Promoting a named font like `Roboto` from a system stack (`-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`) when the reference never loaded Roboto causes Oxygen to fetch Google Font Roboto while the reference rendered OS `sans-serif`.

**Rule**: Promote the first family in the stack that the reference actually loaded as a webfont (`@font-face` / Google Fonts). If no webfont matches, never emit an unloaded named family or emoji/symbol font—resolve to a safe generic keyword (`system-ui`, `sans-serif`, `serif`, `monospace`).

```css
/* Loaded webfont (Google Fonts / @font-face): promote first */
.p-body { font-family: "Inter", ui-sans-serif, -apple-system, sans-serif; }

/* Tailwind default stack (no webfont loaded): keep system-ui, never promote emoji fonts */
.p-tw { font-family: system-ui, sans-serif; }

/* System stack without loaded Roboto: emit generic so Oxygen does not load Google Font Roboto */
.p-sys { font-family: sans-serif; }
```

---

## 6. Built-in `h1–h6 { line-height: 1.2 }` and Modern Normalize defaults

**Observed**:
- Oxygen's base styles set `h1, h2, h3, h4, h5, h6 { line-height: 1.2 }`. Headings relying on inherited body `line-height` (e.g. `1.5`) tighten vertically unless `line-height` is stated explicitly.
- Oxygen's Modern Normalize stylesheet runs `*, ::before, ::after { margin: 0; padding: 0; }` and `button, input, optgroup, select, textarea { font-family: inherit; font-size: 100%; line-height: 1.15; margin: 0; }`. That zeroes browser UA padding on `<button>` (`1px 6px`), `<input>` (`1px 2px`), `<textarea>` (`2px`), `<td>`/`<th>` (`1px`), `<fieldset>`/`<legend>`, and margins on `h1–h6`, `p`, `ul`, `ol`, `blockquote`, `figure`, `dl`, `dd`, `pre`, and `hr`.
- Modern Normalize does **not** strip list markers (`list-style-type`), so Tailwind/reset lists that expect no bullets need explicit `list-style-type: none`.
- `convert.cjs` derives any relied-on, un-authored UA defaults (padding, margin, border, background, colour, typography, `text-align`) directly from the reference's computed styles in both `preserve` and `merged` modes.

```css
/* Before (Oxygen forces 1.2 on h2, leaves bullets on nav ul, zeroes button padding) */
.p-nav-list { display: flex; gap: 24px; }
.p-heading { font-size: 24px; }
.p-menu-btn { background: none; border: none; }

/* After */
.p-ua-button { padding-top: 1px; padding-right: 6px; padding-bottom: 1px; padding-left: 6px; font-family: sans-serif; font-size: 13.3333px; line-height: normal; }
.p-nav-list { display: flex; gap: 24px; list-style-type: none; }
.p-heading { font-size: 24px; line-height: inherit; }
```

---

## 7. Layout properties stored next to `display: none` are dropped

**Observed**: Mobile hamburger buttons and responsive drawers commonly declare `display: none; align-items: center; justify-content: center;` on desktop (`base`) and `display: inline-flex;` inside `@media (max-width: 767px)`. Oxygen strips flex/grid layout properties (`align-items`, `justify-content`, `flex-direction`, `gap`, `grid-template-columns`, etc.) when saved in the same breakpoint rule as `display: none`, leaving the shown mobile element misaligned.

```css
/* Before (align-items/justify-content dropped at base) */
.p-menu-btn { display: none; align-items: center; justify-content: center; }
@media (max-width: 767px) { .p-menu-btn { display: inline-flex; } }

/* After (moved to the breakpoint that shows the element) */
.p-menu-btn { display: none; }
@media (max-width: 767px) {
  .p-menu-btn { display: inline-flex; align-items: center; justify-content: center; }
}
```

---

## 8. Per-selector `@media` emission order causes cascade inversions

**Observed**: Standard CSS places all `@media` blocks at the end of the stylesheet. Oxygen emits each global selector's `@media` rules **immediately after that selector's base rule**, all flattened to `(0,1,0)`. If an element carries `.p-grid` and `.p-grid-wide` (defined later), `.p-grid`'s `@media (max-width: 767px)` rule is printed *before* `.p-grid-wide`'s base rule and loses to it.

```css
/* Emitted order in Oxygen */
.p-grid { display: grid; grid-template-columns: repeat(3, 1fr); }
@media (max-width: 767px) { .p-grid { grid-template-columns: 1fr; } } /* LOSES below! */
.p-grid-wide { grid-template-columns: 2fr 1fr; }                     /* WINS on mobile! */

/* Fix: register a late fix class with an empty base rule so its @media comes last */
.p-fix-1 { }
@media (max-width: 767px) { .p-fix-1 { grid-template-columns: 1fr; } }
```

---

## 9. Non-verbatim `@media` queries are dropped or remapped

**Observed**: `oxygen/html-to-page` and `oxygen/insert-stylesheet` only import `@media` blocks whose condition string matches a registered breakpoint from `oxygen/get-breakpoints` verbatim (on default sites: `@media (max-width: 1119px)`, `@media (max-width: 1023px)`, `@media (max-width: 767px)`, `@media (max-width: 479px)`). Any unmatched query (e.g. `@media (max-width: 860px)` or Tailwind `sm:` `@media (min-width: 640px)`) is mapped onto Oxygen's nearest registered breakpoint; `convert.cjs` records every shift in `report.json` → `breakpoint_remaps` (with the affected width range and probe width) and prints a warning to stderr. Pass `--report report.json` to `verify.cjs` to surface the impact as a `breakpoint_shift` finding.

---

## 10. Variable Google Fonts optical sizing (`opsz`) drift

**Observed**: Many static references link non-variable or fixed-instance Google Fonts, while Oxygen serves variable Google Fonts with an `opsz` axis. Automatic optical sizing changes glyph advance widths at display sizes (causing unexpected line wraps and >2% pixel diffs, notably on `Newsreader`).

```css
/* Root wrapper */
.p-page { font-optical-sizing: none; }

/* For families whose static cut uses a non-default opsz axis value */
.p-serif { font-family: "Newsreader", Georgia, serif; font-variation-settings: 'opsz' 16; }
```

---

## 11. Root `html` `font-size` cannot be set per page

**Observed**: `html { font-size: 18px; }` or `html { font-size: 62.5%; }` is ignored/stripped by `html-to-page` because `:root` typography is site-wide. Convert `rem` values to `px` using the reference's computed root `font-size` (per breakpoint if responsive) and set the base `font-size` on `.p-page`.

```css
/* Before (reference has html { font-size: 18px }) */
.p-title { font-size: 2rem; margin-bottom: 1.5rem; }

/* After (converted for 16px Oxygen root) */
.p-title { font-size: 36px; margin-bottom: 27px; }
```

---

## 12. Images, data-URI SVGs, and inline `<svg>` sizing

**Observed**:
- `<img src="data:image/svg+xml,...">` survives `oxygen/html-to-page` cleanly when passed through untouched (both percent-encoded and base64).
- Leaving an `<img>` with an empty or omitted `src` causes Oxygen to substitute a 540×540 grey placeholder SVG whose path contains `M0 0h140v140H0z`.
- Inline `<svg>` becomes `<div class="oxy-svg-icon2 <cls>"><svg>...</svg></div>` whose default size is `1em` (`16px`). An inline `<svg width="28" height="28">` without CSS width/height collapses to `1em` unless sized via class CSS (`width: 28px; height: 28px; flex-shrink: 0;`).

---

## 13. `<button>`, `<form>`, and `<script>` limitations

**Observed**:
- `<button>` converts to an Oxygen TextLink (text-only; emits an API warning) or ContainerLink (when wrapping child elements like icons; no API warning) without `href` or click handler.
- `<form>` converts to a plain Container and `<input>`/`<select>`/`<textarea>` convert to plain HTML elements with no submission backend (Oxygen Form Builder requires `edit-post` + `set-element-form`).
- Inline `style="..."` and `on*` event attributes are dropped/forbidden by `html-to-page`. Lift inline styles into prefixed classes and strip `<script>`/`on*`.

---

## 14. Global selector store & raw `custom_css` minimization

**Observed**:
- Every Oxygen selector and `:root` variable is stored site-wide. Always prefix per page (`<prefix>...`) and delete selectors/variables explicitly (`oxygen/delete-css-selectors`, `oxygen/delete-css-variables`) when removing a page.
- Shorthands such as `font: inherit` and `background: none` fall back to selector `custom_css`; expanding them (`font-family/font-size/font-weight/font-style/line-height: inherit` and `background-color: transparent; background-image: none`) keeps them in native Oxygen controls. Properties with no native UI control (`backdrop-filter`, `font-optical-sizing`, `font-variation-settings`, `clip-path`) remain in selector `custom_css` and should stay a small fraction of total CSS.
