=== HTML Importer for Oxygen ===
Tags: oxygen builder, html import, tailwind, css compiler, page builder
Requires at least: 6.9
Tested up to: 7.1
Requires PHP: 8.2
Stable tag: 1.0.0-beta.1
License: GPLv2 or later
License URI: https://www.gnu.org/licenses/gpl-2.0.html

Import HTML, CSS, and Tailwind pages natively into Oxygen Builder 6.2+ using a sandboxed browser compiler and Oxygen's own importer.

== Description ==

**Requirements:** WordPress 6.9+, PHP 8.2+ (with `dom` and `libxml`), Oxygen Builder 6.2+ in Oxygen mode with **Oxygen > Settings > Agents & MCP** enabled, and a Chromium-based browser (desktop/Android Chrome, Edge, Brave, Opera, or Chromium; all iOS/iPadOS browsers run WebKit and are unsupported during the beta) for the admin screen. **Oxygen 6.1 and older are not supported** (use the `0.9.x` release line there).

HTML Importer for Oxygen compiles pasted or uploaded HTML pages (plain CSS, inline styles, or Tailwind CDN markup) inside a sandboxed browser iframe into Oxygen 6.2 dialect HTML and CSS, then sanitises and imports them through Oxygen Builder's first-party `html-to-page` importer.

Imported pages are stored in Oxygen's native document tree, global selectors, variables, and (when non-breakpoint CSS or web font rules exist) a single native `OxygenElements\CssCode` element. Nothing imported by version 1.0+ depends on this plugin at runtime.

Not affiliated with or endorsed by Oxygen Builder / Soflyy.

= Requirements =

* WordPress 6.9 or newer.
* PHP 8.2 or newer with the `dom` and `libxml` extensions.
* Oxygen Builder 6.2 or newer running in Oxygen mode with **Oxygen > Settings > Agents & MCP** enabled.
* Oxygen 6.1 and older (and Breakdance mode) are not supported — use the `0.9.x` release line there.
* A Chromium-based browser (desktop/Android Chrome, Edge, Brave, Opera, or Chromium; iOS/iPadOS browsers use WebKit and are unsupported) for the **Tools > HTML Importer for Oxygen** admin screen during the beta.

= What it does =

* Single-screen admin tool at **Tools > HTML Importer for Oxygen** (and under the Oxygen menu when present).
* Compiles source HTML using a two-stage sandbox (`sandbox="allow-scripts"`, no `allow-same-origin`, CSP enforced; page scripts never share a nonce or runtime with the compiler).
* Previews the exact frozen payload to be imported in a scriptless iframe (`sandbox=""`) scaled cleanly across `1440 / 1100 / 900 / 600 / 390px` alongside a parent-verified report (elements, classes, CSS sizes, links, external hosts, hidden elements, snapped breakpoints, leftover CSS reasons, removed scripts, reveal fixups, warnings).
* Imports into a new draft page or an existing page, template, header, footer, block, part, or popup with opt-in replacement of your previous import and cross-post-safe selective one-level undo.
* Exposes WordPress 6.9+ Abilities (`oxygen-html-converter/import-compiled`, `oxygen-html-converter/undo-import`, `oxygen-html-converter/list-unused-classes`, and `oxygen-html-converter/remove-unused-classes`) for MCP agents.
* Includes a manual, previewable **Maintenance > Find unused imported classes** tool (with in-page confirmation and one-step **Undo removal**) to clean up classes left behind after deleting imported pages.
* Keeps pages imported by 0.9.x styled via a read-only legacy style emitter until they are re-imported.

= Known limits =

* Chromium-based browsers only are supported in the admin UI during the 1.0 beta (Firefox, Safari, and all iOS/iPadOS WebKit browsers are unsupported).
* JavaScript is stripped before import; interactive behaviors do not carry over. Admin analysis supports Tailwind + icon libraries (default) and None.
* External images and web fonts remain remote URLs (protocol-relative URLs normalize to `https://`; `@import` is restricted to web-font hosts `fonts.googleapis.com`, `fonts.bunny.net`, `use.typekit.net`, and `rsms.me/inter`, filterable via `oxy_html_converter_allowed_import_hosts`). **Privacy / GDPR note:** allowlisted remote `@import` web fonts (such as Google Fonts) and remote images are fetched directly by every visitor's browser when viewing an imported page; self-host those assets or restrict `oxy_html_converter_allowed_import_hosts` if your site avoids third-party requests. Static external hosts and relative URLs are listed in the analysis report; failed stylesheets/scripts require explicit confirmation before import.
* Breakpoints within 1px of Oxygen's registered widths snap to Oxygen bands unless Strict breakpoints is enabled.
* Oxygen 6.1 and older (use 0.9.x there) and Breakdance mode are not supported.

== Installation ==

1. Upload the plugin ZIP through **Plugins > Add New > Upload Plugin** in WordPress admin.
2. Activate HTML Importer for Oxygen.
3. Ensure Oxygen Builder 6.2+ is active and **Oxygen > Settings > Agents & MCP** is enabled.
4. Open **Tools > HTML Importer for Oxygen**, paste or upload HTML, click **Analyze**, review the preview and report, choose a target, and click **Import into Oxygen**.

== Frequently Asked Questions ==

= Does this require Oxygen Builder 6.2+? =

Yes. Version 1.0 delegates document tree, selector, and variable storage to Oxygen 6.2's first-party `html-to-page` importer. Oxygen 6.1 and older (use the `0.9.x` release line there) and Breakdance mode are not supported.

= Do imported pages stop working if I deactivate this plugin? =

No, for pages imported by version 1.0+. All styles live in Oxygen's native selectors and (when needed) an Oxygen CSS Code element. Pages previously imported by version 0.9.x that rely on runtime fallback CSS still need the plugin active until re-imported.

= Why does the plugin require Oxygen's Agents & MCP setting? =

Oxygen 6.2 only loads its `html-to-page` importer and design-store lock API when **Oxygen > Settings > Agents & MCP** is enabled.

= Are scripts from pasted HTML executed in WordPress admin? =

No. Analysis uses a two-stage opaque-origin `sandbox="allow-scripts"` iframe architecture with Content-Security-Policy headers and `DOMParser` pre-filtering. The admin UI supports only **Tailwind + icon libraries** (exact pattern-validated HTTPS CDN URLs plus pure-data `tailwind.config` literals, never granting any nonce to page scripts) and **None**, compiles in a separate scriptless iframe, and strips all scripts before server import. Note that an opaque-origin iframe cannot read WordPress cookies or admin DOM, but loaded remote subresources can still issue uncredentialed network requests from the administrator's browser.

= What happens to imported classes if I delete an imported page? =

Deleting an imported page does not delete its classes; use **Maintenance > Find unused imported classes** at the bottom of **Tools > HTML Importer for Oxygen**. It scans for plugin-created classes and variables that are not referenced by any post's import journal, any non-revision/non-auto-draft Oxygen tree (revisions/autosaves and auto-drafts of any post are ignored because revisions are not rendered, while trashed posts still count as references), or active selector rules. Classes edited since import are flagged and unselected by default, and removals can be undone immediately via **Undo removal**.

== Screenshots ==

1. Tools > HTML Importer for Oxygen source input and collapsed advanced options.
2. Sandboxed compiled preview with viewport width switcher and analysis report.
3. Import result panel with Edit in Oxygen, View page, and Undo this import actions.

== Changelog ==

= 1.0.0-beta.1 =
* Closed beta release renamed to **HTML Importer for Oxygen** and reshaped around a browser-side HTML/CSS/Tailwind compiler and Oxygen 6.2's first-party `html-to-page` importer.
* Added single-screen **Tools > HTML Importer for Oxygen** tool with two-stage sandboxed compiler, scriptless scaled responsive preview, parent-verified report, target search, opt-in replace, idempotency protection, and cross-post-safe selective undo.
* Added independent server-side `DialectSanitizer` + `CssTokenizer` (strict prefix/scoping enforcement, safe CSS SVG data URIs, byte-exact `@property` syntax) and diff-based `ImportJournal` with cross-post ownership tracking.
* Added WordPress 6.9+ Abilities `oxygen-html-converter/import-compiled`, `oxygen-html-converter/undo-import`, `oxygen-html-converter/list-unused-classes`, and `oxygen-html-converter/remove-unused-classes`, plus the manual **Maintenance > Find unused imported classes** cleanup tool with one-step undo.
* Added read-only `LegacyStyleEmitter` with per-user dismissible notice and automatic legacy CSS retirement on re-import.
* Defaults: 1px breakpoint snapping enabled by default (opt out via Strict breakpoints); `unfiltered_html` capability required by default (filterable via `oxy_html_converter_import_requires_unfiltered_html`).
* Breaking changes: removed Oxygen 6.1 support (use 0.9.x there), builder Ctrl+V paste and modal, batch conversion, site-kit/brand-library import, component auto-extraction, WindPress mode, 0.9.x rollback snapshots/manifests, the "run all scripts" admin UI option, non-Chromium admin UI support during the beta, and all legacy 0.9.x AJAX endpoints and hooks (see CHANGELOG.md for the full list).
