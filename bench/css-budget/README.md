# CSS Budget Harness, Offline CI Gate & Scale Proof (`bench/css-budget/`)

Reproducible yardstick for measuring site-wide CSS growth, per-page-view transfer size, Chromium CSS coverage, render-blocking stylesheets, First Contentful Paint (FCP), selector counts, and fidelity across branches and commits of **HTML Importer for Oxygen**.

## Target (at 500 imported pages)

- **CSS bytes shipped per page view:** `≤ 1.00×` the original HTML page's own CSS.
- **Unused CSS share (Chromium CSS coverage):** `≤ 20.0%`.

## Quick Start (for CSS-A / CSS-B / CSS-C & Integrators)

```bash
# 1. Run the fast offline CI regression gate (50 pure-CSS pages, ~15-25s, zero network)
npm run test:css-budget

# 2. Run the full 58-page real corpus (42 fixtures + 16 bench holdouts) on your branch
node bench/css-budget/run.cjs \
  --label my-branch \
  --scale 58 \
  --checkpoints 10,42,50,58 \
  --out bench/css-budget/results/my-branch-58.json \
  --out-md bench/css-budget/results/my-branch-58.md

# 3. Run the deterministic 500-page scale proof (seed=20261210)
node bench/css-budget/run.cjs \
  --label my-branch \
  --scale 500 \
  --checkpoints 10,50,100,250,500 \
  --out bench/css-budget/results/my-branch-500.json \
  --out-md bench/css-budget/results/my-branch-500.md

# 4. Evaluate another checkout read-only and compare branches side-by-side
node bench/css-budget/run.cjs \
  --repo /path/to/other-worktree \
  --label css-a \
  --scale 500 \
  --checkpoints 10,50,100,250,500 \
  --out /tmp/css-a-500.json

node bench/css-budget/run.cjs \
  --compare bench/css-budget/results/master-500.json /tmp/css-a-500.json \
  --out-md /tmp/comparison.md
```

## Components

| File | Responsibility |
|---|---|
| `corpus.cjs` | Loads the 42 fixtures (`fixtures/html/fixture-index.json`) + 16 bench pages (`bench/holdout/`, `bench/holdout2/`) = 58 real pages, and deterministically synthesises up to N=500 distinct pages (`seed=20261210`) across `template-family` (50%), `theme-reskin` (30%), and `hybrid-mashup` (20%) archetypes. |
| `simulate-oxygen-store.php` | Runs the target checkout's real PHP `DialectSanitizer` + `CssTokenizer` and builds a simulated Oxygen global selector store + per-post `post-<id>.css`. When a read-only Oxygen plugin directory is present (`OHC_OXYGEN_DIR` or `--oxygen-dir`), loads Oxygen's own `\Breakdance\Render\formatCss()` read-only; falls back to a deterministic pure-PHP minifier in clean CI runners. |
| `measure-browser.cjs` | Serves simulated checkpoints over local HTTP (with gzip) or loads live `oxytest.lab` URLs in Chromium to measure CSS coverage (`used` / `unused %`), transfer bytes, render-blocking stylesheet counts, and FCP (both local and CDP Fast 4G). |
| `cost-model.cjs` | Fits Heaps' law growth curves (`y = a * N^b`) and predicts per-page-view CSS bytes, unused CSS %, and strategy crossover points for `master`, `shared` (CSS-A), `local` (CSS-B), `combined` (refcount≥2), and `combined-promoted`. |
| `scoreboard.cjs` | Formats JSON reports into Markdown scoreboards with branch comparison tables, scale curves, ASCII bar plots, live calibration tables, and cost-model crossovers. |
| `run.cjs` | Main CLI orchestrator (compile → simulate → browser coverage/FCP → optional fidelity gates → JSON + Markdown scoreboard). |
| `gate.cjs` + `baseline.json` | Offline CI regression gate wired into `.github/workflows/ci.yml` (`npm run test:css-budget`). Fails non-zero on site-wide CSS-growth regressions (>2% bytes/selectors or >1.5pp unused CSS or any sanitizer/compile error). |
| `live-calibrate.cjs` | Imports the 58 real pages onto `oxytest.lab` (`zz-converter-test-d-*`), measures real Oxygen 6.2.3 `selectors.css` + `post-*.css` + live Chromium CSS coverage/FCP, and calibrates the offline model against real Oxygen. |
| `selftest.cjs` | Fast unit self-test for corpus determinism, coverage range merging, cost model math, scoreboard rendering, and regression gate failure behavior. |

## Environment Notes

- **PHP:** automatically uses `OHC_PHP` (if set), system `php` (GitHub Actions CI), or rootless `podman` (`docker.io/library/php:8.3-cli`).
- **Chromium:** uses `OHC_CHROMIUM` or `/usr/bin/chromium`.
- **Read-only Oxygen CSS code:** set `OHC_OXYGEN_DIR=/path/to/oxygen` (auto-detected locally at `/mnt/LAB/WordPress/Html to Oxygen/oxygen`).
- **Updating the CI baseline:** only run `node bench/css-budget/gate.cjs --update-baseline` when tightening/improving CSS budgets intentionally.
