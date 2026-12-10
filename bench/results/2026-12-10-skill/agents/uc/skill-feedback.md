# Skill feedback — arm uc (strict unaided run, 16 designs)

Result: 15/16 pass, 1 fail (09-css-legal-rem). One `run.cjs` invocation per page, no network retries, ~25–40 s per page (whole batch ~8.5 min).

## What worked
- The documented one-command workflow (`oxy.cjs run oxygen/get-breakpoints` once, then `run.cjs` per page) ran without errors for all 16 pages. Output JSON on stdout and warnings on stderr made scripting a plain shell loop easy.
- Exit codes matched the documentation (0 pass, 1 fail).
- `--insecure`, `--env-file` and `OXY_CHROMIUM` behaved as documented; no credentials were echoed.

## Problems / gaps
1. **09 (rem root 18px + clamp(), max-width media 1200/992/768/480) fails at 900 and 390** with 12.6% / 15.5% pixel diff while heights are within 0.64%. The diff shows the whole page shifted vertically starting at the header, so the header row has a different height at these widths. `report.json` says 52 rem rules were converted. The skill gives no guidance for this case: quirks.md lists "rem scaling" as handled automatically, and troubleshooting.md has no entry for "heights match but whole page is offset". Under strict rules there is no documented, patch-free remedy, so the verdict stays `fail`.
2. **`summary.first_failure` for a pixel failure is uninformative** (`pixel_mismatch: pixels (<=2% vs 12.585%)`). It does not name the region or the first differing element. The only way to find the cause is to open `verify/diff-*.png`.
3. **Breakpoint remap warnings fire on every Tailwind page** (`min-width: 640px -> max-width: 767px`, 640–767 px range). They are expected and non-failing, but SKILL.md does not say whether the agent should act on them (for example, register a custom breakpoint). The only guidance is "ask the site owner", which is not actionable inside a batch run. A one-line "ignore unless the probe shows a material difference" would remove the guesswork.
4. **Minor:** SKILL.md writes cached breakpoints to `/tmp/breakpoints.json`, a shared, predictable path. Recommending the `--out` directory instead would be better. `verify/` artefacts (PNGs) are written automatically by `run.cjs` into `--out/verify`, but SKILL.md doesn't mention that, so it reads as if you need a separate `verify.cjs --out` run to get diff images.
5. **Unnecessary for this run:** the Prerequisites section asks you to check `modern_normalize_enabled` via `oxygen/site-info`, but `run.cjs` doesn't require it and doesn't report it. Either run.cjs should surface it, or the step should be marked optional.
