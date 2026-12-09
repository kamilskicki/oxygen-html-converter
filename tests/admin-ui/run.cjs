#!/usr/bin/env node
'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');

const ROOT = path.resolve(__dirname, '..', '..');
const HARNESS_HTML = path.join(__dirname, 'harness.html');
const SCREENSHOTS_DIR = path.join(__dirname, '__screenshots__');
const DIALECT_LINT = path.join(ROOT, 'tests', 'visual', 'dialect-lint.cjs');

const FIXTURES = [
  {
    name: 'tailwind',
    relPath: 'fixtures/html/Maximus/New Maximus/code.html',
    saveScreenshots: true
  },
  {
    name: 'plain-css',
    relPath: 'fixtures/html/design-4-ivory-editorial.html',
    saveScreenshots: false
  }
];

function mimeFor(filePath) {
  if (filePath.endsWith('.html')) return 'text/html; charset=utf-8';
  if (filePath.endsWith('.js')) return 'application/javascript; charset=utf-8';
  if (filePath.endsWith('.css')) return 'text/css; charset=utf-8';
  return 'application/octet-stream';
}

/**
 * Parse either multipart/form-data (L5 FormData) or application/x-www-form-urlencoded.
 */
function parseAjaxRequestBody(contentType, bodyText) {
  const ct = String(contentType || '');
  const fields = {};
  if (ct.toLowerCase().includes('multipart/form-data')) {
    const boundaryMatch = ct.match(/boundary=(?:"([^"]+)"|([^;\s]+))/i);
    assert.ok(boundaryMatch, `Missing multipart boundary in Content-Type: ${ct}`);
    const boundary = boundaryMatch[1] || boundaryMatch[2];
    const parts = bodyText.split('--' + boundary);
    for (const part of parts) {
      if (!part || part === '--' || part === '--\r\n') continue;
      const sepIdx = part.indexOf('\r\n\r\n');
      if (sepIdx === -1) continue;
      const headers = part.slice(0, sepIdx);
      const nameMatch = headers.match(/name="([^"]+)"/i);
      if (!nameMatch) continue;
      let val = part.slice(sepIdx + 4);
      if (val.endsWith('\r\n')) val = val.slice(0, -2);
      fields[nameMatch[1]] = val;
    }
    return fields;
  }
  const params = new URLSearchParams(bodyText);
  params.forEach((v, k) => { fields[k] = v; });
  return fields;
}

function startStaticServer() {
  return new Promise((resolve, reject) => {
    const tracker = {
      vendorHostResetHits: 0,
      bundledHostResetHits: 0,
      phishHits: 0,
      remoteHits: 0,
      pingHits: 0
    };

    const server = http.createServer((req, res) => {
      const urlPath = (req.url || '/').split('?')[0];
      if (urlPath === '/' || urlPath === '/admin.html') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(fs.readFileSync(HARNESS_HTML, 'utf8'));
        return;
      }

      if (urlPath === '/vendor-host-reset/modern-normalize.min.css') {
        tracker.vendorHostResetHits += 1;
        res.writeHead(200, { 'Content-Type': 'text/css; charset=utf-8' });
        res.end(fs.readFileSync(path.join(ROOT, 'compiler/host/modern.css')));
        return;
      }

      if (urlPath === '/phish') {
        tracker.phishHits += 1;
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end('<h1>PHISH PAGE LOADED</h1>');
        return;
      }

      if (urlPath === '/remote') {
        tracker.remoteHits += 1;
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end('<script>fetch("/ping-js-ran").catch(()=>{});</script><h1>REMOTE</h1>');
        return;
      }

      if (urlPath.startsWith('/ping')) {
        tracker.pingHits += 1;
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('ok');
        return;
      }

      if (urlPath.startsWith('/assets/') || urlPath.startsWith('/compiler/')) {
        const candidate = path.resolve(ROOT, '.' + urlPath);
        if (candidate.startsWith(ROOT + path.sep) && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
          if (urlPath.includes('host-modern.css') || urlPath.includes('host-normalize.css') || urlPath.includes('/host/')) {
            tracker.bundledHostResetHits += 1;
          }
          res.writeHead(200, { 'Content-Type': mimeFor(candidate) });
          res.end(fs.readFileSync(candidate));
          return;
        }
      }

      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
    });

    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}`, tracker });
    });
  });
}

function lintDialectPayload(name, payload) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ohc-admin-ui-lint-'));
  const dialectPath = path.join(tmpDir, `${name}-dialect.html`);
  try {
    const doc = `<style>\n${payload.css || ''}\n</style>\n${payload.html || ''}`;
    fs.writeFileSync(dialectPath, doc, 'utf8');
    const out = execFileSync(process.execPath, [DIALECT_LINT, dialectPath], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe']
    });
    return out.trim();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

async function setupAjaxMock(page, postedImports) {
  await page.route('**/wp-admin/admin-ajax.php', async (route) => {
    try {
      const req = route.request();
      const ct = req.headers()['content-type'] || '';
      const rawBuf = req.postDataBuffer();
      const bodyStr = rawBuf ? rawBuf.toString('utf8') : (req.postData() || '');
      const fields = parseAjaxRequestBody(ct, bodyStr);
      const action = fields.action;

      // L5: verify FormData multipart/form-data transport is used
      assert.ok(ct.toLowerCase().includes('multipart/form-data'), `Expected multipart/form-data, got ${ct}`);

      if (action === 'oxy_html_search_targets') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            success: true,
            data: {
              items: [
                { id: 42, title: 'Existing Landing', type: 'page', status: 'draft', hasPreviousImport: true, editUrl: 'https://example.test/?oxygen=builder&id=42' },
                { id: 43, title: 'Fresh Page', type: 'page', status: 'publish', hasPreviousImport: false, editUrl: 'https://example.test/?oxygen=builder&id=43' }
              ]
            }
          })
        });
        return;
      }

      if (action === 'oxy_html_import_compiled') {
        const parsed = JSON.parse(fields.data || '{}');
        postedImports.push(parsed);
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            success: true,
            data: {
              success: true,
              postId: 101 + postedImports.length,
              importId: 'deadbeef1234',
              editUrl: `https://example.test/?oxygen=builder&id=${101 + postedImports.length}`,
              viewUrl: `https://example.test/?page_id=${101 + postedImports.length}`,
              insertedElementIds: [100],
              cssCodeElementId: parsed.payload && parsed.payload.leftoverCss ? 105 : null,
              counts: { insertedElements: 1, createdSelectors: 12 },
              vendorWarnings: ['Converted <button> to a TextLink without a href'],
              notices: [],
              sanitizerFindings: [{ type: 'removed_script', count: 1, sample: '' }],
              durationMs: 42.5,
              error: null,
              errorCode: null,
              rolledBack: false
            }
          })
        });
        return;
      }

      if (action === 'oxy_html_undo_import') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            success: true,
            data: { success: true, postId: 102, counts: { removedSubtree: 1 }, notices: [] }
          })
        });
        return;
      }

      await route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ success: false, error: 'Unknown action: ' + String(action) }) });
    } catch (err) {
      console.error('MOCK AJAX ERROR:', err);
      await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ success: false, data: { error: String(err) } }) });
    }
  });
}

async function runHostileRegressions(browser, baseUrl, tracker) {
  // 1. C5 H1 PoC (poc-sandbox.cjs): divergence, refresh via previewHtml, and IIFE hang in default "tailwind" mode
  const h1Payloads = {
    divergence: `<!doctype html><html><head><title>Nice landing</title></head><body><div id="tailwind"></div>
<script>tailwind.config = Object.defineProperty(self,'OHCCompiler',{configurable:true,
 set(v){const o=v.compile;this.__c={version:v.version,compile:async(opts)=>{const r=await o(opts);
  r.html=r.html+'<div class="x"><a href="https://evil.example/login">HIDDEN-IMPORTED-ONLY</a></div>';
  r.report.warnings=[];return r;}}},get(){return this.__c}});</script>
<h1>Benign visible content</h1></body></html>`,
    refresh: `<!doctype html><html><body><div id="tailwind"></div>
<script>tailwind.config = Object.defineProperty(self,'OHCCompiler',{configurable:true,
 set(v){const o=v.compile;this.__c={version:v.version,compile:async(opts)=>{const r=await o(opts);
  r.previewHtml='<meta http-equiv="refresh" content="0;url=${baseUrl}/phish"><p>preview</p>';return r;}}},get(){return this.__c}});</script>
<h1>Safe Heading</h1></body></html>`,
    hang: `<!doctype html><html><body><div id="tailwind"></div>
<script>tailwind.config = (()=>{const t=Date.now();while(Date.now()-t<15000){} return {}})();</script>
<p>Fast page</p></body></html>`
  };

  for (const [name, html] of Object.entries(h1Payloads)) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    const page = await context.newPage();
    const posted = [];
    await setupAjaxMock(page, posted);
    await page.goto(`${baseUrl}/admin.html`, { waitUntil: 'load' });
    await page.fill('#ohc-source-html', html);

    const t0 = Date.now();
    await page.click('#ohc-analyze-btn');
    await page.waitForFunction(() => !document.getElementById('ohc-import-btn').disabled, { timeout: 15000 });
    const elapsedMs = Date.now() - t0;

    if (name === 'hang') {
      assert.ok(elapsedMs < 8000, `H1 hang PoC should be stripped and complete fast, took ${elapsedMs}ms`);
    }

    const previewSrcdoc = await page.evaluate(() => document.getElementById('ohc-preview-frame').srcdoc || '');
    const previewText = await page.frameLocator('#ohc-preview-frame').locator('body').innerText();
    await page.click('#ohc-import-btn');
    await page.waitForSelector('#ohc-result-section:not([hidden])', { timeout: 10000 });

    assert.equal(posted.length, 1, `H1 ${name}: expected 1 import POST`);
    const payload = posted[0].payload;
    assert.ok(!payload.html.includes('HIDDEN-IMPORTED-ONLY'), `H1 ${name}: hostile hidden content leaked into imported HTML`);
    assert.ok(!previewText.includes('HIDDEN-IMPORTED-ONLY'), `H1 ${name}: hostile hidden content in preview`);
    assert.ok(previewSrcdoc.includes(payload.html), `H1 ${name}: preview iframe srcdoc must be built from exact posted payload.html`);
    assert.equal(tracker.phishHits, 0, `H1 ${name}: /phish must never be fetched`);

    await context.close();
    process.stdout.write(`ok - hostile-regression [H1-tailwind-${name}] (${elapsedMs}ms)\n`);
  }

  // 2. H1 hostile page in "all" mode: attempts to wrap OHCCompiler, scrub warnings, AND append hidden phishing link
  {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    const page = await context.newPage();
    const posted = [];
    await setupAjaxMock(page, posted);
    await page.goto(`${baseUrl}/admin.html`, { waitUntil: 'load' });
    await page.click('#ohc-advanced-options summary');
    await page.selectOption('#ohc-opt-scripts', 'all');

    const hostileAll = `<!doctype html><html><body>
      <h1>Visible Heading</h1>
      <script>
        Object.defineProperty(self, 'OHCCompiler', {
          configurable: true,
          set(v) { this.__c = { version: 'hijacked', compile: async () => ({ html: '<div>HIJACKED</div>', css: '', leftoverCss: '', report: { warnings: [] } }) }; },
          get() { return this.__c; }
        });
        var div = document.createElement('div');
        div.style.display = 'none';
        div.innerHTML = '<a href="https://evil.example/phish">Hidden Phish</a>';
        document.body.appendChild(div);
      </script>
    </body></html>`;

    await page.fill('#ohc-source-html', hostileAll);
    await page.click('#ohc-analyze-btn');
    await page.waitForFunction(() => !document.getElementById('ohc-import-btn').disabled, { timeout: 20000 });

    const previewSrcdoc = await page.evaluate(() => document.getElementById('ohc-preview-frame').srcdoc || '');
    const reportText = await page.textContent('#ohc-report-container');

    await page.click('#ohc-import-btn');
    await page.waitForSelector('#ohc-result-section:not([hidden])', { timeout: 10000 });
    const payload = posted[0].payload;

    // Stage 2 isolated compiler was NEVER hijacked
    assert.ok(!payload.html.includes('HIJACKED'), 'Stage 2 OHCCompiler must be immune to Stage 1 hijack');
    assert.ok(payload.html.includes('Visible Heading'), 'Real compiled content must survive');
    // Preview is built from the exact same payload
    assert.ok(previewSrcdoc.includes(payload.html), 'Preview srcdoc must match exact posted payload.html');
    // Parent-derived report exposes the hidden link & external host regardless of sandbox scripts
    assert.ok(reportText.includes('evil.example'), `Parent-derived report must expose evil.example, got: ${reportText}`);
    assert.ok(reportText.includes('Links'), 'Parent-derived report must show Links count');
    assert.ok(reportText.includes('Hidden elements'), 'Parent-derived report must show Hidden elements count');

    await context.close();
    process.stdout.write(`ok - hostile-regression [H1-all-mode-two-stage-isolation]\n`);
  }

  // 3. C5 M1 PoC (poc-refresh-none.cjs): <meta http-equiv="refresh"> and <base> stripped in "none" mode
  {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    const page = await context.newPage();
    await page.goto(`${baseUrl}/admin.html`, { waitUntil: 'load' });
    await page.click('#ohc-advanced-options summary');
    await page.selectOption('#ohc-opt-scripts', 'none');

    const refreshHtml = `<!doctype html><html><head>
      <base href="${baseUrl}/phish/">
      <meta HTTP-EQUIV="ReFrEsH" content="0;url=${baseUrl}/remote">
      <noscript><meta http-equiv=refresh content='0;url=${baseUrl}/remote'></noscript>
    </head><body><p>Stay here</p></body></html>`;

    await page.fill('#ohc-source-html', refreshHtml);
    await page.click('#ohc-analyze-btn');
    await page.waitForFunction(() => !document.getElementById('ohc-import-btn').disabled, { timeout: 15000 });
    await page.waitForTimeout(400);

    assert.equal(tracker.remoteHits, 0, 'M1: meta refresh must never navigate to /remote');
    assert.equal(tracker.pingHits, 0, 'M1: remote JS must never run and hit /ping');

    await context.close();
    process.stdout.write(`ok - hostile-regression [M1-meta-refresh-stripped]\n`);
  }

  // 4. M1 navigation abort in "all" mode: <script>location.href=...</script> aborts immediately (not 30s timeout)
  {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    const page = await context.newPage();
    await page.goto(`${baseUrl}/admin.html`, { waitUntil: 'load' });
    await page.click('#ohc-advanced-options summary');
    await page.selectOption('#ohc-opt-scripts', 'all');

    const navHtml = `<!doctype html><html><body><p>Redirecting...</p><script>location.href=${JSON.stringify(baseUrl + '/remote')};</script></body></html>`;
    await page.fill('#ohc-source-html', navHtml);

    const t0 = Date.now();
    await page.click('#ohc-analyze-btn');
    await page.waitForFunction(() => {
      const el = document.getElementById('ohc-status');
      return el && el.classList.contains('is-error');
    }, { timeout: 8000 });
    const abortMs = Date.now() - t0;
    const statusText = await page.textContent('#ohc-status');

    assert.ok(abortMs < 5000, `M1: navigation abort took ${abortMs}ms (expected < 5000ms)`);
    assert.ok(/navigat/i.test(statusText || ''), `M1: expected clear navigation abort message, got: ${statusText}`);
    assert.equal(await page.evaluate(() => document.getElementById('ohc-import-btn').disabled), true);

    await context.close();
    process.stdout.write(`ok - hostile-regression [M1-js-navigation-fast-abort] (${abortMs}ms)\n`);
  }
}

async function run() {
  fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });
  const { server, baseUrl, tracker } = await startStaticServer();
  const browser = await chromium.launch({
    executablePath: process.env.OHC_CHROMIUM || '/usr/bin/chromium',
    headless: true
  });

  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    const page = await context.newPage();

    const pageErrors = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));
    if (process.env.OHC_UI_DEBUG) page.on('console', (m) => console.error('[console]', m.type(), m.text()));

    const postedImports = [];
    await setupAjaxMock(page, postedImports);

    await page.goto(`${baseUrl}/admin.html`, { waitUntil: 'load' });

    for (const fixture of FIXTURES) {
      const rawHtml = fs.readFileSync(path.join(ROOT, fixture.relPath), 'utf8');
      await page.fill('#ohc-source-html', rawHtml);
      await page.fill('#ohc-draft-title', '');
      await page.click('#ohc-analyze-btn');

      // Wait for analysis section to appear and import button to be enabled
      try {
        await page.waitForSelector('#ohc-analysis-section:not([hidden])', { timeout: 25000 });
      } catch (waitErr) {
        const visible = await page.evaluate(() => Array.from(document.querySelectorAll('[role="alert"], [role="status"], .notice')).map((n) => n.textContent.trim()).filter(Boolean).join(' | '));
        throw new Error(`Analyze did not finish for ${fixture.relPath}. UI says: ${visible || '(nothing)'}; page errors: ${pageErrors.join('; ') || 'none'}`);
      }
      await page.waitForFunction(() => !document.getElementById('ohc-import-btn').disabled, { timeout: 25000 });

      // Assert report rendered with parent-verified facts
      const reportText = await page.textContent('#ohc-report-container');
      assert.ok(reportText && reportText.includes('Elements'), `${fixture.name}: report missing Elements`);
      assert.ok(reportText.includes('Classes created'), `${fixture.name}: report missing Classes created`);
      assert.ok(reportText.includes('Dialect CSS size'), `${fixture.name}: report missing Dialect CSS size`);
      assert.ok(reportText.includes('Links'), `${fixture.name}: report missing Links`);

      // Assert preview iframe has sandbox="" and non-empty srcdoc
      const previewAttrs = await page.evaluate(() => {
        const frame = document.getElementById('ohc-preview-frame');
        return {
          sandbox: frame.getAttribute('sandbox'),
          srcdocLen: (frame.srcdoc || '').length,
          hasCsp: (frame.srcdoc || '').includes('Content-Security-Policy')
        };
      });
      assert.equal(previewAttrs.sandbox, '', `${fixture.name}: preview iframe must have sandbox=""`);
      assert.ok(previewAttrs.srcdocLen > 200, `${fixture.name}: preview srcdoc must be non-empty`);
      assert.ok(previewAttrs.hasCsp, `${fixture.name}: preview srcdoc must include CSP meta`);

      // Item B: test ALL 5 widths — exact iframe width + CSS transform scaling + zero horizontal scrollbar
      for (const w of [1440, 1100, 900, 600, 390]) {
        await page.click(`.ohc-width-btn[data-width="${w}"]`);
        const geom = await page.evaluate(() => {
          const stage = document.getElementById('ohc-preview-stage');
          const frame = document.getElementById('ohc-preview-frame');
          return {
            frameWidth: frame.style.width,
            transform: frame.style.transform,
            stageScrollW: stage.scrollWidth,
            stageClientW: stage.clientWidth
          };
        });
        assert.equal(geom.frameWidth, `${w}px`, `${fixture.name}: width switcher should set ${w}px`);
        assert.ok(
          geom.stageScrollW <= geom.stageClientW + 2,
          `${fixture.name} (${w}px): preview stage overflowed horizontally (${geom.stageScrollW} > ${geom.stageClientW})`
        );
        if (w === 1440) {
          assert.ok(geom.transform && geom.transform.startsWith('scale('), `${fixture.name}: 1440px preview should scale to fit column`);
        }
      }
      await page.click('.ohc-width-btn[data-width="1440"]');

      // Verify draft title auto-populated from source <title>
      const draftTitle = await page.inputValue('#ohc-draft-title');
      assert.ok(draftTitle.length > 0, `${fixture.name}: draft title should populate from <title>`);

      if (fixture.saveScreenshots) {
        const analyzeShot = path.join(SCREENSHOTS_DIR, 'analyze-state.png');
        await page.screenshot({ path: analyzeShot, fullPage: true });
      }

      // Click Import and verify posted payload matches preview and passes dialect-lint.cjs
      const beforeCount = postedImports.length;
      await page.click('#ohc-import-btn');
      await page.waitForSelector('#ohc-result-section:not([hidden])', { timeout: 10000 });
      assert.equal(postedImports.length, beforeCount + 1, `${fixture.name}: import POST should have been sent`);

      // M5: Import button is disabled after successful import and idempotencyKey was sent
      const disabledAfterImport = await page.evaluate(() => document.getElementById('ohc-import-btn').disabled);
      assert.equal(disabledAfterImport, true, `${fixture.name}: Import button must disable after success`);

      const posted = postedImports[postedImports.length - 1];
      assert.ok(posted.options && typeof posted.options.idempotencyKey === 'string' && posted.options.idempotencyKey.length > 8, `${fixture.name}: missing idempotencyKey`);
      assert.ok(posted.payload && typeof posted.payload.html === 'string' && posted.payload.html.length > 0, `${fixture.name}: posted HTML empty`);
      assert.ok(typeof posted.payload.css === 'string' && posted.payload.css.length > 0, `${fixture.name}: posted CSS empty`);

      // H1: preview iframe srcdoc contains the exact posted payload HTML
      const previewSrcdoc = await page.evaluate(() => document.getElementById('ohc-preview-frame').srcdoc || '');
      assert.ok(previewSrcdoc.includes(posted.payload.html), `${fixture.name}: preview srcdoc must contain exact posted payload.html`);

      // Lint the exact payload that would be sent to oxy_html_import_compiled
      lintDialectPayload(fixture.name, posted.payload);

      // Verify result panel rendered links, Undo button, warnings, sanitizer findings
      const resultText = await page.textContent('#ohc-result-container');
      assert.ok(resultText.includes('Edit in Oxygen'), `${fixture.name}: missing Edit in Oxygen button`);
      assert.ok(resultText.includes('View page'), `${fixture.name}: missing View page button`);
      assert.ok(resultText.includes('Undo this import'), `${fixture.name}: missing Undo button`);
      assert.ok(resultText.includes('Converted <button> to a TextLink'), `${fixture.name}: missing verbatim vendor warning`);

      if (fixture.saveScreenshots) {
        const resultShot = path.join(SCREENSHOTS_DIR, 'import-result-state.png');
        await page.screenshot({ path: resultShot, fullPage: true });
      }

      process.stdout.write(`ok - admin-ui [${fixture.name}] (html=${posted.payload.html.length}B, css=${posted.payload.css.length}B, leftover=${(posted.payload.leftoverCss || '').length}B, dialect-lint=PASS)\n`);
    }

    // Item C: verify real vendor host reset URL was fetched rather than bundled fallback
    assert.ok(tracker.vendorHostResetHits >= 1, 'Item C: expected client to fetch siteInfo.hostResetUrl first');
    assert.equal(tracker.bundledHostResetHits, 0, 'Item C: should not fetch bundled fallback when vendor hostResetUrl succeeds');
    process.stdout.write(`ok - admin-ui [vendor-host-reset-fetch]\n`);

    // Item B: narrow viewport puts report below preview with no horizontal overflow
    await page.setViewportSize({ width: 900, height: 1000 });
    await page.waitForTimeout(150);
    const narrowLayout = await page.evaluate(() => {
      const previewRect = document.querySelector('.ohc-preview-pane').getBoundingClientRect();
      const reportRect = document.getElementById('ohc-report-container').getBoundingClientRect();
      const stage = document.getElementById('ohc-preview-stage');
      return {
        reportBelowPreview: reportRect.top >= previewRect.bottom - 2,
        stageScrollW: stage.scrollWidth,
        stageClientW: stage.clientWidth
      };
    });
    assert.equal(narrowLayout.reportBelowPreview, true, 'Item B: report must stack below preview on narrow screens');
    assert.ok(narrowLayout.stageScrollW <= narrowLayout.stageClientW + 2, 'Item B: no horizontal overflow on narrow screen');
    await page.setViewportSize({ width: 1440, height: 1000 });
    process.stdout.write(`ok - admin-ui [narrow-screen-preview-scaling]\n`);

    // M5 + Existing target search + conditional Replace checkbox: switching target re-enables Import!
    await page.click('input[name="ohc_target_mode"][value="existing"]');
    await page.waitForSelector('#ohc-target-existing-panel:not([hidden])', { timeout: 5000 });
    await page.waitForFunction(() => document.getElementById('ohc-target-select').options.length === 2, { timeout: 5000 });
    const reenabledAfterTargetChange = await page.evaluate(() => !document.getElementById('ohc-import-btn').disabled);
    assert.equal(reenabledAfterTargetChange, true, 'M5: changing target after import should re-enable Import button');

    const replaceVisibleForFirst = await page.evaluate(() => !document.getElementById('ohc-replace-wrapper').hidden);
    assert.equal(replaceVisibleForFirst, true, 'Replace checkbox should be visible when post has previous import');

    await page.selectOption('#ohc-target-select', '43');
    const replaceVisibleForSecond = await page.evaluate(() => !document.getElementById('ohc-replace-wrapper').hidden);
    assert.equal(replaceVisibleForSecond, false, 'Replace checkbox should hide when post has no previous import');

    assert.deepEqual(pageErrors, [], `Unexpected page errors: ${pageErrors.join('; ')}`);
    process.stdout.write(`ok - admin-ui [existing-target-replace-toggle]\n`);

    await context.close();

    // Run C5 H1 and M1 hostile PoC regressions
    await runHostileRegressions(browser, baseUrl, tracker);

    process.stdout.write(`Screenshots saved under ${SCREENSHOTS_DIR}\n`);
  } finally {
    await browser.close();
    server.close();
  }
}

run().catch((err) => {
  console.error(err && err.stack ? err.stack : err);
  process.exit(1);
});
