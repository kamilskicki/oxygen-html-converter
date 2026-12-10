'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { MODULE_ORDER } = require('../../bin/build-compiler.cjs');

const ROOT = path.resolve(__dirname, '..', '..');
const sandbox = require(path.join(ROOT, 'assets', 'js', 'admin-sandbox.js'));

function loadCompilerInternals() {
  const ctx = vm.createContext({
    URL,
    TextEncoder,
    CSS: { escape: (s) => String(s) },
    global: {},
    window: {},
    document: {}
  });
  ctx.window = ctx;
  ctx.globalThis = ctx;
  for (const mod of MODULE_ORDER) {
    vm.runInContext(
      fs.readFileSync(path.join(ROOT, 'compiler', 'src', mod), 'utf8'),
      ctx,
      { filename: mod }
    );
  }
  return ctx;
}

// Deterministic xorshift32 PRNG for reproducible fuzzing
function makeRng(seed) {
  let state = seed >>> 0 || 1;
  return {
    next() {
      state ^= (state << 13) >>> 0;
      state ^= (state >>> 17) >>> 0;
      state ^= (state << 5) >>> 0;
      return (state >>> 0) / 4294967296;
    },
    int(max) {
      return Math.floor(this.next() * max);
    },
    pick(arr) {
      return arr[this.int(arr.length)];
    }
  };
}

// =========================================================================
// Old-implementation oracles (verbatim pre-W25 regex implementations)
// Used only on short/legitimate/random inputs to prove behavioural parity.
// =========================================================================

function oldExtractWidthBreakpointsPx(cond) {
  const widths = [];
  const re = /(\d*\.?\d+)\s*(px|em|rem|pt|cm|mm|in)\b/gi;
  let m;
  while ((m = re.exec(cond)) !== null) {
    const val = parseFloat(m[1]);
    if (!Number.isFinite(val) || val <= 0) continue;
    const unit = m[2].toLowerCase();
    let px = val;
    if (unit === 'em' || unit === 'rem') px = val * 16;
    else if (unit === 'pt') px = val * (96 / 72);
    else if (unit === 'in') px = val * 96;
    else if (unit === 'cm') px = val * (96 / 2.54);
    else if (unit === 'mm') px = val * (96 / 25.4);
    const floored = Math.floor(px);
    const ceiled = Math.ceil(px);
    if (floored > 1) widths.push(floored - 1);
    if (floored >= 1) widths.push(floored);
    widths.push(floored + 1);
    if (ceiled !== floored) {
      widths.push(ceiled);
      widths.push(ceiled + 1);
    }
  }
  return widths;
}

function oldStripHoverHover(cond) {
  let s = cond;
  s = s.replace(/\(\s*(?:any-)?hover\s*:\s*hover\s*\)/gi, 'all');
  s = s.replace(/\ball\s+and\s+/gi, '');
  s = s.replace(/\s+and\s+all\b/gi, '');
  return s.trim() || 'all';
}

function oldParseMediaLengthPx(raw) {
  const m = /^([+-]?(?:\d+\.?\d*|\.\d+))\s*(px|em|rem|pt|cm|mm|in|pc)?$/i.exec(String(raw || '').trim());
  if (!m) return null;
  const val = parseFloat(m[1]);
  if (!Number.isFinite(val)) return null;
  const unit = (m[2] || 'px').toLowerCase();
  if (unit === 'px') return val;
  if (unit === 'em' || unit === 'rem') return val * 16;
  if (unit === 'pt') return val * (96 / 72);
  if (unit === 'pc') return val * 16;
  if (unit === 'in') return val * 96;
  if (unit === 'cm') return val * (96 / 2.54);
  if (unit === 'mm') return val * (96 / 25.4);
  return null;
}

function oldScopeShadowHostSelector(sel, hostAttrSel) {
  const s = sel.trim();
  if (!s) return s;
  if (/:host\b/i.test(s)) {
    return s.replace(/:host\(\s*([^)]+)\s*\)/gi, hostAttrSel + '$1').replace(/:host\b/gi, hostAttrSel);
  }
  return hostAttrSel + ' ' + s;
}

function oldSanitizeSemantic(raw) {
  if (!raw) return '';
  const cleaned = String(raw)
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-{2,}/g, '-');
  if (!cleaned || /^[0-9]/.test(cleaned)) {
    return cleaned ? 'el-' + cleaned : '';
  }
  return cleaned.slice(0, 28).replace(/-+$/, '');
}

function oldNormalizeSrcsetAttr(rawSrcset, baseUrl, internals) {
  const s = String(rawSrcset || '');
  if (!s.trim()) return s;
  const parts = [];
  let i = 0;
  const len = s.length;
  while (i < len) {
    while (i < len && /[\s,]/.test(s[i])) i++;
    if (i >= len) break;
    const start = i;
    while (i < len && !/\s/.test(s[i])) i++;
    let urlToken = s.slice(start, i);
    let desc = '';
    if (urlToken.endsWith(',')) {
      urlToken = urlToken.replace(/,+$/, '');
    } else {
      const descStart = i;
      let paren = 0;
      while (i < len) {
        if (s[i] === '(') paren++;
        else if (s[i] === ')' && paren > 0) paren--;
        else if (s[i] === ',' && paren === 0) break;
        i++;
      }
      desc = s.slice(descStart, i).trim();
      if (i < len && s[i] === ',') i++;
    }
    if (!urlToken) continue;
    if (internals.isUnsafeUrl(urlToken)) continue;
    const info = internals.classifyAndNormalizeUrl(urlToken, baseUrl);
    const outUrl = info.url || urlToken;
    parts.push(desc ? (outUrl + ' ' + desc) : outUrl);
  }
  return parts.join(', ');
}

function oldSanitizeCssValueForEmit(val) {
  if (!val || (val.indexOf('<') === -1 && val.indexOf('</') === -1)) return val;
  let out = val.replace(
    /url\(\s*("data:image\/svg\+xml[^"]*"|'data:image\/svg\+xml[^']*'|data:image\/svg\+xml[^)\s]*)\s*\)/gi,
    (m, inner) => {
      if (/;base64,/i.test(inner)) return m;
      const encoded = inner.replace(/</g, '%3C').replace(/>/g, '%3E');
      return 'url(' + encoded + ')';
    }
  );
  if (out.indexOf('</') !== -1) {
    out = out.replace(/<\//g, '\\3c /');
  }
  return out;
}

function oldHasUnsafeSvgDataUrl(val) {
  if (!val || val.indexOf('data:image/svg+xml') === -1) return false;
  const re = /url\(\s*(?:"(data:image\/svg\+xml[^"]*)"|'(data:image\/svg\+xml[^']*)'|(data:image\/svg\+xml[^)\s]*))\s*\)/gi;
  let m;
  while ((m = re.exec(val)) !== null) {
    const inner = m[1] || m[2] || m[3] || '';
    if (/;base64,/i.test(inner)) continue;
    if (/[\s'"()<>]/.test(inner)) return true;
  }
  return false;
}

function oldCollectHiddenCssClasses(cssText) {
  const hiddenClasses = Object.create(null);
  const text = String(cssText || '');
  const ruleRe = /([^{}@]+)\{([^{}]+)\}/g;
  let m;
  while ((m = ruleRe.exec(text)) !== null) {
    const sel = m[1];
    const decls = m[2];
    if (/(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden)\b/i.test(decls)) {
      const clsRe = /^\s*\.([a-zA-Z0-9_-]+)\s*$/;
      const parts = sel.split(',');
      for (let i = 0; i < parts.length; i++) {
        const cm = clsRe.exec(parts[i]);
        if (cm) hiddenClasses[cm[1]] = true;
      }
    }
  }
  return hiddenClasses;
}

function oldCollectCssExternalUrlsRaw(cssText) {
  const text = String(cssText || '');
  const out = [];
  const re = /(?:url|src)\(\s*(?:"([^"]+)"|'([^']+)'|([^)\s"']+))\s*\)|@import\s+(?:"([^"]+)"|'([^']+)')/gi;
  let m;
  while ((m = re.exec(text)) !== null) {
    out.push(m[1] || m[2] || m[3] || m[4] || m[5] || '');
  }
  // image-set / cross-fade / image / element
  const imgRe = /(?:^|[^a-zA-Z0-9_-])(?:-webkit-image-set|image-set|image|cross-fade|element)\s*\(/gi;
  while ((m = imgRe.exec(text)) !== null) {
    const start = imgRe.lastIndex;
    let depth = 1;
    let pos = start;
    while (pos < text.length && depth > 0) {
      const ch = text.charAt(pos);
      if (ch === '"' || ch === "'") {
        const q = ch;
        pos++;
        while (pos < text.length && text.charAt(pos) !== q) {
          if (text.charAt(pos) === '\\') pos++;
          pos++;
        }
        if (pos < text.length) pos++;
        continue;
      }
      if (ch === '(') depth++;
      else if (ch === ')') depth--;
      pos++;
    }
    const body = text.slice(start, Math.max(start, pos - 1));
    const cleanBody = body.replace(/\btype\s*\(\s*(?:"[^"]*"|'[^']*')\s*\)/gi, ' ');
    const strRe = /"((?:\\.|[^"\\])+)"|'((?:\\.|[^'\\])+)'/g;
    let sm;
    while ((sm = strRe.exec(cleanBody)) !== null) {
      out.push(sm[1] || sm[2] || '');
    }
  }
  // custom props + initial-value
  const propRe = /(?:--[a-zA-Z0-9_-]+|\binitial-value)\s*:\s*([^;{}]+)/gi;
  let pm;
  while ((pm = propRe.exec(text)) !== null) {
    const val = pm[1] || '';
    const strRe = /"((?:\\.|[^"\\])+)"|'((?:\\.|[^'\\])+)'/g;
    let sm;
    while ((sm = strRe.exec(val)) !== null) {
      const cand = (sm[1] || sm[2] || '').trim();
      if (/^(?:https?:\/\/|\/\/)/i.test(cand)) out.push(cand);
    }
  }
  return out;
}

function oldClassifyCandidateList(rawCandidates) {
  const urls = new Set();
  const hosts = new Set();
  const rels = new Set();
  for (const raw of rawCandidates) {
    const v = String(raw || '').trim();
    if (!v || v.startsWith('#') || /^(?:data|blob|about|mailto|tel|javascript|vbscript):/i.test(v)) continue;
    if (!/^(?:https?:\/\/|\/\/)/i.test(v)) {
      if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(v)) rels.add(v);
      continue;
    }
    const norm = v.startsWith('//') ? 'https:' + v : v;
    try {
      const u = new URL(norm);
      urls.add(u.href);
      if (u.hostname) hosts.add(u.hostname.toLowerCase());
    } catch (e) {}
  }
  return {
    externalUrls: Array.from(urls).sort(),
    externalHosts: Array.from(hosts).sort(),
    relativeUrls: Array.from(rels).sort()
  };
}

function oldRewriteRemHostReset(cssText, outerRootFontSizePx, formatNum) {
  if (!cssText) return '';
  let src = String(cssText);
  if (Number.isFinite(outerRootFontSizePx) && Math.abs(outerRootFontSizePx - 16) > 0.05 && /rem\b/i.test(src)) {
    src = src.replace(/(?<![a-zA-Z0-9_.])([+-]?(?:\d+\.?\d*|\.\d+))rem(?![a-zA-Z0-9_-])/gi, (_, n) => {
      const val = parseFloat(n);
      return Number.isFinite(val) ? formatNum(val * 16) + 'px' : _;
    });
  }
  return src;
}

function oldAddCssLengths(a, b) {
  const isZero = (v) => {
    if (!v) return true;
    const t = v.trim().toLowerCase();
    return t === '0' || t === '0px' || t === '0em' || t === '0rem' || t === '0%' || t === 'initial' || t === 'none';
  };
  if (!a || isZero(a)) return b || '0px';
  if (!b || isZero(b)) return a;
  const ma = /^(-?\d*\.?\d+)(px|rem|em|%|vw|vh)$/i.exec(a.trim());
  const mb = /^(-?\d*\.?\d+)(px|rem|em|%|vw|vh)$/i.exec(b.trim());
  if (ma && mb && ma[2].toLowerCase() === mb[2].toLowerCase()) {
    const sum = parseFloat((parseFloat(ma[1]) + parseFloat(mb[1])).toFixed(4));
    return sum + ma[2].toLowerCase();
  }
  return 'calc(' + a.trim() + ' + ' + b.trim() + ')';
}

function oldSimplifyCalcExprBody(rawBody, zeroForCssUnit) {
  let s = rawBody.replace(/\s+/g, ' ').trim();
  const NUM = '([+-]?(?:\\d+\\.?\\d*|\\.\\d+))';
  const DIM = '([+-]?(?:\\d+\\.?\\d*|\\.\\d+))(px|rem|em|%|vw|vh|vmin|vmax|ch|ex|cm|mm|in|pt|pc|deg|rad|grad|turn|s|ms)';
  for (let pass = 0; pass < 8; pass++) {
    const prev = s;
    s = s.replace(new RegExp('\\(\\s*' + NUM + '\\s*([+\\-*/])\\s*' + NUM + '\\s*\\)', 'g'), (m, a, op, b) => {
      const na = parseFloat(a), nb = parseFloat(b);
      if (!Number.isFinite(na) || !Number.isFinite(nb)) return m;
      if (op === '/' && nb === 0) return m;
      const res = op === '+' ? na + nb : (op === '-' ? na - nb : (op === '*' ? na * nb : na / nb));
      return String(parseFloat(res.toFixed(6)));
    });
    s = s.replace(/\(\s*([+-]?(?:\d+\.?\d*|\.\d+)(?:[a-z%]+)?)\s*\)/gi, '$1');
    s = s.replace(new RegExp('(^|[\\s(+-])' + DIM + '\\s*\\*\\s*0(?:\\.0+)?(?=$|[\\s)+-])', 'gi'), (_, pre, _n, unit) => pre + zeroForCssUnit(unit));
    s = s.replace(new RegExp('(^|[\\s(+-])0(?:\\.0+)?\\s*\\*\\s*' + DIM + '(?=$|[\\s)+-])', 'gi'), (_, pre, _n, unit) => pre + zeroForCssUnit(unit));
    s = s.replace(new RegExp('(^|[\\s(+-])' + DIM + '\\s*[*/]\\s*1(?:\\.0+)?(?=$|[\\s)+-])', 'gi'), (_, pre, n, unit) => pre + n + unit);
    s = s.replace(new RegExp('(^|[\\s(+-])1(?:\\.0+)?\\s*\\*\\s*' + DIM + '(?=$|[\\s)+-])', 'gi'), (_, pre, n, unit) => pre + n + unit);
    const wholeMul1 = new RegExp('^' + DIM + '\\s*\\*\\s*' + NUM + '$', 'i').exec(s);
    if (wholeMul1) {
      const prod = parseFloat(wholeMul1[1]) * parseFloat(wholeMul1[3]);
      if (Number.isFinite(prod)) s = prod === 0 ? zeroForCssUnit(wholeMul1[2]) : (parseFloat(prod.toFixed(6)) + wholeMul1[2]);
    }
    const wholeMul2 = new RegExp('^' + NUM + '\\s*\\*\\s*' + DIM + '$', 'i').exec(s);
    if (wholeMul2) {
      const prod = parseFloat(wholeMul2[1]) * parseFloat(wholeMul2[2]);
      if (Number.isFinite(prod)) s = prod === 0 ? zeroForCssUnit(wholeMul2[3]) : (parseFloat(prod.toFixed(6)) + wholeMul2[3]);
    }
    const wholeNum = new RegExp('^' + NUM + '\\s*([+\\-*/])\\s*' + NUM + '$').exec(s);
    if (wholeNum) {
      const na = parseFloat(wholeNum[1]), nb = parseFloat(wholeNum[3]), op = wholeNum[2];
      if (Number.isFinite(na) && Number.isFinite(nb) && !(op === '/' && nb === 0)) {
        const res = op === '+' ? na + nb : (op === '-' ? na - nb : (op === '*' ? na * nb : na / nb));
        s = String(parseFloat(res.toFixed(6)));
      }
    }
    s = s.replace(new RegExp('(^|[\\s(])' + DIM + '\\s+[+-]\\s+0(?:\\.0+)?(?:px|rem|em|%|deg|s)?(?=$|[\\s)])', 'gi'), (_, pre, n, unit) => pre + n + unit);
    if (s === prev) break;
  }
  return s.trim();
}

function assertUnder1s(label, fn) {
  const t0 = process.hrtime.bigint();
  const out = fn();
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  assert.ok(ms < 1000, `${label} exceeded 1s (${ms.toFixed(1)}ms)`);
  return { out, ms };
}

async function run() {
  const internals = loadCompilerInternals();
  const skipTiming = process.argv.includes('--equivalence-only');
  const clone = (v) => JSON.parse(JSON.stringify(v));

  // =========================================================================
  // 1. Finding 1: collect-rules.js @import layer / layer(<name>) parser
  // =========================================================================
  {
    const layerCases = [
      ['@import "a.css" layer;', [{ url: 'a.css', layerName: '', media: '' }]],
      ['@import "a.css" LAYER;', [{ url: 'a.css', layerName: '', media: '' }]],
      ['@import "a.css" layer(base);', [{ url: 'a.css', layerName: 'base', media: '' }]],
      ['@import "a.css" layer( base.sub );', [{ url: 'a.css', layerName: 'base.sub', media: '' }]],
      ['@import "a.css" layer(base) print;', [{ url: 'a.css', layerName: 'base', media: 'print' }]],
      ['@import url("a.css") layer(base) print;', [{ url: 'a.css', layerName: 'base', media: 'print' }]],
      ['@import url(a.css) layer(framework.theme) supports(display: grid) screen and (min-width: 600px);', [
        { url: 'a.css', layerName: 'framework.theme', media: 'supports(display: grid) screen and (min-width: 600px)' }
      ]],
      ['@import "a.css" layer (not a layer function);', [{ url: 'a.css', layerName: '', media: '(not a layer function)' }]],
      ['@import "a.css" layer (min-width: 768px);', [{ url: 'a.css', layerName: '', media: '(min-width: 768px)' }]],
      ['@import "a.css" layerx;', [{ url: 'a.css', layerName: null, media: 'layerx' }]],
      ['@import "a.css" layer-custom screen;', [{ url: 'a.css', layerName: null, media: 'layer-custom screen' }]],
      ['@import "a.css" layer(base)print;', [{ url: 'a.css', layerName: 'base', media: 'print' }]],
      ['@import "a.css" layer(base)(min-width: 400px);', [{ url: 'a.css', layerName: 'base', media: '(min-width: 400px)' }]],
      ['@import "a.css" screen and (min-width: 600px);', [{ url: 'a.css', layerName: null, media: 'screen and (min-width: 600px)' }]],
      ['@import "a.css" layer(unclosed;', []]
    ];
    assert.deepStrictEqual(
      clone(internals.parseImportLayerPrefix('layer(unclosed')),
      { layerName: null, rest: 'layer(unclosed' }
    );
    for (const [css, expected] of layerCases) {
      assert.deepStrictEqual(
        clone(internals.extractImportsFromCssText(css).imports),
        expected,
        `extractImportsFromCssText layer parse mismatch for: ${css}`
      );
    }

    if (!skipTiming) {
      const N = 100000;
      const advLayer = `@import "a.css" layer(${' '.repeat(N)}x${' '.repeat(N)});`;
      const res = assertUnder1s('extractImportsFromCssText layer(100k spaces)', () =>
        internals.extractImportsFromCssText(advLayer)
      );
      assert.deepStrictEqual(clone(res.out.imports), [{ url: 'a.css', layerName: 'x', media: '' }]);

      const advUnclosed = `@import "a.css" layer(${' '.repeat(N)}x;`;
      assertUnder1s('extractImportsFromCssText unclosed layer(100k)', () =>
        internals.extractImportsFromCssText(advUnclosed)
      );
    }
  }

  // =========================================================================
  // 2. Equivalence fuzzing (oracle vs live implementation)
  // =========================================================================
  const rng = makeRng(0xC11F25);

  // 2a. media-bands.js: extractWidthBreakpointsPx (hand-written + 3000 seeded random)
  {
    const hand = [
      '',
      'all',
      'screen and (min-width: 768px) and (max-width: 1024px)',
      '(48em <= width <= 64rem)',
      '(width >= 0.5in) or (width <= 12.5cm) or (width < 250mm) or (width > 72pt)',
      '(min-width: .5em) and (max-width: 10.20.30px)',
      '(min-width: 100pxx) and (min-width: 100px_) and (min-width: 100px-)',
      '(min-width: 0px) and (min-width: 0.0rem) and (min-width: 10.px)',
      '12..34px 1.2 3px 1.2e3px .12.34px 123.45.px 100  \t\n  REM',
      'e0000r0in (min-width: 1.25px)'
    ];
    for (const c of hand) {
      assert.deepStrictEqual(
        clone(internals.extractWidthBreakpointsPx(c)),
        oldExtractWidthBreakpointsPx(c),
        `extractWidthBreakpointsPx hand mismatch on ${JSON.stringify(c)}`
      );
    }
    const toks = ['0', '1', '5', '9', '.', ' ', '\t', 'px', 'PX', 'em', 'rem', 'pt', 'cm', 'mm', 'in', 'a', 'x', '_', '-', '(', ')', ':'];
    for (let t = 0; t < 3000; t++) {
      const parts = [];
      const count = 1 + rng.int(16);
      for (let k = 0; k < count; k++) parts.push(rng.pick(toks));
      const s = parts.join('');
      assert.deepStrictEqual(
        clone(internals.extractWidthBreakpointsPx(s)),
        oldExtractWidthBreakpointsPx(s),
        `extractWidthBreakpointsPx fuzz mismatch on ${JSON.stringify(s)}`
      );
    }
  }

  // 2b. media-bands.js: stripHoverHover & parseMediaLengthPx (hand + 1500 random each)
  {
    const handHover = [
      'all',
      '(hover: hover) and (min-width: 768px)',
      '(min-width: 768px) and (any-hover: hover)',
      'screen and ( hover : hover ) and all',
      'all and all and all',
      '  (hover:hover)   and   all  ',
      'screen and all-things'
    ];
    for (const c of handHover) {
      assert.strictEqual(internals.stripHoverHover(c), oldStripHoverHover(c), `stripHoverHover mismatch: ${c}`);
    }
    const hToks = ['all', 'and', 'screen', '(hover: hover)', '(any-hover:hover)', ' ', '  ', '\t', '(min-width: 600px)', 'x'];
    for (let t = 0; t < 1500; t++) {
      const s = Array.from({ length: 1 + rng.int(8) }, () => rng.pick(hToks)).join('');
      assert.strictEqual(internals.stripHoverHover(s), oldStripHoverHover(s), `stripHoverHover fuzz: ${JSON.stringify(s)}`);
    }

    const handLen = ['', '0', '16px', '-12.5rem', '+.5em', '10.', '.25in', '2cm', '10mm', '12pt', '2pc', '10.2.3px', 'abc', '10px!'];
    for (const c of handLen) {
      assert.strictEqual(internals.parseMediaLengthPx(c), oldParseMediaLengthPx(c), `parseMediaLengthPx mismatch: ${c}`);
    }
    const lToks = ['+', '-', '0', '1', '7', '.', ' ', 'px', 'em', 'rem', 'pt', 'cm', 'mm', 'in', 'pc', 'vw', 'x', '!'];
    for (let t = 0; t < 1500; t++) {
      const s = Array.from({ length: 1 + rng.int(8) }, () => rng.pick(lToks)).join('');
      assert.strictEqual(internals.parseMediaLengthPx(s), oldParseMediaLengthPx(s), `parseMediaLengthPx fuzz: ${JSON.stringify(s)}`);
    }
  }

  // 2c. index.js: scopeShadowCssText :host(...) (hand-written + 3000 seeded random)
  {
    const hostSel = '[data-ohc-shadow-host="1"]';
    const handSels = [
      ':host',
      ':host(.active)',
      '.\u0130\u0130\u0130:host(.dark) a',
      '[title="\u0130"]:host(.x)',
      ':host( .active )',
      ':host([disabled]) .inner',
      ':host(.a) > :host(.b)',
      ':host() .x',
      ':host(   ) .x',
      ':HOST(  .dark  ) span',
      ':host(.a):hover',
      ':host-context(.dark) .x',
      '.plain .child',
      ':host(.unclosed'
    ];
    for (const sel of handSels) {
      const css = `${sel} { color: red; }`;
      const got = internals.scopeShadowCssText(css, hostSel);
      const expected = oldScopeShadowHostSelector(sel, hostSel) + '{ color: red; }';
      assert.strictEqual(got, expected, `scopeShadowCssText hand mismatch for ${JSON.stringify(sel)}`);
    }
    const sToks = [':host', ':HOST', '(', ')', ' ', '\t', '.a', '.b', '[x]', 'span', '>', ':hover', '-ctx'];
    for (let t = 0; t < 3000; t++) {
      const sel = Array.from({ length: 1 + rng.int(8) }, () => rng.pick(sToks)).join('').trim();
      if (!sel || sel.includes('{') || sel.includes('}') || sel.includes(',') || sel.includes(';')) continue;
      // Only test selectors starting cleanly (no leading @)
      if (sel.startsWith('@')) continue;
      const css = `${sel}{color:red}`;
      const got = internals.scopeShadowCssText(css, hostSel);
      const expected = oldScopeShadowHostSelector(sel, hostSel) + '{color:red}';
      assert.strictEqual(got, expected, `scopeShadowCssText fuzz mismatch for ${JSON.stringify(sel)}`);
    }
  }

  // 2d. utils.js: sanitizeSemantic (hand-written + 3000 seeded random)
  {
    const hand = [
      '', '---', 'hero-card', '---Hero__Card---', '123-box', 'a'.repeat(40),
      'a'.repeat(27) + '-b', 'a'.repeat(26) + '---b', 'Card @ 2x / Primary!', '___'
    ];
    for (const s of hand) {
      assert.strictEqual(internals.sanitizeSemantic(s), oldSanitizeSemantic(s), `sanitizeSemantic hand: ${JSON.stringify(s)}`);
    }
    const cToks = ['a', 'B', '0', '9', '-', '--', '_', ' ', '!', '/', '@', 'hero', 'card'];
    for (let t = 0; t < 3000; t++) {
      const s = Array.from({ length: rng.int(18) }, () => rng.pick(cToks)).join('');
      assert.strictEqual(internals.sanitizeSemantic(s), oldSanitizeSemantic(s), `sanitizeSemantic fuzz: ${JSON.stringify(s)}`);
    }
  }

  // 2e. emit-html.js: normalizeSrcsetAttr (hand-written + 3000 seeded random)
  {
    const hand = [
      '',
      '   ',
      'https://cdn.example/a.png 1x, https://cdn.example/b.png 2x',
      'img/a.png, img/b.png 2x',
      'img/a.png,,, img/b.png 600w',
      'data:image/png;base64,AAA,BBB 1x, https://cdn.example/c.png 2x',
      'javascript:alert(1) 1x, https://cdn.example/ok.png 2x',
      'a,,,,x, b.png 2x',
      'foo(1,2).png 1x, bar.png (2x)'
    ];
    for (const s of hand) {
      assert.strictEqual(
        internals.normalizeSrcsetAttr(s, 'https://site.example/dir/', null),
        oldNormalizeSrcsetAttr(s, 'https://site.example/dir/', internals),
        `normalizeSrcsetAttr hand: ${JSON.stringify(s)}`
      );
    }
    const srcToks = ['a.png', 'b.jpg', 'https://ex.test/i.png', 'img/x', ',', ',,', ' ', '\t', '1x', '2x', '600w', '(1,2)', 'javascript:x', 'data:image/png;base64,AA'];
    for (let t = 0; t < 3000; t++) {
      const s = Array.from({ length: 1 + rng.int(10) }, () => rng.pick(srcToks)).join('');
      assert.strictEqual(
        internals.normalizeSrcsetAttr(s, 'https://site.example/', null),
        oldNormalizeSrcsetAttr(s, 'https://site.example/', internals),
        `normalizeSrcsetAttr fuzz: ${JSON.stringify(s)}`
      );
    }
  }

  // 2f. emit-css.js: sanitizeCssValueForEmit & oxygen-compat.js: hasUnsafeSvgDataUrl (hand + 2000 random)
  {
    const hand = [
      '',
      'none',
      'url("data:image/svg+xml,<svg><rect/></svg>")',
      "url('data:image/svg+xml,<svg></style></svg>')",
      'url(data:image/svg+xml,<svg/>)',
      'url(  "data:image/svg+xml;base64,PHN2Zz4="  )',
      'url("data:image/svg+xml,%3Csvg%3E") url(data:image/svg+xml,<svg>)',
      'url("data:image/svg+xml" ) url(data:image/svg+xml,<a/>)',
      'content: "</style><script>"',
      'URL(DATA:IMAGE/SVG+XML,<SVG>)',
      // U+0130 lowercases to two chars; indexes must still line up (C12-F1).
      '"\u0130leti\u015fim" url(data:image/svg+xml,<svg>)',
      '\u0130\u0130\u0130 url("data:image/svg+xml,<svg></style></svg>")'
    ];
    for (const v of hand) {
      assert.strictEqual(internals.sanitizeCssValueForEmit(v), oldSanitizeCssValueForEmit(v), `sanitizeCssValueForEmit hand: ${v}`);
      assert.strictEqual(internals.hasUnsafeSvgDataUrl(v), oldHasUnsafeSvgDataUrl(v), `hasUnsafeSvgDataUrl hand: ${v}`);
    }
    const svgToks = ['url(', 'URL(', ' ', '"', "'", 'data:image/svg+xml', 'DATA:IMAGE/SVG+XML', ';base64,', '<svg>', '</style>', ')', 'x', '%3C'];
    for (let t = 0; t < 2000; t++) {
      const s = Array.from({ length: 1 + rng.int(10) }, () => rng.pick(svgToks)).join('');
      assert.strictEqual(internals.sanitizeCssValueForEmit(s), oldSanitizeCssValueForEmit(s), `sanitizeCssValueForEmit fuzz: ${JSON.stringify(s)}`);
      assert.strictEqual(internals.hasUnsafeSvgDataUrl(s), oldHasUnsafeSvgDataUrl(s), `hasUnsafeSvgDataUrl fuzz: ${JSON.stringify(s)}`);
    }
  }

  // 2g. optimize-decls.js: simplifyCalcExprBody, isSafeToElideInheritedProp; resolve.js: addCssLengths; host-defaults.js rem
  {
    const handCalc = [
      '100% - 20px',
      '(1 - 0) * 16px',
      '2rem + 0px',
      '1 * 24px',
      '0 * 10rem',
      '2 * 1.5rem',
      '1.5rem * 2',
      '(10 + 5)',
      '( 2rem )',
      '10. * 2',
      '.5rem * 4',
      'var(--a) + 0px'
    ];
    for (const expr of handCalc) {
      assert.strictEqual(
        internals.simplifyCalcExprBody(expr),
        oldSimplifyCalcExprBody(expr, internals.zeroForCssUnit),
        `simplifyCalcExprBody hand: ${expr}`
      );
    }
    const calcToks = ['(', ')', '0', '1', '2', '.5', '1.', 'px', 'rem', 'em', '%', ' + ', ' - ', ' * ', ' / ', ' ', '0px', 'var(--x)'];
    for (let t = 0; t < 2000; t++) {
      const s = Array.from({ length: 1 + rng.int(8) }, () => rng.pick(calcToks)).join('');
      assert.strictEqual(
        internals.simplifyCalcExprBody(s),
        oldSimplifyCalcExprBody(s, internals.zeroForCssUnit),
        `simplifyCalcExprBody fuzz: ${JSON.stringify(s)}`
      );
    }

    const lenPairs = [
      ['10px', '5px'], ['1.5rem', '.5rem'], ['-2em', '3em'], ['0px', '12px'],
      ['10px', '2rem'], ['10.px', '5px'], ['.5%', '1.5%'], ['auto', '10px']
    ];
    for (const [a, b] of lenPairs) {
      assert.strictEqual(internals.addCssLengths(a, b), oldAddCssLengths(a, b), `addCssLengths: ${a}, ${b}`);
    }

    const remHand = [
      'body { font-size: 1rem; margin: 1.5rem .5rem -2rem +0.25rem 2.rem; }',
      '.a { padding: 10px; --x-1rem: 2rem-foo; content: "1rem"; }'
    ];
    for (const css of remHand) {
      // Compare rem rewriting via rewriteRootTagsForShadow on simple decl-only blocks (no html/body selector diff)
      const got = internals.rewriteRootTagsForShadow(css, 20);
      const oldSrc = oldRewriteRemHostReset(css, 20, internals.formatNum);
      // Verify rem numbers were rewritten identically inside body
      assert.strictEqual(
        internals.rewriteRootTagsForShadow(oldSrc, 16),
        got,
        `rewriteRootTagsForShadow rem mismatch on: ${css}`
      );
    }
  }

  // 2h. admin-sandbox.js: computePayloadFacts (collectHiddenCssClasses, collectCssExternalUrls, propRe, strRe)
  {
    const handCss = [
      '.ohc-a { display: none; } .ohc-b, .ohc-c { visibility: hidden; } .ohc-d { display: block; }',
      '@media (max-width: 767px) { .ohc-m { display: none; } }',
      '.ohc-a { background: url("https://cdn.example/a.png"); } .ohc-b { background: url(\'https://cdn2.example/b.png\'); }',
      '.ohc-c { background: url(https://cdn3.example/c.png); content: src("https://src.example/s.png"); }',
      '@import "https://imp.example/a.css"; @import \'//imp2.example/b.css\';',
      '.ohc-d { background-image: image-set("https://is1.example/1.png" 1x, type("image/webp"), "rel/img.png" 2x); }',
      '.ohc-e { --bg: "https://var1.example/v.png"; --other: \'//var2.example/v2.png\'; }',
      '@property --ohc-p { syntax: "*"; initial-value: "https://prop.example/p.png"; }',
      // U+0130 before a url() must not shift the reported host (C12-F1).
      '.ohc-a::before { content: "\u0130leti\u015fim"; background: url(https://tracker.example/p.gif); }'
    ];
    for (const css of handCss) {
      const classes = ['ohc-a', 'ohc-b', 'ohc-c', 'ohc-d', 'ohc-e', 'ohc-m'];
      const html = classes.map((c) => `<div class="${c}"></div>`).join('');
      const facts = sandbox.computePayloadFacts({ html, css, leftoverCss: '' }, 'ohc-');
      const expHidden = oldCollectHiddenCssClasses(css);
      const expectedHiddenCount = classes.filter((c) => expHidden[c]).length;
      assert.strictEqual(facts.hiddenElements, expectedHiddenCount, `hiddenElements mismatch on: ${css}`);
      const expUrls = oldClassifyCandidateList(oldCollectCssExternalUrlsRaw(css));
      assert.deepStrictEqual(facts.externalUrls, expUrls.externalUrls, `externalUrls mismatch on: ${css}`);
      assert.deepStrictEqual(facts.externalHosts, expUrls.externalHosts, `externalHosts mismatch on: ${css}`);
      assert.deepStrictEqual(facts.relativeUrls, expUrls.relativeUrls, `relativeUrls mismatch on: ${css}`);
    }

    // Fuzz 2000 seeded random CSS snippets for collectHiddenCssClasses + collectCssExternalUrls
    const cssToks = [
      '.ohc-a', '.ohc-b', '.ohc-c', 'div', '@media (min-width: 1px)', ',', ' ', '\n',
      '{', '}', 'display: none;', 'visibility: hidden;', 'color: red;',
      'url("https://a.test/1.png")', "url('https://b.test/2.png')", 'url(https://c.test/3.png)',
      'url(rel/x.png)', 'src("https://d.test/4.png")', '@import "https://e.test/5.css";',
      'image-set("https://f.test/6.png" 1x, type("image/png"), "rel/y.png" 2x)',
      '--ohc-u: "https://g.test/7.png";', 'initial-value: "//h.test/8.png";',
      '--ohc-esc: "https://i.test/a\\"b.png";'
    ];
    const probeHtml = '<div class="ohc-a"></div><div class="ohc-b"></div><div class="ohc-c"></div>';
    for (let t = 0; t < 2000; t++) {
      const css = Array.from({ length: 1 + rng.int(10) }, () => rng.pick(cssToks)).join(' ');
      const facts = sandbox.computePayloadFacts({ html: probeHtml, css, leftoverCss: '' }, 'ohc-');
      const expHidden = oldCollectHiddenCssClasses(css);
      let expHiddenCount = 0;
      for (const cls of ['ohc-a', 'ohc-b', 'ohc-c']) {
        if (expHidden[cls]) expHiddenCount++;
      }
      assert.strictEqual(facts.hiddenElements, expHiddenCount, `fuzz hiddenElements mismatch on: ${css}`);
      const expUrls = oldClassifyCandidateList(oldCollectCssExternalUrlsRaw(css));
      assert.deepStrictEqual(facts.externalUrls, expUrls.externalUrls, `fuzz externalUrls mismatch on: ${css}`);
      assert.deepStrictEqual(facts.externalHosts, expUrls.externalHosts, `fuzz externalHosts mismatch on: ${css}`);
      assert.deepStrictEqual(facts.relativeUrls, expUrls.relativeUrls, `fuzz relativeUrls mismatch on: ${css}`);
    }
  }

  // =========================================================================
  // 3. Permanent 100k-char adversarial ReDoS timing assertions (< 1 s each)
  // =========================================================================
  if (!skipTiming) {
    const N = 100000;

    assertUnder1s('media-bands extractWidthBreakpointsPx (100k digits)', () =>
      internals.extractWidthBreakpointsPx('e' + '0'.repeat(N) + 'r0in')
    );
    assertUnder1s('media-bands stripHoverHover (100k spaces)', () =>
      internals.stripHoverHover(' '.repeat(N) + '!')
    );
    assertUnder1s('media-bands parseMediaLengthPx (100k digits)', () =>
      internals.parseMediaLengthPx('0'.repeat(N) + '.!')
    );
    assertUnder1s('index scopeShadowCssText :host( (100k tabs)', () =>
      internals.scopeShadowCssText(':host(' + '\t'.repeat(N) + 'x{color:red}', '[data-ohc-shadow-host="1"]')
    );
    assertUnder1s('index scopeShadowCssText :host( (20k repeats)', () =>
      internals.scopeShadowCssText(':host('.repeat(20000) + '{color:red}', '[data-ohc-shadow-host="1"]')
    );
    assertUnder1s('utils sanitizeSemantic (100k dashes)', () =>
      internals.sanitizeSemantic('a' + '-'.repeat(N) + 'a')
    );
    assertUnder1s('emit-html normalizeSrcsetAttr (100k commas)', () =>
      internals.normalizeSrcsetAttr('a' + ','.repeat(N) + 'x,', null, null)
    );
    assertUnder1s('collect-rules tryExpandVarBorderShorthand (100k digits)', () =>
      internals.tryExpandVarBorderShorthand('border', '0'.repeat(N) + '. solid red', false)
    );
    assertUnder1s('optimize-decls isSafeToElideInheritedProp (100k digits)', () =>
      internals.isSafeToElideInheritedProp('line-height', '0'.repeat(N) + '.', '1.5', (p, v) => v)
    );
    assertUnder1s('optimize-decls simplifyCalcInValue (100k digits)', () =>
      internals.simplifyCalcInValue('calc((' + '0'.repeat(N) + '.!))')
    );
    assertUnder1s('resolve addCssLengths (100k digits)', () =>
      internals.addCssLengths('0'.repeat(N) + '.', '10px')
    );
    assertUnder1s('resolve-special rewriteRemInCssValue (100k digits)', () =>
      internals.rewriteRemInCssValue('+' + '0'.repeat(N) + '.remx', 'scaled-rem', 1.25, '--ohc-rem')
    );
    assertUnder1s('host-defaults rewriteRootTagsForShadow (100k digits)', () =>
      internals.rewriteRootTagsForShadow('body{margin:' + '0'.repeat(N) + '.remx}', 20)
    );
    assertUnder1s('emit-css sanitizeCssValueForEmit (100k svg url repeats)', () =>
      internals.sanitizeCssValueForEmit('URL(DATA:IMAGE/SVG+XMLM'.repeat(4348) + '<')
    );
    assertUnder1s('oxygen-compat hasUnsafeSvgDataUrl (100k svg url repeats)', () =>
      internals.hasUnsafeSvgDataUrl('url(data:image/svg+xmlm'.repeat(4348))
    );
    assertUnder1s('admin-sandbox computePayloadFacts ruleRe (100k NUL)', () =>
      sandbox.computePayloadFacts({ html: '', css: '\x00'.repeat(N) + '\x00}\x00{@}', leftoverCss: '' }, 'ohc-')
    );
    assertUnder1s('admin-sandbox computePayloadFacts urlRe (100k @URL)', () =>
      sandbox.computePayloadFacts({ html: '', css: '@URL(U'.repeat(17000) + '"', leftoverCss: '' }, 'ohc-')
    );
    assertUnder1s('admin-sandbox computePayloadFacts propRe (100k dashes)', () =>
      sandbox.computePayloadFacts({ html: '', css: '---'.repeat(33334) + '\x00--N:I', leftoverCss: '' }, 'ohc-')
    );
    assertUnder1s('admin-sandbox computePayloadFacts strRe (100k escaped quotes)', () =>
      sandbox.computePayloadFacts({ html: '', css: 'image-set(' + '\\\n\\"\\'.repeat(20000) + "\\')", leftoverCss: '' }, 'ohc-')
    );
    assertUnder1s('admin-sandbox computePayloadFacts nested/unclosed image( (100k)', () =>
      sandbox.computePayloadFacts({ html: '', css: 'image('.repeat(17000), leftoverCss: '' }, 'ohc-')
    );
  }

  console.log(`PASS 14-redos-equivalence${skipTiming ? ' (equivalence-only)' : ''}`);
}

run().catch((err) => {
  console.error(err && err.stack ? err.stack : err);
  process.exit(1);
});
