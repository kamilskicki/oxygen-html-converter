#!/usr/bin/env node
'use strict';

const assert = require('node:assert/strict');
const path = require('path');

const { loadBaseCorpus, buildScaledCorpus } = require('./corpus.cjs');
const { fitHeapsLaw, buildCostModel } = require('./cost-model.cjs');
const { evaluateAgainstBaseline } = require('./gate.cjs');
const { renderScoreboardMarkdown } = require('./scoreboard.cjs');
const { summarizeCoverage } = require('./measure-browser.cjs');

const REPO_ROOT = path.resolve(__dirname, '..', '..');

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log(`  ok   ${name}`);
}

test('loadBaseCorpus loads all 42 fixtures + 16 bench pages = 58 pages', () => {
  const all = loadBaseCorpus(REPO_ROOT);
  assert.equal(all.length, 58, `Expected 58 base pages, got ${all.length}`);
  assert.equal(all.filter((p) => p.group === 'fixture').length, 42);
  assert.equal(all.filter((p) => p.group === 'holdout').length, 12);
  assert.equal(all.filter((p) => p.group === 'holdout2').length, 4);
});

test('buildScaledCorpus deterministically produces 500 distinct pages', () => {
  const runA = buildScaledCorpus(REPO_ROOT, 500, { seed: 20261210 });
  const runB = buildScaledCorpus(REPO_ROOT, 500, { seed: 20261210 });
  assert.equal(runA.length, 500);
  assert.equal(runB.length, 500);
  const ids = new Set(runA.map((p) => p.id));
  const synthHashes = new Set(runA.filter((p) => p.group === 'synthetic').map((p) => p.sha256));
  const baseHashes = new Set(runA.filter((p) => p.group !== 'synthetic').map((p) => p.sha256));
  assert.equal(ids.size, 500, 'All 500 page IDs must be unique');
  assert.equal(synthHashes.size, 442, 'All 442 synthetic variant HTML hashes must be unique');
  for (const h of synthHashes) {
    assert.ok(!baseHashes.has(h), 'Synthetic variant hash must not duplicate a base page');
  }
  for (let i = 0; i < 500; i++) {
    assert.equal(runA[i].id, runB[i].id);
    assert.equal(runA[i].sha256, runB[i].sha256);
  }
});

test('summarizeCoverage merges overlapping ranges accurately', () => {
  const cov = summarizeCoverage(
    [
      {
        url: 'http://127.0.0.1/css/selectors.css',
        text: '0123456789abcdefghij', // 20 bytes
        ranges: [
          { start: 0, end: 6 },
          { start: 4, end: 10 }, // overlaps -> union is [0,10) = 10 bytes
        ],
      },
    ],
    (u) => u.includes('selectors.css')
  );
  assert.equal(cov.totalBytes, 20);
  assert.equal(cov.usedBytes, 10);
  assert.equal(cov.unusedBytes, 10);
  assert.equal(cov.unusedPct, 50);
});

test('fitHeapsLaw and buildCostModel produce monotonic curves and crossovers', () => {
  const fit = fitHeapsLaw([
    { n: 10, y: 100000 },
    { n: 50, y: 400000 },
    { n: 100, y: 700000 },
    { n: 500, y: 2600000 },
  ]);
  assert.ok(fit.a > 0 && fit.b > 0.5 && fit.b < 1.05, `Unexpected Heaps fit: ${JSON.stringify(fit)}`);
  assert.ok(fit.r2 > 0.99);

  const syntheticReport = {
    meta: { label: 'test', commit: 'abcdef1' },
    simulation: { oxygenCssEngine: 'standalone-minifier' },
    checkpoints: {
      10: {
        pageCount: 10,
        selectorsCssBytes: 120000,
        selectorsCssGzipBytes: 25000,
        postCssMeanBytes: 300,
        postCssMeanGzipBytes: 120,
        totalCssPerViewMeanBytes: 120300,
        sourceCssMeanBytes: 14000,
        ratioToSourceCss: 8.59,
        totalGlobalSelectors: 400,
        classSelectors: 380,
        counterfactual: {
          sharedDedupSelectorsBytes: 90000,
          pureLocalPerViewMeanBytes: 12500,
          placementSharedSelectorsBytes: 20000,
          placementLocalMeanBytes: 9000,
        },
        browser: { importedCssUnusedPctMean: 89.5, importedCssUsedBytesMean: 10500 },
      },
      500: {
        pageCount: 500,
        selectorsCssBytes: 3500000,
        selectorsCssGzipBytes: 700000,
        postCssMeanBytes: 300,
        postCssMeanGzipBytes: 120,
        totalCssPerViewMeanBytes: 3500300,
        sourceCssMeanBytes: 14000,
        ratioToSourceCss: 250.0,
        totalGlobalSelectors: 12000,
        classSelectors: 11500,
        counterfactual: {
          sharedDedupSelectorsBytes: 1200000,
          pureLocalPerViewMeanBytes: 12500,
          placementSharedSelectorsBytes: 400000,
          placementLocalMeanBytes: 6000,
        },
        browser: { importedCssUnusedPctMean: 99.6, importedCssUsedBytesMean: 10500 },
      },
    },
  };
  const model = buildCostModel(syntheticReport);
  assert.ok(model.crossovers.masterExceedsSourceCssAtN >= 1);
  assert.ok(model.crossovers.localBeatsMasterAtN >= 1);
  assert.equal(model.curves.combined, undefined);
  assert.equal(model.curves['combined-promoted'], undefined);
  const md = renderScoreboardMarkdown([syntheticReport], { costModel: model });
  assert.ok(md.includes('CSS Budget Scoreboard'));
  assert.ok(md.includes('Crossover Points'));
});

test('evaluateAgainstBaseline fails when selectors.css regresses > 2%', () => {
  const baseline = {
    checkpointN: 50,
    tolerances: { bytesPct: 2.0, countPct: 2.0, unusedPp: 1.5 },
    metrics: {
      selectorsCssBytes: 100000,
      selectorsCssGzipBytes: 20000,
      totalCssPerViewMeanBytes: 100500,
      totalGlobalSelectors: 500,
      classSelectors: 480,
      importedCssUnusedPctMean: 90.0,
    },
  };
  const okReport = {
    meta: { compiledFailed: 0 },
    simulation: { sanitizerErrors: 0 },
    checkpoints: {
      50: {
        selectorsCssBytes: 101000,
        selectorsCssGzipBytes: 20100,
        totalCssPerViewMeanBytes: 101500,
        totalGlobalSelectors: 505,
        classSelectors: 485,
        browser: { importedCssUnusedPctMean: 90.5 },
      },
    },
  };
  const badReport = {
    ...okReport,
    checkpoints: {
      50: {
        ...okReport.checkpoints[50],
        selectorsCssBytes: 105000, // +5% regression
      },
    },
  };
  assert.equal(evaluateAgainstBaseline(okReport, baseline).passed, true);
  assert.equal(evaluateAgainstBaseline(badReport, baseline).passed, false);
});

console.log(`\nCSS budget selftest: ${passed} passed, 0 failed.`);
