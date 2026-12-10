# HTML Importer for Oxygen

Compile foreign HTML, CSS, and Tailwind pages in your browser into Oxygen 6.2 dialect HTML/CSS and import them natively through Oxygen Builder's own `html-to-page` importer.

Imported pages are stored in Oxygen's native document tree, selectors, variables, and (when needed) a single native `OxygenElements\CssCode` element. Nothing imported by `1.0.0-beta.1` depends on this plugin at runtime.

Not affiliated with or endorsed by Oxygen Builder / Soflyy.

## Requirements

- **WordPress 6.9+**
- **PHP 8.2+** with `dom` and `libxml` extensions
- **Oxygen Builder 6.2+** running in Oxygen mode with **Oxygen → Settings → Agents & MCP** enabled
- **Oxygen 6.1 and older are not supported** (use the `0.9.x` release line there; Breakdance mode is also not supported)
- **Desktop Chromium-based browser** (Chrome, Edge, Brave, Opera, or Chromium) for the **Tools → HTML Importer for Oxygen** admin screen during the beta (required for deterministic CSS compilation; Firefox, Safari, and all iOS/iPadOS browsers—which use WebKit regardless of brand—show a notice and disable Analyze)

## What It Does

- Compiles pasted or uploaded `.html`/`.htm` pages using a two-stage sandbox (`sandbox="allow-scripts"`, no `allow-same-origin`, CSP enforced; page scripts never share a nonce or JS realm with the compiler).
- Resolves CSS cascade, `@layer`, `@supports`, Tailwind CDN utilities, inline styles, pseudo-states, ancestor state rules (`.card:hover .img`), and responsive media queries across Oxygen's registered breakpoints.
- Synthesizes one prefixed class per distinct resolved style signature, so Oxygen's per-selector CSS emission order cannot flip the cascade or collide with existing site classes.
- Places leftover CSS that Oxygen's selector importer does not represent natively (web font `@import`, used `@font-face`, `@property`, non-breakpoint `@media` queries) into one native `OxygenElements\CssCode` element inside the imported wrapper.
- Sanitises HTML, SVG, and CSS independently on the server before invoking Oxygen's locked importer.
- Journals each import per post (`_ohc_import_journal`) for opt-in replace and selective undo.

## What It Does Not Do

- Does not import or execute JavaScript in the final Oxygen page (scripts are stripped before import).
- Does not download or sideload remote images or web fonts (external URLs stay remote and are listed in the analysis report).
- Does not generate dynamic data loops, WooCommerce templates, reusable components, or site-kit/brand libraries (use Oxygen's first-party tools for those).
- Does not intercept `Ctrl+V` inside the Oxygen builder.

## Admin Workflow (`Tools → HTML Importer for Oxygen`)

1. Paste HTML or upload a `.html`/`.htm` file. Optionally expand **Advanced options** (class prefix, scripts policy during analysis, strict breakpoints).
2. Click **Analyze** to compile in the two-stage sandbox, inspect the scriptless scaled preview across `1440 / 1100 / 900 / 600 / 390px` (rendered directly from the exact frozen payload to be imported), and review the parent-verified analysis report.
3. Choose **New draft page** or **Existing page or template** (with **Replace my previous import on this page** shown when a prior import journal exists).
4. Click **Import into Oxygen**. On success, open **Edit in Oxygen**, **View page**, or **Undo this import**.
5. To clean up orphaned global classes left behind after deleting imported pages, expand **Maintenance** at the bottom of the screen and click **Find unused imported classes** (preview, select, confirm removal in-page, with one-step **Undo removal**).

> Deleting an imported page does not delete its classes; use **Maintenance → Find unused imported classes**.

## CLI & AI Agent Workflow

From the plugin's **source repository** (the `bin/` CLI and Playwright dependencies are excluded from the installable WordPress plugin release ZIP), you can compile a local HTML file to Oxygen dialect with Playwright/Chromium:

```bash
node bin/ohc-compile.cjs page.html --out out/ [--base-url https://example.com/] [--allow-failed-resources]
```

This writes `out/dialect.html`, `out/leftover.css`, `out/compiled.html`, and `out/report.json`. By default the CLI exits non-zero if any stylesheet or allowed script fails to load (including Tailwind CDN failures); pass `--allow-failed-resources` to override. Under `--offline`, external requests blocked by offline mode itself are reported separately as `blocked (offline)` (`report.blockedOfflineResources`) and do not fail the exit code unless another resource failed (such as an offline Tailwind CDN page generating no utilities). `--scripts=all` is available in the CLI only and marked **experimental**.

When WordPress 6.9+ Abilities API is available, the plugin registers four MCP-exposed abilities under category `oxygen-html-converter`:

- `oxygen-html-converter/import-compiled` — accepts `{ html, css, leftoverCss, report, target, options }`, sanitises on the server, imports through Oxygen's importer, stores leftover CSS in a `CssCode` element, and journals for replace/undo.
- `oxygen-html-converter/undo-import` — accepts `{ postId, force }` and selectively reverts the last recorded import on that post.
- `oxygen-html-converter/list-unused-classes` — read-only inspection listing plugin-created Oxygen classes and variables that are no longer referenced by any import journal, non-revision/non-auto-draft post tree (including trashed posts), or active selector rule.
- `oxygen-html-converter/remove-unused-classes` — destructive ability accepting explicit `{ ids }` to remove verified-unused classes/variables under Oxygen's design lock, storing a one-level restore snapshot in `ohc_cleanup_snapshot`.

## Known Limits

- **Browser requirement (beta)**: The **Tools → HTML Importer for Oxygen** admin screen supports desktop/Android Chromium-based browsers only for the `1.0.0-beta.1` release to avoid cross-engine CSSOM/UA metric divergence; all iOS/iPadOS browsers run WebKit and are unsupported during the beta.
- **Scripts removed**: Interactive JS behavior (counters, toggles, custom scripts) does not run on imported pages. In the admin UI, analysis supports **Tailwind + icon libraries** (default) and **None**; the CLI additionally retains `--scripts=all` as an **experimental** option.
- **RTL & logical properties**: `dir` and `lang` from `<html>`/`<body>` are preserved onto the imported root wrapper, logical properties and RTL list indentation are handled, and `inset-inline*` rules under RTL route cleanly to `leftoverCss` where Oxygen's native mapper assumes LTR.
- **Shadow DOM & custom elements**: Open declarative shadow roots are flattened with scoped `<style>` rules; closed shadow roots and empty custom elements emit a loud warning in the report.
- **Breakpoint snapping**: By default, width queries within 1px of an Oxygen breakpoint edge (such as `max-width: 768px` vs Oxygen's `767px`) snap to the Oxygen band and are listed in the report. Enable **Strict breakpoints** to keep them verbatim in leftover CSS instead.
- **Remote assets, relative URLs & visitor privacy (GDPR)**: External image, font, and CSS URLs remain remote (protocol-relative `//` URLs normalize to `https://`; `@import` is restricted to web-font hosts `fonts.googleapis.com`, `fonts.bunny.net`, `use.typekit.net`, and `rsms.me/inter`, filterable via `oxy_html_converter_allowed_import_hosts`). Because allowlisted `@import` stylesheets (such as Google Fonts) and remote images are loaded directly by every visitor's browser when viewing an imported page, sites with GDPR or third-party-request policies should self-host those assets before import or restrict/empty `oxy_html_converter_allowed_import_hosts`. Static external hosts and relative URLs in the imported payload are listed in the analysis report (dynamic CSS custom properties defined outside the payload cannot be statically resolved). Relative URLs cannot resolve on the site unless rewritten or compiled with CLI `--base-url`. Failed stylesheets or allowed scripts trigger an error state in the admin UI requiring an explicit "Continue anyway" confirmation before import.
- **Shared classes edited in Oxygen & revision history**: When you edit a plugin-created class in Oxygen, later imports of the same design reuse your edited class untouched (via `ohc_selector_registry` creation signatures, pruned automatically against Oxygen's live store on every import and undo) and list the reused edited classes in notices; real name collisions with different rules or non-plugin-created classes are still rejected with `selector_conflict`. During undo and unused-class scans, only WordPress `revision` (including autosaves) and `auto-draft` posts of any post are ignored because revisions are not rendered; trashed posts and all non-revision post types remain counted. Restoring an older post revision whose classes were later removed on undo may show unstyled content until re-imported.
- **Legacy 0.9.x pages**: Pages imported by `0.9.x` stored runtime CSS in `_oxy_html_converter_page_styles` and `oxy_html_converter_global_styles`. A read-only `LegacyStyleEmitter` keeps emitting that CSS while such data exists, and shows a per-user dismissible admin notice + **Legacy styles** section on the tool page. Re-importing a legacy page automatically retires its `_oxy_html_converter_page_styles` meta into the import journal (restored if you undo). Keep the plugin active until all legacy pages are re-imported.

## Development & Tests

```bash
composer install
npm ci

npm run build:compiler   # Rebuild compiler/ohc-compiler.js from compiler/src/*.js
npm run test:js          # JS unit tests + compiler bundle freshness check
npm run test:visual      # Dialect linter & visual diff self-test
npm run test:compiler    # Compiler render-parity tests (requires Chromium)
npm run test:admin-ui    # Headless Chromium admin UI harness
composer test            # PHPUnit unit suite
composer lint:phpstan    # PHPStan level 5 across src/
composer lint:phpcs      # PHPCS security & i18n gate
composer validate:readme # WordPress.org readme.txt validator
```

Set `OHC_CHROMIUM=/path/to/chromium` if Chromium is not at `/usr/bin/chromium`.

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), [docs/SECURITY-MODEL.md](docs/SECURITY-MODEL.md), and [docs/RELEASE_CHECKLIST.md](docs/RELEASE_CHECKLIST.md).
