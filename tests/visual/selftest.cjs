#!/usr/bin/env node
'use strict';

const assert = require('assert');
const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

const COMPARE_SCRIPT = path.join(__dirname, 'compare.cjs');
const LINT_SCRIPT = path.join(__dirname, 'dialect-lint.cjs');
const { diffLayout, alignTagLcs } = require(COMPARE_SCRIPT);
const {
  OXYGEN_PLACEHOLDER_MARKER,
  compareImageLists,
  compareImagePair,
  isOxygenPlaceholderSrc,
} = require('./image-integrity.cjs');

function runNode(scriptPath, args) {
  return spawnSync(process.execPath, [scriptPath, ...args], {
    encoding: 'utf8',
    maxBuffer: 10 * 1024 * 1024,
  });
}

function runNodeAsync(scriptPath, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [scriptPath, ...args], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => { stdout += d.toString(); });
    child.stderr.on('data', (d) => { stderr += d.toString(); });
    child.on('error', reject);
    child.on('close', (code) => resolve({ status: code, stdout, stderr }));
  });
}

function makeBasePage({ headingColor = '#111827', headingShiftX = 0, cardBg = '#f8fafc', cardShiftY = 0 } = {}) {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>Visual Harness Self-Test</title>
  <style>
    :root { --ink: #111827; --surface: #ffffff; }
    .page-shell { margin: 0; padding: 32px; background: #ffffff; font-family: sans-serif; color: var(--ink); }
    .hero-banner { padding: 48px 32px; background: ${cardBg}; border: 2px solid #cbd5e1; border-radius: 8px; }
    .hero-title { margin: 0 0 16px ${headingShiftX}px; font-size: 40px; font-weight: 700; color: ${headingColor}; line-height: 1.2; }
    .hero-copy { margin: ${cardShiftY}px 0 0 0; font-size: 18px; color: #334155; }
    .icon-wrap { margin-top: 24px; }
    @media (max-width: 767px) {
      .hero-banner { padding: 20px 16px; }
      .hero-title { font-size: 28px; }
    }
  </style>
</head>
<body class="page-shell">
  <section class="hero-banner" id="hero-section">
    <h1 class="hero-title" id="main-heading">Deterministic Visual Parity Gate</h1>
    <p class="hero-copy" id="hero-copy">Comparing source and compiled HTML at multiple viewports.</p>
    <div class="icon-wrap">
      <svg width="32" height="32" viewBox="0 0 32 32" aria-hidden="true">
        <circle cx="16" cy="16" r="14" fill="#2563eb"></circle>
      </svg>
    </div>
  </section>
</body>
</html>
`;
}

function makeLiveChromePage({ includeExtraWrapper = true } = {}) {
  const svgMarkup = includeExtraWrapper
    ? `<div class="oxy-svg-icon2" style="display:inline-flex"><svg width="32" height="32" viewBox="0 0 32 32" aria-hidden="true"><circle cx="16" cy="16" r="14" fill="#2563eb"></circle></svg></div>`
    : `<svg width="32" height="32" viewBox="0 0 32 32" aria-hidden="true"><circle cx="16" cy="16" r="14" fill="#2563eb"></circle></svg>`;

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>Live Chrome Page</title>
  <style>
    :root { --ink: #111827; --surface: #ffffff; }
    body { margin: 0; }
    .page-shell { margin: 0; padding: 32px; background: #ffffff; font-family: sans-serif; color: var(--ink); }
    .hero-banner { padding: 48px 32px; background: #f8fafc; border: 2px solid #cbd5e1; border-radius: 8px; }
    .hero-title { margin: 0 0 16px 0; font-size: 40px; font-weight: 700; color: #111827; line-height: 1.2; }
    .hero-copy { margin: 0; font-size: 18px; color: #334155; }
    .icon-wrap { margin-top: 24px; }
    .oxy-skip-link { position: absolute; top: 0; left: 0; padding: 8px; background: #000; color: #fff; }
    .oxygen-built-with-badge { position: fixed; right: 16px; bottom: 16px; padding: 10px 14px; background: #5137c3; color: #fff; }
    .extra-fixed-banner { position: fixed; top: 0; right: 0; width: 120px; height: 40px; background: #ef4444; }
  </style>
</head>
<body>
  <a href="#oxy-main" class="oxy-skip-link">Skip to main content</a>
  <main id="oxy-main">
    <div class="page-shell" data-ohc-import="selftest1234">
      <section class="hero-banner" id="hero-section">
        <h1 class="hero-title" id="main-heading">Deterministic Visual Parity Gate</h1>
        <p class="hero-copy" id="hero-copy">Comparing source and compiled HTML at multiple viewports.</p>
        <div class="icon-wrap">
          ${svgMarkup}
        </div>
      </section>
    </div>
  </main>
  <a class="oxygen-built-with-badge" href="https://oxygenbuilder.com/">Built with Oxygen</a>
  <div class="extra-fixed-banner">Fixed Chrome</div>
</body>
</html>
`;
}

function makeDirtyDialectDoc() {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>Dirty Dialect Doc</title>
  <link rel="stylesheet" href="https://example.com/external.css">
  <style>
    @import url("https://example.com/imported.css");
    @layer reset, components;
    @font-face { font-family: CustomFont; src: local("Arial"); }
    @property --accent { syntax: "<color>"; inherits: false; initial-value: #000; }
    @supports (display: grid) {
      .grid-box { display: grid; }
    }
    @container (min-width: 400px) {
      .container-card { padding: 16px; }
    }
    :root { --brand: #2563eb; font-size: 16px; }
    * { box-sizing: border-box; }
    body { margin: 0; }
    h1 { font-size: 32px; }
    #hero { padding: 12px; }
    [data-badge] { color: #111; }
    ::before { content: ""; }
    .dup-card { padding: 12px; }
    .dup-card { padding: 24px; }
    .comma-one, .comma-two { margin: 8px; }
    @media (min-width: 768px) {
      .mobile-first { display: flex; }
    }
    @media (max-width: 600px) {
      .wrong-bp { padding: 4px; }
    }
    @media (max-width: 1023px) {
      @media (max-width: 767px) {
        .nested-media { color: red; }
      }
    }
    @media (max-width: 767px) {
      .dup-bp { padding: 8px; }
    }
    @media screen and (max-width: 767px) {
      .dup-bp { padding: 12px; }
    }
  </style>
  <style data-ohc-leftover>
    /* Exempt from rules 4-8 */
    @font-face { font-family: LeftoverFont; src: local("Arial"); }
    @supports (display: flex) { body { display: block; } }
    @media (min-width: 640px) { .leftover-a, .leftover-b { padding: 8px; } }
    .leftover-dup { color: #111; }
    .leftover-dup { color: #222; }
  </style>
  <script>window.__bad = true;</script>
</head>
<body>
  <div style="color: red; padding: 8px;" class="card hover:bg-blue-700 md:grid-cols-3 w-[32px]">
    <button onclick="alert(1)">Click</button>
    <a href="javascript:void(0)">Unsafe Link</a>
    <form action="  JaVaScRiPt:submit()"></form>
  </div>
</body>
</html>
`;
}

function makeCleanDialectDoc() {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>Clean Dialect Doc</title>
  <style>
    :root {
      --brand: #2563eb;
      --surface: #f8fafc;
    }
    .ohc-shell { margin: 0; padding: 24px; background: var(--surface); }
    .ohc-hero { padding: 32px; color: var(--brand); }
    .ohc-hero:hover { color: #1d4ed8; }
    .ohc-card :is(.ohc-title, .ohc-sub) { margin: 0; }
    .ohc-card[data-label="a,b"] { border: 1px solid #cbd5e1; }
    @keyframes fadeIn {
      from { opacity: 0; }
      to { opacity: 1; }
    }
    @media (max-width: 1119px) {
      .ohc-hero { padding: 24px; }
    }
    @media screen and (max-width: 767px) {
      .ohc-hero { padding: 16px; }
    }
    @media only screen and (max-width: 479px) {
      .ohc-shell { padding: 12px; }
    }
  </style>
  <style data-ohc-leftover>
    @font-face { font-family: BrandSans; src: local("Arial"); }
    @media (prefers-color-scheme: dark) { body { background: #111; } }
  </style>
</head>
<body class="ohc-shell">
  <section class="ohc-hero">
    <div class="ohc-card" data-label="a,b">
      <h1 class="ohc-title">Clean Compiled Output</h1>
      <p class="ohc-sub">No dialect violations.</p>
    </div>
  </section>
</body>
</html>
`;
}

function makeWarningsOnlyDoc() {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>Warnings Only Doc</title>
  <style>
    .alpha, .beta { color: #111827; }
  </style>
</head>
<body>
  <div class="alpha hover:text-blue-600 w-[120px]">Warnings only</div>
</body>
</html>
`;
}

function makeLogoPage({ logoMarkup } = {}) {
  const defaultLogoSrc =
    "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 28 28'%3E%3Crect width='28' height='28' rx='6' fill='%230f766e'/%3E%3Cpath d='M6 19L11 9l4 7 3-4 4 7H6z' fill='%23ffffff'/%3E%3C/svg%3E";
  const imgTag =
    logoMarkup !== undefined
      ? logoMarkup
      : `<img id="brand-logo" alt="Meridian mark" width="28" height="28" src="${defaultLogoSrc}">`;
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>Image Integrity Self-Test</title>
  <style>
    body { margin: 0; padding: 32px; background: #ffffff; color: #111827; font-family: sans-serif; min-height: 900px; }
    .topbar { display: flex; align-items: center; gap: 12px; padding-bottom: 16px; border-bottom: 1px solid #e2e8f0; }
    .brand-title { font-size: 20px; font-weight: 700; margin: 0; }
    .hero-block { margin-top: 32px; padding: 48px; background: #f8fafc; border-radius: 12px; min-height: 600px; }
    .hero-block h1 { margin: 0 0 12px; font-size: 36px; }
    .hero-block p { margin: 0; font-size: 16px; color: #475569; }
  </style>
</head>
<body>
  <header class="topbar">
    ${imgTag}
    <span class="brand-title">Meridian Treasury</span>
  </header>
  <main class="hero-block">
    <h1>Treasury Visibility Across Entities</h1>
    <p>Large static content area ensuring a 28x28 logo swap stays well below the 2% full-page pixel threshold.</p>
  </main>
</body>
</html>
`;
}

async function run() {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ohc-visual-selftest-'));
  const pairsDir = path.join(tmpRoot, 'pairs');
  const outIdentical = path.join(tmpRoot, 'out-identical');
  const outMutated = path.join(tmpRoot, 'out-mutated');
  const outLiveChrome = path.join(tmpRoot, 'out-live-chrome');
  const outImgSwapped = path.join(tmpRoot, 'out-img-swapped');
  const outImgPlaceholder = path.join(tmpRoot, 'out-img-placeholder');
  const outImgMissing = path.join(tmpRoot, 'out-img-missing');
  const outImgBroken = path.join(tmpRoot, 'out-img-broken');
  const outImgEquiv = path.join(tmpRoot, 'out-img-equiv');
  const lintDir = path.join(tmpRoot, 'lint');

  fs.mkdirSync(path.join(pairsDir, 'identical'), { recursive: true });
  fs.mkdirSync(path.join(pairsDir, 'mutated'), { recursive: true });
  fs.mkdirSync(path.join(pairsDir, 'live-chrome'), { recursive: true });
  fs.mkdirSync(path.join(pairsDir, 'img-swapped'), { recursive: true });
  fs.mkdirSync(path.join(pairsDir, 'img-placeholder'), { recursive: true });
  fs.mkdirSync(path.join(pairsDir, 'img-missing'), { recursive: true });
  fs.mkdirSync(path.join(pairsDir, 'img-broken'), { recursive: true });
  fs.mkdirSync(path.join(pairsDir, 'img-equiv'), { recursive: true });
  fs.mkdirSync(lintDir, { recursive: true });

  const results = [];
  let server = null;

  try {
    // 1. Identical pair -> pass with 0 mismatch
    const baseHtml = makeBasePage();
    fs.writeFileSync(path.join(pairsDir, 'identical', 'source.html'), baseHtml);
    fs.writeFileSync(path.join(pairsDir, 'identical', 'compiled.html'), baseHtml);

    const idRun = runNode(COMPARE_SCRIPT, [
      '--pairs', pairsDir,
      '--only', 'identical',
      '--widths', '1440,768',
      '--out', outIdentical,
      '--offline',
    ]);
    assert.strictEqual(idRun.status, 0, `Identical compare should exit 0, got ${idRun.status}:\n${idRun.stdout}\n${idRun.stderr}`);

    const idSummary = JSON.parse(fs.readFileSync(path.join(outIdentical, 'summary.json'), 'utf8'));
    assert.strictEqual(idSummary.passed, true, 'Identical summary should pass');
    for (const w of ['1440', '768']) {
      const check = idSummary.cases[0].widths[w];
      assert.strictEqual(check.passed, true, `Width ${w} should pass`);
      assert.strictEqual(check.mismatchRatio, 0, `Width ${w} should have 0 mismatchRatio`);
      assert.strictEqual(check.mismatchedPixels, 0, `Width ${w} should have 0 mismatchedPixels`);
      assert.strictEqual(check.heightDiffPx, 0, `Width ${w} should have 0 heightDiffPx`);
      assert.strictEqual(check.layoutDiff.countMismatch, false, `Width ${w} should have matching element counts`);
      assert.strictEqual(check.layoutDiff.boxDiffCount, 0, `Width ${w} should have 0 boxDiffCount`);
      assert.strictEqual(check.layoutDiff.styleDiffCount, 0, `Width ${w} should have 0 styleDiffCount`);
      assert.ok(fs.existsSync(check.artifacts.source), `Missing ${w}-source.png`);
      assert.ok(fs.existsSync(check.artifacts.compiled), `Missing ${w}-compiled.png`);
      assert.ok(fs.existsSync(check.artifacts.diff), `Missing ${w}-diff.png`);
    }
    results.push('PASS [1/12] compare.cjs identical pair: 0 mismatch, 0 height diff, 0 layout diffs at 1440 & 768px');

    // 2. Mutated pair (heading color changed + shifted box + background change) -> fail & name element
    fs.writeFileSync(path.join(pairsDir, 'mutated', 'source.html'), baseHtml);
    fs.writeFileSync(
      path.join(pairsDir, 'mutated', 'compiled.html'),
      makeBasePage({
        headingColor: '#dc2626',
        headingShiftX: 48,
        cardBg: '#fee2e2',
        cardShiftY: 36,
      })
    );

    const mutRun = runNode(COMPARE_SCRIPT, [
      '--pairs', pairsDir,
      '--only', 'mutated',
      '--widths', '1440',
      '--out', outMutated,
      '--offline',
    ]);
    assert.notStrictEqual(mutRun.status, 0, `Mutated compare should exit non-zero, got ${mutRun.status}`);

    const mutSummary = JSON.parse(fs.readFileSync(path.join(outMutated, 'summary.json'), 'utf8'));
    assert.strictEqual(mutSummary.passed, false, 'Mutated summary should fail');
    const mutCheck = mutSummary.cases[0].widths['1440'];
    assert.strictEqual(mutCheck.passed, false, 'Mutated 1440 check should fail');
    assert.ok(mutCheck.mismatchRatio > 0.02, `Expected mismatchRatio > 0.02, got ${mutCheck.mismatchRatio}`);
    assert.ok(mutCheck.layoutDiff.boxDiffCount >= 1, 'Expected at least 1 box diff');
    assert.ok(mutCheck.layoutDiff.styleDiffCount >= 1, 'Expected at least 1 style diff');

    const headingOffender = mutCheck.layoutDiff.offenders.find(
      (o) => o.selector.includes('h1.hero-title#main-heading')
    );
    assert.ok(
      headingOffender,
      `Expected layoutDiff.offenders to name h1.hero-title#main-heading, got: ${JSON.stringify(mutCheck.layoutDiff.offenders)}`
    );
    assert.ok(
      headingOffender.styleDiffs.some((d) => d.prop === 'color'),
      'Expected heading offender to report color style diff'
    );
    assert.strictEqual(headingOffender.boxDelta.dx, 48, 'Expected heading boxDelta.dx === 48');
    results.push(
      `PASS [2/12] compare.cjs mutated pair: failed as expected (mismatch ${(mutCheck.mismatchRatio * 100).toFixed(2)}%, named "${headingOffender.selector}" with dx=+48 & color diff)`
    );

    // 3. Dialect lint on crafted dirty document -> flags rules 1-9 & exempts leftover rules 4-8
    const dirtyPath = path.join(lintDir, 'dirty.html');
    fs.writeFileSync(dirtyPath, makeDirtyDialectDoc());

    const dirtyRun = runNode(LINT_SCRIPT, [dirtyPath, '--json']);
    assert.notStrictEqual(dirtyRun.status, 0, 'Dirty dialect lint should exit non-zero');

    const dirtyReport = JSON.parse(dirtyRun.stdout);
    assert.strictEqual(dirtyReport.passed, false, 'Dirty report should fail');
    const dirtyFile = dirtyReport.files[0];
    assert.ok(dirtyFile.dialectCssBytes > 0, 'Expected dialectCssBytes > 0');
    assert.ok(dirtyFile.leftoverCssBytes > 0, 'Expected leftoverCssBytes > 0');

    for (let ruleId = 1; ruleId <= 9; ruleId++) {
      const r = dirtyFile.rules.find((x) => x.rule === ruleId);
      assert.ok(r && r.count >= 1, `Expected rule ${ruleId} to be flagged (count >= 1), got ${JSON.stringify(r)}`);
      if (ruleId >= 4 && ruleId <= 8) {
        for (const ex of r.examples) {
          assert.ok(
            !ex.includes('leftover') && !ex.includes('LeftoverFont'),
            `Rule ${ruleId} leaked an example from <style data-ohc-leftover>: ${ex}`
          );
        }
      }
    }
    const countsSummary = dirtyFile.rules.map((r) => `R${r.rule}=${r.count}`).join(' ');
    results.push(
      `PASS [3/12] dialect-lint.cjs dirty doc: flagged all rules 1-9 (${countsSummary}), dialect=${dirtyFile.dialectCssBytes}B leftover=${dirtyFile.leftoverCssBytes}B`
    );

    // 4. Dialect lint on clean document -> pass with 0 errors, 0 warnings
    const cleanPath = path.join(lintDir, 'clean.html');
    fs.writeFileSync(cleanPath, makeCleanDialectDoc());

    const cleanRun = runNode(LINT_SCRIPT, [cleanPath, '--json']);
    assert.strictEqual(cleanRun.status, 0, `Clean dialect lint should exit 0, got ${cleanRun.status}:\n${cleanRun.stdout}\n${cleanRun.stderr}`);

    const cleanReport = JSON.parse(cleanRun.stdout);
    assert.strictEqual(cleanReport.passed, true, 'Clean report should pass');
    assert.strictEqual(cleanReport.totals.errors, 0, 'Clean report should have 0 errors');
    assert.strictEqual(cleanReport.totals.warnings, 0, 'Clean report should have 0 warnings');
    assert.ok(cleanReport.files[0].dialectCssBytes > 0, 'Clean report should have dialectCssBytes > 0');
    assert.ok(cleanReport.files[0].leftoverCssBytes > 0, 'Clean report should have leftoverCssBytes > 0');
    results.push(
      `PASS [4/12] dialect-lint.cjs clean doc: 0 errors, 0 warnings, dialect=${cleanReport.files[0].dialectCssBytes}B leftover=${cleanReport.files[0].leftoverCssBytes}B`
    );

    // 5. Dialect lint on warnings-only document -> exit 0 with warnings > 0
    const warnPath = path.join(lintDir, 'warn-only.html');
    fs.writeFileSync(warnPath, makeWarningsOnlyDoc());

    const warnRun = runNode(LINT_SCRIPT, [warnPath, '--json']);
    assert.strictEqual(warnRun.status, 0, `Warnings-only lint should exit 0, got ${warnRun.status}`);
    const warnReport = JSON.parse(warnRun.stdout);
    assert.strictEqual(warnReport.passed, true, 'Warnings-only report should pass');
    assert.strictEqual(warnReport.totals.errors, 0, 'Warnings-only report should have 0 errors');
    assert.strictEqual(warnReport.totals.warnings, 3, `Expected 3 warnings (1 comma + 2 tailwind), got ${warnReport.totals.warnings}`);
    results.push('PASS [5/12] dialect-lint.cjs warnings-only doc: exited 0 with 0 errors and 3 warnings');

    // 6. LCS layout alignment unit check: one inserted wrapper must not shift subsequent elements
    const makeEl = (tag, y, color = 'rgb(0, 0, 0)') => ({
      tag,
      descriptor: tag,
      x: 0,
      y,
      width: 100,
      height: 20,
      styles: {
        color,
        'background-color': 'rgba(0, 0, 0, 0)',
        'font-size': '16px',
        'font-weight': '400',
        display: 'block',
      },
    });
    const srcSeq = [makeEl('section', 0), makeEl('h1', 10), makeEl('p', 40), makeEl('a', 70)];
    const cmpSeq = [
      makeEl('section', 0),
      makeEl('div', 10), // extra inserted wrapper (e.g. oxy-svg-icon2)
      makeEl('h1', 10),
      makeEl('p', 40),
      makeEl('a', 70),
    ];
    const lcsPairs = alignTagLcs(srcSeq, cmpSeq);
    assert.deepStrictEqual(lcsPairs, [[0, 0], [1, 2], [2, 3], [3, 4]], 'LCS should skip extra wrapper div');
    const lcsDiff = diffLayout(srcSeq, cmpSeq, { alignByLcs: true });
    assert.strictEqual(lcsDiff.alignment, 'lcs', 'Expected LCS alignment mode');
    assert.strictEqual(lcsDiff.alignedCount, 4, 'Expected all 4 source elements aligned');
    assert.strictEqual(lcsDiff.boxDiffCount, 0, 'Expected 0 box diffs after LCS alignment');
    assert.strictEqual(lcsDiff.styleDiffCount, 0, 'Expected 0 style diffs after LCS alignment');
    assert.strictEqual(lcsDiff.totalOffenders, 0, 'Expected 0 offenders after LCS alignment');
    results.push('PASS [6/12] diffLayout LCS alignment: inserted wrapper skipped without shifting subsequent rows');

    // 7. Live-URL + --compiled-root + --hide: hides fixed chrome & skip-link, skips wrappers, LCS aligns extra SVG wrapper
    const liveHtml = makeLiveChromePage({ includeExtraWrapper: true });
    server = http.createServer((req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(liveHtml);
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;

    fs.writeFileSync(path.join(pairsDir, 'live-chrome', 'source.html'), baseHtml);
    fs.writeFileSync(path.join(pairsDir, 'live-chrome', 'compiled.url'), `http://127.0.0.1:${port}/page\n`);

    const liveRun = await runNodeAsync(COMPARE_SCRIPT, [
      '--pairs', pairsDir,
      '--only', 'live-chrome',
      '--widths', '1440',
      '--out', outLiveChrome,
      '--compiled-root', 'main#oxy-main',
      '--hide', '.oxygen-built-with-badge,.oxy-skip-link',
    ]);
    assert.strictEqual(
      liveRun.status,
      0,
      `Live-chrome compare should exit 0, got ${liveRun.status}:\n${liveRun.stdout}\n${liveRun.stderr}`
    );
    const liveSummary = JSON.parse(fs.readFileSync(path.join(outLiveChrome, 'summary.json'), 'utf8'));
    assert.strictEqual(liveSummary.passed, true, 'Live-chrome summary should pass');
    const liveCheck = liveSummary.cases[0].widths['1440'];
    assert.strictEqual(liveCheck.mismatchRatio, 0, `Expected 0 mismatch with chrome hidden, got ${liveCheck.mismatchRatio}`);
    assert.strictEqual(liveCheck.heightDiffPx, 0, `Expected 0 heightDiffPx, got ${liveCheck.heightDiffPx}`);
    assert.strictEqual(liveCheck.layoutDiff.alignment, 'lcs', 'Expected LCS alignment for extra oxy-svg-icon2 wrapper');
    assert.strictEqual(liveCheck.layoutDiff.boxDiffCount, 0, 'Expected 0 boxDiffCount after LCS alignment');
    assert.strictEqual(liveCheck.layoutDiff.styleDiffCount, 0, 'Expected 0 styleDiffCount after LCS alignment');
    results.push('PASS [7/12] compare.cjs compiled.url + --compiled-root + --hide: 0 mismatch, chrome hidden, LCS aligned');

    // 8. Tiny logo swapped -> pixel diff far below 2% MUST STILL FAIL image integrity gate
    const logoSourceHtml = makeLogoPage();
    const swappedLogoSrc =
      "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 28 28'%3E%3Ccircle cx='14' cy='14' r='13' fill='%23dc2626'/%3E%3C/svg%3E";
    fs.writeFileSync(path.join(pairsDir, 'img-swapped', 'source.html'), logoSourceHtml);
    fs.writeFileSync(
      path.join(pairsDir, 'img-swapped', 'compiled.html'),
      makeLogoPage({
        logoMarkup: `<img id="brand-logo" alt="Meridian mark" width="28" height="28" src="${swappedLogoSrc}">`,
      })
    );
    const swapRun = runNode(COMPARE_SCRIPT, [
      '--pairs', pairsDir,
      '--only', 'img-swapped',
      '--widths', '1440',
      '--out', outImgSwapped,
      '--offline',
    ]);
    assert.notStrictEqual(swapRun.status, 0, 'Swapped tiny logo must exit non-zero even when pixel diff < 2%');
    const swapSummary = JSON.parse(fs.readFileSync(path.join(outImgSwapped, 'summary.json'), 'utf8'));
    assert.strictEqual(swapSummary.passed, false, 'Swapped tiny logo summary must fail');
    const swapCheck = swapSummary.cases[0].widths['1440'];
    assert.ok(
      swapCheck.mismatchRatio < 0.005,
      `Expected tiny logo pixel mismatch << 2% (<0.005), got ${swapCheck.mismatchRatio}`
    );
    assert.strictEqual(swapCheck.passed, false, 'Swapped tiny logo check must fail despite low pixel diff');
    assert.strictEqual(swapCheck.imageCheck.passed, false, 'imageCheck must fail on swapped logo');
    assert.strictEqual(swapCheck.imageCheck.failures.length, 1);
    assert.strictEqual(swapCheck.imageCheck.failures[0].reason, 'image_pixel_mismatch');
    assert.ok(
      swapCheck.imageCheck.failures[0].selector.includes('img#brand-logo'),
      `Expected selector to name img#brand-logo, got ${swapCheck.imageCheck.failures[0].selector}`
    );
    results.push(
      `PASS [8/12] image integrity swapped tiny logo: failed despite ${(swapCheck.mismatchRatio * 100).toFixed(4)}% pixel diff (${swapCheck.imageCheck.failures[0].reason} on ${swapCheck.imageCheck.failures[0].selector})`
    );

    // 9. Oxygen grey placeholder SVG (M0 0h140v140H0z) -> explicitly flagged and fails even when pixel diff << 2%
    const oxyPlaceholderSrc =
      "data:image/svg+xml;charset=UTF-8,%3csvg xmlns='http://www.w3.org/2000/svg' width='540' height='540' viewBox='0 0 140 140'%3e%3cpath d='M0 0h140v140H0z' fill='%23e5e7eb'/%3e%3cpath d='M88 82.46H51.8v-4.52l6.74-6.74a1.13 1.13 0 011.6 0l5.23 5.23 12.76-12.77a1.13 1.13 0 011.6 0L88 71.91z' fill='%23d1d5db'/%3e%3c/svg%3e";
    fs.writeFileSync(path.join(pairsDir, 'img-placeholder', 'source.html'), logoSourceHtml);
    fs.writeFileSync(
      path.join(pairsDir, 'img-placeholder', 'compiled.html'),
      makeLogoPage({
        logoMarkup: `<img id="brand-logo" alt="Meridian mark" width="28" height="28" src="${oxyPlaceholderSrc}">`,
      })
    );
    const phRun = runNode(COMPARE_SCRIPT, [
      '--pairs', pairsDir,
      '--only', 'img-placeholder',
      '--widths', '1440',
      '--out', outImgPlaceholder,
      '--offline',
    ]);
    assert.notStrictEqual(phRun.status, 0, 'Oxygen placeholder image must fail compare.cjs');
    const phSummary = JSON.parse(fs.readFileSync(path.join(outImgPlaceholder, 'summary.json'), 'utf8'));
    const phCheck = phSummary.cases[0].widths['1440'];
    assert.ok(phCheck.mismatchRatio < 0.005, `Expected placeholder mismatch << 2%, got ${phCheck.mismatchRatio}`);
    assert.strictEqual(phCheck.passed, false);
    assert.strictEqual(phCheck.imageCheck.passed, false);
    assert.strictEqual(phCheck.imageCheck.failures[0].reason, 'oxygen_placeholder');
    assert.strictEqual(phCheck.imageCheck.failures[0].oxygenPlaceholder, true);
    assert.ok(phCheck.imageCheck.failures[0].message.includes(OXYGEN_PLACEHOLDER_MARKER));
    results.push(
      `PASS [9/12] image integrity Oxygen placeholder: explicitly flagged (${OXYGEN_PLACEHOLDER_MARKER}) despite ${(phCheck.mismatchRatio * 100).toFixed(4)}% pixel diff`
    );

    // 10. Missing <img> (replaced with <div>) & unloaded/broken <img> -> both fail image integrity gate
    fs.writeFileSync(path.join(pairsDir, 'img-missing', 'source.html'), logoSourceHtml);
    fs.writeFileSync(
      path.join(pairsDir, 'img-missing', 'compiled.html'),
      makeLogoPage({ logoMarkup: '<div id="brand-logo" style="width:28px;height:28px;background:#0f766e"></div>' })
    );
    const missRun = runNode(COMPARE_SCRIPT, [
      '--pairs', pairsDir,
      '--only', 'img-missing',
      '--widths', '1440',
      '--out', outImgMissing,
      '--offline',
    ]);
    assert.notStrictEqual(missRun.status, 0, 'Missing <img> must fail');
    const missSummary = JSON.parse(fs.readFileSync(path.join(outImgMissing, 'summary.json'), 'utf8'));
    assert.strictEqual(missSummary.cases[0].widths['1440'].imageCheck.failures[0].reason, 'missing_img');

    fs.writeFileSync(path.join(pairsDir, 'img-broken', 'source.html'), logoSourceHtml);
    fs.writeFileSync(
      path.join(pairsDir, 'img-broken', 'compiled.html'),
      makeLogoPage({ logoMarkup: '<img id="brand-logo" alt="Meridian mark" width="28" height="28" src="data:image/png;base64,NOTVALID">' })
    );
    const brokenRun = runNode(COMPARE_SCRIPT, [
      '--pairs', pairsDir,
      '--only', 'img-broken',
      '--widths', '1440',
      '--out', outImgBroken,
      '--offline',
    ]);
    assert.notStrictEqual(brokenRun.status, 0, 'Unloaded/broken <img> must fail');
    const brokenSummary = JSON.parse(fs.readFileSync(path.join(outImgBroken, 'summary.json'), 'utf8'));
    assert.strictEqual(brokenSummary.cases[0].widths['1440'].imageCheck.failures[0].reason, 'image_not_loaded');
    results.push('PASS [10/12] image integrity missing & broken <img>: failed with missing_img and image_not_loaded');

    // 11. Equivalent SVG data URI (percent-encoded in source vs base64 in compiled) -> passes with matching pixelHash
    const equivRawSvg =
      "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 28 28'><rect width='28' height='28' rx='6' fill='#0f766e'/><path d='M6 19L11 9l4 7 3-4 4 7H6z' fill='#ffffff'/></svg>";
    const equivB64Src = 'data:image/svg+xml;base64,' + Buffer.from(equivRawSvg, 'utf8').toString('base64');
    fs.writeFileSync(path.join(pairsDir, 'img-equiv', 'source.html'), logoSourceHtml);
    fs.writeFileSync(
      path.join(pairsDir, 'img-equiv', 'compiled.html'),
      makeLogoPage({
        logoMarkup: `<img id="brand-logo" alt="Meridian mark" width="28" height="28" src="${equivB64Src}">`,
      })
    );
    const equivRun = runNode(COMPARE_SCRIPT, [
      '--pairs', pairsDir,
      '--only', 'img-equiv',
      '--widths', '1440',
      '--out', outImgEquiv,
      '--offline',
    ]);
    assert.strictEqual(equivRun.status, 0, `Equivalent SVG data URI should exit 0:\n${equivRun.stdout}\n${equivRun.stderr}`);
    const equivSummary = JSON.parse(fs.readFileSync(path.join(outImgEquiv, 'summary.json'), 'utf8'));
    assert.strictEqual(equivSummary.passed, true);
    assert.strictEqual(equivSummary.cases[0].widths['1440'].imageCheck.passed, true);
    assert.strictEqual(equivSummary.cases[0].widths['1440'].imageCheck.totalSource, 1);
    results.push('PASS [11/12] image integrity equivalent percent-encoded vs base64 SVG data URI: passed');

    // 12. Tainted cross-origin fallback & wrong-element-kind unit checks
    assert.strictEqual(isOxygenPlaceholderSrc(oxyPlaceholderSrc), true);
    const taintedBase = {
      index: 0,
      tag: 'img',
      id: 'hero-photo',
      alt: 'Hero',
      ohcClasses: [],
      selector: 'img#hero-photo',
      rawSrc: 'https://cdn.example.com/hero.jpg',
      resolvedSrc: 'https://cdn.example.com/hero.jpg',
      complete: true,
      naturalWidth: 1200,
      naturalHeight: 800,
      pixelHash: null,
      canvasTainted: true,
      isOxygenPlaceholder: false,
    };
    assert.strictEqual(compareImageLists([taintedBase], [{ ...taintedBase }]).passed, true);
    const badSrcRes = compareImageLists(
      [taintedBase],
      [{ ...taintedBase, rawSrc: 'https://cdn.example.com/other.jpg', resolvedSrc: 'https://cdn.example.com/other.jpg' }]
    );
    assert.strictEqual(badSrcRes.passed, false);
    assert.strictEqual(badSrcRes.failures[0].reason, 'image_src_mismatch');
    const badRatioRes = compareImageLists(
      [taintedBase],
      [{ ...taintedBase, naturalWidth: 800, naturalHeight: 800 }]
    );
    assert.strictEqual(badRatioRes.passed, false);
    assert.strictEqual(badRatioRes.failures[0].reason, 'image_aspect_mismatch');
    const wrongKindFail = compareImagePair(taintedBase, { ...taintedBase, tag: 'div' });
    assert.strictEqual(wrongKindFail.reason, 'wrong_element_kind');
    results.push('PASS [12/12] image integrity tainted cross-origin fallback & wrong_element_kind unit checks');

    // 13. CodeQL #16/#19/#26-#29: dialect-lint URL schemes + single-pass entity decode + compare.cjs ephemeral temp dir
    {
      const { lintHtml } = require('./dialect-lint.cjs');
      const schemeRes = lintHtml(
        '<style>.ohc-a{color:#000}</style>' +
          '<div class="ohc-a">' +
          '<a href="vbscript:msgbox(1)">vb</a>' +
          '<a href="data:text/html,&lt;script&gt;alert(1)&lt;/script&gt;">dh</a>' +
          '<a href="data:image/svg+xml,&lt;svg/&gt;">ds</a>' +
          '<a href="javascript&colon;alert(1)">js-ent</a>' +
          '<a href="javascript&#38;colon;not-a-scheme">no-double-unescape</a>' +
          '<img src="data:image/svg+xml,%3Csvg xmlns=\'http://www.w3.org/2000/svg\'/%3E" alt="ok">' +
          '<img src="data:image/png;base64,AA==" alt="ok2">' +
          '</div>',
        'scheme-check.html'
      );
      const r2 = schemeRes.rules.find((r) => r.rule === 2);
      assert.ok(r2, 'Expected Rule 2 entry');
      assert.strictEqual(r2.count, 4, `Expected 4 unsafe URLs (vbscript, data:text/html, a[href=data:svg], js-ent), got ${r2.count}: ${JSON.stringify(r2.examples)}`);
      assert.ok(!r2.examples.some((ex) => ex.includes('no-double-unescape')), 'Must not double-unescape &#38;colon;');
      assert.ok(!r2.examples.some((ex) => ex.includes('data:image/png')), 'Allowed PNG data URI must pass');

      const beforeTmp = new Set(fs.readdirSync(os.tmpdir()).filter((n) => n.startsWith('ohc-')));
      const noOutRun = runNode(COMPARE_SCRIPT, [
        '--pairs', pairsDir,
        '--only', 'identical',
        '--widths', '1440',
        '--offline',
      ]);
      assert.strictEqual(noOutRun.status, 0, `compare.cjs without --out should exit 0:\n${noOutRun.stdout}\n${noOutRun.stderr}`);
      const afterTmp = fs.readdirSync(os.tmpdir()).filter((n) => n.startsWith('ohc-') && !beforeTmp.has(n));
      assert.deepStrictEqual(afterTmp, [], `compare.cjs must clean up its ephemeral ohc-* temp dir, left behind: ${JSON.stringify(afterTmp)}`);
      results.push('PASS [13/13] dialect-lint URL schemes/entity decode & compare.cjs ephemeral temp dir cleanup');
    }

    for (const line of results) {
      console.log(line);
    }
    console.log('\nAll 13 self-test suites PASSED.');
  } finally {
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error('SELF-TEST FAILED:', err.stack || err.message);
  process.exit(1);
});
