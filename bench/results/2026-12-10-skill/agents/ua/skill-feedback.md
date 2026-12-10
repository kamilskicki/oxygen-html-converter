# Skill feedback (arm ua)

Workflow used: `oxy.cjs run oxygen/get-breakpoints` once, then `run.cjs <ref> --prefix ua-NN- --title ... --out work-ua/NN --breakpoints work-ua/breakpoints.json --env-file ... --insecure` once per design. No script crashed. 12 pages passed and 4 failed (01, 07, 09, 11).

## Problems

1. **List items lose the page font, and this caused all 4 fails.** On 01, 07, 09 and 11, every `<li>` inside a `<ul>` renders as `sans-serif` instead of the inherited webfont (Plus Jakarta Sans, Inter, Source Sans 3, IBM Plex Sans). The fragment gives the `li` no font-family. It should inherit from `.ua-NN-page`, for example `font-family: Inter, ...` in 07. So Oxygen's list element, or its wrapper, sets its own family. Pixel diff is tiny (≤0.71%), but the verifier treats it as a style regression. Nothing in the "Oxygen Importer Quirks" table covers this, and `convert.cjs` does not fix it. The only workaround SKILL.md offers is `--patch`, which this run forbids. Suggested fix: `convert.cjs` should restate the resolved `font-family` on `li` (or on the `ul` class) when the authored family is inherited.
2. **The docs don't say clearly whether `breakpoint_shift` affects the verdict.** Every page has 35–50% pixel mismatch at the probe width (e.g. 703px for a `min-width: 640px` → `max-width: 767px` remap), and the verdict is still `pass`. That matches "expected" in SKILL.md. Even so, SKILL.md should say outright that shift findings never fail the verdict. Otherwise an agent might try to "fix" them.
3. **Remaps can be off by 1px.** Rules like `(max-width: 1024px)` → `1023px` and `768` → `767` are probed at exactly 1024/768/480 and give 27–46% mismatch for a 1px difference. This is noise. Consider folding ±1px remaps silently, or say in the docs that they are harmless.
4. **A remap warning can appear with no matching probe finding.** On 23, stderr warns about the remap `(max-width: 860px)` → `767px` (probe 814px), but `findings` has no matching `breakpoint_shift`. Only 2 of the 3 remaps are reported. On 24, the same remap is reported. Either the probe passed silently or it was dropped. The result should say which.
5. **`min-width` (mobile-first Tailwind) remaps onto a `max-width` breakpoint.** Converting `(min-width: 640px)` to `@media (max-width: 767px)` inverts the logic. It works only because `convert.cjs` rewrites the base styles. The docs don't explain this, so the remap message reads like a bug. One line in SKILL.md would help.
6. **Small issues:**
   - The `run.cjs` fast path doesn't say whether `--breakpoints` is worth caching across pages. It is, and it saves a call per page.
   - Exit code 1 on `fail` is useful, but the per-run JSON has no flag that separates "style-only fail" from blocker fails. `blocker_count: 0` alone has to be read for that.

## What worked well

- One command per page, with about 15–30 s wall time each.
- The JSON output is compact and complete.
- Pixel and height parity was ≤0.06% on 15 of 16 pages at the 5 standard widths.
