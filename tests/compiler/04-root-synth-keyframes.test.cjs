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
      :root { --brand: rgb(15, 90, 210); --unused-var: rgb(1, 2, 3); }
      html { color: rgb(255, 0, 0); background-color: rgb(245, 245, 250); }
      body { margin: 24px; color: rgb(30, 30, 35); font-family: Georgia, serif; }
      * { --tw-shadow: 0 0 #0000; --tw-unused: 999px; }
      .parent-shadow { --tw-shadow: 0 4px 12px rgba(0,0,0,0.2); box-shadow: var(--tw-shadow); }
      .child-reset { box-shadow: var(--tw-shadow); }
      .card { background-color: var(--brand); color: rgb(255, 255, 255); padding: 16px; }
      @keyframes pulseGlow { from { opacity: 0.5; } to { opacity: 1; } }
      @keyframes deadAnim { from { opacity: 0; } to { opacity: 1; } }
      .animated { animation: pulseGlow 2s infinite; }
    </style></head><body>
      <div id="a" class="card">Card A</div>
      <div id="b" class="card">Card B</div>
      <div id="ps" class="parent-shadow">
        <div id="cr" class="child-reset">Child resets --tw-shadow</div>
      </div>
      <div id="an" class="animated">Pulse</div>
      <div id="inl" style="padding: 10px; border-radius: 6px; background-color: rgb(12, 34, 56);">Inline</div>
    </body></html>`;

    const resA = await compileHtmlWithBrowser(browser, html, { scripts: 'none' });
    const resB = await compileHtmlWithBrowser(browser, html, { scripts: 'none' });
    assertDialectClean(resA.dialectHtml, 'root-synth-keyframes');

    // Deterministic output: byte-identical across runs
    assert.strictEqual(resA.css, resB.css, 'CSS output must be deterministic');
    assert.strictEqual(resA.html, resB.html, 'HTML output must be deterministic');

    // Custom props scoped to root class, never :root; unused & page-constant single-use vars pruned/substituted
    assert(!resA.css.includes(':root'), 'must NOT emit :root');
    assert(resA.css.includes('rgb(15, 90, 210)'), 'page-constant --brand must resolve cleanly to literal rgb(15, 90, 210)');
    assert(!resA.css.includes('--unused-var'), 'unused --unused-var must be pruned');
    assert(!resA.css.includes('--tw-unused'), 'unused --tw-unused must be pruned');
    assert(!resA.css.includes('--tw-shadow'), 'static --tw-shadow plumbing must be substituted and pruned');

    // Body margin dropped on root wrapper
    assert(!resA.css.includes('margin:24px'), 'body margin must be dropped on root');

    // Keyframes: deadAnim pruned, pulseGlow renamed to ohc-kf-*
    assert(!resA.css.includes('deadAnim'), 'unused keyframe must be pruned');
    assert(!resA.css.includes('pulseGlow'), 'used keyframe name must be renamed');
    assert(/@keyframes ohc-kf-[a-z0-9]{5}\b/.test(resA.css), 'renamed keyframe must match ohc-kf-<hash>');

    // Inline style flattened (no style="" anywhere)
    assert(!resA.html.includes('style='), 'dialect HTML must have zero inline style attributes');

    // Verify class sharing on #a and #b and exact render parity (skipFullDoc because body{margin:24px} intentionally shifts layout widths)
    await assertRenderParity(browser, html, resA.compiledHtml, [1440], [
      { key: 'a', selector: '#a', props: ['background-color', 'color', 'padding-top', 'font-family'] },
      { key: 'b', selector: '#b', props: ['background-color', 'color', 'padding-top'] },
      { key: 'ps', selector: '#ps', props: ['box-shadow'] },
      { key: 'cr', selector: '#cr', props: ['box-shadow'] },
      { key: 'inl', selector: '#inl', props: ['padding-top', 'border-top-left-radius', 'background-color'] }
    ], 'root-synth-keyframes', { skipFullDoc: true });

    // Verify #a and #b share the exact same class name
    const clsCheck = resA.html.match(/id="a"[^>]*|class="[^"]+" id="a"/);
    const mA = resA.html.match(/class="([^"]+)"[^>]*id="a"/);
    const mB = resA.html.match(/class="([^"]+)"[^>]*id="b"/);
    assert(mA && mB && mA[1] === mB[1], 'identical elements #a and #b must share one generated class');

    console.log('PASS 04-root-synth-keyframes');
  } finally {
    await browser.close();
  }
}

run().catch((err) => { console.error(err); process.exit(1); });
