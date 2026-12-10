# Per-View Page CSS Delivery

## What It Does

Oxygen Builder compiles every selector in `oxygen_oxy_selectors_json_string` into a single site-wide render-blocking `selectors.css` file. As you import dozens or hundreds of HTML pages, every `.ohc-*` class from every page accumulates in `selectors.css` and ships on every front-end request.

`OxyHtmlConverter\Css` keeps every imported selector as a 100% native Oxygen selector (no code blocks, full visual controls in Oxygen Builder), while slicing what is actually delivered on front-end views:

1. **Managed-selector index (`PageCssIndex`):** Built only during admin, import, undo, cleanup, builder selector-save, or plugin activation requests — never on a front-end view. It stores:
   - `ohc_page_css_index` (non-autoloaded): schema version, 12-hex revision token, managed selector IDs, managed class `name => id`, attributable managed custom selectors `id => selector text`, and managed `@keyframes` `name => id`.
   - `ohc_page_css_rev` (autoloaded): the 12-hex revision token alone so front-end hits require zero DB queries.
   - Managed custom selectors that reference no managed class and are not `@keyframes` rules are omitted from the managed set so they are always shipped.
2. **Front-end delivery (`PageCssDelivery`):** Lazily hooks Oxygen's `breakdance_oxy_selectors_css` filter and replaces the `<link>` to `selectors.css` with a stable per-view bundle built as an exact-order subsequence of Oxygen's own per-selector cache (`oxy-selectors.json`):
   - **All unmanaged (user/site) Oxygen selectors** in their original cascade order, plus
   - **Only the plugin-managed selectors needed** by the post(s) rendered on that view (direct `meta.classes` IDs, legacy class lists, `CssCode` elements, inline HTML/SVG `class="..."` attributes, `_ohc_import_journal` entries, fixed-point custom-selector closure, and `@keyframes` referenced by `animation`/`animation-name`).
3. **Cache safety & CDN compatibility:**
   - Bundle filenames are stable per rendered post set (`ohc-post-<id>.css`, `ohc-posts-<ids|hash>.css`, or `ohc-site.css` when no rendered post needs a managed selector).
   - Each bundle starts with a `/*ohc:<32-hex-key>*/` header computed from Oxygen's `selectors.css?v=` hash, `ohc_page_css_rev`, and the raw `_oxygen_data` and `_ohc_import_journal` post meta hashes.
   - **Cache hits** read only the first 80 bytes of the bundle file (zero DB queries, zero JSON decoding, and zero loading of `src/Import`, `src/Admin`, `src/Ajax`, `src/Abilities`, or `src/Legacy`).
   - **Cache misses** atomically replace the bundle in place via temp file + `rename()` and never delete bundles on invalidation, so page caches and CDNs referencing older `?v=` query strings never receive a 404. Only permanent post deletion (`before_delete_post`) removes a post's own `ohc-post-<id>.css`, and `uninstall.php` removes all `ohc-*.css` bundles and both options.

## Fail-Safe Guarantee

Oxygen's own `oxygen_oxy_selectors_json_string`, `oxy-selectors.json`, and `selectors.css` are never modified by this module.

- Deactivating or uninstalling the plugin immediately restores stock Oxygen `<link rel="stylesheet" href=".../selectors.css?v=...">` delivery with zero visual breakage.
- Admin pages, Oxygen Builder/iframe requests, missing/unwritable cache directories, missing/mismatched index or `oxy-selectors.json`, unparseable tags, or any thrown `Throwable` all return Oxygen's original `<link>` tag byte-for-byte.

## Disabling Per-View Delivery

Add this snippet (for example in a must-use plugin or theme `functions.php`) to serve Oxygen's stock `selectors.css` on every front-end request without deactivating the plugin:

```php
add_filter('oxy_html_converter_page_css_enabled', '__return_false');
```

## Known Limits

- **Classes injected outside the Oxygen tree:** If a shortcode, dynamic callback, third-party widget, or client-side AJAX response outputs an `.ohc-*` class name that does not appear in any rendered post's `_oxygen_data` or `_ohc_import_journal`, that class will not be included in that view's bundle. Disable per-view delivery via `oxy_html_converter_page_css_enabled` or use an unmanaged Oxygen class for such markup.
- **Unmanaged (human) CSS is repeated in each per-post bundle:** To preserve Oxygen's exact cascade order (so a human selector created after a plugin selector still overrides it) in a single stylesheet request, all unmanaged selectors are included in each `ohc-post-<id>.css` file rather than split into a separate shared file. Sites with very large unmanaged selector libraries trade a small amount of cross-page browser-cache duplication for exact cascade fidelity.
- **On-disk `selectors.css` still grows:** Because all imported selectors remain native Oxygen selectors for Oxygen Builder editing and zero-dependency deactivation fallback, Oxygen's on-disk `uploads/oxygen/css/selectors.css` (and `oxygen_oxy_selectors_json_string`) still grows with total imported selectors — per-view delivery prevents that growth from shipping to front-end visitors.
