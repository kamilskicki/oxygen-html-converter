# Changelog

All notable changes to this project will be documented in this file.

## [Unreleased]

### Changed
- Lazy-load import, admin, AJAX, WordPress Abilities, and legacy style services on first use instead of constructing them eagerly on `plugins_loaded`, cutting plain front-end PHP boot from 11 files (~542 KB / ~2.04 MiB) to 2 files (~20 KB / ~0.10 MiB) while avoiding unnecessary legacy option lookups when no 0.9.x data is present.

## [1.0.0-beta.1] — 2026-12-09 (Closed Beta)

### Breaking changes
The `1.0.0-beta.1` closed beta reshapes the plugin around a browser-side HTML/CSS/Tailwind compiler and Oxygen Builder 6.2+'s first-party `html-to-page` importer. The following `0.9.x` features, endpoints, hooks, and runtime targets were removed as breaking changes:
- **Oxygen 6.1 and older support removed**: Requires **WordPress 6.9+**, **PHP 8.2+** (`dom` + `libxml`), and **Oxygen Builder 6.2+** running in Oxygen mode with **Oxygen → Settings → Agents & MCP** enabled. Sites on Oxygen 6.1 or older must stay on the `0.9.x` release line. Custom Oxygen storage/schema adapters (`TreeBuilder`, `ElementMapper`, `HtmlParser`, `StyleExtractor`, `OxygenSixStorageAdapter`, `OxygenPageImporter`, `OxygenSchemaValidator`, contract JSONs) were removed.
- **Builder `Ctrl+V` paste and builder import modal removed**: Replaced by the dedicated **Tools → HTML Importer for Oxygen** admin screen (legacy `?page=oxy-html-converter-tool` bookmarks redirect automatically for authorized users).
- **Batch conversion removed**: The `oxy_html_convert_batch` endpoint and batch conversion handlers were removed.
- **Site-kit and brand-library import removed**: Removed `SiteConfigurationImporter`, `BrandLibraryRepository`, `oxy_html_converter_site_kit_manifests`, and `oxy_html_save_brand_library`.
- **Component auto-extraction removed**: Removed `ComponentDetector` and `DesignDocumentBuilder`.
- **WindPress class mode and cache reset removed**: Removed `WindPressCacheResetService` and all WindPress settings/modes.
- **0.9.x rollback snapshots and manifests removed**: Removed `oxy_html_rollback_import`, `_oxy_html_converter_previous_oxygen_data`, and `_oxy_html_converter_import_manifest` (replaced by 1.0 selective diff-journal undo in `_ohc_import_journal`).
- **Plugin settings page removed**: Removed `register_setting` options for legacy class/element mapping modes.
- **"Run all scripts" admin UI option removed**: Admin analysis supports only **Tailwind + icon libraries** (default) and **None** (`--scripts=all` remains experimental in the source-repository CLI `bin/ohc-compile.cjs` only).
- **Non-Chromium and iOS/iPadOS browsers unsupported in admin screen during beta**: The **Tools → HTML Importer for Oxygen** screen requires required sandbox primitives and a Chromium-based engine (desktop/Android Chrome, Edge, Brave, Opera, or Chromium) for deterministic CSSOM compilation; Firefox, Safari, and all iOS/iPadOS browsers (which run WebKit regardless of UA brand) display a notice and disable Analyze/Import.
- **Removed AJAX endpoints (`wp_ajax_*`)**:
  - `oxy_html_convert`
  - `oxy_html_convert_preview`
  - `oxy_html_convert_batch`
  - `oxy_html_save_selectors`
  - `oxy_html_import_page`
  - `oxy_html_rollback_import`
  - `oxy_html_save_brand_library`
- **Removed action hooks (`do_action`)**:
  - `oxy_html_converter_before_boot`
  - `oxy_html_converter_loaded`
  - `oxy_html_converter_core_init`
  - `oxy_html_converter_after_enqueue_builder_scripts`
  - `oxy_html_converter_conversion_exception`
  - `oxy_html_converter_batch_exception`
  - `oxy_html_converter_save_selectors_exception`
  - `oxy_html_converter_import_page_exception`
  - `oxy_html_converter_rollback_import_exception`
  - `oxy_html_converter_save_brand_library_exception`
  - `oxy_html_converter_preview_exception`
  - `oxy_html_converter_windpress_cache_reset`
- **Removed filter hooks (`apply_filters`)**:
  - `oxy_html_converter_expose_error_details`
  - `oxy_html_converter_convert_options`
  - `oxy_html_converter_batch_options`
  - `oxy_html_converter_preview_options`
  - `oxy_html_converter_builder_script_data`
  - `oxy_html_converter_batch_response`
  - `oxy_html_converter_conversion_audit`
  - `oxy_html_converter_convert_response`
  - `oxy_html_converter_design_document`
  - `oxy_html_converter_feature_flags`
  - `oxy_html_converter_import_plan`
  - `oxy_html_converter_skip_cli_cache_refresh`
  - `oxy_html_converter_cache_generator`
  - `oxy_html_converter_preview_response`
  - `oxy_html_converter_tree_builder`
  - `oxy_html_converter_ui_config`
  - `oxy_html_converter_windpress_cache_reset_enabled`
  - `oxy_html_converter_conversion_result`
  - *(Kept: `oxy_html_converter_required_capability`. Added: `oxy_html_converter_import_requires_unfiltered_html`, `oxy_html_converter_allowed_import_hosts`.)*

### Defaults & Beta Notes
- **Closed beta**: `1.0.0-beta.1` is released as a closed beta targeting Oxygen Builder 6.2+.
- **1px breakpoint snapping (default on)**: Width media queries within 1px of Oxygen's registered breakpoints (e.g. `max-width: 768px` vs Oxygen's `767px`) snap to Oxygen's band by default and are listed in the report. Opt out via **Strict breakpoints** in Advanced options (or `--strict-breakpoints` in the CLI).
- **`unfiltered_html` required (default on)**: Importing, undoing, and cleaning up unused classes require the `unfiltered_html` capability by default (filterable via `oxy_html_converter_import_requires_unfiltered_html`, default `true`) in addition to `oxy_html_converter_required_capability` (default `manage_options`).

### Changed (Reshaped Architecture)
- Renamed the plugin display name to **HTML Importer for Oxygen** for WordPress.org trademark compliance (plugin slug `oxygen-html-converter`, text domain, PHP namespace, constants, option/meta keys, AJAX/ability namespaces, and menu slugs remain unchanged).
- Replaced the legacy server-side PHP conversion and Oxygen persistence stack with a **browser-side HTML/CSS/Tailwind compiler** (`compiler/ohc-compiler.js`) paired with a **server-side sanitisation and import bridge** (`src/Import/`) that delegates document, selector, and variable persistence to Oxygen Builder 6.2+'s first-party `html-to-page` importer.
- Raised minimum requirements to **WordPress 6.9+**, **PHP 8.2+**, and **Oxygen Builder 6.2+** (Oxygen mode with **Agents & MCP** enabled).
- Pages imported by `1.0.0-beta.1` store styles natively in Oxygen selectors and a single native `OxygenElements\CssCode` element for leftover CSS, eliminating any runtime dependency on this plugin.

### Added
- Single-screen admin tool at **Tools → HTML Importer for Oxygen** (also linked under the Oxygen menu when present; legacy `?page=oxy-html-converter-tool` bookmarks redirect automatically for authorized users) with vanilla JS/CSS (no jQuery), sandbox feature + Chromium-only beta browser detection (rejecting Firefox, Safari, and all iOS/iPadOS WebKit browsers), HTML paste/file upload, collapsed Advanced options (**Tailwind + icon libraries** and **None** script policies; `--scripts=all` kept experimental in CLI only), two-stage isolated sandbox compiler, single unified dialect preview (`sandbox=""`, scaled across `1440 / 1100 / 900 / 600 / 390px`), parent-verified payload report (static external hosts incl. `//`, `image-set()`, `cross-fade()`, custom property URLs, and `@font-face`; relative URLs; failed resources with explicit "Continue anyway" import gate), searchable target selector, opt-in replace, idempotency protection, and selective one-level undo.
- Slim AJAX controller (`src/Ajax/ImportController.php`): `oxy_html_import_compiled`, `oxy_html_undo_import`, `oxy_html_search_targets`, `oxy_html_site_info` (including versioned vendor host reset stylesheet URL), `oxy_html_unused_selectors_preview`, `oxy_html_unused_selectors_remove`, and `oxy_html_unused_selectors_restore`.
- WordPress 6.9+ Abilities (`src/Abilities/ImportAbilities.php`) under category `oxygen-html-converter`: `oxygen-html-converter/import-compiled`, `oxygen-html-converter/undo-import`, `oxygen-html-converter/list-unused-classes` (read-only), and `oxygen-html-converter/remove-unused-classes` (destructive, requiring explicit `ids`).
- Collapsed **Maintenance → Find unused imported classes** tool at the bottom of the admin screen to preview, selectively remove (with in-page confirmation and live re-verification under Oxygen's design lock), and undo (`ohc_cleanup_snapshot`) orphaned plugin-created classes and variables without touching anything referenced by journals, Oxygen trees (including trashed posts), or active selector rules.
- Independent server-side `DialectSanitizer` + streaming `CssTokenizer` (flat CSS nesting expansion with a single recursive subject-scoping predicate across `:is()`/`:where()` rejecting nested `:is(&, *)`/sibling/`@scope`/`@layer` escapes, `@property`/`@counter-style` prefixing, `@font-face` `declared_font_face` disclosure, non-entity-decoding protocol-relative `//` normalization to `https://` in CSS, URL-policy validation on custom property values, `@property` `initial-value`, and `image-set()`/`-webkit-image-set()`/`image()`/`cross-fade()`/`element()`/`src()` including `var()` references, percent-decoded path-normalized web-font `@import` host allowlist filterable via `oxy_html_converter_allowed_import_hosts`, safe sanitized `data:image/svg+xml` in CSS image properties only), diff-based `ImportJournal` (`_ohc_import_journal`, `ohc_import_pending`, `ohc_selector_registry`, `ohc_variable_registry` stored non-autoloaded, capped, and pruned against Oxygen's live store on every import and undo) with creation-signature reuse of user-edited shared classes, cross-post ownership tracking (ignoring revisions/autosaves and `auto-draft` posts while keeping trashed posts counted), unowned selector conflict rejection (HTTP 409), and index-preserving rollback.
- Compiler hardening & fidelity: prototype-cached DOM access (immune to DOM clobbering), RTL `dir`/`lang` & logical-property fidelity, deterministic generic-keyword font and CSS-wide `revert` form-control seeding (never baking OS font names or UA pixel metrics), body-margin preservation, adjacent inline-span bare `<span>` wrapping without inserting invisible U+2060 characters into content, open shadow-DOM flattening, `<summary>`/`<details>`/`<dialog>` and `white-space: pre*` preservation, relative URL reporting (`--base-url` in CLI), failed-resource reporting (`--allow-failed-resources` in CLI) with separate `blocked (offline)` reporting in `--offline` mode, deterministic image settling in `--verify` and `compare.cjs`, and shared DOM-based preprocessing between Admin UI and CLI.
- Authoritative `PluginStorage` inventory used by `uninstall.php` to remove all plugin-owned 0.9.x and 1.0+ options, post meta, user meta, and transients while never touching Oxygen trees (`_oxygen_data`) or global selectors/variables.
- Read-only `src/Legacy/LegacyStyleEmitter.php` with per-user dismissible admin notice (auto-hiding when no legacy data remains) and automatic retirement of per-post 0.9.x `_oxy_html_converter_page_styles` into the import journal on re-import (restored on undo).
- Compatibility warning notice when an older `0.9.x` legacy Pro add-on is active alongside `1.0`.
- Playwright CLI (`bin/ohc-compile.cjs` in source repository), compiler test suite (`tests/compiler/`), visual/dialect-lint harness (`tests/visual/`), headless admin UI & hostile-page regression harness (`tests/admin-ui/`), and compiler bundle freshness test.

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
