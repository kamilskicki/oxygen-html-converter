'use strict';

const assert = require('assert');
const path = require('path');
const { chromium } = require('playwright');
const { compileHtmlWithBrowser } = require('../../bin/ohc-compile.cjs');
const { lintHtml } = require('../visual/dialect-lint.cjs');

async function launchBrowser() {
  return chromium.launch({
    executablePath: process.env.OHC_CHROMIUM || '/usr/bin/chromium',
    headless: true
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

async function assertRenderParity(browser, sourceHtml, compiledHtml, widths, queries, label) {
  for (const w of widths) {
    const src = await getComputedMap(browser, sourceHtml, w, queries, { javaScriptEnabled: true });
    const cmp = await getComputedMap(browser, compiledHtml, w, queries, { javaScriptEnabled: false });
    for (const q of queries) {
      assert.deepStrictEqual(
        cmp[q.key],
        src[q.key],
        `[${label}] Render mismatch at ${w}px for ${q.key} (${q.selector}):\n  compiled: ${JSON.stringify(cmp[q.key])}\n  source:   ${JSON.stringify(src[q.key])}`
      );
    }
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
  getComputedMap,
  assertRenderParity,
  assertDialectClean
};
