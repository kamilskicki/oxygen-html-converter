# CSS Budget Scoreboard — master

**Target (at 500 imported pages):** CSS bytes shipped per page view **≤ 1.00×** original HTML page's own CSS, and Chromium unused-CSS share **≤ 20.0%**.

## 1. Branch / Commit Comparison (Highest Checkpoint)

| Label / Branch | Commit | Pages (N) | `selectors.css` (raw / gz) | Mean `post-*.css` | Per-View CSS (raw / gz) | Source CSS (mean) | Ratio vs Source (target ≤ 1.00×) | Unused CSS % (target ≤ 20%) | Global Selectors (`.ohc-*` cls) | Blocking CSS | FCP local / 4G | Fidelity (offline / visual) |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| `master` | `1833679` | 500 | 2.91 MB / 403.1 KB | 680 B | 2.91 MB / 403.4 KB | 15.4 KB | 192.99× (FAIL) | 99.6% (FAIL) | 11,979 (11,954) | 2.96 | 196.0 ms / 488.0 ms | not run |

## 2. Scale Curve — `master` (`1833679`, engine: `oxygen-formatCss`)

| Pages (N) | `selectors.css` | `selectors.css` (gz) | Mean `post-*.css` | Per-View CSS | Ratio vs Source | Unused CSS % | Global Selectors | Class Refs / Reuses | Dup Selectors (Waste) | Refcount=1 Bytes | Refcount≥2 Bytes | FCP 4G |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 10 | 141.0 KB | 16.9 KB | 572 B | 141.6 KB | 8.86× | 92.0% | 516 | 533 / 24 | 26 (11.2 KB) | 137.2 KB | 3.8 KB | 124.0 ms |
| 42 | 469.3 KB | 56.3 KB | 292 B | 469.6 KB | 41.31× | 97.9% | 1,784 | 1,904 / 145 | 92 (19.1 KB) | 447.4 KB | 22.0 KB | 184.0 ms |
| 50 | 572.1 KB | 69.6 KB | 867 B | 573.0 KB | 46.67× | 98.2% | 2,338 | 2,526 / 213 | 162 (25.9 KB) | 546.6 KB | 25.6 KB | 192.0 ms |
| 58 | 630.0 KB | 77.5 KB | 919 B | 630.9 KB | 54.85× | 98.4% | 2,677 | 2,937 / 285 | 183 (27.5 KB) | 598.9 KB | 31.1 KB | 196.0 ms |
| 100 | 823.1 KB | 106.4 KB | 800 B | 823.8 KB | 64.61× | 98.6% | 3,538 | 6,028 / 2,515 | 289 (37.6 KB) | 548.3 KB | 274.8 KB | 220.0 ms |
| 250 | 1.62 MB | 219.9 KB | 726 B | 1.62 MB | 113.50× | 99.2% | 6,774 | 17,731 / 10,982 | 792 (89.1 KB) | 1.23 MB | 397.1 KB | 312.0 ms |
| 500 | 2.91 MB | 403.1 KB | 680 B | 2.91 MB | 192.99× | 99.6% | 11,979 | 37,538 / 25,584 | 1,655 (181.0 KB) | 2.34 MB | 576.4 KB | 488.0 ms |

```text
Site-wide selectors.css growth — master

N=10     | ██░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░ 141.0 KB
N=42     | ██████░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░ 469.3 KB
N=50     | ███████░░░░░░░░░░░░░░░░░░░░░░░░░░░░░ 572.1 KB
N=58     | ████████░░░░░░░░░░░░░░░░░░░░░░░░░░░░ 630.0 KB
N=100    | ██████████░░░░░░░░░░░░░░░░░░░░░░░░░░ 823.1 KB
N=250    | ████████████████████░░░░░░░░░░░░░░░░ 1.62 MB
N=500    | ████████████████████████████████████ 2.91 MB
```

## 4. Calibrated Cost Model — Bytes per Page View vs Page Count

Fitted parameters: Oxygen 6.2.3 expansion factor = **1×**, mean original page CSS = **15.4 KB**, mean compiled single-page CSS = **18.0 KB**, active desktop CSS = **12.0 KB** (66.6% of page CSS).

- **master:** `selectors.css(N) = 27407.2697 * N^0.758` (R² = 0.9944)
- **shared (CSS-A canonical dedup):** `selectors.css(N) = 25598.716 * N^0.761` (R² = 0.9929)
- **local (CSS-B pure per-page):** `selectors.css(N) = 0 B`, `post(N) = 18.0 KB` (O(1) per page view)
- **combined (placement contract refcount≥2):** `selectors.css(N) = 1191.9485 * N^1` (R² = 0.7873) + `post = 5.1 KB`
- **combined-promoted (selective site-wide chrome promotion):** bounded global design-system core + page-local `post-<id>.css`

| Strategy | N=1 | N=10 | N=50 | N=100 | N=250 | N=500 | N=500 Ratio vs Source | N=500 Unused % |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| `master` | 27.4 KB | 154.0 KB | 519.9 KB | 878.8 KB | 1.72 MB | 2.91 MB | 192.92× (FAIL) | 99.6% (FAIL) |
| `shared` | 25.7 KB | 144.8 KB | 491.4 KB | 832.3 KB | 1.63 MB | 2.76 MB | 183.58× (FAIL) | 99.6% (FAIL) |
| `local` | 18.0 KB | 18.0 KB | 18.0 KB | 18.0 KB | 18.0 KB | 18.0 KB | 1.17× (FAIL) | 33.4% (FAIL) |
| `combined` | 18.0 KB | 16.7 KB | 63.3 KB | 121.5 KB | 296.1 KB | 587.1 KB | 38.07× (FAIL) | 98.0% (FAIL) |
| `combined-promoted` | 18.0 KB | 19.4 KB | 19.4 KB | 19.4 KB | 19.4 KB | 19.4 KB | 1.26× (FAIL) | 38.1% (FAIL) |

### Crossover Points

- **master** exceeds 1.00× original page CSS at **N = 1** pages (and >20% unused CSS at **N = 1**).
- **shared (CSS-A alone)** exceeds 1.00× original page CSS at **N = 1** pages (and >20% unused CSS at **N = 1**).
- **local (CSS-B)** beats **master** starting at **N = 1** pages, and beats **shared (CSS-A)** starting at **N = 1** pages.
- **combined (strict refcount≥2)** exceeds 1.00× original CSS at **N = 1** pages (and >20% unused at **N = 1**); pure **local** beats strict refcount≥2 on single-view bytes starting at **N = 12** pages.
- **Selective promotion (`combined-promoted`)** beats pure **local** on HTTP-cached amortized session transfer at **K ≥ 2** page views per visit.

