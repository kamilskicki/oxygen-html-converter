'use strict';

const assert = require('assert');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

function runCliAsync(args) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [CLI].concat(args), { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => { stdout += d.toString('utf8'); });
    child.stderr.on('data', (d) => { stderr += d.toString('utf8'); });
    child.on('error', reject);
    child.on('close', (code) => resolve({ status: code, stdout, stderr }));
  });
}
const { chromium } = require('playwright');
const {
  launchBrowser,
  compileHtmlWithBrowser,
  getComputedMap,
  assertRenderParity,
  assertFullComputedParity,
  assertDialectClean
} = require('./helper.cjs');

const ROOT = path.resolve(__dirname, '..', '..');
const CLI = path.join(ROOT, 'bin', 'ohc-compile.cjs');

function startLocalTestServer() {
  return new Promise((resolve, reject) => {
    const hits = { nav: 0, importedCss: 0 };
    const server = http.createServer((req, res) => {
      const urlPath = (req.url || '/').split('?')[0];
      if (urlPath === '/ext.css') {
        hits.importedCss++;
        res.writeHead(200, { 'Content-Type': 'text/css; charset=utf-8' });
        res.end('.imported-box { color: rgb(17, 136, 51); padding: 14px; }');
        return;
      }
      if (urlPath === '/missing.css') {
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        res.end('Not found');
        return;
      }
      if (urlPath === '/nav') {
        hits.nav++;
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end('<html><body><h1>NAVIGATED</h1></body></html>');
        return;
      }
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('Not found');
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}`, hits });
    });
  });
}

async function run() {
  const browser = await launchBrowser();
  const { server, baseUrl, hits } = await startLocalTestServer();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ohc-c6-test-'));

  try {
    // 1. H1: protocol-relative // normalization, image-set/src/poster/srcset/SVG external host reporting,
    //    and non-allowlisted @import inlined (when reachable) or dropped with warning (when unreachable)
    {
      const html = `<!doctype html><html><head><style>
        @import url("${baseUrl}/ext.css");
        @import url("https://untrusted-drop.invalid/evil.css");
        @import url("https://fonts.googleapis.com/css2?family=Inter:wght@400&display=swap");
        @font-face { font-family: ProtoFont; src: url("//font-host.example/f.woff2") format("woff2"); }
        body { margin: 0; font-family: ProtoFont, sans-serif; }
        .box {
          background-image: image-set("//imgset-host.example/a.png" 1x, url("//imgset-host2.example/b.png") 2x);
          mask-image: url("//mask-host.example/m.svg");
          cursor: url("//cursor-host.example/c.cur"), pointer;
        }
      </style></head><body>
        <div class="box imported-box">
          <img src="//img-host.example/pic.jpg" srcset="//srcset-host.example/pic2.jpg 2x" alt="x">
          <video poster="//poster-host.example/p.jpg"></video>
          <svg width="20" height="20"><a href="//svg-host.example/go"><rect width="20" height="20"/></a></svg>
        </div>
      </body></html>`;

      const res = await compileHtmlWithBrowser(browser, html, { scripts: 'none', offline: false });
      assertDialectClean(res.dialectHtml, 'c6-h1');

      // Non-allowlisted reachable @import was inlined into normal prefixed class rules, NOT kept as @import!
      assert(!res.leftoverCss.includes(`${baseUrl}/ext.css`), 'H1: non-allowlisted reachable @import must not remain in leftoverCss');
      assert(res.css.includes('rgb(17, 136, 51)'), 'H1: reachable non-allowlisted @import rules must be inlined through normal compiler pipeline');
      assert(!res.leftoverCss.includes('untrusted-drop.invalid'), 'H1: unreachable non-allowlisted @import must be dropped');
      assert(res.leftoverCss.includes('https://fonts.googleapis.com/css2?family=Inter'), 'H1: allowlisted Google Fonts @import preserved');
      assert(res.report.warnings.some((w) => w.includes('untrusted-drop.invalid')), 'H1: dropped @import must emit loud warning');

      // Protocol-relative // normalized to https:// in output
      assert(!res.html.includes('"//'), 'H1: HTML must normalize // to https://');
      assert(!res.css.includes('"//'), 'H1: CSS must normalize // to https://');
      for (const host of [
        'font-host.example',
        'imgset-host.example',
        'imgset-host2.example',
        'mask-host.example',
        'cursor-host.example',
        'img-host.example',
        'srcset-host.example',
        'poster-host.example',
        'svg-host.example',
        'untrusted-drop.invalid'
      ]) {
        assert(
          res.report.externalAssets.hosts.includes(host),
          `H1: externalAssets.hosts must include ${host}, got: ${JSON.stringify(res.report.externalAssets.hosts)}`
        );
      }
      console.log('  ok - C6 H1 (// normalization, image-set, @import allowlist/inline)');
    }

    // 2. H2: RTL layout fixture + a02-darkmode-rtl + b01-rtl-flex zero-diff parity
    {
      const rtlFixture = fs.readFileSync(path.join(ROOT, 'fixtures/html/regressions/rtl-layout.html'), 'utf8');
      const res = await compileHtmlWithBrowser(browser, rtlFixture, { scripts: 'none', offline: true });
      assertDialectClean(res.dialectHtml, 'c6-h2-rtl-fixture');
      assert(/<div class="ohc-[^"]+" dir="rtl" lang="ar">/.test(res.html), 'H2: root wrapper must preserve dir="rtl" and lang="ar"');
      assert(res.html.includes('dir="ltr"'), 'H2: nested dir="ltr" island must be preserved');
      assert(res.leftoverCss.includes('inset-inline-start'), 'H2: inset-inline-start on RTL must route to leftoverCss (Oxygen LTR bug guard)');
      await assertFullComputedParity(browser, rtlFixture, res.compiledHtml, [1440, 900, 390], 'c6-h2-rtl-fixture');
      console.log('  ok - C6 H2 (RTL fixture, dir/lang, logical props, 0-diff parity)');
    }

    // 3. M2(b): Never bake platform font names or UA form-control metrics + determinism across two fontconfig defaults
    {
      const unstyledHtml = `<!doctype html><html><head><style>
        body { margin: 0; }
        .card { padding: 12px; }
      </style></head><body>
        <div class="card"><h1>Heading</h1><p>Paragraph</p><form><input type="text" value="a"><select><option>One</option></select><button type="button">Go</button><textarea>t</textarea></form></div>
      </body></html>`;

      const resModern = await compileHtmlWithBrowser(browser, unstyledHtml, { scripts: 'none', hostReset: 'modern', offline: true });
      assert(!/Times New Roman|DejaVu Serif|Liberation Serif|Arial/i.test(resModern.css), `M2b: platform font baked into CSS: ${resModern.css}`);
      assert(resModern.css.includes('font-family:serif'), 'M2b: unstyled root under modern.css must emit generic serif');
      assert(resModern.css.includes('font-family:revert'), 'M2b: unstyled form control must emit CSS-wide revert');
      await assertFullComputedParity(browser, unstyledHtml, resModern.compiledHtml, [1440], 'c6-m2b-unstyled-modern');

      const resNone = await compileHtmlWithBrowser(browser, unstyledHtml, { scripts: 'none', hostReset: 'none', offline: true });
      assert(!/font-family:/i.test(resNone.css), `M2b: under hostReset=none, unstyled page should emit no font-family, got: ${resNone.css}`);

      // Determinism across two distinct fontconfig serif defaults
      const fcA = path.join(tmpDir, 'fc-a.conf');
      const fcB = path.join(tmpDir, 'fc-b.conf');
      fs.writeFileSync(fcA, '<?xml version="1.0"?><!DOCTYPE fontconfig SYSTEM "urn:fontconfig:fonts.dtd"><fontconfig><include ignore_missing="yes">/etc/fonts/fonts.conf</include><alias><family>serif</family><prefer><family>DejaVu Serif</family></prefer></alias></fontconfig>');
      fs.writeFileSync(fcB, '<?xml version="1.0"?><!DOCTYPE fontconfig SYSTEM "urn:fontconfig:fonts.dtd"><fontconfig><include ignore_missing="yes">/etc/fonts/fonts.conf</include><alias><family>serif</family><prefer><family>Liberation Serif</family></prefer></alias></fontconfig>');

      const bA = await chromium.launch({
        executablePath: process.env.OHC_CHROMIUM || '/usr/bin/chromium',
        headless: true,
        env: { ...process.env, FONTCONFIG_FILE: fcA }
      });
      const bB = await chromium.launch({
        executablePath: process.env.OHC_CHROMIUM || '/usr/bin/chromium',
        headless: true,
        env: { ...process.env, FONTCONFIG_FILE: fcB }
      });
      try {
        const rA = await compileHtmlWithBrowser(bA, unstyledHtml, { scripts: 'none', hostReset: 'modern', offline: true });
        const rB = await compileHtmlWithBrowser(bB, unstyledHtml, { scripts: 'none', hostReset: 'modern', offline: true });
        assert.strictEqual(rA.dialectHtml, rB.dialectHtml, 'M2b: dialect output must be byte-identical across different OS default serif configs');
        assert.strictEqual(rA.leftoverCss, rB.leftoverCss, 'M2b: leftoverCss must be byte-identical across different OS default serif configs');
      } finally {
        await bA.close();
        await bB.close();
      }
      console.log('  ok - C6 M2b (no platform fonts/metrics + byte-identical across two fontconfig configs)');
    }

    // 4. M3: DOM clobbering immunity (all clobberable names on one page)
    {
      const clobHtml = `<!doctype html><html><head><style>
        body { margin: 0; }
        .target { color: rgb(220, 38, 38); background: rgb(240, 248, 255); padding: 16px; }
      </style></head><body>
        <img name="styleSheets" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=">
        <img name="body" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=">
        <img name="head" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=">
        <img name="documentElement" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=">
        <img name="defaultView" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=">
        <img name="forms" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=">
        <img name="images" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=">
        <form name="querySelectorAll"><input name="createElement"><input name="createTextNode"><input name="createDocumentFragment"></form>
        <div id="t" class="target">Clobber resilient</div>
      </body></html>`;

      const res = await compileHtmlWithBrowser(browser, clobHtml, { scripts: 'none', offline: true });
      assertDialectClean(res.dialectHtml, 'c6-m3-clobber');
      assert(res.css.includes('rgb(220, 38, 38)'), 'M3: CSS rules must survive DOM clobbering');
      assert(res.css.includes('rgb(240, 248, 255)'), 'M3: background color must survive DOM clobbering');
      assert(res.html.includes('Clobber resilient'), 'M3: body content must survive DOM clobbering');
      console.log('  ok - C6 M3 (DOM clobbering immunity)');
    }

    // 5. M5: body margin + min-height: 100vh under border-box AND semicolons-data-url collapse at 390px
    {
      const minhHtml = `<!doctype html><html><head><style>
        body { margin: 20px; min-height: 100vh; background: #eee; }
        .inner { padding: 12px; background: #fff; }
      </style></head><body><div class="inner">Full height with body margin</div></body></html>`;
      const resMinh = await compileHtmlWithBrowser(browser, minhHtml, { scripts: 'none', hostReset: 'modern', offline: true });
      assertDialectClean(resMinh.dialectHtml, 'c6-m5-minh');
      await assertFullComputedParity(browser, minhHtml, resMinh.compiledHtml, [1440, 390], 'c6-m5-minh');

      const semiHtml = fs.readFileSync(path.join(ROOT, 'fixtures/html/parser-edge-cases/semicolons-data-url.html'), 'utf8');
      const resSemi = await compileHtmlWithBrowser(browser, semiHtml, { scripts: 'none', hostReset: 'modern', offline: true });
      await assertFullComputedParity(browser, semiHtml, resSemi.compiledHtml, [1440, 600, 390], 'c6-m5-semicolons');
      console.log('  ok - C6 M5 (body margin min-height:100vh + semicolons-data-url at 390px)');
    }

    // 6. M6: CLI strips <meta http-equiv=refresh> & <base>, DOM-strips on* without mangling quoted attrs, and fails non-zero on navigation
    {
      const m6SafeFile = path.join(tmpDir, 'm6-safe.html');
      const m6Out = path.join(tmpDir, 'm6-out');
      fs.writeFileSync(m6SafeFile, `<!doctype html><html><head>
        <base href="${baseUrl}/sub/">
        <meta http-equiv="refresh" content="0;url=${baseUrl}/nav">
        <style>.box{color:rgb(10,20,30)}</style>
      </head><body>
        <div class="box" onclick="evil()" data-x="&lt;img src=x onerror=alert(1)&gt;" title="&lt;/div&gt;&lt;img src=x onerror=alert(1)&gt;">Safe</div>
      </body></html>`);

      const rSafe = await runCliAsync([m6SafeFile, '--out', m6Out, '--no-scripts']);
      assert.strictEqual(rSafe.status, 0, `M6 safe compile failed: ${rSafe.stderr}`);
      assert.strictEqual(hits.nav, 0, 'M6: meta refresh must be stripped before loading and never hit /nav');
      const m6Dialect = fs.readFileSync(path.join(m6Out, 'dialect.html'), 'utf8');
      assert(!m6Dialect.includes('onclick='), 'M6: real onclick attribute must be stripped');
      assert(m6Dialect.includes('data-x="&lt;img src=x onerror=alert(1)&gt;"'), 'M6: quoted data-x must not be corrupted by regex');
      assert(!/<img\b/i.test(m6Dialect), 'M6: quoted onerror must never produce a stray <img> element');

      const m6NavFile = path.join(tmpDir, 'm6-nav.html');
      const m6NavOut = path.join(tmpDir, 'm6-nav-out');
      fs.writeFileSync(m6NavFile, `<!doctype html><html><body><p>Bye</p><script>location.href=${JSON.stringify(baseUrl + '/nav')};</script></body></html>`);
      const rNav = await runCliAsync([m6NavFile, '--out', m6NavOut, '--scripts=all']);
      assert.notStrictEqual(rNav.status, 0, 'M6: CLI must exit non-zero when page navigates away');
      assert(/navigat/i.test(rNav.stderr + rNav.stdout), `M6: expected navigation error message, got: ${rNav.stderr}`);
      console.log('  ok - C6 M6 (CLI meta-refresh/base strip, DOM attr safety, non-zero exit on navigation)');
    }

    // 7. M7: Failed stylesheet & offline Tailwind CDN report failedResources; CLI exits non-zero unless --allow-failed-resources
    {
      const brokenCssFile = path.join(tmpDir, 'm7-css.html');
      const m7Out1 = path.join(tmpDir, 'm7-out1');
      const m7Out2 = path.join(tmpDir, 'm7-out2');
      fs.writeFileSync(brokenCssFile, `<!doctype html><html><head><link rel="stylesheet" href="${baseUrl}/missing.css"></head><body><h1>Hello</h1></body></html>`);

      const rFail = await runCliAsync([brokenCssFile, '--out', m7Out1, '--no-scripts']);
      assert.notStrictEqual(rFail.status, 0, 'M7: CLI must exit non-zero when a stylesheet fails to load');
      const rep1 = JSON.parse(fs.readFileSync(path.join(m7Out1, 'report.json'), 'utf8'));
      assert(rep1.failedResources.some((f) => f.kind === 'stylesheet' && f.url.includes('/missing.css')), 'M7: report must record failed stylesheet');

      const rAllow = await runCliAsync([brokenCssFile, '--out', m7Out2, '--no-scripts', '--allow-failed-resources']);
      assert.strictEqual(rAllow.status, 0, `M7: --allow-failed-resources should allow exit 0, stderr: ${rAllow.stderr}`);

      // Offline Tailwind CDN detection
      const twFile = path.join(tmpDir, 'm7-tw.html');
      const m7TwOut = path.join(tmpDir, 'm7-tw-out');
      fs.writeFileSync(twFile, '<!doctype html><html><head><script src="https://cdn.tailwindcss.com"></script></head><body><div class="p-8 bg-red-500">TW</div></body></html>');
      const rTw = await runCliAsync([twFile, '--out', m7TwOut, '--offline']);
      assert.notStrictEqual(rTw.status, 0, 'M7: offline Tailwind CDN page must fail non-zero by default');
      const repTw = JSON.parse(fs.readFileSync(path.join(m7TwOut, 'report.json'), 'utf8'));
      assert(
        repTw.failedResources.some((f) => f.kind === 'script' && /tailwindcss/i.test(f.url)),
        `M7: Tailwind CDN failure must be reported in failedResources: ${JSON.stringify(repTw.failedResources)}`
      );
      console.log('  ok - C6 M7 (failed stylesheet + offline Tailwind CDN reporting & CLI exit codes)');
    }

    // 8. L1, L1b, L2, L3, L4, L5, L6, L7 combined checks
    {
      // L1b: white-space: pre + flex container must NOT wrap/trim text in <span>
      const preHtml = `<!doctype html><html><head><style>
        body { margin: 0; }
        .pre-flex { display: flex; white-space: pre; gap: 8px; }
      </style></head><body><div class="pre-flex">  indented   text  <b>bold</b></div></body></html>`;
      const resPre = await compileHtmlWithBrowser(browser, preHtml, { scripts: 'none', offline: true });
      assert.strictEqual(resPre.previewHtml, resPre.html, 'L1: previewHtml must equal dialect html');
      assert(!resPre.html.includes('<span>  indented') && !resPre.html.includes('<span>indented'), 'L1b: white-space:pre must not insert <span> wrap or trim');
      await assertFullComputedParity(browser, preHtml, resPre.compiledHtml, [1440], 'c6-l1b-pre');

      // L2: <summary> keeps list-item marker, <details open>, <dialog open>
      const detailsHtml = `<!doctype html><html><head><style>body{margin:0;padding:12px}</style></head><body>
        <details open><summary id="sum">Toggle</summary><p>Body</p></details>
        <dialog id="dlg" open>Dialog content</dialog>
      </body></html>`;
      const resDet = await compileHtmlWithBrowser(browser, detailsHtml, { scripts: 'none', offline: true });
      const sumMap = await getComputedMap(browser, resDet.compiledHtml, 1440, [
        { key: 'sum', selector: '#sum', props: ['display'] }
      ], { javaScriptEnabled: false });
      assert.strictEqual(sumMap.sum.display, 'list-item', 'L2: <summary> must keep display:list-item marker');
      assert(resDet.html.includes('<details open>') && resDet.html.includes('open>Dialog content</dialog>'), 'L2: open attributes preserved');
      await assertFullComputedParity(browser, detailsHtml, resDet.compiledHtml, [1440], 'c6-l2-details');

      // L3: open shadow DOM flattened + scoped CSS; empty custom element warned
      const shadowHtml = `<!doctype html><html><head><style>body{margin:0}</style></head><body>
        <my-card><template shadowrootmode="open"><style>p{color:rgb(200, 10, 10)}</style><p>Inside Shadow</p></template></my-card>
        <empty-widget></empty-widget>
      </body></html>`;
      const resSh = await compileHtmlWithBrowser(browser, shadowHtml, { scripts: 'none', offline: true });
      assert.strictEqual(resSh.report.shadowDom.flattened, 1, 'L3: open shadow root must be counted as flattened');
      assert(resSh.html.includes('Inside Shadow'), 'L3: flattened shadow DOM text must appear in output');
      assert(resSh.css.includes('rgb(200, 10, 10)'), 'L3: scoped shadow <style> must be compiled');
      assert(resSh.report.warnings.some((w) => w.includes('empty-widget')), 'L3: empty custom element must emit warning');

      // L4: relative URLs warning + --base-url resolution
      const relHtml = `<!doctype html><html><head><style>body{margin:0}.bg{background:url("img/bg.png")}</style></head><body><div class="bg"><img src="assets/a.png" alt="a"><a href="pages/next.html">Next</a></div></body></html>`;
      const resRel = await compileHtmlWithBrowser(browser, relHtml, { scripts: 'none', offline: true });
      assert.strictEqual(resRel.report.relativeUrls.count, 3, `L4: expected 3 relative URLs, got ${JSON.stringify(resRel.report.relativeUrls)}`);
      assert(resRel.report.warnings.some((w) => w.includes('relative URL')), 'L4: must warn on relative URLs');

      const resBase = await compileHtmlWithBrowser(browser, relHtml, { scripts: 'none', offline: true, baseUrl: 'https://cdn.example/site/' });
      assert.strictEqual(resBase.report.relativeUrls.count, 0, 'L4: --base-url must resolve all relative URLs');
      assert(resBase.html.includes('https://cdn.example/site/assets/a.png'), 'L4: img src resolved against --base-url');
      assert(resBase.html.includes('https://cdn.example/site/pages/next.html'), 'L4: a href resolved against --base-url');
      assert(resBase.css.includes('https://cdn.example/site/img/bg.png'), 'L4: CSS url() resolved against --base-url');

      // L5: flex button + bordered SVG (a07-spanwrap)
      const svgBtnHtml = `<!doctype html><html><head><style>
        body { margin: 0; }
        .btn { display: inline-flex; align-items: center; gap: 6px; padding: 8px 12px; }
        .ic { border: 1px solid #333; }
      </style></head><body><button class="btn"><svg class="ic" width="10" height="10" viewBox="0 0 10 10"><rect width="10" height="10"/></svg> Click</button></body></html>`;
      const resSvgBtn = await compileHtmlWithBrowser(browser, svgBtnHtml, { scripts: 'none', hostReset: 'modern', offline: true });
      await assertFullComputedParity(browser, svgBtnHtml, resSvgBtn.compiledHtml, [1440], 'c6-l5-svg-border');

      // L6 + L7: @property prefixed, transition shorthand folded, dead subtree vars pruned
      const l67Html = `<!doctype html><html><head><style>
        @property --spin-color { syntax: "<color>"; inherits: true; initial-value: #ff0000; }
        body { margin: 0; }
        .tr { color: var(--spin-color); transition-property: color, opacity; transition-duration: 0.2s, 0.2s; transition-timing-function: ease, ease; transition-delay: 0s, 0s; }
        .theme-a { --accent: #c00; }
        .theme-b { --accent: #00c; }
        .theme-a .chip { background: var(--accent); }
        .theme-b .chip { background: #11e; }
      </style></head><body>
        <div class="tr">Anim</div>
        <div class="theme-a"><span class="chip">A</span></div>
        <div class="theme-b"><span class="chip">B</span></div>
      </body></html>`;
      const resL67 = await compileHtmlWithBrowser(browser, l67Html, { scripts: 'none', offline: true });
      assertDialectClean(resL67.dialectHtml, 'c6-l6-l7');
      assert(/@property\s+--ohc-spin-color-[a-z0-9]+/.test(resL67.leftoverCss), `L6: @property must be prefixed: ${resL67.leftoverCss}`);
      assert(!resL67.leftoverCss.includes('@property --spin-color'), 'L6: unprefixed @property must not remain');
      assert(resL67.css.includes('transition:'), `L7: transition longhands should fold to shorthand: ${resL67.css}`);
      assert(!resL67.css.includes('transition-property:'), 'L7: transition-property longhand should be folded');
      assert(!resL67.css.includes('--accent:#00c') && !resL67.css.includes('--accent: #00c'), `L7: dead --accent on .theme-b must be pruned: ${resL67.css}`);
      console.log('  ok - C6 L1–L7 (unified output, pre ws, summary/details/dialog, shadow DOM, relative URLs, SVG border, @property, transition, dead vars)');
    }

    // 9. C7 LOW-3: --offline must report its own blocked requests separately as "blocked (offline)" and exit 0
    {
      const offFontsFile = path.join(tmpDir, 'c7-low3-offline-fonts.html');
      const offFontsOut = path.join(tmpDir, 'c7-low3-offline-out');
      fs.writeFileSync(
        offFontsFile,
        `<!doctype html><html><head>
          <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;700&display=swap">
          <link rel="stylesheet" href="https://cdn.example/site.css">
          <style>@import url("https://fonts.bunny.net/css?family=inter:400"); body { margin: 0; font-family: Inter, sans-serif; }</style>
        </head><body><h1>Offline Fonts</h1></body></html>`
      );
      const rOff = await runCliAsync([offFontsFile, '--out', offFontsOut, '--offline', '--no-scripts']);
      assert.strictEqual(rOff.status, 0, `C7 LOW-3: --offline must exit 0 when only offline-blocked requests occurred, stderr: ${rOff.stderr}`);
      assert(/blocked \(offline\)/i.test(rOff.stdout), `C7 LOW-3: CLI stdout must mention "blocked (offline)", got: ${rOff.stdout}`);
      const repOff = JSON.parse(fs.readFileSync(path.join(offFontsOut, 'report.json'), 'utf8'));
      assert.strictEqual((repOff.failedResources || []).length, 0, `C7 LOW-3: failedResources must be empty under --offline, got: ${JSON.stringify(repOff.failedResources)}`);
      assert(
        Array.isArray(repOff.blockedOfflineResources) && repOff.blockedOfflineResources.length >= 2,
        `C7 LOW-3: blockedOfflineResources must list offline-blocked requests, got: ${JSON.stringify(repOff.blockedOfflineResources)}`
      );
      assert(
        repOff.blockedOfflineResources.every((b) => b.reason === 'blocked (offline)'),
        `C7 LOW-3: every blockedOfflineResources entry must have reason "blocked (offline)": ${JSON.stringify(repOff.blockedOfflineResources)}`
      );
      console.log('  ok - C7 LOW-3 (--offline reports blocked (offline) separately and exits 0)');
    }

    // 10. C7 MEDIUM-3: responsive srcset with non-routable/broken remote URL settles deterministically in --verify
    {
      const { verifyPairWithBrowser } = require('../../bin/ohc-compile.cjs');
      const srcsetHtml = `<!doctype html><html><head><meta charset="utf-8"><style>
        body { margin: 0; font-family: sans-serif; }
        .card { max-width: 720px; padding: 16px; }
      </style></head><body><section class="card"><img src="https://aida-public.example/tmp/hero.png?Expires=60" srcset="https://aida-public.example/tmp/hero-small.png?Expires=60 640w, /wp-content/uploads/hero-large.png 1280w" sizes="100vw" alt="Hero"></section></body></html>`;
      const resSrcset = await compileHtmlWithBrowser(browser, srcsetHtml, { scripts: 'none', hostReset: 'modern', offline: true });
      for (let runIdx = 0; runIdx < 3; runIdx++) {
        const vRes = await verifyPairWithBrowser(browser, srcsetHtml, resSrcset.compiledHtml, {
          widths: [1440, 1100, 900, 600, 390],
          offline: false
        });
        assert.strictEqual(
          vRes.passed,
          true,
          `C7 MEDIUM-3: verify run ${runIdx + 1}/3 must pass deterministically, offenders: ${JSON.stringify(vRes.offenders)}`
        );
      }
      console.log('  ok - C7 MEDIUM-3 (--verify responsive srcset broken-image settling deterministic 3/3)');
    }

    console.log('PASS 12-c6-adversarial');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    server.close();
    await browser.close();
  }
}

run().catch((err) => { console.error(err); process.exit(1); });
