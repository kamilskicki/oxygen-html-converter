#!/usr/bin/env node
'use strict';

/**
 * Live Oxygen 6.2.3 calibration & 58+ page CSS budget run on oxytest.lab.
 *
 * IMPORTANT: Caller must hold the /root/ohc-live.lock mutex and have backed up
 * Oxygen's selector/variable stores + ohc_selector_registry before running this
 * script (see BRIEF-COMMON.md).
 *
 * Titles every created page `zz-converter-test-d-<idx>-<id>` so cleanup is exact
 * and never collides with other workers or benchmark evidence pages.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { chromium } = require('playwright');

const { loadBaseCorpus } = require('./corpus.cjs');
const { compileCorpus, getGitInfo } = require('./run.cjs');
const { measureSingleUrl, selectStratifiedSample } = require('./measure-browser.cjs');
const { fmtBytes, fmtPct, fmtRatio } = require('./scoreboard.cjs');

const REPO_ROOT = path.resolve(__dirname, '..', '..');
const IMPORT_SRC_DIR = path.join(REPO_ROOT, 'src', 'Import');
const REMOTE_PHP_DIR = path.join(REPO_ROOT, 'tests', 'live', 'remote');

function shellQuote(s) {
  return `'${String(s).replace(/'/g, `'\\''`)}'`;
}

function execOrThrow(cmd, args, timeoutMs = 180000) {
  const res = spawnSync(cmd, args, {
    encoding: 'utf8',
    maxBuffer: 25 * 1024 * 1024,
    timeout: timeoutMs,
  });
  if (res.error) throw res.error;
  if (res.status !== 0) {
    throw new Error(`${cmd} exited ${res.status}: ${(res.stderr || res.stdout || '').trim()}`);
  }
  return res.stdout || '';
}

function parseJsonLine(stdout, ctx) {
  const lines = String(stdout || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i--) {
    if (lines[i].startsWith('{') && lines[i].endsWith('}')) {
      try {
        return JSON.parse(lines[i]);
      } catch {
        // continue
      }
    }
  }
  throw new Error(`No JSON object found in output for ${ctx}: ${lines.slice(-3).join(' | ')}`);
}

function splitDialectHtml(dialectHtml) {
  const m = String(dialectHtml || '').match(/^\s*<style[^>]*>([\s\S]*?)<\/style>\s*/i);
  if (!m) return { css: '', html: String(dialectHtml || '').trim() };
  return {
    css: m[1].trim(),
    html: String(dialectHtml || '').slice(m[0].length).trim(),
  };
}

function runWpEvalFile(host, wpRoot, remotePhpFile, wpArgs = []) {
  const argStr = wpArgs.map(shellQuote).join(' ');
  const wpCmd = `runuser -u www-data -- wp --path=${shellQuote(wpRoot)} --user=1 --skip-plugins=oxygen-html-converter eval-file ${shellQuote(remotePhpFile)}${argStr ? ' ' + argStr : ''}`;
  return execOrThrow('ssh', [host, wpCmd], 240000);
}

async function main() {
  const argv = process.argv.slice(2);
  const opts = {
    host: 'oxytest.lab',
    baseUrl: 'https://oxytest.lab',
    wpRoot: '/var/www/wordpress',
    titlePrefix: 'zz-converter-test-d-',
    selectorPrefix: 'ohc-',
    cacheDir: null,
    outJson: null,
    sampleBrowser: 20,
    keep: false,
    offlineReportJson: null,
  };

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--host' && argv[i + 1]) opts.host = argv[++i];
    else if (a === '--base-url' && argv[i + 1]) opts.baseUrl = argv[++i].replace(/\/+$/, '');
    else if (a === '--wp-root' && argv[i + 1]) opts.wpRoot = argv[++i];
    else if (a === '--cache-dir' && argv[i + 1]) opts.cacheDir = path.resolve(argv[++i]);
    else if (a === '--out' && argv[i + 1]) opts.outJson = path.resolve(argv[++i]);
    else if (a === '--sample-browser' && argv[i + 1]) opts.sampleBrowser = parseInt(argv[++i], 10);
    else if (a === '--offline-report' && argv[i + 1]) opts.offlineReportJson = path.resolve(argv[++i]);
    else if (a === '--keep') opts.keep = true;
  }

  const git = getGitInfo(REPO_ROOT);
  const corpus = loadBaseCorpus(REPO_ROOT, { includeFixtures: true, includeBench: true, offlineOnly: false });
  console.log(`[live-calibrate] Loaded ${corpus.length} base pages (42 fixtures + 16 bench holdouts).`);

  // Sync PHP import bridge & remote helper scripts to /tmp/ohc-import and /tmp/ohc-live
  execOrThrow('rsync', ['-az', '--delete', `${IMPORT_SRC_DIR}/`, `${opts.host}:/tmp/ohc-import/`]);
  execOrThrow('rsync', ['-az', '--delete', `${path.join(REPO_ROOT, 'src', 'Css')}/`, `${opts.host}:/tmp/ohc-css/`]);
  execOrThrow('rsync', ['-az', '--delete', `${REMOTE_PHP_DIR}/`, `${opts.host}:/tmp/ohc-live/`]);
  execOrThrow('ssh', [opts.host, 'mkdir -p /tmp/ohc-live/payloads && chmod -R a+rX /tmp/ohc-import /tmp/ohc-css /tmp/ohc-live']);

  // Measure baseline selectors.css before importing
  const baselineInfo = parseJsonLine(
    execOrThrow('ssh', [
      opts.host,
      `runuser -u www-data -- wp --path=${shellQuote(opts.wpRoot)} --user=1 eval '
        $u = wp_upload_dir();
        $f = rtrim($u["basedir"], "/") . "/oxygen/css/selectors.css";
        $s = \\Breakdance\\BreakdanceOxygen\\Selectors\\getOxySelectors();
        echo json_encode(["selectorsCssBytes" => is_file($f) ? filesize($f) : 0, "selectorCount" => is_array($s) ? count($s) : 0]) . "\\n";
      '`,
    ]),
    'baseline'
  );
  console.log(`[live-calibrate] Live baseline before imports: selectors.css=${baselineInfo.selectorsCssBytes} B, selectors=${baselineInfo.selectorCount}`);

  const workDir = opts.cacheDir || fs.mkdtempSync(path.join(os.tmpdir(), 'ohc-live-cal-'));
  const pairsDir = path.join(workDir, 'pairs');
  const browser = await chromium.launch({
    executablePath: process.env.OHC_CHROMIUM || '/usr/bin/chromium',
    headless: true,
  });

  const imported = [];
  const checkpoints = [10, 42, 50, corpus.length];
  const liveCheckpoints = {};

  try {
    // Step 1: Compile all 58 pages (reusing cache if provided)
    const compiled = await compileCorpus(browser, corpus, {
      repo: REPO_ROOT,
      pairsDir,
      offline: false,
      concurrency: 4,
      commit: git.commit,
    });
    const okPages = compiled.pages.filter((p) => p && p.ok);
    console.log(`[live-calibrate] Compiled ${okPages.length}/${corpus.length} pages.`);

    // Step 2: Import all 58 pages sequentially onto real Oxygen 6.2.3
    const tImportStart = Date.now();
    for (let i = 0; i < okPages.length; i++) {
      const p = okPages[i];
      const dialectHtml = fs.readFileSync(p.dialectHtmlPath, 'utf8');
      const leftoverCss = fs.existsSync(p.leftoverCssPath) ? fs.readFileSync(p.leftoverCssPath, 'utf8') : '';
      const report = fs.existsSync(p.reportPath) ? JSON.parse(fs.readFileSync(p.reportPath, 'utf8')) : {};
      const { css, html } = splitDialectHtml(dialectHtml);

      const payloadObj = {
        title: `${opts.titlePrefix}${String(i + 1).padStart(2, '0')}-${p.id}`,
        prefix: opts.selectorPrefix,
        html,
        css,
        leftoverCss,
        report,
      };
      const localPayload = path.join(workDir, `payload-${i + 1}.json`);
      const remotePayload = `/tmp/ohc-live/payloads/payload-${i + 1}.json`;
      fs.writeFileSync(localPayload, JSON.stringify(payloadObj), 'utf8');
      execOrThrow('scp', ['-q', localPayload, `${opts.host}:${remotePayload}`]);

      const t0 = Date.now();
      const rawOut = runWpEvalFile(opts.host, opts.wpRoot, '/tmp/ohc-live/import-case.php', [remotePayload]);
      const res = parseJsonLine(rawOut, `import ${p.id}`);
      const elapsedMs = Date.now() - t0;

      const deltaSelectors =
        res.cssFiles && typeof res.cssFiles.selectorsCssBytes === 'number'
          ? res.cssFiles.selectorsCssBytes - baselineInfo.selectorsCssBytes
          : null;

      imported.push({
        pageNum: i + 1,
        id: p.id,
        group: p.group,
        ok: Boolean(res.ok),
        postId: res.result?.postId || null,
        permalink: res.permalink || '',
        elapsedMs,
        sourceCssBytes: p.sourceCssBytes,
        compilerCssBytes: p.compilerCssBytes,
        postCssBytes: res.cssFiles?.postCssBytes ?? 0,
        postDefaultsCssBytes: res.cssFiles?.postDefaultsCssBytes ?? 0,
        selectorsCssBytesTotal: res.cssFiles?.selectorsCssBytes ?? null,
        selectorsCssBytesDelta: deltaSelectors,
        error: res.ok ? null : (res.result?.error || res.publishError || 'unknown'),
      });

      const status = res.ok ? 'OK  ' : 'FAIL';
      console.log(
        `  [${i + 1}/${okPages.length}] ${status} ${p.id} (post=${res.result?.postId}, ${elapsedMs}ms, post.css=${res.cssFiles?.postCssBytes ?? 0}B, selectors.css=${fmtBytes(deltaSelectors)})`
      );

      if (checkpoints.includes(i + 1)) {
        // Record selector store count at checkpoint
        const storeSnap = parseJsonLine(
          execOrThrow('ssh', [
            opts.host,
            `runuser -u www-data -- wp --path=${shellQuote(opts.wpRoot)} --user=1 eval '
              $u = wp_upload_dir();
              $f = rtrim($u["basedir"], "/") . "/oxygen/css/selectors.css";
              $v = rtrim($u["basedir"], "/") . "/oxygen/css/variables.css";
              $s = \\Breakdance\\BreakdanceOxygen\\Selectors\\getOxySelectors();
              $raw = is_file($f) ? file_get_contents($f) : "";
              $gz = $raw !== "" ? strlen(gzencode($raw, 6)) : 0;
              echo json_encode([
                "selectorsCssBytes" => strlen($raw),
                "selectorsCssGzipBytes" => $gz,
                "variablesCssBytes" => is_file($v) ? filesize($v) : 0,
                "selectorCount" => is_array($s) ? count($s) : 0
              ]) . "\\n";
            '`,
          ]),
          `checkpoint ${i + 1}`
        );
        const importedSoFar = imported.filter((x) => x.ok);
        const postMean =
          importedSoFar.reduce((acc, x) => acc + (x.postCssBytes || 0), 0) /
          Math.max(1, importedSoFar.length);
        liveCheckpoints[String(i + 1)] = {
          pageCount: i + 1,
          importedOk: importedSoFar.length,
          selectorsCssBytes: storeSnap.selectorsCssBytes - baselineInfo.selectorsCssBytes,
          selectorsCssBytesTotal: storeSnap.selectorsCssBytes,
          selectorsCssGzipBytes: storeSnap.selectorsCssGzipBytes,
          variablesCssBytes: storeSnap.variablesCssBytes,
          globalSelectors: storeSnap.selectorCount - baselineInfo.selectorCount,
          postCssMeanBytes: Number(postMean.toFixed(1)),
          totalCssPerViewMeanBytes: Number(
            (storeSnap.selectorsCssBytes - baselineInfo.selectorsCssBytes + storeSnap.variablesCssBytes + postMean).toFixed(1)
          ),
        };
      }
    }
    const importTotalMs = Date.now() - tImportStart;

    // Step 3: Measure real live Chromium CSS coverage, render-blocking stylesheets & FCP on published URLs
    const liveOk = imported.filter((x) => x.ok && x.permalink);
    const sample = selectStratifiedSample(liveOk, opts.sampleBrowser);
    console.log(`[live-calibrate] Measuring live Chromium coverage + FCP on ${sample.length} published pages...`);
    const browserSamples = [];
    for (const item of sample) {
      try {
        const m = await measureSingleUrl(browser, item.permalink, {
          ignoreHTTPSErrors: true,
          offlineExternal: false,
          timeoutMs: 30000,
        });
        browserSamples.push({
          id: item.id,
          postId: item.postId,
          permalink: item.permalink,
          sourceCssBytes: item.sourceCssBytes,
          fcpMs: m.fcpMs,
          renderBlockingStylesheets: m.renderBlockingStylesheets,
          importedTransferBytes: m.importedTransferBytes,
          importedDecodedBytes: m.importedDecodedBytes,
          unusedImportedPct: m.coverage.imported.unusedPct,
          unusedSelectorsPct: m.coverage.selectors.unusedPct,
          unusedAllPct: m.coverage.all.unusedPct,
          usedImportedBytes: m.coverage.imported.usedBytes,
          totalImportedBytes: m.coverage.imported.totalBytes,
        });
      } catch (err) {
        console.error(`  [browser] Failed measuring ${item.id}: ${err.message}`);
      }
    }

    const avg = (arr) => (arr.length ? Number((arr.reduce((a, b) => a + b, 0) / arr.length).toFixed(2)) : 0);
    const med = (arr) => {
      if (!arr.length) return 0;
      const s = arr.slice().sort((a, b) => a - b);
      return Number(s[Math.floor(s.length / 2)].toFixed(2));
    };

    const liveBrowserSummary = {
      sampledPages: browserSamples.length,
      importedCssUnusedPctMean: avg(browserSamples.map((x) => x.unusedImportedPct)),
      selectorsCssUnusedPctMean: avg(browserSamples.map((x) => x.unusedSelectorsPct)),
      allCssUnusedPctMean: avg(browserSamples.map((x) => x.unusedAllPct)),
      importedCssUsedBytesMean: avg(browserSamples.map((x) => x.usedImportedBytes)),
      importedCssDecodedBytesMean: avg(browserSamples.map((x) => x.totalImportedBytes)),
      importedCssTransferGzipBytesMean: avg(browserSamples.map((x) => x.importedTransferBytes)),
      renderBlockingStylesheetsMean: avg(browserSamples.map((x) => x.renderBlockingStylesheets)),
      fcpMedianMs: med(browserSamples.map((x) => x.fcpMs).filter((v) => typeof v === 'number')),
    };

    // Optional direct comparison against offline simulation report at N=58
    let calibration = null;
    if (opts.offlineReportJson && fs.existsSync(opts.offlineReportJson)) {
      const offRep = JSON.parse(fs.readFileSync(opts.offlineReportJson, 'utf8'));
      const lastN = String(okPages.length);
      const offCp = offRep.checkpoints?.[lastN];
      const liveCp = liveCheckpoints[lastN];
      if (offCp && liveCp) {
        calibration = {
          offlinePages: offCp.pageCount,
          livePages: liveCp.importedOk,
          offlineSelectorsCssBytes: offCp.selectorsCssBytes,
          liveSelectorsCssBytes: liveCp.selectorsCssBytes,
          oxygenExpansionFactor: Number((liveCp.selectorsCssBytes / Math.max(1, offCp.selectorsCssBytes)).toFixed(4)),
          offlinePostCssMeanBytes: offCp.postCssMeanBytes,
          livePostCssMeanBytes: liveCp.postCssMeanBytes,
          offlineGlobalSelectors: offCp.totalGlobalSelectors,
          liveGlobalSelectors: liveCp.globalSelectors,
          offlineUnusedPct: offCp.browser?.importedCssUnusedPctMean ?? null,
          liveUnusedPct: liveBrowserSummary.importedCssUnusedPctMean,
          offlineRenderBlocking: offCp.browser?.renderBlockingStylesheetsMean ?? null,
          liveRenderBlocking: liveBrowserSummary.renderBlockingStylesheetsMean,
          offlineFcpMs: offCp.browser?.fcpLocalMedianMs ?? null,
          liveFcpMs: liveBrowserSummary.fcpMedianMs,
        };
        console.log(
          `[live-calibrate] Calibration N=${lastN}: offline=${fmtBytes(offCp.selectorsCssBytes)} vs live=${fmtBytes(liveCp.selectorsCssBytes)} => expansion=${fmtRatio(calibration.oxygenExpansionFactor)}, live unused=${fmtPct(liveBrowserSummary.importedCssUnusedPctMean)}`
        );
      }
    }

    const result = {
      generatedAt: new Date().toISOString(),
      host: opts.host,
      commit: git.commit,
      branch: git.branch,
      baseline: baselineInfo,
      pagesAttempted: okPages.length,
      pagesImportedOk: liveOk.length,
      importTotalMs,
      checkpoints: liveCheckpoints,
      browser: liveBrowserSummary,
      browserSamples,
      calibration,
      pages: imported,
    };

    if (opts.outJson) {
      fs.mkdirSync(path.dirname(opts.outJson), { recursive: true });
      fs.writeFileSync(opts.outJson, JSON.stringify(result, null, 2) + '\n', 'utf8');
      console.log(`[live-calibrate] Wrote live calibration report: ${opts.outJson}`);
    } else {
      console.log(JSON.stringify(result, null, 2));
    }
  } finally {
    await browser.close();
    if (!opts.keep) {
      console.log(`[live-calibrate] Cleaning up ${opts.titlePrefix}* pages on ${opts.host}...`);
      try {
        const cleanOut = runWpEvalFile(opts.host, opts.wpRoot, '/tmp/ohc-live/cleanup.php', [
          opts.titlePrefix,
          opts.selectorPrefix,
        ]);
        const cleanRes = parseJsonLine(cleanOut, 'cleanup');
        console.log(
          `[live-calibrate] Cleanup complete: deleted ${cleanRes.cleanedCount} posts, removed ${cleanRes.forceRemovedSelectors} selectors, remaining=${cleanRes.remainingSelectorsCount}.`
        );
      } catch (err) {
        console.error(`[live-calibrate] Cleanup error: ${err.message}`);
      }
    }
    if (!opts.cacheDir) {
      fs.rmSync(workDir, { recursive: true, force: true });
    }
  }
}

main().catch((err) => {
  console.error(err && err.stack ? err.stack : err);
  process.exit(1);
});
