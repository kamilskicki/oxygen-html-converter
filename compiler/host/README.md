# Oxygen Host Reset Stylesheets

This directory holds the verbatim minified host reset stylesheets shipped by Oxygen Builder 6.2.3 (`plugin/themeless/`), selected by `--host-reset=modern|classic` (or passed directly via `options.hostResetCss` when fetched live from a WordPress site).

## Files

- `modern.css` — copied verbatim from Oxygen Builder 6.2.3 `plugin/themeless/modern-normalize.min.css`.
  - Upstream base: `modern-normalize` v3.0.1 — MIT License (<https://github.com/sindresorhus/modern-normalize>).
  - Oxygen/Breakdance builder additions (from sibling `modern-normalize.css`): `html { scroll-behavior: smooth; line-height: 1.4; }`, `body { background-color: #fff; }`, `h1..h6 { line-height: 1.2; }`, `img { display: inline-block; max-inline-size: 100%; block-size: auto; vertical-align: middle; }`, `*, ::after, ::before, ::backdrop, ::file-selector-button { margin: 0; padding: 0; }`, and `.bde-skip-link` / `.oxy-skip-link` rules.
  - Active when Oxygen's `modern_normalize_enabled` setting is enabled (e.g. `oxytest.lab`).

- `classic.css` — copied verbatim from Oxygen Builder 6.2.3 `plugin/themeless/normalize.min.css`.
  - Upstream base: `normalize.css` v8.0.1 — MIT License (<https://github.com/necolas/normalize.css>).
  - Oxygen/Breakdance builder additions (from sibling `normalize.css`): `html { scroll-behavior: smooth; line-height: 1.4; }`, `*, ::before, ::after { box-sizing: border-box; }`, `body { background-color: #fff; font-family: system-ui, ...; margin: 0; }`, `h1..h6 { line-height: 1.2; }`, `img { display: inline-block; max-inline-size: 100%; block-size: auto; vertical-align: middle; }`, and `.bde-skip-link` / `.oxy-skip-link` rules.
  - Active by default on Oxygen sites where `modern_normalize_enabled` is false.

## Usage Invariant

The exact same stylesheet text must be supplied both to `OHCCompiler.compile({ hostResetCss })` (for UA-vs-host delta seeding and host-default elision) and to the preview document's `<style data-ohc-host>`.
