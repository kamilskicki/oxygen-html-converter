# Skill benchmark, 2026-12-10

Question: does `skills/oxygen-builder/` let an agent build native Oxygen pages
better than the same agent with only Oxygen's abilities (the "naked" arms in
`../2026-12-10/RESULTS.md`)?

Same scorer and thresholds as the naked run: `bench/score-build.cjs`, pass =
<=2% pixel mismatch and <=2% height difference at 1440/1100/900/600/390.
Site: Oxygen 6.2.3, WordPress 7.2. Pages: the 12 holdout pages plus 4 new pages
(`bench/holdout2/`) written after the skill's converter existed.

## Result

| Arm | Agent | Rules | Holdout (12) | Fresh (4) | Width checks | Raw custom CSS (holdout / fresh) | Code blocks | Wall time |
|---|---|---|---|---|---|---|---|---|
| Naked `ca`+`cb` | Claude | abilities + Playwright only | 11/12 | n/a | 55/60 | 3.0% / n/a | 0% | ~39 min for 12 pages |
| Naked `xa`+`xb` | GPT | abilities + Playwright only | 11/12 | n/a | 58/60 | 3.0% / n/a | 0% | ~15 min for 12 pages |
| Round 1 `sa`+`sb` | Claude | skill v1, workarounds allowed | 12/12 | 4/4 | 80/80 | 3.1% / 12.8% | 0% | ~9 min for 16 pages |
| Round 1 `ya`+`yb` | GPT | skill v1, workarounds allowed | 12/12 | 4/4 | 80/80 | 3.1% / 12.8% | 0% | ~8 min for 16 pages |
| Round 2 `ua` | Claude | skill v2, strict: one `run.cjs` per page | 12/12 | 4/4 | 80/80 | 3.0% / 12.7% | 0% | ~6 min for 16 pages |
| Round 2 `ub` | GPT | same | 12/12 | 4/4 | 80/80 | 3.0% / 12.7% | 0% | ~6 min for 16 pages |
| Round 3 `uc` | Claude | skill v3, strict | 11/12 | 4/4 | 78/80 | 3.3% / 12.4% | 0% | ~9 min for 16 pages |
| Round 3 `ud` | GPT | same | 11/12 | 4/4 | 78/80 | 3.3% / 12.4% | 0% | ~8.5 min for 16 pages |
| Final `uf` | none (shell loop) | released skill, one `run.cjs` per page | 12/12 | 4/4 | 80/80 | 3.4% / 12.4% | 0% | 9 min 4 s for 16 pages |

Logos and images: no Oxygen placeholder on any skill page in any round
(the frozen compiler kept 0/12 logos in the naked run; naked agents kept 12/12).

Worst pixel mismatch on a passing skill page: 0.71% (07-css-architecture).

## What each round showed

- **Round 1.** Agents reached 16/16 but had to patch around converter defects
  (emoji font promoted first, system font stacks replaced by Roboto, missing
  button padding) and the skill's own verifier marked three pixel-identical
  pages as failed. So the score was the agents', not the skill's.
- **Round 2.** After fixes, agents were forbidden any workaround. Both models
  produced identical output: 16/16 on the neutral scorer, but the skill's
  verifier still failed four correct pages (`<li>` font false positive).
- **Round 3.** After a critic pass and more fixes, verifier and scorer agreed
  on every page. One real regression: 09-css-legal-rem failed (12.6% at 900 px)
  because a critic-requested removal of the Newsreader optical-size pin made
  headings narrower. The pin came back as a small measured table.
- **Final.** The released skill, run as a plain shell loop with no agent in
  between: 16/16 on both the skill's verifier and the neutral scorer.

Because rounds 2 and 3 forbade any agent judgement, the two models' outputs
were byte-for-byte the same pages. In strict mode the benchmark measures the
scripts, and the agent only chooses a prefix and reads the verdict.

## What the numbers support

- Fidelity: the skill closes the two naked-agent misses (font stack on
  04-tw-logistics, webfont on 07-css-architecture) and holds on four pages it
  had never seen.
- Time: about half a minute per page, against 1-3 minutes per page naked
  (after the naked agents had spent several minutes writing their own
  converter).
- Raw custom CSS: about the same as naked agents on the holdout (3%); 12-13% on
  the fresh pages, which use `clamp()`, `grid-template-areas` and fewer
  selectors. "Mostly native properties" is supported; "minimal raw CSS" is not.

## Limits

- One run per arm; no variance estimate. Tokens were not captured.
- Wall times for agent arms are self-reported start/end stamps.
- The converter was developed with knowledge of the 12 holdout pages'
  failure modes (via the naked agents' reports), so only the 4 fresh pages are
  a clean test, and 4 is a small sample.
- All pages are static, model-written marketing pages. No JavaScript
  behaviour, forms wiring, animation-heavy or legacy real-world markup.
- The optical-size table holds one family (Newsreader). Other variable
  families with an `opsz` axis need `--opsz` until measured.
- Page 09's fix was confirmed by the final scripted run, not by a fresh
  agent run.

## Files

- `scores/` neutral scorer output per arm (`skill-*` round 1, `skill2-*`
  round 2, `skill3-*` round 3, `skill4-uf*` final).
- `agents/<arm>/` each arm's `result.json`, `timing.txt` and
  `skill-feedback.md`.
- `TASK-round{1,2,3}.md` the briefs the agents received.
