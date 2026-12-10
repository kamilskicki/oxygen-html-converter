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
    // 1. Combined Oxygen round-trip fixture covering C.1..C.7
    const html = `<!doctype html><html><head><style>
      body { margin: 0; font-family: 'Inter'; color: rgb(20, 20, 20); }
      * {
        --gap-nested: 2rem;
        --tw-blur: ;
        --tw-grayscale: ;
        --tw-scale-x: 1;
        --tw-scale-y: 1;
        --tw-space-y-reverse: 0;
        --tw-ring-inset: ;
        --tw-ring-offset-width: 0px;
        --tw-ring-offset-color: #fff;
        --tw-ring-color: rgb(59 130 246 / 0.5);
        --tw-ring-offset-shadow: 0 0 #0000;
        --tw-ring-shadow: 0 0 #0000;
        --tw-shadow: 0 0 #0000;
      }
      .heading { font-family: 'Playfair Display', Georgia, serif; }
      .sys { font-family: ui-sans-serif, system-ui, sans-serif; }
      .img-card:hover .img-target { --tw-scale-x: 1.05; --tw-scale-y: 1.05; }
      .img-target { transform: translate(0, 0) rotate(0) scaleX(var(--tw-scale-x)) scaleY(var(--tw-scale-y)); }
      .blur-box { filter: var(--tw-blur) var(--tw-grayscale); }
      .blur-box:hover { --tw-blur: blur(4px); }
      .spaced { margin-top: calc(2rem * calc(1 - var(--tw-space-y-reverse))); margin-bottom: calc(2rem * var(--tw-space-y-reverse)); }
      .nested-c { width: calc(100% - calc(var(--gap-nested) + 10px)); }
      .poly-btn { clip-path: polygon(0px 0px, calc(100% - 12px) 0px, 100% 100%, 0px calc(100% - 12px)); }
      .svg-bg { background-image: url("data:image/svg+xml,%3csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 20 20'%3e%3cpath d='M6 8l4 4 4-4'/%3e%3c/svg%3e"); }
      .mob-toggle { display: none; flex-direction: column; justify-content: space-around; gap: 5px; }
      .flex-row { display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: flex-end; gap: 12px; }
      @media (max-width: 767px) {
        .mob-toggle { display: flex; }
        .flex-row { flex-direction: column; }
      }
      .bullet-li::before { content: "◇ "; color: rgb(180, 30, 30); }
      .play-btn { display: flex; align-items: center; gap: 10px; background: transparent; border: 0; padding: 0; }
      .play-badge { padding: 8px; background: #eee; border-radius: 9999px; }
      .border-btn { background: transparent; border-style: solid; border-color: rgb(26, 26, 26); padding: 8px 16px; }
      .border-btn:hover { border-color: rgb(212, 25, 32); }
      .form-flex { display: flex; gap: 8px; }
      .form-input { flex: 1 1 0%; padding: 6px; border: 1px solid #999; }
      .form-input:focus {
        --tw-ring-color: #2563eb;
        --tw-ring-inset: var(--tw-empty,/*!*/ /*!*/);
        --tw-ring-offset-shadow: var(--tw-ring-inset) 0 0 0 var(--tw-ring-offset-width) var(--tw-ring-offset-color);
        --tw-ring-shadow: var(--tw-ring-inset) 0 0 0 calc(1px + var(--tw-ring-offset-width)) var(--tw-ring-color);
        box-shadow: var(--tw-ring-offset-shadow), var(--tw-ring-shadow), var(--tw-shadow);
      }
      .radio-peer:checked ~ .radio-card { background-color: rgb(250, 230, 230); border-color: rgb(180, 20, 20); }
      .radio-card { border: 1px solid rgb(100, 100, 100); padding: 8px; }
    </style></head><body>
      <h1 id="h" class="heading">Serif Heading</h1>
      <p id="s" class="sys">System Stack</p>
      <div class="img-card"><div id="it" class="img-target">Scale target</div></div>
      <div id="bb" class="blur-box">Blur target</div>
      <div id="sp" class="spaced">Spaced</div>
      <div id="nc" class="nested-c">Nested calc</div>
      <div id="pb" class="poly-btn">Polygon sibling calc</div>
      <div id="sb" class="svg-bg">SVG data url bg</div>
      <div id="mt" class="mob-toggle"><span>1</span><span>2</span></div>
      <div id="fr" class="flex-row"><span>A</span><span>B</span></div>
      <ul><li id="li1" class="bullet-li">Bare bullet item</li></ul>
      <button id="play" type="button" class="play-btn"><span class="play-badge"><svg viewBox="0 0 24 24" width="14" height="14"><path d="M5 5l14 7-14 7z"></path></svg></span> Watch Film</button>
      <button id="bbtn" type="button" class="border-btn">Border Button</button>
      <div id="ff" class="form-flex"><input id="fi" type="email" class="form-input"><button type="button">Go</button></div>
      <label><input id="rp" type="radio" class="radio-peer" checked><div id="rc" class="radio-card">Selected</div></label>
    </body></html>`;

    const res = await compileHtmlWithBrowser(browser, html, { scripts: 'none', hostReset: 'modern' });
    assertDialectClean(res.dialectHtml, 'oxygen-roundtrip');

    // C.1: zero --tw-* vars and zero empty custom properties in CSS or leftover
    assert(!res.css.includes('--tw-'), 'C.1: dialect CSS must have zero --tw-* variables');
    assert(!res.leftoverCss.includes('--tw-'), 'C.1: leftover CSS must have zero --tw-* variables');
    assert(!/--[a-zA-Z0-9_-]+\s*:\s*(?:;|})/.test(res.css), 'C.1: must not emit empty custom properties');
    assert(/:hover\{[^}]*filter:blur\(4px\)/.test(res.css), 'C.1: :hover blur must resolve to concrete filter:blur(4px)');
    assert(/:hover[^{]*\{[^}]*transform:scaleX\(1\.05\)\s+scaleY\(1\.05\)/.test(res.css), 'C.1: ctx hover scale must resolve to concrete transform');
    assert(/:focus\{[^}]*box-shadow:/.test(res.css), 'C.1: :focus ring must resolve to concrete box-shadow');

    // C.2: nested calc flattened/folded; sibling calc stays native; svg data URI routed to leftover
    assert(!res.css.includes('calc(2rem'), 'C.2: calc(2rem * calc(1 - 0)) must fold to literal 2rem');
    assert(res.css.includes('margin-top:2rem'), 'C.2: folded margin-top:2rem expected');
    assert(res.css.includes('calc(100% - (2rem + 10px))'), 'C.2: nested calc(100% - calc(...)) must flatten to calc(100% - (...))');
    assert(res.css.includes('clip-path:polygon('), 'C.2: sibling calc() in polygon() must stay native in dialect CSS');
    assert(!res.css.includes('data:image/svg+xml'), 'C.2: non-base64 svg data URI with spaces/quotes must route to leftoverCss');
    assert(res.leftoverCss.includes('data:image/svg+xml'), 'C.2: svg data URI must be preserved in leftoverCss');

    // C.3: ALL concrete font-family declarations wrapped in --ohc-font-* tokens (CSS-wide/generic keywords like revert/serif stay unquoted)
    assert(!/font-family:(?!var\(--ohc-font-|(?:inherit|initial|unset|revert|revert-layer|serif|sans-serif|monospace)\b)/.test(res.css), 'C.3: all concrete font-family declarations must use var(--ohc-font-*)');
    assert(/--ohc-font-inter-[a-z0-9]+:['"]?Inter['"]?/.test(res.css), 'C.3: Inter token value preserved on root');
    assert(res.css.includes('Georgia'), 'C.3: full Playfair Display + Georgia stack preserved on root');
    assert(res.css.includes('system-ui'), 'C.3: full ui-sans-serif + system-ui stack preserved on root');

    // C.4: flex/grid on display:none routed cleanly; flex-wrap re-emitted at breakpoint; flex-start/end routed to leftover
    assert(res.leftoverCss.includes('flex-direction:column'), 'C.4: flex-direction on display:none element routed to leftoverCss');
    assert(/@media \(max-width: 767px\)\{[^}]*flex-direction:column;flex-wrap:wrap/.test(res.css), 'C.4: flex-wrap:wrap re-emitted alongside breakpoint flex-direction:column');
    assert(!/align-items:flex-start/.test(res.css), 'C.4: align-items:flex-start must route to leftoverCss');
    assert(res.leftoverCss.includes('align-items:flex-start'), 'C.4: align-items:flex-start preserved in leftoverCss');
    assert(res.leftoverCss.includes('justify-content:flex-end'), 'C.4: justify-content:flex-end preserved in leftoverCss');

    // C.5: surgical <span> text wrapping in dialect HTML
    assert(/<li[^>]*id="li1"[^>]*><span>Bare bullet item<\/span><\/li>/.test(res.html) ||
           /<li[^>]*class="[^"]+" id="li1"><span>Bare bullet item<\/span><\/li>/.test(res.html),
           'C.5: <li> with inline ::before must wrap bare text in <span> in dialect HTML');
    assert(/<button[^>]*id="play"[^>]*>[\s\S]*<\/span><span>Watch Film<\/span><\/button>/.test(res.html),
           'C.5: flex <button> with element + text must wrap bare text in <span> in dialect HTML');

    // C.7: complete border triples on button & hover, flex input wrapper contents, sibling radio :has()
    assert(/border:2px solid/.test(res.css), 'C.7: button border-style+color without explicit width must keep UA 2px width');
    assert(/:hover\{[^}]*border:2px solid rgb\(212, 25, 32\)/.test(res.css), 'C.7: :hover border-color must complete width+style to border shorthand');
    assert(res.leftoverCss.includes('>div:has(> .ohc-'), 'C.7: flex container with <input> must emit >div:has(> .ohc-...){display:contents}');
    assert(res.leftoverCss.includes(':is(.ohc-') && res.leftoverCss.includes('div:has(> .ohc-'), 'C.7: radio :checked ~ sibling must emit :is(..., div:has(> ...)) in leftoverCss');
    assert(!res.leftoverCss.includes('.oxy-'), 'C.7: leftoverCss must never reference unprefixed .oxy-* classes');

    // Verify full 79-longhand hermetic render parity across 1440 and 600px
    await assertRenderParity(browser, html, res.compiledHtml, [1440, 600], [
      { key: 'h', selector: '#h', props: ['font-family'] },
      { key: 's', selector: '#s', props: ['font-family'] },
      { key: 'sp', selector: '#sp', props: ['margin-top', 'margin-bottom'] },
      { key: 'nc', selector: '#nc', props: ['width'] },
      { key: 'mt', selector: '#mt', props: ['display', 'flex-direction', 'justify-content'] },
      { key: 'fr', selector: '#fr', props: ['display', 'flex-direction', 'flex-wrap', 'align-items', 'justify-content'] },
      { key: 'bbtn', selector: '#bbtn', props: ['border-top-width', 'border-top-style', 'border-top-color'] },
      { key: 'rc', selector: '#rc', props: ['background-color', 'border-top-color'] }
    ], 'oxygen-roundtrip');

    // 2. C.8: Unreset UA body margin preserved as padding (both collapsed-h1 and non-collapsed-div shapes)
    const unresetH1 = `<!doctype html><html><head><meta charset="utf-8"></head><body><section><h1 id="u1">Headline</h1></section></body></html>`;
    const resU1 = await compileHtmlWithBrowser(browser, unresetH1, { scripts: 'none', hostReset: 'modern' });
    await assertRenderParity(browser, unresetH1, resU1.compiledHtml, [1440, 390], [
      { key: 'u1', selector: '#u1', props: ['width'], rect: true }
    ], 'oxygen-roundtrip-unreset-h1');

    const unresetBtn = `<!doctype html><html><head><meta charset="utf-8"></head><body><button id="u2">Click</button></body></html>`;
    const resU2 = await compileHtmlWithBrowser(browser, unresetBtn, { scripts: 'none', hostReset: 'modern' });
    await assertRenderParity(browser, unresetBtn, resU2.compiledHtml, [1440, 390], [
      { key: 'u2', selector: '#u2', props: ['width', 'height'], rect: true }
    ], 'oxygen-roundtrip-unreset-btn');

    // 3. C7 LOW-2: adjacent inline spans inside non-TEXT_TAGS containers (div) wrap in a single bare <span>
    // instead of injecting U+2060 Word Joiner into content; TEXT_TAGS (<p>) stay unwrapped; CJK and search intact.
    const adjacentSpansHtml = `<!doctype html><html><head><meta charset="utf-8"><style>
      body { margin: 0; font-family: sans-serif; }
      .logo { font-size: 28px; font-weight: 700; letter-spacing: 0.08em; }
      .k-blue { color: rgb(20, 80, 220); }
      .k-red { color: rgb(220, 30, 30); }
      .cjk-box { width: 140px; font-size: 16px; line-height: 1.5; }
    </style></head><body>
      <div id="logo" class="logo"><span class="k-blue">KA</span><span class="k-red">MIL</span></div>
      <div id="cjk-div" class="cjk-box" lang="ja"><span class="k-blue">日本語の</span><span class="k-red">テキストが</span><span>長く続きます</span></div>
      <p id="cjk-p" class="cjk-box" lang="ja"><span class="k-blue">日本語の</span><span class="k-red">テキストが</span><span>長く続きます</span></p>
    </body></html>`;
    const resAdj = await compileHtmlWithBrowser(browser, adjacentSpansHtml, { scripts: 'none', hostReset: 'modern' });
    assertDialectClean(resAdj.dialectHtml, 'adjacent-inline-spans');
    assert(!resAdj.html.includes('&#8288;') && !resAdj.html.includes('\u2060'), 'LOW-2: must never insert U+2060 Word Joiner into HTML');
    assert(!resAdj.compiledHtml.includes('&#8288;') && !resAdj.compiledHtml.includes('\u2060'), 'LOW-2: compiledHtml must contain zero U+2060 characters');
    assert(/<div[^>]*id="logo"[^>]*><span><span[^>]*>KA<\/span><span[^>]*>MIL<\/span><\/span><\/div>/.test(resAdj.html),
      'LOW-2: div with directly adjacent spans must wrap the inline run in a single bare <span>');
    assert(/<p[^>]*id="cjk-p"[^>]*><span[^>]*>日本語の<\/span><span[^>]*>テキストが<\/span><span>長く続きます<\/span><\/p>/.test(resAdj.html),
      'LOW-2: <p> (already an Oxygen TEXT_TAG) must not add a redundant bare <span> wrapper');

    // Verify clean textContent (no hidden codepoints) and window.find across span boundaries
    const pageCheck = await browser.newPage();
    try {
      await pageCheck.setContent(resAdj.compiledHtml, { waitUntil: 'load' });
      const textStats = await pageCheck.evaluate(() => {
        const logoText = document.querySelector('#logo').textContent;
        const cjkDivText = document.querySelector('#cjk-div').textContent;
        const foundLogo = typeof window.find === 'function' ? window.find('KAMIL') : true;
        const sel = window.getSelection();
        if (sel) sel.removeAllRanges();
        const foundCjk = typeof window.find === 'function' ? window.find('テキストが長く') : true;
        return { logoText, cjkDivText, foundLogo, foundCjk };
      });
      assert.strictEqual(textStats.logoText, 'KAMIL', 'LOW-2: logo textContent must be exact 5-char KAMIL');
      assert.strictEqual(textStats.cjkDivText, '日本語のテキストが長く続きます', 'LOW-2: CJK textContent must have zero injected characters');
      assert.strictEqual(textStats.foundLogo, true, 'LOW-2: window.find("KAMIL") must succeed');
      assert.strictEqual(textStats.foundCjk, true, 'LOW-2: window.find across CJK span boundary must succeed');
    } finally {
      await pageCheck.close();
    }

    await assertRenderParity(browser, adjacentSpansHtml, resAdj.compiledHtml, [1440, 390], [
      { key: 'logo', selector: '#logo', props: ['width', 'height'], rect: true },
      { key: 'cjk-div', selector: '#cjk-div', props: ['width', 'height'], rect: true },
      { key: 'cjk-p', selector: '#cjk-p', props: ['width', 'height'], rect: true }
    ], 'oxygen-roundtrip-adjacent-inline-spans');

    console.log('PASS 11-oxygen-roundtrip');
  } finally {
    await browser.close();
  }
}

run().catch((err) => { console.error(err); process.exit(1); });
