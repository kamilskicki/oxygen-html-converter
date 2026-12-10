'use strict';

const assert = require('node:assert/strict');
const cli = require('../../bin/ohc-compile.cjs');
const sandbox = require('../../assets/js/admin-sandbox.js');

module.exports = async function run() {
  // CodeQL #30 (js/regex/missing-regexp-anchor): exact hostname + anchored path checks in CLI & admin-sandbox
  const allowedTailwind = [
    'https://cdn.tailwindcss.com',
    'https://cdn.tailwindcss.com/3.4.17',
    'https://cdn.tailwindcss.com?plugins=forms,container-queries',
    'https://cdn.jsdelivr.net/npm/@tailwindcss/browser@4',
    'https://unpkg.com/@tailwindcss/browser@4'
  ];
  for (const url of allowedTailwind) {
    assert.equal(cli.isTailwindLoaderSrc(url), true, `CLI must allow Tailwind CDN: ${url}`);
    assert.equal(sandbox.isTailwindLoaderSrc(url), true, `Sandbox must allow Tailwind CDN: ${url}`);
  }

  const allowedIcons = [
    'https://unpkg.com/lucide@latest',
    'https://cdn.jsdelivr.net/npm/lucide@0.460.0/dist/umd/lucide.min.js',
    'https://unpkg.com/feather-icons@4.29.2/dist/feather.min.js',
    'https://cdn.jsdelivr.net/npm/iconify-icon@2.1.0/dist/iconify-icon.min.js',
    'https://cdnjs.cloudflare.com/ajax/libs/lucide/0.460.0/lucide.min.js',
    'https://cdnjs.cloudflare.com/ajax/libs/feather-icons/4.29.2/feather.min.js',
    'https://code.iconify.design/iconify-icon/2.1.0/iconify-icon.min.js',
    'https://kit.fontawesome.com/a076d05399.js'
  ];
  for (const url of allowedIcons) {
    assert.equal(cli.isIconHydrationLoaderSrc(url), true, `CLI must allow icon CDN: ${url}`);
  }

  // Lookalike / prefix / suffix / path-injected / non-https / traversal hosts MUST be rejected
  const lookalikeHosts = [
    'https://evil.example/unpkg.com/lucide@latest',
    'https://notunpkg.com/lucide@latest',
    'https://unpkg.com.evil.example/lucide@latest',
    'https://evil.example/cdn.jsdelivr.net/npm/lucide@0.460.0/dist/umd/lucide.min.js',
    'https://notcdn.jsdelivr.net/npm/lucide@0.460.0/dist/umd/lucide.min.js',
    'https://cdn.jsdelivr.net.evil.example/npm/@tailwindcss/browser@4',
    'https://evil.example/kit.fontawesome.com/a076d05399.js',
    'https://notkit.fontawesome.com/a076d05399.js',
    'https://kit.fontawesome.com.evil.example/a076d05399.js',
    'http://kit.fontawesome.com/a076d05399.js',
    'https://kit.fontawesome.com/sub/dir.js',
    'https://kit.fontawesome.com/a076d05399.js?evil=1',
    'https://evil.example/code.iconify.design/iconify-icon/2.1.0/iconify-icon.min.js',
    'https://notcode.iconify.design/iconify-icon/2.1.0/iconify-icon.min.js',
    'https://code.iconify.design.evil.example/iconify-icon/2.1.0/iconify-icon.min.js',
    'https://evil.example/cdnjs.cloudflare.com/ajax/libs/lucide/0.460.0/lucide.min.js',
    'https://cdnjs.cloudflare.com.evil.example/ajax/libs/lucide/0.460.0/lucide.min.js',
    'https://cdnjs.cloudflare.com/ajax/libs/evil/1.0.0/lucide.min.js',
    'https://evil.example/cdn.tailwindcss.com',
    'https://notcdn.tailwindcss.com/',
    'https://cdn.tailwindcss.com.evil.example/',
    'https://cdn.tailwindcss.com@evil.example/',
    'https://evil.example/lucide.min.js',
    'https://evil.example/feather.min.js',
    'https://evil.example/tailwindcss.js'
  ];
  for (const bad of lookalikeHosts) {
    assert.equal(cli.isTailwindLoaderSrc(bad), false, `CLI isTailwindLoaderSrc must reject lookalike: ${bad}`);
    assert.equal(cli.isIconHydrationLoaderSrc(bad), false, `CLI isIconHydrationLoaderSrc must reject lookalike: ${bad}`);
    assert.equal(sandbox.isTailwindLoaderSrc(bad), false, `Sandbox isTailwindLoaderSrc must reject lookalike: ${bad}`);
  }

  // preprocessHtmlScripts strips lookalike script tags while keeping genuine allowlisted ones
  {
    const html = `<!doctype html><html><head>
      <script src="https://cdn.tailwindcss.com"></script>
      <script src="https://evil.example/kit.fontawesome.com/a076d05399.js"></script>
      <script src="https://notunpkg.com/lucide@latest"></script>
      <script src="https://kit.fontawesome.com/a076d05399.js"></script>
    </head><body><p>ok</p></body></html>`;
    const res = cli.preprocessHtmlScripts(html, 'tailwind');
    assert.equal(res.scriptsKept, 2);
    assert.equal(res.scriptsRemoved, 2);
    assert.ok(!res.html.includes('evil.example'));
    assert.ok(!res.html.includes('notunpkg.com'));
  }

  // CodeQL #22 (js/incomplete-multi-character-sanitization): adversarial on* and srcdoc attributes
  {
    const adversarialHtml = [
      '<img/onerror=alert(1) src="https://example.com/a.png">',
      '<img/src="x"/onerror="alert(1)"/onload=\'alert(2)\'>',
      '<div on="1"onclick="alert(1)" onmouseover = alert(2) onFocus=alert(3)>text</div>',
      '<div oonclick="x"nclick="alert(1)">no-fuse</div>',
      '<button onload onClick="evil()" type="button">btn</button>',
      '<iframe srcdoc="<script>alert(1)</script>" title="t"></iframe>',
      '<a href="https://example.com" title="onclick=keep-in-value">safe</a>'
    ].join('\n');

    const cleaned = cli.preprocessHtmlScripts(adversarialHtml, 'none').html;
    assert.ok(!/\bonerror\b/i.test(cleaned), `onerror survived: ${cleaned}`);
    assert.ok(!/\bonload\b/i.test(cleaned), `onload survived: ${cleaned}`);
    assert.ok(!/\bonmouseover\b/i.test(cleaned), `onmouseover survived: ${cleaned}`);
    assert.ok(!/\bonfocus\b/i.test(cleaned), `onfocus survived: ${cleaned}`);
    assert.ok(!/\bsrcdoc\b/i.test(cleaned), `srcdoc survived: ${cleaned}`);
    // Ensure removing inner attrs never fused outer tokens into a new onclick= attribute
    assert.ok(!/<div[^>]*\bonclick\s*=/i.test(cleaned), `Nested/overlapping onclick survived: ${cleaned}`);
    assert.ok(!/<button[^>]*\bonclick\s*=/i.test(cleaned), `Button onclick survived: ${cleaned}`);
    // Legitimate attributes and values survive
    assert.ok(cleaned.includes('src="https://example.com/a.png"'), `img src lost: ${cleaned}`);
    assert.ok(cleaned.includes('type="button"'), `button type lost: ${cleaned}`);
    assert.ok(cleaned.includes('title="onclick=keep-in-value"'), `safe title value mangled: ${cleaned}`);

    // Timing proof: O(n) on unclosed attribute value with 50,000 spaces
    const advTimingHtml = '<div onclick=' + ' '.repeat(50000) + '>hi</div>';
    const t0 = Date.now();
    const timedOut = cli.preprocessHtmlScripts(advTimingHtml, 'none').html;
    const dt = Date.now() - t0;
    assert.ok(!/onclick/i.test(timedOut), 'onclick with many spaces must be stripped');
    assert.ok(dt < 1000, `preprocessHtmlScripts exceeded 1s (${dt}ms) on 50k-space attribute`);
  }
};
