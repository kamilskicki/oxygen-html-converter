# Security Model

Oxygen HTML Converter treats all pasted, uploaded, or agent-supplied HTML and CSS as untrusted input at both client and server boundaries.

## 1. Browser Sandbox (Analysis & Preview)

- **No untrusted HTML in the admin document**: Source HTML is parsed with `DOMParser` in `assets/js/admin-sandbox.js` before insertion; untrusted markup is never written via `innerHTML` into the WordPress admin page.
- **Script filtering before load**: Under the default `Tailwind only` policy, `DOMParser` strips all `on*` event attributes, `srcdoc`, `<base>`, source CSP `<meta>` tags, and every `<script>` except HTTPS Tailwind CDN loaders (`cdn.tailwindcss.com`, `unpkg.com`, `cdn.jsdelivr.net`) and safe `tailwind.config = ...` assignments. Under `None`, all scripts are removed.
- **Opaque-origin compiler iframe**: The prepared document is loaded via `srcdoc` into `<iframe sandbox="allow-scripts">` (strictly without `allow-same-origin`). The iframe has an opaque origin and cannot access WordPress cookies, admin DOM, or same-origin endpoints.
- **Content-Security-Policy `<meta>`**: Every compiler `srcdoc` injects a CSP `<meta>` as the first `<head>` child (`form-action 'none'; object-src 'none'`; `script-src` restricted to a per-run random nonce plus Tailwind CDN hosts by default, relaxed only when the user explicitly selects `Run page scripts to capture final state`).
- **Untrusted `postMessage` boundary**: The parent validates `event.source === iframe.contentWindow` and matches the per-run ID. Report fields are rendered strictly with `textContent` (`assets/js/admin-report.js`).
- **No server-side proxy**: Cross-origin stylesheets are fetched directly from inside the iframe via CORS; failures are reported as unreadable stylesheets.
- **Scriptless preview**: Compiled output is previewed in a second iframe with `sandbox=""` and `script-src 'none'`.

## 2. Server-Side Sanitisation (`src/Import/DialectSanitizer.php`)

The server does not trust browser compiler output. Before calling Oxygen's importer, `DialectSanitizer` independently enforces:

- **Byte caps**: `DialectPayload` enforces per-field size limits (2 MiB HTML, 2 MiB dialect CSS, 512 KiB leftover CSS); `ImportController` enforces a 5 MiB total request cap.
- **HTML fixpoint sanitisation**: Applies vendor CDATA pre-stripping and parses with `DOMDocument` (`LIBXML_NONET`) until fixpoint (max 5 rounds, rejecting non-convergent input). Strips comments, CDATA, processing instructions, banned elements (`script`, `style`, `plaintext`, `xmp`, `object`, `embed`, etc.), disallowed `<iframe>`s, `on*` attributes, `srcdoc`, `ping`, `bd-*` vendor markers, spoofed `data-ohc-import` markers, and non-SVG `style` attributes.
- **SVG hardening**: Removes `<script>`, `<foreignObject>`, external `<use>`, and SMIL animation elements targeting `href`/`xlink:href`/`on*` or script-scheme URLs.
- **Unified URL policy**: Permits `https:`, scheme-relative `//`, relative paths, `#fragment`, `mailto:`, `tel:`, raster/font `data:` URIs, and `http:` only on `<a href>`. Neutralizes `javascript:`, `vbscript:`, and `data:text/html`.
- **Single-pass CSS tokenizer (`CssTokenizer`)**: Caps nesting depth (8) and rule count (50,000), rejects `<![CDATA[`/`]]>` markers, escapes every raw `<` as `\3c `, blocks `expression(`, `behavior:`, `-moz-binding`, and non-HTTPS `@import`, and routes safe non-dialect rules to leftover CSS.

## 3. Capabilities, Nonces, and Concurrency

- **AJAX**: Every endpoint verifies nonce `oxy_html_converter` and the capability filtered by `oxy_html_converter_required_capability` (default `manage_options`). Raw exception messages are hidden unless `WP_DEBUG` is enabled.
- **Import & Undo (`ImportService` and `ImportAbilities`)**: Enforces `oxy_html_converter_required_capability`, `unfiltered_html` (filterable via `oxy_html_converter_import_requires_unfiltered_html`, default `true`), and per-post `edit_post` / post-type creation capabilities.
- **Design lock & selective diffing**: Imports and undos execute inside Oxygen's re-entrant `breakdance_mcp_with_design_lock()`. Replace and undo only remove the marked subtree (`data-ohc-import`) and unmodified records recorded in `_ohc_import_journal`, refusing to overwrite user-edited subtrees unless explicitly forced.
