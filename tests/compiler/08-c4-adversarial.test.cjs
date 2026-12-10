'use strict';

const assert = require('assert');
const {
  launchBrowser,
  compileHtmlWithBrowser,
  assertFullComputedParity,
  assertDialectClean,
  reverseDialectOrder
} = require('./helper.cjs');

async function run() {
  const browser = await launchBrowser();
  try {
    // 1. C4 B2 / C2 rule: inexact breakpoints mixed with band rules, narrow ranges, >1920, and @container
    const mediaHtml = `<!doctype html><html><head><style>
      body { margin: 0; }
      .a { font-size: 10px; color: rgb(10, 10, 10); }
      @media (min-width: 640px) { .sm { font-size: 20px; } }
      @media (min-width: 768px) { .md { font-size: 30px; } }

      @media (min-width: 640px) { .sm-flex { display: flex; } }
      @media (min-width: 768px) { .md-grid { display: grid; } }

      .p { padding: 4px; }
      @media (min-width: 1024px) { .lg { padding: 12px; } }
      @media (min-width: 1280px) { .xl { padding: 24px; } }

      .spec { color: rgb(0, 0, 0); }
      @media (max-width: 767px) { .spec.spec { color: rgb(0, 0, 255); } }
      @media (min-width: 640px) { .spec { color: rgb(255, 0, 0); } }

      @media (min-width: 600px) and (max-width: 650px) { .narrow { color: rgb(220, 20, 60); } }
      @media (min-width: 2000px) { .wide { color: rgb(0, 140, 80); } }

      .cq-wrap { container-type: inline-size; width: 500px; }
      .cq-child { color: rgb(30, 30, 30); }
      @container (min-width: 400px) { .cq-child { color: rgb(180, 40, 200); } }
    </style></head><body>
      <p id="sm-md" class="a sm md">sm text-lg md text-xl</p>
      <div id="flx-grd" class="sm-flex md-grid"><span>A</span><span>B</span></div>
      <div id="lg-xl" class="p lg xl">lg + xl</div>
      <p id="spec" class="spec">Spec vs verbatim</p>
      <p id="narrow" class="narrow">600..650 range</p>
      <p id="wide" class="wide">min-width 2000</p>
      <div class="cq-wrap"><p id="cq" class="cq-child">Container query</p></div>
    </body></html>`;

    const resMedia = await compileHtmlWithBrowser(browser, mediaHtml, { scripts: 'none' });
    assertDialectClean(resMedia.dialectHtml, 'c4-b2-media');
    assert(resMedia.leftoverCss.includes('@container (min-width: 400px)'), '@container must be preserved in leftoverCss');
    assert(resMedia.leftoverCss.includes('2000px'), 'min-width:2000px must not be dropped silently');
    assert(resMedia.leftoverCss.includes('650px'), 'narrow in-band range must not be dropped silently');
    // C2 rule: font-size for #sm-md must NOT be emitted in native dialect CSS when sm: moved font-size to leftover
    assert(!resMedia.css.includes('font-size:30px'), 'C2 rule: inexact property must not emit native band rules');

    await assertFullComputedParity(
      browser,
      mediaHtml,
      resMedia.compiledHtml,
      [2200, 1440, 1200, 1000, 700, 620, 500, 390],
      'c4-b2-media'
    );

    // 2. C4 H1 & M1: Simultaneous state order (hover + active + focus), !important state, id:hover vs ctx, nested ctx ancestors
    const stateHtml = `<!doctype html><html><head><style>
      body { margin: 0; }
      .b { color: rgb(0, 0, 0); background-color: rgb(240, 240, 240); padding: 8px 16px; }
      .b:hover { color: rgb(0, 0, 255); background-color: rgb(200, 220, 255); }
      .b:focus { color: rgb(255, 0, 0); background-color: rgb(255, 220, 220); }
      .b:active { color: rgb(0, 128, 0); background-color: rgb(200, 255, 200); }
      .card { padding: 30px; }
      .card.inner { padding: 0; }
      .card:hover .title { color: rgb(0, 0, 200); }
      #t:hover { color: rgb(220, 20, 20); }
    </style></head><body>
      <button id="b" class="b">States</button>
      <div id="outer" class="card">
        <div id="inner" class="card inner">
          <p id="t" class="title">Title</p>
        </div>
      </div>
    </body></html>`;

    const resState = await compileHtmlWithBrowser(browser, stateHtml, { scripts: 'none' });
    assertDialectClean(resState.dialectHtml, 'c4-h1-m1-states');
    await assertFullComputedParity(browser, stateHtml, resState.compiledHtml, [1440], 'c4-h1-m1-static');

    // Verify interactive simultaneous states under BOTH normal and Oxygen-regrouped CSS
    for (const [tag, htmlDoc] of [['normal', resState.compiledHtml], ['reversed', reverseDialectOrder(resState.compiledHtml)]]) {
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, javaScriptEnabled: false });
      try {
        const page = await ctx.newPage();
        await page.setContent(htmlDoc, { waitUntil: 'load' });

        // Hover + Focus on #b -> source has :focus after :hover -> red!
        await page.focus('#b');
        await page.hover('#b');
        const hfColor = await page.evaluate(() => getComputedStyle(document.getElementById('b')).color);
        assert.strictEqual(hfColor, 'rgb(255, 0, 0)', `[${tag}] hover+focus must match source (:focus wins)`);

        // Hover + Focus + Active (mouse down on #b) -> source has :active last -> green!
        const box = await page.locator('#b').boundingBox();
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await page.mouse.down();
        const hfaColor = await page.evaluate(() => getComputedStyle(document.getElementById('b')).color);
        await page.mouse.up();
        assert.strictEqual(hfaColor, 'rgb(0, 128, 0)', `[${tag}] hover+focus+active must match source (:active wins)`);

        // Hover outer .card padding only -> nested ancestor ctx must still match #t -> blue!
        await page.hover('#outer', { position: { x: 5, y: 5 } });
        const outerHoverColor = await page.evaluate(() => getComputedStyle(document.getElementById('t')).color);
        assert.strictEqual(outerHoverColor, 'rgb(0, 0, 200)', `[${tag}] hovering outer .card must trigger nested ctx rule`);

        // Hover #t directly -> #t:hover (1,1,0) must beat .card:hover .title (0,3,0) -> red!
        await page.hover('#t');
        const selfHoverColor = await page.evaluate(() => getComputedStyle(document.getElementById('t')).color);
        assert.strictEqual(selfHoverColor, 'rgb(220, 20, 20)', `[${tag}] #t:hover must beat .card:hover .title`);
      } finally {
        await ctx.close();
      }
    }

    // 3. C4 H3: html { font-size: 62.5% } rem rewriting + report
    const remHtml = `<!doctype html><html><head><style>
      html { font-size: 62.5%; }
      body { margin: 0; font-size: 1.6rem; }
      .t { font-size: 2rem; padding: 1rem 2rem; border-radius: 0.5rem; }
    </style></head><body>
      <p id="t" class="t">Scaled rem</p>
    </body></html>`;

    const resRem = await compileHtmlWithBrowser(browser, remHtml, { scripts: 'none' });
    assertDialectClean(resRem.dialectHtml, 'c4-h3-rem');
    assert(resRem.report.remBase && resRem.report.remBase.sourcePx === 10, 'report must record remBase 10px');
    await assertFullComputedParity(browser, remHtml, resRem.compiledHtml, [1440], 'c4-h3-rem');

    // 4. C4 H4: body { overflow-x: hidden } converted to overflow-x: clip so position: sticky works when scrolled
    const stickyHtml = `<!doctype html><html><head><style>
      body { overflow-x: hidden; margin: 0; }
      .h { position: sticky; top: 0; height: 50px; background: rgb(200, 30, 30); }
      .s { height: 2400px; }
    </style></head><body>
      <header id="h" class="h">Sticky Header</header>
      <div class="s">Spacer</div>
    </body></html>`;

    const resSticky = await compileHtmlWithBrowser(browser, stickyHtml, { scripts: 'none' });
    assertDialectClean(resSticky.dialectHtml, 'c4-h4-sticky');
    assert(resSticky.css.includes('overflow-x:clip'), 'root wrapper must use overflow-x:clip');
    assert(resSticky.report.rootOverflowClipConverted === true, 'report must record overflow-x:clip conversion');

    const sCtx = await browser.newContext({ viewport: { width: 1440, height: 800 }, javaScriptEnabled: false });
    try {
      const page = await sCtx.newPage();
      await page.setContent(resSticky.compiledHtml, { waitUntil: 'load' });
      await page.evaluate(() => window.scrollTo(0, 1000));
      const stickyTop = await page.evaluate(() => Math.round(document.getElementById('h').getBoundingClientRect().top));
      assert.strictEqual(stickyTop, 0, 'sticky header must stay pinned at top=0 after scrolling 1000px');
    } finally {
      await sCtx.close();
    }

    // 5. C4 H5: SVG & HTML security sanitization
    const xssHtml = `<!doctype html><html><body>
      <svg width="100" height="40">
        <defs><g id="ok-icon"><circle cx="10" cy="10" r="8"/></g></defs>
        <use href="#ok-icon"/>
        <use href="https://evil.example/sprite.svg#x"/>
        <use xlink:href="javascript:alert(1)"/>
        <a href="#">
          <animate attributeName="href" values="javascript:alert(1)"/>
          <set attributeName="xlink:href" to="javascript:alert(2)"/>
          <animateTransform attributeName="onbegin" to="alert(3)"/>
          <animateMotion values="javascript:alert(4)"/>
          <text y="20">Safe text</text>
        </a>
        <script>alert(5)</script>
        <foreignObject width="20" height="20"><iframe srcdoc="&lt;script&gt;alert(6)&lt;/script&gt;"></iframe></foreignObject>
      </svg>
      <iframe src="https://evil.example" srcdoc="<script>alert(7)</script>"></iframe>
    </body></html>`;

    const resXss = await compileHtmlWithBrowser(browser, xssHtml, { scripts: 'none' });
    assertDialectClean(resXss.dialectHtml, 'c4-h5-xss');
    assert(!/foreignObject/i.test(resXss.html), 'must remove <foreignObject>');
    assert(!/<iframe/i.test(resXss.html), 'must remove <iframe>');
    assert(!/srcdoc/i.test(resXss.html), 'must remove srcdoc');
    assert(!/<script/i.test(resXss.html), 'must remove <script> inside SVG too');
    assert(!/<animate/i.test(resXss.html), 'must remove unsafe SVG animate/animateTransform/animateMotion');
    assert(!/<set\b/i.test(resXss.html), 'must remove unsafe SVG <set>');
    assert(!/evil\.example/i.test(resXss.html), 'must remove external <use>');
    assert(!/javascript:/i.test(resXss.html), 'must remove javascript: URLs');
    assert(resXss.html.includes('href="#ok-icon"'), 'local fragment <use href="#ok-icon"> should remain');

    // 6. C4 M2: --scripts=all virtual-clock final-state capture (IO + rAF counter + setInterval loader)
    const scriptHtml = `<!doctype html><html><head><style>
      body { margin: 0; }
      .loader { opacity: 1; }
      .loader.done { opacity: 0; display: none; }
      .reveal { opacity: 0; }
      .reveal.visible { opacity: 1; }
    </style></head><body>
      <div id="loader" class="loader">0%</div>
      <div id="stat" class="reveal" data-target="420">0</div>
      <script>
        var p = 0;
        var iv = setInterval(function () {
          p += 10;
          if (p >= 100) {
            clearInterval(iv);
            setTimeout(function () { document.getElementById('loader').classList.add('done'); }, 200);
          }
          document.getElementById('loader').textContent = p + '%';
        }, 50);

        var obs = new IntersectionObserver(function (entries) {
          entries.forEach(function (e) {
            if (!e.isIntersecting) return;
            e.target.classList.add('visible');
            var start = performance.now();
            var dur = 2000;
            function tick(now) {
              var prog = Math.min((now - start) / dur, 1);
              e.target.textContent = Math.floor(420 * prog) + '+';
              if (prog < 1) requestAnimationFrame(tick);
            }
            requestAnimationFrame(tick);
          });
        });
        obs.observe(document.getElementById('stat'));
      </script>
    </body></html>`;

    const resScriptAll = await compileHtmlWithBrowser(browser, scriptHtml, { scripts: 'all', offline: true });
    assertDialectClean(resScriptAll.dialectHtml, 'c4-m2-scripts-all');
    assert(resScriptAll.html.includes('>420+<'), 'virtual clock must drive rAF counter to final value 420+');
    assert(resScriptAll.report.scripts.finalStateCapture.steps > 0, 'must report virtual-clock steps');

    console.log('PASS 08-c4-adversarial');
  } finally {
    await browser.close();
  }
}

run().catch((err) => { console.error(err); process.exit(1); });
