'use strict';

const assert = require('node:assert/strict');
const sandbox = require('../../assets/js/admin-sandbox.js');

module.exports = async function run() {
  // Tailwind CDN URL allowlist
  assert.equal(sandbox.isTailwindLoaderSrc('https://cdn.tailwindcss.com'), true);
  assert.equal(sandbox.isTailwindLoaderSrc('https://cdn.tailwindcss.com?plugins=forms'), true);
  assert.equal(sandbox.isTailwindLoaderSrc('https://cdn.jsdelivr.net/npm/@tailwindcss/browser@4'), true);
  assert.equal(sandbox.isTailwindLoaderSrc('https://unpkg.com/@tailwindcss/browser@4'), true);
  assert.equal(sandbox.isTailwindLoaderSrc('http://cdn.tailwindcss.com'), false, 'must reject non-https');
  assert.equal(sandbox.isTailwindLoaderSrc('https://evil.example/tailwindcss.js'), false, 'must reject unknown host');
  assert.equal(sandbox.isTailwindLoaderSrc('javascript:alert(1)'), false);

  // Tailwind inline config check
  assert.equal(sandbox.isTailwindConfigInlineScript('tailwind.config = { theme: { extend: {} } };'), true);
  assert.equal(sandbox.isTailwindConfigInlineScript('window.tailwind.config = { darkMode: "class" }'), true);
  assert.equal(sandbox.isTailwindConfigInlineScript('tailwind.config = {}; fetch("https://evil.example")'), false);
  assert.equal(sandbox.isTailwindConfigInlineScript('document.cookie = "x"'), false);

  // CSP directives
  const defaultCsp = sandbox.buildCompilerCsp('tailwind', 'abc123');
  assert.ok(defaultCsp.includes("form-action 'none'"));
  assert.ok(defaultCsp.includes("'nonce-abc123'"));
  assert.ok(defaultCsp.includes('https://cdn.tailwindcss.com'));
  assert.ok(!defaultCsp.includes("'unsafe-inline' 'unsafe-eval'"));

  const noneCsp = sandbox.buildCompilerCsp('none', 'abc123');
  assert.ok(noneCsp.includes("script-src 'nonce-abc123'"));
  assert.ok(!noneCsp.includes('cdn.tailwindcss.com'));

  const allCsp = sandbox.buildCompilerCsp('all', 'abc123');
  assert.ok(allCsp.includes("form-action 'none'"));
  assert.ok(allCsp.includes("'unsafe-inline'"));

  const previewCsp = sandbox.buildPreviewCsp();
  assert.ok(previewCsp.includes("script-src 'none'"));
  assert.ok(previewCsp.includes("form-action 'none'"));

  // Preview document escapes </style> and embeds CSP
  const previewDoc = sandbox.buildPreviewDocument({
    lang: 'en',
    hostResetCss: 'body{margin:0}',
    css: '.a { content: "</style><script>x</script>"; }',
    leftoverCss: '@media print { .a { color: #000; } }',
    previewHtml: '<div class="a">Hi</div>'
  });
  assert.ok(previewDoc.includes('Content-Security-Policy'));
  assert.ok(!previewDoc.includes('</style><script>'));
  assert.ok(previewDoc.includes('<\\/style>'));
};
