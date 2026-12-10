# CSS Budget Scoreboard — integrated

**Target (at 500 imported pages):** CSS bytes shipped per page view **≤ 1.00×** original HTML page's own CSS, and Chromium unused-CSS share **≤ 20.0%**.

## 1. Branch / Commit Comparison (Highest Checkpoint)

| Label / Branch | Commit | Pages (N) | `selectors.css` (raw / gz) | Mean `post-*.css` | Per-View CSS (raw / gz) | Source CSS (mean) | Ratio vs Source (target ≤ 1.00×) | Unused CSS % (target ≤ 20%) | Global Selectors (`.ohc-*` cls) | Blocking CSS | FCP local / 4G | Fidelity (offline / visual) |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| `integrated` | `97c50af` | 500 | 2.91 MB / 403.1 KB | 680 B | 18.1 KB / 3.4 KB | 15.4 KB | 1.17× (FAIL) | 15.9% (PASS) | 11,979 (11,954) | 2.96 | 64.0 ms / 108.0 ms | not run |

## 2. Scale Curve — `integrated` (`97c50af`, engine: `oxygen-formatCss`)

| Pages (N) | `selectors.css` | `selectors.css` (gz) | Mean `post-*.css` | Per-View CSS | Ratio vs Source | Unused CSS % | Global Selectors | Class Refs / Reuses | Dup Selectors (Waste) | Refcount=1 Bytes | Refcount≥2 Bytes | FCP 4G |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 10 | 141.0 KB | 16.9 KB | 572 B | 15.3 KB | 0.95× | 21.4% | 516 | 533 / 24 | 26 (11.2 KB) | 137.2 KB | 3.8 KB | 124.0 ms |
| 50 | 572.1 KB | 69.6 KB | 867 B | 13.1 KB | 1.06× | 17.6% | 2,338 | 2,526 / 213 | 162 (25.9 KB) | 546.6 KB | 25.6 KB | 108.0 ms |
| 58 | 630.0 KB | 77.5 KB | 919 B | 12.6 KB | 1.09× | 18.3% | 2,677 | 2,937 / 285 | 183 (27.5 KB) | 598.9 KB | 31.1 KB | 108.0 ms |
| 100 | 823.1 KB | 106.4 KB | 800 B | 14.3 KB | 1.12× | 17.7% | 3,538 | 6,028 / 2,515 | 289 (37.6 KB) | 548.3 KB | 274.8 KB | 112.0 ms |
| 250 | 1.62 MB | 219.9 KB | 726 B | 17.1 KB | 1.17× | 17.4% | 6,774 | 17,731 / 10,982 | 792 (89.1 KB) | 1.23 MB | 397.1 KB | 112.0 ms |
| 500 | 2.91 MB | 403.1 KB | 680 B | 18.1 KB | 1.17× | 15.9% | 11,979 | 37,538 / 25,584 | 1,655 (181.0 KB) | 2.34 MB | 576.4 KB | 108.0 ms |

```text
Site-wide selectors.css growth — integrated

N=10     | ██░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░ 141.0 KB
N=50     | ███████░░░░░░░░░░░░░░░░░░░░░░░░░░░░░ 572.1 KB
N=58     | ████████░░░░░░░░░░░░░░░░░░░░░░░░░░░░ 630.0 KB
N=100    | ██████████░░░░░░░░░░░░░░░░░░░░░░░░░░ 823.1 KB
N=250    | ████████████████████░░░░░░░░░░░░░░░░ 1.62 MB
N=500    | ████████████████████████████████████ 2.91 MB
```

## 4. Calibrated Cost Model — Bytes per Page View vs Page Count

Fitted parameters: Oxygen 6.2.3 expansion factor = **1×**, mean original page CSS = **15.4 KB**, mean compiled single-page CSS = **18.0 KB**, active desktop CSS = **13.8 KB** (76.7% of page CSS).

- **master:** `selectors.css(N) = 26988.6467 * N^0.7604` (R² = 0.9944)
- **shared (CSS-A canonical dedup):** `selectors.css(N) = 25022.0863 * N^0.7644` (R² = 0.9931)
- **local (per-view selector slicing):** `selectors.css(N)` stays on disk for builder/fallback; front-end per-view bundle = `18.0 KB` (O(1) per page view)

| Strategy | N=1 | N=10 | N=50 | N=100 | N=250 | N=500 | N=500 Ratio vs Source | N=500 Unused % |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| `master` | 27.0 KB | 152.5 KB | 516.8 KB | 875.0 KB | 1.71 MB | 2.90 MB | 192.83× (FAIL) | 99.5% (FAIL) |
| `shared` | 25.1 KB | 142.7 KB | 486.8 KB | 826.4 KB | 1.63 MB | 2.76 MB | 183.28× (FAIL) | 99.5% (FAIL) |
| `local` | 18.0 KB | 18.0 KB | 18.0 KB | 18.0 KB | 18.0 KB | 18.0 KB | 1.17× (FAIL) | 23.3% (FAIL) |

### Crossover Points

- **master** exceeds 1.00× original page CSS at **N = 1** pages (and >20% unused CSS at **N = 1**).
- **shared (CSS-A alone)** exceeds 1.00× original page CSS at **N = 1** pages (and >20% unused CSS at **N = 1**).
- **local (per-view slicing)** beats **master** starting at **N = 1** pages, and beats **shared (CSS-A)** starting at **N = 1** pages.

