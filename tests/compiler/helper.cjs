'use strict';

const assert = require('assert');
const { chromium } = require('playwright');
const {
  compileHtmlWithBrowser,
  verifyPairWithBrowser,
  loadHostResetCss,
  COMPUTED_GATE_PROPS,
  isComputedPropEqual
} = require('../../bin/ohc-compile.cjs');
const { lintHtml } = require('../visual/dialect-lint.cjs');

async function launchBrowser() {
  return chromium.launch({
    executablePath: process.env.OHC_CHROMIUM || '/usr/bin/chromium',
    headless: true
  });
}

function splitTopBlocks(css) {
  const out = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < css.length; i++) {
    const ch = css[i];
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) {
        out.push(css.slice(start, i + 1).trim());
        start = i + 1;
      }
    }
  }
  return out.filter(Boolean);
}

/**
 * Simulate Oxygen's per-selector CSS regrouping in reverse class order
 * to verify cross-class order independence.
 */
function reverseDialectOrder(compiledHtml) {
  return compiledHtml.replace(/(<style\s+data-ohc-dialect>)([\s\S]*?)(<\/style>)/i, (m, open, body, close) => {
    const groups = new Map();
    const order = [];
    for (const blk of splitTopBlocks(body)) {
      const items = [];
      if (blk.startsWith('@media')) {
        const idx = blk.indexOf('{');
        const mq = blk.slice(0, idx);
        const inner = blk.slice(idx + 1, -1);
        for (const r of splitTopBlocks(inner)) {
          const cls = (r.match(/\.([a-zA-Z0-9_-]+)/) || [])[1] || '__other';
          items.push({ key: cls, css: mq + '{' + r + '}', media: true });
        }
      } else if (blk.startsWith('@')) {
        items.push({ key: '@' + blk.slice(0, 40), css: blk, media: false });
      } else {
        const cls = (blk.match(/\.([a-zA-Z0-9_-]+)/) || [])[1] || '__other';
        items.push({ key: cls, css: blk, media: false });
      }
      for (const it of items) {
        if (!groups.has(it.key)) {
          groups.set(it.key, { base: [], media: [] });
          order.push(it.key);
        }
        groups.get(it.key)[it.media ? 'media' : 'base'].push(it.css);
      }
    }
    const regrouped = order.reverse().map(k => groups.get(k).base.concat(groups.get(k).media).join('\n')).join('\n');
    return open + regrouped + close;
  });
}

async function getComputedMap(browser, html, width, selectorPropList, opts = {}) {
  const ctx = await browser.newContext({
    viewport: { width, height: 900 },
    deviceScaleFactor: 1,
    javaScriptEnabled: opts.javaScriptEnabled !== false
  });
  try {
    const page = await ctx.newPage();
    await page.setContent(html, { waitUntil: 'load' });
    return await page.evaluate((queries) => {
      const out = {};
      for (const q of queries) {
        const el = document.querySelector(q.selector);
        if (!el) {
          out[q.key] = { __missing: true };
          continue;
        }
        const cs = q.pseudo ? window.getComputedStyle(el, q.pseudo) : window.getComputedStyle(el);
        const rec = {};
        for (const prop of q.props) {
          rec[prop] = cs.getPropertyValue(prop);
        }
        if (q.rect) {
          const r = el.getBoundingClientRect();
          rec.__width = Math.round(r.width * 10) / 10;
          rec.__height = Math.round(r.height * 10) / 10;
        }
        out[q.key] = rec;
      }
      return out;
    }, selectorPropList);
  } finally {
    await ctx.close();
  }
}

/**
 * Full-document computed-style parity check across all 79 COMPUTED_GATE_PROPS
 * for every aligned element at every requested width, plus optional reverse-order regrouping check.
 */
async function assertFullComputedParity(browser, sourceHtml, compiledHtml, widths, label, opts = {}) {
  const res = await verifyPairWithBrowser(browser, sourceHtml, compiledHtml, {
    widths,
    offline: opts.offline !== false,
    isFilePath: false,
    sourceJavaScriptEnabled: opts.sourceJavaScriptEnabled !== false,
    maxOffenders: 15
  });
  assert.strictEqual(
    res.unmatchedElements,
    0,
    `[${label}] Unmatched elements (${res.unmatchedElements}): ${JSON.stringify(res.offenders.slice(0, 5))}`
  );
  assert.strictEqual(
    res.totalDiffs,
    0,
    `[${label}] Computed-style gate failed with ${res.totalDiffs} el×prop diff(s) across ${res.elements} elements:\n  ` +
      res.offenders.slice(0, 8).map(o => `${o.width}px ${o.tag}.${o.cls} [${o.prop}]: ${o.source} -> ${o.compiled}`).join('\n  ')
  );

  if (opts.checkOrderIndependence !== false) {
    const revHtml = reverseDialectOrder(compiledHtml);
    const revRes = await verifyPairWithBrowser(browser, sourceHtml, revHtml, {
      widths,
      offline: opts.offline !== false,
      isFilePath: false,
      sourceJavaScriptEnabled: opts.sourceJavaScriptEnabled !== false,
      maxOffenders: 10
    });
    assert.strictEqual(
      revRes.totalDiffs,
      0,
      `[${label}] Order-dependence detected under Oxygen-style regrouping (${revRes.totalDiffs} diff(s)):\n  ` +
        revRes.offenders.slice(0, 6).map(o => `${o.width}px ${o.tag}.${o.cls} [${o.prop}]: ${o.source} -> ${o.compiled}`).join('\n  ')
    );
  }
  return res;
}

/**
 * Targeted + wide computed-style parity assertion.
 * Runs targeted queries (supporting pseudo-elements & rects) AND full-document wide parity
 * unless opts.skipFullDoc is set (e.g. when body has non-zero author margin intentionally dropped).
 */
async function assertRenderParity(browser, sourceHtml, compiledHtml, widths, queries, label, opts = {}) {
  if (queries && queries.length > 0) {
    for (const w of widths) {
      const src = await getComputedMap(browser, sourceHtml, w, queries, { javaScriptEnabled: true });
      const cmp = await getComputedMap(browser, compiledHtml, w, queries, { javaScriptEnabled: false });
      for (const q of queries) {
        const sObj = src[q.key];
        const cObj = cmp[q.key];
        for (const k of Object.keys(sObj)) {
          if (k.startsWith('__')) {
            assert.strictEqual(
              cObj[k],
              sObj[k],
              `[${label}] Render mismatch at ${w}px for ${q.key} (${q.selector}) [${k}]: compiled=${cObj[k]} source=${sObj[k]}`
            );
          } else {
            assert(
              isComputedPropEqual(k, sObj[k], cObj[k], sObj, cObj, false),
              `[${label}] Render mismatch at ${w}px for ${q.key} (${q.selector}) [${k}]:\n  compiled: ${JSON.stringify(cObj[k])}\n  source:   ${JSON.stringify(sObj[k])}`
            );
          }
        }
      }
    }
  }
  if (!opts.skipFullDoc) {
    await assertFullComputedParity(browser, sourceHtml, compiledHtml, widths, label, opts);
  }
}

function assertDialectClean(dialectHtml, label) {
  const res = lintHtml(dialectHtml, label || 'dialect.html');
  assert.strictEqual(
    res.errors,
    0,
    `[${label}] Dialect lint failed with ${res.errors} error(s): ${JSON.stringify(res.rules.filter(r => r.count > 0))}`
  );
  return res;
}

module.exports = {
  launchBrowser,
  compileHtmlWithBrowser,
  verifyPairWithBrowser,
  loadHostResetCss,
  COMPUTED_GATE_PROPS,
  reverseDialectOrder,
  getComputedMap,
  assertFullComputedParity,
  assertRenderParity,
  assertDialectClean
};
