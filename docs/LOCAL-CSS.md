# Per-Page Local CSS Architecture (CSS-B)

## 1. Oxygen 6.2.3 Mechanism Audit (Source-Verified)

Inspection of Oxygen 6.2.3 (`wp-content/plugins/oxygen/`) and Oxygen 6.1.0 proves how Oxygen stores, compiles, orders, and caches CSS in `BREAKDANCE_MODE === 'oxygen'`:

### Cascade & Caching Order (`render/capture-wordpress-output.php`, `mcp/tools/post-css.php`)

1. `normalize` (`modern-normalize.min.css` or `normalize.min.css`)
2. `global-default-stylesheets`
3. `elements-dependencies` (library CSS + Google Fonts)
4. `elements-defaults` (`post-<id>-defaults.css` / `elements.css`)
5. `global-settings` (`global-settings.css`)
6. `presets` (`presets.css`)
7. **`oxy-selectors` (`selectors.css`)** — compiled from global `oxygen_oxy_selectors_json_string` via `Breakdance\BreakdanceOxygen\Selectors\cssForSelectors()` and `selectors.twig`, filtered through `breakdance_oxy_selectors_css`. Every selector's pre-rendered CSS is also cached individually by selector `id` in `uploads/oxygen/css/oxy-selectors.json`.
8. `selectors` (`legacy-selectors.css`, legacy Breakdance classes)
9. `variables` (`variables.css`)
10. **`all-rendered-posts` (`post-<id>.css`)** — compiled per post from `$renderedNodes['cssRules']` (`render/cache.php:86`) and loaded last.

### Why Unmodified Oxygen 6.2.3 Has No Native Visually-Editable Per-Page CSS Store

| Mechanism | Lands in | Per-page cached? | Visually editable in Oxygen 6.2.3 Builder? | Zero plugin runtime dependency? | Verdict |
|---|---|---|---|---|---|
| `OxygenElements\*` `properties.design` (`Container`, `Text`, `Image`, `TextLink`, `ContainerLink`, `SvgIcon2`) | **Nowhere (0 bytes)** | No | **No** — all six define `designControls() = []`, empty `css.twig`, and `OxyTabsAndControls` hides the Design tab. Even 0.9.1-beta's ~40k `properties.design` leaves emitted 0 bytes in Oxygen 6.1/6.2. | Yes | **Dead / non-functional** |
| Universal Breakdance `settings.advanced.wrapper` / `wrapper_hover` / `settings.advanced.css` (`universal-controls/advanced.php:137`) | `post-<id>.css` | Yes | **No** — `advanced.php:123` strips `cssControls()` and `wrapperStylesControls()` when `BREAKDANCE_MODE === 'oxygen'`. Because `post-<id>.css` loads *after* `selectors.css`, invisible wrapper styles silently override any visible Oxygen class the user later adds. | Yes | **Rejected (invisible & uneditable)** |
| `OxygenElements\CssCode` (`CSS_Code/css.twig`) | `post-<id>.css` | Yes | **No (code block)** — raw CSS textarea only; clicking elements shows blank visual controls. | Yes | **Rejected for element styles (code block)** |
| `settings.override_variables` (`variables/template/element.twig`) | `post-<id>.css` | Yes | Only overrides existing global CSS variables (`variables.css`), not arbitrary properties. | Yes | **Not a general style store** |
| **Oxygen Selectors (`oxygen_oxy_selectors_json_string`)** | `selectors.css` (global) | **No** (single site-wide file) | **Yes** — the *only* visual styling UI (`OxyClassProperties`) for `OxygenElements\*`. Styling an unclassed element auto-creates a global class (`container-1`). | Yes | **Only visually-editable store in Oxygen 6.2.3** |

**Conclusion:** In unmodified Oxygen 6.2.3, no built-in storage mechanism simultaneously delivers 0-byte growth in on-disk `selectors.css`, full visual editability without code blocks, and zero front-end code.

## 2. CSS-B Design: Native Selectors + Exact-Order Per-Page Delivery

To satisfy native editability, zero code blocks, zero visual breakage on plugin deactivation, and the per-page transferred CSS target:

1. **Storage stays 100% native Oxygen selectors (`oxygen_oxy_selectors_json_string`).**
   - Every element keeps full visual controls (Layout, Spacing, Size, Typography, Background, Borders, Effects, Custom CSS, responsive breakpoints, nested `:hover`/`:focus-visible`/`::before`/combinators).
   - Oxygen's on-disk `selectors.css` remains intact as a zero-dependency fallback: deactivating or uninstalling the plugin immediately reverts to stock `selectors.css` with **0 visual regression**.
2. **Placement classification (`OxyHtmlConverter\Css\LocalCssPlacement`):**
   - `promotionThreshold($totalImportedPages)` / `shouldPromoteToShared($refCount, $totalImportedPages)` implement the prevalence promotion policy (`max(5, ceil(25% of imported pages))`, filterable via `oxy_html_converter_shared_promotion_threshold`). Selectors with `1 <= refCount < threshold` stay per-page `local`, preventing site-wide shared CSS from growing to hundreds of KB at N=500 from coincidental 2-page matches.
   - `classifySelectorPlacement($registry, $journals, $storeSelectors, ?int $promotionThreshold = null)` classifies every live Oxygen selector into:
     - `local`: plugin-managed selector below the promotion threshold (delivered only on pages referencing it via `ohc-post-<id>-selectors.css`).
     - `shared`: plugin-managed selector meeting the promotion threshold (or orphaned managed selector with 0 recorded journals, failing safe).
     - `unmanaged`: any user/site selector never created by this plugin (always preserved globally in exact cascade order).
   - `promoteSelectorToShared()` and `demoteSelectorToLocal()` provide pure state transitions for CSS-C / integrator.
   - `resolvePostSelectorIds()` resolves every selector ID required by a rendered post: `meta.classes` IDs, inline HTML/rich-text/SVG class tokens, journal records, complex/combinator `custom` selectors referencing those classes, and transitive `@keyframes` closure. Oxygen nests responsive breakpoints, `:hover`, `:focus-visible`, `::before`/`::after`, and child combinators under the parent class's single selector ID in `oxy-selectors.json`, so all of them travel together automatically.
3. **Exact-order splitting (`OxyHtmlConverter\Css\LocalCssSplitter`):**
   - Consumes Oxygen's own pre-rendered per-selector cache (`uploads/oxygen/css/oxy-selectors.json`) — zero Twig re-rendering, zero parser drift.
   - `buildSiteSharedCss()` builds `ohc-site-selectors.css` (unmanaged + shared selectors only; a page with unique styles adds **0 bytes**).
   - `buildUnmanagedOnlyCss()` builds `ohc-unmanaged-selectors.css` (user/site selectors only; **0 bytes** of plugin CSS on non-imported pages).
   - `buildPostScopedCss()` builds `ohc-post-<id>-selectors.css` as an **exact-order subsequence** of `selectors.css` (all unmanaged selectors + only the plugin selectors needed by the rendered post(s)), preserving exact cascade order even when a user adds a manual class after an imported class.
4. **Fail-safe delivery (`OxyHtmlConverter\Css\LocalCssDelivery`):**
   - Hooks Oxygen's first-party `breakdance_oxy_selectors_css` filter (`render/capture-wordpress-output.php:306`), lazy-loaded in `Plugin.php` so front-end boot never loads `Import/` or `Admin/` classes.
   - Pins every cached bundle to Oxygen's exact `selectors.css?v=<md5>` hash, automatically rebuilding on any Oxygen selector save or CSS cache regeneration.
   - Reads all rendered post IDs (main post + header/footer templates + global blocks + components) from `ScriptAndStyleHolder::getInstance()->getPostsGeneratedCssFilePaths()`.
   - Invalidates automatically on import/undo/cleanup, `_oxygen_data` meta updates, `oxygen_oxy_selectors_json_string` updates, and post deletion.
   - Skips admin and Oxygen Builder iframe requests; fails safe to Oxygen's untouched `<link>` tag on any missing cache or write error.

## 3. What Cannot Be Local (and Why)

- **Unmanaged (user/site) selectors:** Always included on every page because users may target arbitrary markup, third-party widgets, or dynamic content outside `_oxygen_data`.
- **On-disk fallback `selectors.css`:** Oxygen's own `generateCacheForGlobalSettings()` writes every selector in `oxygen_oxy_selectors_json_string` to `selectors.css` on disk. Removing local selectors from `oxygen_oxy_selectors_json_string` would remove them from Oxygen Builder's UI (`OxyClassProperties`) and break pages on plugin deactivation.
- **Global `:root` CSS variables (`variables.css`):** Oxygen stores variables in a single global `variables.css` file; per-page variable splitting is separate from selector splitting.
- **Non-breakpoint `@media`, `@import`, `@font-face`, `@property`:** Already emitted per-page via `leftoverCss` -> `post-<id>.css`.

## 4. Integration Contract (CSS-A / CSS-C / CSS-D)

- **CSS-A (Shared):** Deduplicating classes across imports raises their reference counts; only signatures crossing `LocalCssPlacement::promotionThreshold($totalImportedPages)` (`max(5, 25% of imported pages)`) enter `ohc-site-selectors.css`, while `buildPostScopedCss()` still ships only the exact classes referenced by each page view.
- **CSS-C (Zero orphans):** `Plugin.php` listens on CSS-C's `ohc_style_placement_transitions` action via `LocalCssDelivery::handlePlacementTransitions($combinedPlan, $postId, $mode)`. Because CSS-B keeps 100% native Oxygen selectors in the store and delivers per-page slices from `oxy-selectors.json`, any promotion, demotion, stash, restoration, or removal is a clean atomic manifest/bundle rewrite with zero DOM/tree rewrite risk.
- **CSS-D (Budget):**
  - CSS-B does **not** move styles into `<style data-ohc-local>` or inline `style=""` (which Oxygen 6.2.3 drops/hides); its carrier is Oxygen's native selector store sliced per-page via `LocalCssDelivery` (`ohc-post-<id>-selectors.css`, `ohc-site-selectors.css`, `ohc-unmanaged-selectors.css`).
  - To model CSS-B in `bench/css-budget/simulate-oxygen-store.php`: classify all plugin-managed selectors using `LocalCssPlacement::classifySelectorPlacement($registry, $journals, $storeSelectors)` (default threshold `max(5, 25% of N)`), attribute non-promoted (`STATE_LOCAL`) selectors to per-page delivery (`postScopedSelectorsCss`), and attribute only promoted (`STATE_SHARED`) + unmanaged selectors to `siteSharedCss` (`ohc-site-selectors.css`).
  - Live calibration on `oxytest.lab` (58 pages): Oxygen's rendered `selectors.css` expansion factor over compiler dialect CSS is `735,730 / 704,423 = 1.0444x` (and per-page `ohc-post-<id>-selectors.css` is byte-for-byte identical to Oxygen's `oxy-selectors.json` slices, with exact 1.000x ratio to Oxygen's selector CSS).
  - Inspect `ohc_local_css_manifest` (or call `(new LocalCssDelivery())->rebuildManifestAndSiteBundles()`) for exact `promotionThreshold`, `counts` (`local`, `shared`, `unmanaged`), and bundle byte sizes (`siteSharedBundle`, `unmanagedBundle`, `bundles`).
