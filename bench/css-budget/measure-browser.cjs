'use strict';

const fs = require('fs');
const http = require('http');
const path = require('path');
const zlib = require('zlib');

/**
 * Compute used/unused bytes from Chromium CSS coverage entries for a URL filter.
 *
 * @param {Array<{ url: string, text: string, ranges: Array<{ start: number, end: number }> }>} entries
 * @param {(url: string) => boolean} predicate
 * @returns {{ totalBytes: number, usedBytes: number, unusedBytes: number, unusedPct: number, matchedSheets: number }}
 */
function summarizeCoverage(entries, predicate) {
  let totalBytes = 0;
  let usedBytes = 0;
  let matchedSheets = 0;
  for (const entry of entries || []) {
    if (!entry || typeof entry.text !== 'string') continue;
    if (!predicate(entry.url || '')) continue;
    matchedSheets++;
    const textBytes = Buffer.byteLength(entry.text, 'utf8');
    totalBytes += textBytes;
    // Ranges in Playwright CSS coverage are character offsets; merge overlapping ranges safely
    const sorted = (entry.ranges || [])
      .filter((r) => r && r.end > r.start)
      .sort((a, b) => a.start - b.start);
    let curStart = -1;
    let curEnd = -1;
    for (const r of sorted) {
      if (r.start > curEnd) {
        if (curEnd > curStart) {
          usedBytes += Buffer.byteLength(entry.text.slice(curStart, curEnd), 'utf8');
        }
        curStart = r.start;
        curEnd = r.end;
      } else if (r.end > curEnd) {
        curEnd = r.end;
      }
    }
    if (curEnd > curStart) {
      usedBytes += Buffer.byteLength(entry.text.slice(curStart, curEnd), 'utf8');
    }
  }
  const clampedUsed = Math.min(usedBytes, totalBytes);
  const unusedBytes = Math.max(0, totalBytes - clampedUsed);
  const unusedPct = totalBytes > 0 ? (unusedBytes / totalBytes) * 100 : 0;
  return {
    totalBytes,
    usedBytes: clampedUsed,
    unusedBytes,
    unusedPct: Number(unusedPct.toFixed(2)),
    matchedSheets,
  };
}

/**
 * Compute percentile from a numeric array.
 *
 * @param {number[]} values
 * @param {number} p 0..1
 * @returns {number}
 */
function percentile(values, p) {
  if (!values.length) return 0;
  const sorted = values.slice().sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor((sorted.length - 1) * p)));
  return Number(sorted[idx].toFixed(2));
}

function mean(values) {
  if (!values.length) return 0;
  return Number((values.reduce((a, b) => a + b, 0) / values.length).toFixed(2));
}

/**
 * Start a local HTTP server serving a simulated Oxygen checkpoint so Chromium
 * fetches real `<link rel="stylesheet">` responses with gzip transfer encoding,
 * accurate render-blocking stylesheet counts, CSS coverage, and FCP.
 *
 * @param {{ simDir: string, checkpointN: number, hostResetCss: string }} opts
 * @returns {Promise<{ server: http.Server, baseUrl: string, close: () => Promise<void> }>}
 */
function readOptionalFile(filePath) {
  try {
    return fs.readFileSync(filePath, 'utf8');
  } catch {
    return '';
  }
}

function startSimulatedSiteServer({ simDir, checkpointN, hostResetCss }) {
  const cpDir = path.join(simDir, 'checkpoints', `N-${checkpointN}`);
  const bundlesDir = path.join(cpDir, 'bundles');
  const hasBundles = fs.existsSync(bundlesDir);
  const selectorsCss = readOptionalFile(path.join(cpDir, 'selectors.css'));
  const variablesCss = readOptionalFile(path.join(cpDir, 'variables.css'));
  const normalizeCss = hostResetCss || '';

  const selectorsGz = zlib.gzipSync(Buffer.from(selectorsCss, 'utf8'), { level: 6 });
  const variablesGz = zlib.gzipSync(Buffer.from(variablesCss, 'utf8'), { level: 6 });
  const normalizeGz = zlib.gzipSync(Buffer.from(normalizeCss, 'utf8'), { level: 6 });

  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
    const acceptGz = /\bgzip\b/i.test(String(req.headers['accept-encoding'] || ''));

    const sendCss = (raw, gzBuf) => {
      if (acceptGz) {
        res.writeHead(200, {
          'Content-Type': 'text/css; charset=utf-8',
          'Content-Encoding': 'gzip',
          'Cache-Control': 'no-store',
        });
        res.end(gzBuf);
      } else {
        res.writeHead(200, {
          'Content-Type': 'text/css; charset=utf-8',
          'Cache-Control': 'no-store',
        });
        res.end(raw);
      }
    };

    if (reqUrl.pathname === '/css/normalize.css') {
      return sendCss(normalizeCss, normalizeGz);
    }
    if (reqUrl.pathname === '/css/selectors.css') {
      return sendCss(selectorsCss, selectorsGz);
    }
    if (reqUrl.pathname === '/css/variables.css') {
      return sendCss(variablesCss, variablesGz);
    }
    const ohcBundleMatch = /^\/css\/ohc-post-([^/]+)\.css$/.exec(reqUrl.pathname);
    if (ohcBundleMatch && hasBundles) {
      const id = path.basename(decodeURIComponent(ohcBundleMatch[1]));
      const css = readOptionalFile(path.join(bundlesDir, `${id}.css`));
      return sendCss(css, zlib.gzipSync(Buffer.from(css, 'utf8'), { level: 6 }));
    }
    const postCssMatch = /^\/css\/post-([^/]+)\.css$/.exec(reqUrl.pathname);
    if (postCssMatch) {
      const id = path.basename(decodeURIComponent(postCssMatch[1]));
      const css = readOptionalFile(path.join(simDir, 'pages', id, 'post.css'));
      return sendCss(css, zlib.gzipSync(Buffer.from(css, 'utf8'), { level: 6 }));
    }

    const pageMatch = /^\/page\/([^/]+)$/.exec(reqUrl.pathname);
    if (pageMatch) {
      const id = path.basename(decodeURIComponent(pageMatch[1]));
      const bodyHtml = readOptionalFile(path.join(simDir, 'pages', id, 'body.html'));
      const postCssText = readOptionalFile(path.join(simDir, 'pages', id, 'post.css'));
      const hasPostCss = postCssText.length > 0;
      const links = [];
      if (normalizeCss.length > 0) {
        links.push('<link rel="stylesheet" href="/css/normalize.css">');
      }
      if (variablesCss.length > 0) {
        links.push('<link rel="stylesheet" href="/css/variables.css">');
      }
      if (hasBundles) {
        const bundleText = readOptionalFile(path.join(bundlesDir, `${id}.css`));
        if (bundleText.length > 0) {
          links.push(`<link rel="stylesheet" href="/css/ohc-post-${encodeURIComponent(id)}.css">`);
        }
      } else if (selectorsCss.length > 0) {
        links.push('<link rel="stylesheet" href="/css/selectors.css">');
      }
      if (hasPostCss) {
        links.push(`<link rel="stylesheet" href="/css/post-${encodeURIComponent(id)}.css">`);
      }
      const doc = [
        '<!doctype html>',
        '<html lang="en">',
        '<head>',
        '<meta charset="utf-8">',
        '<meta name="viewport" content="width=device-width, initial-scale=1">',
        ...links,
        '</head>',
        '<body class="oxygen">',
        `<main id="oxy-main">${bodyHtml}</main>`,
        '</body>',
        '</html>',
      ].join('\n');
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      res.end(doc);
      return;
    }

    res.writeHead(404);
    res.end('Not found');
  });

  return new Promise((resolve, reject) => {
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      const baseUrl = `http://127.0.0.1:${addr.port}`;
      resolve({
        server,
        baseUrl,
        close: () => new Promise((r) => server.close(() => r())),
      });
    });
  });
}

/**
 * Measure one URL in a fresh Playwright context with Chromium CSS coverage,
 * resource transfer sizes, render-blocking stylesheet count, and FCP.
 *
 * @param {import('playwright').Browser} browser
 * @param {string} url
 * @param {{
 *   viewport?: { width: number, height: number },
 *   offlineExternal?: boolean,
 *   ignoreHTTPSErrors?: boolean,
 *   networkProfile?: null | { downloadThroughput: number, uploadThroughput: number, latency: number },
 *   timeoutMs?: number
 * }} [opts]
 */
async function measureSingleUrl(browser, url, opts = {}) {
  const viewport = opts.viewport || { width: 1440, height: 900 };
  const timeoutMs = opts.timeoutMs || 25000;
  const ctx = await browser.newContext({
    viewport,
    ignoreHTTPSErrors: Boolean(opts.ignoreHTTPSErrors),
    javaScriptEnabled: true,
  });

  try {
    const page = await ctx.newPage();
    if (opts.offlineExternal) {
      const targetOrigin = new URL(url).origin;
      await page.route('**/*', (route) => {
        const reqUrl = route.request().url();
        if (reqUrl.startsWith(targetOrigin) || reqUrl.startsWith('data:') || reqUrl.startsWith('blob:')) {
          return route.continue();
        }
        return route.abort();
      });
    }

    let cdp = null;
    if (opts.networkProfile) {
      cdp = await ctx.newCDPSession(page);
      await cdp.send('Network.enable');
      await cdp.send('Network.emulateNetworkConditions', {
        offline: false,
        latency: opts.networkProfile.latency,
        downloadThroughput: opts.networkProfile.downloadThroughput,
        uploadThroughput: opts.networkProfile.uploadThroughput,
      });
    }

    await page.coverage.startCSSCoverage();
    await page.goto(url, { waitUntil: 'load', timeout: timeoutMs });
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))).catch(() => {});

    const perf = await page.evaluate(() => {
      const paints = performance.getEntriesByType('paint') || [];
      const fcpEntry = paints.find((e) => e.name === 'first-contentful-paint');
      const fpEntry = paints.find((e) => e.name === 'first-paint');
      const nav = performance.getEntriesByType('navigation')[0] || null;
      const resources = (performance.getEntriesByType('resource') || [])
        .filter((r) => r.initiatorType === 'link' || /\.css(\?|$)/i.test(r.name))
        .map((r) => ({
          name: r.name,
          transferSize: Number(r.transferSize || 0),
          encodedBodySize: Number(r.encodedBodySize || 0),
          decodedBodySize: Number(r.decodedBodySize || 0),
          duration: Number((r.duration || 0).toFixed(2)),
          renderBlockingStatus: r.renderBlockingStatus || null,
        }));
      const linkStylesheets = Array.from(document.querySelectorAll('link[rel="stylesheet"]')).map((el) => ({
        href: el.getAttribute('href') || '',
        media: el.getAttribute('media') || '',
        disabled: Boolean(el.disabled),
      }));
      const inlineStyleCount = document.querySelectorAll('style').length;
      const renderBlockingLinks = linkStylesheets.filter(
        (l) => !l.disabled && (!l.media || l.media === 'all' || l.media === 'screen')
      ).length;
      return {
        fcpMs: fcpEntry ? Number(fcpEntry.startTime.toFixed(2)) : null,
        fpMs: fpEntry ? Number(fpEntry.startTime.toFixed(2)) : null,
        domContentLoadedMs: nav ? Number((nav.domContentLoadedEventEnd || 0).toFixed(2)) : null,
        loadEventMs: nav ? Number((nav.loadEventEnd || 0).toFixed(2)) : null,
        renderBlockingLinks,
        inlineStyleCount,
        resources,
      };
    });

    const coverage = await page.coverage.stopCSSCoverage();

    const isImportedUrl = (u) =>
      /\/(selectors|variables|post-[^/]+|ohc-(?:post-[^/]+|posts-[^/]+|site))\.css(\?|$)/i.test(u);
    const isSelectorsUrl = (u) =>
      /\/(selectors|ohc-(?:post-[^/]+|posts-[^/]+|site))\.css(\?|$)/i.test(u);
    const isPostCssUrl = (u) => /\/post-[^/]+\.css(\?|$)/i.test(u);
    const isAnyStylesheet = (u) => Boolean(u);

    const covImported = summarizeCoverage(coverage, isImportedUrl);
    const covSelectors = summarizeCoverage(coverage, isSelectorsUrl);
    const covPost = summarizeCoverage(coverage, isPostCssUrl);
    const covAll = summarizeCoverage(coverage, isAnyStylesheet);

    // Count stylesheets flagged render-blocking by PerformanceResourceTiming or <link rel=stylesheet>
    const blockingFromPerf = perf.resources.filter((r) => r.renderBlockingStatus === 'blocking').length;
    const renderBlockingStylesheets = Math.max(perf.renderBlockingLinks, blockingFromPerf);

    const importedResources = perf.resources.filter((r) => isImportedUrl(r.name));
    const importedTransferBytes = importedResources.reduce((acc, r) => acc + (r.encodedBodySize || r.transferSize), 0);
    const importedDecodedBytes = importedResources.reduce((acc, r) => acc + r.decodedBodySize, 0);
    const allCssTransferBytes = perf.resources.reduce((acc, r) => acc + (r.encodedBodySize || r.transferSize), 0);

    return {
      url,
      fcpMs: perf.fcpMs,
      fpMs: perf.fpMs,
      domContentLoadedMs: perf.domContentLoadedMs,
      loadEventMs: perf.loadEventMs,
      renderBlockingStylesheets,
      inlineStyleCount: perf.inlineStyleCount,
      importedTransferBytes,
      importedDecodedBytes,
      allCssTransferBytes,
      coverage: {
        imported: covImported,
        selectors: covSelectors,
        post: covPost,
        all: covAll,
      },
      resources: perf.resources,
    };
  } finally {
    await ctx.close();
  }
}

/**
 * Pick a deterministic stratified sample of pages from 0..checkpointN-1
 * covering fixtures, holdouts, and synthetic archetypes evenly.
 *
 * @param {Array<{ id: string, group?: string, archetype?: string }>} pages
 * @param {number} maxSample
 * @returns {Array<{ id: string, group?: string, archetype?: string }>}
 */
function selectStratifiedSample(pages, maxSample) {
  if (!maxSample || maxSample >= pages.length) {
    return pages.slice();
  }
  const picked = [];
  const step = pages.length / maxSample;
  for (let i = 0; i < maxSample; i++) {
    picked.push(pages[Math.min(pages.length - 1, Math.floor(i * step))]);
  }
  return picked;
}

/**
 * Measure a simulated checkpoint across sampled pages in Chromium.
 *
 * @param {import('playwright').Browser} browser
 * @param {{
 *   simDir: string,
 *   checkpointN: number,
 *   pages: Array<{ id: string, sourceCssBytes?: number }>,
 *   hostResetCss: string,
 *   sampleSize?: number,
 *   measure4gFcp?: boolean
 * }} opts
 */
async function measureSimulatedCheckpoint(browser, opts) {
  const { simDir, checkpointN, pages, hostResetCss } = opts;
  const eligible = pages.slice(0, checkpointN);
  const sample = selectStratifiedSample(eligible, opts.sampleSize || 24);
  const srv = await startSimulatedSiteServer({ simDir, checkpointN, hostResetCss });

  // Fast 4G profile: 10 Mbps down, 1.5 Mbps up, 40ms RTT
  const fast4g = {
    downloadThroughput: (10 * 1024 * 1024) / 8,
    uploadThroughput: (1.5 * 1024 * 1024) / 8,
    latency: 40,
  };

  try {
    const perPage = [];
    for (const p of sample) {
      const url = `${srv.baseUrl}/page/${encodeURIComponent(p.id)}`;
      const m = await measureSingleUrl(browser, url, { offlineExternal: true });
      perPage.push({
        id: p.id,
        sourceCssBytes: p.sourceCssBytes || 0,
        ...m,
      });
    }

    let fcp4gSamples = [];
    if (opts.measure4gFcp) {
      const fcpSample = selectStratifiedSample(sample, Math.min(5, sample.length));
      for (const p of fcpSample) {
        const url = `${srv.baseUrl}/page/${encodeURIComponent(p.id)}`;
        const m4g = await measureSingleUrl(browser, url, {
          offlineExternal: true,
          networkProfile: fast4g,
        });
        if (typeof m4g.fcpMs === 'number') {
          fcp4gSamples.push(m4g.fcpMs);
        }
      }
    }

    const unusedImported = perPage.map((x) => x.coverage.imported.unusedPct);
    const unusedSelectors = perPage.map((x) => x.coverage.selectors.unusedPct);
    const unusedAll = perPage.map((x) => x.coverage.all.unusedPct);
    const usedImportedBytes = perPage.map((x) => x.coverage.imported.usedBytes);
    const totalImportedBytes = perPage.map((x) => x.coverage.imported.totalBytes);
    const transferImportedBytes = perPage.map((x) => x.importedTransferBytes);
    const blockingCounts = perPage.map((x) => x.renderBlockingStylesheets);
    const fcpLocal = perPage.map((x) => x.fcpMs).filter((v) => typeof v === 'number');

    return {
      checkpointN,
      sampledPages: perPage.length,
      importedCssUnusedPctMean: mean(unusedImported),
      importedCssUnusedPctMedian: percentile(unusedImported, 0.5),
      importedCssUnusedPctP95: percentile(unusedImported, 0.95),
      selectorsCssUnusedPctMean: mean(unusedSelectors),
      allCssUnusedPctMean: mean(unusedAll),
      importedCssUsedBytesMean: mean(usedImportedBytes),
      importedCssDecodedBytesMean: mean(totalImportedBytes),
      importedCssTransferGzipBytesMean: mean(transferImportedBytes),
      renderBlockingStylesheetsMean: mean(blockingCounts),
      renderBlockingStylesheetsMax: blockingCounts.length ? Math.max(...blockingCounts) : 0,
      fcpLocalMedianMs: percentile(fcpLocal, 0.5),
      fcpLocalP95Ms: percentile(fcpLocal, 0.95),
      fcpFast4gMedianMs: fcp4gSamples.length ? percentile(fcp4gSamples, 0.5) : null,
      perPage,
    };
  } finally {
    await srv.close();
  }
}

module.exports = {
  summarizeCoverage,
  startSimulatedSiteServer,
  measureSingleUrl,
  selectStratifiedSample,
  measureSimulatedCheckpoint,
};
