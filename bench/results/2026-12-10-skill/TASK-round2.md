# Task: build Oxygen pages from reference HTML using the provided skill

You are given an Agent Skill in `oxygen-builder/` (read `oxygen-builder/SKILL.md` first and follow it; consult its `references/` when needed). Use it to turn each assigned reference HTML page in `reference/` into a native, editable Oxygen page on the test site, and verify it.

Rules
- Work only inside this arena directory. Create your own work directory `work-<arm>/` (arm id given in your assignment) and keep everything you write there.
- Use ONLY the skill exactly as documented: its scripts (`oxygen-builder/scripts/*.cjs`) with their documented flags. STRICT: do NOT write helper scripts, do NOT hand-edit converter output, and do NOT use `--patch` or any manual CSS/HTML fix. If a page fails verification after following SKILL.md, record `fail` with the verdict and move on. The point of this run is to measure the skill unaided. Do not use WP-CLI, SSH, wp-admin or other tools.
- Site credentials are in the env file `~/.config/parity-bench/oxytest.env`. Pass it with `--env-file`. Never print, copy or log its contents. The site uses a self-signed certificate (use the skill's insecure opt-in). Chromium: set `OXY_CHROMIUM=/usr/bin/chromium`. `playwright` resolves from `./node_modules`.
- Page title for each design: `zz-converter-test-bench-skill2-<arm>-<design id>` (design id = the two-digit number at the start of the file name, e.g. `01`). Class prefix: `<arm>-<design id>-`. Publish each page.
- The built page must not depend on JavaScript or a Tailwind runtime.
- Budget: at most 5 minutes of wall time per page. If a page does not pass verification within budget, leave the best version published and move on.
- Do not delete or modify anything on the site that you did not create. Do not run cleanup at the end; pages are scored afterwards.

Record
- `work-<arm>/timing.txt`: one line per design `<id> <start ISO-8601 UTC> <end ISO-8601 UTC>` (use `date -u +%FT%TZ`), plus one first line `start <time>` when you begin reading the skill and a last line `end <time>`.
- `work-<arm>/result.json`: `{ "<id>": { "url": "...", "post_id": 123, "verify": "pass|fail|inconclusive", "builds": <number of build/rebuild runs>, "notes": "what you had to do beyond the documented workflow, what is knowingly wrong" } }`.
- `work-<arm>/skill-feedback.md`: concrete problems with the skill: wrong or missing instructions, script bugs (with the command and error), steps where you had to guess, anything unnecessary. Be specific and brief.

Final reply: a table of design id, URL, verifier verdict, minutes, plus the main points of your skill feedback.
