# Oxygen WordPress Abilities Reference

`scripts/oxy.cjs` talks to WordPress's Abilities REST API (`/wp-json/wp-abilities/v1/abilities`) restricted to the `oxygen/` namespace.

## Discovering abilities and schemas

Never guess input fields—inspect live schemas from the site:

```bash
node scripts/oxy.cjs list --env-file /path/to/site.env [--insecure]
node scripts/oxy.cjs schema oxygen/html-to-page --env-file /path/to/site.env [--insecure]
```

### HTTP method selection (handled automatically by `oxy.cjs`)

`oxy.cjs run` fetches the ability's schema annotations first and picks the required REST verb:
- `meta.annotations.readonly === true` → `GET` with PHP query-array parameters (`?input[key]=val`, or `?input=` for `{}`).
- `meta.annotations.destructive === true && meta.annotations.idempotent === true` → `DELETE` with PHP query-array parameters (note: `oxygen/set-settings` uses this!).
- Everything else → `POST` with JSON body `{"input": {...}}`.

---

## Core abilities for HTML-to-Oxygen builds

| Ability | Purpose | Key Inputs | Gotchas |
| --- | --- | --- | --- |
| `oxygen/site-info` | Check WP/Oxygen version, `modern_normalize_enabled`, `css_prefix` | `{}` | Read-only. Check `modern_normalize_enabled` before styling. |
| `oxygen/get-breakpoints` | Get registered responsive breakpoints and verbatim `mediaQuery` strings | `{}` | Save output to JSON and pass to `convert.cjs --breakpoints`. |
| `oxygen/create-post` | Create a new WP page/post | `{ title, status: "draft", post_type: "page" }` | Create as `draft` first, import tree, then publish. |
| `oxygen/html-to-page` | Import HTML + `<style>` into native Oxygen elements + selectors | `{ post_id, html, collection?, variables_collection?, parent_id?, position? }` | **Appends only**—never re-run on an existing post without deleting old children first. Always inspect `warnings`. |
| `oxygen/change-post-status` | Publish, draft, or trash a post | `{ post_id, status: "publish"\|"draft"\|"trash" }` | There is no `delete-post` ability; cleanup uses `"trash"`. |
| `oxygen/get-post-tree` | Fetch full Oxygen element tree with element IDs | `{ post_id }` | Root node has `id: 1`. Top-level sections are `root.children`. |
| `oxygen/edit-post` | Atomically insert, update, delete, move, or duplicate elements | `{ post_id, operations: [{ op, payload }] }` | Use for targeted edits (`update` text/href/image) or deleting old top-level nodes before rebuild. Call `oxygen/get-element-schemas` before writing element properties. |
| `oxygen/preview-post` | Render post HTML (and optional per-post CSS) server-side | `{ post_id, include_css? }` | Returns tree markup without full WP document shell. |
| `oxygen/get-css-selectors` | Query global Oxygen selectors | `{ search?, ids?, names?, collections?, include_properties? }` | `search` is a case-insensitive **substring** match; always verify prefix match before deleting. Set `include_properties: true` before editing a selector. |
| `oxygen/insert-stylesheet` | Create or replace global CSS selectors / `:root` variables | `{ stylesheet, collection?, variables_collection?, insert_after_id?, move_existing? }` | **Replaces** a selector's entire breakpoint rule (not a merge). Read full rule back first or omitted properties are wiped. |
| `oxygen/delete-css-selectors` | Delete global selectors by UUID | `{ ids: ["..."] }` | Deleting a top-level selector removes its nested children. Batch in chunks of ~50 IDs. |
| `oxygen/get-css-variables` | Query global `:root` CSS variables | `{ search?, ids?, collections?, types? }` | Each item has `id` and `cssVariableName` (without leading `--`). |
| `oxygen/delete-css-variables` | Delete global CSS variables by UUID | `{ ids: ["..."] }` | Deleting a page does NOT delete its variables—call this during cleanup. |
| `oxygen/search-posts` | Find posts/pages by title, type, status | `{ query?, post_type?, status?, is_builder?, limit?, offset? }` | `limit` max is 100; paginate with `offset`. |
| `oxygen/get-post-css-files` | List frontend CSS file URLs loaded by a post in cascade order | `{ post_id }` | Useful for measuring rendered CSS vs raw `custom_css`. |
| `oxygen/set-settings` | Toggle site-wide Oxygen settings (e.g. Modern Normalize) | `{ advanced: { modern_normalize_enabled: true } }` | Site-wide change; ask the site owner before enabling on an existing site. |

## Common CLI patterns

```bash
# Run from a JSON input file (recommended for large html-to-page payloads)
node scripts/oxy.cjs run oxygen/html-to-page --input-file /tmp/payload.json --env-file /path/to/site.env [--insecure]

# Log every API call (timestamps, byte sizes, latency, ok/fail)
node scripts/oxy.cjs run oxygen/site-info '{}' --env-file /path/to/site.env [--insecure] --call-log /tmp/calls.jsonl

# Targeted element edit (e.g. update node 104 found by verify.cjs)
node scripts/oxy.cjs schema oxygen/edit-post --env-file /path/to/site.env [--insecure]
node scripts/oxy.cjs run oxygen/get-post-tree '{"post_id":1234}' --env-file /path/to/site.env [--insecure]
```
