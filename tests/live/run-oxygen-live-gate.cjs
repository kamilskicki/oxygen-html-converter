#!/usr/bin/env node
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { chromium } = require('playwright');
const { runCompare } = require('../visual/compare.cjs');
const { compareLiveComputedStyles } = require('./live-computed-diff.cjs');

const REPO_ROOT = path.resolve(__dirname, '..', '..');
const IMPORT_SRC_DIR = path.join(REPO_ROOT, 'src', 'Import');
const CSS_SRC_DIR = path.join(REPO_ROOT, 'src', 'Css');
const REMOTE_PHP_DIR = path.join(__dirname, 'remote');
const DEFAULT_WIDTHS = [1440, 1100, 900, 600, 390];
const DEFAULT_THRESHOLD = 0.02;
const DEFAULT_HEIGHT_THRESHOLD_PCT = 2.0;
const BENIGN_VENDOR_WARNING_PATTERNS = [
  /^Converted <button> to a TextLink without a href\.?$/i,
];

function isBenignVendorWarning(w) {
  const s = String(w || '').trim();
  return BENIGN_VENDOR_WARNING_PATTERNS.some((re) => re.test(s));
}

function printUsage() {
  console.log(
    [
      'Usage:',
      '  node tests/live/run-oxygen-live-gate.cjs --pairs <dir> [options]',
      '',
      'Options:',
      '  --pairs <dir>         Batch pairs directory (containing <case>/dialect.html, source.html, etc.)',
      '  --host <alias>        SSH host alias (default: oxytest.lab)',
      '  --base-url <url>      Base URL of live WordPress site (default: https://oxytest.lab)',
      '  --wp-root <path>      WordPress root path on host (default: /var/www/wordpress)',
      '  --only <substr>       Run only cases whose name contains substr',
      '  --title-prefix <str>  Title prefix for created pages (must start with zz-converter-test-)',
      '  --widths <list>       Comma-separated widths (default: 1440,1100,900,600,390)',
      '  --out <dir>           Output directory (default: .overhaul/live-gate)',
      '  --keep                Keep test posts on site after run (skip cleanup)',
      '  --cleanup-only        Only run cleanup of zz-converter-test-* posts and exit',
      '  --with-builder        Run builder smoke & undo even when --only is set',
      '  --skip-builder        Skip builder smoke & undo checks (fast iteration)',
      '  -h, --help            Show help',
    ].join('\n')
  );
}

function parseArgs(argv) {
  const opts = {
    pairsDir: null,
    host: 'oxytest.lab',
    baseUrl: 'https://oxytest.lab',
    wpRoot: '/var/www/wordpress',
    only: null,
    titlePrefix: 'zz-converter-test-',
    widths: DEFAULT_WIDTHS.slice(),
    outDir: path.join(REPO_ROOT, '.overhaul', 'live-gate'),
    keep: false,
    cleanupOnly: false,
    withBuilder: false,
    skipBuilder: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') {
      opts.help = true;
      continue;
    }
    if (arg === '--keep') {
      opts.keep = true;
      continue;
    }
    if (arg === '--cleanup-only') {
      opts.cleanupOnly = true;
      continue;
    }
    if (arg === '--with-builder') {
      opts.withBuilder = true;
      continue;
    }
    if (arg === '--skip-builder') {
      opts.skipBuilder = true;
      continue;
    }

    let key = arg;
    let val = null;
    const eqIdx = arg.indexOf('=');
    if (eqIdx !== -1 && arg.startsWith('--')) {
      key = arg.slice(0, eqIdx);
      val = arg.slice(eqIdx + 1);
    } else if (arg.startsWith('--')) {
      if (i + 1 >= argv.length) throw new Error(`Missing value for ${arg}`);
      val = argv[++i];
    } else {
      throw new Error(`Unexpected positional argument: ${arg}`);
    }

    switch (key) {
      case '--pairs':
        opts.pairsDir = path.resolve(val);
        break;
      case '--host':
        opts.host = val;
        break;
      case '--base-url':
        opts.baseUrl = val.replace(/\/+$/, '');
        break;
      case '--wp-root':
        opts.wpRoot = val;
        break;
      case '--only':
        opts.only = val;
        break;
      case '--title-prefix':
        if (!val.startsWith('zz-converter-test-')) {
          throw new Error(`--title-prefix must start with zz-converter-test- (got: ${val})`);
        }
        opts.titlePrefix = val;
        break;
      case '--widths': {
        const parsed = val
          .split(',')
          .map((s) => Number.parseInt(s.trim(), 10))
          .filter((n) => Number.isFinite(n) && n > 0);
        if (parsed.length === 0) throw new Error(`Invalid --widths: ${val}`);
        opts.widths = parsed;
        break;
      }
      case '--out':
        opts.outDir = path.resolve(val);
        break;
      default:
        throw new Error(`Unknown option: ${key}`);
    }
  }
  return opts;
}

function shellQuote(s) {
  return `'${String(s).replace(/'/g, `'\\''`)}'`;
}

function redactSecret(text, secret) {
  let out = String(text || '');
  if (secret) {
    out = out.split(secret).join('[REDACTED_LOGIN_URL]');
  }
  out = out.replace(/(https?:\/\/[^\s'"]*(?:oxytest|login|token|key|nonce)[^\s'"]*)/gi, '[REDACTED_URL]');
  return out;
}

function execOrThrow(cmd, args, { secret = null, timeoutMs = 120000 } = {}) {
  const res = spawnSync(cmd, args, {
    encoding: 'utf8',
    maxBuffer: 25 * 1024 * 1024,
    timeout: timeoutMs,
  });
  if (res.error) {
    throw new Error(`${cmd} failed: ${redactSecret(res.error.message, secret)}`);
  }
  if (res.status !== 0) {
    const detail = redactSecret((res.stderr || res.stdout || '').trim(), secret);
    throw new Error(`${cmd} exited ${res.status}: ${detail}`);
  }
  return res.stdout || '';
}

function runWpEvalFile(opts, remotePhpFile, wpArgs = []) {
  const argStr = wpArgs.map(shellQuote).join(' ');
  const wpCmd = `runuser -u www-data -- wp --path=${shellQuote(opts.wpRoot)} --user=1 --skip-plugins=oxygen-html-converter eval-file ${shellQuote(remotePhpFile)}${argStr ? ' ' + argStr : ''}`;
  return execOrThrow('ssh', [opts.host, wpCmd], { timeoutMs: 180000 });
}

function parseJsonLine(stdout, context) {
  const lines = String(stdout || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i--) {
    if (lines[i].startsWith('{') && lines[i].endsWith('}')) {
      try {
        return JSON.parse(lines[i]);
      } catch {
        // continue searching upwards
      }
    }
  }
  throw new Error(`No JSON object found in output for ${context}: ${lines.slice(-3).join(' | ')}`);
}

function syncRemoteFiles(opts) {
  execOrThrow('rsync', ['-az', '--delete', `${IMPORT_SRC_DIR}/`, `${opts.host}:/tmp/ohc-import/`]);
  if (fs.existsSync(CSS_SRC_DIR)) {
    execOrThrow('rsync', ['-az', '--delete', `${CSS_SRC_DIR}/`, `${opts.host}:/tmp/ohc-css/`]);
  }
  execOrThrow('rsync', ['-az', '--delete', `${REMOTE_PHP_DIR}/`, `${opts.host}:/tmp/ohc-live/`]);
  execOrThrow('ssh', [opts.host, 'mkdir -p /tmp/ohc-live/payloads /tmp/ohc-css && chmod -R a+rX /tmp/ohc-import /tmp/ohc-css /tmp/ohc-live']);
}

function splitDialectHtml(dialectHtml) {
  const match = dialectHtml.match(/^\s*<style[^>]*>([\s\S]*?)<\/style>\s*/i);
  if (!match) {
    return { css: '', html: dialectHtml.trim() };
  }
  return {
    css: match[1].trim(),
    html: dialectHtml.slice(match[0].length).trim(),
  };
}

function discoverPairCases(pairsDir, only) {
  if (!fs.existsSync(pairsDir) || !fs.statSync(pairsDir).isDirectory()) {
    throw new Error(`--pairs directory does not exist: ${pairsDir}`);
  }
  const cases = [];
  for (const entry of fs.readdirSync(pairsDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const caseDir = path.join(pairsDir, entry.name);
    const dialectPath = path.join(caseDir, 'dialect.html');
    const sourcePath = path.join(caseDir, 'source.html');
    if (!fs.existsSync(dialectPath) || !fs.existsSync(sourcePath)) continue;
    if (only && !entry.name.toLowerCase().includes(only.toLowerCase())) continue;

    const dialectHtml = fs.readFileSync(dialectPath, 'utf8');
    const sourceHtml = fs.readFileSync(sourcePath, 'utf8');
    const leftoverPath = path.join(caseDir, 'leftover.css');
    const reportPath = path.join(caseDir, 'report.json');
    const leftoverCss = fs.existsSync(leftoverPath) ? fs.readFileSync(leftoverPath, 'utf8') : '';
    let report = {};
    if (fs.existsSync(reportPath)) {
      try {
        report = JSON.parse(fs.readFileSync(reportPath, 'utf8'));
      } catch {
        report = {};
      }
    }
    const { css, html } = splitDialectHtml(dialectHtml);
    cases.push({
      name: entry.name,
      caseDir,
      sourcePath,
      dialectBytes: Buffer.byteLength(dialectHtml, 'utf8'),
      isTailwind: /tailwindcss\.com|tailwind/i.test(sourceHtml),
      css,
      html,
      leftoverCss,
      report,
    });
  }
  cases.sort((a, b) => a.name.localeCompare(b.name));
  return cases;
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isIgnorableConsoleError(msg) {
  const s = String(msg || '');
  return /favicon\.ico/i.test(s) || (/404/i.test(s) && /favicon/i.test(s));
}

async function runPool(items, concurrency, worker) {
  const results = new Array(items.length);
  let nextIdx = 0;
  async function loop() {
    while (true) {
      const idx = nextIdx++;
      if (idx >= items.length) return;
      results[idx] = await worker(items[idx], idx);
    }
  }
  const runners = [];
  for (let i = 0; i < Math.min(concurrency, items.length); i++) runners.push(loop());
  await Promise.all(runners);
  return results;
}

function importAllCases(opts, cases) {
  const localPayloadsDir = path.join(opts.outDir, 'payloads');
  fs.mkdirSync(localPayloadsDir, { recursive: true });

  for (const c of cases) {
    const payload = {
      title: `${opts.titlePrefix}${c.name}`,
      html: c.html,
      css: c.css,
      leftoverCss: c.leftoverCss,
      report: c.report,
    };
    fs.writeFileSync(path.join(localPayloadsDir, `${c.name}.json`), JSON.stringify(payload));
  }

  execOrThrow('rsync', ['-az', '--delete', `${localPayloadsDir}/`, `${opts.host}:/tmp/ohc-live/payloads/`]);
  execOrThrow('ssh', [opts.host, 'chmod -R a+rX /tmp/ohc-live/payloads']);

  const records = [];
  for (const c of cases) {
    const t0 = Date.now();
    const remotePayload = `/tmp/ohc-live/payloads/${c.name}.json`;
    try {
      const stdout = runWpEvalFile(opts, '/tmp/ohc-live/import-case.php', [remotePayload]);
      const data = parseJsonLine(stdout, c.name);
      const res = data.result || {};
      const counts = res.counts || {};
      records.push({
        name: c.name,
        dialectBytes: c.dialectBytes,
        isTailwind: c.isTailwind,
        ok: Boolean(data.ok && res.success),
        wallMs: Date.now() - t0,
        durationMs: typeof res.durationMs === 'number' ? res.durationMs : 0,
        postId: res.postId || null,
        importId: res.importId || null,
        permalink: data.permalink || res.viewUrl || '',
        editUrl: res.editUrl || '',
        counts,
        createdSelectors: Number(counts.createdSelectors || 0),
        vendorWarnings: Array.isArray(res.vendorWarnings) ? res.vendorWarnings : [],
        sanitizerFindings: Array.isArray(res.sanitizerFindings) ? res.sanitizerFindings : [],
        notices: Array.isArray(res.notices) ? res.notices : [],
        cssFiles: data.cssFiles || {},
        error: data.publishError || res.error || data.error || null,
        errorCode: res.errorCode || null,
      });
    } catch (err) {
      records.push({
        name: c.name,
        dialectBytes: c.dialectBytes,
        isTailwind: c.isTailwind,
        ok: false,
        wallMs: Date.now() - t0,
        durationMs: 0,
        postId: null,
        importId: null,
        permalink: '',
        editUrl: '',
        counts: {},
        createdSelectors: 0,
        vendorWarnings: [],
        sanitizerFindings: [],
        notices: [],
        cssFiles: {},
        error: err.message,
        errorCode: 'remote_exec_failed',
      });
    }
  }
  return records;
}

async function checkLivePagesSafetyAndConsole(browser, importedRecords) {
  const results = await runPool(importedRecords, 4, async (rec) => {
    if (!rec.ok || !rec.permalink) {
      return {
        name: rec.name,
        checked: false,
        ok: false,
        httpStatus: null,
        hasRootMarkerInHtml: false,
        unsafeFindings: ['import_failed'],
        consoleErrors: [],
        pageErrors: [],
      };
    }

    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      ignoreHTTPSErrors: true,
      javaScriptEnabled: true,
    });

    try {
      const page = await context.newPage();
      const consoleErrors = [];
      const pageErrors = [];

      page.on('console', (msg) => {
        if (msg.type() === 'error') {
          const text = msg.text();
          if (!isIgnorableConsoleError(text)) {
            consoleErrors.push(text);
          }
        }
      });
      page.on('pageerror', (err) => {
        const text = err && err.message ? err.message : String(err);
        if (!isIgnorableConsoleError(text)) {
          pageErrors.push(text);
        }
      });

      const response = await page.goto(rec.permalink, { waitUntil: 'load', timeout: 30000 });
      const httpStatus = response ? response.status() : null;
      const rawHtml = response ? await response.text().catch(() => '') : '';
      const hasRootMarkerInHtml = rawHtml.includes('data-ohc-import');

      await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => {});
      await delay(300);

      const domAudit = await page.evaluate(() => {
        const root = document.querySelector('[data-ohc-import]');
        if (!root) {
          return { foundRoot: false, scripts: [], onAttrs: [], jsUrls: [] };
        }
        const scripts = Array.from(root.querySelectorAll('script')).map((s) => s.outerHTML.slice(0, 120));
        const onAttrs = [];
        const jsUrls = [];
        const all = [root, ...Array.from(root.querySelectorAll('*'))];
        const urlAttrs = new Set(['href', 'src', 'action', 'formaction', 'xlink:href', 'data', 'poster']);

        for (const el of all) {
          for (const attr of Array.from(el.attributes || [])) {
            const name = attr.name.toLowerCase();
            const val = String(attr.value || '');
            if (name.startsWith('on')) {
              onAttrs.push(`${el.tagName.toLowerCase()}[${attr.name}]`);
            }
            if (urlAttrs.has(name) && /^\s*javascript\s*:/i.test(val)) {
              jsUrls.push(`${el.tagName.toLowerCase()}[${attr.name}="${val.slice(0, 60)}"]`);
            }
          }
        }
        return { foundRoot: true, scripts, onAttrs, jsUrls };
      });

      const unsafeFindings = [];
      if (httpStatus !== 200) unsafeFindings.push(`http_status_${httpStatus}`);
      if (!hasRootMarkerInHtml) unsafeFindings.push('missing_data_ohc_import_in_html');
      if (!domAudit.foundRoot) unsafeFindings.push('missing_data_ohc_import_in_dom');
      for (const s of domAudit.scripts) unsafeFindings.push(`script:${s}`);
      for (const a of domAudit.onAttrs) unsafeFindings.push(`event_attr:${a}`);
      for (const u of domAudit.jsUrls) unsafeFindings.push(`javascript_url:${u}`);

      return {
        name: rec.name,
        checked: true,
        ok: unsafeFindings.length === 0,
        httpStatus,
        hasRootMarkerInHtml,
        foundRootInDom: domAudit.foundRoot,
        unsafeFindings,
        consoleErrors,
        pageErrors,
      };
    } catch (err) {
      return {
        name: rec.name,
        checked: true,
        ok: false,
        httpStatus: null,
        hasRootMarkerInHtml: false,
        unsafeFindings: [`navigation_error:${err.message}`],
        consoleErrors: [],
        pageErrors: [],
      };
    } finally {
      await context.close();
    }
  });

  const byName = new Map();
  for (const r of results) byName.set(r.name, r);
  return byName;
}

function selectRepresentativeCases(importedRecords) {
  const okOnes = importedRecords.filter((r) => r.ok && r.postId && r.editUrl);
  if (okOnes.length === 0) return [];

  const sortedBySize = okOnes.slice().sort((a, b) => a.dialectBytes - b.dialectBytes);
  const picked = [];
  const seen = new Set();
  const add = (label, rec) => {
    if (!rec || seen.has(rec.name)) return;
    seen.add(rec.name);
    picked.push({ role: label, record: rec });
  };

  add('smallest', sortedBySize[0]);
  const largest = sortedBySize[sortedBySize.length - 1];
  const tailwindPick = okOnes.find((r) => r.isTailwind && !seen.has(r.name) && r.name !== largest.name)
    || okOnes.find((r) => r.isTailwind && !seen.has(r.name));
  add('tailwind', tailwindPick);
  add('largest', largest);

  return picked;
}

async function runBuilderSmoke(browser, opts, selected) {
  if (selected.length === 0) {
    return { ran: false, reason: 'no_imported_cases', cases: [] };
  }

  let loginUrl = '';
  try {
    const cmd = `runuser -u www-data -- wp oxytest login-url --path=${shellQuote(opts.wpRoot)}`;
    const out = execOrThrow('ssh', [opts.host, cmd], { timeoutMs: 30000 });
    const urlMatch = out.match(/https?:\/\/\S+/);
    if (!urlMatch) {
      throw new Error('wp oxytest login-url did not return a URL');
    }
    loginUrl = urlMatch[0].trim();
  } catch (err) {
    return {
      ran: false,
      reason: `login_url_failed: ${redactSecret(err.message, loginUrl)}`,
      cases: [],
    };
  }

  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    ignoreHTTPSErrors: true,
    javaScriptEnabled: true,
  });

  const results = [];
  try {
    const authPage = await context.newPage();
    try {
      await authPage.goto(loginUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await authPage.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
    } catch (err) {
      throw new Error(`Auth navigation failed: ${redactSecret(err.message, loginUrl)}`);
    } finally {
      await authPage.close();
    }

    for (const { role, record } of selected) {
      const page = await context.newPage();
      const consoleErrors = [];
      const pageErrors = [];

      page.on('console', (msg) => {
        if (msg.type() === 'error') {
          const text = redactSecret(msg.text(), loginUrl);
          if (!isIgnorableConsoleError(text)) consoleErrors.push(text);
        }
      });
      page.on('pageerror', (err) => {
        const text = redactSecret(err && err.message ? err.message : String(err), loginUrl);
        if (!isIgnorableConsoleError(text)) pageErrors.push(text);
      });

      const entry = {
        role,
        name: record.name,
        postId: record.postId,
        editUrl: record.editUrl,
        ok: false,
        shellLoaded: false,
        canvasIframeFound: false,
        canvasHasRootMarker: false,
        canvasMatchedSelector: null,
        consoleErrors,
        pageErrors,
        error: null,
      };

      try {
        await page.goto(record.editUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });

        // Poll up to 30s for the Oxygen builder shell & canvas iframe to contain our root marker.
        const deadline = Date.now() + 30000;
        while (Date.now() < deadline) {
          const shellInfo = await page.evaluate(() => {
            const iframes = document.querySelectorAll('iframe');
            return {
              hasAppShell: Boolean(document.querySelector('#app, .breakdance, .oxygen-builder, iframe')),
              iframeCount: iframes.length,
            };
          }).catch(() => ({ hasAppShell: false, iframeCount: 0 }));

          entry.shellLoaded = shellInfo.hasAppShell;

          const childFrames = page.frames().filter((f) => f !== page.mainFrame());
          if (childFrames.length > 0) {
            entry.canvasIframeFound = true;
            for (const frame of childFrames) {
              const probe = await frame.evaluate((importId) => {
                if (importId && document.querySelector(`[data-ohc-import="${importId}"]`)) {
                  return `[data-ohc-import="${importId}"]`;
                }
                if (document.querySelector('[data-ohc-import]')) {
                  return '[data-ohc-import]';
                }
                const ohcEl = document.querySelector('[class*="ohc-page-"], [class*="ohc-"]');
                if (ohcEl) return `.${Array.from(ohcEl.classList).find((c) => c.startsWith('ohc-'))}`;
                return null;
              }, record.importId).catch(() => null);

              if (probe) {
                entry.canvasHasRootMarker = true;
                entry.canvasMatchedSelector = probe;
                break;
              }
            }
          }

          if (entry.shellLoaded && entry.canvasIframeFound && entry.canvasHasRootMarker) {
            break;
          }
          await delay(500);
        }

        // Collect runtime errors for 15s without clicking Save.
        await delay(15000);

        entry.ok = Boolean(entry.shellLoaded && entry.canvasIframeFound && entry.canvasHasRootMarker);
      } catch (err) {
        entry.error = redactSecret(err.message, loginUrl);
      } finally {
        await page.close();
      }
      results.push(entry);
    }
  } catch (err) {
    return {
      ran: false,
      reason: redactSecret(err.message, loginUrl),
      cases: results,
    };
  } finally {
    loginUrl = '';
    await context.close();
  }

  return {
    ran: true,
    reason: null,
    cases: results,
  };
}

function runUndoChecks(opts, selected) {
  const results = [];
  // Undo in reverse postId order to minimize cross-page hash interference when testing selective undo.
  const ordered = selected.slice().sort((a, b) => (b.record.postId || 0) - (a.record.postId || 0));
  for (const { role, record } of ordered) {
    try {
      const stdout = runWpEvalFile(opts, '/tmp/ohc-live/undo-case.php', [String(record.postId), 'ohc-']);
      const data = parseJsonLine(stdout, `undo:${record.name}`);
      results.push({
        role,
        name: record.name,
        postId: record.postId,
        ok: Boolean(data.ok),
        undoSuccess: Boolean(data.undoResult && data.undoResult.success),
        undoError: data.undoResult ? data.undoResult.error : data.error || null,
        undoErrorCode: data.undoResult ? data.undoResult.errorCode : null,
        undoCounts: data.undoResult ? data.undoResult.counts : {},
        undoNotices: data.undoResult ? data.undoResult.notices : [],
        treeHasMarkerAfter: Boolean(data.treeHasMarkerAfter),
        treeRootChildrenAfter: data.treeRootChildrenAfter,
        remainingOhcSelectorsInStore: data.remainingSelectorsCount,
        remainingSample: data.remainingSelectorsSample || [],
      });
    } catch (err) {
      results.push({
        role,
        name: record.name,
        postId: record.postId,
        ok: false,
        undoSuccess: false,
        undoError: err.message,
        undoErrorCode: 'remote_exec_failed',
        undoCounts: {},
        undoNotices: [],
        treeHasMarkerAfter: null,
        treeRootChildrenAfter: null,
        remainingOhcSelectorsInStore: null,
        remainingSample: [],
      });
    }
  }
  return results;
}

function runCleanup(opts) {
  const stdout = runWpEvalFile(opts, '/tmp/ohc-live/cleanup.php', [opts.titlePrefix, 'ohc-']);
  return parseJsonLine(stdout, 'cleanup');
}

function padRight(str, len) {
  const s = String(str);
  return s.length >= len ? s : s + ' '.repeat(len - s.length);
}

function padLeft(str, len) {
  const s = String(str);
  return s.length >= len ? s : ' '.repeat(len - s.length) + s;
}

function printCompactTable(summary) {
  const rows = summary.cases.map((c) => ({
    name: c.name,
    imp: c.importOk ? 'OK' : 'FAIL',
    ms: `${Math.round(c.durationMs)}ms`,
    sel: String(c.createdSelectors),
    ov: String(c.overwrittenSelectors || 0),
    warn: String(c.vendorWarnings.length),
    safe: c.safetyOk ? 'OK' : 'FAIL',
    cDiff: c.computedDiffs !== null ? String(c.computedDiffs) : 'n/a',
    cUnm: c.computedUnmatched !== null ? String(c.computedUnmatched) : 'n/a',
    img: c.imagePassed === null ? 'n/a' : c.imagePassed ? 'OK' : `F(${c.imageFailureCount})`,
    maxPx: c.maxMismatchPct !== null ? `${c.maxMismatchPct.toFixed(2)}%` : 'n/a',
    maxHt: c.maxHeightDiffPct !== null ? `${c.maxHeightDiffPct.toFixed(2)}%` : 'n/a',
    vis: c.visualPassed === null ? 'n/a' : c.visualPassed ? 'PASS' : 'FAIL',
  }));

  const colName = Math.max(4, ...rows.map((r) => r.name.length));
  const header = [
    padRight('Case', colName),
    padRight('Imp', 4),
    padLeft('Dur', 7),
    padLeft('Sel', 4),
    padLeft('Ov', 3),
    padLeft('Warn', 4),
    padRight('Safe', 4),
    padLeft('CSDiff', 6),
    padLeft('Unm', 4),
    padRight('Img', 5),
    padLeft('MaxPx%', 7),
    padLeft('MaxHt%', 7),
    padRight('Vis', 4),
  ].join('  ');

  console.log(header);
  console.log('-'.repeat(Math.min(140, header.length)));
  for (const r of rows) {
    console.log(
      [
        padRight(r.name, colName),
        padRight(r.imp, 4),
        padLeft(r.ms, 7),
        padLeft(r.sel, 4),
        padLeft(r.ov, 3),
        padLeft(r.warn, 4),
        padRight(r.safe, 4),
        padLeft(r.cDiff, 6),
        padLeft(r.cUnm, 4),
        padRight(r.img, 5),
        padLeft(r.maxPx, 7),
        padLeft(r.maxHt, 7),
        padRight(r.vis, 4),
      ].join('  ')
    );
  }

  const t = summary.totals;
  console.log(
    `\nLive Gate Summary: ${t.importPassed}/${t.cases} import OK (${t.selectorConflicts} conflicts, ${t.totalOverwrittenSelectors} overwritten), ` +
      `${t.vendorWarningCases} w/ warnings, ${t.safetyPassed}/${t.cases} safe, ` +
      `${t.imagePassed}/${t.cases} images OK (${t.totalImageFailures} img fails), ` +
      `${t.computedPassed}/${t.cases} computed-style 0-diff (${t.totalComputedDiffs} diffs, ${t.totalComputedUnmatched} unm), ` +
      `${t.visualPassed}/${t.cases} visual PASS -> ${summary.passed ? 'PASS' : 'FAIL'}`
  );

  if (summary.topComputedProps && summary.topComputedProps.length > 0) {
    console.log(
      `Top computed-style diff props: ${summary.topComputedProps.slice(0, 12).map((p) => `${p.prop}(${p.count})`).join(', ')}`
    );
  }
  if (summary.topComputedOffenders && summary.topComputedOffenders.length > 0) {
    console.log('Top computed-style offenders:');
    for (const o of summary.topComputedOffenders.slice(0, 20)) {
      const clsStr = o.cls ? `.${o.cls}` : '';
      const tagStr = o.liveTag && o.liveTag !== o.tag ? `${o.tag}->${o.liveTag}` : o.tag;
      console.log(`  [${o.caseName}] ${tagStr}${clsStr} | ${o.prop}: ${o.source} -> ${o.live} (@${o.width}px)`);
    }
  }

  if (summary.builderSmoke && summary.builderSmoke.ran) {
    const bOk = summary.builderSmoke.cases.filter((c) => c.ok).length;
    console.log(`Builder smoke: ${bOk}/${summary.builderSmoke.cases.length} passed`);
  }
  if (Array.isArray(summary.undoChecks) && summary.undoChecks.length > 0) {
    const uOk = summary.undoChecks.filter((u) => u.ok).length;
    console.log(`Undo checks:   ${uOk}/${summary.undoChecks.length} clean marker removal`);
  }
  if (summary.cleanup) {
    console.log(
      `Cleanup:       deleted ${summary.cleanup.cleanedCount} post(s), force-removed ${summary.cleanup.forceRemovedSelectors || 0} sel / ${summary.cleanup.forceRemovedVariables || 0} var, remaining ohc-* selectors: ${summary.cleanup.remainingSelectorsCount}, vars: ${summary.cleanup.remainingVariablesCount || 0}`
    );
  }
  console.log(`Report JSON:   ${path.join(summary.outDir, 'live-summary.json')}`);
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

  fs.mkdirSync(opts.outDir, { recursive: true });

  console.log(`[1/7] Syncing src/Import/ and tests/live/remote/ to ${opts.host}...`);
  syncRemoteFiles(opts);

  if (opts.cleanupOnly) {
    console.log('[cleanup-only] Running cleanup on remote host...');
    const cleanup = runCleanup(opts);
    console.log(
      `Cleanup complete: removed ${cleanup.cleanedCount} post(s), remaining ohc-* selectors: ${cleanup.remainingSelectorsCount} (total store selectors: ${cleanup.totalStoreSelectors})`
    );
    fs.writeFileSync(path.join(opts.outDir, 'cleanup-summary.json'), JSON.stringify(cleanup, null, 2) + '\n');
    process.exit(0);
  }

  if (!opts.pairsDir) {
    console.error('Error: --pairs <dir> is required unless --cleanup-only is set.');
    printUsage();
    process.exit(2);
  }

  const startedAt = Date.now();
  const cases = discoverPairCases(opts.pairsDir, opts.only);
  if (cases.length === 0) {
    throw new Error(`No valid cases found in ${opts.pairsDir}` + (opts.only ? ` matching --only "${opts.only}"` : ''));
  }

  console.log(`[2/7] Importing ${cases.length} case(s) to ${opts.host}...`);
  const importRecords = importAllCases(opts, cases);

  // Build live pairs directory for compare.cjs
  const livePairsDir = path.join(opts.outDir, 'pairs');
  fs.rmSync(livePairsDir, { recursive: true, force: true });
  fs.mkdirSync(livePairsDir, { recursive: true });

  const caseMap = new Map(cases.map((c) => [c.name, c]));
  let visualPairsCount = 0;
  for (const rec of importRecords) {
    if (!rec.ok || !rec.permalink) continue;
    const c = caseMap.get(rec.name);
    const dir = path.join(livePairsDir, rec.name);
    fs.mkdirSync(dir, { recursive: true });
    fs.copyFileSync(c.sourcePath, path.join(dir, 'source.html'));
    fs.writeFileSync(path.join(dir, 'compiled.url'), `${rec.permalink}\n`);
    visualPairsCount++;
  }

  let visualSummary = null;
  if (visualPairsCount > 0) {
    console.log(`[3/7] Running live visual compare for ${visualPairsCount} case(s) at widths ${opts.widths.join(',')}...`);
    visualSummary = await runCompare({
      pairsDir: livePairsDir,
      widths: opts.widths,
      outDir: path.join(opts.outDir, 'visual'),
      threshold: DEFAULT_THRESHOLD,
      only: null,
      offline: false,
      concurrency: 4,
      compiledRoot: 'main#oxy-main',
      hide: ['.oxygen-built-with-badge', '.oxy-skip-link'],
    });
  }

  const executablePath = process.env.OHC_CHROMIUM || '/usr/bin/chromium';
  const browser = await chromium.launch({ executablePath, headless: true });
  const runBuilderAndUndo = !opts.skipBuilder && (!opts.only || opts.withBuilder);

  let safetyByName;
  let computedByName = new Map();
  let builderSmoke = { ran: false, reason: 'skipped_for_fast_only_run', cases: [] };
  const representative = selectRepresentativeCases(importRecords);
  try {
    console.log(`[4/8] Running live computed-style gate (79 longhands x ${opts.widths.length} widths) for ${importRecords.length} case(s)...`);
    const computedResults = await runPool(importRecords, 4, async (rec) => {
      if (!rec.ok || !rec.permalink) {
        return { name: rec.name, result: null };
      }
      const c = caseMap.get(rec.name);
      try {
        const res = await compareLiveComputedStyles(browser, c, rec.permalink, opts.widths, {
          prefix: 'ohc-',
          hide: ['.oxygen-built-with-badge', '.oxy-skip-link'],
          maxOffenders: 30,
        });
        return { name: rec.name, result: res };
      } catch (err) {
        return {
          name: rec.name,
          result: {
            passed: false,
            error: err.message,
            totalDiffs: null,
            diffElements: null,
            unmatchedSource: null,
            unmatchedLive: null,
            diffCountsByProp: {},
            offenders: [],
          },
        };
      }
    });
    for (const r of computedResults) computedByName.set(r.name, r.result);

    console.log(`[5/8] Running live page safety & JS console audit for ${importRecords.length} case(s)...`);
    safetyByName = await checkLivePagesSafetyAndConsole(browser, importRecords);

    if (runBuilderAndUndo) {
      console.log(
        `[6/8] Running Oxygen builder smoke on ${representative.length} representative case(s): ${representative.map((r) => `${r.role}=${r.record.name}`).join(', ')}...`
      );
      builderSmoke = await runBuilderSmoke(browser, opts, representative);
    } else {
      console.log('[6/8] Skipping Oxygen builder smoke (fast --only / --skip-builder mode).');
    }
  } finally {
    await browser.close();
  }

  let undoChecks = [];
  if (runBuilderAndUndo) {
    console.log(`[7/8] Running undo verification on ${representative.length} representative case(s)...`);
    undoChecks = runUndoChecks(opts, representative);
  } else {
    console.log('[7/8] Skipping undo verification (fast --only / --skip-builder mode).');
  }

  let cleanup = null;

  const visualByCase = new Map();
  if (visualSummary && Array.isArray(visualSummary.cases)) {
    for (const vc of visualSummary.cases) visualByCase.set(vc.name, vc);
  }

  const globalPropDiffCounts = new Map();
  const topComputedOffenders = [];

  const combinedCases = importRecords.map((rec) => {
    const safety = safetyByName.get(rec.name) || {
      checked: false,
      ok: false,
      httpStatus: null,
      hasRootMarkerInHtml: false,
      unsafeFindings: ['not_checked'],
      consoleErrors: [],
      pageErrors: [],
    };
    const vis = visualByCase.get(rec.name) || null;
    const cs = computedByName.get(rec.name) || null;
    if (cs && cs.diffCountsByProp) {
      for (const [prop, cnt] of Object.entries(cs.diffCountsByProp)) {
        globalPropDiffCounts.set(prop, (globalPropDiffCounts.get(prop) || 0) + cnt);
      }
    }
    if (cs && Array.isArray(cs.offenders)) {
      for (const o of cs.offenders.slice(0, 5)) {
        topComputedOffenders.push({ caseName: rec.name, ...o });
      }
    }

    let maxMismatchPct = null;
    let maxHeightDiffPct = null;
    let worstWidth = null;
    let visualPassed = null;
    const widthMetrics = {};

    if (vis && vis.widths) {
      visualPassed = Boolean(vis.passed);
      maxMismatchPct = 0;
      maxHeightDiffPct = 0;
      for (const w of opts.widths) {
        const wr = vis.widths[String(w)];
        if (!wr) continue;
        const mPct = Number((wr.mismatchRatio * 100).toFixed(4));
        const hPct = Number(wr.heightDiffPct.toFixed(4));
        widthMetrics[String(w)] = {
          passed: wr.passed,
          mismatchPct: mPct,
          heightDiffPx: wr.heightDiffPx,
          heightDiffPct: hPct,
          sourceHeight: wr.sourceSize ? wr.sourceSize.pageHeight : null,
          compiledHeight: wr.compiledSize ? wr.compiledSize.pageHeight : null,
          layoutDiff: wr.layoutDiff,
          imageCheck: wr.imageCheck || null,
        };
        if (mPct >= maxMismatchPct) {
          maxMismatchPct = mPct;
          worstWidth = w;
        }
        if (hPct > maxHeightDiffPct) {
          maxHeightDiffPct = hPct;
        }
      }
    }

    const overwrittenSelectors = Number((rec.counts && rec.counts.overwrittenSelectors) || 0);
    const unexpectedVendorWarnings = rec.vendorWarnings.filter((w) => !isBenignVendorWarning(w));
    const computedPassed = cs ? Boolean(cs.passed) : null;
    const computedDiffs = cs && typeof cs.totalDiffs === 'number' ? cs.totalDiffs : null;
    const computedUnmatched = cs && typeof cs.unmatchedSource === 'number' ? cs.unmatchedSource : null;
    const visualImgFailures = [];
    if (vis && vis.widths) {
      for (const w of opts.widths) {
        const wr = vis.widths[String(w)];
        if (wr && wr.imageCheck && Array.isArray(wr.imageCheck.failures)) {
          for (const f of wr.imageCheck.failures) visualImgFailures.push({ width: w, ...f });
        }
      }
    }
    const computedImgFailures = cs && Array.isArray(cs.imageFailures) ? cs.imageFailures : [];
    const imageFailures = visualImgFailures.length > 0 ? visualImgFailures : computedImgFailures;
    const imageFailureCount = imageFailures.length;
    const imagePassed =
      vis === null && cs === null
        ? null
        : visualImgFailures.length === 0 && computedImgFailures.length === 0;

    const casePassed =
      rec.ok &&
      overwrittenSelectors === 0 &&
      unexpectedVendorWarnings.length === 0 &&
      safety.ok &&
      imagePassed === true &&
      visualPassed === true;

    return {
      name: rec.name,
      dialectBytes: rec.dialectBytes,
      isTailwind: rec.isTailwind,
      importOk: rec.ok,
      postId: rec.postId,
      importId: rec.importId,
      permalink: rec.permalink,
      editUrl: rec.editUrl,
      durationMs: rec.durationMs,
      wallMs: rec.wallMs,
      counts: rec.counts,
      createdSelectors: rec.createdSelectors,
      overwrittenSelectors,
      vendorWarnings: rec.vendorWarnings,
      unexpectedVendorWarnings,
      sanitizerFindings: rec.sanitizerFindings,
      notices: rec.notices,
      cssFiles: rec.cssFiles,
      importError: rec.error,
      importErrorCode: rec.errorCode,
      safetyOk: safety.ok,
      httpStatus: safety.httpStatus,
      hasRootMarkerInHtml: safety.hasRootMarkerInHtml,
      unsafeFindings: safety.unsafeFindings,
      consoleErrors: safety.consoleErrors,
      pageErrors: safety.pageErrors,
      computedPassed,
      computedDiffs,
      computedUnmatched,
      imagePassed,
      imageFailureCount,
      imageFailures,
      liveComputed: cs,
      visualPassed,
      maxMismatchPct,
      maxHeightDiffPct,
      worstWidth,
      widths: widthMetrics,
      passed: casePassed,
    };
  });

  const topComputedProps = Array.from(globalPropDiffCounts.entries())
    .map(([prop, count]) => ({ prop, count }))
    .sort((a, b) => b.count - a.count);

  const totals = {
    cases: combinedCases.length,
    importPassed: combinedCases.filter((c) => c.importOk).length,
    importFailed: combinedCases.filter((c) => !c.importOk).length,
    selectorConflicts: combinedCases.filter((c) => c.importErrorCode === 'selector_conflict').length,
    totalOverwrittenSelectors: combinedCases.reduce((acc, c) => acc + c.overwrittenSelectors, 0),
    vendorWarningCases: combinedCases.filter((c) => c.vendorWarnings.length > 0).length,
    totalVendorWarnings: combinedCases.reduce((acc, c) => acc + c.vendorWarnings.length, 0),
    unexpectedVendorWarningCases: combinedCases.filter((c) => c.unexpectedVendorWarnings.length > 0).length,
    safetyPassed: combinedCases.filter((c) => c.safetyOk).length,
    safetyFailed: combinedCases.filter((c) => !c.safetyOk).length,
    imagePassed: combinedCases.filter((c) => c.imagePassed === true).length,
    imageFailed: combinedCases.filter((c) => c.imagePassed !== true).length,
    totalImageFailures: combinedCases.reduce((acc, c) => acc + (c.imageFailureCount || 0), 0),
    computedPassed: combinedCases.filter((c) => c.computedPassed === true).length,
    totalComputedDiffs: combinedCases.reduce((acc, c) => acc + (c.computedDiffs || 0), 0),
    totalComputedUnmatched: combinedCases.reduce((acc, c) => acc + (c.computedUnmatched || 0), 0),
    visualPassed: combinedCases.filter((c) => c.visualPassed === true).length,
    visualFailed: combinedCases.filter((c) => c.visualPassed !== true).length,
    wallTimeMs: Date.now() - startedAt,
  };

  const gatePassed =
    totals.importFailed === 0 &&
    totals.selectorConflicts === 0 &&
    totals.totalOverwrittenSelectors === 0 &&
    totals.unexpectedVendorWarningCases === 0 &&
    totals.safetyFailed === 0 &&
    totals.imageFailed === 0 &&
    totals.visualFailed === 0;

  const summary = {
    generatedAt: new Date().toISOString(),
    host: opts.host,
    baseUrl: opts.baseUrl,
    wpRoot: opts.wpRoot,
    pairsDir: opts.pairsDir,
    outDir: opts.outDir,
    widths: opts.widths,
    threshold: DEFAULT_THRESHOLD,
    heightThresholdPct: DEFAULT_HEIGHT_THRESHOLD_PCT,
    keep: opts.keep,
    passed: gatePassed,
    totals,
    topComputedProps,
    topComputedOffenders: topComputedOffenders.slice(0, 50),
    cases: combinedCases,
    builderSmoke,
    undoChecks,
    cleanup,
  };

  fs.writeFileSync(path.join(opts.outDir, 'live-summary.json'), JSON.stringify(summary, null, 2) + '\n');

  if (!opts.keep) {
    console.log('[8/8] Cleaning up all zz-converter-test-* posts on remote host...');
    cleanup = runCleanup(opts);
    summary.cleanup = cleanup;
    fs.writeFileSync(path.join(opts.outDir, 'live-summary.json'), JSON.stringify(summary, null, 2) + '\n');
  } else {
    console.log('[8/8] Skipping cleanup (--keep specified).');
  }

  printCompactTable(summary);
  process.exit(gatePassed ? 0 : 1);
}

main().catch((err) => {
  console.error(`Fatal error: ${redactSecret(err.stack || err.message)}`);
  process.exit(1);
});

