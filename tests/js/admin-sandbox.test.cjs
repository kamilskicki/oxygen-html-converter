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

  // Reject arbitrary packages/paths on shared CDNs, non-https, traversal, unexpected queries
  assert.equal(sandbox.isTailwindLoaderSrc('http://cdn.tailwindcss.com'), false, 'must reject non-https');
  assert.equal(sandbox.isTailwindLoaderSrc('https://cdn.tailwindcss.com/evil.js'), false, 'must reject arbitrary path on play CDN');
  assert.equal(sandbox.isTailwindLoaderSrc('https://cdn.tailwindcss.com?evil=1'), false, 'must reject unknown query param');
  assert.equal(sandbox.isTailwindLoaderSrc('https://cdn.jsdelivr.net/gh/attacker/tailwindcss/x.js'), false, 'must reject arbitrary GitHub path on jsDelivr');
  assert.equal(sandbox.isTailwindLoaderSrc('https://unpkg.com/evil-tailwindcss@1.0.0/index.js'), false, 'must reject unrelated unpkg package');
  assert.equal(sandbox.isTailwindLoaderSrc('https://unpkg.com/lucide/../evil@1.0.0/index.js'), false, 'must reject path traversal');
  assert.equal(sandbox.isTailwindLoaderSrc('https://evil.example/tailwindcss.js'), false, 'must reject unknown host');
  assert.equal(sandbox.isTailwindLoaderSrc('javascript:alert(1)'), false);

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

  // Stage 1 CSP never includes any compiler nonce or whole unpkg/jsdelivr hosts
  const s1Csp = sandbox.buildStage1Csp('tailwind', ['https://cdn.tailwindcss.com', 'https://unpkg.com/lucide@latest'], ['hash123'], true);
  assert.ok(s1Csp.includes("form-action 'none'"));
  assert.ok(s1Csp.includes('https://cdn.tailwindcss.com'));
  assert.ok(s1Csp.includes('https://unpkg.com/lucide@latest'));
  assert.ok(s1Csp.includes("'sha256-hash123'"));
  assert.ok(!s1Csp.includes('nonce-'), 'Stage 1 must NEVER receive a nonce');
  assert.ok(!s1Csp.includes('https://unpkg.com '), 'Stage 1 must not whitelist whole unpkg.com host');
  assert.ok(!s1Csp.includes('https://cdn.jsdelivr.net '), 'Stage 1 must not whitelist whole jsdelivr host');

  // Stage 2 CSP allows ONLY compiler nonce — zero CDN hosts, zero unsafe-inline in script-src
  const s2Csp = sandbox.buildStage2Csp('abc123');
  assert.ok(s2Csp.includes("script-src 'nonce-abc123';"));
  assert.ok(!s2Csp.includes('cdn.tailwindcss.com'));
  assert.ok(!s2Csp.includes("script-src 'unsafe-inline'"));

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
};
