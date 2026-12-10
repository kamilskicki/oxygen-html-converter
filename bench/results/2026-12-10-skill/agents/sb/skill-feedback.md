# Skill feedback (arm sb)

Helper written: `work-sb/run.sh` chains convert -> build -> verify and, if `<id>/patch.sed` exists, applies it to `conv/fragment.html` and copies the result into `payload.json`. What was missing: the skill has no step for editing the CSS before a build. Also, `build.cjs` reads `payload.json` before `fragment.html`, so editing only `fragment.html` (what SKILL.md step 5 implies with "adjust the source or fragment") does nothing.

## Bugs
1. **UA `<button>` padding not restated** (07, 08, 09, 10, 11, 12). `convert.cjs` adds a `<prefix>ua-button` class with font-family, font-size and line-height, but not the UA padding `1px 6px`. Oxygen's TextLink has 0 padding, so `verify.cjs` reports `padding-left/right ref 6px live 0px` at 600/390 and the page fails. Fix: restate padding (and border/background, if not authored) in the ua-button class.
2. **`normalizeFontStack` promotes emoji fonts** (22). For Tailwind's default stack `ui-sans-serif, system-ui, sans-serif, "Apple Color Emoji", ...`, it drops `ui-sans-serif`, finds `system-ui` first, and moves the first "real" family up, which is `"Apple Color Emoji"`. Oxygen keeps only the first family, so the page renders in the wrong font (16.9% pixel diff). Fix: exclude emoji/symbol fonts and keep `system-ui` (Oxygen accepts it: `system-ui, sans-serif` passed at about 0.04%).
3. **System stack `-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`** (08, 10, 12). The converter promotes `Roboto`. Oxygen then loads Roboto from Google Fonts, while the reference renders the OS sans (Roboto is not loaded there). Result: 13–20% pixel diff. Using `sans-serif` gives a 0.000% pixel diff, but `verify.cjs primaryFont()` skips the same aliases and expects `roboto`, so it reports a font-family style_mismatch on every text node and the verdict is `fail`. The converter and verifier disagree with what the browser renders. Fix both: when no family in the stack is loaded as a webfont, emit `system-ui`/`sans-serif`, and compare the font actually rendered (or the first available family), not the first non-alias name.

## Docs
- Step 5 doesn't say that `payload.json` takes precedence over `fragment.html`, and gives no supported way to tweak CSS before a rebuild (for example a `--css-append` or patch hook).
- The troubleshooting font section only covers webfonts. Add the system-stack case from item 3.
- Everything else (breakpoints, build/rebuild, --insecure, OXY_CHROMIUM) worked as documented. 24 passed with no intervention.
