'use strict';

const assert = require('assert');
const {
  launchBrowser,
  compileHtmlWithBrowser,
  loadHostResetCss,
  assertFullComputedParity,
  assertDialectClean
} = require('./helper.cjs');

async function run() {
  const browser = await launchBrowser();
  try {
    // Representative matrix inputs tested under BOTH real Oxygen resets (modern & classic) + custom hostResetCss
    const cases = [
      {
        name: 'editorial-headings-and-links',
        html: `<!doctype html><html><head><style>
          :root { --accent: rgb(212, 25, 32); --ink: rgb(20, 20, 24); }
          * { box-sizing: border-box; margin: 0; padding: 0; }
          body { font-family: Georgia, serif; line-height: 1.85; color: var(--ink); background-color: rgb(250, 248, 245); }
          .hero { padding: 48px 24px; }
          .eyebrow { font-size: 12px; letter-spacing: 0.1em; text-transform: uppercase; }
          .cta { display: inline-block; padding: 12px 24px; color: var(--accent); border: 3px solid var(--accent); text-decoration: none; }
          .cta-cc { display: inline-block; padding: 10px 20px; color: rgb(25, 90, 180); border: 2px solid; text-decoration: none; }
          ul.features { list-style: none; display: flex; gap: 16px; margin-top: 24px; }
          img.thumb { display: block; width: 120px; height: 80px; object-fit: cover; }
        </style></head><body>
          <section class="hero">
            <span class="eyebrow">Issue 04</span>
            <h1>Main Editorial Title</h1>
            <h3>Heading Inheriting 1.85 Line-Height</h3>
            <p>Body paragraph with <strong>strong</strong> and <code>inline code</code>.</p>
            <a href="#go" class="cta">Brutalist CTA</a>
            <a href="#cc" class="cta-cc">CurrentColor CTA</a>
            <ul class="features"><li>One</li><li>Two</li><li>Three</li></ul>
            <img class="thumb" alt="thumb" src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='120' height='80'%3E%3Crect width='120' height='80' fill='%23ccc'/%3E%3C/svg%3E">
          </section>
        </body></html>`
      },
      {
        name: 'tailwind-preflight-style-page',
        html: `<!doctype html><html><head><style>
          *, ::before, ::after { box-sizing: border-box; border-width: 0; border-style: solid; border-color: #e5e7eb; }
          html { line-height: 1.5; font-family: ui-sans-serif, system-ui, sans-serif; tab-size: 4; }
          body { margin: 0; line-height: inherit; background-color: #ffffff; color: #111827; }
          h1, h2, h3 { font-size: inherit; font-weight: inherit; margin: 0; }
          a { color: inherit; text-decoration: inherit; }
          button, input { font-family: inherit; font-size: 100%; line-height: inherit; color: inherit; margin: 0; padding: 0; }
          ol, ul { list-style: none; margin: 0; padding: 0; }
          img, svg { display: block; vertical-align: middle; }
          .nav { display: flex; align-items: center; justify-content: space-between; padding: 16px 32px; border-bottom-width: 1px; border-color: rgb(229, 231, 235); }
          .nav-link { font-size: 14px; font-weight: 600; border-bottom-width: 2px; border-color: rgb(127, 29, 29); padding-bottom: 4px; }
          .btn { background-color: rgb(127, 29, 29); color: rgb(255, 255, 255); padding: 10px 18px; border-radius: 6px; }
          .field { border-width: 1px; border-color: rgb(209, 213, 219); padding: 8px 12px; border-radius: 4px; width: 240px; }
        </style></head><body>
          <header class="nav">
            <h2>Brand</h2>
            <nav><a href="#a" class="nav-link">Active Link</a></nav>
            <button class="btn" type="button">Action</button>
          </header>
          <main style="padding: 24px">
            <h1>Hero Title</h1>
            <p>Inherits 1.5 line-height from html (24px, never Oxygen 22.4px).</p>
            <form><input class="field" type="text" value="hello"></form>
          </main>
        </body></html>`
      },
      {
        name: 'unstyled-ua-defaults-preserved',
        html: `<!doctype html><html><head><style>
          body { margin: 0; }
        </style></head><body>
          <h1>Default UA H1</h1>
          <h2>Default UA H2</h2>
          <p>Default UA paragraph with <a href="#x">UA link</a> and <button>UA button</button>.</p>
          <ul><li>Item A</li><li>Item B</li></ul>
          <pre><code>const x = 1;</code></pre>
        </body></html>`
      }
    ];

    for (const resetMode of ['modern', 'classic']) {
      for (const c of cases) {
        const label = `${c.name}[${resetMode}]`;
        const res = await compileHtmlWithBrowser(browser, c.html, {
          scripts: 'none',
          hostReset: resetMode
        });
        assertDialectClean(res.dialectHtml, label);

        // Verify the exact same real host reset text is embedded in compiled.html
        const expectedReset = loadHostResetCss(resetMode);
        assert(
          res.compiledHtml.includes(expectedReset),
          `[${label}] compiled.html must embed the exact vendor ${resetMode}.css reset`
        );

        // Verify no blue rgb(0, 0, 238) link border leak in styled pages (C4 H2)
        if (c.name !== 'unstyled-ua-defaults-preserved') {
          assert(
            !res.css.includes('0, 0, 238') && !res.css.includes('0,0,238'),
            `[${label}] must not leak UA rgb(0, 0, 238) color into compiled CSS`
          );
        }

        // Full 79-property computed-style parity + Oxygen-style reverse-order independence
        await assertFullComputedParity(browser, c.html, res.compiledHtml, [1440, 900, 390], label);
      }
    }

    // Also verify passing custom options.hostResetCss directly (wp-admin live reset path)
    const customReset = loadHostResetCss('modern') + '\nh1,h2,h3{line-height:1.1;letter-spacing:-0.02em}\n';
    const customRes = await compileHtmlWithBrowser(browser, cases[0].html, {
      scripts: 'none',
      hostResetCss: customReset
    });
    assertDialectClean(customRes.dialectHtml, 'custom-hostResetCss');
    assert(customRes.compiledHtml.includes('letter-spacing:-0.02em'), 'custom hostResetCss must be embedded in preview');
    await assertFullComputedParity(browser, cases[0].html, customRes.compiledHtml, [1440], 'custom-hostResetCss');

    console.log('PASS 07-host-reset-matrix');
  } finally {
    await browser.close();
  }
}

run().catch((err) => { console.error(err); process.exit(1); });
