# Troubleshooting

## Auth, TLS, and REST API errors

- **`HTTP 401` / `rest_forbidden`**: confirm the user has Administrator / Oxygen builder capability and the Application Password was created under Users → Profile → Application Passwords (spaces are fine in `--env-file`).
- **`HTTP 404` on `/wp-json/wp-abilities/v1/abilities`**: requires WordPress 6.9+ and Oxygen 6.2+ with **Oxygen → Settings → Agents & MCP** enabled. Check permalinks are not set to "Plain".
- **`DEPTH_ZERO_SELF_SIGNED_CERT` / `UNABLE_TO_VERIFY_LEAF_SIGNATURE`**: strict TLS is enabled by default. For local/staging self-signed certs only, pass `--insecure` (or `OXY_INSECURE=1`).

## Unexpected margins, spacing, or list bullets

- Check `oxygen/site-info` → `modern_normalize_enabled`.
- If `false`: Oxygen leaves browser defaults on headings, paragraphs, and lists. Enable Modern Normalize (`oxygen/set-settings` with `{"advanced":{"modern_normalize_enabled":true}}`) only after confirming with the site owner on an existing site.
- If `true` and nav lists still show bullets: Modern Normalize intentionally keeps list markers; ensure `list-style-type: none` is present on the list class (`convert.cjs` adds this automatically in `merged` mode).

## Pixel diff > 2% even though heights match

1. Save screenshots with `verify.cjs ... --out /tmp/dbg` and open `diff-1440.png` (magenta pixels mark differences).
2. **Font metric drift on variable Google Fonts**: check if a serif/display Google Font (like `Newsreader` or `Fraunces`) is shifting glyph width despite `font-optical-sizing: none`. Pin its optical size with `convert.cjs --opsz "FontName=16"`.
3. **Font fell back to system font**: check `verify.cjs --full` for `font-family` findings. Confirm the real Google Font name appears **first** in `font-family` (not behind `ui-sans-serif` or `-apple-system`).
4. **Remote images or CDN fonts blocked**: verify the live site and reference both loaded the same images/fonts (`--offline` blocks remote assets; omit it when testing pages with Google Fonts or CDN images).

## Below-the-fold sections invisible (`opacity: 0`)

- Reference pages with JS scroll-reveal animations (`IntersectionObserver` adding `.visible` to `.reveal { opacity: 0 }`) strip `<script>` during conversion, leaving below-the-fold elements stuck at `opacity: 0`.
- Fix: remove the initial hidden reveal state before converting, or replace it with Oxygen's native scroll-triggered `bd-animate="fade"` / `bd-animate="slideUp"` marker (see `oxygen/get-instructions` → Animations).

## Mobile or tablet layout ignores `@media` rules

- Run `node scripts/oxy.cjs run oxygen/get-breakpoints '{}' --env-file ... > /tmp/breakpoints.json` and pass `--breakpoints /tmp/breakpoints.json` to `convert.cjs`.
- Inspect `report.json` → `dropped_media` and `build.cjs` → `warnings`. Any `@media` query that does not match a registered breakpoint verbatim is dropped by Oxygen.
- If a page uses `min-width` queries inside authored CSS, `convert.cjs` automatically switches to `merged` mode; you can also force `--mode merged` explicitly.

## Duplicate content or stale selectors after iterating

- `oxygen/html-to-page` only appends. Always rebuild with `scripts/build.cjs --post-id <id>`, which deletes the post's existing top-level children before re-importing and prunes unused `<prefix>*` selectors.
- If selectors were left behind from an abandoned run, run `scripts/cleanup.cjs --prefix <prefix> --dry-run` to inspect and remove them.
