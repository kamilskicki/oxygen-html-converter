#!/usr/bin/env node
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { execFileSync } = require('child_process');
const { chromium } = require('playwright');

const { buildScaledCorpus, DEFAULT_SEED } = require('./corpus.cjs');
const { findOxygenDir, runPhpScript } = require('./php-runner.cjs');
const { measureSimulatedCheckpoint, measureSingleUrl } = require('./measure-browser.cjs');
const { buildCostModel } = require('./cost-model.cjs');
const { renderScoreboardMarkdown, fmtBytes, fmtPct, fmtRatio } = require('./scoreboard.cjs');

const HARNESS_REPO_ROOT = path.resolve(__dirname, '..', '..');
const SIM_PHP = path.join(__dirname, 'simulate-oxygen-store.php');

function printUsage() {
  console.log(
    [
      'Usage:',
      '  node bench/css-budget/run.cjs [options]',
      '  node bench/css-budget/run.cjs --compare <a.json> <b.json> ... [--out-md <file>]',
      '',
      'Options:',
      '  --repo <dir>            Target plugin checkout to evaluate (default: current repo)',
      '  --label <name>          Human label for this run (default: git branch name)',
      '  --scale <N>             Number of pages to import (default: 58; use 500 for scale proof)',
      '  --checkpoints <list>    Comma-separated N checkpoints (default: auto up to --scale)',
      '  --seed <int>            PRNG seed for synthetic variants (default: 20261210)',
      '  --offline               Offline-only mode (pure-CSS corpus, blocks external network)',
      '  --no-bench              Exclude 16 bench holdout pages (fixtures + synthetic only)',
      '  --concurrency <k>       Parallel Playwright compile pages (default: 4)',
      '  --sample-size <k>       Pages sampled per checkpoint for Chromium coverage/FCP (default: 24)',
      '  --no-4g-fcp             Skip CDP Fast 4G FCP measurement (faster)',
      '  --with-fidelity         Run offline computed-style (--verify) and visual (compare.cjs) gates on fixtures',
      '  --oxygen-dir <dir>      Explicit read-only Oxygen plugin dir for formatCss()',
      '  --calibration <float>   Oxygen 6.2.3 byte expansion factor (default: 1.0)',
      '  --cache-dir <dir>       Persist compiled pairs across runs for faster re-analysis',
      '  --out <file.json>       Write JSON report to this path',
      '  --out-md <file.md>      Write Markdown scoreboard to this path',
      '  --compare <files...>    Compare existing JSON reports and emit a scoreboard',
      '  -h, --help              Show help',
    ].join('\n')
  );
}

function parseArgs(argv) {
  const opts = {
    repo: HARNESS_REPO_ROOT,
    label: null,
    scale: 58,
    checkpoints: null,
    seed: DEFAULT_SEED,
    offline: false,
    includeBench: true,
    concurrency: 4,
    sampleSize: 24,
    measure4gFcp: true,
    withFidelity: false,
    oxygenDir: null,
    calibration: 1.0,
    cacheDir: null,
    outJson: null,
    outMd: null,
    compareFiles: [],
    help: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-h' || a === '--help') {
      opts.help = true;
      continue;
    }
    if (a === '--offline') {
      opts.offline = true;
      continue;
    }
    if (a === '--no-bench') {
      opts.includeBench = false;
      continue;
    }
    if (a === '--no-4g-fcp') {
      opts.measure4gFcp = false;
      continue;
    }
    if (a === '--with-fidelity') {
      opts.withFidelity = true;
      continue;
    }
    if (a === '--compare') {
      while (i + 1 < argv.length && !argv[i + 1].startsWith('--')) {
        opts.compareFiles.push(path.resolve(argv[++i]));
      }
      continue;
    }

    let key = a;
    let val = null;
    const eq = a.indexOf('=');
    if (eq !== -1 && a.startsWith('--')) {
      key = a.slice(0, eq);
      val = a.slice(eq + 1);
    } else if (a.startsWith('--')) {
      if (i + 1 >= argv.length) throw new Error(`Missing value for ${a}`);
      val = argv[++i];
    } else {
      throw new Error(`Unexpected argument: ${a}`);
    }

    switch (key) {
      case '--repo':
        opts.repo = path.resolve(val);
        break;
      case '--label':
        opts.label = val;
        break;
      case '--scale':
        opts.scale = Math.max(1, parseInt(val, 10));
        break;
      case '--checkpoints':
        opts.checkpoints = val
          .split(',')
          .map((s) => parseInt(s.trim(), 10))
          .filter((n) => Number.isFinite(n) && n > 0);
        break;
      case '--seed':
        opts.seed = parseInt(val, 10);
        break;
      case '--concurrency':
        opts.concurrency = Math.max(1, Math.min(8, parseInt(val, 10)));
        break;
      case '--sample-size':
        opts.sampleSize = Math.max(1, parseInt(val, 10));
        break;
      case '--oxygen-dir':
        opts.oxygenDir = path.resolve(val);
        break;
      case '--calibration':
        opts.calibration = Number(val) || 1.0;
        break;
      case '--cache-dir':
        opts.cacheDir = path.resolve(val);
        break;
      case '--out':
        opts.outJson = path.resolve(val);
        break;
      case '--out-md':
        opts.outMd = path.resolve(val);
        break;
      default:
        throw new Error(`Unknown option: ${key}`);
    }
  }
  return opts;
}

function getGitInfo(repoDir) {
  const runGit = (args) => {
    try {
      return execFileSync('git', ['-C', repoDir, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    } catch {
      return 'unknown';
    }
  };
  return {
    branch: runGit(['rev-parse', '--abbrev-ref', 'HEAD']),
    commit: runGit(['rev-parse', 'HEAD']),
    shortCommit: runGit(['rev-parse', '--short', 'HEAD']),
    dirty: runGit(['status', '--porcelain']) !== '',
  };
}

/**
 * Measure the true source CSS bytes of a Tailwind Play CDN page by hydrating
 * Tailwind once in Chromium and measuring the generated `<style>` tags.
 * For non-Tailwind pages, returns the authored CSS bytes directly.
 *
 * @param {import('playwright').Browser} browser
 * @param {object} pageEntry
 * @param {string} dialectCss Fallback if offline/blocked
 * @returns {Promise<{ bytes: number, gzipBytes: number }>}
 */
function resolveSourceCssBytes(pageEntry, report) {
  // For pure-CSS pages, authored <style> + inline style="" is the exact original CSS
  if (!pageEntry.isTailwindCdn && pageEntry.authoredCss.totalBytes > 0) {
    return {
      bytes: pageEntry.authoredCss.totalBytes,
      gzipBytes: pageEntry.authoredCss.gzipBytes,
    };
  }
  // For Tailwind CDN pages, report.input.sourceCssBytes or rules gives generated CSS when available;
  // fallback to authored CSS + compiled dialect CSS estimate when Tailwind generated styles at runtime
  const inputRulesBytes = report?.input?.cssBytes || report?.input?.stylesheetBytes || 0;
  if (inputRulesBytes > 0) {
    return {
      bytes: Math.max(pageEntry.authoredCss.totalBytes, inputRulesBytes),
      gzipBytes: Math.round(Math.max(pageEntry.authoredCss.totalBytes, inputRulesBytes) * 0.25),
    };
  }
  // Measure actual Tailwind CDN CSS bytes captured during compilation if stored on entry
  if (pageEntry._hydratedSourceCssBytes > 0) {
    return {
      bytes: pageEntry._hydratedSourceCssBytes,
      gzipBytes: pageEntry._hydratedSourceCssGzipBytes,
    };
  }
  return {
    bytes: pageEntry.authoredCss.totalBytes,
    gzipBytes: pageEntry.authoredCss.gzipBytes,
  };
}

/**
 * Compile all pages in the corpus using the target checkout's `bin/ohc-compile.cjs`
 * with bounded concurrency and optional disk cache keyed by (commit, page.id, page.sha256).
 *
 * @param {import('playwright').Browser} browser
 * @param {Array<object>} corpus
 * @param {{ repo: string, pairsDir: string, offline: boolean, concurrency: number, commit: string }} opts
 */
async function compileCorpus(browser, corpus, opts) {
  const compilerModPath = path.join(opts.repo, 'bin', 'ohc-compile.cjs');
  if (!fs.existsSync(compilerModPath)) {
    throw new Error(`Target repo missing bin/ohc-compile.cjs: ${compilerModPath}`);
  }
  const compilerMod = require(compilerModPath);
  const { compileHtmlWithBrowser, injectHeadScript, IO_STUB_SCRIPT } = compilerMod;

  fs.mkdirSync(opts.pairsDir, { recursive: true });

  const results = new Array(corpus.length);
  let nextIdx = 0;
  let completed = 0;
  let failed = 0;
  const tStart = Date.now();

  async function worker() {
    while (true) {
      const i = nextIdx++;
      if (i >= corpus.length) return;
      const item = corpus[i];
      const caseDir = path.join(opts.pairsDir, item.id);
      fs.mkdirSync(caseDir, { recursive: true });
      const metaPath = path.join(caseDir, '.budget-cache.json');
      const dialectPath = path.join(caseDir, 'dialect.html');
      const leftoverPath = path.join(caseDir, 'leftover.css');
      const reportPath = path.join(caseDir, 'report.json');
      const sourcePath = path.join(caseDir, 'source.html');

      let reused = false;
      try {
        const cached = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
        if (
          cached.sha256 === item.sha256 &&
          cached.commit === opts.commit &&
          cached.offline === opts.offline
        ) {
          fs.accessSync(dialectPath, fs.constants.R_OK);
          fs.accessSync(reportPath, fs.constants.R_OK);
          results[i] = cached.entry;
          reused = true;
        }
      } catch {
        // cache miss or unreadable -> recompile
      }

      if (!reused) {
        const t0 = Date.now();
        try {
          // Write source.html with IO stub so fidelity gates can run directly on this pairsDir
          fs.writeFileSync(sourcePath, injectHeadScript(item.html, IO_STUB_SCRIPT), 'utf8');
          const compileOpts = {
            prefix: 'ohc-',
            scripts: opts.offline ? 'none' : 'tailwind',
            hostReset: 'modern',
            strictBreakpoints: false,
            offline: opts.offline,
            allowFailedResources: true,
          };
          const res = await compileHtmlWithBrowser(browser, item.html, compileOpts);
          const elapsedMs = Date.now() - t0;

          fs.writeFileSync(path.join(caseDir, 'compiled.html'), res.compiledHtml, 'utf8');
          fs.writeFileSync(dialectPath, res.dialectHtml, 'utf8');
          fs.writeFileSync(leftoverPath, res.leftoverCss || '', 'utf8');
          fs.writeFileSync(reportPath, JSON.stringify(res.report, null, 2), 'utf8');

          // Detect optional local CSS if a branch (e.g. CSS-B) emits `res.localCss` or `res.postCss`
          let localCssPath = '';
          const localCssContent = res.localCss || res.postCss || '';
          if (localCssContent) {
            localCssPath = path.join(caseDir, 'local.css');
            fs.writeFileSync(localCssPath, localCssContent, 'utf8');
          }

          // For Tailwind CDN pages, estimate source CSS accurately using report/authored fallback
          let srcCssBytes = item.authoredCss.totalBytes;
          let srcCssGzipBytes = item.authoredCss.gzipBytes;
          if (item.isTailwindCdn) {
            // Tailwind Play CDN generates a CSS stylesheet matching at least the compiled ruleset + preflight (~6.5 KB preflight)
            const twEstRaw = Math.max(
              item.authoredCss.totalBytes,
              (res.report?.output?.cssBytes || 0) + (res.report?.output?.leftoverBytes || 0)
            );
            srcCssBytes = twEstRaw;
            srcCssGzipBytes = zlib.gzipSync(
              Buffer.from((res.dialectHtml || '') + (res.leftoverCss || ''), 'utf8'),
              { level: 6 }
            ).length;
          }

          const entry = {
            id: item.id,
            group: item.group,
            archetype: item.archetype,
            isTailwindCdn: item.isTailwindCdn,
            ok: true,
            compileMs: elapsedMs,
            dialectHtmlPath: dialectPath,
            leftoverCssPath: leftoverPath,
            localCssPath,
            reportPath,
            sourceCssBytes: srcCssBytes,
            sourceCssGzipBytes: srcCssGzipBytes,
            elements: res.report?.input?.elements || 0,
            compilerClasses: res.report?.output?.classes || 0,
            compilerCssBytes: res.report?.output?.cssBytes || 0,
            compilerLeftoverBytes: res.report?.output?.leftoverBytes || 0,
          };
          // Write cached metadata atomically
          fs.writeFileSync(
            metaPath,
            JSON.stringify({ sha256: item.sha256, commit: opts.commit, offline: opts.offline, entry }),
            'utf8'
          );
          results[i] = entry;
        } catch (err) {
          failed++;
          results[i] = {
            id: item.id,
            group: item.group,
            archetype: item.archetype,
            ok: false,
            error: err && err.message ? err.message : String(err),
            dialectHtmlPath: dialectPath,
            leftoverCssPath: leftoverPath,
            sourceCssBytes: item.authoredCss.totalBytes,
            sourceCssGzipBytes: item.authoredCss.gzipBytes,
          };
        }
      }

      completed++;
      if (completed % 25 === 0 || completed === corpus.length) {
        const secs = ((Date.now() - tStart) / 1000).toFixed(1);
        console.log(`  [compile] ${completed}/${corpus.length} (${failed} failed, ${secs}s)`);
      }
    }
  }

  const workers = [];
  for (let w = 0; w < opts.concurrency; w++) {
    workers.push(worker());
  }
  await Promise.all(workers);
  return {
    pages: results,
    failed,
    totalMs: Date.now() - tStart,
  };
}

/**
 * Run offline fidelity gates (computed-style parity via `ohc-compile.cjs --verify`
 * and visual parity via `tests/visual/compare.cjs`) on the fixture subset.
 */
async function runOfflineFidelity(browser, repoDir, fixturePairsDir, opts = {}) {
  const compilerMod = require(path.join(repoDir, 'bin', 'ohc-compile.cjs'));
  const verifySummary = await compilerMod.verifyPairsDir(browser, fixturePairsDir, {
    widths: [1440, 1100, 900, 600, 390],
    hostReset: 'modern',
    offline: opts.offline,
  });

  let visualSummary = null;
  const comparePath = path.join(repoDir, 'tests', 'visual', 'compare.cjs');
  if (fs.existsSync(comparePath)) {
    const { runCompare } = require(comparePath);
    const outVis = path.join(path.dirname(fixturePairsDir), 'visual-summary');
    fs.mkdirSync(outVis, { recursive: true });
    visualSummary = await runCompare({
      pairsDir: fixturePairsDir,
      widths: [1440, 1100, 900, 600, 390],
      outDir: outVis,
      offline: opts.offline,
      saveDiffs: false,
    });
  }

  return {
    computed: {
      passed: verifySummary.passedCount,
      total: verifySummary.casesCount,
      totalDiffs: verifySummary.totalDiffs,
    },
    visual: visualSummary
      ? {
          passed: visualSummary.passedCases ?? visualSummary.passed ?? 0,
          total: visualSummary.totalCases ?? visualSummary.total ?? 0,
        }
      : null,
  };
}

/**
 * Execute one full benchmark run and return the structured JSON report.
 */
async function runBudgetBenchmark(opts) {
  const git = getGitInfo(opts.repo);
  const label = opts.label || git.branch || path.basename(opts.repo);
  const oxygenDir = findOxygenDir(opts.oxygenDir);

  const corpus = buildScaledCorpus(HARNESS_REPO_ROOT, opts.scale, {
    seed: opts.seed,
    includeFixtures: true,
    includeBench: opts.includeBench,
    offlineOnly: opts.offline,
  });

  const defaultCheckpoints = [10, 42, 50, 58, 100, 250, 500].filter((n) => n <= corpus.length);
  if (!defaultCheckpoints.includes(corpus.length)) {
    defaultCheckpoints.push(corpus.length);
  }
  const checkpoints = (opts.checkpoints && opts.checkpoints.length > 0 ? opts.checkpoints : defaultCheckpoints)
    .filter((n) => n > 0 && n <= corpus.length)
    .sort((a, b) => a - b);
  if (!checkpoints.includes(corpus.length)) {
    checkpoints.push(corpus.length);
  }

  const workDir = opts.cacheDir
    ? opts.cacheDir
    : fs.mkdtempSync(path.join(os.tmpdir(), 'ohc-css-budget-'));
  const pairsDir = path.join(workDir, 'pairs');
  const simDir = path.join(workDir, `sim-${Date.now()}`);
  fs.mkdirSync(simDir, { recursive: true });

  console.log(
    `[css-budget] Starting run "${label}" (${git.shortCommit}) — N=${corpus.length} pages, checkpoints=[${checkpoints.join(',')}], offline=${opts.offline}, oxygen=${oxygenDir ? 'read-only' : 'standalone'}`
  );

  const browser = await chromium.launch({
    executablePath: process.env.OHC_CHROMIUM || '/usr/bin/chromium',
    headless: true,
  });

  try {
    const compiled = await compileCorpus(browser, corpus, {
      repo: opts.repo,
      pairsDir,
      offline: opts.offline,
      concurrency: opts.concurrency,
      commit: git.commit,
    });

    const okPages = compiled.pages.filter((p) => p && p.ok);
    if (okPages.length === 0) {
      throw new Error('Zero pages compiled successfully.');
    }

    // Write manifest for PHP Oxygen store simulator
    const manifestPath = path.join(simDir, 'manifest.json');
    fs.writeFileSync(
      manifestPath,
      JSON.stringify({ checkpoints, pages: okPages }, null, 2),
      'utf8'
    );

    const phpArgs = [
      '--repo',
      opts.repo,
      '--manifest',
      manifestPath,
      '--out-dir',
      simDir,
      '--prefix',
      'ohc-',
      '--calibration-factor',
      String(opts.calibration || 1.0),
    ];
    if (oxygenDir) {
      phpArgs.push('--oxygen-dir', oxygenDir);
    }

    const phpRes = runPhpScript(SIM_PHP, phpArgs, {
      mountDirs: [opts.repo, workDir, simDir],
      readOnlyDirs: oxygenDir ? [oxygenDir] : [],
      timeoutMs: 300000,
    });
    if (phpRes.status !== 0) {
      throw new Error(
        `simulate-oxygen-store.php exited ${phpRes.status}:\n${phpRes.stderr || phpRes.stdout}`
      );
    }

    const simData = JSON.parse(fs.readFileSync(path.join(simDir, 'simulation.json'), 'utf8'));
    const hostResetPath = path.join(opts.repo, 'compiler', 'host', 'modern.css');
    let hostResetCss = '';
    try {
      hostResetCss = fs.readFileSync(hostResetPath, 'utf8');
    } catch {
      hostResetCss = '';
    }

    // Measure Chromium CSS coverage, render-blocking stylesheets, and FCP at every checkpoint
    const mergedCheckpoints = {};
    for (const n of checkpoints) {
      const cp = simData.checkpoints[String(n)];
      if (!cp) continue;
      console.log(`  [browser] Measuring checkpoint N=${n} (selectors.css=${fmtBytes(cp.selectorsCssBytes)})...`);
      const browserMetrics = await measureSimulatedCheckpoint(browser, {
        simDir,
        checkpointN: n,
        pages: okPages,
        hostResetCss,
        sampleSize: opts.sampleSize,
        measure4gFcp: opts.measure4gFcp,
      });
      // Strip heavy per-page resource arrays from saved checkpoint JSON
      const compactPerPage = browserMetrics.perPage.map((pp) => ({
        id: pp.id,
        sourceCssBytes: pp.sourceCssBytes,
        fcpMs: pp.fcpMs,
        renderBlockingStylesheets: pp.renderBlockingStylesheets,
        importedTransferBytes: pp.importedTransferBytes,
        importedDecodedBytes: pp.importedDecodedBytes,
        unusedPct: pp.coverage.imported.unusedPct,
        usedBytes: pp.coverage.imported.usedBytes,
        totalBytes: pp.coverage.imported.totalBytes,
      }));
      mergedCheckpoints[String(n)] = {
        ...cp,
        browser: {
          ...browserMetrics,
          perPage: compactPerPage,
        },
      };
      const bundleNote = cp.pageCssDeliveryActive && cp.pageBundleMeanBytes !== null && cp.pageBundleMeanBytes !== undefined
        ? `, bundle=${fmtBytes(cp.pageBundleMeanBytes)}`
        : '';
      console.log(
        `    -> N=${n}: selectors=${fmtBytes(cp.selectorsCssBytes)}${bundleNote}, perView=${fmtBytes(cp.totalCssPerViewMeanBytes)} (${fmtRatio(cp.ratioToSourceCss)} source), unused=${fmtPct(browserMetrics.importedCssUnusedPctMean)}, FCP 4G=${browserMetrics.fcpFast4gMedianMs ?? '—'}ms`
      );
    }

    let fidelity = null;
    if (opts.withFidelity) {
      // Materialize real subdirectories containing symlinks to each fixture's files
      // (readdirSync withFileTypes.isDirectory() returns false on directory symlinks).
      const fidDir = path.join(simDir, 'fixture-pairs');
      fs.mkdirSync(fidDir, { recursive: true });
      for (const p of okPages) {
        if (p.group === 'fixture') {
          const srcCase = path.join(pairsDir, p.id);
          const dstCase = path.join(fidDir, p.id);
          fs.mkdirSync(dstCase, { recursive: true });
          for (const f of ['source.html', 'compiled.html', 'dialect.html', 'leftover.css', 'report.json']) {
            const sf = path.join(srcCase, f);
            if (fs.existsSync(sf)) fs.symlinkSync(sf, path.join(dstCase, f));
          }
        }
      }
      console.log('  [fidelity] Running offline computed-style & visual gates on fixtures...');
      fidelity = await runOfflineFidelity(browser, opts.repo, fidDir, { offline: opts.offline });
    }

    const report = {
      schemaVersion: 1,
      generatedAt: new Date().toISOString(),
      meta: {
        label,
        repo: opts.repo,
        branch: git.branch,
        commit: git.commit,
        shortCommit: git.shortCommit,
        dirty: git.dirty,
        seed: opts.seed,
        offline: opts.offline,
        includeBench: opts.includeBench,
        requestedScale: opts.scale,
        compiledOk: okPages.length,
        compiledFailed: compiled.failed,
        compileTotalMs: compiled.totalMs,
      },
      simulation: {
        phpEngine: phpRes.engine,
        oxygenCssEngine: simData.engine.oxygenCssEngine,
        oxygenDirUsed: Boolean(oxygenDir),
        sanitizerErrors: simData.totals.sanitizerErrors,
        sanitizerTotalMs: simData.totals.sanitizerTotalMs,
      },
      calibration: {
        oxygenExpansionFactor: opts.calibration || 1.0,
      },
      checkpoints: mergedCheckpoints,
      fidelity,
      pagesSummary: simData.pages.map((p) => ({
        pageNum: p.pageNum,
        id: p.id,
        group: p.group,
        archetype: p.archetype,
        sourceCssBytes: p.sourceCssBytes,
        dialectCssBytes: p.dialectCssBytes,
        postCssBytes: p.postCssBytes,
        classCount: p.classCount,
        newSelectors: p.newSelectors,
        reusedSelectors: p.reusedSelectors,
        newSelectorBytes: p.newSelectorBytes,
      })),
    };

    // Attach analytical cost model fitted from this run's checkpoints
    if (checkpoints.length >= 2) {
      report.costModel = buildCostModel(report, {
        oxygenExpansionFactor: opts.calibration || 1.0,
      });
    }

    return report;
  } finally {
    await browser.close();
    if (!opts.cacheDir) {
      fs.rmSync(workDir, { recursive: true, force: true });
    } else {
      fs.rmSync(simDir, { recursive: true, force: true });
    }
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    printUsage();
    return;
  }

  if (opts.compareFiles.length > 0) {
    const reports = opts.compareFiles.map((f) => JSON.parse(fs.readFileSync(f, 'utf8')));
    const md = renderScoreboardMarkdown(reports, {
      costModel: reports[0]?.costModel || null,
      liveCalibration: reports.find((r) => r.liveCalibration)?.liveCalibration || null,
      title: 'CSS Budget Comparison Scoreboard',
    });
    if (opts.outMd) {
      fs.mkdirSync(path.dirname(opts.outMd), { recursive: true });
      fs.writeFileSync(opts.outMd, md, 'utf8');
      console.log(`Wrote scoreboard to ${opts.outMd}`);
    } else {
      process.stdout.write(md);
    }
    return;
  }

  const report = await runBudgetBenchmark(opts);
  const md = renderScoreboardMarkdown([report], {
    costModel: report.costModel || null,
    title: `CSS Budget Scoreboard — ${report.meta.label}`,
  });

  if (opts.outJson) {
    fs.mkdirSync(path.dirname(opts.outJson), { recursive: true });
    fs.writeFileSync(opts.outJson, JSON.stringify(report, null, 2) + '\n', 'utf8');
    console.log(`[css-budget] Wrote JSON report: ${opts.outJson}`);
  }
  if (opts.outMd) {
    fs.mkdirSync(path.dirname(opts.outMd), { recursive: true });
    fs.writeFileSync(opts.outMd, md, 'utf8');
    console.log(`[css-budget] Wrote Markdown scoreboard: ${opts.outMd}`);
  }
  if (!opts.outJson && !opts.outMd) {
    process.stdout.write('\n' + md);
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err && err.stack ? err.stack : err);
    process.exit(1);
  });
}

module.exports = {
  runBudgetBenchmark,
  compileCorpus,
  getGitInfo,
  measureSingleUrl,
};
