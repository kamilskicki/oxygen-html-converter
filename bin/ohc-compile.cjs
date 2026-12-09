#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const ROOT = path.resolve(__dirname, '..');
const COMPILER_BUNDLE = path.join(ROOT, 'compiler', 'ohc-compiler.js');
const HOST_MODERN_PATH = path.join(ROOT, 'compiler', 'host-modern.css');
const HOST_CLASSIC_PATH = path.join(ROOT, 'compiler', 'host-normalize.css');
const SVG_HOST_RULE = '\n.ohc-svg{display:inline-flex;width:1em;height:1em}.ohc-svg>svg{width:100%;height:100%}\n';

const IO_STUB_SCRIPT = `<script data-ohc-io-stub>(function(){if(typeof window==='undefined')return;var FakeIO=function(cb){this._cb=cb;};FakeIO.prototype.observe=function(el){var self=this;if(!el||typeof self._cb!=='function')return;Promise.resolve().then(function(){try{var r=el.getBoundingClientRect();self._cb([{target:el,isIntersecting:true,intersectionRatio:1,boundingClientRect:r,intersectionRect:r,rootBounds:null,time:performance.now()}],self);}catch(e){}});};FakeIO.prototype.unobserve=function(){};FakeIO.prototype.disconnect=function(){};FakeIO.prototype.takeRecords=function(){return[];};window.IntersectionObserver=FakeIO;})();</script>`;

const fetchCache = new Map();

function loadHostResetCss(mode) {
  if (mode === 'none') return '';
  if (mode === 'classic') {
    const raw = fs.readFileSync(HOST_CLASSIC_PATH, 'utf8');
    return raw + '\nbody{margin:0}\n';
  }
  return fs.readFileSync(HOST_MODERN_PATH, 'utf8');
}

function isTailwindLoaderSrc(src) {
  if (!src) return false;
  return /cdn\.tailwindcss\.com|@tailwindcss\/browser|tailwindcss/i.test(src);
}

function isTailwindConfigInlineScript(body) {
  if (!body || !body.trim()) return false;
  const trimmed = body.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '').trim();
  if (!trimmed) return false;
  // Allow only tailwind.config assignment (with optional window. prefix)
  return /^(?:window\.)?tailwind\.config\s*=\s*[\s\S]+;?$/.test(trimmed) &&
    !/\b(?:document|fetch|XMLHttpRequest|eval|Function|addEventListener|querySelector|classList)\b/.test(trimmed);
}

function preprocessHtmlScripts(html, scriptMode) {
  let removed = 0;
  let kept = 0;
  let dependsOnScripts = false;

  if (scriptMode === 'all') {
    const scriptMatches = html.match(/<script\b/gi);
    kept = scriptMatches ? scriptMatches.length : 0;
    return {
      html: injectHeadScript(html, IO_STUB_SCRIPT),
      scriptsRemoved: 0,
      scriptsKept: kept,
      dependsOnScripts: false
    };
  }

  // Token-aware scan so <script> inside quoted attribute values (e.g. data:text/html,<script>...) is NOT counted
  let out = '';
  let i = 0;
  const len = html.length;
  while (i < len) {
    const lt = html.indexOf('<', i);
    if (lt === -1) {
      out += html.slice(i);
      break;
    }
    out += html.slice(i, lt);
    i = lt;

    if (html.startsWith('<!--', i)) {
      const end = html.indexOf('-->', i + 4);
      const next = end === -1 ? len : end + 3;
      out += html.slice(i, next);
      i = next;
      continue;
    }

    if (html[i + 1] === '!' || html[i + 1] === '?' || html[i + 1] === '/') {
      const end = html.indexOf('>', i + 2);
      const next = end === -1 ? len : end + 1;
      out += html.slice(i, next);
      i = next;
      continue;
    }

    // Parse tag name
    let j = i + 1;
    while (j < len && /[a-zA-Z0-9:-]/.test(html[j])) j++;
    const tagName = html.slice(i + 1, j).toLowerCase();
    if (!tagName) {
      out += '<';
      i++;
      continue;
    }

    // Advance to closing '>' respecting quotes
    let k = j;
    while (k < len && html[k] !== '>') {
      if (html[k] === '"' || html[k] === "'") {
        const q = html[k++];
        while (k < len && html[k] !== q) k++;
        if (k < len) k++;
      } else {
        k++;
      }
    }
    const tagEnd = k < len ? k + 1 : len;
    const rawOpenTag = html.slice(i, tagEnd);
    const attrs = html.slice(j, k);

    if (tagName === 'script') {
      const closeMatch = /<\/script\s*>/i.exec(html.slice(tagEnd));
      const bodyEnd = closeMatch ? tagEnd + closeMatch.index : len;
      const body = html.slice(tagEnd, bodyEnd);
      const fullEnd = closeMatch ? bodyEnd + closeMatch[0].length : len;

      const typeMatch = /\btype\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(attrs);
      const typeVal = typeMatch ? (typeMatch[1] || typeMatch[2] || typeMatch[3] || '').toLowerCase() : '';
      const srcMatch = /\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(attrs);
      const srcVal = srcMatch ? (srcMatch[1] || srcMatch[2] || srcMatch[3] || '') : '';

      let keep = false;
      if (scriptMode === 'tailwind' && (!typeVal || typeVal === 'text/javascript' || typeVal === 'application/javascript' || typeVal === 'module')) {
        if ((srcVal && isTailwindLoaderSrc(srcVal)) || (!srcVal && isTailwindConfigInlineScript(body))) {
          keep = true;
        }
      }

      if (keep) {
        kept++;
        out += html.slice(i, fullEnd);
      } else {
        removed++;
        if (/\b(?:classList|IntersectionObserver|createIcons|innerHTML|appendChild|setAttribute)\b/.test(body) || (srcVal && /lucide|gsap|aos|scrollreveal|swiper/i.test(srcVal))) {
          dependsOnScripts = true;
        }
      }
      i = fullEnd;
      continue;
    }

    if (tagName === 'style' || tagName === 'textarea' || tagName === 'title') {
      const closeRe = new RegExp('<\\/' + tagName + '\\s*>', 'i');
      const closeMatch = closeRe.exec(html.slice(tagEnd));
      const fullEnd = closeMatch ? tagEnd + closeMatch.index + closeMatch[0].length : len;
      out += html.slice(i, fullEnd);
      i = fullEnd;
      continue;
    }

    // Strip on* attributes from regular opening tags
    const cleanedTag = rawOpenTag.replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');
    out += cleanedTag;
    i = tagEnd;
  }

  return { html: out, scriptsRemoved: removed, scriptsKept: kept, dependsOnScripts };
}

function injectHeadScript(html, scriptTag) {
  const headMatch = /<head\b[^>]*>/i.exec(html);
  if (headMatch) {
    const idx = headMatch.index + headMatch[0].length;
    return html.slice(0, idx) + '\n' + scriptTag + '\n' + html.slice(idx);
  }
  const htmlMatch = /<html\b[^>]*>/i.exec(html);
  if (htmlMatch) {
    const idx = htmlMatch.index + htmlMatch[0].length;
    return html.slice(0, idx) + '<head>' + scriptTag + '</head>' + html.slice(idx);
  }
  return scriptTag + '\n' + html;
}

function extractLangAttr(html) {
  const m = /<html\b[^>]*\blang\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(html);
  return m ? (m[1] || m[2] || m[3] || 'en') : 'en';
}

function buildPreviewDocument({ lang, hostResetCss, css, leftoverCss, previewHtml }) {
  const safeLang = String(lang || 'en').replace(/"/g, '');
  const hostBlock = (hostResetCss || '') + SVG_HOST_RULE;
  const parts = [
    `<!doctype html><html lang="${safeLang}"><head><meta charset="utf-8">`,
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<style data-ohc-host>${hostBlock}</style>`,
    `<style data-ohc-dialect>${css || ''}</style>`
  ];
  if (leftoverCss && leftoverCss.trim()) {
    parts.push(`<style data-ohc-leftover>${leftoverCss}</style>`);
  }
  parts.push(`</head><body><main id="oxy-main">${previewHtml || ''}</main></body></html>`);
  return parts.join('\n');
}

function buildDialectDocument({ css, html }) {
  return `<style>${css || ''}</style>\n${html || ''}`;
}

async function fetchCssText(url, offline) {
  if (!url) return null;
  if (fetchCache.has(url)) return fetchCache.get(url);
  if (offline && /^https?:/i.test(url)) return null;
  if (url.startsWith('file://')) {
    try {
      const p = new URL(url).pathname;
      const txt = fs.readFileSync(decodeURIComponent(p), 'utf8');
      fetchCache.set(url, txt);
      return txt;
    } catch (e) {
      return null;
    }
  }
  if (!/^https?:/i.test(url)) return null;
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 8000);
    const resp = await fetch(url, {
      signal: ctrl.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36'
      }
    });
    clearTimeout(timer);
    if (!resp.ok) return null;
    const txt = await resp.text();
    fetchCache.set(url, txt);
    return txt;
  } catch (e) {
    return null;
  }
}

async function compileHtmlWithBrowser(browser, rawHtml, opts = {}) {
  const scriptMode = opts.scripts || 'tailwind';
  const hostResetMode = opts.hostReset || 'modern';
  const prefix = opts.prefix || 'ohc-';
  const strictBreakpoints = Boolean(opts.strictBreakpoints);
  const offline = Boolean(opts.offline);
  const keepAuthoredClasses = Boolean(opts.keepAuthoredClasses);
  const breakpoints = opts.breakpoints || [1119, 1023, 767, 479];

  const hostResetCss = loadHostResetCss(hostResetMode);
  const compilerSource = fs.readFileSync(COMPILER_BUNDLE, 'utf8');
  const lang = extractLangAttr(rawHtml);
  const pre = preprocessHtmlScripts(rawHtml, scriptMode);

  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 1,
    javaScriptEnabled: scriptMode !== 'none'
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
    await page.exposeFunction('__ohcSetViewportWidth', async (w) => {
      await page.setViewportSize({ width: w, height: 900 });
    });
    await page.exposeFunction('__ohcFetchStylesheet', async (href) => {
      return await fetchCssText(href, offline);
    });

    await page.setContent(pre.html, { waitUntil: 'load', timeout: 25000 });
    if (scriptMode !== 'none') {
      await page.waitForLoadState('networkidle', { timeout: offline ? 1000 : 10000 }).catch(() => {});
      // Give Tailwind CDN JIT a couple frames to inject its generated <style>
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))).catch(() => {});
      await new Promise((r) => setTimeout(r, 120));
    }

    // Inject compiler bundle via evaluate (works even when javaScriptEnabled: false)
    await page.evaluate((src) => {
      const fn = new Function(src);
      fn();
    }, compilerSource);

    const result = await page.evaluate(async (compileOpts) => {
      return await window.OHCCompiler.compile({
        prefix: compileOpts.prefix,
        breakpoints: compileOpts.breakpoints,
        strictBreakpoints: compileOpts.strictBreakpoints,
        keepAuthoredClasses: compileOpts.keepAuthoredClasses,
        scriptsRan: compileOpts.scriptsRan,
        scriptsRemoved: compileOpts.scriptsRemoved,
        scriptsKept: compileOpts.scriptsKept,
        dependsOnScripts: compileOpts.dependsOnScripts,
        hostResetCss: compileOpts.hostResetCss,
        setViewportWidth: (w) => window.__ohcSetViewportWidth(w),
        fetchStylesheet: (href) => window.__ohcFetchStylesheet(href)
      });
    }, {
      prefix,
      breakpoints,
      strictBreakpoints,
      keepAuthoredClasses,
      scriptsRan: scriptMode === 'all',
      scriptsRemoved: pre.scriptsRemoved,
      scriptsKept: pre.scriptsKept,
      dependsOnScripts: pre.dependsOnScripts,
      hostResetCss
    });

    const compiledHtml = buildPreviewDocument({
      lang,
      hostResetCss,
      css: result.css,
      leftoverCss: result.leftoverCss,
      previewHtml: result.previewHtml
    });
    const dialectHtml = buildDialectDocument({
      css: result.css,
      html: result.html
    });

    return {
      ...result,
      compiledHtml,
      dialectHtml
    };
  } finally {
    await context.close();
  }
}

function fixtureToCaseName(fixtureRel) {
  return fixtureRel
    .replace(/\.html?$/i, '')
    .replace(/[\/\\]+/g, '__')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function parseCliArgs(argv) {
  const opts = {
    input: null,
    outDir: null,
    batchDir: null,
    pairsDir: null,
    prefix: 'ohc-',
    scripts: 'tailwind',
    strictBreakpoints: false,
    offline: false,
    hostReset: 'modern',
    keepAuthoredClasses: false,
    only: null,
    help: false
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') { opts.help = true; continue; }
    if (arg === '--no-scripts') { opts.scripts = 'none'; continue; }
    if (arg === '--strict-breakpoints') { opts.strictBreakpoints = true; continue; }
    if (arg === '--offline') { opts.offline = true; continue; }
    if (arg === '--keep-authored-classes') { opts.keepAuthoredClasses = true; continue; }

    let key = arg;
    let val = null;
    const eq = arg.indexOf('=');
    if (eq !== -1 && arg.startsWith('--')) {
      key = arg.slice(0, eq);
      val = arg.slice(eq + 1);
    } else if (arg.startsWith('--')) {
      if (i + 1 >= argv.length) throw new Error('Missing value for ' + arg);
      val = argv[++i];
    } else {
      if (!opts.input) { opts.input = path.resolve(arg); continue; }
      throw new Error('Unexpected argument: ' + arg);
    }

    switch (key) {
      case '--out': opts.outDir = path.resolve(val); break;
      case '--batch': opts.batchDir = path.resolve(val); break;
      case '--pairs': opts.pairsDir = path.resolve(val); break;
      case '--prefix': opts.prefix = val; break;
      case '--scripts': opts.scripts = val; break;
      case '--host-reset': opts.hostReset = val; break;
      case '--only': opts.only = val; break;
      default: throw new Error('Unknown option: ' + key);
    }
  }
  return opts;
}

function printUsage() {
  console.log([
    'Usage:',
    '  node bin/ohc-compile.cjs <input.html> --out <dir> [options]',
    '  node bin/ohc-compile.cjs --batch <fixturesDir> --pairs <outDir> [options]',
    '',
    'Options:',
    '  --prefix <str>               Generated class prefix (default: ohc-)',
    '  --scripts=tailwind|all       Script policy (default: tailwind)',
    '  --no-scripts                 Disable all scripts during load',
    '  --host-reset=modern|classic|none  Preview host reset (default: modern)',
    '  --strict-breakpoints         Use exact band edges (no 1px snapping)',
    '  --offline                    Block external network requests',
    '  --keep-authored-classes      Preserve non-utility authored classes',
    '  --only <substr>              Filter fixtures in --batch mode'
  ].join('\n'));
}

async function runCli() {
  const opts = parseCliArgs(process.argv.slice(2));
  if (opts.help || (!opts.input && !opts.batchDir)) {
    printUsage();
    process.exit(opts.help ? 0 : 1);
  }
  if (!fs.existsSync(COMPILER_BUNDLE)) {
    throw new Error('Missing compiler/ohc-compiler.js. Run: node bin/build-compiler.cjs');
  }

  const browser = await chromium.launch({
    executablePath: process.env.OHC_CHROMIUM || '/usr/bin/chromium',
    headless: true
  });

  try {
    if (opts.batchDir) {
      if (!opts.pairsDir) throw new Error('--pairs <outDir> is required with --batch');
      const indexPath = path.join(opts.batchDir, 'fixture-index.json');
      if (!fs.existsSync(indexPath)) throw new Error('Missing fixture-index.json in ' + opts.batchDir);
      const indexData = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
      const fixtures = indexData.stableHtmlFixtures || [];
      fs.mkdirSync(opts.pairsDir, { recursive: true });

      const batchSummary = [];
      for (let i = 0; i < fixtures.length; i++) {
        const item = fixtures[i];
        const caseName = fixtureToCaseName(item.fixture);
        if (opts.only && !caseName.toLowerCase().includes(opts.only.toLowerCase()) && !item.fixture.toLowerCase().includes(opts.only.toLowerCase())) {
          continue;
        }
        const srcPath = path.join(opts.batchDir, item.fixture);
        const rawHtml = fs.readFileSync(srcPath, 'utf8');
        const caseDir = path.join(opts.pairsDir, caseName);
        fs.mkdirSync(caseDir, { recursive: true });

        // Write source.html with IntersectionObserver stub so reveal-on-scroll reaches final state
        const stubbedSource = injectHeadScript(rawHtml, IO_STUB_SCRIPT);
        fs.writeFileSync(path.join(caseDir, 'source.html'), stubbedSource, 'utf8');

        const t0 = Date.now();
        try {
          const res = await compileHtmlWithBrowser(browser, rawHtml, opts);
          const elapsedMs = Date.now() - t0;
          fs.writeFileSync(path.join(caseDir, 'compiled.html'), res.compiledHtml, 'utf8');
          fs.writeFileSync(path.join(caseDir, 'dialect.html'), res.dialectHtml, 'utf8');
          fs.writeFileSync(path.join(caseDir, 'leftover.css'), res.leftoverCss, 'utf8');
          fs.writeFileSync(path.join(caseDir, 'report.json'), JSON.stringify(res.report, null, 2), 'utf8');
          batchSummary.push({
            fixture: item.fixture,
            caseName,
            ok: true,
            elapsedMs,
            elements: res.report.input.elements,
            classes: res.report.output.classes,
            cssBytes: res.report.output.cssBytes,
            leftoverBytes: res.report.output.leftoverBytes,
            revealFixups: res.report.scripts.revealFixups,
            warnings: res.report.warnings.length
          });
          console.log(`[${batchSummary.length}/${fixtures.length}] OK   ${caseName} (${elapsedMs}ms, ${res.report.input.elements} els, ${res.report.output.classes} cls, ${res.report.output.cssBytes}B css, ${res.report.output.leftoverBytes}B leftover)`);
        } catch (err) {
          const elapsedMs = Date.now() - t0;
          batchSummary.push({
            fixture: item.fixture,
            caseName,
            ok: false,
            elapsedMs,
            error: err && err.stack ? err.stack : String(err)
          });
          console.error(`[${batchSummary.length}/${fixtures.length}] FAIL ${caseName}: ${err && err.message ? err.message : err}`);
        }
      }
      fs.writeFileSync(path.join(opts.pairsDir, 'batch-summary.json'), JSON.stringify(batchSummary, null, 2), 'utf8');
      const failed = batchSummary.filter(x => !x.ok).length;
      console.log(`Batch complete: ${batchSummary.length - failed}/${batchSummary.length} succeeded.`);
      if (failed > 0) process.exitCode = 1;
    } else {
      if (!opts.outDir) throw new Error('--out <dir> is required');
      const rawHtml = fs.readFileSync(opts.input, 'utf8');
      fs.mkdirSync(opts.outDir, { recursive: true });
      const res = await compileHtmlWithBrowser(browser, rawHtml, opts);
      fs.writeFileSync(path.join(opts.outDir, 'compiled.html'), res.compiledHtml, 'utf8');
      fs.writeFileSync(path.join(opts.outDir, 'dialect.html'), res.dialectHtml, 'utf8');
      fs.writeFileSync(path.join(opts.outDir, 'leftover.css'), res.leftoverCss, 'utf8');
      fs.writeFileSync(path.join(opts.outDir, 'report.json'), JSON.stringify(res.report, null, 2), 'utf8');
      console.log(`Compiled ${opts.input} -> ${opts.outDir} (${res.report.output.classes} classes, ${res.report.output.cssBytes}B css, ${res.report.output.leftoverBytes}B leftover, ${res.report.timings.totalMs}ms)`);
    }
  } finally {
    await browser.close();
  }
}

if (require.main === module) {
  runCli().catch((err) => {
    console.error(err && err.stack ? err.stack : err);
    process.exit(1);
  });
}

module.exports = {
  compileHtmlWithBrowser,
  loadHostResetCss,
  preprocessHtmlScripts,
  injectHeadScript,
  buildPreviewDocument,
  buildDialectDocument,
  fixtureToCaseName,
  IO_STUB_SCRIPT,
  SVG_HOST_RULE
};
