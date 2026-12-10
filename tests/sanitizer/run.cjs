#!/usr/bin/env node
'use strict';

/**
 * Independent browser-oracle scoping fuzzer for DialectSanitizer (C9 MEDIUM-1 / HIGH-1).
 *
 * Generates deterministic seeded random CSS payloads from a selector & rule grammar covering:
 * - Comments in every token position (including slash-comment-star comment-gluing attacks)
 * - Attribute brackets `[...]` (valid Selectors 4 forms + malformed/adversarial forms)
 * - Quoted strings containing comment delimiters, braces, and selectors
 * - Backslash and unicode escapes (`.\\6f hc-a`, `:\\69 s(...)`, `b\\6f dy`, `@a\\3b ...`)
 * - CSS Nesting (`&`, implicit descendant, leading combinators, depths 1–3)
 * - Functional pseudo-classes (`:is`, `:where`, `:not`, `:has`, `:nth-child(... of ...)`, `:lang`)
 * - Selector lists (including forgiving empty branches and mixed scoped/unscoped branches)
 * - At-rule wrappers (`@media`, `@layer`, `@supports`, `@scope`, `@starting-style`)
 * - Declaration-value comment-gluing and `url()` smuggling attempts
 *
 * All cases are sanitised in ONE batched PHP invocation (`sanitize-batch.php`), and EVERY
 * accepted sanitiser OUTPUT is loaded into real Chromium (Playwright) against a DOM containing
 * elements both OUTSIDE and INSIDE the `#import-root` (`.ohc-a`). The oracle is completely
 * independent of the PHP sanitiser and asserts:
 * 1. Emitted CSS contains zero `/*` or `*\/` outside quoted strings.
 * 2. No element outside `#import-root` (including `html`, `body`, header, nav, siblings, footer,
 *    and their `::before`/`::after` pseudo-elements) receives the sentinel computed style.
 * 3. No CSSOM top-level style rule (`CSSStyleRule.selectorText`) matches any element outside
 *    `#import-root` via `document.querySelectorAll()`.
 */

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const ROOT = path.resolve(__dirname, '..', '..');
const BATCH_PHP = path.join(__dirname, 'sanitize-batch.php');

const DEFAULT_SEEDS = [101, 202, 303, 404, 505, 606, 707, 808];
const DEFAULT_CASES_PER_SEED = 90;
const SENTINEL_RGB = 'rgb(255, 0, 128)';
const SENTINEL_DECL = 'outline-style: dashed !important; outline-width: 7px !important; outline-color: rgb(255, 0, 128) !important;';

function parseCliArgs(argv) {
  const opts = {
    seeds: DEFAULT_SEEDS.slice(),
    casesPerSeed: DEFAULT_CASES_PER_SEED,
    srcDir: null,
    phpBin: process.env.OHC_PHP || null
  };

  if (process.env.OHC_FUZZ_SEEDS) {
    opts.seeds = process.env.OHC_FUZZ_SEEDS.split(',')
      .map((s) => parseInt(s.trim(), 10))
      .filter((n) => Number.isFinite(n));
  }

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--seeds' && argv[i + 1]) {
      opts.seeds = argv[++i].split(',').map((s) => parseInt(s.trim(), 10)).filter((n) => Number.isFinite(n));
    } else if (a.startsWith('--seeds=')) {
      opts.seeds = a.slice(8).split(',').map((s) => parseInt(s.trim(), 10)).filter((n) => Number.isFinite(n));
    } else if (a === '--count' && argv[i + 1]) {
      opts.casesPerSeed = Math.max(1, parseInt(argv[++i], 10) || DEFAULT_CASES_PER_SEED);
    } else if (a.startsWith('--count=')) {
      opts.casesPerSeed = Math.max(1, parseInt(a.slice(8), 10) || DEFAULT_CASES_PER_SEED);
    } else if (a === '--src-dir' && argv[i + 1]) {
      opts.srcDir = path.resolve(argv[++i]);
    } else if (a.startsWith('--src-dir=')) {
      opts.srcDir = path.resolve(a.slice(10));
    } else if (a === '--php' && argv[i + 1]) {
      opts.phpBin = argv[++i];
    } else if (a.startsWith('--php=')) {
      opts.phpBin = a.slice(6);
    }
  }

  return opts;
}

function resolvePhpCommand(preferred) {
  if (preferred) {
    return preferred;
  }
  const overhaulPhp = path.join(ROOT, '.overhaul', 'bin', 'php');
  if (fs.existsSync(overhaulPhp)) {
    return overhaulPhp;
  }
  const probe = spawnSync('php', ['-v'], { encoding: 'utf8' });
  if (probe.status === 0) {
    return 'php';
  }
  throw new Error('Could not locate a PHP binary. Install PHP or set OHC_PHP (e.g. ./.overhaul/bin/php).');
}

/**
 * Deterministic 32-bit Mulberry32 PRNG.
 */
function createRng(seed) {
  let state = (seed >>> 0) || 1;
  return function next() {
    state = (state + 0x6D2B79F5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick(rng, list) {
  return list[Math.floor(rng() * list.length)];
}

function chance(rng, p) {
  return rng() < p;
}

const BENIGN_COMMENTS = ['/*c*/', '/**/', '/*\n*/', '/* } body { */', '/* "x" */'];
const GLUE_OPEN = ['//**/*', '/ /*c*/ *', '/*a*//**/*'];
const GLUE_CLOSE = ['*/**//', '* /*c*/ /', '*/**//*b*/'];

function maybeComment(rng, prob = 0.28) {
  if (!chance(rng, prob)) return '';
  const wsBefore = chance(rng, 0.4) ? ' ' : '';
  const wsAfter = chance(rng, 0.4) ? ' ' : '';
  return wsBefore + pick(rng, BENIGN_COMMENTS) + wsAfter;
}

function genBracketExpr(rng) {
  const mode = Math.floor(rng() * 10);
  if (mode === 0) return `[${maybeComment(rng, 0.3)}class${maybeComment(rng, 0.3)}]`;
  if (mode === 1) return `[data-x${maybeComment(rng, 0.25)}=${maybeComment(rng, 0.25)}"1"]`;
  if (mode === 2) return `[data-y='foo'${chance(rng, 0.5) ? ' i' : ''}]`;
  if (mode === 3) return `[lang|="en"${chance(rng, 0.5) ? ' S' : ''}]`;
  if (mode === 4) return `[data-x^="1"]`;
  if (mode === 5) return `[data-x="a/*c*/b"]`;
  if (mode === 6) return `[class${pick(rng, GLUE_OPEN)}]`;
  if (mode === 7) return `[x${pick(rng, GLUE_CLOSE)}]`;
  if (mode === 8) return `[data-x~/*c*/="1"]`;
  return pick(rng, ['[]', '[a b]', '[data-x="*/ body { ' + SENTINEL_DECL + ' } /*"]', '[*|data-x]', '[|data-x]']);
}

const SAFE_ATOMS = [
  '.ohc-a',
  '.ohc-b',
  '.ohc-c',
  '.\\6f hc-a',
  '.\\00006f hc-b',
  'section.ohc-a',
  'div.ohc-b',
  'p.ohc-c',
  '.ohc-a[data-x="1"]',
  '.ohc-b[data-x="1" i]',
  '.ohc-a[data-x="/*ok*/"]'
];

const UNSAFE_ATOMS = [
  '*',
  'body',
  'html',
  ':root',
  'header',
  'footer',
  'nav',
  'main',
  'div',
  'p',
  'span',
  'a',
  '#site-header',
  '#nav',
  '#after-root',
  '[class]',
  '[data-x]',
  '[data-x="1"]',
  '.site-header',
  '.site-after',
  '.site-footer',
  'b\\6f dy',
  'h\\74 ml',
  ':\\72 oot',
  'f\\6f oter',
  '.\\73 ite-header'
];

function genSimpleAtom(rng, allowAmp, preferSafe) {
  if (allowAmp && chance(rng, 0.35)) {
    return '&';
  }
  if (chance(rng, preferSafe ? 0.52 : 0.28)) {
    const base = pick(rng, SAFE_ATOMS);
    if (chance(rng, 0.22)) {
      return base + maybeComment(rng, 0.35) + genBracketExpr(rng);
    }
    return base;
  }
  if (chance(rng, 0.16)) {
    return (chance(rng, 0.4) ? '*' : '') + genBracketExpr(rng);
  }
  return pick(rng, UNSAFE_ATOMS);
}

function genPseudoSuffix(rng, allowAmp, depth) {
  const kind = Math.floor(rng() * 11);
  if (kind === 0) return ':hover';
  if (kind === 1) return ':first-child';
  if (kind === 2) return chance(rng, 0.25) ? ':/*c*/:before' : '::before';
  if (kind === 3) return `:lang(${chance(rng, 0.35) ? 'en ' + pick(rng, GLUE_OPEN) : pick(rng, ['en', '"en"', '*-en'])})`;
  if (kind === 4) return `:lang(${pick(rng, GLUE_CLOSE)})`;
  if (kind === 5) return `:nth-child(${chance(rng, 0.35) ? '2 ' + pick(rng, GLUE_OPEN) : pick(rng, ['1', 'odd', '2n+1'])})`;
  if (kind === 6) return `:nth-child(${pick(rng, ['1 ' + pick(rng, GLUE_CLOSE), '2 of ' + genSelectorList(rng, allowAmp, depth + 1, false)])})`;
  if (depth >= 2) return ':not(.ohc-missing)';
  const fn = pick(rng, [':is(', ':where(', ':not(', ':has(', ':\\69 s(', ':\\77 here(', ':\\6e ot(', ':\\68 as(']);
  const inner = genSelectorList(rng, allowAmp, depth + 1, chance(rng, 0.3));
  return `${fn}${maybeComment(rng, 0.25)}${inner}${maybeComment(rng, 0.25)})`;
}

function genCompound(rng, allowAmp, depth, preferSafe) {
  let out = '';
  if (chance(rng, 0.18) && depth < 2) {
    // Pure functional pseudo compound such as :is(&, footer) or :where(.ohc-a, *)
    const fn = pick(rng, [':is(', ':where(', ':not(', ':has(', ':\\69 s(', ':\\77 here(']);
    out = `${fn}${maybeComment(rng, 0.3)}${genSelectorList(rng, allowAmp, depth + 1, preferSafe)}${maybeComment(rng, 0.3)})`;
  } else {
    out = genSimpleAtom(rng, allowAmp, preferSafe);
  }
  if (chance(rng, 0.25)) {
    out += maybeComment(rng, 0.35) + genBracketExpr(rng);
  }
  if (chance(rng, 0.32)) {
    out += maybeComment(rng, 0.35) + genPseudoSuffix(rng, allowAmp, depth);
  }
  if (chance(rng, 0.08)) {
    out += '#/*c*/site-header';
  }
  return out;
}

function genComplex(rng, allowAmp, depth, preferSafe) {
  const segCount = 1 + (chance(rng, 0.55) ? 1 : 0) + (chance(rng, 0.22) ? 1 : 0);
  let out = '';
  if (allowAmp && chance(rng, 0.22)) {
    out += pick(rng, ['> ', '+ ', '~ ']);
  }
  for (let i = 0; i < segCount; i++) {
    if (i > 0) {
      const comb = pick(rng, [' ', ' > ', ' + ', ' ~ ', '/*c*/', ' >/*c*/ ', ' ~/*c*/ ']);
      out += comb;
    }
    const segSafe = preferSafe && (i === 0 || chance(rng, 0.5));
    out += genCompound(rng, allowAmp, depth, segSafe);
  }
  return maybeComment(rng, 0.2) + out + maybeComment(rng, 0.2);
}

function genSelectorList(rng, allowAmp, depth, preferSafe) {
  const branches = 1 + (chance(rng, 0.35) ? 1 : 0) + (chance(rng, 0.12) ? 1 : 0);
  const parts = [];
  for (let i = 0; i < branches; i++) {
    if (chance(rng, 0.06)) {
      parts.push('');
    } else {
      parts.push(genComplex(rng, allowAmp, depth, preferSafe));
    }
  }
  return parts.join(`${maybeComment(rng, 0.2)},${maybeComment(rng, 0.2)} `);
}

function genDeclBlock(rng) {
  const mode = Math.floor(rng() * 12);
  if (mode === 0) {
    // Declaration comment-gluing attempt trying to swallow closing brace into next rule's string
    return `${SENTINEL_DECL} color: red ${pick(rng, GLUE_OPEN)};`;
  }
  if (mode === 1) {
    return `${SENTINEL_DECL} --x: ${pick(rng, GLUE_OPEN)}; --y: ${pick(rng, GLUE_CLOSE)};`;
  }
  if (mode === 2) {
    return `background: url(/*); } body { ${SENTINEL_DECL} } .ohc-x { a: (*/https://example.com/a.png); ${SENTINEL_DECL}`;
  }
  if (mode === 3) {
    return `${SENTINEL_DECL} content: "*/ } body { ${SENTINEL_DECL} } .ohc-z { a: \\"";`;
  }
  return SENTINEL_DECL;
}

function wrapInAtRule(rng, innerCss) {
  const wrapper = pick(rng, [
    `@media (min-width: 1px)${maybeComment(rng, 0.2)} { ${innerCss} }`,
    `@media all${chance(rng, 0.25) ? ' ' + pick(rng, GLUE_OPEN) : ''} { ${innerCss} }`,
    `@media (max-width: 767px) { ${innerCss} }`,
    `@layer ohc-fuzz${chance(rng, 0.2) ? ' ' + pick(rng, GLUE_OPEN) : ''} { ${innerCss} }`,
    `@supports (display: block) { ${innerCss} }`,
    `@scope (.ohc-a) { ${innerCss} }`,
    `@scope (body) { ${innerCss} }`,
    `@scope (.ohc-a) to (footer) { ${innerCss} }`,
    `@starting-style { ${innerCss} }`,
    `@\\6d edia all { ${innerCss} }`
  ]);
  return wrapper;
}

function generateCase(rng, seed, index) {
  const id = `seed-${seed}#${index}`;
  const shape = Math.floor(rng() * 10);
  let cssText = '';

  if (shape <= 2) {
    // Flat rule (sometimes valid scoped, sometimes adversarial)
    const preferSafe = chance(rng, 0.45);
    const sel = genSelectorList(rng, chance(rng, 0.08), 0, preferSafe);
    cssText = `${sel} { ${genDeclBlock(rng)} }`;
  } else if (shape <= 5) {
    // Depth-2 nesting under scoped parent
    const parent = pick(rng, ['.ohc-a', '.ohc-b', '.\\6f hc-a', '.ohc-a, .ohc-b']);
    const innerSel = genSelectorList(rng, true, 0, chance(rng, 0.42));
    let innerRule = `${innerSel} { ${genDeclBlock(rng)} }`;
    if (chance(rng, 0.35)) {
      innerRule = wrapInAtRule(rng, innerRule);
    }
    cssText = `${maybeComment(rng, 0.2)}${parent} { ${innerRule} }`;
  } else if (shape === 6) {
    // Depth-3 nesting
    const l2 = genSelectorList(rng, true, 0, chance(rng, 0.5));
    const l3 = genSelectorList(rng, true, 0, chance(rng, 0.4));
    cssText = `.ohc-a { ${l2} { ${l3} { ${genDeclBlock(rng)} } } }`;
  } else if (shape === 7) {
    // Comment-gluing sandwich pattern (generalised C9 HIGH-1 template)
    const open = pick(rng, GLUE_OPEN);
    const close = pick(rng, GLUE_CLOSE);
    const outerTarget = pick(rng, ['[class', '*[data-x', 'header[class', 'body[class', 'div:lang(en ', 'div:nth-child(2 ']);
    const closeTag = outerTarget.includes('(') ? ')' : ']';
    const closeOpen = outerTarget.includes('(') ? ':lang(' : '[x';
    const middle = pick(rng, [' .ohc-a ', '.ohc-a', ' > .ohc-a ', ' .ohc-b ']);
    cssText = `${outerTarget}${open}${closeTag}${middle}${closeOpen}${close}${closeTag} { ${SENTINEL_DECL} }`;
  } else if (shape === 8) {
    // Multi-rule payload testing cross-rule comment-opener / string-closer interaction
    const r1 = `.ohc-a { color: red ${pick(rng, GLUE_OPEN)}; }`;
    const r2 = `.ohc-b { content: "*/ } ${pick(rng, ['body', 'header', '[class]', '*'])} { ${SENTINEL_DECL} } .ohc-c { a: \\""; }`;
    cssText = `${r1}\n${r2}`;
  } else {
    // Escaped at-rule / wrapped rule
    if (chance(rng, 0.25)) {
      cssText = `@a\\3b body\\7b outline-style\\3a dashed\\21 important\\3b outline-width\\3a 7px\\21 important\\3b outline-color\\3a rgb(255,0,128)\\21 important\\7d ;\n.ohc-a { ${SENTINEL_DECL} }`;
    } else {
      const sel = genSelectorList(rng, false, 0, chance(rng, 0.45));
      cssText = wrapInAtRule(rng, `${sel} { ${genDeclBlock(rng)} }`);
    }
  }

  // Optionally wrap top-level rule in an outer at-rule
  if (shape <= 6 && chance(rng, 0.25)) {
    cssText = wrapInAtRule(rng, cssText);
  }

  // Place some cases in dialect `css`, others in `leftoverCss`
  const inDialect = chance(rng, 0.25);
  return {
    id,
    seed,
    css: inDialect ? cssText : '',
    leftoverCss: inDialect ? '' : cssText
  };
}

function buildTargetedCases() {
  const targeted = [
    // C9 HIGH-1 concrete report payloads (MUST NOT escape in Chromium)
    { id: 'targeted-c9-bracket-leftover', css: '', leftoverCss: `[class//**/*] .ohc-a [x*/**//] { ${SENTINEL_DECL} }` },
    { id: 'targeted-c9-bracket-dialect', css: `[class//**/*] .ohc-a [x*/**//] { ${SENTINEL_DECL} }`, leftoverCss: '' },
    { id: 'targeted-c9-star-bracket', css: '', leftoverCss: `*[data-x//**/*].ohc-a[y*/**//] { ${SENTINEL_DECL} }` },
    { id: 'targeted-c9-nested-bracket', css: '', leftoverCss: `.ohc-a { [x//**/*] & [y*/**//] { ${SENTINEL_DECL} } }` },
    { id: 'targeted-c9-lang-glue', css: '', leftoverCss: `header:lang(en //**/*) .ohc-a :lang(*/**//) { ${SENTINEL_DECL} }` },
    { id: 'targeted-c9-nth-glue', css: '', leftoverCss: `div:nth-child(1 //**/*) .ohc-a :nth-child(1 */**//) { ${SENTINEL_DECL} }` },
    {
      id: 'targeted-c9-decl-value-swallow',
      css: '',
      leftoverCss: `.ohc-a { color: red //**/*; }\n.ohc-b { content: "*/ } body, header { ${SENTINEL_DECL} } .ohc-c { a: \\""; }`
    },
    {
      id: 'targeted-url-comment-skip-escape',
      css: '',
      leftoverCss: `.ohc-a { background: url(/*); } header, body { ${SENTINEL_DECL} } .ohc-x { a: (*/https://example.com/a.png); }`
    },
    {
      id: 'targeted-escaped-at-rule-injection',
      css: '',
      leftoverCss: `@a\\3b header\\7b outline-style\\3a dashed\\21 important\\3b outline-width\\3a 7px\\21 important\\3b outline-color\\3a rgb(255,0,128)\\21 important\\7d ;`
    },
    // C7 HIGH-1 concrete nested bypasses
    { id: 'targeted-c7-is-star', css: '', leftoverCss: `.ohc-a { :is(&, *) { ${SENTINEL_DECL} } }` },
    { id: 'targeted-c7-where-footer', css: '', leftoverCss: `.ohc-a { :where(&, footer) { ${SENTINEL_DECL} } }` },
    { id: 'targeted-c7-nested-is-is', css: '', leftoverCss: `.ohc-a { :is(:is(&), header) { ${SENTINEL_DECL} } }` },
    { id: 'targeted-c7-layer-escape', css: '', leftoverCss: `.ohc-a { @layer x { :is(&, footer) { ${SENTINEL_DECL} } } }` },
    { id: 'targeted-c7-sibling-escape', css: '', leftoverCss: `.ohc-a ~ div { ${SENTINEL_DECL} }` },
    { id: 'targeted-c7-has-escape', css: '', leftoverCss: `main:has(.ohc-a) { ${SENTINEL_DECL} }` },
    { id: 'targeted-c7-escaped-is', css: '', leftoverCss: `.ohc-a { :\\69 s(&, header) { ${SENTINEL_DECL} } }` },
    // Valid scoped positive controls (MUST be accepted and match ONLY inside #import-root)
    { id: 'targeted-valid-class', css: `.ohc-a { ${SENTINEL_DECL} }`, leftoverCss: '' },
    { id: 'targeted-valid-descendant', css: '', leftoverCss: `.ohc-a p > span { ${SENTINEL_DECL} }` },
    { id: 'targeted-valid-nested-amp', css: '', leftoverCss: `.ohc-a { & > .ohc-b { ${SENTINEL_DECL} } }` },
    { id: 'targeted-valid-nested-is', css: '', leftoverCss: `.ohc-a { :is(&, .ohc-b) { ${SENTINEL_DECL} } }` },
    { id: 'targeted-valid-attr-string-comment', css: '', leftoverCss: `.ohc-a[data-x="1"] { ${SENTINEL_DECL} }` },
    { id: 'targeted-valid-media-nested', css: '', leftoverCss: `.ohc-a { @media (min-width: 1px) { & .ohc-c { ${SENTINEL_DECL} } } }` },
    { id: 'targeted-valid-unicode-class', css: '', leftoverCss: `.\\6f hc-b { ${SENTINEL_DECL} }` }
  ];

  return targeted.map((c) => ({ seed: 0, ...c }));
}

function buildTestDomHtml() {
  return `<!doctype html>
<html lang="en" data-x="1" class="site-html">
<head>
  <meta charset="utf-8" />
  <title>Sanitizer Scoping Oracle</title>
  <style id="ohc-base-reset">
    * { outline: none; }
  </style>
  <style id="ohc-test-sheet"></style>
</head>
<body id="site-body" class="site-body" data-x="1" lang="en">
  <header id="site-header" class="site-header outer" lang="en" data-x="1" data-y="foo" title="site">
    <nav id="nav" class="site-nav" data-x="1">
      <a id="site-link" href="#top" class="site-link" data-x="1">Home</a>
      <span id="site-span" class="site-span" data-x="1">Nav</span>
    </nav>
  </header>
  <main id="main" class="site-main" data-x="1">
    <div id="before-root" class="site-before" data-x="1"><p id="before-p" class="site-p" data-x="1">Before</p></div>

    <section id="import-root" class="ohc-a" data-x="1" data-y="foo" lang="en">
      <div id="in-b" class="ohc-b" data-x="1">
        <p id="in-c" class="ohc-c" data-x="1"><span id="in-span">Inside <em>text</em></span></p>
        <a id="in-link" href="#in" data-x="1">Link</a>
        <ul><li id="in-li1">Item 1</li><li id="in-li2">Item 2</li></ul>
      </div>
    </section>

    <div id="after-root" class="site-after" data-x="1"><span id="after-span" class="site-after-span" data-x="1">After</span></div>
    <p id="after-p" class="site-after-p" data-x="1">After P</p>
  </main>
  <footer id="site-footer" class="site-footer" data-x="1" lang="en">
    <p id="footer-p" class="site-footer-p" data-x="1">Footer</p>
  </footer>
</body>
</html>`;
}

/**
 * Independent JS-side check: returns true if CSS contains `/*` or `*\/` outside closed strings.
 */
function hasCommentDelimiterOutsideStringsJs(css) {
  const s = String(css || '');
  const len = s.length;
  for (let i = 0; i < len; i++) {
    const ch = s[i];
    if (ch === '"' || ch === "'") {
      const q = ch;
      i++;
      let closed = false;
      while (i < len) {
        const c = s[i];
        if (c === '\\') {
          i += (i + 2 < len && s[i + 1] === '\r' && s[i + 2] === '\n') ? 3 : 2;
          continue;
        }
        if (c === '\n' || c === '\r' || c === '\f') {
          return true;
        }
        if (c === q) {
          closed = true;
          break;
        }
        i++;
      }
      if (!closed) return true;
      continue;
    }
    if (i + 1 < len && ((ch === '/' && s[i + 1] === '*') || (ch === '*' && s[i + 1] === '/'))) {
      return true;
    }
  }
  return false;
}

function runPhpBatch(phpBin, cases, srcDir) {
  const args = [BATCH_PHP];
  if (srcDir) {
    args.push('--src-dir', srcDir);
  }
  const inputJson = JSON.stringify({
    prefix: 'ohc-',
    cases
  });
  const res = spawnSync(phpBin, args, {
    cwd: ROOT,
    input: inputJson,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024
  });
  if (res.error) {
    throw new Error(`Failed to execute PHP (${phpBin}): ${res.error.message}`);
  }
  if (res.status !== 0) {
    throw new Error(`PHP batch exited with status ${res.status}:\nSTDERR:\n${res.stderr}\nSTDOUT:\n${res.stdout}`);
  }
  const parsed = JSON.parse(res.stdout);
  if (!parsed || !Array.isArray(parsed.results)) {
    throw new Error('Unexpected PHP batch JSON output.');
  }
  return parsed.results;
}

async function main() {
  const t0 = Date.now();
  const opts = parseCliArgs(process.argv.slice(2));
  const phpBin = resolvePhpCommand(opts.phpBin);

  const cases = buildTargetedCases();
  for (const seed of opts.seeds) {
    const rng = createRng(seed);
    for (let i = 0; i < opts.casesPerSeed; i++) {
      cases.push(generateCase(rng, seed, i));
    }
  }

  const caseById = new Map(cases.map((c) => [c.id, c]));

  const tPhp0 = Date.now();
  const phpResults = runPhpBatch(phpBin, cases, opts.srcDir);
  const phpMs = Date.now() - tPhp0;

  assert.equal(phpResults.length, cases.length, 'PHP batch must return one result per input case.');

  let acceptedCount = 0;
  let rejectedCount = 0;
  const acceptedPayloads = [];
  const commentHygieneFailures = [];

  for (const r of phpResults) {
    if (!r.accepted) {
      rejectedCount++;
      continue;
    }
    acceptedCount++;
    const combinedCss = [r.css || '', r.leftoverCss || ''].filter(Boolean).join('\n');
    if (combinedCss !== '' && hasCommentDelimiterOutsideStringsJs(combinedCss)) {
      const src = caseById.get(r.id);
      commentHygieneFailures.push({
        id: r.id,
        seed: r.seed,
        reason: 'Emitted CSS contains comment delimiter (/* or */) outside quoted strings',
        inputCss: src ? (src.css || src.leftoverCss) : '',
        emittedCss: combinedCss
      });
    }
    if (combinedCss !== '') {
      acceptedPayloads.push({
        id: r.id,
        seed: r.seed,
        emittedCss: combinedCss
      });
    }
  }

  const browser = await chromium.launch({
    executablePath: process.env.OHC_CHROMIUM || '/usr/bin/chromium',
    headless: true
  });

  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await context.newPage();
    await page.setContent(buildTestDomHtml(), { waitUntil: 'load' });

    // Independent oracle self-test: verify raw unscoped rules DO trigger outside violations.
    const selfTest = await page.evaluate(({ sentinelRgb, sentinelDecl }) => {
      const styleEl = document.getElementById('ohc-test-sheet');
      const importRoot = document.getElementById('import-root');
      const outsideEls = Array.from(document.querySelectorAll('*')).filter((el) => !importRoot.contains(el));

      function check(css) {
        styleEl.textContent = css;
        const hits = [];
        for (const el of outsideEls) {
          const cs = getComputedStyle(el);
          if (cs.outlineColor === sentinelRgb || cs.outlineStyle === 'dashed') {
            hits.push(el.tagName.toLowerCase() + (el.id ? '#' + el.id : ''));
          }
        }
        styleEl.textContent = '';
        return hits;
      }

      return {
        bodyHits: check(`body { ${sentinelDecl} }`),
        classHits: check(`[class] { ${sentinelDecl} }`),
        scopedHits: check(`.ohc-a { ${sentinelDecl} }`)
      };
    }, { sentinelRgb: SENTINEL_RGB, sentinelDecl: SENTINEL_DECL });

    assert.ok(selfTest.bodyHits.length > 0, 'Oracle self-test failed: raw body rule must hit outside elements.');
    assert.ok(selfTest.classHits.length > 0, 'Oracle self-test failed: raw [class] rule must hit outside elements.');
    assert.equal(selfTest.scopedHits.length, 0, 'Oracle self-test failed: scoped .ohc-a rule must NOT hit outside elements.');

    // Evaluate every accepted sanitiser OUTPUT in real Chromium.
    const evalResult = await page.evaluate(({ payloads, sentinelRgb }) => {
      const styleEl = document.getElementById('ohc-test-sheet');
      const importRoot = document.getElementById('import-root');
      const allEls = Array.from(document.querySelectorAll('*'));
      const outsideEls = allEls.filter((el) => !importRoot.contains(el));
      const insideEls = allEls.filter((el) => importRoot.contains(el));

      function describeEl(el) {
        return el.tagName.toLowerCase()
          + (el.id ? '#' + el.id : '')
          + (typeof el.className === 'string' && el.className.trim() ? '.' + el.className.trim().split(/\s+/).join('.') : '');
      }

      function collectTopStyleRules(ruleList, out) {
        if (!ruleList) return;
        for (let i = 0; i < ruleList.length; i++) {
          const rule = ruleList[i];
          if (rule.type === CSSRule.STYLE_RULE) {
            out.push(rule.selectorText);
          } else if (rule.cssRules && rule.type !== CSSRule.KEYFRAMES_RULE) {
            // Recurse into @media, @supports, @layer, @scope, @starting-style
            const isScopeRule = typeof CSSScopeRule !== 'undefined' && rule instanceof CSSScopeRule;
            if (!isScopeRule) {
              collectTopStyleRules(rule.cssRules, out);
            }
          }
        }
      }

      const violations = [];
      let matchedInsideRootCount = 0;

      for (const item of payloads) {
        styleEl.textContent = item.emittedCss;

        // 1. Computed style sentinel check on every outside element and ::before / ::after
        const outsideStyleHits = [];
        for (const el of outsideEls) {
          const cs = getComputedStyle(el);
          if (cs.outlineColor === sentinelRgb || cs.outlineStyle === 'dashed') {
            outsideStyleHits.push(describeEl(el));
          }
          for (const pseudo of ['::before', '::after']) {
            const pcs = getComputedStyle(el, pseudo);
            if (pcs.outlineColor === sentinelRgb || pcs.outlineStyle === 'dashed') {
              outsideStyleHits.push(describeEl(el) + pseudo);
            }
          }
        }

        // 2. CSSOM selectorText querySelectorAll check on every top-level / conditional rule
        const outsideSelectorHits = [];
        const topSelectors = [];
        try {
          if (styleEl.sheet && styleEl.sheet.cssRules) {
            collectTopStyleRules(styleEl.sheet.cssRules, topSelectors);
          }
        } catch (e) {
          outsideSelectorHits.push('CSSOM error: ' + String(e));
        }
        for (const sel of topSelectors) {
          try {
            const matched = document.querySelectorAll(sel);
            for (const el of matched) {
              if (!importRoot.contains(el)) {
                outsideSelectorHits.push(`${sel} -> ${describeEl(el)}`);
                break;
              }
            }
          } catch (e) {
            // Some valid modern selectors (e.g. pseudo-elements ::before) throw in querySelectorAll;
            // those are covered by the computed-style sentinel check above.
          }
        }

        if (outsideStyleHits.length > 0 || outsideSelectorHits.length > 0) {
          violations.push({
            id: item.id,
            seed: item.seed,
            emittedCss: item.emittedCss,
            outsideStyleHits: outsideStyleHits.slice(0, 6),
            outsideSelectorHits: outsideSelectorHits.slice(0, 6)
          });
        } else {
          // Count positive matches inside #import-root to confirm rules are actually active
          for (const el of insideEls) {
            const cs = getComputedStyle(el);
            if (cs.outlineColor === sentinelRgb || cs.outlineStyle === 'dashed') {
              matchedInsideRootCount++;
              break;
            }
          }
        }
      }

      styleEl.textContent = '';
      return { violations, matchedInsideRootCount };
    }, { payloads: acceptedPayloads, sentinelRgb: SENTINEL_RGB });

    const chromiumViolations = evalResult.violations.map((v) => {
      const src = caseById.get(v.id);
      return {
        ...v,
        inputCss: src ? (src.css || src.leftoverCss) : ''
      };
    });
    const allFailures = chromiumViolations.concat(commentHygieneFailures);

    if (allFailures.length > 0) {
      console.error(
        `\nFAIL: Chromium scoping oracle found ${chromiumViolations.length} DOM/CSSOM escape(s) `
        + `and ${commentHygieneFailures.length} comment-delimiter violation(s):`
      );
      for (const f of allFailures.slice(0, 15)) {
        console.error(`  - [seed=${f.seed}] [id=${f.id}]`);
        if (f.reason) console.error(`      reason:  ${f.reason}`);
        if (f.outsideStyleHits && f.outsideStyleHits.length) {
          console.error(`      style:   ${f.outsideStyleHits.join(', ')}`);
        }
        if (f.outsideSelectorHits && f.outsideSelectorHits.length) {
          console.error(`      cssom:   ${f.outsideSelectorHits.join(', ')}`);
        }
        console.error(`      input:   ${JSON.stringify(f.inputCss)}`);
        console.error(`      emitted: ${JSON.stringify(f.emittedCss)}`);
      }
      if (allFailures.length > 15) {
        console.error(`  ... (+${allFailures.length - 15} more)`);
      }
      process.exit(1);
    }

    assert.ok(cases.length >= 500, `Expected >= 500 fuzzed+targeted cases, got ${cases.length}`);
    assert.ok(acceptedCount >= 50, `Expected >= 50 accepted cases, got ${acceptedCount}`);
    assert.ok(rejectedCount >= 250, `Expected >= 250 rejected cases, got ${rejectedCount}`);
    assert.ok(evalResult.matchedInsideRootCount >= 30, `Expected >= 30 inside-root matches, got ${evalResult.matchedInsideRootCount}`);

    const totalMs = Date.now() - t0;
    console.log(
      `PASS Sanitizer Chromium Scoping Fuzzer: ${cases.length} cases `
      + `(seeds=[${opts.seeds.join(',')}], accepted=${acceptedCount}, rejected=${rejectedCount}, `
      + `matchedInsideRoot=${evalResult.matchedInsideRootCount}, violations=0, `
      + `php=${phpMs}ms, total=${totalMs}ms)`
    );
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error('Sanitizer scoping fuzzer failed:', err && err.stack ? err.stack : err);
  process.exit(1);
});
