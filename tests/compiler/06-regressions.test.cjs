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
    const html = `<!doctype html><html><head><style>
      body { margin: 0; line-height: 2.0; }
      :root { --Brand: rgb(185, 28, 28); --brand: rgb(29, 78, 216); }
      * { --tw-blur: ; --tw-grayscale: ; }
      ::-webkit-datetime-edit { padding: 0; }
      :disabled { cursor: default; }
      .card {
        &:hover { color: rgb(255, 0, 0); }
        margin: 12px;
        padding: 16px;
        color: var(--Brand);
      }
      .list { width: 120px; list-style: none; padding: 0; margin: 0; }
      .cta { padding: 12px 24px; border: 1px solid rgb(50, 50, 50); font-size: 16px; }
      .filtered { --tw-grayscale: grayscale(100%); filter: var(--tw-blur) var(--tw-grayscale); }
      .dyn-filter { filter: var(--tw-blur) var(--tw-grayscale); }
      .dyn-filter:hover { --tw-blur: blur(4px); }
      .rev-card { opacity: 0; transform: translateY(20px); }
      .rev-card.visible { opacity: 1; transform: none; }
      .rev-card::before { content: ""; opacity: 0; }
      .rev-card:hover::before { opacity: 1; }
    </style></head><body>
      <div id="c" class="card">Nested declarations + case-sensitive var</div>
      <ul class="list">
        <li id="li-wrap">Long wrapped list item text that spans multiple lines cleanly</li>
      </ul>
      <h3 id="h3-inh">Heading inherits body line-height</h3>
      <button id="btn" class="cta">Tall Button</button>
      <div id="flt" class="filtered">Grayscale with empty --tw-blur</div>
      <div id="dflt" class="dyn-filter">Dynamic hover --tw-blur</div>
      <div id="rc" class="rev-card">Revealed despite :hover::before</div>
    </body></html>`;

    const res = await compileHtmlWithBrowser(browser, html, { scripts: 'none' });
    assertDialectClean(res.dialectHtml, 'regressions');

    // Form-only pseudo-elements and :disabled must NOT be emitted on div/ul/li
    assert(!res.css.includes('::-webkit-datetime-edit'), 'non-form elements must not get ::-webkit-datetime-edit');
    // Static --tw-grayscale + empty --tw-blur collapses cleanly to `filter:grayscale(100%)`
    assert(res.css.includes('filter:grayscale(100%)'), 'static --tw-blur + --tw-grayscale must substitute to filter:grayscale(100%)');
    // Dynamic hover --tw-blur must resolve directly to literal :hover { filter: blur(4px) } with zero empty --tw-* vars (Oxygen drops empty custom props)
    assert(!res.css.includes('--tw-blur'), 'dynamic hover --tw-blur must be resolved away (Oxygen drops empty custom props)');
    assert(/:hover\{[^}]*filter:blur\(4px\)/.test(res.css), 'dynamic hover --tw-blur must emit concrete :hover{filter:blur(4px)}');
    // Reveal fixup must NOT be blocked by :hover::before
    assert.strictEqual(res.report.scripts.revealFixups, 1, ':hover::before must not block reveal fixup');

    // Verify exact render parity including multi-line <li>, button UA line-height:normal, and filter
    // (skipFullDoc because #rc is intentionally revealed from opacity:0 -> 1 without JS)
    await assertRenderParity(browser, html, res.compiledHtml, [1440], [
      { key: 'card', selector: '#c', props: ['margin-top', 'margin-left', 'padding-top', 'color', 'width', 'height'] },
      { key: 'li', selector: '#li-wrap', props: ['height', 'line-height'], rect: true },
      { key: 'h3', selector: '#h3-inh', props: ['line-height', 'font-size', 'font-weight'] },
      { key: 'btn', selector: '#btn', props: ['height', 'line-height', 'padding-top', 'padding-bottom'], rect: true },
      { key: 'flt', selector: '#flt', props: ['filter'] }
    ], 'regressions', { skipFullDoc: true });

    console.log('PASS 06-regressions');
  } finally {
    await browser.close();
  }
}

run().catch((err) => { console.error(err); process.exit(1); });
