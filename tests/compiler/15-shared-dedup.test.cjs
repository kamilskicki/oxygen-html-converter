'use strict';

const assert = require('assert');
const {
  launchBrowser,
  compileHtmlWithBrowser,
  assertFullComputedParity,
  assertDialectClean
} = require('./helper.cjs');

async function run() {
  const browser = await launchBrowser();
  try {
    // 1. Cross-page deterministic utility & shared font-token class identity
    const page1 = `<!doctype html><html><head><style>
      body { font-family: "Inter", system-ui, sans-serif; color: #111827; margin: 0; }
      .wrap-a { display: flex; align-items: center; justify-content: space-between; padding: 16px; }
      .cta-a { display: flex; align-items: center; padding: 16px; background: rgb(185, 28, 28); color: #ffffff; cursor: pointer; text-transform: uppercase; transition: color 300ms cubic-bezier(0.4, 0, 0.2, 1), background-color 300ms cubic-bezier(0.4, 0, 0.2, 1), border-color 300ms cubic-bezier(0.4, 0, 0.2, 1); }
      .cta-a:hover { background: rgb(153, 27, 27); }
      .note-a { padding: 16px; text-transform: uppercase; cursor: pointer; font-weight: bold; }
    </style></head><body>
      <header id="top-a" class="wrap-a">
        <a class="cta-a" href="#go">Start</a>
        <span class="note-a">New</span>
      </header>
    </body></html>`;

    const page2 = `<!doctype html><html><head><style>
      body { font-family: "Inter", system-ui, sans-serif; color: rgb(17, 24, 39); margin: 0px; }
      .bar-b { display: flex; align-items: center; padding: 16px; gap: 12px; }
      .btn-b { display: flex; align-items: center; padding-top: 16px; padding-right: 16px; padding-bottom: 16px; padding-left: 16px; background: #1d4ed8; color: white; cursor: pointer; text-transform: uppercase; transition: color 0.3s cubic-bezier(0.4, 0, 0.2, 1), background-color 0.3s cubic-bezier(0.4, 0, 0.2, 1), border-color 0.3s cubic-bezier(0.4, 0, 0.2, 1); }
      .btn-b:hover { background: #1e40af; }
      .tag-b { padding: 16px; text-transform: uppercase; cursor: pointer; font-weight: 700; }
    </style></head><body>
      <section id="hero-b" class="bar-b">
        <a class="btn-b" href="#buy">Buy</a>
        <span class="tag-b">Sale</span>
      </section>
    </body></html>`;

    const res1 = await compileHtmlWithBrowser(browser, page1, { scripts: 'none', hostReset: 'modern' });
    const res2 = await compileHtmlWithBrowser(browser, page2, { scripts: 'none', hostReset: 'modern' });

    assertDialectClean(res1.dialectHtml, 'shared-dedup-p1');
    assertDialectClean(res2.dialectHtml, 'shared-dedup-p2');

    // Shared font-token class (.ohc-ft-<5char>) must be identical across both pages
    const ft1 = (res1.html.match(/\bohc-ft-[a-z0-9]{5,6}\b/g) || []);
    const ft2 = (res2.html.match(/\bohc-ft-[a-z0-9]{5,6}\b/g) || []);
    assert(ft1.length >= 1, 'page1 must emit shared font-token class ohc-ft-*');
    assert.deepStrictEqual(ft1, ft2, `identical font stacks across pages must share ohc-ft-* class (${ft1} vs ${ft2})`);

    // Shared utility classes (.ohc-u-*) must be extracted & share exact class names across pages
    const utils1 = new Set(res1.html.match(/\bohc-u-[a-z0-9-]+-[a-z0-9]{5,6}\b/g) || []);
    const utils2 = new Set(res2.html.match(/\bohc-u-[a-z0-9-]+-[a-z0-9]{5,6}\b/g) || []);
    assert(utils1.size >= 3, `expected >= 3 shared utility classes on page1, got ${utils1.size}`);
    const sharedUtils = Array.from(utils1).filter(u => utils2.has(u));
    assert(sharedUtils.length >= 3, `expected >= 3 identical shared utilities across page1 and page2, got: ${sharedUtils.join(', ')}`);

    // Heavy transition utility must share exact class name even though page1 used 300ms and page2 used 0.3s
    const tr1 = Array.from(utils1).find(u => u.startsWith('ohc-u-tr-'));
    const tr2 = Array.from(utils2).find(u => u.startsWith('ohc-u-tr-'));
    assert(tr1 && tr1 === tr2, `equivalent 300ms vs 0.3s transition must share one utility class (${tr1} vs ${tr2})`);

    // 2. Dead-declaration pruning: ::before Modern Normalize reset & inert transition-timing-function
    const deadHtml = `<!doctype html><html><head><style>
      *, ::before, ::after { box-sizing: border-box; margin: 0; padding: 0; }
      .badge { position: relative; transition-timing-function: cubic-bezier(0.16, 1, 0.3, 1); color: #111; }
      .badge::before { content: ""; position: absolute; width: 4px; height: 4px; background: #000; }
    </style></head><body><div class="badge">Item</div></body></html>`;
    const resDead = await compileHtmlWithBrowser(browser, deadHtml, { scripts: 'none', hostReset: 'modern' });
    assertDialectClean(resDead.dialectHtml, 'shared-dedup-dead');
    assert(!resDead.css.includes('transition-timing-function'), 'inert transition-timing-function without duration must be pruned');
    assert(!/::before\{[^}]*(?:margin:0|padding:0|box-sizing:border-box)/.test(resDead.css), 'redundant ::before Modern Normalize resets must be pruned');

    // Full 79-prop computed-style parity + reverse-order cascade independence on all pages
    await assertFullComputedParity(browser, page1, res1.compiledHtml, [1440, 900, 390], 'shared-dedup-p1');
    await assertFullComputedParity(browser, page2, res2.compiledHtml, [1440, 900, 390], 'shared-dedup-p2');
    await assertFullComputedParity(browser, deadHtml, resDead.compiledHtml, [1440, 390], 'shared-dedup-dead');

    console.log('PASS 15-shared-dedup');
  } finally {
    await browser.close();
  }
}

run().catch((err) => { console.error(err); process.exit(1); });
