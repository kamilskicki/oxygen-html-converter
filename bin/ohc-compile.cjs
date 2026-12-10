#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const { captureImagesInPage, compareImageLists } = require('../tests/visual/image-integrity.cjs');

const ROOT = path.resolve(__dirname, '..');
const COMPILER_BUNDLE = path.join(ROOT, 'compiler', 'ohc-compiler.js');
const ADMIN_SANDBOX_PATH = path.join(ROOT, 'assets', 'js', 'admin-sandbox.js');
const adminSandbox = require(ADMIN_SANDBOX_PATH);
const HOST_MODERN_PATH = path.join(ROOT, 'compiler', 'host', 'modern.css');
const HOST_CLASSIC_PATH = path.join(ROOT, 'compiler', 'host', 'classic.css');
const SVG_HOST_RULE = '';

const IO_STUB_SCRIPT = `<script data-ohc-io-stub>(function(){if(typeof window==='undefined')return;var FakeIO=function(cb){this._cb=cb;};FakeIO.prototype.observe=function(el){var self=this;if(!el||typeof self._cb!=='function')return;Promise.resolve().then(function(){try{var r=el.getBoundingClientRect();self._cb([{target:el,isIntersecting:true,intersectionRatio:1,boundingClientRect:r,intersectionRect:r,rootBounds:null,time:performance.now()}],self);}catch(e){}});};FakeIO.prototype.unobserve=function(){};FakeIO.prototype.disconnect=function(){};FakeIO.prototype.takeRecords=function(){return[];};window.IntersectionObserver=FakeIO;})();</script>`;

const FINAL_STATE_STUB_SCRIPT = `<script data-ohc-final-stub>(function(){
  if (typeof window === 'undefined') return;
  var realST = window.setTimeout.bind(window);
  var realCT = window.clearTimeout.bind(window);
  var realSI = window.setInterval.bind(window);
  var realCI = window.clearInterval.bind(window);
  var realRAF = window.requestAnimationFrame.bind(window);
  var realCAF = window.cancelAnimationFrame.bind(window);
  var realPerfNow = performance.now.bind(performance);
  var realDateNow = Date.now.bind(Date);

  var virtualOffset = 0;
  var stepping = false;
  var frozen = false;
  var nextId = 1;
  var timers = new Map();
  var rafs = new Map();

  function vNow() { return realPerfNow() + virtualOffset; }
  performance.now = function () { return vNow(); };
  Date.now = function () { return Math.floor(realDateNow() + virtualOffset); };

  var FakeIO = function (cb) { this._cb = cb; };
  FakeIO.prototype.observe = function (el) {
    var self = this;
    if (!el || typeof self._cb !== 'function') return;
    Promise.resolve().then(function () {
      try {
        var r = el.getBoundingClientRect();
        self._cb([{ target: el, isIntersecting: true, intersectionRatio: 1, boundingClientRect: r, intersectionRect: r, rootBounds: null, time: vNow() }], self);
      } catch (e) {}
    });
  };
  FakeIO.prototype.unobserve = function () {};
  FakeIO.prototype.disconnect = function () {};
  FakeIO.prototype.takeRecords = function () { return []; };
  window.IntersectionObserver = FakeIO;

  window.setTimeout = function (fn, delay) {
    if (frozen) return 0;
    var args = Array.prototype.slice.call(arguments, 2);
    var d = Math.max(0, Number(delay) || 0);
    var id = nextId++;
    var entry = { id: id, fn: fn, args: args, dueAt: vNow() + d, interval: null, hits: 0, realId: null };
    timers.set(id, entry);
    if (!stepping) {
      entry.realId = realST(function () {
        if (!timers.has(id) || frozen || stepping) return;
        timers.delete(id);
        try { if (typeof fn === 'function') fn.apply(window, args); } catch (e) {}
      }, d);
    }
    return id;
  };
  window.clearTimeout = function (id) {
    var e = timers.get(id);
    if (e) {
      if (e.realId !== null) realCT(e.realId);
      timers.delete(id);
    }
  };
  window.setInterval = function (fn, delay) {
    if (frozen) return 0;
    var args = Array.prototype.slice.call(arguments, 2);
    var d = Math.max(16, Number(delay) || 16);
    var id = nextId++;
    var entry = { id: id, fn: fn, args: args, dueAt: vNow() + d, interval: d, hits: 0, realId: null };
    timers.set(id, entry);
    if (!stepping) {
      entry.realId = realSI(function () {
        if (!timers.has(id) || frozen || stepping) return;
        entry.hits++;
        entry.dueAt = vNow() + d;
        try { if (typeof fn === 'function') fn.apply(window, args); } catch (e) {}
      }, d);
    }
    return id;
  };
  window.clearInterval = function (id) {
    var e = timers.get(id);
    if (e) {
      if (e.realId !== null) realCI(e.realId);
      timers.delete(id);
    }
  };
  window.requestAnimationFrame = function (fn) {
    if (frozen) return 0;
    var id = nextId++;
    var entry = { id: id, fn: fn, realId: null };
    rafs.set(id, entry);
    if (!stepping) {
      entry.realId = realRAF(function () {
        if (!rafs.has(id) || frozen || stepping) return;
        rafs.delete(id);
        try { if (typeof fn === 'function') fn(vNow()); } catch (e) {}
      });
    }
    return id;
  };
  window.cancelAnimationFrame = function (id) {
    var e = rafs.get(id);
    if (e) {
      if (e.realId !== null) realCAF(e.realId);
      rafs.delete(id);
    }
  };

  window.__ohcRealRAF = realRAF;
  window.__ohcRealSetTimeout = realST;
  window.__ohcFastForwardAndFreeze = function (maxVirtualMs, maxSteps) {
    var maxMs = maxVirtualMs || 8000;
    var limitSteps = maxSteps || 300;
    var maxHitsPerInterval = 150;
    // Cancel real handles so virtual clock drives all pending callbacks deterministically
    timers.forEach(function (e) {
      if (e.realId !== null) {
        if (e.interval !== null) realCI(e.realId);
        else realCT(e.realId);
        e.realId = null;
      }
    });
    rafs.forEach(function (e) {
      if (e.realId !== null) {
        realCAF(e.realId);
        e.realId = null;
      }
    });

    stepping = true;
    var startVirtual = vNow();
    var endVirtual = startVirtual + maxMs;
    var steps = 0;

    while (steps < limitSteps) {
      var earliestTimer = Infinity;
      timers.forEach(function (e) {
        if (e.interval !== null && e.hits >= maxHitsPerInterval) return;
        if (e.dueAt < earliestTimer) earliestTimer = e.dueAt;
      });
      var hasRaf = rafs.size > 0;
      var nextRaf = hasRaf ? (vNow() + 50) : Infinity;
      var nextTime = Math.min(earliestTimer, nextRaf);
      if (!Number.isFinite(nextTime) || nextTime > endVirtual) break;

      if (nextTime > vNow()) {
        virtualOffset += (nextTime - vNow());
      }
      var curNow = vNow();

      var due = [];
      timers.forEach(function (e) {
        if (e.interval !== null && e.hits >= maxHitsPerInterval) return;
        if (e.dueAt <= curNow + 0.001) due.push(e);
      });
      due.sort(function (a, b) { return a.dueAt - b.dueAt || a.id - b.id; });
      for (var i = 0; i < due.length; i++) {
        var te = due[i];
        if (!timers.has(te.id)) continue;
        if (te.interval === null) {
          timers.delete(te.id);
        } else {
          te.hits++;
          te.dueAt = curNow + te.interval;
        }
        try { if (typeof te.fn === 'function') te.fn.apply(window, te.args); } catch (err) {}
      }

      if (rafs.size > 0) {
        var rafBatch = Array.from(rafs.values());
        rafs.clear();
        for (var j = 0; j < rafBatch.length; j++) {
          try { if (typeof rafBatch[j].fn === 'function') rafBatch[j].fn(vNow()); } catch (err) {}
        }
      }
      steps++;
    }

    stepping = false;
    frozen = true;
    var remTimers = timers.size;
    var remRafs = rafs.size;
    timers.clear();
    rafs.clear();

    if (window.lucide && typeof window.lucide.createIcons === 'function') {
      try { window.lucide.createIcons(); } catch (e) {}
    }
    if (window.feather && typeof window.feather.replace === 'function') {
      try { window.feather.replace(); } catch (e) {}
    }
    return {
      steps: steps,
      advancedMs: Math.round(vNow() - startVirtual),
      remainingTimers: remTimers,
      remainingRafs: remRafs
    };
  };
})();</script>`;

const fetchCache = new Map();

function loadHostResetCss(mode) {
  if (mode === 'none') return '';
  if (mode === 'classic') {
    return fs.readFileSync(HOST_CLASSIC_PATH, 'utf8');
  }
  return fs.readFileSync(HOST_MODERN_PATH, 'utf8');
}

const CLI_EXTRA_ICON_HOST_PATTERNS = {
  'cdnjs.cloudflare.com': [
    /^\/ajax\/libs\/(?:lucide|feather-icons)\/[0-9a-zA-Z._-]+\/[a-zA-Z0-9._-]+\.js$/i
  ],
  'code.iconify.design': [
    /^\/(?:iconify-icon\/)?[0-9a-zA-Z._-]+\/[a-zA-Z0-9._-]+\.js$/i
  ],
  'kit.fontawesome.com': [
    /^\/[a-zA-Z0-9_-]+\.js$/i
  ]
};

function isTailwindLoaderSrc(src) {
  const cls = adminSandbox.classifyTailwindModeScriptSrc(src);
  return cls !== null && cls.kind === 'tailwind';
}

function isIconHydrationLoaderSrc(src) {
  if (!src || typeof src !== 'string') return false;
  const cls = adminSandbox.classifyTailwindModeScriptSrc(src);
  if (cls !== null && cls.kind === 'icon') return true;
  const trimmed = normalizeCliUrl(src);
  if (!trimmed) return false;
  try {
    const u = new URL(trimmed);
    if (u.protocol !== 'https:' || u.username || u.password || u.port || u.search) {
      return false;
    }
    const host = u.hostname.toLowerCase();
    const pathname = u.pathname || '/';
    if (pathname.includes('..') || pathname.includes('%') || pathname.includes('\\')) {
      return false;
    }
    const patterns = CLI_EXTRA_ICON_HOST_PATTERNS[host];
    if (!patterns) return false;
    return patterns.some((re) => re.test(pathname));
  } catch (e) {
    return false;
  }
}

function isIconInitInlineScript(body) {
  if (!body || !body.trim()) return false;
  const trimmed = body.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '').trim();
  if (!trimmed) return false;
  return /^(?:(?:window\.)?lucide\.createIcons\([^()]*\)|(?:window\.)?feather\.replace\([^()]*\))\s*;?$/.test(trimmed);
}

function isTailwindConfigInlineScript(body) {
  return adminSandbox.isTailwindConfigInlineScript(body);
}

function parseOpenTagAttrs(attrsSlice) {
  const attrs = [];
  let selfClosing = false;
  let pos = 0;
  const len = attrsSlice.length;

  while (pos < len) {
    while (pos < len && /\s/.test(attrsSlice[pos])) pos++;
    if (pos >= len) break;

    if (attrsSlice[pos] === '/') {
      let look = pos + 1;
      while (look < len && /\s/.test(attrsSlice[look])) look++;
      if (look >= len) {
        selfClosing = true;
        break;
      }
      // HTML5 treats '/' outside attribute values as an attribute separator (e.g. <img/onerror=...>)
      pos++;
      continue;
    }

    const attrStart = pos;
    while (pos < len && !/[\s=/>]/.test(attrsSlice[pos])) pos++;
    if (pos === attrStart) {
      pos++;
      continue;
    }
    const name = attrsSlice.slice(attrStart, pos);
    const nameLower = name.toLowerCase();

    while (pos < len && /\s/.test(attrsSlice[pos])) pos++;
    let value = '';
    if (pos < len && attrsSlice[pos] === '=') {
      pos++;
      while (pos < len && /\s/.test(attrsSlice[pos])) pos++;
      if (pos < len && (attrsSlice[pos] === '"' || attrsSlice[pos] === "'")) {
        const q = attrsSlice[pos++];
        const valStart = pos;
        while (pos < len && attrsSlice[pos] !== q) pos++;
        value = attrsSlice.slice(valStart, pos);
        if (pos < len) pos++;
      } else {
        const valStart = pos;
        while (pos < len && !/[\s>]/.test(attrsSlice[pos])) pos++;
        value = attrsSlice.slice(valStart, pos);
      }
    }

    attrs.push({
      name,
      nameLower,
      value,
      raw: attrsSlice.slice(attrStart, pos).trim()
    });
  }

  return { attrs, selfClosing };
}

function stripUnsafeAttrsFromOpenTag(rawTagName, attrsSlice, hasCloseBracket) {
  const { attrs, selfClosing } = parseOpenTagAttrs(attrsSlice);
  const kept = [];
  for (let idx = 0; idx < attrs.length; idx++) {
    const lower = attrs[idx].nameLower;
    if (lower.startsWith('on') || lower === 'srcdoc') continue;
    kept.push(attrs[idx].raw);
  }
  const attrPart = kept.length > 0 ? ' ' + kept.join(' ') : '';
  const suffix = selfClosing ? ' /' : '';
  return '<' + rawTagName + attrPart + suffix + (hasCloseBracket ? '>' : '');
}

function preprocessHtmlScripts(html, scriptMode) {
  let removed = 0;
  let kept = 0;
  let dependsOnScripts = false;

  if (scriptMode === 'all') {
    const scriptMatches = html.match(/<script\b/gi);
    kept = scriptMatches ? scriptMatches.length : 0;
    return {
      html: injectHeadScript(html, FINAL_STATE_STUB_SCRIPT),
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
    const rawTagName = html.slice(i + 1, j);
    const attrs = html.slice(j, k);

    if (tagName === 'script') {
      const closeMatch = /<\/script\s*>/i.exec(html.slice(tagEnd));
      const bodyEnd = closeMatch ? tagEnd + closeMatch.index : len;
      const body = html.slice(tagEnd, bodyEnd);
      const fullEnd = closeMatch ? bodyEnd + closeMatch[0].length : len;

      const parsedScriptAttrs = parseOpenTagAttrs(attrs).attrs;
      const typeAttr = parsedScriptAttrs.find((a) => a.nameLower === 'type');
      const srcAttr = parsedScriptAttrs.find((a) => a.nameLower === 'src');
      const typeVal = typeAttr ? typeAttr.value.trim().toLowerCase() : '';
      const srcVal = srcAttr ? srcAttr.value.trim() : '';

      let keep = false;
      if (scriptMode === 'tailwind' && (!typeVal || typeVal === 'text/javascript' || typeVal === 'application/javascript' || typeVal === 'module')) {
        if (
          (srcVal && (isTailwindLoaderSrc(srcVal) || isIconHydrationLoaderSrc(srcVal))) ||
          (!srcVal && (isTailwindConfigInlineScript(body) || isIconInitInlineScript(body)))
        ) {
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

    // Strip on* and srcdoc attributes from regular opening tags via linear attribute parser
    out += stripUnsafeAttrsFromOpenTag(rawTagName, attrs, k < len);
    i = tagEnd;
  }

  return { html: out, scriptsRemoved: removed, scriptsKept: kept, dependsOnScripts };
}

function injectHeadScript(html, scriptTag) {
  const headMatch = /<head\b[^<>]*>/i.exec(html);
  if (headMatch) {
    const idx = headMatch.index + headMatch[0].length;
    return html.slice(0, idx) + '\n' + scriptTag + '\n' + html.slice(idx);
  }
  const htmlMatch = /<html\b[^<>]*>/i.exec(html);
  if (htmlMatch) {
    const idx = htmlMatch.index + htmlMatch[0].length;
    return html.slice(0, idx) + '<head>' + scriptTag + '</head>' + html.slice(idx);
  }
  return scriptTag + '\n' + html;
}

function extractLangAttr(html) {
  const m = /<html\b[^<>]*\blang\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(html);
  return m ? (m[1] || m[2] || m[3] || 'en') : 'en';
}

function buildPreviewDocument({ lang, hostResetCss, css, leftoverCss, html, previewHtml }) {
  const safeLang = String(lang || 'en').replace(/["<>]/g, '');
  const hostBlock = hostResetCss || '';
  const bodyHtml = typeof html === 'string' ? html : (previewHtml || '');
  const parts = [
    `<!doctype html><html lang="${safeLang}"><head><meta charset="utf-8">`,
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<style data-ohc-host>${hostBlock}</style>`,
    `<style data-ohc-dialect>${css || ''}</style>`
  ];
  if (leftoverCss && leftoverCss.trim()) {
    parts.push(`<style data-ohc-leftover>${leftoverCss}</style>`);
  }
  parts.push(`</head><body><main id="oxy-main">${bodyHtml}</main></body></html>`);
  return parts.join('\n');
}

function buildDialectDocument({ css, html }) {
  return `<style>${css || ''}</style>\n${html || ''}`;
}

function normalizeCliUrl(raw) {
  if (!raw || typeof raw !== 'string') return '';
  const t = raw.trim();
  if (t.startsWith('//') && t.length > 2 && t[2] !== '/') return 'https:' + t;
  return t;
}

function isNonRoutableExampleHost(urlStr) {
  try {
    const u = new URL(urlStr);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
    const h = u.hostname.toLowerCase();
    return h === 'example' || h === 'invalid' || h === 'test' ||
      h.endsWith('.example') || h.endsWith('.invalid') || h.endsWith('.test');
  } catch (e) {
    return false;
  }
}

async function fetchCssText(url, offline, failedOut, blockedOfflineOut) {
  const normUrl = normalizeCliUrl(url);
  if (!normUrl) return null;
  if (fetchCache.has(normUrl)) return fetchCache.get(normUrl);
  if (offline && /^https?:/i.test(normUrl)) {
    if (blockedOfflineOut) blockedOfflineOut.push({ kind: 'stylesheet', url: normUrl, reason: 'blocked (offline)' });
    return null;
  }
  if (normUrl.startsWith('file://')) {
    try {
      const p = new URL(normUrl).pathname;
      const txt = fs.readFileSync(decodeURIComponent(p), 'utf8');
      fetchCache.set(normUrl, txt);
      return txt;
    } catch (e) {
      if (failedOut) failedOut.push({ kind: 'stylesheet', url: normUrl, reason: e && e.message ? e.message : 'File read error' });
      return null;
    }
  }
  if (!/^https?:/i.test(normUrl)) return null;
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 8000);
    const resp = await fetch(normUrl, {
      signal: ctrl.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36'
      }
    });
    clearTimeout(timer);
    if (!resp.ok) {
      if (failedOut) failedOut.push({ kind: 'stylesheet', url: normUrl, reason: 'HTTP ' + resp.status });
      return null;
    }
    const txt = await resp.text();
    fetchCache.set(normUrl, txt);
    return txt;
  } catch (e) {
    if (failedOut) failedOut.push({ kind: 'stylesheet', url: normUrl, reason: e && e.message ? e.message : 'Network error' });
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
  const baseUrl = typeof opts.baseUrl === 'string' && opts.baseUrl.trim() ? opts.baseUrl.trim() : null;

  const hostResetCss = typeof opts.hostResetCss === 'string'
    ? opts.hostResetCss
    : loadHostResetCss(hostResetMode);
  const compilerSource = fs.readFileSync(COMPILER_BUNDLE, 'utf8');
  const adminSandboxSource = fs.readFileSync(ADMIN_SANDBOX_PATH, 'utf8');

  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 1,
    javaScriptEnabled: scriptMode !== 'none'
  });

  try {
    const failedResources = [];
    const seenFailed = new Set();
    function recordFailed(kind, url, reason) {
      const norm = normalizeCliUrl(url);
      if (!norm || /^(?:about|data|blob):/i.test(norm)) return;
      const key = kind + '|' + norm;
      if (seenFailed.has(key)) return;
      seenFailed.add(key);
      failedResources.push({ kind, url: norm, reason: reason || 'Failed to load' });
    }

    const blockedOfflineResources = [];
    const seenBlockedOffline = new Set();
    const offlineAbortedUrls = new Set();
    function recordBlockedOffline(kind, url, reason) {
      const norm = normalizeCliUrl(url);
      if (!norm || /^(?:about|data|blob):/i.test(norm)) return;
      const key = kind + '|' + norm;
      if (seenBlockedOffline.has(key)) return;
      seenBlockedOffline.add(key);
      blockedOfflineResources.push({ kind, url: norm, reason: reason || 'blocked (offline)' });
    }

    if (offline) {
      await context.route('**/*', (route) => {
        const req = route.request();
        const reqUrl = req.url();
        if (reqUrl.startsWith('file:') || reqUrl.startsWith('data:') || reqUrl.startsWith('about:')) {
          return route.continue();
        }
        const norm = normalizeCliUrl(reqUrl);
        if (norm) offlineAbortedUrls.add(norm);
        const rType = req.resourceType();
        if (rType === 'stylesheet' || rType === 'script' || rType === 'font') {
          recordBlockedOffline(rType, reqUrl, 'blocked (offline)');
        }
        return route.abort('blockedbyclient');
      });
    }

    const page = await context.newPage();

    // M6: Preprocess source HTML using the shared DOM-based preprocessor (assets/js/admin-sandbox.js)
    // inside the inert about:blank page BEFORE loading into the page DOM. Strips <base>,
    // <meta http-equiv=refresh>, on* attributes, srcdoc, and disallowed scripts safely via DOM APIs.
    const pre = await page.evaluate(({ sandboxSrc, html, mode }) => {
      const fn = new Function(sandboxSrc);
      fn();
      const api = window.OHCAdminSandbox;
      const prepared = api.prepareSourceDocument(html, mode);
      const serialized = api.serializeDocument(prepared.doc);
      try { delete window.OHCAdminSandbox; } catch (e) {}
      return {
        html: serialized,
        lang: prepared.lang || 'en',
        dir: prepared.dir || '',
        scriptsRemoved: prepared.scriptsRemoved || 0,
        scriptsKept: prepared.scriptsKept || 0,
        dependsOnScripts: Boolean(prepared.dependsOnScripts),
        tailwindExpected: Boolean(prepared.tailwindExpected),
        tailwindScriptUrl: prepared.tailwindScriptUrl || ''
      };
    }, { sandboxSrc: adminSandboxSource, html: String(rawHtml || ''), mode: scriptMode });

    const lang = pre.lang || extractLangAttr(rawHtml);
    const loadHtml = scriptMode === 'all'
      ? injectHeadScript(pre.html, FINAL_STATE_STUB_SCRIPT)
      : pre.html;

    let navigatedAwayUrl = null;
    let rejectNav = null;
    const navAbortPromise = new Promise((_, reject) => {
      rejectNav = reject;
    });
    navAbortPromise.catch(() => {});

    const triggerNavAbort = (u) => {
      if (!u || u === 'about:blank' || u === 'about:srcdoc') return;
      if (!navigatedAwayUrl) {
        navigatedAwayUrl = u;
        if (rejectNav) {
          rejectNav(new Error(`Source page navigated away or loaded an error page (${u}); compilation aborted.`));
        }
      }
    };

    page.on('framenavigated', (frame) => {
      if (frame === page.mainFrame()) {
        triggerNavAbort(frame.url());
      }
    });
    page.on('request', (req) => {
      if (req.isNavigationRequest() && req.frame() === page.mainFrame()) {
        triggerNavAbort(req.url());
      }
    });
    page.on('requestfailed', (req) => {
      const rType = req.resourceType();
      if (rType === 'stylesheet' || rType === 'script' || rType === 'font') {
        const normUrl = normalizeCliUrl(req.url());
        if (offline && normUrl && offlineAbortedUrls.has(normUrl)) {
          recordBlockedOffline(rType, req.url(), 'blocked (offline)');
          return;
        }
        const failure = req.failure();
        recordFailed(rType, req.url(), (failure && failure.errorText) || 'Request failed');
      }
    });
    page.on('response', (resp) => {
      const status = resp.status();
      if (status >= 400) {
        const rType = resp.request().resourceType();
        if (rType === 'stylesheet' || rType === 'script' || rType === 'font') {
          recordFailed(rType, resp.url(), 'HTTP ' + status);
        }
      }
    });

    await page.exposeFunction('__ohcSetViewportWidth', async (w) => {
      await page.setViewportSize({ width: w, height: 900 });
    });
    await page.exposeFunction('__ohcFetchStylesheet', async (href) => {
      const localFails = [];
      const localBlocked = [];
      const txt = await fetchCssText(href, offline, localFails, localBlocked);
      for (const f of localFails) recordFailed(f.kind, f.url, f.reason);
      for (const b of localBlocked) recordBlockedOffline(b.kind, b.url, b.reason);
      return txt;
    });

    await Promise.race([
      page.setContent(loadHtml, { waitUntil: 'domcontentloaded', timeout: 25000 }),
      navAbortPromise
    ]);
    await Promise.race([
      page.waitForLoadState('load', { timeout: offline ? 1500 : 12000 }).catch(() => {}),
      navAbortPromise
    ]);

    const assertNotNavigated = async () => {
      const curUrl = page.url();
      if (navigatedAwayUrl || (curUrl && curUrl !== 'about:blank' && curUrl !== 'about:srcdoc')) {
        throw new Error(`Source page navigated away or loaded an error page (${navigatedAwayUrl || curUrl}); compilation aborted.`);
      }
      const isNetError = await page.evaluate(() => {
        try {
          const b = Object.getOwnPropertyDescriptor(Document.prototype, 'body').get.call(document);
          if (b && b.classList && b.classList.contains('neterror')) return true;
          if (Document.prototype.getElementById.call(document, 'main-frame-error')) return true;
        } catch (e) {}
        return false;
      }).catch(() => false);
      if (isNetError) {
        throw new Error('Source page rendered a browser network error page; compilation aborted.');
      }
    };

    await assertNotNavigated();

    let finalStateCapture = null;
    if (scriptMode === 'all') {
      await page.waitForLoadState('networkidle', { timeout: offline ? 1000 : 10000 }).catch(() => {});
      await assertNotNavigated();
      // Allow initial IO microtasks and boot timers to fire, then fast-forward virtual clock & freeze
      await page.evaluate(() => new Promise((r) => (window.__ohcRealSetTimeout || setTimeout)(r, 50))).catch(() => {});
      await assertNotNavigated();
      finalStateCapture = await page.evaluate(() => {
        if (typeof window.__ohcFastForwardAndFreeze === 'function') {
          return window.__ohcFastForwardAndFreeze(8000, 300);
        }
        return null;
      }).catch(() => null);
      await assertNotNavigated();
      // Let Tailwind CDN / layout settle after final-state DOM mutations using real rAF/timer
      await page.evaluate(() => new Promise((r) => {
        const raf = window.__ohcRealRAF || requestAnimationFrame;
        const st = window.__ohcRealSetTimeout || setTimeout;
        raf(() => raf(() => st(r, 80)));
      })).catch(() => {});
      await assertNotNavigated();
    } else if (scriptMode === 'tailwind') {
      await page.waitForLoadState('networkidle', { timeout: offline ? 1000 : 10000 }).catch(() => {});
      await assertNotNavigated();
      // Safely hydrate allowlisted icon libraries (lucide / feather) if loaded
      await page.evaluate(() => {
        if (window.lucide && typeof window.lucide.createIcons === 'function') {
          try { window.lucide.createIcons(); } catch (e) {}
        }
        if (window.feather && typeof window.feather.replace === 'function') {
          try { window.feather.replace(); } catch (e) {}
        }
      }).catch(() => {});
      // Give Tailwind CDN JIT a couple frames to inject CSS for any hydrated SVG icons
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))).catch(() => {});
      await new Promise((r) => setTimeout(r, 120));
      await assertNotNavigated();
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
        scriptsPolicy: compileOpts.scriptsPolicy,
        scriptsRemoved: compileOpts.scriptsRemoved,
        scriptsKept: compileOpts.scriptsKept,
        dependsOnScripts: compileOpts.dependsOnScripts,
        tailwindExpected: compileOpts.tailwindExpected,
        tailwindScriptUrl: compileOpts.tailwindScriptUrl,
        offline: compileOpts.offline,
        failedResources: compileOpts.failedResources,
        blockedOfflineResources: compileOpts.blockedOfflineResources,
        baseUrl: compileOpts.baseUrl,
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
      scriptsPolicy: scriptMode,
      scriptsRemoved: pre.scriptsRemoved,
      scriptsKept: pre.scriptsKept,
      dependsOnScripts: pre.dependsOnScripts,
      tailwindExpected: pre.tailwindExpected,
      tailwindScriptUrl: pre.tailwindScriptUrl,
      offline,
      failedResources,
      blockedOfflineResources,
      baseUrl,
      hostResetCss
    });

    // Merge any fetchStylesheet failures or offline-blocked entries recorded during compile()
    if (result && result.report && Array.isArray(result.report.failedResources)) {
      const reportSeen = new Set(result.report.failedResources.map((f) => `${f.kind}|${f.url}`));
      for (const f of failedResources) {
        const k = `${f.kind}|${f.url}`;
        if (!reportSeen.has(k)) {
          reportSeen.add(k);
          result.report.failedResources.push(f);
        }
      }
    }
    if (result && result.report) {
      if (!Array.isArray(result.report.blockedOfflineResources)) {
        result.report.blockedOfflineResources = [];
      }
      const blockedSeen = new Set(result.report.blockedOfflineResources.map((b) => `${b.kind}|${b.url}`));
      for (const b of blockedOfflineResources) {
        const k = `${b.kind}|${b.url}`;
        if (!blockedSeen.has(k)) {
          blockedSeen.add(k);
          result.report.blockedOfflineResources.push(b);
        }
      }
    }

    if (finalStateCapture && result && result.report && result.report.scripts) {
      result.report.scripts.finalStateCapture = finalStateCapture;
    }

    // L1: ONE unified HTML output — preview derives directly from the real dialect HTML.
    const compiledHtml = buildPreviewDocument({
      lang,
      hostResetCss,
      css: result.css,
      leftoverCss: result.leftoverCss,
      html: result.html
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

const COMPUTED_GATE_PROPS = [
  'display', 'position', 'top', 'right', 'bottom', 'left',
  'width', 'height', 'min-width', 'min-height', 'max-width', 'max-height',
  'margin-top', 'margin-right', 'margin-bottom', 'margin-left',
  'padding-top', 'padding-right', 'padding-bottom', 'padding-left',
  'border-top-width', 'border-right-width', 'border-bottom-width', 'border-left-width',
  'border-top-style', 'border-right-style', 'border-bottom-style', 'border-left-style',
  'border-top-color', 'border-right-color', 'border-bottom-color', 'border-left-color',
  'border-top-left-radius', 'border-top-right-radius', 'border-bottom-right-radius', 'border-bottom-left-radius',
  'font-family', 'font-size', 'font-weight', 'font-style',
  'line-height', 'letter-spacing', 'text-align', 'text-transform',
  'text-decoration-line', 'text-decoration-style', 'text-decoration-color',
  'color', 'background-color', 'background-image', 'opacity',
  'flex-direction', 'flex-wrap', 'justify-content', 'align-items', 'align-content',
  'align-self', 'flex-grow', 'flex-shrink', 'flex-basis', 'order',
  'grid-template-columns', 'grid-template-rows', 'grid-auto-flow',
  'grid-column-start', 'grid-column-end', 'grid-row-start', 'grid-row-end',
  'justify-items', 'justify-self',
  'row-gap', 'column-gap',
  'overflow-x', 'overflow-y', 'z-index', 'transform', 'box-shadow',
  'list-style-type', 'white-space', 'visibility', 'object-fit'
];

const VERIFY_STABILIZE_CSS =
  '*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important;scroll-behavior:auto!important}';

const VERIFY_SKIP_TAGS = [
  'script', 'style', 'link', 'meta', 'base', 'title', 'noscript', 'template',
  'iframe', 'foreignobject', 'applet', 'frame', 'frameset', 'object', 'embed'
];

function normalizeBoxShadowForCompare(val) {
  if (!val || val === 'none') return 'none';
  // Drop transparent zero-offset zero-blur zero-spread shadow layers (e.g. Tailwind 0 0 #0000)
  const layers = [];
  let start = 0;
  let depth = 0;
  for (let i = 0; i < val.length; i++) {
    const ch = val[i];
    if (ch === '(') depth++;
    else if (ch === ')' && depth > 0) depth--;
    else if (ch === ',' && depth === 0) {
      layers.push(val.slice(start, i).trim());
      start = i + 1;
    }
  }
  layers.push(val.slice(start).trim());
  const kept = layers.filter(l => !/^rgba\(\s*0\s*,\s*0\s*,\s*0\s*,\s*0\s*\)\s+0px\s+0px\s+0px\s+0px(?:\s+inset)?$/i.test(l));
  return kept.length === 0 ? 'none' : kept.join(', ');
}

function normalizeFontFamilyForCompare(val) {
  if (!val) return '';
  return val
    .split(',')
    .map(p => {
      const t = p.trim();
      const m = /^["']([a-zA-Z0-9_-]+)["']$/.exec(t);
      return m ? m[1] : t;
    })
    .join(', ');
}

function pxListsApproximatelyEqual(a, b, tolPx) {
  const pa = a.trim().split(/\s+/);
  const pb = b.trim().split(/\s+/);
  if (pa.length !== pb.length) return false;
  for (let i = 0; i < pa.length; i++) {
    if (pa[i] === pb[i]) continue;
    const ma = /^(-?\d+(?:\.\d+)?)px$/.exec(pa[i]);
    const mb = /^(-?\d+(?:\.\d+)?)px$/.exec(pb[i]);
    if (!ma || !mb) return false;
    if (Math.abs(parseFloat(ma[1]) - parseFloat(mb[1])) > tolPx) return false;
  }
  return true;
}

function isComputedPropEqual(prop, sv, cv, srcStyles, cmpStyles, isSvgWrapper, uaDefaultFont) {
  if (sv === cv) return true;
  if (isSvgWrapper) {
    if (prop === 'display' && sv === 'inline' && cv === 'inline-flex') return true;
    if (prop === 'overflow-x' || prop === 'overflow-y') return true;
  }
  // Zero-width borders are invisible no-ops: style & color only matter when width > 0 on either side
  const borderMatch = /^border-(top|right|bottom|left)-(style|color)$/.exec(prop);
  if (borderMatch) {
    const wProp = 'border-' + borderMatch[1] + '-width';
    if (srcStyles[wProp] === '0px' && cmpStyles[wProp] === '0px') return true;
  }
  // Text-decoration style/color only matter when text-decoration-line is not none on either side
  if (prop === 'text-decoration-style' || prop === 'text-decoration-color') {
    if (srcStyles['text-decoration-line'] === 'none' && cmpStyles['text-decoration-line'] === 'none') return true;
  }
  if (prop === 'box-shadow') {
    if (normalizeBoxShadowForCompare(sv) === normalizeBoxShadowForCompare(cv)) return true;
  }
  if (prop === 'font-family') {
    const ns = normalizeFontFamilyForCompare(sv);
    const nc = normalizeFontFamilyForCompare(cv);
    if (ns === nc) return true;
    const uaNorm = uaDefaultFont ? normalizeFontFamilyForCompare(uaDefaultFont) : '';
    const isUaDefaultSerif = (v) => {
      if (uaNorm && v === uaNorm) return true;
      const unq = String(v || '').replace(/^["']|["']$/g, '').trim();
      return /^(?:Times New Roman|Times|DejaVu Serif|Liberation Serif|Noto Serif)$/i.test(unq);
    };
    if ((isUaDefaultSerif(ns) && nc === 'serif') || (ns === 'serif' && isUaDefaultSerif(nc))) return true;
  }
  if (prop === 'transform') {
    const normT = (t) => (t === 'matrix(1, 0, 0, 1, 0, 0)' ? 'none' : t);
    if (normT(sv) === normT(cv)) return true;
  }
  // Sub-pixel float tolerance (<= 0.15px) for numeric px values/lists
  if (sv && cv && sv.includes('px') && cv.includes('px') && pxListsApproximatelyEqual(sv, cv, 0.15)) {
    return true;
  }
  return false;
}

function swapCompiledHostReset(compiledHtml, hostResetCss) {
  const hostBlock = hostResetCss || '';
  return compiledHtml.replace(
    /(<style\s+data-ohc-host\b[^>]*>)([\s\S]*?)(<\/style>)/i,
    (_, open, _inner, close) => open + hostBlock + close
  );
}

async function waitForImagesToSettle(page, timeoutMs = 4000) {
  // Force eager loading on lazy images and flush layout so srcset/<picture> switches initiate loads.
  await page.evaluate(() => {
    for (const img of Array.from(document.images)) {
      if (img.loading === 'lazy') {
        img.removeAttribute('loading');
        img.loading = 'eager';
      }
    }
    void document.documentElement.offsetHeight;
  }).catch(() => {});
  // Drive polling from Node rather than page rAF/event listeners because compiled pages run with javaScriptEnabled:false.
  await new Promise((r) => setTimeout(r, 30));
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const pending = await page.evaluate(() => {
      let count = 0;
      for (const img of Array.from(document.images)) {
        if (!img.complete) count++;
      }
      return count;
    }).catch(() => 0);
    if (pending === 0) break;
    await new Promise((r) => setTimeout(r, 25));
  }
  await Promise.race([
    page.evaluate(() => {
      const decodes = [];
      for (const img of Array.from(document.images)) {
        if (img.complete && img.naturalWidth > 0 && typeof img.decode === 'function') {
          decodes.push(img.decode().catch(() => {}));
        }
      }
      return Promise.all(decodes).then(() => true);
    }).catch(() => false),
    new Promise((r) => setTimeout(r, Math.min(1500, timeoutMs)))
  ]);
  await new Promise((r) => setTimeout(r, 20));
  await page.evaluate(() => { void document.documentElement.offsetHeight; }).catch(() => {});
}

async function captureDocumentStylesAtWidths(browser, htmlOrPath, widths, opts = {}) {
  const { javaScriptEnabled, offline, isCompiled, isFilePath, hostResetOverrideCss, sharedFailedUrls } = opts;
  const ctx = await browser.newContext({
    viewport: { width: widths[0] || 1440, height: 900 },
    deviceScaleFactor: 1,
    javaScriptEnabled: Boolean(javaScriptEnabled)
  });
  try {
    await ctx.route('**/*', (route) => {
      const reqUrl = route.request().url();
      if (reqUrl.startsWith('file:') || reqUrl.startsWith('data:') || reqUrl.startsWith('about:')) {
        return route.continue();
      }
      if (offline || isNonRoutableExampleHost(reqUrl) || (sharedFailedUrls && sharedFailedUrls.has(reqUrl))) {
        if (sharedFailedUrls) sharedFailedUrls.add(reqUrl);
        return route.abort('blockedbyclient');
      }
      return route.continue();
    });
    const page = await ctx.newPage();
    if (sharedFailedUrls && !isCompiled) {
      page.on('requestfailed', (req) => {
        const u = req.url();
        if (u && !u.startsWith('file:') && !u.startsWith('data:') && !u.startsWith('about:')) {
          sharedFailedUrls.add(u);
        }
      });
      page.on('response', (resp) => {
        if (resp.status() >= 400) {
          const u = resp.url();
          if (u && !u.startsWith('file:') && !u.startsWith('data:') && !u.startsWith('about:')) {
            sharedFailedUrls.add(u);
          }
        }
      });
    }
    if (isFilePath && !hostResetOverrideCss) {
      const { pathToFileURL } = require('url');
      await page.goto(pathToFileURL(htmlOrPath).href, { waitUntil: 'domcontentloaded', timeout: 25000 });
      await page.waitForLoadState('load', { timeout: offline ? 1500 : 12000 }).catch(() => {});
    } else {
      let html = isFilePath ? fs.readFileSync(htmlOrPath, 'utf8') : htmlOrPath;
      if (isCompiled && typeof hostResetOverrideCss === 'string') {
        html = swapCompiledHostReset(html, hostResetOverrideCss);
      }
      await page.setContent(html, { waitUntil: 'domcontentloaded', timeout: 25000 });
      await page.waitForLoadState('load', { timeout: offline ? 1500 : 12000 }).catch(() => {});
    }

    await page.evaluate((css) => {
      const st = document.createElement('style');
      st.setAttribute('data-ohc-harness', '1');
      st.textContent = css;
      (document.head || document.documentElement).appendChild(st);
      for (const img of Array.from(document.images)) {
        if (img.loading === 'lazy') {
          img.removeAttribute('loading');
          img.loading = 'eager';
        }
      }
    }, VERIFY_STABILIZE_CSS);

    await page.waitForLoadState('networkidle', { timeout: offline ? 800 : 8000 }).catch(() => {});
    await page.evaluate(() => (document.fonts ? Promise.race([document.fonts.ready, new Promise(r => setTimeout(r, 3000))]) : true)).catch(() => {});
    const hasImages = await page.evaluate(() => document.images.length > 0).catch(() => false);
    if (hasImages) {
      await waitForImagesToSettle(page, offline ? 1000 : 4000);
    }
    if (javaScriptEnabled) {
      await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))).catch(() => {});
      await new Promise(r => setTimeout(r, 80));
    }

    const uaDefaultFont = await page.evaluate(() => {
      try {
        const probe = document.createElement('span');
        probe.style.cssText = 'all:initial;position:fixed;visibility:hidden;pointer-events:none;';
        (document.body || document.documentElement).appendChild(probe);
        const ff = window.getComputedStyle(probe).fontFamily || '';
        probe.remove();
        return ff;
      } catch (e) {
        return '';
      }
    }).catch(() => '');

    const byWidth = {};
    const imagesByWidth = {};
    Object.defineProperty(byWidth, '__uaDefaultFont', { value: uaDefaultFont, enumerable: false });
    Object.defineProperty(byWidth, '__images', { value: imagesByWidth, enumerable: false });
    for (const w of widths) {
      await page.setViewportSize({ width: w, height: 900 });
      if (hasImages) {
        await waitForImagesToSettle(page, offline ? 1000 : 3000);
      } else {
        await page.evaluate(() => { void document.documentElement.offsetHeight; }).catch(() => {});
      }
      const snap = await page.evaluate(({ props, skipTags, compiledMode }) => {
        const skip = new Set(skipTags);
        const out = [];
        let docOrder = 0;
        function walk(node, insideSvg) {
          const kids = node.children;
          if (!kids) return;
          for (let i = 0; i < kids.length; i++) {
            const el = kids[i];
            const tag = (el.tagName || '').toLowerCase();
            if (skip.has(tag)) continue;
            if (el.hasAttribute && (el.hasAttribute('data-ohc-host') || el.hasAttribute('data-ohc-harness'))) continue;
            const idx = docOrder++;
            if (!insideSvg) {
              const cs = window.getComputedStyle(el);
              const styles = {};
              for (let p = 0; p < props.length; p++) {
                styles[props[p]] = cs.getPropertyValue(props[p]);
              }
              out.push({
                idx,
                tag,
                id: el.id || '',
                kids: el.children ? el.children.length : 0,
                txt: (el.textContent || '').trim().slice(0, 16),
                cls: el.getAttribute('class') || '',
                hasNoAttrs: el.attributes ? el.attributes.length === 0 : false,
                parentTag: (el.parentElement && el.parentElement.tagName || '').toLowerCase(),
                styles
              });
            }
            walk(el, insideSvg || tag === 'svg');
          }
        }
        const root = compiledMode
          ? (document.querySelector('main#oxy-main > div') || document.querySelector('main#oxy-main') || document.body)
          : document.body;
        if (root) walk(root, false);
        return out;
      }, { props: COMPUTED_GATE_PROPS, skipTags: VERIFY_SKIP_TAGS, compiledMode: Boolean(isCompiled) });
      byWidth[w] = snap;
      imagesByWidth[w] = await captureImagesInPage(page, {
        compiledSide: Boolean(isCompiled),
      });
    }
    return byWidth;
  } finally {
    await ctx.close();
  }
}

function isCompilerBareSpanWrapper(el) {
  return Boolean(el && el.tag === 'span' && el.hasNoAttrs);
}

function alignVerifyElements(srcList, cmpList) {
  // Fast path 1: exact length and tag sequence match
  if (srcList.length === cmpList.length) {
    const pairs = [];
    let allExact = true;
    for (let i = 0; i < srcList.length; i++) {
      if (cmpList[i].tag !== srcList[i].tag) { allExact = false; break; }
      pairs.push([srcList[i], cmpList[i]]);
    }
    if (allExact) {
      return { pairs, unmatchedSrc: [], unmatchedCmp: [] };
    }
  }

  // Fast path 2: document-order alignment skipping only compiler-inserted bare <span> wrappers
  // (emitted in real dialect HTML around bare text inside <li> or flex/grid containers).
  if (cmpList.length > srcList.length) {
    const pairs = [];
    let i = 0;
    let j = 0;
    let ok = true;
    while (i < srcList.length && j < cmpList.length) {
      const sEl = srcList[i];
      const cEl = cmpList[j];
      if (sEl.tag === cEl.tag) {
        if (
          isCompilerBareSpanWrapper(cEl) &&
          j + 1 < cmpList.length &&
          cmpList[j + 1].tag === 'span' &&
          ((sEl.cls || sEl.id) || (cEl.kids > sEl.kids) || (cEl.txt !== sEl.txt && cmpList[j + 1].txt === sEl.txt))
        ) {
          j++;
          continue;
        }
        pairs.push([sEl, cEl]);
        i++;
        j++;
      } else if (isCompilerBareSpanWrapper(cEl)) {
        j++;
      } else {
        ok = false;
        break;
      }
    }
    if (ok && i === srcList.length) {
      while (j < cmpList.length && isCompilerBareSpanWrapper(cmpList[j])) j++;
      if (j === cmpList.length) {
        return { pairs, unmatchedSrc: [], unmatchedCmp: [] };
      }
    }
  }

  // Fallback when runtime JS inserted/removed elements in source.html (e.g. particle generators):
  // align matching elements by (tag, id, txt) LCS while ignoring compiler bare <span> wrappers.
  const m = srcList.length;
  const n = cmpList.length;
  const keyOf = (el) => {
    if (el.id) return el.tag + '#' + el.id;
    return el.tag + '|' + (el.txt || '') + '|' + (el.kids > 0 ? 'c' : '0');
  };
  const sKeys = srcList.map(keyOf);
  const cKeys = cmpList.map(keyOf);
  const cols = n + 1;
  const dp = new Int32Array((m + 1) * cols);
  for (let i = m - 1; i >= 0; i--) {
    const rowOff = i * cols;
    const nextOff = (i + 1) * cols;
    for (let j = n - 1; j >= 0; j--) {
      if (sKeys[i] === cKeys[j]) {
        dp[rowOff + j] = dp[nextOff + j + 1] + 1;
      } else {
        const d = dp[nextOff + j];
        const r = dp[rowOff + j + 1];
        dp[rowOff + j] = d >= r ? d : r;
      }
    }
  }
  const pairs = [];
  const unmatchedSrc = [];
  const unmatchedCmp = [];
  let i = 0, j = 0;
  while (i < m && j < n) {
    if (sKeys[i] === cKeys[j]) {
      pairs.push([srcList[i], cmpList[j]]);
      i++; j++;
    } else if (dp[(i + 1) * cols + j] >= dp[i * cols + (j + 1)]) {
      unmatchedSrc.push(srcList[i++]);
    } else {
      const c = cmpList[j++];
      if (!isCompilerBareSpanWrapper(c)) unmatchedCmp.push(c);
    }
  }
  while (i < m) unmatchedSrc.push(srcList[i++]);
  while (j < n) {
    const c = cmpList[j++];
    if (!isCompilerBareSpanWrapper(c)) unmatchedCmp.push(c);
  }
  return { pairs, unmatchedSrc, unmatchedCmp };
}

async function verifyPairWithBrowser(browser, sourceHtmlOrPath, compiledHtmlOrPath, opts = {}) {
  const widths = opts.widths || [1440, 1100, 900, 600, 390];
  const offline = Boolean(opts.offline);
  const isFilePath = Boolean(opts.isFilePath);
  const hostResetOverrideCss = typeof opts.hostResetOverrideCss === 'string' ? opts.hostResetOverrideCss : null;
  const maxOffenders = opts.maxOffenders || 25;
  const sourceJsEnabled = opts.sourceJavaScriptEnabled !== false;

  const sharedFailedUrls = new Set();
  const srcByWidth = await captureDocumentStylesAtWidths(browser, sourceHtmlOrPath, widths, {
    javaScriptEnabled: sourceJsEnabled,
    offline,
    isCompiled: false,
    isFilePath,
    sharedFailedUrls
  });
  const cmpByWidth = await captureDocumentStylesAtWidths(browser, compiledHtmlOrPath, widths, {
    javaScriptEnabled: false,
    offline,
    isCompiled: true,
    isFilePath,
    hostResetOverrideCss,
    sharedFailedUrls
  });

  let totalElPropsChecked = 0;
  let totalDiffs = 0;
  let unmatchedElements = 0;
  let totalImageDiffs = 0;
  const imageFailures = [];
  const diffElementSet = new Set();
  const offenders = [];
  const diffCountsByProp = {};
  const perWidth = {};

  const uaDefaultFont = srcByWidth.__uaDefaultFont || cmpByWidth.__uaDefaultFont || '';
  for (const w of widths) {
    const srcList = srcByWidth[w] || [];
    const cmpList = cmpByWidth[w] || [];
    const { pairs, unmatchedSrc, unmatchedCmp } = alignVerifyElements(srcList, cmpList);

    const srcImgs = (srcByWidth.__images && srcByWidth.__images[w]) || [];
    const cmpImgs = (cmpByWidth.__images && cmpByWidth.__images[w]) || [];
    const imgCheck = compareImageLists(srcImgs, cmpImgs);
    totalImageDiffs += imgCheck.failed;
    for (const f of imgCheck.failures) {
      imageFailures.push({ width: w, ...f });
      diffCountsByProp.__image__ = (diffCountsByProp.__image__ || 0) + 1;
      if (offenders.length < maxOffenders) {
        offenders.push({
          width: w,
          idx: f.index,
          tag: 'img',
          cls: f.selector,
          prop: '__image__',
          source: f.source ? (f.source.pixelHash || f.source.rawSrc || '(img)') : '(none)',
          compiled: `${f.reason}${f.oxygenPlaceholder ? ' [OXYGEN_PLACEHOLDER]' : ''}: ${f.message}`
        });
      }
    }

    let wDiffs = 0;
    const wUnmatched = unmatchedSrc.length + unmatchedCmp.length;

    for (let u = 0; u < unmatchedSrc.length && offenders.length < maxOffenders; u++) {
      const sEl = unmatchedSrc[u];
      offenders.push({
        width: w,
        idx: sEl.idx,
        tag: sEl.tag,
        cls: sEl.cls || '(missing)',
        prop: '__element__',
        source: sEl.tag,
        compiled: '(missing)'
      });
    }
    for (let u = 0; u < unmatchedCmp.length && offenders.length < maxOffenders; u++) {
      const cEl = unmatchedCmp[u];
      offenders.push({
        width: w,
        idx: cEl.idx,
        tag: cEl.tag,
        cls: cEl.cls,
        prop: '__element__',
        source: '(extra)',
        compiled: cEl.tag
      });
    }

    for (let k = 0; k < pairs.length; k++) {
      const sEl = pairs[k][0];
      const cEl = pairs[k][1];
      const isSvgWrapper = sEl.tag === 'svg';
      for (let p = 0; p < COMPUTED_GATE_PROPS.length; p++) {
        const prop = COMPUTED_GATE_PROPS[p];
        totalElPropsChecked++;
        const sv = sEl.styles[prop];
        const cv = cEl.styles[prop];
        if (!isComputedPropEqual(prop, sv, cv, sEl.styles, cEl.styles, isSvgWrapper, uaDefaultFont)) {
          wDiffs++;
          diffElementSet.add(w + ':' + sEl.idx);
          diffCountsByProp[prop] = (diffCountsByProp[prop] || 0) + 1;
          if (offenders.length < maxOffenders) {
            offenders.push({
              width: w,
              idx: sEl.idx,
              tag: sEl.tag,
              cls: cEl.cls,
              prop,
              source: sv,
              compiled: cv
            });
          }
        }
      }
    }

    totalDiffs += wDiffs;
    unmatchedElements += wUnmatched;
    perWidth[w] = {
      sourceElements: srcList.length,
      compiledElements: cmpList.length,
      diffs: wDiffs,
      unmatched: wUnmatched,
      imageCheck: imgCheck
    };
  }

  return {
    passed: totalDiffs === 0 && unmatchedElements === 0 && totalImageDiffs === 0,
    widths,
    elements: (srcByWidth[widths[0]] || []).length,
    totalElPropsChecked,
    totalDiffs,
    diffElements: diffElementSet.size,
    unmatchedElements,
    imagePassed: totalImageDiffs === 0,
    imageDiffs: totalImageDiffs,
    imageFailures,
    perWidth,
    diffCountsByProp,
    offenders
  };
}

async function verifyPairsDir(browser, pairsDir, opts = {}) {
  const widths = opts.widths || [1440, 1100, 900, 600, 390];
  const entries = fs.readdirSync(pairsDir, { withFileTypes: true })
    .filter(e => e.isDirectory())
    .map(e => e.name)
    .sort();

  const cases = [];
  for (const name of entries) {
    if (opts.only && !name.toLowerCase().includes(opts.only.toLowerCase())) continue;
    const caseDir = path.join(pairsDir, name);
    const srcPath = path.join(caseDir, 'source.html');
    const cmpPath = path.join(caseDir, 'compiled.html');
    if (!fs.existsSync(srcPath) || !fs.existsSync(cmpPath)) continue;
    cases.push({ name, srcPath, cmpPath });
  }

  const hostResetOverrideCss = opts.hostResetExplicit
    ? loadHostResetCss(opts.hostReset)
    : null;

  const results = [];
  const t0 = Date.now();
  for (let i = 0; i < cases.length; i++) {
    const c = cases[i];
    const tCase = Date.now();
    const res = await verifyPairWithBrowser(browser, c.srcPath, c.cmpPath, {
      widths,
      offline: opts.offline,
      isFilePath: true,
      hostResetOverrideCss,
      maxOffenders: 20
    });
    const elapsedMs = Date.now() - tCase;
    const row = { caseName: c.name, elapsedMs, ...res };
    results.push(row);
    const status = res.passed ? 'PASS' : 'FAIL';
    const topStr = res.offenders.slice(0, 3)
      .map(o => `${o.tag}.${(o.cls || '').split(/\s+/)[0] || ''}[${o.prop}@${o.width}: ${o.source} -> ${o.compiled}]`)
      .join('; ');
    console.log(`[${i + 1}/${cases.length}] ${status} ${c.name} (${res.elements} els, ${res.totalDiffs} diffs, ${res.unmatchedElements} unmatched${res.imageDiffs ? `, ${res.imageDiffs} img-fail` : ''}, ${elapsedMs}ms)${topStr ? ' :: ' + topStr : ''}`);
  }

  const passedCount = results.filter(r => r.passed).length;
  const totalDiffsAll = results.reduce((s, r) => s + r.totalDiffs, 0);
  const totalUnmatchedAll = results.reduce((s, r) => s + r.unmatchedElements, 0);
  const summary = {
    pairsDir,
    widths,
    hostResetOverride: opts.hostResetExplicit ? opts.hostReset : null,
    casesCount: results.length,
    passedCount,
    totalDiffs: totalDiffsAll,
    totalUnmatched: totalUnmatchedAll,
    wallTimeMs: Date.now() - t0,
    cases: results
  };
  const outPath = opts.outDir ? path.resolve(opts.outDir) : path.join(pairsDir, 'verify-summary.json');
  const jsonFile = outPath.endsWith('.json') ? outPath : path.join(outPath, 'verify-summary.json');
  fs.mkdirSync(path.dirname(jsonFile), { recursive: true });
  fs.writeFileSync(jsonFile, JSON.stringify(summary, null, 2), 'utf8');
  console.log(`\nVerify complete: ${passedCount}/${results.length} cases at 0 diffs (${totalDiffsAll} total el×prop diffs, ${totalUnmatchedAll} unmatched, ${(summary.wallTimeMs / 1000).toFixed(1)}s)`);
  console.log(`Report: ${jsonFile}`);
  return summary;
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
    verifyDir: null,
    widths: [1440, 1100, 900, 600, 390],
    prefix: 'ohc-',
    scripts: 'tailwind',
    strictBreakpoints: false,
    offline: false,
    allowFailedResources: false,
    baseUrl: null,
    hostReset: 'modern',
    hostResetExplicit: false,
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
    if (arg === '--allow-failed-resources') { opts.allowFailedResources = true; continue; }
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
      case '--verify': opts.verifyDir = path.resolve(val); break;
      case '--widths': {
        const ws = val.split(',').map(s => parseInt(s.trim(), 10)).filter(n => Number.isFinite(n) && n > 0);
        if (ws.length === 0) throw new Error('Invalid --widths: ' + val);
        opts.widths = ws;
        break;
      }
      case '--prefix': opts.prefix = val; break;
      case '--scripts': opts.scripts = val; break;
      case '--base-url': opts.baseUrl = val; break;
      case '--host-reset': opts.hostReset = val; opts.hostResetExplicit = true; break;
      case '--only': opts.only = val; break;
      default: throw new Error('Unknown option: ' + key);
    }
  }
  return opts;
}

function getBlockingFailedResources(report) {
  const list = report && Array.isArray(report.failedResources) ? report.failedResources : [];
  return list.filter((f) => f && (f.kind === 'stylesheet' || f.kind === 'script'));
}

function printUsage() {
  console.log([
    'Usage:',
    '  node bin/ohc-compile.cjs <input.html> --out <dir> [options]',
    '  node bin/ohc-compile.cjs --batch <fixturesDir> --pairs <outDir> [options]',
    '  node bin/ohc-compile.cjs --verify <pairsDir> [--widths 1440,1100,900,600,390] [--host-reset modern|classic|none]',
    '',
    'Options:',
    '  --prefix <str>               Generated class prefix (default: ohc-)',
    '  --scripts=tailwind|none|all  Script policy (default: tailwind; "all" is experimental)',
    '  --no-scripts                 Disable all scripts during load (alias for --scripts=none)',
    '  --base-url <url>             Resolve relative asset/link URLs against this https:// base URL',
    '  --host-reset=modern|classic|none  Preview host reset (default: modern)',
    '  --strict-breakpoints         Use exact band edges (no 1px snapping)',
    '  --offline                    Block external network requests',
    '  --allow-failed-resources     Do not fail with non-zero exit when stylesheets/scripts fail to load',
    '  --keep-authored-classes      Preserve non-utility authored classes',
    '  --widths <list>              Viewport widths for --verify (default: 1440,1100,900,600,390)',
    '  --only <substr>              Filter fixtures in --batch/--verify mode'
  ].join('\n'));
}

async function runCli() {
  const opts = parseCliArgs(process.argv.slice(2));
  if (opts.help || (!opts.input && !opts.batchDir && !opts.verifyDir)) {
    printUsage();
    process.exit(opts.help ? 0 : 1);
  }
  if (!opts.verifyDir && !fs.existsSync(COMPILER_BUNDLE)) {
    throw new Error('Missing compiler/ohc-compiler.js. Run: node bin/build-compiler.cjs');
  }

  const browser = await chromium.launch({
    executablePath: process.env.OHC_CHROMIUM || '/usr/bin/chromium',
    headless: true
  });

  try {
    if (opts.verifyDir) {
      const summary = await verifyPairsDir(browser, opts.verifyDir, opts);
      if (summary.passedCount < summary.casesCount) process.exitCode = 1;
    } else if (opts.batchDir) {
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
          const blockingFails = getBlockingFailedResources(res.report);
          if (!opts.allowFailedResources && blockingFails.length > 0) {
            const detail = blockingFails.map((f) => `${f.kind} ${f.url} (${f.reason})`).join('; ');
            throw new Error(`Failed to load ${blockingFails.length} required resource(s): ${detail}`);
          }
          const blockedOfflineCount = (res.report.blockedOfflineResources || []).length;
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
            failedResources: (res.report.failedResources || []).length,
            blockedOfflineResources: blockedOfflineCount,
            warnings: res.report.warnings.length
          });
          const offlineSuffix = blockedOfflineCount > 0 ? `, ${blockedOfflineCount} blocked (offline)` : '';
          console.log(`[${batchSummary.length}/${fixtures.length}] OK   ${caseName} (${elapsedMs}ms, ${res.report.input.elements} els, ${res.report.output.classes} cls, ${res.report.output.cssBytes}B css, ${res.report.output.leftoverBytes}B leftover${offlineSuffix})`);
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
      const blockingFails = getBlockingFailedResources(res.report);
      if (!opts.allowFailedResources && blockingFails.length > 0) {
        const detail = blockingFails.map((f) => `  - [${f.kind}] ${f.url}: ${f.reason}`).join('\n');
        console.error(`Compilation failed: ${blockingFails.length} stylesheet/script resource(s) failed to load (pass --allow-failed-resources to override):\n${detail}`);
        process.exitCode = 1;
        return;
      }
      const blockedOfflineCount = (res.report.blockedOfflineResources || []).length;
      const offlineSuffix = blockedOfflineCount > 0 ? `, ${blockedOfflineCount} blocked (offline)` : '';
      console.log(`Compiled ${opts.input} -> ${opts.outDir} (${res.report.output.classes} classes, ${res.report.output.cssBytes}B css, ${res.report.output.leftoverBytes}B leftover, ${res.report.timings.totalMs}ms${offlineSuffix})`);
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
  verifyPairWithBrowser,
  verifyPairsDir,
  loadHostResetCss,
  isTailwindLoaderSrc,
  isIconHydrationLoaderSrc,
  preprocessHtmlScripts,
  injectHeadScript,
  buildPreviewDocument,
  buildDialectDocument,
  fixtureToCaseName,
  COMPUTED_GATE_PROPS,
  isComputedPropEqual,
  IO_STUB_SCRIPT,
  FINAL_STATE_STUB_SCRIPT,
  SVG_HOST_RULE
};
