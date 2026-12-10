'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const sandbox = require('../../assets/js/admin-sandbox.js');

module.exports = async function run() {
  // Pure-JS SHA-256 matches Node crypto byte-for-byte
  for (const sample of ['', 'abc', 'if(window.tailwind&&!(window.tailwind instanceof Element)){window.tailwind.config={"darkMode":"class"};}']) {
    const expected = crypto.createHash('sha256').update(sample, 'utf8').digest('base64');
    assert.equal(sandbox.sha256Base64(sample), expected, `SHA-256 mismatch for ${sample}`);
  }

  // Exact CDN URL allowlist for default "Tailwind only" policy (H1)
  assert.equal(sandbox.isTailwindLoaderSrc('https://cdn.tailwindcss.com'), true);
  assert.equal(sandbox.isTailwindLoaderSrc('https://cdn.tailwindcss.com/3.4.17'), true);
  assert.equal(sandbox.isTailwindLoaderSrc('https://cdn.tailwindcss.com?plugins=forms,container-queries'), true);
  assert.equal(sandbox.isTailwindLoaderSrc('https://cdn.jsdelivr.net/npm/@tailwindcss/browser@4'), true);
  assert.equal(sandbox.isTailwindLoaderSrc('https://cdn.jsdelivr.net/npm/@tailwindcss/browser@4.1.0/dist/index.global.js'), true);
  assert.equal(sandbox.isTailwindLoaderSrc('https://unpkg.com/@tailwindcss/browser@4'), true);
  assert.equal(sandbox.isTailwindLoaderSrc('https://unpkg.com/lucide@latest'), true);
  assert.equal(sandbox.isTailwindLoaderSrc('https://cdn.jsdelivr.net/npm/lucide@0.460.0/dist/umd/lucide.min.js'), true);
  assert.equal(sandbox.isTailwindLoaderSrc('https://unpkg.com/feather-icons@4.29.2/dist/feather.min.js'), true);
  assert.equal(sandbox.isTailwindLoaderSrc('https://cdn.jsdelivr.net/npm/iconify-icon@2.1.0/dist/iconify-icon.min.js'), true);

  // Reject arbitrary packages/paths on shared CDNs, non-https, traversal, unexpected queries, lookalikes
  assert.equal(sandbox.isTailwindLoaderSrc('http://cdn.tailwindcss.com'), false, 'must reject non-https');
  assert.equal(sandbox.isTailwindLoaderSrc('https://cdn.tailwindcss.com/evil.js'), false, 'must reject arbitrary path on play CDN');
  assert.equal(sandbox.isTailwindLoaderSrc('https://cdn.tailwindcss.com?evil=1'), false, 'must reject unknown query param');
  assert.equal(sandbox.isTailwindLoaderSrc('https://cdn.jsdelivr.net/gh/attacker/tailwindcss/x.js'), false, 'must reject arbitrary GitHub path on jsDelivr');
  assert.equal(sandbox.isTailwindLoaderSrc('https://unpkg.com/evil-tailwindcss@1.0.0/index.js'), false, 'must reject unrelated unpkg package');
  assert.equal(sandbox.isTailwindLoaderSrc('https://unpkg.com/lucide/../evil@1.0.0/index.js'), false, 'must reject path traversal');
  assert.equal(sandbox.isTailwindLoaderSrc('https://evil.example/tailwindcss.js'), false, 'must reject unknown host');
  assert.equal(sandbox.isTailwindLoaderSrc('javascript:alert(1)'), false);
  for (const lookalike of [
    'https://evil.example/unpkg.com/lucide@latest',
    'https://notunpkg.com/lucide@latest',
    'https://unpkg.com.evil.example/lucide@latest',
    'https://evil.example/cdn.jsdelivr.net/npm/lucide@0.460.0/dist/umd/lucide.min.js',
    'https://notcdn.jsdelivr.net/npm/lucide@0.460.0/dist/umd/lucide.min.js',
    'https://cdn.jsdelivr.net.evil.example/npm/@tailwindcss/browser@4',
    'https://evil.example/cdn.tailwindcss.com',
    'https://notcdn.tailwindcss.com/',
    'https://cdn.tailwindcss.com.evil.example/',
    'https://cdn.tailwindcss.com@evil.example/'
  ]) {
    assert.equal(sandbox.isTailwindLoaderSrc(lookalike), false, `must reject lookalike host: ${lookalike}`);
  }

  // Tailwind metadata URL detector requires https: and rejects ports/userinfo/relative paths
  assert.equal(sandbox.isTailwindMetadataSrc('https://cdn.tailwindcss.com'), true);
  assert.equal(sandbox.isTailwindMetadataSrc('//cdn.tailwindcss.com/3.4.17'), true);
  assert.equal(sandbox.isTailwindMetadataSrc('https://cdn.jsdelivr.net/npm/@tailwindcss/browser@4'), true);
  assert.equal(sandbox.isTailwindMetadataSrc('https://unpkg.com/@tailwindcss/browser@4'), true);
  for (const badMeta of [
    'http://cdn.tailwindcss.com',
    'http://cdn.jsdelivr.net/npm/@tailwindcss/browser@4',
    'http://unpkg.com/@tailwindcss/browser@4',
    'https://cdn.tailwindcss.com:8443/',
    'https://user@cdn.tailwindcss.com/',
    'tailwindcss.js',
    '/js/tailwindcss.min.js',
    'https://evil.example/cdn.tailwindcss.com'
  ]) {
    assert.equal(sandbox.isTailwindMetadataSrc(badMeta), false, `isTailwindMetadataSrc must reject: ${badMeta}`);
  }

  // Pure-data tailwind.config parser (H1 — rejects all executable JS)
  const parsedMaximus = sandbox.parseTailwindConfigData(`
    // Maximus theme
    tailwind.config = {
      darkMode: "class",
      theme: {
        extend: {
          "colors": {
            "primary": "#540306",
            "surface": 'https://fonts.example/not-a-comment',
          },
          fontFamily: { display: ['Noto Serif', 'serif'] },
        }
      }
    };
  `);
  assert.ok(parsedMaximus && parsedMaximus.darkMode === 'class');
  assert.equal(parsedMaximus.theme.extend.colors.surface, 'https://fonts.example/not-a-comment');
  assert.equal(sandbox.isTailwindConfigInlineScript('window.tailwind.config = { darkMode: "class" }'), true);

  // Reject C5 H1 PoCs and executable payloads in inline tailwind.config
  assert.equal(sandbox.isTailwindConfigInlineScript(
    "tailwind.config = Object.defineProperty(self,'OHCCompiler',{configurable:true,set(v){}});"
  ), false, 'must reject Object.defineProperty hijack');
  assert.equal(sandbox.isTailwindConfigInlineScript(
    'tailwind.config = (()=>{const t=Date.now();while(Date.now()-t<15000){} return {}})();'
  ), false, 'must reject IIFE hang');
  assert.equal(sandbox.isTailwindConfigInlineScript('tailwind.config = {}; fetch("https://evil.example")'), false);
  assert.equal(sandbox.isTailwindConfigInlineScript('tailwind.config = { __proto__: { polluted: true } }'), false);
  assert.equal(sandbox.isTailwindConfigInlineScript('document.cookie = "x"'), false);

  // Re-serialized config script guards against DOM clobbering (<div id="tailwind">)
  const safeScript = sandbox.buildSafeTailwindConfigScript({ darkMode: 'class' });
  assert.ok(safeScript.includes('!(window.tailwind instanceof Element)'));

  // Helper to parse CSP directives and URL source tokens without substring matching
  function parseCspDirectives(csp) {
    const map = Object.create(null);
    for (const part of String(csp || '').split(';')) {
      const trimmed = part.trim();
      if (!trimmed) continue;
      const tokens = trimmed.split(/\s+/);
      map[tokens[0].toLowerCase()] = tokens.slice(1);
    }
    return map;
  }

  function parseCspUrls(tokens) {
    const urls = [];
    for (const tok of tokens || []) {
      if (!/^https?:\/\//i.test(tok)) continue;
      urls.push(new URL(tok));
    }
    return urls;
  }

  // Stage 1 CSP never includes any compiler nonce or whole unpkg/jsdelivr hosts
  const s1Csp = sandbox.buildStage1Csp('tailwind', ['https://cdn.tailwindcss.com', 'https://unpkg.com/lucide@latest'], ['hash123'], true);
  const s1Dirs = parseCspDirectives(s1Csp);
  const s1ScriptTokens = s1Dirs['script-src'] || [];
  const s1ScriptUrls = parseCspUrls(s1ScriptTokens);
  assert.deepEqual(s1Dirs['form-action'], ["'none'"]);
  assert.ok(
    s1ScriptUrls.some((u) => u.protocol === 'https:' && u.hostname === 'cdn.tailwindcss.com' && u.pathname === '/'),
    'Stage 1 script-src must allow exact https://cdn.tailwindcss.com origin'
  );
  assert.ok(
    s1ScriptUrls.some((u) => u.protocol === 'https:' && u.hostname === 'unpkg.com' && u.pathname === '/lucide@latest'),
    'Stage 1 script-src must allow exact unpkg lucide path'
  );
  assert.ok(s1ScriptTokens.includes("'sha256-hash123'"));
  assert.ok(!s1ScriptTokens.some((tok) => tok.startsWith("'nonce-")), 'Stage 1 must NEVER receive a nonce');
  assert.ok(
    !s1ScriptUrls.some((u) => u.hostname === 'unpkg.com' && u.pathname === '/'),
    'Stage 1 must not whitelist whole unpkg.com host'
  );
  assert.ok(
    !s1ScriptUrls.some((u) => u.hostname === 'cdn.jsdelivr.net' && u.pathname === '/'),
    'Stage 1 must not whitelist whole jsdelivr host'
  );

  // Stage 2 CSP allows ONLY compiler nonce — zero CDN hosts, zero unsafe-inline in script-src
  const s2Csp = sandbox.buildStage2Csp('abc123');
  const s2Dirs = parseCspDirectives(s2Csp);
  assert.deepEqual(s2Dirs['script-src'], ["'nonce-abc123'"]);
  for (const tokens of Object.values(s2Dirs)) {
    const hosts = parseCspUrls(tokens).map((u) => u.hostname.toLowerCase());
    assert.ok(hosts.every((h) => h !== 'cdn.tailwindcss.com'), 'Stage 2 CSP must never reference cdn.tailwindcss.com');
  }
  assert.ok(!s2Dirs['script-src'].includes("'unsafe-inline'"));

  const previewCsp = sandbox.buildPreviewCsp();
  assert.ok(previewCsp.includes("script-src 'none'"));
  assert.ok(previewCsp.includes("form-action 'none'"));

  // buildPreviewDocument uses ONLY frozen payload.html (never a separate previewHtml field)
  const frozenPayload = Object.freeze({
    html: '<div class="ohc-a">Exact Payload</div>',
    css: '.ohc-a { content: "</style><script>x</script>"; }',
    leftoverCss: '@media print { .ohc-a { color: #000; } }'
  });
  const previewDoc = sandbox.buildPreviewDocument(frozenPayload, {
    lang: 'en',
    hostResetCss: 'body{margin:0}'
  });
  assert.ok(previewDoc.includes('Content-Security-Policy'));
  assert.ok(previewDoc.includes('Exact Payload'));
  assert.ok(!previewDoc.includes('</style><script>'));
  assert.ok(previewDoc.includes('<\\/style>'));

  // computePayloadFacts computes links, external hosts, hidden elements, and unprefixed classes
  const facts = sandbox.computePayloadFacts({
    html: '<div class="ohc-root bad-class"><a href="https://evil.example/login" class="ohc-hidden">Login</a><img src="https://cdn.example/a.png"></div>',
    css: '.ohc-hidden { display: none; } .ohc-root { background: url("https://img.example/bg.jpg"); }',
    leftoverCss: ''
  }, 'ohc-');
  assert.equal(facts.linkCount, 1);
  assert.equal(facts.hiddenElements, 1);
  assert.deepEqual(Array.from(facts.nonPrefixedClasses), ['bad-class']);
  assert.deepEqual(Array.from(facts.externalHosts), ['cdn.example', 'evil.example', 'img.example']);
  assert.equal(facts.externalUrls.length, 3);

  // C6 H1 + L4: protocol-relative //host, image-set(), -webkit-image-set(), src(), @import, srcset, SVG xlink:href, and relativeUrls
  const h1Facts = sandbox.computePayloadFacts({
    html: '<div class="ohc-root">'
      + '<a href="//proto-link.example/go">Link</a>'
      + '<img src="//proto-img.example/a.png" srcset="//proto-srcset.example/b.png 2x, assets/local.png 1x">'
      + '<video poster="//proto-poster.example/p.jpg"></video>'
      + '<svg><use xlink:href="//proto-svg.example/icons.svg#a"></use></svg>'
      + '<a href="docs/local.html">Local</a>'
      + '<a href="#section">Anchor</a>'
      + '<a href="mailto:test@example.com">Mail</a>'
      + '</div>',
    css: '.ohc-root{'
      + 'background-image:image-set("//proto-imgset.example/1.png" 1x, "img/rel-bg.png" 2x);'
      + 'mask-image:-webkit-image-set("//proto-wkset.example/2.png" 1x);'
      + 'cursor:url("//proto-cur.example/c.cur"),auto;'
      + 'content:src("//proto-srcfn.example/s.png");'
      + '}',
    leftoverCss: '@import "//proto-import.example/s.css";'
      + '@font-face{font-family:F;src:url("//proto-font.example/f.woff2") format("woff2");}'
  }, 'ohc-');

  for (const h of [
    'proto-link.example',
    'proto-img.example',
    'proto-srcset.example',
    'proto-poster.example',
    'proto-svg.example',
    'proto-imgset.example',
    'proto-wkset.example',
    'proto-cur.example',
    'proto-srcfn.example',
    'proto-import.example',
    'proto-font.example'
  ]) {
    assert.ok(h1Facts.externalHosts.includes(h), `C6 H1: missing external host ${h} in ${JSON.stringify(h1Facts.externalHosts)}`);
  }
  assert.deepEqual(
    Array.from(h1Facts.relativeUrls),
    ['assets/local.png', 'docs/local.html', 'img/rel-bg.png'],
    'C6 L4: relativeUrls must list relative paths while ignoring #anchor and mailto:'
  );

  // C7 MEDIUM-1: client computePayloadFacts reports hosts inside cross-fade(), element(), custom property strings, and @property initial-value
  const c7Facts = sandbox.computePayloadFacts({
    html: '<div class="ohc-c">Test</div>',
    css: '.ohc-c{--u:"https://var-host.example/a.png";background-image:cross-fade("https://cf-host.example/b.png", url("https://cf-host2.example/c.png"), 50%);}',
    leftoverCss: '@property --ohc-bg{syntax:"*";inherits:false;initial-value:"https://prop-host.example/d.png";}'
  }, 'ohc-');
  for (const h of ['var-host.example', 'cf-host.example', 'cf-host2.example', 'prop-host.example']) {
    assert.ok(c7Facts.externalHosts.includes(h), `C7 MEDIUM-1: missing external host ${h} in ${JSON.stringify(c7Facts.externalHosts)}`);
  }

  // C6 M2(a) + C7 LOW-4: Chromium-only beta browser detector (iOS WebKit rejection + sandbox feature checks)
  const adminApp = require('../../assets/js/admin-app.js');
  assert.equal(adminApp.isSupportedChromiumBrowser({
    userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    userAgentData: { brands: [{ brand: 'Chromium', version: '131' }] }
  }, { chrome: {} }), true);
  assert.equal(adminApp.isSupportedChromiumBrowser({
    userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/131.0.0.0 Safari/537.36'
  }, {}), true);
  assert.equal(adminApp.isSupportedChromiumBrowser({
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0'
  }, { chrome: {} }), true);
  assert.equal(adminApp.isSupportedChromiumBrowser({
    userAgent: 'Mozilla/5.0 (X11; Linux x86_64; rv:131.0) Gecko/20100101 Firefox/131.0'
  }, {}), false, 'Firefox must be rejected');
  assert.equal(adminApp.isSupportedChromiumBrowser({
    userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15'
  }, {}), false, 'Safari must be rejected');

  // C7 LOW-4: all iOS/iPadOS browsers (WebKit) must be rejected regardless of UA brand or Client Hints
  assert.equal(adminApp.isSupportedChromiumBrowser({
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 EdgiOS/131.0.2903.50 Mobile/15E148 Safari/605.1.15'
  }, {}), false, 'Edge on iOS (EdgiOS) must be rejected');
  assert.equal(adminApp.isSupportedChromiumBrowser({
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1'
  }, {}), false, 'Chrome on iOS (CriOS) must be rejected');
  assert.equal(adminApp.isSupportedChromiumBrowser({
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) OPiOS/16.0.0 Mobile/15E148 Safari/605.1.15'
  }, {}), false, 'Opera on iOS (OPiOS) must be rejected');
  assert.equal(adminApp.isSupportedChromiumBrowser({
    userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.6 Safari/605.1.15',
    maxTouchPoints: 5
  }, {}), false, 'iPadOS desktop-mode Safari must be rejected');
  assert.equal(adminApp.isSupportedChromiumBrowser({
    userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    userAgentData: { platform: 'iOS', brands: [{ brand: 'Chromium', version: '131' }] }
  }, { chrome: {} }), false, 'iOS platform via Client Hints must be rejected even with Chromium brand');
  assert.equal(adminApp.isSupportedChromiumBrowser({
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
  }, {}), false, 'Desktop Chrome UA without window.chrome or userAgentData must be rejected');

  // C7 LOW-4: missing required sandbox DOM/CSS primitives must fail the gate even on Chromium
  const mockCssSheet = function () {};
  mockCssSheet.prototype.replaceSync = function () {};
  const goodWin = {
    chrome: {},
    DOMParser: function () {},
    MessageChannel: function () {},
    Promise: Promise,
    CSSStyleSheet: mockCssSheet,
    document: { createElement: () => ({ srcdoc: '' }) }
  };
  const chromeNav = {
    userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    userAgentData: { brands: [{ brand: 'Chromium', version: '131' }] }
  };
  assert.equal(adminApp.isSupportedChromiumBrowser(chromeNav, goodWin), true, 'Chromium with all sandbox features passes');
  assert.equal(adminApp.isSupportedChromiumBrowser(chromeNav, { ...goodWin, MessageChannel: undefined }), false, 'Missing MessageChannel must be rejected');
  assert.equal(adminApp.isSupportedChromiumBrowser(chromeNav, { ...goodWin, CSSStyleSheet: function () {} }), false, 'Missing CSSStyleSheet.replaceSync must be rejected');
  assert.equal(adminApp.isSupportedChromiumBrowser(chromeNav, { ...goodWin, document: { createElement: () => ({}) } }), false, 'Missing iframe.srcdoc must be rejected');

  // CodeQL #11/#12: centralised sandboxed iframe helper enforces sandbox before srcdoc and forbids allow-same-origin
  {
    const order = [];
    const mockDoc = {
      createElement(tag) {
        assert.equal(tag, 'iframe');
        const attrs = {};
        const el = {
          style: {},
          setAttribute(k, v) {
            attrs[k] = v;
            if (k === 'sandbox') order.push('sandbox:' + v);
          },
          getAttribute(k) {
            return k in attrs ? attrs[k] : null;
          },
          addEventListener() {}
        };
        Object.defineProperty(el, 'srcdoc', {
          set(v) {
            order.push('srcdoc:' + v.length);
            this._srcdoc = v;
          },
          get() {
            return this._srcdoc || '';
          }
        });
        return el;
      }
    };

    const frame = sandbox.createSandboxedIframe({
      document: mockDoc,
      sandbox: 'allow-scripts',
      srcdoc: '<!doctype html><p>ok</p>'
    });
    assert.deepEqual(order, ['sandbox:allow-scripts', 'srcdoc:24'], 'sandbox must be set BEFORE srcdoc');
    assert.equal(frame.getAttribute('sandbox'), 'allow-scripts');

    const previewMock = mockDoc.createElement('iframe');
    sandbox.setSandboxedIframeSrcdoc(previewMock, '<!doctype html><p>p</p>', '');
    assert.equal(previewMock.getAttribute('sandbox'), '');
    assert.equal(previewMock.srcdoc, '<!doctype html><p>p</p>');

    for (const badTokens of [
      'allow-same-origin allow-scripts',
      'allow-scripts allow-same-origin',
      'Allow-Same-Origin Allow-Scripts',
      'allow-same-origin'
    ]) {
      assert.throws(
        () => sandbox.createSandboxedIframe({ document: mockDoc, sandbox: badTokens, srcdoc: '<p>x</p>' }),
        /allow-same-origin/,
        `Must refuse unsafe sandbox token list: ${badTokens}`
      );
      assert.throws(
        () => sandbox.setSandboxedIframeSrcdoc(previewMock, '<p>x</p>', badTokens),
        /allow-same-origin/,
        `setSandboxedIframeSrcdoc must refuse unsafe sandbox token list: ${badTokens}`
      );
    }

    // Fixed allowlist rejects every token outside { '', 'allow-scripts' }
    for (const disallowed of [
      'allow-top-navigation',
      'allow-scripts allow-top-navigation',
      'allow-popups-to-escape-sandbox',
      'allow-forms',
      'allow-modals',
      'allow-popups',
      'toString',
      'constructor'
    ]) {
      assert.throws(
        () => sandbox.createSandboxedIframe({ document: mockDoc, sandbox: disallowed, srcdoc: '<p>x</p>' }),
        /disallowed sandbox token/,
        `Must refuse non-allowlisted sandbox token: ${disallowed}`
      );
      assert.throws(
        () => sandbox.setSandboxedIframeSrcdoc(previewMock, '<p>x</p>', disallowed),
        /disallowed sandbox token/,
        `setSandboxedIframeSrcdoc must refuse non-allowlisted sandbox token: ${disallowed}`
      );
    }
  }
};
