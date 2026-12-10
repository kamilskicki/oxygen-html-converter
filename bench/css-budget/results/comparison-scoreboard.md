# CSS Budget Multi-Branch Comparison Scoreboard

**Target (at 500 imported pages):** CSS bytes shipped per page view **≤ 1.00×** original HTML page's own CSS, and Chromium unused-CSS share **≤ 20.0%**.

## 1. Branch / Commit Comparison (Highest Checkpoint)

| Label / Branch | Commit | Pages (N) | `selectors.css` (raw / gz) | Mean `post-*.css` | Per-View CSS (raw / gz) | Source CSS (mean) | Ratio vs Source (target ≤ 1.00×) | Unused CSS % (target ≤ 20%) | Global Selectors (`.ohc-*` cls) | Blocking CSS | FCP local / 4G | Fidelity (offline / visual) |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| `master` | `1833679` | 500 | 2.91 MB / 403.1 KB | 680 B | 2.91 MB / 403.4 KB | 15.4 KB | 192.99× (FAIL) | 99.6% (FAIL) | 11,979 (11,954) | 2.96 | 196.0 ms / 488.0 ms | comp 39/42, vis 37/42 |
| `css-c/zero-orphans (#17)` | `c175197` | 500 | 2.91 MB / 403.1 KB | 680 B | 2.91 MB / 403.4 KB | 15.4 KB | 192.99× (FAIL) | 99.6% (FAIL) | 11,979 (11,954) | 2.96 | 268.0 ms / 588.0 ms | not run |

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

## 2. Scale Curve — `css-c/zero-orphans (#17)` (`c175197`, engine: `oxygen-formatCss`)

| Pages (N) | `selectors.css` | `selectors.css` (gz) | Mean `post-*.css` | Per-View CSS | Ratio vs Source | Unused CSS % | Global Selectors | Class Refs / Reuses | Dup Selectors (Waste) | Refcount=1 Bytes | Refcount≥2 Bytes | FCP 4G |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 10 | 141.0 KB | 16.9 KB | 572 B | 141.6 KB | 8.86× | 92.0% | 516 | 533 / 24 | 26 (11.2 KB) | 137.2 KB | 3.8 KB | 184.0 ms |
| 42 | 469.3 KB | 56.3 KB | 292 B | 469.6 KB | 41.31× | 97.9% | 1,784 | 1,904 / 145 | 92 (19.1 KB) | 447.4 KB | 22.0 KB | 244.0 ms |
| 50 | 572.1 KB | 69.6 KB | 867 B | 573.0 KB | 46.67× | 98.2% | 2,338 | 2,526 / 213 | 162 (25.9 KB) | 546.6 KB | 25.6 KB | 232.0 ms |
| 58 | 630.0 KB | 77.5 KB | 919 B | 630.9 KB | 54.85× | 98.4% | 2,677 | 2,937 / 285 | 183 (27.5 KB) | 598.9 KB | 31.1 KB | 212.0 ms |
| 100 | 823.1 KB | 106.4 KB | 800 B | 823.8 KB | 64.61× | 98.6% | 3,538 | 6,028 / 2,515 | 289 (37.6 KB) | 548.3 KB | 274.8 KB | 228.0 ms |
| 250 | 1.62 MB | 219.9 KB | 726 B | 1.62 MB | 113.50× | 99.2% | 6,774 | 17,731 / 10,982 | 792 (89.1 KB) | 1.23 MB | 397.1 KB | 392.0 ms |
| 500 | 2.91 MB | 403.1 KB | 680 B | 2.91 MB | 192.99× | 99.6% | 11,979 | 37,538 / 25,584 | 1,655 (181.0 KB) | 2.34 MB | 576.4 KB | 588.0 ms |

```text
Site-wide selectors.css growth — css-c/zero-orphans (#17)

N=10     | ██░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░ 141.0 KB
N=42     | ██████░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░ 469.3 KB
N=50     | ███████░░░░░░░░░░░░░░░░░░░░░░░░░░░░░ 572.1 KB
N=58     | ████████░░░░░░░░░░░░░░░░░░░░░░░░░░░░ 630.0 KB
N=100    | ██████████░░░░░░░░░░░░░░░░░░░░░░░░░░ 823.1 KB
N=250    | ████████████████████░░░░░░░░░░░░░░░░ 1.62 MB
N=500    | ████████████████████████████████████ 2.91 MB
```

## 3. Live Oxygen 6.2.3 Calibration (`oxytest.lab`)

| Metric | Offline Simulated | Live Oxygen 6.2.3 | Ratio (Live / Offline) |
|---|---:|---:|---:|
| Pages imported | 58 | 58 | — |
| `selectors.css` bytes | 630.0 KB | 718.5 KB | 1.14× |
| Mean `post-*.css` bytes | 919 B | 919 B | 1.00× |
| Global Oxygen selectors | 2,677 | 2,678 | 1.00× |
| Chromium unused CSS % (mean) | 98.4% | 98.3% | — |
| Render-blocking stylesheets | 2.71 | 2.92 | — |
| Live median FCP | 72.0 ms | 320.0 ms | — |

## 4. Calibrated Cost Model — Bytes per Page View vs Page Count

Fitted parameters: Oxygen 6.2.3 expansion factor = **1.1405×**, mean original page CSS = **15.4 KB**, mean compiled single-page CSS = **20.6 KB**, active desktop CSS = **15.8 KB** (76.7% of page CSS).

- **master:** `selectors.css(N) = 31257.991 * N^0.758` (R² = 0.9944)
- **shared (CSS-A canonical dedup):** `selectors.css(N) = 29195.3356 * N^0.761` (R² = 0.9929)
- **local (CSS-B pure per-page):** `selectors.css(N) = 0 B`, `post(N) = 20.6 KB` (O(1) per page view)
- **combined (placement contract refcount≥2):** `selectors.css(N) = 1359.4173 * N^1` (R² = 0.7873) + `post = 5.8 KB`
- **combined-promoted (selective site-wide chrome promotion):** bounded global design-system core + page-local `post-<id>.css`

| Strategy | N=1 | N=10 | N=50 | N=100 | N=250 | N=500 | N=500 Ratio vs Source | N=500 Unused % |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| `master` | 31.2 KB | 175.5 KB | 592.9 KB | 1002.2 KB | 1.96 MB | 3.31 MB | 220.02× (FAIL) | 99.5% (FAIL) |
| `shared` | 29.2 KB | 165.1 KB | 560.3 KB | 949.1 KB | 1.86 MB | 3.15 MB | 209.37× (FAIL) | 99.5% (FAIL) |
| `local` | 20.6 KB | 20.6 KB | 20.6 KB | 20.6 KB | 20.6 KB | 20.6 KB | 1.33× (FAIL) | 23.3% (FAIL) |
| `combined` | 20.6 KB | 19.0 KB | 72.2 KB | 138.5 KB | 337.7 KB | 669.6 KB | 43.42× (FAIL) | 97.6% (FAIL) |
| `combined-promoted` | 20.6 KB | 22.1 KB | 22.1 KB | 22.1 KB | 22.1 KB | 22.1 KB | 1.43× (FAIL) | 28.6% (FAIL) |

### Crossover Points

- **master** exceeds 1.00× original page CSS at **N = 1** pages (and >20% unused CSS at **N = 1**).
- **shared (CSS-A alone)** exceeds 1.00× original page CSS at **N = 1** pages (and >20% unused CSS at **N = 1**).
- **local (CSS-B)** beats **master** starting at **N = 1** pages, and beats **shared (CSS-A)** starting at **N = 1** pages.
- **combined (strict refcount≥2)** exceeds 1.00× original CSS at **N = 1** pages (and >20% unused at **N = 1**); pure **local** beats strict refcount≥2 on single-view bytes starting at **N = 12** pages.
- **Selective promotion (`combined-promoted`)** beats pure **local** on HTTP-cached amortized session transfer at **K ≥ 2** page views per visit.

