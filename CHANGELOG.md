# Changelog

All notable changes to this project will be documented in this file.

## [1.0.0-beta.1] — 2026-12-09

### Changed (Reshaped Architecture)
- Replaced the legacy server-side PHP conversion and Oxygen persistence stack with a **browser-side HTML/CSS/Tailwind compiler** (`compiler/ohc-compiler.js`) paired with a **server-side sanitisation and import bridge** (`src/Import/`) that delegates document, selector, and variable persistence to Oxygen Builder 6.2+'s first-party `html-to-page` importer.
- Raised minimum requirements to **WordPress 6.9+**, **PHP 8.2+**, and **Oxygen Builder 6.2+** (Oxygen mode with **Agents & MCP** enabled).
- Pages imported by `1.0.0-beta.1` store styles natively in Oxygen selectors and a single native `OxygenElements\CssCode` element for leftover CSS, eliminating any runtime dependency on this plugin.

### Added
- Single-screen admin tool at **Tools → HTML to Oxygen** (also linked under the Oxygen menu when present; legacy `?page=oxy-html-converter-tool` bookmarks redirect automatically for authorized users) with vanilla JS/CSS (no jQuery), Chromium-only beta browser detection, HTML paste/file upload, collapsed Advanced options (**Tailwind + icon libraries** and **None** script policies; `--scripts=all` kept experimental in CLI only), two-stage isolated sandbox compiler, single unified dialect preview (`sandbox=""`, scaled across `1440 / 1100 / 900 / 600 / 390px`), parent-verified payload report (external hosts incl. `//` and `image-set()`, relative URLs, failed resources with explicit "Continue anyway" import gate), searchable target selector, opt-in replace, idempotency protection, and selective one-level undo.
- Slim AJAX controller (`src/Ajax/ImportController.php`): `oxy_html_import_compiled`, `oxy_html_undo_import`, `oxy_html_search_targets`, and `oxy_html_site_info` (including versioned vendor host reset stylesheet URL).
- WordPress 6.9+ Abilities (`src/Abilities/ImportAbilities.php`) under category `oxygen-html-converter`: `oxygen-html-converter/import-compiled` and `oxygen-html-converter/undo-import`, exposed to MCP and marked destructive, enforcing runtime target post-type allowlists and `edit_post`.
- Independent server-side `DialectSanitizer` + streaming `CssTokenizer` (inductive complex-selector subject scoping rejecting sibling combinator/nesting/`@scope`/`@layer` escapes, `@property`/`@counter-style` prefixing, `@font-face` disclosure, protocol-relative `//` normalization to `https://`, `image-set()`/`src()` URL validation, web-font `@import` host allowlist filterable via `oxy_html_converter_allowed_import_hosts`, safe sanitized `data:image/svg+xml` in CSS image properties only), diff-based `ImportJournal` (`_ohc_import_journal`, `ohc_import_pending`, `ohc_selector_registry`) with creation-signature reuse of user-edited shared classes, cross-post ownership tracking, unowned selector conflict rejection (HTTP 409), and index-preserving rollback.
- Compiler hardening & fidelity: prototype-cached DOM access (immune to DOM clobbering), RTL `dir`/`lang` & logical-property fidelity, deterministic generic-keyword font and CSS-wide `revert` form-control seeding (never baking OS font names or UA pixel metrics), body-margin preservation, open shadow-DOM flattening, `<summary>`/`<details>`/`<dialog>` and `white-space: pre*` preservation, relative URL reporting (`--base-url` in CLI), failed-resource reporting (`--allow-failed-resources` in CLI), and shared DOM-based preprocessing between Admin UI and CLI.
- Authoritative `PluginStorage` inventory used by `uninstall.php` to remove all plugin-owned 0.9.x and 1.0+ options, post meta, user meta, and transients while never touching Oxygen trees (`_oxygen_data`) or global selectors/variables.
- Read-only `src/Legacy/LegacyStyleEmitter.php` with per-user dismissible admin notice (auto-hiding when no legacy data remains) and automatic retirement of per-post 0.9.x `_oxy_html_converter_page_styles` into the import journal on re-import (restored on undo).
- Compatibility warning notice when an older `0.9.x` Oxygen HTML Converter Pro add-on is active alongside `1.0`.
- Playwright CLI (`bin/ohc-compile.cjs` in source repository), compiler test suite (`tests/compiler/`), visual/dialect-lint harness (`tests/visual/`), headless admin UI & hostile-page regression harness (`tests/admin-ui/`), and compiler bundle freshness test.

### Removed
The following `0.9.x` features, storage handlers, and hooks were removed because Oxygen 6.2's first-party importer owns persistence and the legacy stack drifted from Oxygen 6.2, dropped page CSS/variables in UI paths, and wrote base Tailwind utilities to unrendered `properties.design` paths:
- **0.9.x import rollback & manifests** (`oxy_html_rollback_import`, `_oxy_html_converter_previous_oxygen_data`, `_oxy_html_converter_import_manifest`; replaced by 1.0 selective diff-journal undo `_ohc_import_journal`).
- **Builder `Ctrl+V` paste interception** and **builder import modal** (could not safely persist full CSS/variables and raced with open builder saves).
- **Batch conversion endpoint** (`oxy_html_batch_convert`).
- **Site-kit and brand-library import** (`SiteConfigurationImporter`, `BrandLibraryRepository`, `oxy_html_converter_site_kit_manifests`).
- **Component auto-extraction** (`ComponentDetector`, `DesignDocumentBuilder`).
- **WindPress class mode and cache reset** (`WindPressCacheResetService`, WindPress settings).
- **Oxygen 6.1 support** and custom Oxygen storage/schema adapters (`TreeBuilder`, `ElementMapper`, `HtmlParser`, `StyleExtractor`, `OxygenSixStorageAdapter`, `OxygenPageImporter`, `OxygenSchemaValidator`, contract JSONs).
- **Plugin settings page** (`register_setting` options for old class/element mapping modes).
- **Obsolete hooks removed**: `oxy_html_converter_before_boot`, `oxy_html_converter_loaded`, `oxy_html_converter_core_init`, `oxy_html_converter_builder_script_data`, `oxy_html_converter_after_enqueue_builder_scripts`, `oxy_html_converter_feature_flags`, `oxy_html_converter_convert_response`, and internal hooks from deleted `TreeBuilder`/`Ajax`/`Services` classes. (`oxy_html_converter_required_capability` is kept; `oxy_html_converter_import_requires_unfiltered_html` is available for multisite control.)

## [0.9.1-beta] — 2026-09-06

### Changed
- Add explicit Oxygen 6.1.3 runtime support and experimental 6.2.0-beta.8 support while retaining the 6.1.0 schema fixture provenance and rejecting unvalidated versions.
- Refresh development dependencies, including PHPStan 2, Playwright and patched PHP coding standards tools; retain runtime input validation and the existing static-analysis level.
- Use `oxyconvo.lab` as the canonical staging host and add a live gate exercising production conversion, import, readback, rendering and rollback.

### Fixed
- Preserve UTF-8 documents without charset metadata, CSS custom-property case, quoted delimiters, nested media semantics and `!important` fallback declarations.
- Match CSS combinators correctly and bound adversarial selector/media processing without discarding the original fallback CSS.
- Bind applicable design tokens to native Oxygen properties without treating diagnostic or unused source values as missing runtime bindings.
- Distinguish repeated components by complete descendant structure and class/role identity, preventing invalid property targets and cross-component name collisions.
- Match component preview settings to the shipped Builder decoder (`acfFlexibleFieldRow` is numeric or null) and validate before persistence. Previously imported components with an invalid string row require rollback and reimport; the importer does not silently rewrite existing global components.
- Verify persisted Oxygen documents and import manifests, preserve escaped rollback data, and reject duplicate node IDs or colliding next-node IDs.
- Reject executable markup and dangerous rendered URLs at import boundaries, and prevent mixed-case closing style tags from escaping generated CSS containers.
- Return a client error for malformed HTML request types, preserve batch input escaping, and show consistent conversion element counts in the admin audit.
- Remove rejected CSS image URLs from native properties and selectors while retaining their source strings in diagnostic reports.
- Preserve valid CSS variable syntax inside compound selector expressions such as `clamp()`, `calc()` and gradients.
- Split margin/padding shorthand only at top-level whitespace, preserving complete function arguments and preventing invalid generated declarations.
- Keep pastes into the parent Builder modal inside its textarea and ignore duplicate submissions during an import.
- Regenerate selector CSS from freshly persisted data when native Oxygen cache generation retains an earlier selector snapshot in the same request.

## [0.9.0-beta] — 2026-07-23

### Added
- Core extension hooks for add-ons and Pro integrations.
- Open Core documentation in `docs/OPEN_CORE.md`.
- Pro starter scaffold in `scaffolds/oxygen-html-converter-pro`.
- API contract version constant `OXY_HTML_CONVERTER_API_VERSION`.
- Repository `LICENSE` file (GPL-2.0-or-later).
- GitHub issue templates and release checklist.
- GitHub community health files, CI/release badges, support routing, and reproducible WordPress.org artwork verification.
- Builder-safe document tree serializer for Oxygen documents.
- Public `SECURITY.md` policy.
- Supported scope documentation in `docs/SUPPORTED_SCOPE.md`.
- Release notes and an upgrade guide for `0.9.0-beta`.
- Stable fixture index and local fixture audit covering supported, unsupported, fallback, site-kit, and release-gate fixtures.
- Live Builder/browser smoke gate for Docker-backed Oxygen imports, Builder save/reopen, editability signals, selector/template/component checks, and failure artifacts.
- Visual review gate with targeted frontend smoke checks and capture-failure artifacts.
- Release hygiene checks for docs, fixture metadata, package scripts, and release readiness.
- Allowlist-driven release build script with Composer no-dev staging, ZIP content verification, and SHA256 output.
- Fallback CSS measurement script and baseline artifact for publication-readiness performance evidence.

### Changed
- Builder script localization now supports feature flag/filter injection.
- AJAX responses now pass through extension filters.
- Core/API documentation now lists all exported extension hooks.
- Public release documentation now identifies the current `v0.9.0-beta` release line.
- AJAX convert and batch responses now expose builder-safe `documentTree` and `documentJson` payloads.
- Core Safe Mode is now the documented default: supported structures target native/no-code output, while executable JavaScript fallback requires explicit unsafe opt-in.
- Unsupported forms, dynamic data, WooCommerce, advanced component patterns, and Pro/future scope are reported instead of silently guessed.
- Tailwind-like utilities are treated as Core source hints or safe fallback CSS; Tailwind runtime preservation, WindPress class mode, config parsing, and cache reset are Pro/advanced scope.
- Release checklist and DOD now use current M8 commands: PHPUnit, PHPStan, PHPCS, JS, fixture audit, Docker sync, live smoke, visual smoke, `npm run check`, and release verify.
- Polyfill documentation now reflects the PHP 8.2+ runtime requirement instead of PHP 7.4 compatibility.
- WordPress.org metadata now documents the planned numeric `0.9.0` stable-tag promotion for the public beta channel.
- Missing-Oxygen guidance is shown only to administrators who can activate plugins and can be dismissed.
- Runtime compatibility checks now match the documented and contract-tested Oxygen Builder 6.1.0 minimum.

### Fixed
- Prevented Safe Mode imports from leaving JS-controlled hidden reveal content invisible after stripped runtime code.
- Removed stale Builder 500/bootstrap guidance from current skill docs and moved it to historical troubleshooting.
- Updated fixture live-smoke metadata from pending M8-03 status to current passed M8-03 evidence.
- Clarified Maximus site-kit proof documents as examples instead of generic Core acceptance rules.
- Uninstall cleanup now removes the one-time cache-refresh notice and documents the runtime dependency of retained converter page CSS.
- WordPress.org readme validation now accepts the required numeric stable tag for prerelease plugin versions.

## [0.8.0-beta] — 2025-02-11

### Added
- Animation detection service (`AnimationDetector`)
- Heuristics service for smarter element mapping (`HeuristicsService`)
- Element types registry (`ElementTypes`)
- Output validation (`OutputValidator`)
- Component detection service (`ComponentDetector`)
- Icon detection service (`IconDetector`)
- Environment service for host CMS/framework detection (`EnvironmentService`)
- CSS Grid detection (`GridDetector`)
- CSS parser service (`CssParser`)
- Class strategy service for Tailwind/utility-first handling (`ClassStrategyService`)
- Conversion report system (`ConversionReport`)
- PHP 7.4 polyfills for broad hosting compatibility
- Contributing guidelines in README

### Changed
- Restructured source into `Services/`, `Report/`, and `Validation/` directories
- Updated Oxygen 6 detection to support RC1 and Breakdance-based builds
- Marked as beta — seeking community feedback before v1.0

### Fixed
- PHP 7.4 compatibility (union types, `str_starts_with` polyfill)
- AJAX input validation limits (single conversion: 1 MB; batch: 50 items max, 500 KB per item, 5 MB total)
- Removed routine debug `error_log()` noise from normal conversion flow

## [0.1.0] — 2024-12-01

### Added
- Initial release
- HTML → Oxygen Builder 6 element conversion
- Inline style extraction and mapping
- Class and ID preservation
- Event handler → Oxygen Interactions conversion
- JavaScript function transformation
- Tailwind CSS class detection
- Framework detection (Alpine.js, HTMX, Stimulus.js)
- Admin page (Tools → Oxygen HTML Converter)
- Builder integration (Ctrl+V paste, Ctrl+Shift+H import modal)
