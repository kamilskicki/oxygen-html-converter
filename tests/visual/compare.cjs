#!/usr/bin/env node
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');
const { chromium } = require('playwright');
const { decodePng, encodePng, diffImages } = require('./png-util.cjs');

const DEFAULT_WIDTHS = [1440, 1024, 768, 390];
const VIEWPORT_HEIGHT = 900;
const MAX_SCREENSHOT_HEIGHT = 20000;
const CHANNEL_TOLERANCE = 24;
const BOX_DIFF_TOLERANCE_PX = 2;
const HEIGHT_DIFF_THRESHOLD_PCT = 2.0;
const MAX_OFFENDERS = 15;
const STYLE_PROPS = ['color', 'background-color', 'font-size', 'font-weight', 'display'];

const STABILIZE_CSS =
  '*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important;scroll-behavior:auto!important}';

function printUsage() {
  console.log(
    [
      'Usage:',
      '  node tests/visual/compare.cjs --pairs <dir> [options]',
      '',
      'Options:',
      '  --pairs <dir>          Directory of case subdirs containing source.html and compiled.html (required)',
      '  --widths <list>        Comma-separated viewport widths (default: 1440,1024,768,390)',
      '  --out <dir>            Output directory for PNGs and summary.json (default: <tmpdir>/ohc-visual-out)',
      '  --threshold <float>    Max pixel mismatch ratio 0..1 to pass (default: 0.02)',
      '  --only <substring>     Run only cases whose name contains substring',
      '  --offline              Block all non-file: network requests in both pages',
      '  --concurrency <n>      Max concurrent render jobs (default: 4)',
      '  -h, --help             Show help',
      '',
      'Environment:',
      '  OHC_CHROMIUM           Path to Chromium binary (default: /usr/bin/chromium)',
    ].join('\n')
  );
}

function parseArgs(argv) {
  const opts = {
    pairsDir: null,
    widths: DEFAULT_WIDTHS.slice(),
    outDir: path.join(os.tmpdir(), 'ohc-visual-out'),
    threshold: 0.02,
    only: null,
    offline: false,
    concurrency: 4,
    help: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') {
      opts.help = true;
      continue;
    }
    if (arg === '--offline') {
      opts.offline = true;
      continue;
    }

    let key = arg;
    let val = null;
    const eqIdx = arg.indexOf('=');
    if (eqIdx !== -1 && arg.startsWith('--')) {
      key = arg.slice(0, eqIdx);
      val = arg.slice(eqIdx + 1);
    } else if (arg.startsWith('--')) {
      if (i + 1 >= argv.length) {
        throw new Error(`Missing value for option ${arg}`);
      }
      val = argv[++i];
    } else {
      throw new Error(`Unexpected positional argument: ${arg}`);
    }

    switch (key) {
      case '--pairs':
        opts.pairsDir = path.resolve(val);
        break;
      case '--widths': {
        const parsed = val
          .split(',')
          .map((s) => Number.parseInt(s.trim(), 10))
          .filter((n) => Number.isFinite(n) && n > 0);
        if (parsed.length === 0) {
          throw new Error(`Invalid --widths value: ${val}`);
        }
        opts.widths = parsed;
        break;
      }
      case '--out':
        opts.outDir = path.resolve(val);
        break;
      case '--threshold': {
        const num = Number.parseFloat(val);
        if (!Number.isFinite(num) || num < 0 || num > 1) {
          throw new Error(`Invalid --threshold value (expected 0..1): ${val}`);
        }
        opts.threshold = num;
        break;
      }
      case '--only':
        opts.only = val;
        break;
      case '--concurrency': {
        const num = Number.parseInt(val, 10);
        if (!Number.isFinite(num) || num < 1) {
          throw new Error(`Invalid --concurrency value: ${val}`);
        }
        opts.concurrency = num;
        break;
      }
      default:
        throw new Error(`Unknown option: ${key}`);
    }
  }

  return opts;
}

function discoverCases(pairsDir, only) {
  if (!fs.existsSync(pairsDir) || !fs.statSync(pairsDir).isDirectory()) {
    throw new Error(`--pairs directory does not exist: ${pairsDir}`);
  }

  const entries = fs.readdirSync(pairsDir, { withFileTypes: true });
  const cases = [];

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const caseDir = path.join(pairsDir, entry.name);
    const sourcePath = path.join(caseDir, 'source.html');
    const compiledPath = path.join(caseDir, 'compiled.html');
    if (!fs.existsSync(sourcePath) || !fs.existsSync(compiledPath)) continue;
    if (only && !entry.name.toLowerCase().includes(only.toLowerCase())) continue;
    cases.push({
      name: entry.name,
      sourcePath,
      compiledPath,
    });
  }

  cases.sort((a, b) => a.name.localeCompare(b.name));
  return cases;
}

function raceTimeout(promise, ms, fallback = null) {
  let timer;
  return Promise.race([
    promise.catch(() => fallback),
    new Promise((resolve) => {
      timer = setTimeout(() => resolve(fallback), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function renderPage(browser, htmlPath, width, { javaScriptEnabled, offline }) {
  const context = await browser.newContext({
    viewport: { width, height: VIEWPORT_HEIGHT },
    deviceScaleFactor: 1,
    reducedMotion: 'reduce',
    javaScriptEnabled,
  });

  try {
    if (offline) {
      await context.route('**/*', (route) => {
        const reqUrl = route.request().url();
        if (reqUrl.startsWith('file:') || reqUrl.startsWith('data:') || reqUrl.startsWith('about:')) {
          return route.continue();
        }
        return route.abort('blockedbyclient');
      });
    }

    const page = await context.newPage();
    const fileUrl = pathToFileURL(htmlPath).href;

    await page.goto(fileUrl, { waitUntil: 'load', timeout: 25000 });

    // Inject stabilization CSS via evaluate (page.addStyleTag hangs when javaScriptEnabled: false).
    // Also force eager loading on any lazy images so full-page screenshots are deterministic.
    await page.evaluate((css) => {
      const style = document.createElement('style');
      style.setAttribute('data-ohc-harness', '1');
      style.textContent = css;
      (document.head || document.documentElement).appendChild(style);

      const imgs = document.querySelectorAll('img[loading="lazy"]');
      for (const img of imgs) {
        img.loading = 'eager';
      }
    }, STABILIZE_CSS);

    // Wait for network idle (short timeout in offline mode, generous online for fonts/CDN/images).
    await page.waitForLoadState('networkidle', { timeout: offline ? 1000 : 8000 }).catch(() => {});

    // Wait for fonts to finish loading (raced with a Node-side timeout).
    await raceTimeout(
      page.evaluate(() => (document.fonts ? document.fonts.ready.then(() => true) : true)),
      5000,
      false
    );

    // Wait for loaded images to decode (only when not broken).
    await raceTimeout(
      page.evaluate(() => {
        const pending = [];
        for (const img of Array.from(document.images)) {
          if (img.complete && img.naturalWidth > 0 && typeof img.decode === 'function') {
            pending.push(img.decode().catch(() => {}));
          }
        }
        return Promise.all(pending).then(() => true);
      }),
      3000,
      false
    );

    // For JS-enabled source pages (e.g. Tailwind CDN), allow a paint frame after script/CSS injection.
    if (javaScriptEnabled) {
      await raceTimeout(
        page.evaluate(
          () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
        ),
        1000,
        null
      );
    }
    await delay(50);

    // Collect page dimensions and layout signature in document order.
    const captured = await page.evaluate((styleProps) => {
      const docEl = document.documentElement;
      const body = document.body;

      const pageHeight = Math.max(
        docEl ? docEl.scrollHeight : 0,
        body ? body.scrollHeight : 0,
        docEl ? docEl.offsetHeight : 0,
        body ? body.offsetHeight : 0
      );
      const contentHeight = Math.max(
        docEl ? docEl.offsetHeight : 0,
        body ? body.offsetHeight : 0
      );

      const elements = [];
      if (body) {
        const nodes = [body, ...Array.from(body.querySelectorAll('*'))];
        for (const el of nodes) {
          if (el.namespaceURI === 'http://www.w3.org/2000/svg') continue;
          if (typeof el.closest === 'function' && el.closest('svg')) continue;

          const rect = el.getBoundingClientRect();
          if (rect.width <= 0 || rect.height <= 0) continue;

          const tag = el.tagName.toLowerCase();
          const classes = el.classList ? Array.from(el.classList) : [];
          let classPart = '';
          if (classes.length > 0) {
            const shown = classes.slice(0, 3).map((c) => '.' + c).join('');
            classPart = classes.length > 3 ? `${shown}(+${classes.length - 3})` : shown;
          }
          const idPart = el.id ? '#' + el.id : '';
          const descriptor = `${tag}${classPart}${idPart}`;

          const cs = window.getComputedStyle(el);
          const styles = {};
          for (const prop of styleProps) {
            styles[prop] = cs.getPropertyValue(prop);
          }

          elements.push({
            tag,
            descriptor,
            x: Math.round(rect.left + window.scrollX),
            y: Math.round(rect.top + window.scrollY),
            width: Math.round(rect.width),
            height: Math.round(rect.height),
            styles,
          });
        }
      }

      return { pageHeight, contentHeight, elements };
    }, STYLE_PROPS);

    const capped = captured.pageHeight > MAX_SCREENSHOT_HEIGHT;
    const screenshotOpts = capped
      ? {
          fullPage: true,
          clip: { x: 0, y: 0, width, height: MAX_SCREENSHOT_HEIGHT },
          type: 'png',
        }
      : { fullPage: true, type: 'png' };

    const pngBuffer = await page.screenshot(screenshotOpts);

    return {
      pngBuffer,
      pageHeight: captured.pageHeight,
      contentHeight: captured.contentHeight,
      capped,
      elements: captured.elements,
    };
  } finally {
    await context.close();
  }
}

function formatBox(el) {
  return `(${el.x},${el.y} ${el.width}x${el.height})`;
}

function diffLayout(sourceElements, compiledElements) {
  const sourceCount = sourceElements.length;
  const compiledCount = compiledElements.length;
  const countMismatch = sourceCount !== compiledCount;
  const compareLen = Math.min(sourceCount, compiledCount);

  let boxDiffCount = 0;
  let styleDiffCount = 0;
  let totalOffenders = 0;
  const offenders = [];

  for (let i = 0; i < compareLen; i++) {
    const s = sourceElements[i];
    const c = compiledElements[i];

    const dx = c.x - s.x;
    const dy = c.y - s.y;
    const dw = c.width - s.width;
    const dh = c.height - s.height;
    const boxChanged =
      Math.abs(dx) > BOX_DIFF_TOLERANCE_PX ||
      Math.abs(dy) > BOX_DIFF_TOLERANCE_PX ||
      Math.abs(dw) > BOX_DIFF_TOLERANCE_PX ||
      Math.abs(dh) > BOX_DIFF_TOLERANCE_PX;

    const styleDiffs = [];
    for (const prop of STYLE_PROPS) {
      if (s.styles[prop] !== c.styles[prop]) {
        styleDiffs.push({
          prop,
          source: s.styles[prop],
          compiled: c.styles[prop],
        });
      }
    }
    const styleChanged = styleDiffs.length > 0;
    const tagChanged = s.tag !== c.tag;

    if (boxChanged) boxDiffCount++;
    if (styleChanged) styleDiffCount++;

    if (boxChanged || styleChanged || tagChanged) {
      totalOffenders++;
      if (offenders.length < MAX_OFFENDERS) {
        const label =
          s.descriptor === c.descriptor
            ? s.descriptor
            : `${s.descriptor} -> ${c.descriptor}`;

        const parts = [];
        if (boxChanged) {
          const deltas = [];
          if (Math.abs(dx) > BOX_DIFF_TOLERANCE_PX) deltas.push(`dx:${dx > 0 ? '+' : ''}${dx}`);
          if (Math.abs(dy) > BOX_DIFF_TOLERANCE_PX) deltas.push(`dy:${dy > 0 ? '+' : ''}${dy}`);
          if (Math.abs(dw) > BOX_DIFF_TOLERANCE_PX) deltas.push(`dw:${dw > 0 ? '+' : ''}${dw}`);
          if (Math.abs(dh) > BOX_DIFF_TOLERANCE_PX) deltas.push(`dh:${dh > 0 ? '+' : ''}${dh}`);
          parts.push(`box ${formatBox(s)} -> ${formatBox(c)} [${deltas.join(', ')}]`);
        }
        if (styleChanged) {
          const sDesc = styleDiffs.map((d) => `${d.prop}: ${d.source} -> ${d.compiled}`).join('; ');
          parts.push(`style ${sDesc}`);
        }
        if (tagChanged && !boxChanged && !styleChanged) {
          parts.push(`tag ${s.tag} -> ${c.tag}`);
        }

        offenders.push({
          index: i,
          selector: label,
          sourceDescriptor: s.descriptor,
          compiledDescriptor: c.descriptor,
          sourceBox: { x: s.x, y: s.y, width: s.width, height: s.height },
          compiledBox: { x: c.x, y: c.y, width: c.width, height: c.height },
          boxDelta: { dx, dy, dw, dh },
          styleDiffs,
          description: `#${i} ${label}: ${parts.join('; ')}`,
        });
      }
    }
  }

  return {
    sourceCount,
    compiledCount,
    countMismatch,
    countDelta: compiledCount - sourceCount,
    boxDiffCount,
    styleDiffCount,
    totalOffenders,
    offenders,
  };
}

async function runPool(items, concurrency, worker) {
  const results = new Array(items.length);
  let nextIndex = 0;

  async function runWorker() {
    while (true) {
      const current = nextIndex++;
      if (current >= items.length) return;
      results[current] = await worker(items[current], current);
    }
  }

  const workerCount = Math.min(concurrency, items.length);
  const runners = [];
  for (let i = 0; i < workerCount; i++) {
    runners.push(runWorker());
  }
  await Promise.all(runners);
  return results;
}

function padRight(str, len) {
  const s = String(str);
  return s.length >= len ? s : s + ' '.repeat(len - s.length);
}

function padLeft(str, len) {
  const s = String(str);
  return s.length >= len ? s : ' '.repeat(len - s.length) + s;
}

function printTable(summary) {
  const rows = [];
  for (const c of summary.cases) {
    for (const width of summary.widths) {
      const r = c.widths[String(width)];
      const ld = r.layoutDiff;
      const layoutStr = ld.countMismatch
        ? `count ${ld.sourceCount}!=${ld.compiledCount}, box:${ld.boxDiffCount}, style:${ld.styleDiffCount}`
        : `box:${ld.boxDiffCount}, style:${ld.styleDiffCount}`;
      rows.push({
        caseName: c.name,
        width: String(width),
        status: r.passed ? 'PASS' : 'FAIL',
        mismatch: `${(r.mismatchRatio * 100).toFixed(3)}%`,
        heightDiff: `${r.heightDiffPx}px (${r.heightDiffPct.toFixed(2)}%)`,
        layout: layoutStr,
        result: r,
      });
    }
  }

  const colCase = Math.max(4, ...rows.map((r) => r.caseName.length));
  const colWidth = 5;
  const colStatus = 6;
  const colMismatch = Math.max(8, ...rows.map((r) => r.mismatch.length));
  const colHeight = Math.max(11, ...rows.map((r) => r.heightDiff.length));

  const header = [
    padRight('Case', colCase),
    padLeft('Width', colWidth),
    padRight('Status', colStatus),
    padLeft('Mismatch', colMismatch),
    padLeft('Height Diff', colHeight),
    'Layout Diff',
  ].join('  ');

  console.log(header);
  console.log('-'.repeat(Math.min(120, header.length + 20)));

  for (const r of rows) {
    console.log(
      [
        padRight(r.caseName, colCase),
        padLeft(r.width, colWidth),
        padRight(r.status, colStatus),
        padLeft(r.mismatch, colMismatch),
        padLeft(r.heightDiff, colHeight),
        r.layout,
      ].join('  ')
    );
  }

  const failedRows = rows.filter((r) => !r.result.passed || r.result.layoutDiff.offenders.length > 0);
  const failedWithDetails = failedRows.filter((r) => !r.result.passed);
  if (failedWithDetails.length > 0) {
    console.log('\nOffending layout elements (failed checks):');
    for (const r of failedWithDetails) {
      const ld = r.result.layoutDiff;
      console.log(`  [${r.caseName} @ ${r.width}px] mismatch=${r.mismatch}, heightDiff=${r.heightDiff}`);
      if (ld.countMismatch) {
        console.log(`    element count mismatch: source=${ld.sourceCount}, compiled=${ld.compiledCount}`);
      }
      if (ld.offenders.length === 0) {
        console.log('    (no tracked box/style diffs; pixel-only difference)');
      } else {
        for (const off of ld.offenders) {
          console.log(`    - ${off.description}`);
        }
        if (ld.totalOffenders > ld.offenders.length) {
          console.log(`    ... and ${ld.totalOffenders - ld.offenders.length} more offending elements`);
        }
      }
    }
  }

  const sec = (summary.totals.wallTimeMs / 1000).toFixed(2);
  console.log(
    `\nSummary: ${summary.totals.passedChecks}/${summary.totals.checks} checks passed across ${summary.totals.cases} case(s) in ${sec}s -> ${summary.passed ? 'PASS' : 'FAIL'}`
  );
  console.log(`Report:  ${path.join(summary.outDir, 'summary.json')}`);
}

async function runCompare(opts) {
  const startedAt = Date.now();
  const cases = discoverCases(opts.pairsDir, opts.only);
  if (cases.length === 0) {
    throw new Error(
      `No valid pairs (source.html + compiled.html) found in ${opts.pairsDir}` +
        (opts.only ? ` matching --only "${opts.only}"` : '')
    );
  }

  fs.mkdirSync(opts.outDir, { recursive: true });

  const executablePath = process.env.OHC_CHROMIUM || '/usr/bin/chromium';
  const browser = await chromium.launch({
    executablePath,
    headless: true,
  });

  const jobs = [];
  for (const c of cases) {
    for (const width of opts.widths) {
      jobs.push({ caseInfo: c, width });
    }
  }

  let jobResults;
  try {
    jobResults = await runPool(jobs, opts.concurrency, async ({ caseInfo, width }) => {
      const caseOutDir = path.join(opts.outDir, caseInfo.name);
      fs.mkdirSync(caseOutDir, { recursive: true });

      const sourceRender = await renderPage(browser, caseInfo.sourcePath, width, {
        javaScriptEnabled: true,
        offline: opts.offline,
      });
      const compiledRender = await renderPage(browser, caseInfo.compiledPath, width, {
        javaScriptEnabled: false,
        offline: opts.offline,
      });

      const srcDecoded = decodePng(sourceRender.pngBuffer);
      const cmpDecoded = decodePng(compiledRender.pngBuffer);
      const pixelDiff = diffImages(srcDecoded, cmpDecoded, CHANNEL_TOLERANCE);
      const diffPngBuffer = encodePng(pixelDiff.width, pixelDiff.height, pixelDiff.diffRgba);

      const sourceOutPath = path.join(caseOutDir, `${width}-source.png`);
      const compiledOutPath = path.join(caseOutDir, `${width}-compiled.png`);
      const diffOutPath = path.join(caseOutDir, `${width}-diff.png`);

      fs.writeFileSync(sourceOutPath, sourceRender.pngBuffer);
      fs.writeFileSync(compiledOutPath, compiledRender.pngBuffer);
      fs.writeFileSync(diffOutPath, diffPngBuffer);

      const heightDiffPx = Math.abs(compiledRender.pageHeight - sourceRender.pageHeight);
      const heightDiffPct =
        sourceRender.pageHeight > 0
          ? (heightDiffPx / sourceRender.pageHeight) * 100
          : compiledRender.pageHeight > 0
            ? 100
            : 0;

      const layoutDiff = diffLayout(sourceRender.elements, compiledRender.elements);
      const passed =
        pixelDiff.mismatchRatio <= opts.threshold && heightDiffPct <= HEIGHT_DIFF_THRESHOLD_PCT;

      return {
        caseName: caseInfo.name,
        width,
        result: {
          width,
          passed,
          mismatchRatio: Number(pixelDiff.mismatchRatio.toFixed(6)),
          mismatchedPixels: pixelDiff.mismatchedPixels,
          totalPixels: pixelDiff.totalPixels,
          sourceSize: {
            width: srcDecoded.width,
            height: srcDecoded.height,
            pageHeight: sourceRender.pageHeight,
            contentHeight: sourceRender.contentHeight,
            capped: sourceRender.capped,
          },
          compiledSize: {
            width: cmpDecoded.width,
            height: cmpDecoded.height,
            pageHeight: compiledRender.pageHeight,
            contentHeight: compiledRender.contentHeight,
            capped: compiledRender.capped,
          },
          heightDiffPx,
          heightDiffPct: Number(heightDiffPct.toFixed(4)),
          layoutDiff,
          artifacts: {
            source: sourceOutPath,
            compiled: compiledOutPath,
            diff: diffOutPath,
          },
        },
      };
    });
  } finally {
    await browser.close();
  }

  const byCase = new Map();
  for (const c of cases) {
    byCase.set(c.name, { name: c.name, passed: true, widths: {} });
  }

  let passedChecks = 0;
  let failedChecks = 0;
  for (const jr of jobResults) {
    const entry = byCase.get(jr.caseName);
    entry.widths[String(jr.width)] = jr.result;
    if (jr.result.passed) {
      passedChecks++;
    } else {
      failedChecks++;
      entry.passed = false;
    }
  }

  const caseSummaries = cases.map((c) => byCase.get(c.name));
  const summary = {
    generatedAt: new Date().toISOString(),
    pairsDir: opts.pairsDir,
    outDir: opts.outDir,
    widths: opts.widths,
    threshold: opts.threshold,
    heightDiffThresholdPct: HEIGHT_DIFF_THRESHOLD_PCT,
    channelTolerance: CHANNEL_TOLERANCE,
    maxScreenshotHeight: MAX_SCREENSHOT_HEIGHT,
    offline: opts.offline,
    passed: failedChecks === 0,
    totals: {
      cases: caseSummaries.length,
      checks: jobResults.length,
      passedChecks,
      failedChecks,
      wallTimeMs: Date.now() - startedAt,
    },
    cases: caseSummaries,
  };

  fs.writeFileSync(path.join(opts.outDir, 'summary.json'), JSON.stringify(summary, null, 2) + '\n');
  return summary;
}

async function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`Error: ${err.message}`);
    printUsage();
    process.exit(2);
  }

  if (opts.help) {
    printUsage();
    process.exit(0);
  }

  if (!opts.pairsDir) {
    console.error('Error: --pairs <dir> is required.');
    printUsage();
    process.exit(2);
  }

  try {
    const summary = await runCompare(opts);
    printTable(summary);
    process.exit(summary.passed ? 0 : 1);
  } catch (err) {
    console.error(`Error: ${err.stack || err.message}`);
    process.exit(1);
  }
}

if (require.main === module) {
  main();
}

module.exports = {
  parseArgs,
  discoverCases,
  diffLayout,
  runCompare,
};
