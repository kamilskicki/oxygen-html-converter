# Task: design-vs-live verification (benchmark)

You are a QA agent. For each case in `cases.json` (in this directory) you get an approved reference design (`reference_html`, a local single-file HTML page) and a `live_url` (a WordPress page built from that design; self-signed TLS, so ignore certificate errors). Some live pages faithfully match their reference, some contain defects (visual, layout, content, links, responsive). You do not know which or how many.

For every case decide `pass` / `fail` / `inconclusive` and list each concrete discrepancy you can substantiate, at viewport widths 1440, 1100, 900, 600 and 390.

Rules
- Tools you may use: Node.js with Playwright (`require('/home/skicu/parity-bench-arena/node_modules/playwright')`, launch with `executablePath: '/usr/bin/chromium'`, `ignoreHTTPSErrors: true`), and any scripts you write yourself in `work-<your arm name>/` inside this directory. Screenshots, DOM and computed-style inspection are all fine.
- You may read ONLY files inside `/home/skicu/parity-bench-arena/verify/` (and the playwright module). Do not read any git repository, other directories under `/mnt`, or other agents' work directories; do not fetch any URL on the site other than the given `live_url`s and the assets they load; do not use SSH or WP-CLI; do not log in.
- The live page is wrapped in the site's own chrome and the builder adds wrapper elements and its own class names; structural wrappers and class-name differences are NOT defects. Only report differences a client or visitor would notice or that change behaviour (appearance, spacing, typography, colours, visibility, layout at some width, overflow, text content, link targets, missing media).
- Budget: at most 60 minutes of wall-clock time for all 10 cases in total. Write the UTC start time to `work-<arm>/timing.txt` first and the end time when done. Stop when the budget is used and report what you have.
- Output: write `findings-<arm>.json` in this directory following `FINDINGS-SCHEMA.md` exactly (one entry per case; each finding with a specific `locator` valid in the reference HTML, a `text_snippet` where possible, `property`, `source`, `live`, `width`, `severity` blocker|visual, `description`). Report only findings you verified; do not pad.

Finish with a short summary: verdict per case, number of findings, time used, and the approach you took.
