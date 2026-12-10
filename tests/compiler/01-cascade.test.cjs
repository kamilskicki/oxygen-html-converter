'use strict';

const assert = require('assert');
const {
  launchBrowser,
  compileHtmlWithBrowser,
  assertRenderParity,
  assertDialectClean
} = require('./helper.cjs');

async function run() {
  const browser = await launchBrowser();
  try {
    // 1. Specificity, importance, order, inline, shorthand vs longhand, logical vs physical, var() shorthand
    const cascadeHtml = `<!doctype html><html><head><style>
      body { margin: 0; }
      #hero .title { color: rgb(200, 10, 20); }
      .title { color: rgb(10, 20, 200); font-size: 24px; }
      .imp { color: rgb(0, 128, 0) !important; }
      #imp-id { color: rgb(255, 0, 0); }
      .sh { padding: 20px; padding-left: 8px; margin-inline: 16px; margin-left: 4px; }
      :root { --accent-border: rgb(30, 60, 90); --pad-var: 14px; }
      .var-box { border: 2px solid var(--accent-border); padding: var(--pad-var); padding-top: 6px; }
    </style></head><body>
      <div id="hero">
        <h1 id="t1" class="title">Spec</h1>
        <p id="imp-id" class="imp" style="color: rgb(100, 100, 100);">Important wins over inline</p>
        <p id="inl" class="title" style="color: rgb(50, 150, 50);">Inline wins over class</p>
        <div id="sh" class="sh">Shorthand</div>
        <div id="vb" class="var-box">VarBox</div>
      </div>
    </body></html>`;

    const res1 = await compileHtmlWithBrowser(browser, cascadeHtml, { scripts: 'none' });
    assertDialectClean(res1.dialectHtml, 'cascade');
    await assertRenderParity(browser, cascadeHtml, res1.compiledHtml, [1440], [
      { key: 't1', selector: '#t1', props: ['color', 'font-size'] },
      { key: 'imp', selector: '#imp-id', props: ['color'] },
      { key: 'inl', selector: '#inl', props: ['color', 'font-size'] },
      { key: 'sh', selector: '#sh', props: ['padding-top', 'padding-right', 'padding-bottom', 'padding-left', 'margin-left', 'margin-right'] },
      { key: 'vb', selector: '#vb', props: ['border-top-width', 'border-top-style', 'border-top-color', 'padding-top', 'padding-right', 'padding-bottom', 'padding-left'] }
    ], 'cascade');

    // 2. @layer order (normal later wins, unlayered wins, !important earlier layer wins) + :where() zero specificity
    const layerHtml = `<!doctype html><html><head><style>
      body { margin: 0; }
      @layer base, theme;
      @layer theme {
        #l1 { color: rgb(10, 10, 200); background-color: rgb(200, 200, 0) !important; }
      }
      @layer base {
        #l1 { color: rgb(200, 10, 10); background-color: rgb(0, 150, 150) !important; }
      }
      @layer theme {
        #l2 { color: rgb(10, 200, 10); }
      }
      .unlayered { color: rgb(99, 33, 66); }
      :where(#w1.special) { color: rgb(255, 0, 0); }
      p { color: rgb(12, 34, 56); }
      :is(#i1, .nope) { color: rgb(77, 88, 99); }
      .override-attempt { color: rgb(1, 2, 3); }
    </style></head><body>
      <div id="l1">Layer normal + important</div>
      <div id="l2" class="unlayered">Unlayered beats layered ID</div>
      <p id="w1" class="special">Where has zero spec</p>
      <p id="i1" class="override-attempt">Is takes max spec</p>
    </body></html>`;

    const res2 = await compileHtmlWithBrowser(browser, layerHtml, { scripts: 'none' });
    assertDialectClean(res2.dialectHtml, 'layers-where');
    await assertRenderParity(browser, layerHtml, res2.compiledHtml, [1440], [
      { key: 'l1', selector: '#l1', props: ['color', 'background-color'] },
      { key: 'l2', selector: '#l2', props: ['color'] },
      { key: 'w1', selector: '#w1', props: ['color'] },
      { key: 'i1', selector: '#i1', props: ['color'] }
    ], 'layers-where');

    // 3. Host-default elision & UA delta preservation (modern vs classic vs none)
    const hostHtml = `<!doctype html><html><head><style>
      body { margin: 0; }
      .reset-box { box-sizing: border-box; margin: 0; padding: 0; }
      .card { background-color: rgb(240, 240, 240); }
    </style></head><body>
      <h1 id="h1-ua">Unstyled Heading</h1>
      <div id="rb" class="reset-box card">Reset Box</div>
    </body></html>`;

    const resModern = await compileHtmlWithBrowser(browser, hostHtml, { scripts: 'none', hostReset: 'modern' });
    const resNone = await compileHtmlWithBrowser(browser, hostHtml, { scripts: 'none', hostReset: 'none' });
    assertDialectClean(resModern.dialectHtml, 'host-modern');
    assertDialectClean(resNone.dialectHtml, 'host-none');
    // Under modern reset, box-sizing:border-box & margin:0 should be elided on #rb
    assert(!resModern.css.includes('box-sizing:border-box'), 'modern reset should elide box-sizing:border-box');
    // Under no reset, box-sizing:border-box differs from UA content-box so it must be KEPT!
    assert(resNone.css.includes('box-sizing:border-box'), 'none reset should keep box-sizing:border-box');
    // Under modern reset, #h1-ua must preserve its UA 2em bold appearance
    await assertRenderParity(browser, hostHtml, resModern.compiledHtml, [1440], [
      { key: 'h1', selector: '#h1-ua', props: ['font-size', 'font-weight', 'margin-top', 'margin-bottom'] },
      { key: 'rb', selector: '#rb', props: ['box-sizing', 'margin-top', 'padding-top', 'background-color'] }
    ], 'host-modern-parity');

    console.log('PASS 01-cascade');
  } finally {
    await browser.close();
  }
}

run().catch((err) => { console.error(err); process.exit(1); });
