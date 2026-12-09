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

function startStaticServer() {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const urlPath = (req.url || '/').split('?')[0];
      if (urlPath === '/' || urlPath === '/admin.html') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(fs.readFileSync(HARNESS_HTML, 'utf8'));
        return;
      }

      if (urlPath.startsWith('/assets/') || urlPath.startsWith('/compiler/')) {
        const candidate = path.resolve(ROOT, '.' + urlPath);
        if (candidate.startsWith(ROOT + path.sep) && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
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
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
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

async function run() {
  fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });
  const { server, baseUrl } = await startStaticServer();
  const browser = await chromium.launch({
    executablePath: process.env.OHC_CHROMIUM || '/usr/bin/chromium',
    headless: true
  });

  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    const page = await context.newPage();

    const pageErrors = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    const postedImports = [];

    await page.route('**/wp-admin/admin-ajax.php', async (route) => {
      const postData = route.request().postData() || '';
      const params = new URLSearchParams(postData);
      const action = params.get('action');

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
        const parsed = JSON.parse(params.get('data') || '{}');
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
            data: { success: true, postId: 102, counts: { removedSubtree: 1 } }
          })
        });
        return;
      }

      await route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ success: false }) });
    });

    await page.goto(`${baseUrl}/admin.html`, { waitUntil: 'load' });

    for (const fixture of FIXTURES) {
      const rawHtml = fs.readFileSync(path.join(ROOT, fixture.relPath), 'utf8');
      await page.fill('#ohc-source-html', rawHtml);
      await page.fill('#ohc-draft-title', '');
      await page.click('#ohc-analyze-btn');

      // Wait for analysis section to appear and import button to be enabled
      await page.waitForSelector('#ohc-analysis-section:not([hidden])', { timeout: 25000 });
      await page.waitForFunction(() => !document.getElementById('ohc-import-btn').disabled, { timeout: 25000 });

      // Assert report rendered with non-zero elements & classes
      const reportText = await page.textContent('#ohc-report-container');
      assert.ok(reportText && reportText.includes('Elements'), `${fixture.name}: report missing Elements`);
      assert.ok(reportText.includes('Classes created'), `${fixture.name}: report missing Classes created`);
      assert.ok(reportText.includes('Dialect CSS size'), `${fixture.name}: report missing Dialect CSS size`);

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

      // Exercise width switcher (600px -> 1440px)
      await page.click('.ohc-width-btn[data-width="600"]');
      const widthAfterClick = await page.evaluate(() => document.getElementById('ohc-preview-frame').style.width);
      assert.equal(widthAfterClick, '600px', `${fixture.name}: width switcher should set 600px`);
      await page.click('.ohc-width-btn[data-width="1440"]');

      // Verify draft title auto-populated from source <title>
      const draftTitle = await page.inputValue('#ohc-draft-title');
      assert.ok(draftTitle.length > 0, `${fixture.name}: draft title should populate from <title>`);

      if (fixture.saveScreenshots) {
        const analyzeShot = path.join(SCREENSHOTS_DIR, 'analyze-state.png');
        await page.screenshot({ path: analyzeShot, fullPage: true });
      }

      // Click Import and verify posted payload passes dialect-lint.cjs
      const beforeCount = postedImports.length;
      await page.click('#ohc-import-btn');
      await page.waitForSelector('#ohc-result-section:not([hidden])', { timeout: 10000 });
      assert.equal(postedImports.length, beforeCount + 1, `${fixture.name}: import POST should have been sent`);

      const posted = postedImports[postedImports.length - 1];
      assert.ok(posted.payload && typeof posted.payload.html === 'string' && posted.payload.html.length > 0, `${fixture.name}: posted HTML empty`);
      assert.ok(typeof posted.payload.css === 'string' && posted.payload.css.length > 0, `${fixture.name}: posted CSS empty`);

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

    // Exercise Existing target search + conditional Replace checkbox
    await page.click('input[name="ohc_target_mode"][value="existing"]');
    await page.waitForSelector('#ohc-target-existing-panel:not([hidden])', { timeout: 5000 });
    await page.waitForFunction(() => document.getElementById('ohc-target-select').options.length === 2, { timeout: 5000 });
    const replaceVisibleForFirst = await page.evaluate(() => !document.getElementById('ohc-replace-wrapper').hidden);
    assert.equal(replaceVisibleForFirst, true, 'Replace checkbox should be visible when post has previous import');

    await page.selectOption('#ohc-target-select', '43');
    const replaceVisibleForSecond = await page.evaluate(() => !document.getElementById('ohc-replace-wrapper').hidden);
    assert.equal(replaceVisibleForSecond, false, 'Replace checkbox should hide when post has no previous import');

    assert.deepEqual(pageErrors, [], `Unexpected page errors: ${pageErrors.join('; ')}`);
    process.stdout.write(`ok - admin-ui [existing-target-replace-toggle]\n`);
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
