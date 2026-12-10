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
| `oxygen/html-to-page` | Import HTML + `<style>` into native Oxygen elements + selectors | `{ post_id, html, collection?, variables_collection?, parent_id?, position? }` | **Appends only.** Does **not** sanitise active HTML/JS/CSS for admin users—always convert with `convert.cjs` first (defence in depth for trusted input, not a hostile-HTML sanitiser). See [Stored selector & keyframe format](#stored-selector--keyframe-format) below. |
| `oxygen/change-post-status` | Publish, draft, pending, private, or trash a post | `{ post_id, status: "publish"\|"draft"\|"pending"\|"private"\|"trash" }` | Returns `{ success, post_id, status, url }`. `build.cjs` applies `--status` on both new builds and rebuilds and records the real returned `status`. Cleanup uses `"trash"` (there is no `delete-post` ability). |
| `oxygen/get-post-tree` | Fetch full Oxygen element tree with element IDs and attributes | `{ post_id }` | Root node has `id: 1`. Skill pages store `data-oxy-skill-prefix` and `data-oxy-skill-collection` on the root wrapper element. |
| `oxygen/edit-post` | Atomically insert, update, delete, move, or duplicate elements | `{ post_id, operations: [{ op, payload }] }` | Targeted edits are overwritten on the next `build.cjs`/`run.cjs` rebuild from `fragment.html`. Call `oxygen/get-element-schemas` before writing element properties. |
| `oxygen/preview-post` | Render post HTML (and optional per-post CSS) server-side | `{ post_id, include_css? }` | Returns tree markup without full WP document shell. |
| `oxygen/get-css-selectors` | Query global Oxygen selectors | `{ search?, ids?, names?, collections?, include_properties? }` | `search` is a case-insensitive **substring** match; `ids` and `collections` filter server-side (verified on Oxygen 6.2.3), and skill scripts also filter defensively client-side. Set `include_properties: true` to include nested `&` children, `collection`, and breakpoint properties. |
| `oxygen/insert-stylesheet` | Create or replace global CSS selectors / `:root` variables | `{ stylesheet, collection?, variables_collection?, insert_after_id?, move_existing? }` | **Replaces** a selector's entire breakpoint rule (not a merge). Read full rule back first with `include_properties: true`. |
| `oxygen/delete-css-selectors` | Delete global selectors by UUID | `{ ids: ["..."] }` | Deleting a top-level selector removes its nested children. Batch in chunks of 50 IDs. |
| `oxygen/get-css-variables` | Query global `:root` CSS variables | `{ search?, ids?, collections?, types? }` | Each item has `id`, `collection`, and `cssVariableName` (without leading `--`). |
| `oxygen/delete-css-variables` | Delete global CSS variables by UUID | `{ ids: ["..."] }` | Deleting a page does NOT delete its variables—use `cleanup.cjs`. |
| `oxygen/search-posts` | Find posts/pages by title, type, status | `{ query?, post_type?, status?, is_builder?, limit?, offset? }` | `limit` max is 100; paginate with `offset`. |
| `oxygen/get-post-css-files` | List frontend CSS file URLs loaded by a post in cascade order | `{ post_id }` | Useful for inspecting loaded Oxygen CSS files. |
| `oxygen/set-settings` | Toggle site-wide Oxygen settings (e.g. Modern Normalize) | `{ advanced: { modern_normalize_enabled: true } }` | Site-wide change; ask the site owner before enabling on an existing site. |

## Stored selector & keyframe format

Verified live against Oxygen 6.2.3 (`oxygen/html-to-page` followed by `oxygen/get-css-selectors` with `include_properties: true`):

- **Top-level class selectors** are stored as `type: "class"` without a leading dot and without prepending the site's `css_prefix` (e.g. `.sd-nest-card` → `name: "sd-nest-card"`).
- **`@keyframes`** are stored as top-level `type: "custom"` selectors inside the target `collection` keeping the authored name verbatim (e.g. `@keyframes sd-nest-spin` → `name: "@keyframes sd-nest-spin"`). `convert.cjs` prefixes every `@keyframes` name with the page prefix so rebuild pruning and cleanup never touch foreign/owner keyframes.
- **Nested child rules** attached to a single-class selector are stored in the parent's `children[]` array as `type: "custom"` entries with `&` replacing the parent class selector and preserving the authored quote style and spacing verbatim:
  - `.sd-nest-card:is(.sd-nest-a, .sd-nest-b)` → `name: "&:is(.sd-nest-a, .sd-nest-b)"`
  - `.sd-nest-card:not(.sd-nest-a, .sd-nest-b)` → `name: "&:not(.sd-nest-a, .sd-nest-b)"`
  - `.sd-nest-card[data-k="v"]` → `name: "&[data-k=\"v\"]"`
  - `.sd-nest-card[data-q='single']` → `name: "&[data-q='single']"`
  - `.sd-nest-card:hover > .sd-nest-x` → `name: "&:hover > .sd-nest-x"`
  - `.sd-nest-card:hover .sd-nest-y` → `name: "&:hover .sd-nest-y"`
  - `.sd-nest-card::after` → `name: "&::after"`
- Because quote styles and whitespace are stored verbatim, `build.cjs` compares selectors through one shared normaliser (`normalizeCssSelector`) and conservatively keeps any nested child it cannot match with confidence.

## Env file format & common CLI patterns

Store credentials in a private `.env` file outside git (chmod `600`, never commit or print):

```dotenv
OXY_URL=https://staging.example
OXY_USER=admin
OXY_APP_PASSWORD=xxxx xxxx xxxx xxxx xxxx xxxx
```

```bash
# Run from a JSON input file
node scripts/oxy.cjs run oxygen/edit-post --input-file ./work/ops.json --env-file /path/to/site.env [--insecure]

# Log every API call (timestamps, byte sizes, latency, ok/fail; secrets redacted)
node scripts/oxy.cjs run oxygen/site-info '{}' --env-file /path/to/site.env [--insecure] --call-log ./work/calls.jsonl
```
