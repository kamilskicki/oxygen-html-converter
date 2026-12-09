'use strict';

const assert = require('assert');
const {
  launchBrowser,
  compileHtmlWithBrowser,
  getComputedMap,
  assertDialectClean
} = require('./helper.cjs');

async function run() {
  const browser = await launchBrowser();
  try {
    const html = `<!doctype html><html><head>
      <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;700&display=swap">
      <style>
        body { margin: 0; }
        .reveal { opacity: 0; transform: translateY(30px); }
        .reveal.visible { opacity: 1; transform: none; }
        .hover-wrap .hover-only { opacity: 0; }
        .hover-wrap:hover .hover-only { opacity: 1; }
        .icon-css { width: 32px; height: 32px; color: rgb(20, 100, 200); }
        .icon-css path { fill: rgb(200, 50, 50); }
      </style>
    </head><body>
      <div id="rev" class="reveal">Revealed section</div>
      <div class="hover-wrap"><div id="hov" class="hover-only">Hover only</div></div>
      <a id="bad-js" href="javascript:alert(1)" onclick="evil()">JS Link</a>
      <a id="bad-data" href="data:text/html,<script>alert(1)</script>">Data Link</a>
      <iframe id="bad-frame" srcdoc="<p>bad</p>"></iframe>
      <script>window.__ran = true;</script>
      <svg id="svg-css" class="icon-css" viewBox="0 0 24 24"><path d="M0 0h24v24H0z"/></svg>
      <svg id="svg-attr" width="40" height="40" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/></svg>
    </body></html>`;

    const res = await compileHtmlWithBrowser(browser, html, { scripts: 'tailwind', offline: true });
    assertDialectClean(res.dialectHtml, 'reveal-sanitize-svg');

    // Google Fonts link -> @import at top of leftoverCss
    assert(
      res.leftoverCss.startsWith('@import url("https://fonts.googleapis.com/css2?family=Inter'),
      'Google Fonts link must become @import at top of leftoverCss'
    );

    // Script / handler / unsafe URL / srcdoc removal
    assert(!res.html.includes('<script'), 'script tags must be stripped');
    assert(!res.html.includes('onclick'), 'on* attributes must be stripped');
    assert(!res.html.includes('javascript:'), 'javascript: URLs must be sanitized');
    assert(!res.html.includes('data:text/html'), 'data:text/html URLs must be sanitized');
    assert(!res.html.includes('srcdoc'), 'srcdoc attribute must be stripped');
    assert.strictEqual(res.report.scripts.removed, 1, 'should report 1 removed script');

    // Reveal fixup: #rev becomes visible, #hov stays opacity: 0
    assert.strictEqual(res.report.scripts.revealFixups, 1, 'should report 1 reveal fixup');

    // Preview HTML wraps SVGs in <div class="GEN ohc-svg"><svg ...>
    assert(/\bclass="[^"]*\bohc-svg"/.test(res.previewHtml), 'preview HTML must wrap SVGs in ohc-svg wrapper');
    assert(!/\bclass="[^"]*\bohc-svg"/.test(res.html), 'dialect HTML must NOT include preview-only ohc-svg wrapper');

    // Check computed styles in compiled preview document AND render parity on non-revealed/SVG elements
    const cmp = await getComputedMap(browser, res.compiledHtml, 1440, [
      { key: 'rev', selector: '#rev', props: ['opacity', 'transform'] },
      { key: 'hov', selector: '#hov', props: ['opacity'] },
      { key: 'svgCssWrap', selector: '.ohc-svg:has(#svg-css)', props: ['width', 'height', 'color'], rect: true },
      { key: 'svgAttrWrap', selector: '.ohc-svg:has(#svg-attr)', props: ['width', 'height'], rect: true },
      { key: 'svgPath', selector: '#svg-css path', props: ['fill'] }
    ], { javaScriptEnabled: false });

    const src = await getComputedMap(browser, html, 1440, [
      { key: 'hov', selector: '#hov', props: ['opacity'] },
      { key: 'svgCss', selector: '#svg-css', props: ['width', 'height', 'color'], rect: true },
      { key: 'svgAttr', selector: '#svg-attr', props: ['width', 'height'], rect: true },
      { key: 'svgPath', selector: '#svg-css path', props: ['fill'] }
    ], { javaScriptEnabled: false });

    assert.strictEqual(cmp.rev.opacity, '1', 'reveal element must be opacity:1');
    assert.strictEqual(cmp.rev.transform, 'none', 'reveal element transform must be reset');
    assert.strictEqual(cmp.hov.opacity, src.hov.opacity, 'hover-only element must stay opacity:0 matching source');
    assert.strictEqual(cmp.svgCssWrap.__width, src.svgCss.__width, 'CSS-sized SVG wrapper width must match source');
    assert.strictEqual(cmp.svgCssWrap.__height, src.svgCss.__height, 'CSS-sized SVG wrapper height must match source');
    assert.strictEqual(cmp.svgCssWrap.color, src.svgCss.color, 'CSS-sized SVG color must match source');
    assert.strictEqual(cmp.svgAttrWrap.__width, src.svgAttr.__width, 'attr-sized SVG wrapper width must match source');
    assert.strictEqual(cmp.svgAttrWrap.__height, src.svgAttr.__height, 'attr-sized SVG wrapper height must match source');
    assert.strictEqual(cmp.svgPath.fill, src.svgPath.fill, 'SVG descendant fill must match source');
    assert(!res.html.includes('<iframe'), 'iframe must be stripped completely');
    assert(!res.html.includes('data-ohc-src'), 'dialect HTML must never contain preview-only data-ohc-src');
    assert(res.previewHtml.includes('data-ohc-src="0"'), 'preview HTML must include data-ohc-src index attributes');

    console.log('PASS 05-reveal-sanitize-svg');
  } finally {
    await browser.close();
  }
}

run().catch((err) => { console.error(err); process.exit(1); });
