# Troubleshooting

## Auth, TLS, and REST API errors

- **`HTTP 401` / `rest_forbidden`**: confirm the user has Administrator / Oxygen builder capability and the Application Password was created under Users → Profile → Application Passwords.
- **`HTTP 404` on `/wp-json/wp-abilities/v1/abilities`**: requires WordPress 6.9+ and Oxygen 6.2+ with **Oxygen → Settings → Agents & MCP** enabled and non-Plain permalinks.
- **`DEPTH_ZERO_SELF_SIGNED_CERT` / `UNABLE_TO_VERIFY_LEAF_SIGNATURE`**: strict TLS is the default. Pass `--insecure` (or `OXY_INSECURE=1`) only for local/staging self-signed certificates.
- **`inconclusive` when using `--status draft`**: draft URLs are not publicly readable by an unauthenticated browser; publish (`--status publish`) to verify, or pass `--no-verify` while iterating in draft.
- **`Playwright is not installed`**: run `npm i playwright && npx playwright install chromium`, or install `playwright` on `NODE_PATH` and set `OXY_CHROMIUM=/path/to/chromium`.

## Local relative images or CSS `url()` assets fail to load

`convert.cjs` warns per relative asset (`img/hero.png`, `background: url(img/bg.png)`), because WordPress serves the page from its own URL where local folder paths do not exist. Fix by:
1. Hosting the image/asset at an absolute `https://...` URL (e.g. WordPress Media Library or CDN) and updating the reference HTML, or
2. Inlining small SVG/PNG icons as `data:image/svg+xml,...` / `data:image/png;base64,...` data URIs.

## Unexpected margins, spacing, or list bullets (Modern Normalize)

Modern Normalize is not required to run the scripts, but if headings, paragraphs, or lists show unexpected default spacing:

- Inspect `oxygen/site-info` → `modern_normalize_enabled`.
- If `false`: browser defaults remain on headings, paragraphs, and lists. Ask the site owner before enabling Modern Normalize (`oxygen/set-settings` with `{"advanced":{"modern_normalize_enabled":true}}`) on an existing site.
- If `true` and lists still show bullets: Modern Normalize keeps list markers; add `list-style-type: none;` on the list class if needed.

## Pixel diff > 2% even though heights match

1. Open `<out>/verify/diff-<width>.png` (named directly in `summary.first_failure`, along with the topmost differing vertical band `y=<start>-<end>px`; magenta pixels mark differences). Or re-run `verify.cjs ... --out ./work/dbg`.
2. **Variable Google Font optical-size drift**: `convert.cjs` sets `font-optical-sizing: none` only for Google Fonts requested statically without an `opsz` axis. It also pins a measured optical size for families in its built-in table (Newsreader). If text in another family is slightly wider or narrower than the reference, pass `--opsz "FontName=N"`.
3. **Font mismatch on webfonts vs system/emoji stacks**: inspect `verify.cjs --full` for `font-family` findings and `report.json` → `font_stack_rewrites`. Confirm webfonts are actually loaded in the reference (`<link>` / `@font-face`), and never promote unloaded named fonts (e.g. `Roboto`) or emoji fonts ahead of safe generics (`system-ui`, `sans-serif`, `serif`, `monospace`).
4. **Remote images or CDN fonts blocked**: `--offline` blocks remote assets; omit it when converting/verifying pages that load Google Fonts or remote images.

## Below-the-fold sections invisible (`opacity: 0`)

Pages using JS scroll-reveal animations (`IntersectionObserver` adding `.visible` to `.reveal { opacity: 0 }`) strip `<script>` during conversion, leaving elements stuck at `opacity: 0`. Remove the initial hidden state before converting, or replace it with Oxygen's native `bd-animate="fade"` / `bd-animate="slideUp"` marker (see `oxygen/get-instructions` → Animations).

## Mobile or tablet layout shifts at intermediate widths

- Inspect `report.json` → `breakpoint_remaps` and `dropped_media`, plus `build.json` → `warnings`.
- **Default action on a breakpoint-remap warning: do nothing.** It only matters if the design must match inside the listed px range. `verify.cjs` classifies `≤1px` boundary shifts and clean remap probes as `info`, and larger shifts as `warn` (`summary.warnings`) without failing gate widths.
- Registering custom breakpoints changes the site globally and requires the site owner's consent.
- If a page uses `min-width` queries inside authored CSS, `convert.cjs` switches to `merged` mode automatically (or force `--mode merged`).

## Refused build, rebuild, or cleanup (`collection collision` / `no marker` / `prefix collision`)

- **New build into an existing collection**: `build.cjs` refuses if the target collection already holds selectors, variables, or keyframes outside the page's `--prefix` (e.g. a site owner's `brand` collection). Choose a fresh `--prefix` (e.g. `brand-v2-`) or `--collection` rather than using `--force`.
- **Rebuild `--post-id`**: refuses posts without the `data-oxy-skill-prefix` root marker (or with a different prefix) so unrelated site pages cannot be wiped by accident. Confirm the post ID before passing `--force`.
- **Partial rebuild failure (exit `3`)**: if `oxygen/edit-post` fails after `oxygen/html-to-page` succeeds, the error and JSON list `old_element_ids` and note that the page now holds both old and new content—delete those old element IDs via `oxygen/edit-post` or re-run rebuild. If a fresh-post import fails, the error reports the `post_id` of the empty draft so you can trash it.
- **Cleanup**: `cleanup.cjs --collection <name>` always requires `--prefix <pfx>` (no force override for an unscoped wipe). Prefer `--manifest <out>/build.json` (verifies every live record against prefix & collection, skipping and reporting foreign mismatches) or `--post-id <id>`, and review `--dry-run` before `--force-prefix`.
