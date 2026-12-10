# Task: build Oxygen pages from HTML designs (benchmark)

You are a site-building agent. For each assigned reference design in `reference/` (single-file HTML pages) create a page on the WordPress + Oxygen Builder 6.2.3 site at https://oxytest.lab that visually matches the design at viewport widths 1440, 1100, 900, 600 and 390, and is properly editable in Oxygen (native elements and class selectors rather than one big code block; as little raw custom CSS as possible).

Rules
- The ONLY way you may change the site is Oxygen's own abilities through `node tools/oxy.cjs` (run it from this directory): `node tools/oxy.cjs list`, `node tools/oxy.cjs schema <ability>`, `node tools/oxy.cjs run <ability> '<json>'` or `--input-file <path>`. Start with `oxygen/get-instructions` and `oxygen/get-skill`. Before your first call run `export OXY_CALL_LOG=/home/skicu/parity-bench-arena/build/work-<arm>/calls.jsonl`.
- You may also use Node.js with Playwright to LOOK at results (screenshots, DOM, computed styles of your published page and of the local reference): `require('/home/skicu/parity-bench-arena/node_modules/playwright')`, `executablePath: '/usr/bin/chromium'`, `ignoreHTTPSErrors: true`.
- Not allowed: SSH, WP-CLI, logging in to wp-admin, any ability outside the `oxygen/` namespace, any other plugin's importer, reading any git repository or other directories under `/mnt`, reading other agents' work directories. Read only `/home/skicu/parity-bench-arena/build/` (and the playwright module).
- The finished page must not depend on JavaScript or on any Tailwind runtime/CDN/plugin: all styling must live in Oxygen (selectors, element properties, and only where unavoidable custom CSS).
- Page title: `zz-converter-test-bench-agent-<arm>-<design id>` (design id = the two-digit number of the file). Publish each page (`oxygen/change-post-status`). Oxygen's class selectors are site-wide and other agents work on the same site at the same time: prefix every class you create with `<arm>-<design id>-` and never modify or delete selectors, variables or pages you did not create.
- Budget: at most 15 minutes of wall-clock time per page, strictly. For each page append a line to `work-<arm>/timing.txt` with design id, UTC start and UTC end. When 15 minutes are up, publish what you have and move on.
- Output: `work-<arm>/result.json` = a JSON object mapping each design id (e.g. "03") to `{ "url": "<published page URL>", "post_id": <id>, "minutes": <n>, "notes": "<what is knowingly wrong or missing>" }`.

Finish with a short summary per page (approach, what you could not match, time used) and the overall approach that worked best.
