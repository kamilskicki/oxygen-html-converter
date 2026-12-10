'use strict';

const assert = require('assert');
const fs = require('fs');
const http = require('http');
const path = require('path');
const { launchBrowser, loadHostResetCss } = require('./helper.cjs');

function startHostServer() {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><html><head><meta charset="utf-8"></head><body></body></html>');
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

const ROOT = path.resolve(__dirname, '..', '..');
const COMPILER_BUNDLE = fs.readFileSync(path.join(ROOT, 'compiler', 'ohc-compiler.js'), 'utf8');

const REPRESENTATIVE_FIXTURES = [
  { name: 'Kamil', relPath: 'fixtures/html/Kamil.html', hostReset: 'modern' },
  { name: 'design-4-ivory-editorial', relPath: 'fixtures/html/design-4-ivory-editorial.html', hostReset: 'modern' },
  { name: 'design-2-aurora-luxe', relPath: 'fixtures/html/design-2-aurora-luxe.html', hostReset: 'modern' },
  { name: 'design1', relPath: 'fixtures/html/design1.html', hostReset: 'classic' },
  { name: 'native-03-button', relPath: 'fixtures/html/native-no-code/03-button.html', hostReset: 'modern' },
  { name: 'native-05-responsive', relPath: 'fixtures/html/native-no-code/05-selector-responsive.html', hostReset: 'classic' },
  { name: 'regressions-parser-cascade', relPath: 'fixtures/html/regressions/2026-09-06-parser-selector-cascade.html', hostReset: 'modern' }
];

const SYNTHETIC_EDGE_HTML = `<!doctype html><html><head><style>
  html { font-size: 62.5%; }
  body { margin: 12px; color: #222; font-family: Georgia, serif; }
  h1 { font-size: 3.2rem; }
  p { font-size: 1.6rem; margin-bottom: 1rem; }
  .box { padding: 2rem; border: 1px solid #333; }
  @media (min-width: 600px) and (max-width: 650px) { .box { color: rgb(200, 0, 0); } }
  @media (min-width: 2000px) { .box { background-color: rgb(240, 248, 255); } }
  @media (max-width: 150px) { .box { letter-spacing: 2px; } }
  @media (max-width: 767px) { .box { padding: 1rem; } }
</style></head><body>
  <h1>Rem + Edge Widths</h1>
  <p class="box">Paragraph text</p>
  <button type="button">Action</button>
  <a href="#top">Link</a>
</body></html>`;

async function stripScriptsForDeterministicParity(browser, rawHtmlList) {
  const ctx = await browser.newContext({ javaScriptEnabled: true });
  try {
    const page = await ctx.newPage();
    return await page.evaluate((docs) => {
      function cleanRoot(root) {
        if (!root) return;
        const scripts = Array.from(root.querySelectorAll('script'));
        for (const s of scripts) s.remove();
        const all = root.querySelectorAll('*');
        for (const el of all) {
          for (const attr of Array.from(el.attributes)) {
            if (attr.name.toLowerCase().startsWith('on')) {
              el.removeAttribute(attr.name);
            }
          }
          if (el.tagName.toLowerCase() === 'template' && el.content) {
            cleanRoot(el.content);
          }
        }
      }
      const parser = new DOMParser();
      return docs.map((raw) => {
        const doc = parser.parseFromString(String(raw || ''), 'text/html');
        cleanRoot(doc);
        const dt = doc.doctype && doc.doctype.name ? `<!doctype ${doc.doctype.name}>\n` : '<!doctype html>\n';
        return dt + (doc.documentElement ? doc.documentElement.outerHTML : '');
      });
    }, rawHtmlList);
  } finally {
    await ctx.close();
  }
}

function escapeScriptTagClose(js) {
  return String(js || '').replace(/<\/script/gi, '<\\/script');
}

function injectIntoSrcdoc(html, compilerSource, compileOpts) {
  const optsJson = JSON.stringify(compileOpts).replace(/</g, '\\u003c');
  const bootstrap = `
(function() {
  var OPTS = ${optsJson};
  var nextReq = 1;
  var pending = {};
  function nextFrame(cb) {
    var done = false;
    function f() { if (done) return; done = true; cb(); }
    requestAnimationFrame(f);
    setTimeout(f, 25);
  }
  window.addEventListener('message', function(ev) {
    var d = ev.data;
    if (d && d.type === 'ohc-test-resized' && pending[d.reqId]) {
      var fn = pending[d.reqId];
      delete pending[d.reqId];
      nextFrame(fn);
    }
  });
  function setViewportWidth(px) {
    return new Promise(function(resolve) {
      var id = nextReq++;
      pending[id] = resolve;
      window.parent.postMessage({ type: 'ohc-test-resize', reqId: id, width: px }, '*');
    });
  }
  async function run() {
    try {
      if (document.readyState !== 'complete') {
        await new Promise(function(r) { window.addEventListener('load', r, { once: true }); setTimeout(r, 3000); });
      }
      var res = await window.OHCCompiler.compile({
        prefix: OPTS.prefix,
        breakpoints: OPTS.breakpoints,
        strictBreakpoints: OPTS.strictBreakpoints,
        hostResetCss: OPTS.hostResetCss,
        setViewportWidth: setViewportWidth
      });
      window.parent.postMessage({
        type: 'ohc-test-result',
        origin: window.origin,
        html: res.html,
        css: res.css,
        leftoverCss: res.leftoverCss,
        rootClass: res.rootClass
      }, '*');
    } catch (err) {
      window.parent.postMessage({
        type: 'ohc-test-error',
        message: err && err.stack ? err.stack : String(err)
      }, '*');
    }
  }
  run();
})();`;

  const scripts = `<script data-ohc-harness="1">${escapeScriptTagClose(compilerSource)}</script>` +
    `<script data-ohc-harness="1">${escapeScriptTagClose(bootstrap)}</script>`;

  if (/<\/body>/i.test(html)) {
    return html.replace(/<\/body>/i, () => scripts + '</body>');
  }
  return html + scripts;
}

async function compileNormalPage(browser, cleanHtml, hostResetCss) {
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 1,
    javaScriptEnabled: true
  });
  try {
    await ctx.route('**/*', (route) => {
      const u = route.request().url();
      if (u.startsWith('about:') || u.startsWith('data:')) return route.continue();
      return route.abort('blockedbyclient');
    });
    const page = await ctx.newPage();
    await page.setContent(cleanHtml, { waitUntil: 'load', timeout: 15000 });
    await page.addScriptTag({ content: COMPILER_BUNDLE });
    await page.exposeFunction('__ohcNormalResize', async (w) => {
      await page.setViewportSize({ width: Math.max(100, Math.round(w)), height: 900 });
    });
    return await page.evaluate(async (resetCss) => {
      const res = await window.OHCCompiler.compile({
        prefix: 'ohc-',
        breakpoints: [1119, 1023, 767, 479],
        strictBreakpoints: false,
        hostResetCss: resetCss,
        setViewportWidth: (px) => window.__ohcNormalResize(px)
      });
      return {
        html: res.html,
        css: res.css,
        leftoverCss: res.leftoverCss,
        rootClass: res.rootClass
      };
    }, hostResetCss);
  } finally {
    await ctx.close();
  }
}

async function compileSandboxedIframe(browser, hostUrl, cleanHtml, hostResetCss) {
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 1,
    javaScriptEnabled: true
  });
  try {
    await ctx.route('**/*', (route) => {
      const u = route.request().url();
      if (u.startsWith('http://127.0.0.1:') || u.startsWith('about:') || u.startsWith('data:')) return route.continue();
      return route.abort('blockedbyclient');
    });
    const page = await ctx.newPage();
    const srcdoc = injectIntoSrcdoc(cleanHtml, COMPILER_BUNDLE, {
      prefix: 'ohc-',
      breakpoints: [1119, 1023, 767, 479],
      strictBreakpoints: false,
      hostResetCss
    });

    await page.goto(hostUrl, { waitUntil: 'load' });
    return await page.evaluate((docStr) => {
      return new Promise((resolve, reject) => {
        const iframe = document.createElement('iframe');
        iframe.setAttribute('sandbox', 'allow-scripts');
        iframe.style.cssText = 'position:fixed;left:0;top:0;width:1440px;height:900px;opacity:0;border:0;';

        const timer = setTimeout(() => {
          cleanup();
          reject(new Error('Sandboxed iframe compile timed out'));
        }, 25000);

        function cleanup() {
          clearTimeout(timer);
          window.removeEventListener('message', onMsg);
          if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
        }

        function onMsg(ev) {
          if (ev.source !== iframe.contentWindow) return;
          const d = ev.data;
          if (!d || typeof d !== 'object') return;
          if (d.type === 'ohc-test-resize') {
            // Clamp like admin-sandbox.js ([200, 3840]) to verify fallback accuracy too!
            const w = Math.max(200, Math.min(3840, parseInt(d.width, 10) || 1440));
            iframe.style.width = w + 'px';
            void iframe.offsetWidth;
            requestAnimationFrame(() => {
              if (iframe.contentWindow) {
                iframe.contentWindow.postMessage({ type: 'ohc-test-resized', reqId: d.reqId }, '*');
              }
            });
            return;
          }
          if (d.type === 'ohc-test-result') {
            cleanup();
            resolve(d);
            return;
          }
          if (d.type === 'ohc-test-error') {
            cleanup();
            reject(new Error(d.message));
          }
        }

        window.addEventListener('message', onMsg);
        iframe.srcdoc = docStr;
        document.body.appendChild(iframe);
      });
    }, srcdoc);
  } finally {
    await ctx.close();
  }
}

function firstDiffSnippet(a, b) {
  const minLen = Math.min(a.length, b.length);
  let idx = 0;
  while (idx < minLen && a[idx] === b[idx]) idx++;
  const start = Math.max(0, idx - 40);
  return `first diff at char ${idx} (len ${a.length} vs ${b.length}):\n  normal : ${JSON.stringify(a.slice(start, idx + 80))}\n  sandbox: ${JSON.stringify(b.slice(start, idx + 80))}`;
}

async function run() {
  const { server, baseUrl } = await startHostServer();
  const browser = await launchBrowser();
  try {
    const rawFixtureHtmls = REPRESENTATIVE_FIXTURES.map((f) => fs.readFileSync(path.join(ROOT, f.relPath), 'utf8'));
    const cleanedFixtureHtmls = await stripScriptsForDeterministicParity(browser, rawFixtureHtmls);
    const cases = REPRESENTATIVE_FIXTURES.map((f, idx) => ({
      name: f.name,
      html: cleanedFixtureHtmls[idx],
      hostResetCss: loadHostResetCss(f.hostReset)
    }));
    cases.push({
      name: 'synthetic-rem-edge-modern',
      html: SYNTHETIC_EDGE_HTML,
      hostResetCss: loadHostResetCss('modern')
    });
    cases.push({
      name: 'synthetic-rem-edge-classic',
      html: SYNTHETIC_EDGE_HTML,
      hostResetCss: loadHostResetCss('classic')
    });

    for (const c of cases) {
      const t0 = Date.now();
      const normal = await compileNormalPage(browser, c.html, c.hostResetCss);
      const sandbox = await compileSandboxedIframe(browser, baseUrl, c.html, c.hostResetCss);

      assert.strictEqual(sandbox.origin, 'null', `[${c.name}] expected opaque origin "null" in sandbox="allow-scripts"`);
      if (normal.html !== sandbox.html) {
        assert.fail(`[${c.name}] html mismatch between normal and sandbox:\n${firstDiffSnippet(normal.html, sandbox.html)}`);
      }
      if (normal.css !== sandbox.css) {
        assert.fail(`[${c.name}] css mismatch between normal and sandbox:\n${firstDiffSnippet(normal.css, sandbox.css)}`);
      }
      if (normal.leftoverCss !== sandbox.leftoverCss) {
        assert.fail(`[${c.name}] leftoverCss mismatch between normal and sandbox:\n${firstDiffSnippet(normal.leftoverCss, sandbox.leftoverCss)}`);
      }
      assert.strictEqual(normal.rootClass, sandbox.rootClass, `[${c.name}] rootClass mismatch`);
      console.log(`  ok - sandbox-parity [${c.name}] (${Date.now() - t0}ms)`);
    }

    console.log(`PASS 10-sandbox-parity (${cases.length} fixtures byte-identical)`);
  } finally {
    await browser.close();
    server.close();
  }
}

run().catch((err) => {
  console.error(err && err.stack ? err.stack : err);
  process.exit(1);
});
