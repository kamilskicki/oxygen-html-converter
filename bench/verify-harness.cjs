#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const { runCompare } = require('../tests/visual/compare.cjs');
const { compareLiveComputedStyles } = require('../tests/live/live-computed-diff.cjs');

const REPO_ROOT = path.resolve(__dirname, '..');
const DEFAULT_CASES_PATH = path.join(__dirname, 'defects', 'cases.json');
const DEFAULT_OUT_PATH = path.join(REPO_ROOT, '.overhaul', 'tmp', 'w21', 'harness-findings.json');
const DEFAULT_WORK_DIR = path.join(REPO_ROOT, '.overhaul', 'tmp', 'w21', 'harness-work');
const WIDTHS = [1440, 1100, 900, 600, 390];
const VISUAL_THRESHOLD = 0.02;
const HIDE_SELECTORS = ['.oxygen-built-with-badge', '.oxy-skip-link'];
const COMPILED_ROOT = 'main#oxy-main';

function parseArgs(argv) {
  const opts = {
    casesPath: DEFAULT_CASES_PATH,
    outPath: DEFAULT_OUT_PATH,
    workDir: DEFAULT_WORK_DIR,
    only: null,
    concurrency: 4,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--cases') opts.casesPath = path.resolve(argv[++i]);
    else if (a === '--out') opts.outPath = path.resolve(argv[++i]);
    else if (a === '--work-dir') opts.workDir = path.resolve(argv[++i]);
    else if (a === '--only') opts.only = argv[++i];
    else if (a === '--concurrency') opts.concurrency = Number.parseInt(argv[++i], 10);
    else if (a === '-h' || a === '--help') {
      console.log(
        [
          'Usage:',
          '  node bench/verify-harness.cjs [--cases bench/defects/cases.json] [--out <findings.json>] [--only <substr>]',
        ].join('\n')
      );
      process.exit(0);
    } else {
      throw new Error(`Unknown option: ${a}`);
    }
  }
  return opts;
}

function formatBox(b) {
  if (!b) return '';
  return `(${b.x},${b.y} ${b.width}x${b.height})`;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const casesDoc = JSON.parse(fs.readFileSync(opts.casesPath, 'utf8'));
  const widths = Array.isArray(casesDoc.widths) && casesDoc.widths.length ? casesDoc.widths : WIDTHS;

  let cases = casesDoc.cases || [];
  if (opts.only) {
    cases = cases.filter((c) => c.case_id.toLowerCase().includes(opts.only.toLowerCase()));
  }
  if (cases.length === 0) {
    throw new Error(`No cases to verify from ${opts.casesPath}`);
  }

  // Stage minimal pairs directory containing ONLY reference source.html + live compiled.url
  // (zero compiler intermediate files: no dialect.html, no compiled.html, no ohc-* class map).
  const pairsDir = path.join(opts.workDir, 'pairs');
  const visualOutDir = path.join(opts.workDir, 'visual');
  fs.rmSync(pairsDir, { recursive: true, force: true });
  fs.rmSync(visualOutDir, { recursive: true, force: true });
  fs.mkdirSync(pairsDir, { recursive: true });

  const resolvedCases = [];
  for (const c of cases) {
    const refAbs = path.resolve(REPO_ROOT, c.reference_html);
    if (!fs.existsSync(refAbs)) {
      throw new Error(`Reference HTML missing for ${c.case_id}: ${refAbs}`);
    }
    const dir = path.join(pairsDir, c.case_id);
    fs.mkdirSync(dir, { recursive: true });
    fs.copyFileSync(refAbs, path.join(dir, 'source.html'));
    fs.writeFileSync(path.join(dir, 'compiled.url'), `${c.live_url}\n`, 'utf8');
    resolvedCases.push({
      ...c,
      caseDir: dir,
      sourcePath: path.join(dir, 'source.html'),
    });
  }

  console.log(
    `[1/2] Running tests/visual/compare.cjs across ${resolvedCases.length} blinded case(s) at widths ${widths.join(',')}...`
  );
  const visualSummary = await runCompare({
    pairsDir,
    widths,
    outDir: visualOutDir,
    threshold: VISUAL_THRESHOLD,
    only: null,
    offline: false,
    concurrency: opts.concurrency,
    compiledRoot: COMPILED_ROOT,
    hide: HIDE_SELECTORS,
  });
  const visualByCase = new Map((visualSummary.cases || []).map((vc) => [vc.name, vc]));

  console.log(
    `[2/2] Running tests/live/live-computed-diff.cjs (reference+URL only, no compiled.html) across ${resolvedCases.length} case(s)...`
  );
  const browser = await chromium.launch({
    executablePath: process.env.OHC_CHROMIUM || '/usr/bin/chromium',
    headless: true,
    args: ['--no-sandbox'],
  });

  const computedByCase = new Map();
  try {
    for (const c of resolvedCases) {
      try {
        // Without compiled.html, ohc-* class alignment is unavailable; pass a non-matching prefix so
        // live-computed-diff.cjs falls back to its built-in (tag, id) LCS alignment rather than failing
        // to align every classed live element against unclassed source elements.
        const res = await compareLiveComputedStyles(
          browser,
          { caseDir: c.caseDir, sourcePath: c.sourcePath },
          c.live_url,
          widths,
          {
            prefix: '__no_compiled_html_alignment__',
            hide: HIDE_SELECTORS,
            maxOffenders: 100,
          }
        );
        computedByCase.set(c.case_id, res);
      } catch (err) {
        computedByCase.set(c.case_id, {
          passed: false,
          error: err.message,
          totalDiffs: null,
          unmatchedSource: null,
          unmatchedLive: null,
          offenders: [],
        });
      }
    }
  } finally {
    await browser.close();
  }

  const caseOutputs = [];
  for (const c of resolvedCases) {
    const vis = visualByCase.get(c.case_id) || null;
    const cs = computedByCase.get(c.case_id) || null;
    const findings = [];
    let findingIdx = 1;
    const seenKeys = new Set();

    function pushFinding(f) {
      const dedupeKey = `${f.source_tool}|${f.width}|${f.locator}|${f.property}|${f.source}|${f.live}`;
      if (seenKeys.has(dedupeKey)) return;
      seenKeys.add(dedupeKey);
      findings.push({
        id: `${c.case_id}-h${String(findingIdx++).padStart(3, '0')}`,
        ...f,
      });
    }

    let maxMismatchPct = 0;
    let maxHeightDiffPct = 0;
    const widthMetrics = {};

    if (vis && vis.widths) {
      for (const w of widths) {
        const wr = vis.widths[String(w)];
        if (!wr) continue;
        const mPct = Number((wr.mismatchRatio * 100).toFixed(4));
        const hPct = Number(wr.heightDiffPct.toFixed(4));
        if (mPct > maxMismatchPct) maxMismatchPct = mPct;
        if (hPct > maxHeightDiffPct) maxHeightDiffPct = hPct;
        widthMetrics[String(w)] = {
          passed: wr.passed,
          mismatch_pct: mPct,
          height_diff_px: wr.heightDiffPx,
          height_diff_pct: hPct,
          count_mismatch: Boolean(wr.layoutDiff && wr.layoutDiff.countMismatch),
          box_diffs: wr.layoutDiff ? wr.layoutDiff.boxDiffCount : 0,
          style_diffs: wr.layoutDiff ? wr.layoutDiff.styleDiffCount : 0,
        };

        if (!wr.passed) {
          if (wr.mismatchRatio > VISUAL_THRESHOLD) {
            pushFinding({
              source_tool: 'visual-compare',
              locator: 'body',
              property: 'pixel-mismatch',
              source: '0%',
              live: `${mPct.toFixed(2)}%`,
              width: w,
              description: `Pixel mismatch ${mPct.toFixed(2)}% exceeds 2.00% threshold at ${w}px.`,
            });
          }
          if (wr.heightDiffPct > 2.0) {
            pushFinding({
              source_tool: 'visual-compare',
              locator: 'body',
              property: 'page-height',
              source: `${wr.sourceSize ? wr.sourceSize.pageHeight : 0}px`,
              live: `${wr.compiledSize ? wr.compiledSize.pageHeight : 0}px`,
              width: w,
              description: `Page height differs by ${wr.heightDiffPx}px (${hPct.toFixed(2)}%) at ${w}px.`,
            });
          }
        }

        const ld = wr.layoutDiff;
        if (ld && Array.isArray(ld.offenders)) {
          // Only emit layout/style offenders when visual check failed or style diffed
          for (const off of ld.offenders) {
            const loc = off.sourceDescriptor || off.selector || 'unknown';
            if (Array.isArray(off.styleDiffs) && off.styleDiffs.length > 0) {
              for (const sd of off.styleDiffs) {
                pushFinding({
                  source_tool: 'visual-compare',
                  locator: loc,
                  property: sd.prop,
                  source: sd.source,
                  live: sd.compiled,
                  width: w,
                  description: `Visual compare style diff on ${loc} at ${w}px: ${sd.prop} ${sd.source} -> ${sd.compiled}`,
                });
              }
            } else if (!wr.passed && off.boxDelta) {
              pushFinding({
                source_tool: 'visual-compare',
                locator: loc,
                property: 'layout-box',
                source: formatBox(off.sourceBox),
                live: formatBox(off.compiledBox),
                width: w,
                description: off.description,
              });
            }
          }
        }
      }
    }

    if (cs && Array.isArray(cs.offenders)) {
      for (const off of cs.offenders) {
        const loc = off.cls ? `${off.tag}.${off.cls}` : off.tag;
        pushFinding({
          source_tool: 'live-computed-diff',
          locator: loc,
          property: off.prop,
          source: String(off.source ?? ''),
          live: String(off.live ?? ''),
          width: off.width,
          description: `Live computed-style diff on ${loc} at ${off.width}px: ${off.prop} ${off.source} -> ${off.live}`,
        });
      }
    }

    // Pre-registered machine verdict from existing gates:
    // - Render/runtime error -> inconclusive
    // - Visual compare gate failed (pixel > 2% or height > 2% at any width) -> fail
    // - Both visual compare AND live computed-style passed -> pass
    // - Visual compare passed, but live computed-style diff (without compiled.html) flagged diffs -> inconclusive
    let verdict = 'inconclusive';
    if (!vis || (cs && cs.error)) {
      verdict = 'inconclusive';
    } else if (!vis.passed) {
      verdict = 'fail';
    } else if (cs && cs.passed) {
      verdict = 'pass';
    } else {
      verdict = 'inconclusive';
    }

    caseOutputs.push({
      case_id: c.case_id,
      reference_html: c.reference_html,
      live_url: c.live_url,
      verdict,
      visual_passed: vis ? Boolean(vis.passed) : null,
      computed_passed: cs ? Boolean(cs.passed) : null,
      max_mismatch_pct: maxMismatchPct,
      max_height_diff_pct: maxHeightDiffPct,
      computed_total_diffs: cs ? cs.totalDiffs : null,
      computed_unmatched_source: cs ? cs.unmatchedSource : null,
      widths: widthMetrics,
      findings,
    });
  }

  const output = {
    arm: 'harness',
    generated_at: new Date().toISOString(),
    cases_file: path.relative(REPO_ROOT, opts.casesPath),
    widths,
    limitations: [
      'tests/live/live-computed-diff.cjs normally reads compiled.html and aligns elements via compiler-generated ohc-* classes; with only reference HTML + live URL available, it runs in its (tag, id) LCS fallback mode and omits element text/selectors from its offender output (emitting bare tag names).',
      'tests/visual/compare.cjs checks pixel mismatch (2% threshold), page height diff (2% threshold), and 5 computed styles on up to 15 LCS-aligned offenders per width, and does not inspect link href attributes, text content diffs, or horizontal scrollWidth overflow directly.',
    ],
    cases: caseOutputs,
  };

  fs.mkdirSync(path.dirname(opts.outPath), { recursive: true });
  fs.writeFileSync(opts.outPath, `${JSON.stringify(output, null, 2)}\n`, 'utf8');

  console.log('\nHarness Arm Summary (blinded — no answer key read):');
  for (const c of caseOutputs) {
    console.log(
      `  ${c.case_id}  verdict=${c.verdict.padEnd(12)}  vis=${String(c.visual_passed).padEnd(5)}  ` +
        `maxPx=${c.max_mismatch_pct.toFixed(2)}%  maxHt=${c.max_height_diff_pct.toFixed(2)}%  ` +
        `csDiffs=${c.computed_total_diffs}  csUnm=${c.computed_unmatched_source}  findings=${c.findings.length}`
    );
  }
  console.log(`\nWrote findings to ${opts.outPath}`);
}

main().catch((err) => {
  console.error(err && err.stack ? err.stack : String(err));
  process.exit(1);
});
