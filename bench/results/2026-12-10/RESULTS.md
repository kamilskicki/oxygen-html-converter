# Parity pivot gate: results (2026-12-10)

Two experiments decided whether to build "Parity" (verify + reconcile toolkit).
Both kill rules triggered. Verify v1 was not built.

Site: oxytest.lab (WP 7.2, Oxygen 6.2.3). Pages: the 12 unseen holdout designs in
`bench/holdout/`. Agents: Claude Opus 5.5 and GPT-6.2 Sol, one run each per arm.

## 1. Verifier test (decides the pivot)

10 blinded cases: 5 pages with 30 seeded defects, 5 "clean" twins. Agents had only
Playwright and the reference HTML. Kill rule: agents within ~10 points of the
harness on defect recall.

| Verifier                  | Recall (30) | Located | Findings on clean pages | Wall time |
|---------------------------|-------------|---------|-------------------------|-----------|
| Existing harness          | 14 (46.7%)  | 6       | 5                       | n/a       |
| Claude Opus 5.5 + Playwright | 29 (96.7%) | 27    | 0                       | ~5 min    |
| GPT-6.2 Sol + Playwright  | 30 (100%)   | 30      | 8 (5 of them real)      | 8 min 57 s |

The 5 real "false" findings: on every compiler-built page the header logo (a
data-URI SVG `<img>`) is replaced by Oxygen's grey placeholder image after
`oxygen/html-to-page`. The harness, the pixel gate, the Claude agent and the
benchmark's ground truth all missed it. The other 3 GPT findings (heavier font
strokes on two pages) are unverified.

Outcome: kill rule triggered by ~50 points.

## 2. Build test (decides compiler investment)

Agents had only Oxygen's own abilities (`bench/oxy.cjs`) plus Playwright to look.
Pass = <=2% pixel mismatch and <=2% height difference at 1440/1100/900/600/390.
Kill rule: naked agents pass >=78% of holdout.

| Arm                     | Pages pass | Width checks | Raw custom CSS | Logos kept | Wall time (6 pages) |
|-------------------------|-----------|---------------|----------------|-----------|---------------------|
| Compiler (frozen)       | 12/12     | 60/60         | 32.2%          | 0/12      | n/a                 |
| Claude `ca` (01-06, Tailwind) | 5/6 | 25/30         | 3.6%           | 6/6       | ~20 min incl. tooling |
| Claude `cb` (07-12, CSS)      | 6/6 | 30/30         | 1.9%           | 6/6       | ~19 min incl. tooling |
| GPT `xa` (01-06, Tailwind)    | 6/6 | 30/30         | 3.4%           | 6/6 (inline SVG) | ~6.5 min     |
| GPT `xb` (07-12, CSS)         | 5/6 | 28/30         | 2.4%           | 6/6 (inline SVG) | ~8.5 min     |

Claude 11/12 (92%), GPT 11/12 (92%). Failures: `ca` 04-tw-logistics (5-8%, font
stack cut to system-ui); `xb` 07-css-architecture (2.1-2.3% at 600/390, webfont).
Code-block share was 0% for every agent arm.

Outcome: kill rule triggered. All four runs wrote their own reference-to-Oxygen
converter script in roughly 3-10 minutes, then spent most of their time on the
same Oxygen importer quirks (see agents' reports and scripts in `agents/`).

## Limits

- One run per arm, no variance estimate. Token cost not recorded.
- Holdout pages are static, model-written marketing pages (150-220 elements);
  no animation, no JS interaction, no legacy real-world markup.
- Seeded defects are discrete and sit on compiler-built pages whose DOM mirrors
  the reference, which makes element matching easy for every verifier.
- Forms on agent pages are plain inputs; hover/focus states were not scored.
- The scorer's 2% pixel threshold does not catch a 28 px logo swap.

## Files

- `scores/` scorer output per arm; `agents/` findings, results, timings and the
  scripts each agent wrote; `TASK-*.md` the briefs the agents received.
