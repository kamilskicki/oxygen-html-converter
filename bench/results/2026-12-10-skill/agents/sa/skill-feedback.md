# Skill feedback (arm sa)

## Bugs
1. **convert.cjs puts an emoji font first in Tailwind's default font stack.** `normalizeFontFamily` (convert.cjs ~L311 and the duplicate inside the page-evaluate code at ~L690) removes the leading `ui-sans-serif`. Then step 3 moves "the first named non-generic font after system-ui" to the front. `"Apple Color Emoji"` isn't in `GENERIC_FONTS_RE` or `LEADING_UNSAFE_FONTS_RE`, so it gets moved to the front. The output was `font-family: "Apple Color Emoji", system-ui, sans-serif, ...`. Oxygen keeps only the first family, so every Tailwind page that uses the default `font-sans` rendered in the wrong font. On 03, 04 and 05 that meant 53 style findings and 14–27% pixel mismatch at every width.
   - Repro: `node scripts/convert.cjs reference/03-tw-clinic.html --prefix sa-03- --breakpoints bp.json --out out`, then `grep font-family out/fragment.html`.
   - Fix: skip emoji and symbol families (`/emoji|symbol/i`) in step 3, or treat them as generic. I worked around it with `work-sa/fix-fonts.cjs`, which moves emoji families to the end of each stack in `fragment.html` and `payload.json` before `build.cjs`. After that every page passed with 0% diff.
   - The font logic is written out twice (Node side and browser side), so the fix has to go into both copies.
2. The verifier finding for this bug was easy to act on (`ref: system-ui, live: apple color emoji`). It still didn't say that the stack had been reordered by the converter. `report.json` → `quirks_applied.font_stacks_reordered` could list before/after stacks, so this would be easier to spot.

## Docs / friction
- SKILL.md doesn't say which output field gives the published URL. `build.json` has `url`, which worked, but I had to guess.
- The SKILL.md commands don't show `--insecure` on `oxy.cjs`, `build.cjs` or `verify.cjs`. It works on all three, but the examples only show it for verify.
- `build.cjs` reads both `fragment.html` and `payload.json`. Which one wins isn't documented, so anyone post-processing the output has to patch both files.
- SKILL.md says "Review report.json before uploading". `non_native_notes` is the same boilerplate on every page, so that step added nothing here.
- The rest worked as documented: breakpoints, merged/preserve mode choice, build/rebuild with `--post-id`, compact verify output.
