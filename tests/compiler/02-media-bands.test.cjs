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
    // Mobile-first (Tailwind md: 768px, lg: 1024px) + desktop-first (max-width: 768px)
    // + inexact sm: (640px) & xl: (1280px) -> leftover + (hover: hover) + verbatim outranking
    const mediaHtml = `<!doctype html><html><head><style>
      body { margin: 0; }
      .nav { padding: 8px; }
      @media (min-width: 768px) {
        .nav { display: flex; gap: 16px; padding: 16px; }
      }
      @media (min-width: 1024px) {
        .nav { padding: 24px; }
      }
      .desk { font-size: 24px; }
      @media (max-width: 768px) {
        .desk { font-size: 14px; }
      }
      .inexact { color: rgb(10, 10, 10); }
      @media (min-width: 640px) {
        .inexact { color: rgb(20, 120, 20); }
      }
      @media (min-width: 1280px) {
        .inexact { color: rgb(20, 20, 220); }
      }
      #imp-box { color: rgb(180, 0, 180) !important; }
      @media (min-width: 640px) {
        .imp-cls { color: rgb(255, 255, 0); }
      }
      @media (hover: hover) {
        .hover-media { background-color: rgb(230, 240, 250); }
      }
      @media (prefers-reduced-motion: reduce) {
        .rm { opacity: 0.75; }
      }
    </style></head><body>
      <div id="nav" class="nav"><span>A</span><span>B</span></div>
      <p id="desk" class="desk">Desktop first 768</p>
      <p id="inex" class="inexact">Inexact sm and xl</p>
      <p id="imp-box" class="imp-cls">Important beats verbatim</p>
      <div id="hm" class="hover-media">Hover media</div>
      <div id="rm" class="rm">Reduced motion</div>
    </body></html>`;

    const res = await compileHtmlWithBrowser(browser, mediaHtml, { scripts: 'none' });
    assertDialectClean(res.dialectHtml, 'media-bands');

    // Check bands vs leftover classification
    assert(res.css.includes('@media (max-width: 767px)'), 'min-width:768px & max-width:768px should emit @media (max-width: 767px)');
    assert(res.css.includes('@media (max-width: 1023px)'), 'min-width:1024px should emit @media (max-width: 1023px)');
    assert(res.leftoverCss.includes('min-width: 640px'), 'sm: 640px should land in leftoverCss');
    assert(res.leftoverCss.includes('min-width: 1280px'), 'xl: 1280px should land in leftoverCss');
    assert(res.leftoverCss.includes('prefers-reduced-motion'), 'prefers-reduced-motion should land in leftoverCss');
    assert(res.report.synthesizedResets > 0, 'mobile-first display:flex should synthesize concrete reset (block) in <=767px');
    assert(res.report.breakpoints.snapped.some(s => s.media.includes('768px')), 'max-width:768px should be reported as snapped');

    // Verify render parity across primary widths (1440, 1100, 900, 600, 390)
    await assertRenderParity(browser, mediaHtml, res.compiledHtml, [1440, 1100, 900, 600, 390], [
      { key: 'nav', selector: '#nav', props: ['display', 'padding-top', 'column-gap'] },
      { key: 'desk', selector: '#desk', props: ['font-size'] },
      { key: 'inex', selector: '#inex', props: ['color'] },
      { key: 'imp', selector: '#imp-box', props: ['color'] },
      { key: 'hm', selector: '#hm', props: ['background-color'] }
    ], 'media-bands');

    // Strict breakpoints mode: max-width: 768px must go to leftover verbatim instead of snapping!
    const resStrict = await compileHtmlWithBrowser(browser, mediaHtml, { scripts: 'none', strictBreakpoints: true });
    assertDialectClean(resStrict.dialectHtml, 'media-bands-strict');
    assert(resStrict.leftoverCss.includes('max-width: 768px'), 'strict mode should keep max-width:768px in leftover');
    await assertRenderParity(browser, mediaHtml, resStrict.compiledHtml, [768, 767], [
      { key: 'desk', selector: '#desk', props: ['font-size'] }
    ], 'media-bands-strict-edge');

    console.log('PASS 02-media-bands');
  } finally {
    await browser.close();
  }
}

run().catch((err) => { console.error(err); process.exit(1); });
