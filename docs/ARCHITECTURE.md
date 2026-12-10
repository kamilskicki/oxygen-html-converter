# Architecture

HTML Importer for Oxygen (`1.0.0-beta.1`) is a browser-side HTML/CSS/Tailwind dialect compiler paired with a server-side sanitisation and import bridge to Oxygen Builder 6.2+'s first-party `html-to-page` importer.

## Pipeline

```text
Foreign HTML (paste / upload / CLI)
  │
  ▼
Browser Compiler (compiler/ohc-compiler.js inside sandbox="allow-scripts" iframe or Playwright CLI)
  ├─ Evaluates CSS cascade, Tailwind CDN JIT, @layer, @supports, media queries across Oxygen bands
  ├─ Resolves cascade per element into one synthesized class per distinct style signature
  ├─ Separates dialect CSS (single-class rules, exact max-width breakpoints, renamed @keyframes)
  │  from leftover CSS (allowlisted web font @import, used @font-face, prefixed @property, verbatim @media)
  └─ Produces ONE unified dialect HTML + { css, leftoverCss, report } (preview derives directly from dialect HTML)
  │
  ▼
Server Bridge (src/Import/ via AJAX or WordPress Abilities)
  ├─ DialectPayload: enforces type and byte-size limits
  ├─ DialectSanitizer + CssTokenizer: independent server-side HTML/SVG/CSS sanitisation, subject scoping & @import allowlist
  ├─ ImportService (under Oxygen's re-entrant design lock):
  │   ├─ Consults ohc_selector_registry + journals to reuse user-edited shared classes untouched and reject real collisions
  │   ├─ Stamps data-ohc-import marker on the root wrapper
  │   ├─ Replaces previous marked subtree on opt-in replace, carrying forward owned record hashes
  │   │  and pruning unreferenced unmodified selectors/variables
  │   ├─ Calls Oxygen's first-party oxygen/html-to-page ability (or locked breakdance_ability_html_to_page)
  │   ├─ Appends leftover CSS into one native OxygenElements\CssCode element inside the wrapper
  │   └─ Records a targeted diff journal (_ohc_import_journal) and creation signatures (ohc_selector_registry) for selective undo, reuse, and crash recovery
  └─ Rollback reverts partial tree and design-store diffs on any post-snapshot failure
```

## Components

- `compiler/src/*.js` -> built into `compiler/ohc-compiler.js` (`window.OHCCompiler.compile`) via `node bin/build-compiler.cjs`.
- `compiler/host/modern.css`, `compiler/host/classic.css` — host reset references matching Oxygen's Modern Normalize / classic Normalize modes.
- `bin/ohc-compile.cjs` — Playwright CLI for headless compilation and batch corpus testing.
- `src/Import/` — server bridge (`DialectPayload`, `DialectSanitizer`, `CssTokenizer`, `OxygenRuntime`, `ImportJournal`, `ImportService`, `ImportTarget`, `ImportResult`).
- `src/Admin/ToolPage.php` + `assets/js/admin-{sandbox,report,app}.js` + `assets/css/admin.css` — single-screen admin UI (`Tools → HTML Importer for Oxygen`).
- `src/Ajax/ImportController.php` — `oxy_html_import_compiled`, `oxy_html_undo_import`, `oxy_html_search_targets`, `oxy_html_site_info`, `oxy_html_unused_selectors_preview`, `oxy_html_unused_selectors_remove`, `oxy_html_unused_selectors_restore`.
- `src/Abilities/ImportAbilities.php` — WordPress 6.9+ Abilities (`oxygen-html-converter/import-compiled`, `oxygen-html-converter/undo-import`, `oxygen-html-converter/list-unused-classes`, `oxygen-html-converter/remove-unused-classes`).
- `src/Legacy/LegacyStyleEmitter.php` — read-only runtime CSS emitter for pages imported by `0.9.x` (`_oxy_html_converter_page_styles` and `oxy_html_converter_global_styles`). New `1.0+` imports never write to these stores and do not depend on the plugin at runtime.
