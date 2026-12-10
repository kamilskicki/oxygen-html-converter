#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const { runBudgetBenchmark } = require('./run.cjs');
const { fmtBytes, fmtPct } = require('./scoreboard.cjs');

const REPO_ROOT = path.resolve(__dirname, '..', '..');
const DEFAULT_BASELINE_PATH = path.join(__dirname, 'baseline.json');

/**
 * Evaluate a budget report against a committed baseline.
 * Pure function so tests and integrators can call it directly.
 *
 * @param {object} report
 * @param {object} baseline
 * @returns {{ passed: boolean, checks: Array<{ metric: string, baseline: number, actual: number, limit: number, deltaPct: number, passed: boolean }> }}
 */
function evaluateAgainstBaseline(report, baseline) {
  const cpKey = String(baseline.checkpointN);
  const cp = report.checkpoints?.[cpKey];
  if (!cp) {
    throw new Error(`Report is missing baseline checkpoint N=${cpKey}`);
  }
  const tol = baseline.tolerances || {};
  const byteTol = Number.isFinite(tol.bytesPct) ? tol.bytesPct : 2.0;
  const countTol = Number.isFinite(tol.countPct) ? tol.countPct : 2.0;
  const unusedTolPp = Number.isFinite(tol.unusedPp) ? tol.unusedPp : 1.5;

  const checks = [];

  const addPctCheck = (metric, baseVal, actualVal, maxPctIncrease) => {
    const limit = baseVal * (1 + maxPctIncrease / 100);
    const deltaPct = baseVal > 0 ? ((actualVal - baseVal) / baseVal) * 100 : 0;
    checks.push({
      metric,
      baseline: baseVal,
      actual: actualVal,
      limit: Number(limit.toFixed(2)),
      deltaPct: Number(deltaPct.toFixed(2)),
      passed: actualVal <= limit,
    });
  };

  addPctCheck(
    'selectorsCssBytes',
    baseline.metrics.selectorsCssBytes,
    cp.selectorsCssBytes,
    byteTol
  );
  addPctCheck(
    'selectorsCssGzipBytes',
    baseline.metrics.selectorsCssGzipBytes,
    cp.selectorsCssGzipBytes,
    byteTol
  );
  addPctCheck(
    'totalCssPerViewMeanBytes',
    baseline.metrics.totalCssPerViewMeanBytes,
    cp.totalCssPerViewMeanBytes,
    byteTol
  );
  addPctCheck(
    'totalGlobalSelectors',
    baseline.metrics.totalGlobalSelectors,
    cp.totalGlobalSelectors,
    countTol
  );
  addPctCheck(
    'classSelectors',
    baseline.metrics.classSelectors,
    cp.classSelectors,
    countTol
  );

  // Chromium unused CSS %
  const actualUnused = cp.browser?.importedCssUnusedPctMean ?? 0;
  const baseUnused = baseline.metrics.importedCssUnusedPctMean;
  const unusedLimit = Number((baseUnused + unusedTolPp).toFixed(2));
  checks.push({
    metric: 'importedCssUnusedPctMean',
    baseline: baseUnused,
    actual: actualUnused,
    limit: unusedLimit,
    deltaPct: Number((actualUnused - baseUnused).toFixed(2)),
    passed: actualUnused <= unusedLimit,
  });

  // Used CSS must not shrink: a change that drops rules a page needs makes every byte
  // check above greener, so the bytes Chromium actually applies are a floor, not a cap.
  const baseUsed = baseline.metrics.importedCssUsedBytesMean;
  if (typeof baseUsed === 'number' && baseUsed > 0) {
    const actualUsed = cp.browser?.importedCssUsedBytesMean ?? 0;
    const usedFloor = Number((baseUsed * (1 - byteTol / 100)).toFixed(2));
    checks.push({
      metric: 'importedCssUsedBytesMean (floor)',
      baseline: baseUsed,
      actual: actualUsed,
      limit: usedFloor,
      deltaPct: Number((((actualUsed - baseUsed) / baseUsed) * 100).toFixed(2)),
      passed: actualUsed >= usedFloor,
    });
  }

  // Sanitizer errors must always be 0
  const sanErr = report.simulation?.sanitizerErrors ?? 0;
  checks.push({
    metric: 'sanitizerErrors',
    baseline: 0,
    actual: sanErr,
    limit: 0,
    deltaPct: 0,
    passed: sanErr === 0,
  });

  // Compiled failures must always be 0
  const cmpFail = report.meta?.compiledFailed ?? 0;
  checks.push({
    metric: 'compiledFailed',
    baseline: 0,
    actual: cmpFail,
    limit: 0,
    deltaPct: 0,
    passed: cmpFail === 0,
  });

  return {
    passed: checks.every((c) => c.passed),
    checks,
  };
}

function buildBaselineFromReport(report, checkpointN) {
  const cp = report.checkpoints[String(checkpointN)];
  if (!cp) {
    throw new Error(`Checkpoint N=${checkpointN} not found in report.`);
  }
  return {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    baselineCommit: report.meta.commit,
    mode: report.meta.offline ? 'offline-deterministic' : 'full',
    seed: report.meta.seed,
    oxygenCssEngine: report.simulation.oxygenCssEngine,
    checkpointN,
    tolerances: {
      bytesPct: 2.0,
      countPct: 2.0,
      unusedPp: 1.5,
    },
    metrics: {
      selectorsCssBytes: cp.selectorsCssBytes,
      selectorsCssGzipBytes: cp.selectorsCssGzipBytes,
      postCssMeanBytes: cp.postCssMeanBytes,
      totalCssPerViewMeanBytes: cp.totalCssPerViewMeanBytes,
      sourceCssMeanBytes: cp.sourceCssMeanBytes,
      ratioToSourceCss: cp.ratioToSourceCss,
      totalGlobalSelectors: cp.totalGlobalSelectors,
      classSelectors: cp.classSelectors,
      importedCssUnusedPctMean: cp.browser?.importedCssUnusedPctMean ?? 0,
      importedCssUsedBytesMean: cp.browser?.importedCssUsedBytesMean ?? 0,
      renderBlockingStylesheetsMean: cp.browser?.renderBlockingStylesheetsMean ?? 0,
    },
  };
}

async function runGateCli(argv) {
  let baselinePath = DEFAULT_BASELINE_PATH;
  let updateBaseline = false;
  let repo = REPO_ROOT;
  let scale = 50;
  let checkpoints = [10, 37, 50];
  let oxygenDir = null;

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--update-baseline') {
      updateBaseline = true;
    } else if (a === '--baseline' && argv[i + 1]) {
      baselinePath = path.resolve(argv[++i]);
    } else if (a === '--repo' && argv[i + 1]) {
      repo = path.resolve(argv[++i]);
    } else if (a === '--scale' && argv[i + 1]) {
      scale = parseInt(argv[++i], 10);
      checkpoints = [10, scale];
    } else if (a === '--oxygen-dir' && argv[i + 1]) {
      oxygenDir = path.resolve(argv[++i]);
    } else if (a === '-h' || a === '--help') {
      console.log('Usage: node bench/css-budget/gate.cjs [--baseline <json>] [--repo <dir>] [--update-baseline]');
      return;
    }
  }

  const report = await runBudgetBenchmark({
    repo,
    label: 'ci-offline-gate',
    scale,
    checkpoints,
    seed: 20261210,
    offline: true,
    includeBench: true,
    concurrency: 4,
    sampleSize: 20,
    measure4gFcp: false,
    withFidelity: false,
    oxygenDir,
    calibration: 1.0,
    cacheDir: null,
  });

  if (updateBaseline) {
    const base = buildBaselineFromReport(report, scale);
    fs.writeFileSync(baselinePath, JSON.stringify(base, null, 2) + '\n', 'utf8');
    console.log(`[css-budget-gate] Updated baseline at ${baselinePath}`);
    console.log(JSON.stringify(base.metrics, null, 2));
    return;
  }

  if (!fs.existsSync(baselinePath)) {
    throw new Error(`Missing baseline file: ${baselinePath}. Run with --update-baseline first.`);
  }

  const baseline = JSON.parse(fs.readFileSync(baselinePath, 'utf8'));
  const verdict = evaluateAgainstBaseline(report, baseline);

  console.log('\n=== CSS Budget Offline CI Gate ===');
  console.log(`Baseline: ${baselinePath} (commit ${(baseline.baselineCommit || '').slice(0, 7)}, N=${baseline.checkpointN})`);
  console.log(`Engine:   ${report.simulation.oxygenCssEngine} (${report.simulation.phpEngine})`);
  for (const c of verdict.checks) {
    const status = c.passed ? 'PASS' : 'FAIL';
    const valStr = c.metric.includes('Bytes')
      ? `${fmtBytes(c.actual)} vs base ${fmtBytes(c.baseline)} (limit ${fmtBytes(c.limit)}, ${c.deltaPct >= 0 ? '+' : ''}${c.deltaPct}%)`
      : c.metric.includes('Pct')
      ? `${fmtPct(c.actual)} vs base ${fmtPct(c.baseline)} (limit ${fmtPct(c.limit)}, ${c.deltaPct >= 0 ? '+' : ''}${c.deltaPct}pp)`
      : `${c.actual} vs base ${c.baseline} (limit ${c.limit}, ${c.deltaPct >= 0 ? '+' : ''}${c.deltaPct}%)`;
    console.log(`  [${status}] ${c.metric}: ${valStr}`);
  }

  if (!verdict.passed) {
    console.error('\nCSS Budget Gate FAILED: site-wide CSS regression detected against baseline.');
    process.exitCode = 1;
  } else {
    console.log('\nCSS Budget Gate PASSED.');
  }
}

if (require.main === module) {
  runGateCli(process.argv.slice(2)).catch((err) => {
    console.error(err && err.stack ? err.stack : err);
    process.exit(1);
  });
}

module.exports = {
  evaluateAgainstBaseline,
  buildBaselineFromReport,
};
