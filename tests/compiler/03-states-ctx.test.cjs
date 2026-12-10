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
    const stateHtml = `<!doctype html><html><head><style>
      body { margin: 0; }
      *, ::before, ::after { box-sizing: border-box; }
      .btn { background-color: rgb(20, 40, 80); color: rgb(255, 255, 255); padding: 10px 20px; }
      .btn:hover { background-color: rgb(40, 80, 160); }
      .btn:focus-visible { outline: 2px solid rgb(255, 165, 0); }
      .locked { color: rgb(10, 10, 10) !important; }
      .locked:hover { color: rgb(255, 0, 0); }
      .badge::before { content: "NEW "; color: rgb(200, 0, 0); font-weight: 700; }
      .card { padding: 12px; }
      .card .img { opacity: 0.8; }
      .card:hover .img { opacity: 1; transform: scale(1.05); }
      .plain { padding: 12px; }
      .plain .img { opacity: 0.8; }
      .group:hover .group-child { color: rgb(0, 150, 0); }
      .peer:checked ~ .peer-target { background-color: rgb(0, 120, 200); color: rgb(255, 255, 255); }
    </style></head><body>
      <button id="b1" class="btn">Click</button>
      <button id="b2" class="locked">Locked</button>
      <div id="badge" class="badge">Item</div>
      <div id="c1" class="card"><div id="img1" class="img">Card1</div></div>
      <div id="c2" class="card"><div id="img2" class="img">Card2</div></div>
      <div id="p1" class="plain"><div id="img3" class="img">Plain</div></div>
      <div id="grp" class="group"><span id="gc" class="group-child">Group child</span></div>
      <div>
        <input id="chk" type="checkbox" class="peer" checked>
        <span id="pt" class="peer-target">Checked peer</span>
      </div>
    </body></html>`;

    const res = await compileHtmlWithBrowser(browser, stateHtml, { scripts: 'none' });
    assertDialectClean(res.dialectHtml, 'states-ctx');

    // Useless ::before on elements without content must be pruned; real ::before kept
    assert(res.css.includes('::before{'), 'badge ::before should be emitted');
    const beforeMatches = res.css.match(/::before\{/g) || [];
    assert.strictEqual(beforeMatches.length, 1, 'only badge should have ::before rule, not universal elements');

    // Base !important on .locked should drop outranked :hover color
    assert(!res.css.includes('rgb(255, 0, 0)'), 'outranked :hover on .locked should be dropped');

    // Render parity for ::before and :checked ~ sibling
    await assertRenderParity(browser, stateHtml, res.compiledHtml, [1440], [
      { key: 'badge-before', selector: '#badge', pseudo: '::before', props: ['content', 'color', 'font-weight'] },
      { key: 'peer-target', selector: '#pt', props: ['background-color', 'color'] }
    ], 'states-static');

    // Interactive hover check in Chromium: verify card1 & card2 share class, plain does NOT, and hover works!
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, javaScriptEnabled: false });
    try {
      const page = await ctx.newPage();
      await page.setContent(res.compiledHtml, { waitUntil: 'load' });

      const classes = await page.evaluate(() => ({
        c1: document.getElementById('c1').className,
        c2: document.getElementById('c2').className,
        p1: document.getElementById('p1').className,
        img1: document.getElementById('img1').className,
        img2: document.getElementById('img2').className,
        img3: document.getElementById('img3').className,
        grp: document.getElementById('grp').className
      }));

      assert.strictEqual(classes.c1, classes.c2, 'identical ctx ancestors should share one class');
      assert.notStrictEqual(classes.c1, classes.p1, 'plain div must NOT share class with ctx ancestor card');
      assert.strictEqual(classes.img1, classes.img2, 'identical ctx subjects should share one class');
      assert.notStrictEqual(classes.img1, classes.img3, 'plain img must NOT share class with ctx subject');
      assert(classes.grp.length > 0, 'unstyled group ancestor must still get a class for ctx rule');

      // Hover #b1 -> background changes
      await page.hover('#b1');
      const b1Bg = await page.evaluate(() => getComputedStyle(document.getElementById('b1')).backgroundColor);
      assert.strictEqual(b1Bg, 'rgb(40, 80, 160)', 'button :hover should apply');

      // Hover #c1 -> #img1 opacity becomes 1
      await page.hover('#c1');
      const img1Op = await page.evaluate(() => getComputedStyle(document.getElementById('img1')).opacity);
      assert.strictEqual(img1Op, '1', '.card:hover .img should apply on hover');

      // Hover #p1 -> #img3 opacity stays 0.8
      await page.hover('#p1');
      const img3Op = await page.evaluate(() => getComputedStyle(document.getElementById('img3')).opacity);
      assert.strictEqual(img3Op, '0.8', 'hovering plain div must NOT affect #img3');

      // Hover #grp -> #gc color becomes rgb(0, 150, 0)
      await page.hover('#grp');
      const gcColor = await page.evaluate(() => getComputedStyle(document.getElementById('gc')).color);
      assert.strictEqual(gcColor, 'rgb(0, 150, 0)', '.group:hover .group-child should apply');
    } finally {
      await ctx.close();
    }

    console.log('PASS 03-states-ctx');
  } finally {
    await browser.close();
  }
}

run().catch((err) => { console.error(err); process.exit(1); });
