# Oxygen HTML Converter

Compile foreign HTML, CSS, and Tailwind pages in your browser into Oxygen 6.2 dialect HTML/CSS and import them natively through Oxygen Builder's own `html-to-page` importer.

Imported pages are stored in Oxygen's native document tree, selectors, variables, and (when needed) a single native `OxygenElements\CssCode` element. Nothing imported by `1.0.0-beta.1` depends on this plugin at runtime.

## Requirements

- WordPress **6.9+**
- PHP **8.2+** with `dom` and `libxml` extensions
- Oxygen Builder **6.2+** running in Oxygen mode with **Oxygen → Settings → Agents & MCP** enabled

Oxygen 6.1 and Breakdance mode are not supported.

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

## Admin Workflow (`Tools → HTML to Oxygen`)

1. Paste HTML or upload a `.html`/`.htm` file. Optionally expand **Advanced options** (class prefix, scripts policy during analysis, strict breakpoints).
2. Click **Analyze** to compile in the two-stage sandbox, inspect the scriptless scaled preview across `1440 / 1100 / 900 / 600 / 390px` (rendered directly from the exact frozen payload to be imported), and review the parent-verified analysis report.
3. Choose **New draft page** or **Existing page or template** (with **Replace my previous import on this page** shown when a prior import journal exists).
4. Click **Import into Oxygen**. On success, open **Edit in Oxygen**, **View page**, or **Undo this import**.

## CLI & AI Agent Workflow

From the plugin's **source repository** (the `bin/` CLI and Playwright dependencies are excluded from the installable WordPress plugin release ZIP), you can compile a local HTML file to Oxygen dialect with Playwright/Chromium:

```bash
node bin/ohc-compile.cjs page.html --out out/
```

This writes `out/dialect.html`, `out/leftover.css`, `out/compiled.html`, and `out/report.json`.

When WordPress 6.9+ Abilities API is available, the plugin registers two MCP-exposed abilities under category `oxygen-html-converter`:

- `oxygen-html-converter/import-compiled` — accepts `{ html, css, leftoverCss, report, target, options }`, sanitises on the server, imports through Oxygen's importer, stores leftover CSS in a `CssCode` element, and journals for replace/undo.
- `oxygen-html-converter/undo-import` — accepts `{ postId, force }` and selectively reverts the last recorded import on that post.

## Known Limits

- **Scripts removed**: Interactive JS behavior (icon loaders, counters, toggles) does not run on imported pages. Selecting *Run page scripts to capture final state* during analysis captures the post-script DOM snapshot in an isolated hydration frame before stripping all scripts and compiling in a second scriptless frame. Chromium (with Site Isolation) is recommended when analyzing untrusted pages in this mode.
- **Breakpoint snapping**: By default, width queries within 1px of an Oxygen breakpoint edge (such as `max-width: 768px` vs Oxygen's `767px`) snap to the Oxygen band and are listed in the report. Enable **Strict breakpoints** to keep them verbatim in leftover CSS instead.
- **Remote assets**: External image and font URLs remain remote; cross-origin stylesheets without CORS headers cannot be read in the browser sandbox and are reported.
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
