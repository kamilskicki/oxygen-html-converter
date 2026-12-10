'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { launchBrowser, compileHtmlWithBrowser, assertDialectClean } = require('./helper.cjs');

const ROOT = path.resolve(__dirname, '..', '..');

function loadCompilerInternals() {
    const ctx = vm.createContext({
    URL,
    TextEncoder,
    CSS: { escape: (s) => String(s) },
    global: {}
  });
  for (const mod of ['utils.js', 'selectors.js', 'media-bands.js', 'collect-rules.js', 'optimize-decls.js', 'emit-css.js', 'emit-html.js', 'index.js']) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, 'compiler', 'src', mod), 'utf8'), ctx, { filename: mod });
  }
  return ctx;
}

async function run() {
  const internals = loadCompilerInternals();

  // 1. CodeQL #9/#10 (js/redos): cleanTwEmptyHack equivalence against baseline cases
  const twEquivalence = [
    ['', ''],
    ['none', 'none'],
    ['var(--tw-empty,)', ''],
    ['var(--tw-empty, )', ''],
    ['var(--tw-empty,/*!*/ /*!*/)', ''],
    ['var(--tw-empty, /* comment */ )', ''],
    ['var(--tw-empty, /* c1 */ /* c2 */)', ''],
    ['VAR( --tw-empty , /*!*/ )', ''],
    ['VAR( --TW-EMPTY , /*!*/ )', 'VAR( --TW-EMPTY , /*!*/ )'],
    ['foo var(--tw-empty,/*!*/ /*!*/) bar', 'foo  bar'],
    ['var(--tw-empty,/*!*/) var(--tw-empty, )', ''],
    ['var(--tw-empty, 1px)', 'var(--tw-empty, 1px)'],
    ['var(--tw-empty, /* unclosed', 'var(--tw-empty, /* unclosed'],
    ['var(--other, /*!*/)', 'var(--other, /*!*/)'],
    ['var(--tw-empty-2, )', 'var(--tw-empty-2, )'],
    ['var(--tw-empty, var(--tw-empty,/*!*/))', 'var(--tw-empty, )'],
    ['  var(--tw-empty, )  ', ''],
    ['inset var(--tw-empty,/*!*/ /*!*/) 0 0 0 1px #000', 'inset  0 0 0 1px #000'],
    // Non-comment token between two comments is preserved (not swallowed as one comment)
    ['var(--tw-empty, /* a */ 1px /* b */)', 'var(--tw-empty, /* a */ 1px /* b */)']
  ];
  for (const [input, expected] of twEquivalence) {
    assert.strictEqual(
      internals.cleanTwEmptyHack(input),
      expected,
      `cleanTwEmptyHack equivalence mismatch for ${JSON.stringify(input)}`
    );
  }

  // Adversarial ReDoS inputs (n = 50,000) must complete well under 1s
  const redosInputs = [
    'var(--tw-empty,/*' + '*//*'.repeat(50000),
    'var(--tw-empty,/*' + '/*'.repeat(50000),
    'var(--tw-empty,/*'.repeat(50000),
    'var(--tw-empty,/*'.repeat(25000) + '*/'
  ];
  for (const adv of redosInputs) {
    const t0 = Date.now();
    const out = internals.cleanTwEmptyHack(adv);
    const dt = Date.now() - t0;
    assert.strictEqual(out, adv, 'Unclosed/non-matching adversarial var(--tw-empty,...) must be returned unchanged');
    assert.ok(dt < 1000, `cleanTwEmptyHack exceeded 1s (${dt}ms) on adversarial input (len=${adv.length})`);
  }

  // 2. Super-linear regex audit fixes: extractImportsFromCssText, parseDeclarations (!important), evalWidthFeatureAtPx
  {
    const clone = (v) => JSON.parse(JSON.stringify(v));
    const imp1 = clone(internals.extractImportsFromCssText('@import url("https://fonts.googleapis.com/css2?family=Inter"); body { color: red; }'));
    assert.deepStrictEqual(imp1, {
      imports: [{ url: 'https://fonts.googleapis.com/css2?family=Inter', layerName: null, media: '' }],
      stripped: ' body { color: red; }'
    });
    const imp2 = clone(internals.extractImportsFromCssText('@import "https://fonts.bunny.net/css?family=inter" screen and (min-width: 600px); .a{}'));
    assert.deepStrictEqual(imp2, {
      imports: [{ url: 'https://fonts.bunny.net/css?family=inter', layerName: null, media: 'screen and (min-width: 600px)' }],
      stripped: ' .a{}'
    });
    const imp3 = clone(internals.extractImportsFromCssText('@import \'https://use.typekit.net/abc.css\' layer; .c{}'));
    assert.deepStrictEqual(imp3, {
      imports: [{ url: 'https://use.typekit.net/abc.css', layerName: '', media: '' }],
      stripped: ' .c{}'
    });

    const advImport = '@import a '.repeat(50000);
    const t0 = Date.now();
    const impAdv = internals.extractImportsFromCssText(advImport);
    const dt = Date.now() - t0;
    assert.strictEqual(impAdv.imports.length, 0);
    assert.ok(dt < 1000, `extractImportsFromCssText exceeded 1s (${dt}ms) on adversarial input`);
  }

  // Timing proof for admin-sandbox computePayloadFacts fallback and CLI injectHeadScript
  {
    const sandbox = require(path.join(ROOT, 'assets', 'js', 'admin-sandbox.js'));
    const t0 = Date.now();
    const facts = sandbox.computePayloadFacts({ html: '<a '.repeat(50000), css: '', leftoverCss: '' }, 'ohc-');
    const dt = Date.now() - t0;
    assert.strictEqual(facts.linkCount, 0);
    assert.ok(dt < 1000, `computePayloadFacts exceeded 1s (${dt}ms) on adversarial <a input`);

    const cli = require(path.join(ROOT, 'bin', 'ohc-compile.cjs'));
    const t1 = Date.now();
    cli.injectHeadScript('<html '.repeat(50000), '<script></script>');
    const dt1 = Date.now() - t1;
    assert.ok(dt1 < 1000, `injectHeadScript exceeded 1s (${dt1}ms) on adversarial <html input`);
  }

  {
    const decls = internals.parseDeclBlock('color: red !important; margin: 0;');
    assert.strictEqual(decls.length, 2);
    assert.strictEqual(decls[0].value, 'red');
    assert.strictEqual(decls[0].important, true);
    const advDecl = 'content: a' + ' '.repeat(50000) + 'b;';
    const t0 = Date.now();
    const parsedAdv = internals.parseDeclBlock(advDecl);
    const dt = Date.now() - t0;
    assert.strictEqual(parsedAdv.length, 1);
    assert.strictEqual(parsedAdv[0].important, false);
    assert.ok(dt < 1000, `parseDeclBlock exceeded 1s (${dt}ms) on adversarial input`);
  }

  {
    assert.strictEqual(internals.evalWidthFeatureAtPx('max-width: 767px', 700), true);
    assert.strictEqual(internals.evalWidthFeatureAtPx('min-width: 768px', 700), false);
    assert.strictEqual(internals.evalWidthFeatureAtPx('600px <= width <= 1024px', 800), true);
    assert.strictEqual(internals.evalWidthFeatureAtPx('600px < width < 1024px', 600), false);
    assert.strictEqual(internals.evalWidthFeatureAtPx('width >= 768px', 768), true);
    assert.strictEqual(internals.evalWidthFeatureAtPx('768px <= width', 768), true);
    assert.strictEqual(internals.evalWidthFeatureAtPx('768px <= width', 767), false);

    const advMedia1 = 'a' + ' '.repeat(50000) + '=width';
    const advMedia2 = 'a' + ' '.repeat(50000) + '=x';
    const t0 = Date.now();
    assert.strictEqual(internals.evalWidthFeatureAtPx(advMedia1, 800), false);
    assert.strictEqual(internals.evalWidthFeatureAtPx(advMedia2, 800), false);
    const dt = Date.now() - t0;
    assert.ok(dt < 1000, `evalWidthFeatureAtPx exceeded 1s (${dt}ms) on adversarial input`);
  }

  // 3. CodeQL #15/#17 (js/incomplete-url-scheme-check): allowlist-based data: policy
  {
    // Safe schemes and allowlisted raster/font data URIs
    assert.strictEqual(internals.isUnsafeUrl('https://example.com/a'), false);
    assert.strictEqual(internals.isUnsafeUrl('/relative/path.png'), false);
    assert.strictEqual(internals.isUnsafeUrl('#anchor'), false);
    assert.strictEqual(internals.isUnsafeUrl('mailto:hi@example.com'), false);
    for (const mime of ['image/png', 'image/jpeg', 'image/jpg', 'image/gif', 'image/webp', 'image/avif']) {
      assert.strictEqual(internals.isUnsafeUrl(`data:${mime};base64,AA==`), false, `Expected safe ${mime}`);
    }
    assert.strictEqual(internals.isUnsafeUrl('data:font/woff2;base64,AA=='), false, 'Expected safe font/woff2');
    assert.strictEqual(internals.isUnsafeUrl('data:application/font-woff2;base64,AA=='), false, 'Expected safe application/font-woff2');

    // SVG data URI allowed ONLY when allowSvgImage is true (HTML <img src>)
    const svgData = 'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg"%3E%3C/svg%3E';
    assert.strictEqual(internals.isUnsafeUrl(svgData), true, 'data:image/svg+xml must be unsafe on generic attributes');
    assert.strictEqual(internals.isUnsafeUrl(svgData, { allowSvgImage: true }), false, 'data:image/svg+xml must be allowed on <img src>');
    assert.strictEqual(internals.isUnsafeUrl('data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=', { allowSvgImage: true }), false);

    // Unsafe schemes and non-allowlisted data: types
    for (const bad of [
      'javascript:alert(1)',
      '  JaVa\tScRiPt:alert(1)',
      'vbscript:msgbox(1)',
      'data:text/html,<script>alert(1)</script>',
      'data:text/html;base64,PHNjcmlwdD4=',
      'data:application/xhtml+xml,<svg/>',
      'data:text/javascript,alert(1)',
      'data:application/javascript,alert(1)',
      'data:text/plain,hello',
      'data:application/pdf;base64,AA==',
      'data:font/svg+xml,<svg/>',
      'data:;base64,PHNjcmlwdD4=',
      'data:image/png', // missing comma
      '  d\na\tt\ra:text/html,<svg>'
    ]) {
      assert.strictEqual(internals.isUnsafeUrl(bad), true, `Expected unsafe URL: ${bad}`);
      assert.strictEqual(internals.isUnsafeUrl(bad, { allowSvgImage: true }), true, `Expected unsafe URL even on img src: ${bad}`);
    }
  }

  // 4. CodeQL #20/#21 (js/incomplete-sanitization): CSS string escaping for \, ", ', newlines/CR/FF
  {
    const trickyUrl = 'https://fonts.googleapis.com/css2?family=Inter\\");body{color:red}\n\r\f</style>';
    const escapedDbl = internals.escapeCssString(trickyUrl, '"');
    assert.strictEqual(
      escapedDbl,
      'https://fonts.googleapis.com/css2?family=Inter\\\\\\");body{color:red}\\a \\d \\c \\3c /style>'
    );
    assert.ok(!escapedDbl.includes('\n') && !escapedDbl.includes('\r') && !escapedDbl.includes('\f'), 'Must escape LF/CR/FF');
    assert.ok(!escapedDbl.includes('</'), 'Must neutralise </ sequences');

    const escapedSgl = internals.escapeCssString("a\\b'c\nd", "'");
    assert.strictEqual(escapedSgl, "a\\\\b\\'c\\a d");

    // Verify emitAllCss escapes fontImports URLs containing \, ", and newline without breaking out of @import
    const emptyFin = {
      compressedBands: [new Map()],
      compressedLeftover: [],
      pseudoTargets: new Set()
    };
    const emitted = internals.emitAllCss(
      emptyFin,
      { tempRootClass: '__ohc_root__', orderedClasses: [], svgDescClasses: [], elToClass: new Map() },
      [{ name: 'base', maxWidth: null }],
      new Map(),
      [],
      [],
      [],
      [trickyUrl],
      { prefix: 'ohc-' },
      { breakpoints: {}, output: {} }
    );
    assert.strictEqual(
      emitted.leftoverCss,
      `@import url("${escapedDbl}");`,
      'emitAllCss must escape \\, ", newlines, and </ in @import url("...")'
    );

    // Verify normalizeAndTrackCssValueUrls uses escapeCssString on unquoted URLs containing \, ", and newline
    const tracker = internals.createUrlTracker();
    const normCss = internals.normalizeAndTrackCssValueUrls(
      'url(foo\\bar"baz\nqux.png)',
      null,
      tracker
    );
    assert.strictEqual(
      normCss,
      'url("foo\\\\bar\\"baz\\a qux.png")',
      'normalizeAndTrackCssValueUrls must escape \\, ", and newline'
    );
  }

  // 5. CodeQL #30: compiler Tailwind CDN URL detector uses URL parsing + exact hostname + https: check
  {
    assert.strictEqual(internals.isTailwindCdnScriptUrl('https://cdn.tailwindcss.com'), true);
    assert.strictEqual(internals.isTailwindCdnScriptUrl('//cdn.tailwindcss.com/3.4.17'), true);
    assert.strictEqual(internals.isTailwindCdnScriptUrl('https://cdn.tailwindcss.com/3.4.17'), true);
    assert.strictEqual(internals.isTailwindCdnScriptUrl('https://cdn.jsdelivr.net/npm/@tailwindcss/browser@4'), true);
    assert.strictEqual(internals.isTailwindCdnScriptUrl('https://unpkg.com/@tailwindcss/browser@4'), true);
    assert.strictEqual(internals.isTailwindCdnScriptUrl('http://cdn.tailwindcss.com'), false);
    assert.strictEqual(internals.isTailwindCdnScriptUrl('https://cdn.tailwindcss.com:8443/'), false);
    assert.strictEqual(internals.isTailwindCdnScriptUrl('https://user@cdn.tailwindcss.com/'), false);
    assert.strictEqual(internals.isTailwindCdnScriptUrl('tailwindcss.js'), false);
    assert.strictEqual(internals.isTailwindCdnScriptUrl('/js/tailwindcss.min.js'), false);
    assert.strictEqual(internals.isTailwindCdnScriptUrl('https://evil.example/cdn.tailwindcss.com'), false);
    assert.strictEqual(internals.isTailwindCdnScriptUrl('https://notcdn.tailwindcss.com/'), false);
    assert.strictEqual(internals.isTailwindCdnScriptUrl('https://cdn.tailwindcss.com.evil.example/'), false);
  }

  // End-to-end browser verification: raw-text breakout stripping via real DOM preprocessor, data-uri-svg-img, @import
  const browser = await launchBrowser();
  try {
    // Verify the real browser-side DOM preprocessor (OHCAdminSandbox.prepareSourceDocument) strips
    // live on*/srcdoc even on raw-text breakout payloads (xmp, iframe, noembed, noframes, noscript, etc.)
    {
      const adminSandboxSource = fs.readFileSync(path.join(ROOT, 'assets', 'js', 'admin-sandbox.js'), 'utf8');
      const rawTextCases = [
        '<xmp><a title="</xmp><img src=x onerror=alert(1)>"></xmp>',
        '<noscript><a title="</noscript><img src=x onerror=alert(1)>"></noscript>',
        '<iframe><a title="</iframe><img src=x onerror=alert(1)>"></iframe>',
        '<noembed><a title="</noembed><img src=x onerror=alert(1)>"></noembed>',
        '<noframes><a title="</noframes><img src=x onerror=alert(1)>"></noframes>',
        '<textarea><a title="</textarea><img src=x onerror=alert(1)>"></textarea>',
        '<!--><img src=x onerror=alert(1)>-->',
        '<svg><style><img src=x onerror=alert(1)></style></svg>',
        '<iframe srcdoc="<script>alert(1)</script>"></iframe>'
      ];
      const prepPage = await browser.newPage({ javaScriptEnabled: true });
      const checkPage = await browser.newPage({ javaScriptEnabled: false });
      try {
        await prepPage.addScriptTag({ content: adminSandboxSource });
        for (const payload of rawTextCases) {
          const serialized = await prepPage.evaluate((html) => {
            const prepared = window.OHCAdminSandbox.prepareSourceDocument(html, 'none');
            return window.OHCAdminSandbox.serializeDocument(prepared.doc);
          }, payload);
          await checkPage.setContent(serialized);
          const liveUnsafe = await checkPage.evaluate(() => {
            const hits = [];
            for (const el of document.querySelectorAll('*')) {
              for (const a of el.attributes) {
                if (/^on/i.test(a.name) || a.name.toLowerCase() === 'srcdoc') {
                  hits.push(el.localName + '[' + a.name + ']');
                }
              }
            }
            return hits;
          });
          assert.deepStrictEqual(
            liveUnsafe,
            [],
            `Real DOM preprocessor left live unsafe attrs for ${payload}: ${JSON.stringify(liveUnsafe)} in ${serialized}`
          );
        }
      } finally {
        await prepPage.close();
        await checkPage.close();
      }
    }
    // Verify Chromium parses the escaped @import url("...") inside <style> as a single @import rule (no breakout into body{color:red})
    {
      const trickyUrl = 'https://fonts.googleapis.com/css2?family=Inter\\");body{color:red}\n\r\f';
      const importLine = `@import url("${internals.escapeCssString(trickyUrl, '"')}");`;
      const page = await browser.newPage();
      try {
        await page.route('**/*', (route) => route.abort('blockedbyclient'));
        const ruleInfo = await page.evaluate((cssLine) => {
          const st = document.createElement('style');
          st.textContent = cssLine;
          document.head.appendChild(st);
          const rules = st.sheet ? st.sheet.cssRules : [];
          return {
            length: rules.length,
            firstType: rules[0] ? rules[0].constructor.name : null,
            firstHref: rules[0] && rules[0].href ? rules[0].href : null
          };
        }, importLine);
        assert.strictEqual(ruleInfo.length, 1, 'Escaped @import must parse as exactly 1 rule (no CSS injection breakout)');
        assert.strictEqual(ruleInfo.firstType, 'CSSImportRule');
        assert.strictEqual(ruleInfo.firstHref, trickyUrl, 'CSSOM decoded href must match original URL verbatim');
      } finally {
        await page.close();
      }
    }
    const svgFixtureHtml = fs.readFileSync(path.join(ROOT, 'fixtures', 'html', 'regressions', 'data-uri-svg-img.html'), 'utf8');
    const svgRes = await compileHtmlWithBrowser(browser, svgFixtureHtml, { scripts: 'none', offline: true });
    assertDialectClean(svgRes.dialectHtml, 'data-uri-svg-img');
    assert.ok(svgRes.html.includes('data:image/svg+xml,%3Csvg'), 'UTF-8 data:image/svg+xml <img src> must survive');
    assert.ok(svgRes.html.includes('data:image/svg+xml;base64,'), 'Base64 data:image/svg+xml <img src> must survive');

    const mixedDataHtml = `<!doctype html><html><head><style>
      .bg { background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='10' height='10'%3E%3C/svg%3E"); }
    </style></head><body>
      <div class="bg">
        <img id="ok-png" src="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=" alt="ok">
        <img id="ok-svg" src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 10 10'%3E%3Crect width='10' height='10'/%3E%3C/svg%3E" alt="svg">
        <img id="bad-img" src="data:text/plain,nope" alt="bad">
        <a id="bad-svg-link" href="data:image/svg+xml,<svg onload=alert(1)>">bad svg link</a>
        <a id="bad-txt-link" href="data:text/plain,phish">bad txt link</a>
        <a id="bad-vb-link" href="vbscript:msgbox(1)">bad vb</a>
      </div>
    </body></html>`;
    const mixRes = await compileHtmlWithBrowser(browser, mixedDataHtml, { scripts: 'none', offline: true });
    assertDialectClean(mixRes.dialectHtml, 'mixed-data-urls');
    assert.ok(mixRes.html.includes('id="ok-png"') && mixRes.html.includes('data:image/png;base64,'), 'PNG data URI on img must survive');
    assert.ok(mixRes.html.includes('id="ok-svg"') && mixRes.html.includes('data:image/svg+xml,'), 'SVG data URI on img must survive');
    assert.ok(!mixRes.html.includes('data:text/plain'), 'Non-allowlisted data:text/plain must be stripped/neutralized');
    assert.ok(!mixRes.html.includes('vbscript:'), 'vbscript: must be neutralized');
    assert.ok(mixRes.html.includes('id="bad-svg-link" href="#"'), 'data:image/svg+xml on <a href> must be neutralized to #');
    assert.ok(
      mixRes.css.includes('data:image/svg+xml') || mixRes.leftoverCss.includes('data:image/svg+xml'),
      'CSS url(data:image/svg+xml,...) must remain intact'
    );
  } finally {
    await browser.close();
  }

  console.log('PASS 13-codeql-security');
}

run().catch((err) => {
  console.error(err && err.stack ? err.stack : err);
  process.exit(1);
});
