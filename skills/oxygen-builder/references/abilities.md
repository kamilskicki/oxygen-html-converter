# Oxygen WordPress Abilities Reference

`scripts/oxy.cjs` talks to WordPress's Abilities REST API (`/wp-json/wp-abilities/v1/abilities`) restricted to the `oxygen/` namespace and automatically picks the required HTTP verb (`GET` / `POST` / `DELETE`) from each ability's live schema.

## Discovering abilities and schemas

Never guess input fields—inspect live schemas from the site:

```bash
node scripts/oxy.cjs list --env-file /path/to/site.env [--insecure]
node scripts/oxy.cjs schema oxygen/html-to-page --env-file /path/to/site.env [--insecure]
```

## Core abilities for HTML-to-Oxygen builds

| Ability | Purpose | Key Inputs | Gotchas |
| --- | --- | --- | --- |
| `oxygen/site-info` | Check WP/Oxygen version, `modern_normalize_enabled`, `css_prefix` | `{}` | Read-only. Ask the site owner before toggling Modern Normalize on an existing site. |
| `oxygen/get-breakpoints` | Get registered responsive breakpoints and verbatim `mediaQuery` strings | `{}` | Cache once to JSON and pass `--breakpoints <file>` across pages. |
| `oxygen/create-post` | Create a new WP page/post | `{ title, status: "draft", post_type: "page" }` | Create as `draft` first, import tree, then publish. |
| `oxygen/html-to-page` | Import HTML + `<style>` into native Oxygen elements + selectors | `{ post_id, html, collection?, variables_collection?, parent_id?, position? }` | **Appends only.** Does **not** sanitise active HTML/JS/CSS URLs for admin users—always convert with `convert.cjs` first. Single-class pseudo/combinator rules become nested `&` children under the class selector; `@keyframes` are stored as unprefixed `type: "custom"` selectors inside the page's `collection`. |
| `oxygen/change-post-status` | Publish, draft, or trash a post | `{ post_id, status: "publish"\|"draft"\|"trash" }` | There is no `delete-post` ability; cleanup uses `"trash"`. |
| `oxygen/get-post-tree` | Fetch full Oxygen element tree with element IDs and attributes | `{ post_id }` | Root node has `id: 1`. Skill pages store `data-oxy-skill-prefix` and `data-oxy-skill-collection` on the root wrapper element. |
| `oxygen/edit-post` | Atomically insert, update, delete, move, or duplicate elements | `{ post_id, operations: [{ op, payload }] }` | Targeted edits are overwritten on the next `build.cjs`/`run.cjs` rebuild from `fragment.html`. Call `oxygen/get-element-schemas` before writing element properties. |
| `oxygen/preview-post` | Render post HTML (and optional per-post CSS) server-side | `{ post_id, include_css? }` | Returns tree markup without full WP document shell. |
| `oxygen/get-css-selectors` | Query global Oxygen selectors | `{ search?, ids?, names?, collections?, include_properties? }` | `search` is a case-insensitive **substring** match; prefer filtering by per-page `collections`. Set `include_properties: true` to include nested `&` children, `collection`, and breakpoint properties. |
| `oxygen/insert-stylesheet` | Create or replace global CSS selectors / `:root` variables | `{ stylesheet, collection?, variables_collection?, insert_after_id?, move_existing? }` | **Replaces** a selector's entire breakpoint rule (not a merge). Read full rule back first with `include_properties: true`. |
| `oxygen/delete-css-selectors` | Delete global selectors by UUID | `{ ids: ["..."] }` | Deleting a top-level selector removes its nested children. Batch in chunks of 50 IDs. |
| `oxygen/get-css-variables` | Query global `:root` CSS variables | `{ search?, ids?, collections?, types? }` | Each item has `id`, `collection`, and `cssVariableName` (without leading `--`). |
| `oxygen/delete-css-variables` | Delete global CSS variables by UUID | `{ ids: ["..."] }` | Deleting a page does NOT delete its variables—use `cleanup.cjs`. |
| `oxygen/search-posts` | Find posts/pages by title, type, status | `{ query?, post_type?, status?, is_builder?, limit?, offset? }` | `limit` max is 100; paginate with `offset`. |
| `oxygen/get-post-css-files` | List frontend CSS file URLs loaded by a post in cascade order | `{ post_id }` | Useful for inspecting loaded Oxygen CSS files. |
| `oxygen/set-settings` | Toggle site-wide Oxygen settings (e.g. Modern Normalize) | `{ advanced: { modern_normalize_enabled: true } }` | Site-wide change; ask the site owner before enabling on an existing site. |

## Common CLI patterns

```bash
# Run from a JSON input file
node scripts/oxy.cjs run oxygen/edit-post --input-file /tmp/ops.json --env-file /path/to/site.env [--insecure]

# Log every API call (timestamps, byte sizes, latency, ok/fail; secrets redacted)
node scripts/oxy.cjs run oxygen/site-info '{}' --env-file /path/to/site.env [--insecure] --call-log /tmp/calls.jsonl
```
