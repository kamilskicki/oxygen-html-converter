'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..', '..');

function loadCompilerInternals() {
  const ctx = vm.createContext({
    URL,
    TextEncoder,
    CSS: { escape: (s) => String(s) }
  });
  for (const mod of ['utils.js', 'selectors.js', 'media-bands.js', 'collect-rules.js', 'optimize-decls.js', 'emit-css.js', 'emit-html.js']) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, 'compiler', 'src', mod), 'utf8'), ctx, { filename: mod });
  }
  return ctx;
}

async function run() {
  const internals = loadCompilerInternals();

  // 1. CodeQL #9/#10 (js/redos): cleanTwEmptyHack equivalence against baseline cases
  const twEquivalence = [
    ['', ''],
    ['none', 'none'],
    ['var(--tw-empty,)', ''],
    ['var(--tw-empty, )', ''],
    ['var(--tw-empty,/*!*/ /*!*/)', ''],
    ['var(--tw-empty, /* comment */ )', ''],
    ['var(--tw-empty, /* c1 */ /* c2 */)', ''],
    ['VAR( --tw-empty , /*!*/ )', ''],
    ['VAR( --TW-EMPTY , /*!*/ )', 'VAR( --TW-EMPTY , /*!*/ )'],
    ['foo var(--tw-empty,/*!*/ /*!*/) bar', 'foo  bar'],
    ['var(--tw-empty,/*!*/) var(--tw-empty, )', ''],
    ['var(--tw-empty, 1px)', 'var(--tw-empty, 1px)'],
    ['var(--tw-empty, /* unclosed', 'var(--tw-empty, /* unclosed'],
    ['var(--other, /*!*/)', 'var(--other, /*!*/)'],
    ['var(--tw-empty-2, )', 'var(--tw-empty-2, )'],
    ['var(--tw-empty, var(--tw-empty,/*!*/))', 'var(--tw-empty, )'],
    ['  var(--tw-empty, )  ', ''],
    ['inset var(--tw-empty,/*!*/ /*!*/) 0 0 0 1px #000', 'inset  0 0 0 1px #000'],
    // Non-comment token between two comments is preserved (not swallowed as one comment)
    ['var(--tw-empty, /* a */ 1px /* b */)', 'var(--tw-empty, /* a */ 1px /* b */)']
  ];
  for (const [input, expected] of twEquivalence) {
    assert.strictEqual(
      internals.cleanTwEmptyHack(input),
      expected,
      `cleanTwEmptyHack equivalence mismatch for ${JSON.stringify(input)}`
    );
  }

  // Adversarial ReDoS inputs (n = 50,000) must complete well under 1s
  const redosInputs = [
    'var(--tw-empty,/*' + '*//*'.repeat(50000),
    'var(--tw-empty,/*' + '/*'.repeat(50000),
    'var(--tw-empty,/*'.repeat(50000),
    'var(--tw-empty,/*'.repeat(25000) + '*/'
  ];
  for (const adv of redosInputs) {
    const t0 = Date.now();
    const out = internals.cleanTwEmptyHack(adv);
    const dt = Date.now() - t0;
    assert.strictEqual(out, adv, 'Unclosed/non-matching adversarial var(--tw-empty,...) must be returned unchanged');
    assert.ok(dt < 1000, `cleanTwEmptyHack exceeded 1s (${dt}ms) on adversarial input (len=${adv.length})`);
  }

  // 2. Super-linear regex audit fixes: extractImportsFromCssText, parseDeclarations (!important), evalWidthFeatureAtPx
  {
    const clone = (v) => JSON.parse(JSON.stringify(v));
    const imp1 = clone(internals.extractImportsFromCssText('@import url("https://fonts.googleapis.com/css2?family=Inter"); body { color: red; }'));
    assert.deepStrictEqual(imp1, {
      imports: [{ url: 'https://fonts.googleapis.com/css2?family=Inter', layerName: null, media: '' }],
      stripped: ' body { color: red; }'
    });
    const imp2 = clone(internals.extractImportsFromCssText('@import "https://fonts.bunny.net/css?family=inter" screen and (min-width: 600px); .a{}'));
    assert.deepStrictEqual(imp2, {
      imports: [{ url: 'https://fonts.bunny.net/css?family=inter', layerName: null, media: 'screen and (min-width: 600px)' }],
      stripped: ' .a{}'
    });
    const imp3 = clone(internals.extractImportsFromCssText('@import \'https://use.typekit.net/abc.css\' layer; .c{}'));
    assert.deepStrictEqual(imp3, {
      imports: [{ url: 'https://use.typekit.net/abc.css', layerName: '', media: '' }],
      stripped: ' .c{}'
    });

    const advImport = '@import a '.repeat(50000);
    const t0 = Date.now();
    const impAdv = internals.extractImportsFromCssText(advImport);
    const dt = Date.now() - t0;
    assert.strictEqual(impAdv.imports.length, 0);
    assert.ok(dt < 1000, `extractImportsFromCssText exceeded 1s (${dt}ms) on adversarial input`);
  }

  // Timing proof for admin-sandbox computePayloadFacts fallback and CLI injectHeadScript
  {
    const sandbox = require(path.join(ROOT, 'assets', 'js', 'admin-sandbox.js'));
    const t0 = Date.now();
    const facts = sandbox.computePayloadFacts({ html: '<a '.repeat(50000), css: '', leftoverCss: '' }, 'ohc-');
    const dt = Date.now() - t0;
    assert.strictEqual(facts.linkCount, 0);
    assert.ok(dt < 1000, `computePayloadFacts exceeded 1s (${dt}ms) on adversarial <a input`);

    const cli = require(path.join(ROOT, 'bin', 'ohc-compile.cjs'));
    const t1 = Date.now();
    cli.injectHeadScript('<html '.repeat(50000), '<script></script>');
    const dt1 = Date.now() - t1;
    assert.ok(dt1 < 1000, `injectHeadScript exceeded 1s (${dt1}ms) on adversarial <html input`);
  }

  {
    const decls = internals.parseDeclBlock('color: red !important; margin: 0;');
    assert.strictEqual(decls.length, 2);
    assert.strictEqual(decls[0].value, 'red');
    assert.strictEqual(decls[0].important, true);
    const advDecl = 'content: a' + ' '.repeat(50000) + 'b;';
    const t0 = Date.now();
    const parsedAdv = internals.parseDeclBlock(advDecl);
    const dt = Date.now() - t0;
    assert.strictEqual(parsedAdv.length, 1);
    assert.strictEqual(parsedAdv[0].important, false);
    assert.ok(dt < 1000, `parseDeclBlock exceeded 1s (${dt}ms) on adversarial input`);
  }

  {
    assert.strictEqual(internals.evalWidthFeatureAtPx('max-width: 767px', 700), true);
    assert.strictEqual(internals.evalWidthFeatureAtPx('min-width: 768px', 700), false);
    assert.strictEqual(internals.evalWidthFeatureAtPx('600px <= width <= 1024px', 800), true);
    assert.strictEqual(internals.evalWidthFeatureAtPx('600px < width < 1024px', 600), false);
    assert.strictEqual(internals.evalWidthFeatureAtPx('width >= 768px', 768), true);
    assert.strictEqual(internals.evalWidthFeatureAtPx('768px <= width', 768), true);
    assert.strictEqual(internals.evalWidthFeatureAtPx('768px <= width', 767), false);

    const advMedia1 = 'a' + ' '.repeat(50000) + '=width';
    const advMedia2 = 'a' + ' '.repeat(50000) + '=x';
    const t0 = Date.now();
    assert.strictEqual(internals.evalWidthFeatureAtPx(advMedia1, 800), false);
    assert.strictEqual(internals.evalWidthFeatureAtPx(advMedia2, 800), false);
    const dt = Date.now() - t0;
    assert.ok(dt < 1000, `evalWidthFeatureAtPx exceeded 1s (${dt}ms) on adversarial input`);
  }

  console.log('PASS 13-codeql-security');
}

run().catch((err) => {
  console.error(err && err.stack ? err.stack : err);
  process.exit(1);
});
