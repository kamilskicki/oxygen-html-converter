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
    // Test all output quality passes (a-f) together under full 79-prop computed-style gate + reverse-order regrouping:
    // (a) --tw-* substitution & no-op shadow/transform/zero-border dropping
    // (b) inherited-value elision (color, font-family, font-weight, direction) without breaking h1-h6 / a / button
    // (c) token extraction (font stacks, colors 3+, spacing 3+, radii 3+) onto root class using source var names
    // (d) shorthand folding (padding, margin, border, border-radius, inset, gap, overflow)
    // (e) semantic & landmark-role naming without random hashes or generic box-*
    // (f) conservative component + modifier split (3+ signatures sharing >=70% declarations, disjoint property families)
    const html = `<!doctype html><html><head><style>
      :root {
        --primary: rgb(185, 28, 28);
        --surface: rgb(248, 250, 252);
        --tw-text-opacity: 1;
        --tw-bg-opacity: 1;
        --tw-shadow: 0 0 #0000;
        --tw-ring-shadow: 0 0 #0000;
        --tw-ring-offset-shadow: 0 0 #0000;
        --tw-translate-x: 0;
        --tw-translate-y: 0;
        --tw-rotate: 0;
        --tw-scale-x: 1;
        --tw-scale-y: 1;
      }
      *, ::before, ::after { box-sizing: border-box; margin: 0; padding: 0; border: 0 solid rgb(229, 231, 235); }
      body { font-family: "Inter", system-ui, sans-serif; color: rgb(17, 24, 39); line-height: 1.5; background-color: var(--surface); }
      .text-primary { color: rgb(185 28 28 / var(--tw-text-opacity, 1)); }
      .bg-primary { background-color: rgb(185 28 28 / var(--tw-bg-opacity, 1)); }
      .empty-fx { box-shadow: var(--tw-ring-offset-shadow), var(--tw-ring-shadow), var(--tw-shadow); transform: translate(var(--tw-translate-x), var(--tw-translate-y)) rotate(var(--tw-rotate)) scaleX(var(--tw-scale-x)) scaleY(var(--tw-scale-y)); }
      .inh-noise { font-family: "Inter", system-ui, sans-serif; color: rgb(17, 24, 39); font-weight: 400; direction: ltr; }
      .sh-box { position: relative; top: 0; right: 0; bottom: 0; left: 0; padding: 16px; border: 1px solid var(--primary); border-radius: 12px; overflow: hidden; display: flex; gap: 16px; }
      .card-base { display: flex; flex-direction: column; gap: 16px; padding: 24px; border-radius: 12px; background-color: var(--surface); border: 1px solid var(--primary); box-shadow: 0 4px 12px rgba(0, 0, 0, 0.1); }
      .d1 { transition-delay: 0.1s; }
      .d2 { transition-delay: 0.2s; }
      .d3 { transition-delay: 0.3s; }
      .p-16 { padding: 16px; border-radius: 12px; color: var(--primary); }
      .p-16b { padding: 16px; border-radius: 12px; background-color: var(--primary); color: rgb(255, 255, 255); }
      .p-16c { padding: 16px; border-radius: 12px; border: 1px solid var(--primary); }
    </style></head><body>
      <header class="flex items-center justify-between p-16">
        <nav class="flex gap-4">
          <a href="#a" class="text-primary inh-noise">Nav A</a>
        </nav>
      </header>
      <section class="p-16b">
        <h1 class="inh-noise">Hero Heading</h1>
        <p class="inh-noise empty-fx">No-op shadow and identity transform cleaned</p>
        <div class="sh-box">Shorthands folded</div>
      </section>
      <main class="p-16c">
        <article class="card-base d1"><h3 class="text-primary">Card 1</h3></article>
        <article class="card-base d2"><h3 class="text-primary">Card 2</h3></article>
        <article class="card-base d3"><h3 class="text-primary">Card 3</h3></article>
      </main>
    </body></html>`;

    const res = await compileHtmlWithBrowser(browser, html, { scripts: 'none', hostReset: 'modern' });
    assertDialectClean(res.dialectHtml, 'output-quality');

    // (a) Zero --tw-* references remain
    assert(!res.css.includes('--tw-'), 'all static --tw-* references must be eliminated');
    assert(!res.css.includes('0 0 #0000'), 'empty shadow layers must be dropped');

    // (c) Tokens extracted on root class (never :root), including font stack (fixes C4 M3)
    assert(!res.css.includes(':root'), 'tokens must be page-scoped on root class, never :root');
    assert(/--ohc-font-/.test(res.css), 'multi-family font stack must be extracted into --ohc-font-* token');
    assert(/--ohc-color-/.test(res.css), 'repeated color (3+ rules) must be extracted into --ohc-color-* token');
    assert(/--ohc-space-/.test(res.css), 'repeated spacing (3+ rules) must be extracted into --ohc-space-* token');
    assert(/--ohc-radius-/.test(res.css), 'repeated radius (3+ rules) must be extracted into --ohc-radius-* token');

    // (d) Shorthand folding
    assert(res.css.includes('inset:0px') || res.css.includes('inset:0'), 'top/right/bottom/left must fold to inset');
    assert(res.css.includes('border:1px solid var(--ohc-color-'), '4 identical border sides must fold to single border shorthand');
    assert(res.css.includes('overflow:hidden'), 'equal overflow-x/y must fold to overflow');

    // (e) Collision-safe content-hashed semantic names (no generic box-*, no sequential -2/-3)
    assert(!/\bohc-box-/.test(res.html), 'must not emit generic ohc-box-* names');
    assert(/\bohc-card-base-[a-z0-9]{5,6}\b/.test(res.html), 'authored semantic class name must include deterministic content hash');
    const allClassMatches = Array.from(res.html.matchAll(/class="([^"]+)"/g))
      .flatMap(m => m[1].trim().split(/\s+/))
      .filter(Boolean);
    for (const cls of allClassMatches) {
      assert(/^ohc-[a-z0-9_-]+-[a-z0-9]{5,6}$/.test(cls), `every generated class must end with deterministic 5-6 char content hash, got: ${cls}`);
      assert(!/-[2-9]$/.test(cls), `must not use sequential numeric suffixes, got: ${cls}`);
    }

    // (f) Component + modifier split on the 3 card-base variants
    assert(res.report.optimizations && res.report.optimizations.componentSplits >= 1, '3 card-base variants must split into shared component + modifiers');
    assert(/class="ohc-card-base-[a-z0-9]{5,6} ohc-card-base--[a-z0-9-]+-[a-z0-9]{5,6}"/.test(res.html), 'split component elements must carry hashed shared class + hashed modifier class');

    // Cross-page collision safety: identical signature => identical class name; different signature with same semantic => different class name
    const pageA = `<!doctype html><html><head><style>
      .nav-link { color: rgb(10, 20, 30); font-weight: 600; padding: 8px 12px; }
      .hero-btn { background-color: rgb(200, 30, 30); color: rgb(255, 255, 255); padding: 12px 20px; }
    </style></head><body><a class="nav-link" href="#a">A</a><a class="hero-btn" href="#b">Go</a></body></html>`;
    const pageB = `<!doctype html><html><head><style>
      .nav-link { color: rgb(10, 20, 30); font-weight: 600; padding: 8px 12px; }
      .hero-btn { background-color: rgb(20, 90, 220); color: rgb(255, 255, 255); padding: 12px 20px; }
    </style></head><body><a class="nav-link" href="#a">B</a><a class="hero-btn" href="#b">Go</a></body></html>`;
    const resPageA = await compileHtmlWithBrowser(browser, pageA, { scripts: 'none', hostReset: 'modern' });
    const resPageB = await compileHtmlWithBrowser(browser, pageB, { scripts: 'none', hostReset: 'modern' });
    const navA = (resPageA.html.match(/ohc-nav-link-[a-z0-9]{5,6}/) || [])[0];
    const navB = (resPageB.html.match(/ohc-nav-link-[a-z0-9]{5,6}/) || [])[0];
    const btnA = (resPageA.html.match(/ohc-hero-btn-[a-z0-9]{5,6}/) || [])[0];
    const btnB = (resPageB.html.match(/ohc-hero-btn-[a-z0-9]{5,6}/) || [])[0];
    assert(navA && navA === navB, `identical .nav-link across pages must share class name (${navA} vs ${navB})`);
    assert(btnA && btnB && btnA !== btnB, `different .hero-btn styles across pages must get different hashed class names (${btnA} vs ${btnB})`);
    assert(resPageA.rootClass !== resPageB.rootClass, 'different pages must get different root class hashes');

    // Invariant check: 0 computed-style diffs across all 79 props + Oxygen reverse-order independence!
    await assertFullComputedParity(browser, html, res.compiledHtml, [1440, 900, 390], 'output-quality-modern');

    // Also verify under classic reset!
    const resClassic = await compileHtmlWithBrowser(browser, html, { scripts: 'none', hostReset: 'classic' });
    assertDialectClean(resClassic.dialectHtml, 'output-quality-classic');
    await assertFullComputedParity(browser, html, resClassic.compiledHtml, [1440, 390], 'output-quality-classic');

    console.log('PASS 09-output-quality');
  } finally {
    await browser.close();
  }
}

run().catch((err) => { console.error(err); process.exit(1); });
