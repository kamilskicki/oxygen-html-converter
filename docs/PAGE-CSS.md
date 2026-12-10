# Per-page CSS delivery

## The problem

Oxygen compiles every selector on the site into one render-blocking `selectors.css` and links it on every view. Each import adds its own classes, so after 58 imported pages that file is about 735 KB and 98% of it is unused on any one page.

## What the plugin does

Imported classes stay ordinary Oxygen selectors: nothing changes in the builder, and Oxygen's own `selectors.css`, `oxy-selectors.json` and selector option are never modified. Only the stylesheet a visitor is sent changes.

On a singular front-end view (a page, post or other single item) the plugin replaces Oxygen's `<link>` to `selectors.css` with a per-view file that holds, in Oxygen's original order:

- every selector no import created, and
- the import-created selectors the rendered posts actually need.

Because the file is an order-preserving subset of `selectors.css`, the cascade between the rules that remain is unchanged.

### What counts as "import-created"

A selector is managed only when the plugin's registry says an import created it. Everything else always ships, including:

- a selector that existed before an import overwrote it;
- a custom selector that could match without an imported class, such as `.ohc-card, .tile` or `a:not(.ohc-card)`.

### What a page "needs"

For each post rendered on the view (the page itself plus any header, footer, template or block whose Oxygen tree was read), the plugin collects:

- selector IDs on tree elements, and classes in element class lists and `class` attributes;
- classes inside HTML code, rich text and SVG markup, and classes named in CSS code elements;
- everything in the post's import journal;
- custom selectors that mention a needed class, followed to a fixed point;
- `@keyframes` named by any `animation` in the CSS that ships.

### Files and caching

Files live beside Oxygen's CSS in `uploads/oxygen/css/`:

| File | Used when |
| --- | --- |
| `ohc-post-<id>.css` | one post is rendered |
| `ohc-posts-<ids or hash>.css` | several posts are rendered, for example header + page + footer |
| `ohc-site.css` | the rendered posts need no import-created selector |

Each file starts with a key built from Oxygen's own `selectors.css?v=` hash, the plugin's index revision, and the tree and journal of every rendered post. Any selector edit, import, undo or page edit changes the key.

- **Hit:** the plugin reads the first 80 bytes of the file. No database query, no JSON decoding.
- **Miss:** the plugin reads its index option and `oxy-selectors.json`, then replaces the file atomically. One build runs at a time per site; a view that arrives during a build keeps Oxygen's own stylesheet for that response.
- Files are replaced in place and never deleted on invalidation, so cached HTML never points at a missing file. Permanently deleting a post removes the files named after it. Uninstalling removes all of them.

The index (`ohc_page_css_index`, not autoloaded) and its revision (`ohc_page_css_rev`, autoloaded) are rebuilt only in admin, import and builder-save requests, never on a front-end view. Front-end views never load the import code.

## When Oxygen's own stylesheet is kept

The plugin returns Oxygen's tag untouched when anything is in doubt:

- archives, search results, the blog index and 404 pages (their set of rendered posts depends on the query, so scoping them would create an unbounded number of files);
- admin, builder and builder-iframe requests;
- a tag without Oxygen's `?v=` hash, or one the plugin cannot parse;
- a missing index, an unwritable CSS directory, a build already running, or any error.

Deactivating the plugin restores Oxygen's stylesheet at once. To turn delivery off while keeping the plugin active:

```php
add_filter('oxy_html_converter_page_css_enabled', '__return_false');
```

## Known limits

- **Classes the plugin cannot see.** An import-created class that reaches the page from outside a rendered Oxygen tree gets no CSS on that view: classes added by JavaScript on a page other than the one imported with that script, output of PHP code or shortcode elements, AJAX-loaded content, and uses in the block editor, menus or widgets. Use a class you created yourself for such markup, or turn delivery off.
- **Your own CSS is repeated in every file.** Keeping one stylesheet in Oxygen's order means selectors you created are copied into each per-view file instead of being cached once across pages.
- **Page caches.** After a change, cached HTML for a page is served with that page's rebuilt file. If the cached HTML still uses a class the page no longer needs, it loses that rule until the page cache is purged.
- **`selectors.css` on disk still grows.** Oxygen still stores and regenerates every selector, so import time still rises with the number of imported pages. Deleting an imported page permanently removes the selectors only it used.
- **Trashed pages keep their CSS** until they are deleted permanently.
