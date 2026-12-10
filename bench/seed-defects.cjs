#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { chromium } = require('playwright');

const REPO_ROOT = path.resolve(__dirname, '..');
const HOLDOUT_DIR = path.join(__dirname, 'holdout');
const DEFECTS_DIR = path.join(__dirname, 'defects');
const PRIVATE_DIR = path.join(DEFECTS_DIR, 'private');
const SCRATCH_DIR = path.join(REPO_ROOT, '.overhaul', 'tmp', 'w21', 'seed');
const IMPORT_SRC_DIR = path.join(REPO_ROOT, 'src', 'Import');
const REMOTE_PHP_DIR = path.join(REPO_ROOT, 'tests', 'live', 'remote');

const WIDTHS = [1440, 1100, 900, 600, 390];
const DEFAULT_SEED = 20261210;
const BENCH_TITLE_PREFIX = 'zz-converter-test-bench-';
const BENCH_SELECTOR_PREFIX = 'ohcb-';

function createRng(seed) {
  let a = seed >>> 0;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick(rng, arr) {
  return arr[Math.floor(rng() * arr.length)];
}

function shuffle(rng, arr) {
  const copy = arr.slice();
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function randomHex(rng, len) {
  let out = '';
  for (let i = 0; i < len; i++) {
    out += Math.floor(rng() * 16).toString(16);
  }
  return out;
}

function randomSlug5(rng) {
  const alphabet = '0123456789abcdefghijklmnopqrstuvwxyz';
  let out = '';
  for (let i = 0; i < 5; i++) {
    out += alphabet[Math.floor(rng() * alphabet.length)];
  }
  return out;
}

function shellQuote(s) {
  return `'${String(s).replace(/'/g, `'\\''`)}'`;
}

function execOrThrow(cmd, args, timeoutMs = 180000) {
  const res = spawnSync(cmd, args, {
    encoding: 'utf8',
    maxBuffer: 25 * 1024 * 1024,
    timeout: timeoutMs,
  });
  if (res.error) {
    throw new Error(`${cmd} failed: ${res.error.message}`);
  }
  if (res.status !== 0) {
    throw new Error(`${cmd} exited ${res.status}: ${(res.stderr || res.stdout || '').trim()}`);
  }
  return res.stdout || '';
}

function parseJsonLine(stdout, context) {
  const lines = String(stdout || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i--) {
    if (lines[i].startsWith('{') && lines[i].endsWith('}')) {
      try {
        return JSON.parse(lines[i]);
      } catch {
        // continue
      }
    }
  }
  throw new Error(`No JSON object in output for ${context}: ${lines.slice(-3).join(' | ')}`);
}

function syncRemoteFiles(opts) {
  execOrThrow('rsync', ['-az', '--delete', `${IMPORT_SRC_DIR}/`, `${opts.host}:/tmp/ohc-import/`]);
  execOrThrow('rsync', ['-az', '--delete', `${REMOTE_PHP_DIR}/`, `${opts.host}:/tmp/ohc-live/`]);
  execOrThrow('ssh', [opts.host, 'mkdir -p /tmp/ohc-live/bench-payloads && chmod -R a+rX /tmp/ohc-import /tmp/ohc-live']);
}

function runWpEvalFile(opts, remotePhpFile, wpArgs = []) {
  const argStr = wpArgs.map(shellQuote).join(' ');
  const wpCmd = `runuser -u www-data -- wp --path=${shellQuote(opts.wpRoot)} --user=1 eval-file ${shellQuote(remotePhpFile)}${argStr ? ' ' + argStr : ''}`;
  return execOrThrow('ssh', [opts.host, wpCmd], 180000);
}

function runBenchCleanup(opts) {
  syncRemoteFiles(opts);
  const out = runWpEvalFile(opts, '/tmp/ohc-live/cleanup.php', [BENCH_TITLE_PREFIX, BENCH_SELECTOR_PREFIX]);
  return parseJsonLine(out, 'bench-cleanup');
}

function splitDialectHtml(dialectHtml) {
  const match = dialectHtml.match(/^\s*<style[^>]*>([\s\S]*?)<\/style>\s*/i);
  if (!match) {
    return { css: '', html: dialectHtml.trim() };
  }
  return {
    css: match[1].trim(),
    html: dialectHtml.slice(match[0].length).trim(),
  };
}

function escapeRegExp(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Clone every CSS rule that references `.oldClass` so `.newClass` inherits identical
 * base, pseudo, and responsive rules before applying the single-element defect mutation.
 */
function cloneCssClassRules(cssText, oldClass, newClass) {
  if (!cssText || !oldClass || !newClass || oldClass === newClass) return cssText;
  const re = new RegExp(`\\.${escapeRegExp(oldClass)}(?![A-Za-z0-9_-])`, 'g');
  const lines = cssText.split(/\r?\n/);
  const additions = [];
  for (const line of lines) {
    if (re.test(line)) {
      re.lastIndex = 0;
      additions.push(line.replace(re, `.${newClass}`));
    }
  }
  if (additions.length === 0) return cssText;
  return `${cssText}\n${additions.join('\n')}`;
}

function parseDecls(declStr) {
  const map = new Map();
  let cur = '';
  let depth = 0;
  const parts = [];
  for (let i = 0; i < declStr.length; i++) {
    const ch = declStr[i];
    if (ch === '(') depth++;
    else if (ch === ')' && depth > 0) depth--;
    if (ch === ';' && depth === 0) {
      parts.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  if (cur.trim()) parts.push(cur);
  for (const part of parts) {
    const colon = part.indexOf(':');
    if (colon <= 0) continue;
    const prop = part.slice(0, colon).trim().toLowerCase();
    const val = part.slice(colon + 1).trim();
    if (prop) map.set(prop, val);
  }
  return map;
}

function serializeDecls(map) {
  return Array.from(map.entries())
    .map(([k, v]) => `${k}:${v}`)
    .join(';');
}

function splitCssBoxTokens(val) {
  const tokens = [];
  let cur = '';
  let depth = 0;
  for (let i = 0; i < val.length; i++) {
    const ch = val[i];
    if (ch === '(') depth++;
    else if (ch === ')' && depth > 0) depth--;
    if (/\s/.test(ch) && depth === 0) {
      if (cur) {
        tokens.push(cur);
        cur = '';
      }
    } else {
      cur += ch;
    }
  }
  if (cur) tokens.push(cur);
  if (tokens.length === 1) return [tokens[0], tokens[0], tokens[0], tokens[0]];
  if (tokens.length === 2) return [tokens[0], tokens[1], tokens[0], tokens[1]];
  if (tokens.length === 3) return [tokens[0], tokens[1], tokens[2], tokens[1]];
  if (tokens.length >= 4) return [tokens[0], tokens[1], tokens[2], tokens[3]];
  return null;
}

function expandBoxShorthandIfNeeded(declMap, incomingProps) {
  for (const box of ['padding', 'margin']) {
    const touchesSide = incomingProps.some((p) => p.startsWith(`${box}-`));
    if (touchesSide && declMap.has(box)) {
      const vals = splitCssBoxTokens(declMap.get(box));
      declMap.delete(box);
      if (vals) {
        const sides = [`${box}-top`, `${box}-right`, `${box}-bottom`, `${box}-left`];
        for (let i = 0; i < 4; i++) {
          if (!declMap.has(sides[i])) declMap.set(sides[i], vals[i]);
        }
      }
    }
  }
  if (incomingProps.includes('background-color') && declMap.has('background')) {
    declMap.delete('background');
  }
}

/**
 * Merge declarations for `.cls` per Oxygen breakpoint (base, 1119, 1023, 767, 479)
 * without ever creating duplicate selector blocks for the same breakpoint, preserving
 * all unrelated properties and emitting breakpoints in strict descending max-width order.
 */
function mergeClassBreakpointRules(cssText, cls, bpDeclsMap) {
  const escaped = escapeRegExp(cls);
  const baseRe = new RegExp(`^\\s*\\.${escaped}\\s*\\{([^{}]*)\\}\\s*$`);
  const mediaRe = new RegExp(
    `^\\s*@media\\s*\\(\\s*max-width\\s*:\\s*(\\d+)px\\s*\\)\\s*\\{\\s*\\.${escaped}\\s*\\{([^{}]*)\\}\\s*\\}\\s*$`
  );

  const existingByBp = new Map(); // 'base' | '1119' | '1023' | '767' | '479' -> Map<prop, val>
  const keptLines = [];

  for (const line of cssText.split(/\r?\n/)) {
    const bm = line.match(baseRe);
    if (bm) {
      const m = existingByBp.get('base') || new Map();
      for (const [k, v] of parseDecls(bm[1])) m.set(k, v);
      existingByBp.set('base', m);
      continue;
    }
    const mm = line.match(mediaRe);
    if (mm) {
      const bp = mm[1];
      const m = existingByBp.get(bp) || new Map();
      for (const [k, v] of parseDecls(mm[2])) m.set(k, v);
      existingByBp.set(bp, m);
      continue;
    }
    keptLines.push(line);
  }

  for (const [bp, decls] of Object.entries(bpDeclsMap)) {
    const m = existingByBp.get(bp) || new Map();
    const keys = Object.keys(decls).map((k) => k.toLowerCase());
    expandBoxShorthandIfNeeded(m, keys);
    for (const [k, v] of Object.entries(decls)) {
      m.set(k.toLowerCase(), v);
    }
    existingByBp.set(bp, m);
  }

  const bpOrder = ['base', '1119', '1023', '767', '479'];
  const otherBps = Array.from(existingByBp.keys())
    .filter((k) => !bpOrder.includes(k))
    .sort((a, b) => Number(b) - Number(a));
  const orderedKeys = ['base', ...otherBps, '1119', '1023', '767', '479'];

  const emitted = [];
  for (const bp of orderedKeys) {
    const m = existingByBp.get(bp);
    if (!m || m.size === 0) continue;
    const body = serializeDecls(m);
    if (bp === 'base') {
      emitted.push(`.${cls}{${body}}`);
    } else {
      emitted.push(`@media (max-width: ${bp}px){.${cls}{${body}}}`);
    }
  }

  return `${keptLines.join('\n')}\n${emitted.join('\n')}`;
}

function leftoverTouchesClassProps(leftoverCss, cls, props) {
  if (!leftoverCss) return false;
  const re = new RegExp(`\\.${escapeRegExp(cls)}(?![A-Za-z0-9_-])`);
  for (const line of leftoverCss.split(/\r?\n/)) {
    if (!re.test(line)) continue;
    for (const p of props) {
      if (line.toLowerCase().includes(`${p.toLowerCase()}:`)) return true;
    }
  }
  return false;
}

function compileSinglePage(sourceHtmlPath, outDir, prefix) {
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });
  execOrThrow('node', [
    path.join(REPO_ROOT, 'bin', 'ohc-compile.cjs'),
    sourceHtmlPath,
    '--out',
    outDir,
    '--host-reset=modern',
    '--prefix',
    prefix,
  ]);
  const dialectHtml = fs.readFileSync(path.join(outDir, 'dialect.html'), 'utf8');
  const leftoverCss = fs.existsSync(path.join(outDir, 'leftover.css'))
    ? fs.readFileSync(path.join(outDir, 'leftover.css'), 'utf8')
    : '';
  let report = {};
  const reportPath = path.join(outDir, 'report.json');
  if (fs.existsSync(reportPath)) {
    report = JSON.parse(fs.readFileSync(reportPath, 'utf8'));
  }
  const { css, html } = splitDialectHtml(dialectHtml);
  return {
    outDir,
    prefix,
    dialectHtml,
    css,
    html,
    leftoverCss,
    report,
    compiledPath: path.join(outDir, 'compiled.html'),
  };
}

/**
 * Defect blueprints for the 5 holdout pages (6 defects each = 30 total).
 * Global totals:
 * - 10 blockers (2 each of breakpoint_hidden, element_removed, mobile_overflow, broken_link, text_altered[price])
 * - 20 visual covering all remaining catalogue kinds (incl. 1 subtle color_change + 3 clear color_change)
 * - Every page has 6 distinct catalogue kinds (>= 5 required), >= 1 mobile-only, and >= 1 desktop-only defect.
 * - All 6 target elements per page sit in strictly disjoint DOM subtrees.
 */
function buildPageDefectSpecs(rng) {
  const padDelta1 = pick(rng, [18, 20, 22]);
  const padDelta2 = pick(rng, [16, 20, 24]);
  const marginDelta = pick(rng, [16, 20, 24]);

  return {
    '01-tw-fintech': [
      {
        kind: 'text_altered',
        severity: 'blocker',
        scope: 'all',
        widths: WIDTHS.slice(),
        refSelector: '#pricing > div:nth-of-type(2) > div:nth-of-type(2) p:nth-of-type(2)',
        dialectSelector: '#pricing > div:nth-of-type(2) > div:nth-of-type(2) p:nth-of-type(2)',
        textSnippet: '$3,200',
        property: 'textContent',
        properties: ['textContent'],
        mutation: { type: 'replace_text', from: '$3,200', to: '$9,200' },
        description: 'Altered the highlighted Multi-Entity Pro plan price from $3,200/mo to $9,200/mo.',
      },
      {
        kind: 'breakpoint_hidden',
        severity: 'blocker',
        scope: 'mobile-only',
        widths: [600, 390],
        refSelector: '#liquidity table',
        dialectSelector: '#liquidity table',
        textSnippet: 'Meridian North America Inc.',
        property: 'display',
        properties: ['display'],
        mutation: { type: 'media_css', maxWidth: 767, decls: { display: 'none' } },
        description: 'Hid the Subsidiary Liquidity Matrix data table at mobile widths (<=767px).',
      },
      {
        kind: 'spacing_change',
        severity: 'visual',
        scope: 'desktop-only',
        widths: [1440],
        refSelector: '#capabilities article:nth-of-type(2)',
        dialectSelector: '#capabilities article:nth-of-type(2)',
        textSnippet: '13-Week Variance Rolling',
        property: 'padding-top',
        properties: ['padding-top', 'padding-bottom'],
        mutation: { type: 'desktop_only_delta', props: ['padding-top', 'padding-bottom'], deltaPx: padDelta1 },
        description: `Increased top and bottom padding by +${padDelta1}px on the "13-Week Variance Rolling" feature card at desktop width (1440px) only.`,
      },
      {
        kind: 'color_change',
        severity: 'visual',
        scope: 'all',
        widths: WIDTHS.slice(),
        subtle: true,
        refSelector: 'header > div > div > a[href="#pricing"]',
        dialectSelector: 'header > div > div > a[href="#pricing"]',
        textSnippet: 'Book a treasury walk-through',
        property: 'background-color',
        properties: ['background-color'],
        mutation: { type: 'base_css', decls: { 'background-color': 'rgb(41, 105, 122)' } },
        description: 'Subtle color shift (moderate delta-E) on the header primary CTA button background from teal (#0f766e) to slate-cyan (#29697a).',
      },
      {
        kind: 'typography_change',
        severity: 'visual',
        scope: 'all',
        widths: WIDTHS.slice(),
        refSelector: '#capabilities h2',
        dialectSelector: '#capabilities h2',
        textSnippet: 'Built for finance teams that outgrew fragile CSV macros.',
        property: 'font-size',
        properties: ['font-size', 'font-weight'],
        mutation: { type: 'base_css', decls: { 'font-size': '19px', 'font-weight': '400' } },
        description: 'Reduced the Core Architecture H2 heading from 30px/800 to 19px/400.',
      },
      {
        kind: 'decoration_removed',
        severity: 'visual',
        scope: 'all',
        widths: WIDTHS.slice(),
        refSelector: '#pricing > div:nth-of-type(2) > div:nth-of-type(1)',
        dialectSelector: '#pricing > div:nth-of-type(2) > div:nth-of-type(1)',
        textSnippet: 'Growth Treasury',
        property: 'border-radius',
        properties: ['border-radius', 'box-shadow'],
        mutation: { type: 'base_css', decls: { 'border-radius': '0px', 'box-shadow': 'none' } },
        description: 'Removed border-radius (16px -> 0px) and box-shadow on the Growth Treasury pricing card.',
      },
    ],

    '02-tw-dark-devtools': [
      {
        kind: 'mobile_overflow',
        severity: 'blocker',
        scope: 'mobile-only',
        widths: [390],
        refSelector: '#proof blockquote:nth-of-type(2)',
        dialectSelector: '#proof blockquote:nth-of-type(2)',
        textSnippet: 'Devon Okafor',
        property: 'width',
        properties: ['width', 'overflow-x'],
        mutation: { type: 'media_css', maxWidth: 479, decls: { width: '560px', 'min-width': '560px' } },
        description: 'Forced fixed 560px width on the second testimonial card at <=479px, causing horizontal overflow at 390px.',
      },
      {
        kind: 'broken_link',
        severity: 'blocker',
        scope: 'all',
        widths: WIDTHS.slice(),
        refSelector: '#hero section a[href="#features"]',
        dialectSelector: '#hero section a[href="#features"]',
        textSnippet: 'Read storage whitepaper',
        property: 'href',
        properties: ['href'],
        mutation: { type: 'set_attr', attr: 'href', from: '#features', to: 'https://broken-target.example/missing-whitepaper-404' },
        description: 'Changed hero secondary CTA link href from "#features" to a broken 404 URL.',
      },
      {
        kind: 'layout_breakpoint',
        severity: 'visual',
        scope: 'desktop-only',
        widths: [1440],
        refSelector: '#features > div',
        dialectSelector: '#features > div',
        textSnippet: 'eBPF Zero-Code Probes',
        property: 'grid-template-columns',
        properties: ['grid-template-columns'],
        mutation: { type: 'desktop_only_css', decls: { 'grid-template-columns': '1fr' } },
        description: 'Collapsed the 3-column engine feature grid into a single column at desktop width (1440px) only.',
      },
      {
        kind: 'color_change',
        severity: 'visual',
        scope: 'all',
        widths: WIDTHS.slice(),
        subtle: false,
        refSelector: '#plans > div > div:nth-of-type(2)',
        dialectSelector: '#plans > div > div:nth-of-type(2)',
        textSnippet: 'Scale Fleet',
        property: 'background-color',
        properties: ['background-color'],
        mutation: { type: 'base_css', decls: { 'background-color': 'rgb(159, 18, 57)' } },
        description: 'Changed the Scale Fleet highlighted pricing card background from dark navy (#102235) to crimson (#9f1239).',
      },
      {
        kind: 'missing_media',
        severity: 'visual',
        scope: 'all',
        widths: WIDTHS.slice(),
        refSelector: 'header a[href="#hero"] img',
        dialectSelector: 'header a[href="#hero"] img',
        textSnippet: '',
        altText: 'Kestrel logo',
        containerTextSnippet: 'Kestrel Trace',
        property: 'img',
        properties: ['img', 'src'],
        mutation: { type: 'remove_element' },
        description: 'Removed the Kestrel logo image from the site header brand link.',
      },
      {
        kind: 'alignment_change',
        severity: 'visual',
        scope: 'all',
        widths: WIDTHS.slice(),
        refSelector: '#proof h2',
        dialectSelector: '#proof h2',
        textSnippet: 'Trusted by infrastructure teams running 24/7 systems',
        property: 'text-align',
        properties: ['text-align'],
        mutation: { type: 'base_css', decls: { 'text-align': 'right' } },
        description: 'Changed alignment of the customer testimonials H2 heading from left/start to right-aligned.',
      },
    ],

    '05-tw-edtech': [
      {
        kind: 'text_altered',
        severity: 'blocker',
        scope: 'all',
        widths: WIDTHS.slice(),
        refSelector: '#tuition > div > div:nth-of-type(2) > p:nth-of-type(1)',
        dialectSelector: '#tuition > div > div:nth-of-type(2) > p:nth-of-type(1)',
        textSnippet: '$1,950',
        property: 'textContent',
        properties: ['textContent'],
        mutation: { type: 'replace_text', from: '$1,950', to: '$5,950' },
        description: 'Altered the Live Mentor Cohort tuition price from $1,950 to $5,950.',
      },
      {
        kind: 'element_removed',
        severity: 'blocker',
        scope: 'all',
        widths: WIDTHS.slice(),
        refSelector: '#alumni blockquote:nth-of-type(3)',
        dialectSelector: '#alumni blockquote:nth-of-type(3)',
        textSnippet: 'Tessa Lindstrom',
        property: 'element',
        properties: ['element'],
        mutation: { type: 'remove_element' },
        description: 'Removed the third alumni testimonial card (Tessa Lindstrom) completely.',
      },
      {
        kind: 'layout_breakpoint',
        severity: 'visual',
        scope: 'mobile-only',
        widths: [600, 390],
        refSelector: '#tracks > div:nth-of-type(2)',
        dialectSelector: '#tracks > div:nth-of-type(2)',
        textSnippet: 'Storage Engines from Scratch',
        property: 'grid-template-columns',
        properties: ['grid-template-columns'],
        mutation: { type: 'media_css', maxWidth: 767, decls: { 'grid-template-columns': 'repeat(3, minmax(0, 1fr))' } },
        description: 'Forced the curriculum tracks grid to stay 3 columns wide at mobile widths (<=767px) instead of stacking.',
      },
      {
        kind: 'typography_change',
        severity: 'visual',
        scope: 'desktop-only',
        widths: [1440],
        refSelector: '#top > section:first-of-type h1',
        dialectSelector: '#top > section:first-of-type h1',
        textSnippet: 'Ship real distributed systems with staff engineers reviewing every pull request.',
        property: 'font-size',
        properties: ['font-size'],
        mutation: { type: 'desktop_only_css', decls: { 'font-size': '28px' } },
        description: 'Shrank the hero H1 display heading from 48px to 28px at desktop width (1440px) only.',
      },
      {
        kind: 'color_change',
        severity: 'visual',
        scope: 'all',
        widths: WIDTHS.slice(),
        subtle: false,
        refSelector: '#top > section:first-of-type a[href="#tuition"]',
        dialectSelector: '#top > section:first-of-type a[href="#tuition"]',
        textSnippet: 'Reserve cohort seat',
        property: 'background-color',
        properties: ['background-color'],
        mutation: { type: 'base_css', decls: { 'background-color': 'rgb(37, 99, 235)' } },
        description: 'Changed the hero "Reserve cohort seat" CTA button background from marigold (#d97706) to royal blue (#2563eb).',
      },
      {
        kind: 'spacing_change',
        severity: 'visual',
        scope: 'all',
        widths: WIDTHS.slice(),
        refSelector: '#faq details:nth-of-type(2)',
        dialectSelector: '#faq details:nth-of-type(2)',
        textSnippet: 'Do you provide itemized receipts for company L&D budgets?',
        property: 'margin-top',
        properties: ['margin-top'],
        mutation: { type: 'base_delta', props: ['margin-top'], deltaPx: marginDelta },
        description: `Added +${marginDelta}px extra top margin to the second Admissions FAQ disclosure item.`,
      },
    ],

    '07-css-architecture': [
      {
        kind: 'breakpoint_hidden',
        severity: 'blocker',
        scope: 'mobile-only',
        widths: [600, 390],
        refSelector: '#voices blockquote:nth-of-type(2)',
        dialectSelector: '#voices blockquote:nth-of-type(2)',
        textSnippet: 'Prof. Malcolm Reid',
        property: 'display',
        properties: ['display'],
        mutation: { type: 'media_css', maxWidth: 767, decls: { display: 'none' } },
        description: 'Hid the second client quote (Prof. Malcolm Reid) at mobile widths (<=767px).',
      },
      {
        kind: 'broken_link',
        severity: 'blocker',
        scope: 'all',
        widths: WIDTHS.slice(),
        refSelector: '#top > section:first-of-type a[href="#disciplines"]',
        dialectSelector: '#top > section:first-of-type a[href="#disciplines"]',
        textSnippet: 'Explore practice areas',
        property: 'href',
        properties: ['href'],
        mutation: { type: 'set_attr', attr: 'href', from: '#disciplines', to: 'https://broken-target.example/missing-practice-404' },
        description: 'Changed hero "Explore practice areas" link href from "#disciplines" to a broken 404 URL.',
      },
      {
        kind: 'spacing_change',
        severity: 'visual',
        scope: 'desktop-only',
        widths: [1440],
        refSelector: '#commission article:nth-of-type(2)',
        dialectSelector: '#commission article:nth-of-type(2)',
        textSnippet: 'Warehouse Overbuilds',
        property: 'padding-top',
        properties: ['padding-top', 'padding-bottom'],
        mutation: { type: 'desktop_only_delta', props: ['padding-top', 'padding-bottom'], deltaPx: padDelta2 },
        description: `Increased top and bottom padding by +${padDelta2}px on the "Warehouse Overbuilds" discipline card at desktop width (1440px) only.`,
      },
      {
        kind: 'text_altered',
        severity: 'visual',
        scope: 'all',
        widths: WIDTHS.slice(),
        refSelector: '#top > section:first-of-type a[href="#studio-brief"]',
        dialectSelector: '#top > section:first-of-type a[href="#studio-brief"]',
        textSnippet: 'Submit project brief',
        property: 'textContent',
        properties: ['textContent'],
        mutation: { type: 'replace_text', from: 'Submit project brief', to: 'Download studio brochure' },
        description: 'Altered the hero primary CTA label from "Submit project brief" to "Download studio brochure".',
      },
      {
        kind: 'decoration_removed',
        severity: 'visual',
        scope: 'all',
        widths: WIDTHS.slice(),
        refSelector: '#selected-works article:nth-of-type(3)',
        dialectSelector: '#selected-works article:nth-of-type(3)',
        textSnippet: 'Kockums Hall Overbuild',
        property: 'border-radius',
        properties: ['border-radius', 'box-shadow'],
        mutation: { type: 'base_css', decls: { 'border-radius': '0px', 'box-shadow': 'none' } },
        description: 'Removed border-radius (12px -> 0px) and box-shadow on the "Kockums Hall Overbuild" card.',
      },
      {
        kind: 'missing_media',
        severity: 'visual',
        scope: 'all',
        widths: WIDTHS.slice(),
        refSelector: 'header a.vl-brand img',
        dialectSelector: 'header a[href="#top"] img',
        textSnippet: '',
        altText: 'Veld and Lind mark',
        containerTextSnippet: 'Veld & Lind',
        property: 'img',
        properties: ['img', 'src'],
        mutation: { type: 'remove_element' },
        description: 'Removed the Veld & Lind brand emblem image from the sticky header.',
      },
    ],

    '08-css-energy': [
      {
        kind: 'mobile_overflow',
        severity: 'blocker',
        scope: 'mobile-only',
        widths: [390],
        refSelector: '#faq details:nth-of-type(2)',
        dialectSelector: '#faq details:nth-of-type(2)',
        textSnippet: 'What happens if our plant internet link goes offline?',
        property: 'width',
        properties: ['width', 'overflow-x'],
        mutation: { type: 'media_css', maxWidth: 479, decls: { width: '560px', 'min-width': '560px' } },
        description: 'Forced fixed 560px width on the second Deployment FAQ card at <=479px, causing horizontal overflow at 390px.',
      },
      {
        kind: 'element_removed',
        severity: 'blocker',
        scope: 'all',
        widths: WIDTHS.slice(),
        refSelector: '#pricing .sg-pricing > div:nth-of-type(3)',
        dialectSelector: '#pricing > div > div > div:nth-of-type(3)',
        textSnippet: 'Utility & IPP',
        property: 'element',
        properties: ['element'],
        mutation: { type: 'remove_element' },
        description: 'Removed the "Utility & IPP" pricing tier card completely.',
      },
      {
        kind: 'layout_breakpoint',
        severity: 'visual',
        scope: 'desktop-only',
        widths: [1440],
        refSelector: '#platform .sg-features',
        dialectSelector: '#platform > div > div',
        textSnippet: 'Satellite Cloud Nowcasting',
        property: 'grid-template-columns',
        properties: ['grid-template-columns'],
        mutation: { type: 'desktop_only_css', decls: { 'grid-template-columns': '1fr' } },
        description: 'Collapsed the 3-column energy features grid into 1 column at desktop width (1440px) only.',
      },
      {
        kind: 'color_change',
        severity: 'visual',
        scope: 'all',
        widths: WIDTHS.slice(),
        subtle: false,
        refSelector: '#top > section:first-of-type a[href="#pricing"]',
        dialectSelector: '#top > section:first-of-type a[href="#pricing"]',
        textSnippet: 'Start 60-day site trial',
        property: 'background-color',
        properties: ['background-color'],
        mutation: { type: 'base_css', decls: { 'background-color': 'rgb(147, 51, 234)' } },
        description: 'Changed the hero "Start 60-day site trial" button background from solar gold (#e09f1f) to purple (#9333ea).',
      },
      {
        kind: 'typography_change',
        severity: 'visual',
        scope: 'all',
        widths: WIDTHS.slice(),
        refSelector: '#sites h2',
        dialectSelector: '#sites h2',
        textSnippet: 'Verified commercial microgrid benchmarks',
        property: 'font-size',
        properties: ['font-size', 'font-weight'],
        mutation: { type: 'base_css', decls: { 'font-size': '20px', 'font-weight': '400' } },
        description: 'Reduced the microgrid benchmarks H2 heading from ~35px/700 to 20px/400.',
      },
      {
        kind: 'alignment_change',
        severity: 'visual',
        scope: 'all',
        widths: WIDTHS.slice(),
        refSelector: '#pricing h2',
        dialectSelector: '#pricing h2',
        textSnippet: 'Site-based dispatch licensing',
        property: 'text-align',
        properties: ['text-align'],
        mutation: { type: 'base_css', decls: { 'text-align': 'right' } },
        description: 'Changed alignment of the pricing section H2 heading from left/start to right-aligned.',
      },
    ],
  };
}

/**
 * Verify every reference_locator selector matches exactly 1 element in the original holdout HTML,
 * and measure baseline computed styles on the compiled clean page across all 5 widths.
 */
async function measureCleanBaselines(browser, pageId, sourceHtmlPath, compiledPath, defects) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  try {
    // 1. Validate reference_locator on original holdout HTML
    const refPage = await ctx.newPage();
    await refPage.goto(`file://${sourceHtmlPath}`, { waitUntil: 'networkidle' });
    await refPage.waitForTimeout(150);

    const refChecks = await refPage.evaluate((defs) => {
      const nodes = [];
      const info = [];
      for (const d of defs) {
        const matches = Array.from(document.querySelectorAll(d.refSelector));
        if (matches.length !== 1) {
          throw new Error(`Reference selector "${d.refSelector}" matched ${matches.length} elements (expected 1)`);
        }
        const el = matches[0];
        const text = (el.textContent || '').replace(/\s+/g, ' ').trim();
        if (d.textSnippet && !text.includes(d.textSnippet)) {
          throw new Error(`Reference element "${d.refSelector}" missing expected snippet "${d.textSnippet}" (got "${text.slice(0, 80)}")`);
        }
        nodes.push(el);
        info.push({
          tag: el.tagName.toLowerCase(),
          text: text.slice(0, 100),
          href: el.getAttribute('href'),
          alt: el.getAttribute('alt'),
        });
      }
      // Verify all 6 targets are strictly non-overlapping (disjoint subtrees)
      for (let i = 0; i < nodes.length; i++) {
        for (let j = i + 1; j < nodes.length; j++) {
          if (nodes[i] === nodes[j] || nodes[i].contains(nodes[j]) || nodes[j].contains(nodes[i])) {
            throw new Error(`Overlapping defect targets: ${defs[i].refSelector} and ${defs[j].refSelector}`);
          }
        }
      }
      return info;
    }, defects);
    await refPage.close();

    // 2. Measure clean compiled HTML computed styles at all 5 widths
    const cmpPage = await ctx.newPage();
    await cmpPage.goto(`file://${compiledPath}`, { waitUntil: 'load' });
    await cmpPage.waitForTimeout(150);

    const byWidth = {};
    for (const w of WIDTHS) {
      await cmpPage.setViewportSize({ width: w, height: 900 });
      await cmpPage.evaluate(() => { void document.documentElement.offsetHeight; });
      byWidth[w] = await cmpPage.evaluate((defs) => {
        const root = document.querySelector('main#oxy-main') || document.body;
        return defs.map((d) => {
          const el = root.querySelector(d.dialectSelector);
          if (!el) return null;
          const cs = getComputedStyle(el);
          return {
            tag: el.tagName.toLowerCase(),
            className: el.getAttribute('class') || '',
            href: el.getAttribute('href'),
            alt: el.getAttribute('alt'),
            text: (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 120),
            styles: {
              'padding-top': cs.paddingTop,
              'padding-bottom': cs.paddingBottom,
              'margin-top': cs.marginTop,
              gap: cs.gap,
              color: cs.color,
              'background-color': cs.backgroundColor,
              'font-size': cs.fontSize,
              'font-weight': cs.fontWeight,
              display: cs.display,
              'grid-template-columns': cs.gridTemplateColumns,
              'flex-direction': cs.flexDirection,
              width: cs.width,
              'border-radius': cs.borderTopLeftRadius,
              'box-shadow': cs.boxShadow,
              'text-align': cs.textAlign,
              'justify-content': cs.justifyContent,
            },
          };
        });
      }, defects);
    }
    await cmpPage.close();

    for (let i = 0; i < defects.length; i++) {
      if (!byWidth[1440][i]) {
        throw new Error(`[${pageId}] Dialect selector "${defects[i].dialectSelector}" not found in compiled HTML`);
      }
    }

    return { refChecks, byWidth };
  } finally {
    await ctx.close();
  }
}

/**
 * Apply the 6 defects to the compiled dialect HTML + CSS cleanly via Chromium DOM serialization
 * so HTML tags, attributes, SVGs, and text nodes are mutated with zero regex fragility.
 */
async function applyDefectsToDialect(browser, compiled, defects, baselineByWidth, rng) {
  let css = compiled.css;
  let leftoverCss = compiled.leftoverCss;
  const prefix = compiled.prefix;

  const ctx = await browser.newContext();
  let mutatedHtml;
  const truthRecords = [];

  try {
    const page = await ctx.newPage();
    await page.setContent(`<div id="__ohc_stage__">${compiled.html}</div>`);

    const leftoverRulesToAppend = [];

    for (let i = 0; i < defects.length; i++) {
      const d = defects[i];
      const base1440 = baselineByWidth[1440][i];
      const m = d.mutation;

      // Determine new neutral single class name for CSS-based mutations
      const newClass = `${prefix}item-${randomSlug5(rng)}`;
      const beforeSummary = {};
      const afterSummary = {};

      if (m.type === 'remove_element') {
        const res = await page.evaluate((sel) => {
          const stage = document.getElementById('__ohc_stage__');
          const el = stage.querySelector(sel);
          if (!el) throw new Error(`Dialect selector missing during remove: ${sel}`);
          const snap = {
            tag: el.tagName.toLowerCase(),
            alt: el.getAttribute('alt') || null,
            text: (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 80),
          };
          el.remove();
          return snap;
        }, d.dialectSelector);
        beforeSummary.value = res.alt ? `<${res.tag} alt="${res.alt}">` : `<${res.tag}> "${res.text}"`;
        afterSummary.value = '(removed)';
      } else if (m.type === 'replace_text') {
        const res = await page.evaluate(({ sel, from, to }) => {
          const stage = document.getElementById('__ohc_stage__');
          const el = stage.querySelector(sel);
          if (!el) throw new Error(`Dialect selector missing during replace_text: ${sel}`);
          const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
          let replaced = false;
          let node;
          while ((node = walker.nextNode())) {
            if (node.nodeValue && node.nodeValue.includes(from)) {
              node.nodeValue = node.nodeValue.replace(from, to);
              replaced = true;
              break;
            }
          }
          if (!replaced) {
            throw new Error(`Could not find text "${from}" inside "${sel}"`);
          }
          return (el.textContent || '').replace(/\s+/g, ' ').trim();
        }, { sel: d.dialectSelector, from: m.from, to: m.to });
        beforeSummary.value = m.from;
        afterSummary.value = m.to;
        afterSummary.fullText = res;
      } else if (m.type === 'set_attr') {
        await page.evaluate(({ sel, attr, to }) => {
          const stage = document.getElementById('__ohc_stage__');
          const el = stage.querySelector(sel);
          if (!el) throw new Error(`Dialect selector missing during set_attr: ${sel}`);
          el.setAttribute(attr, to);
        }, { sel: d.dialectSelector, attr: m.attr, to: m.to });
        beforeSummary.value = m.from;
        afterSummary.value = m.to;
      } else {
        // CSS mutation: isolate this single element into a cloned single neutral class
        const oldClasses = await page.evaluate(({ sel, freshClass }) => {
          const stage = document.getElementById('__ohc_stage__');
          const el = stage.querySelector(sel);
          if (!el) throw new Error(`Dialect selector missing during css mutation: ${sel}`);
          const existing = (el.getAttribute('class') || '').trim().split(/\s+/).filter(Boolean);
          el.setAttribute('class', freshClass);
          return existing;
        }, { sel: d.dialectSelector, freshClass: newClass });

        for (const oldCls of oldClasses) {
          css = cloneCssClassRules(css, oldCls, newClass);
          leftoverCss = cloneCssClassRules(leftoverCss, oldCls, newClass);
        }

        if (m.type === 'base_css') {
          const props = Object.keys(m.decls);
          css = mergeClassBreakpointRules(css, newClass, { base: m.decls });
          if (leftoverTouchesClassProps(leftoverCss, newClass, props)) {
            const declStr = Object.entries(m.decls).map(([k, v]) => `${k}:${v}`).join(';');
            leftoverRulesToAppend.push(`.${newClass}{${declStr}}`);
          }
          beforeSummary.value = base1440.styles[d.property];
          afterSummary.value = m.decls[d.property];
        } else if (m.type === 'base_delta') {
          const decls = {};
          for (const prop of m.props) {
            const cur = parseFloat(base1440.styles[prop] || '0') || 0;
            decls[prop] = `${Math.max(0, Math.round(cur + m.deltaPx))}px`;
          }
          css = mergeClassBreakpointRules(css, newClass, { base: decls });
          if (leftoverTouchesClassProps(leftoverCss, newClass, m.props)) {
            const declStr = Object.entries(decls).map(([k, v]) => `${k}:${v}`).join(';');
            leftoverRulesToAppend.push(`.${newClass}{${declStr}}`);
          }
          beforeSummary.value = base1440.styles[d.property];
          afterSummary.value = decls[d.property];
        } else if (m.type === 'media_css') {
          const props = Object.keys(m.decls);
          css = mergeClassBreakpointRules(css, newClass, { [String(m.maxWidth)]: m.decls });
          if (leftoverTouchesClassProps(leftoverCss, newClass, props)) {
            const declStr = Object.entries(m.decls).map(([k, v]) => `${k}:${v}`).join(';');
            leftoverRulesToAppend.push(`@media (max-width: ${m.maxWidth}px){.${newClass}{${declStr}}}`);
          }
          const refW = d.widths[0];
          beforeSummary.value = baselineByWidth[refW][i].styles[d.property];
          afterSummary.value = m.decls[d.property];
        } else if (m.type === 'desktop_only_css' || m.type === 'desktop_only_delta') {
          const baseDecls = {};
          const propsToMutate = m.type === 'desktop_only_delta' ? m.props : Object.keys(m.decls);
          for (const prop of propsToMutate) {
            if (m.type === 'desktop_only_delta') {
              const cur = parseFloat(base1440.styles[prop] || '0') || 0;
              baseDecls[prop] = `${Math.max(0, Math.round(cur + m.deltaPx))}px`;
            } else {
              baseDecls[prop] = m.decls[prop];
            }
          }

          if (leftoverTouchesClassProps(leftoverCss, newClass, propsToMutate)) {
            // Tailwind min-width rules live in leftoverCss (loaded after selectors.css);
            // add a clean @media (min-width: 1120px) override in leftoverCss so 1440px mutates while <=1100px stays identical.
            const declStr = Object.entries(baseDecls).map(([k, v]) => `${k}:${v}`).join(';');
            leftoverRulesToAppend.push(`@media (min-width: 1120px){.${newClass}{${declStr}}}`);
          } else {
            const bpDeclsMap = { base: baseDecls };
            const bpStops = [
              { width: 1100, bp: '1119' },
              { width: 900, bp: '1023' },
              { width: 600, bp: '767' },
              { width: 390, bp: '479' },
            ];
            let prevRestored = null;
            for (const stop of bpStops) {
              const restoreDecls = {};
              for (const prop of propsToMutate) {
                let cleanVal = baselineByWidth[stop.width][i].styles[prop];
                if (prop === 'grid-template-columns' && cleanVal && cleanVal !== 'none') {
                  const trackCount = cleanVal.trim().split(/\s+/).length;
                  cleanVal = trackCount > 1 ? `repeat(${trackCount}, minmax(0px, 1fr))` : '1fr';
                }
                restoreDecls[prop] = cleanVal;
              }
              const declKey = JSON.stringify(restoreDecls);
              if (declKey !== prevRestored) {
                bpDeclsMap[stop.bp] = restoreDecls;
                prevRestored = declKey;
              }
            }
            css = mergeClassBreakpointRules(css, newClass, bpDeclsMap);
          }

          beforeSummary.value = base1440.styles[d.property];
          afterSummary.value = baseDecls[d.property];
        }
      }

      truthRecords.push({
        kind: d.kind,
        severity: d.severity,
        scope: d.scope,
        subtle: Boolean(d.subtle),
        description: d.description,
        reference_locator: {
          css: d.refSelector,
          text_snippet: d.textSnippet || d.containerTextSnippet || '',
          alt: d.altText || undefined,
          tag: base1440.tag,
        },
        property: d.property,
        properties: d.properties,
        before: beforeSummary.value,
        after: afterSummary.value,
        widths: d.widths,
        _verify: {
          dialectSelector: d.dialectSelector,
          textSnippet: d.textSnippet,
          containerTextSnippet: d.containerTextSnippet || '',
          altText: d.altText || '',
          mutation: d.mutation,
        },
      });
    }

    if (leftoverRulesToAppend.length > 0) {
      leftoverCss = leftoverCss
        ? `${leftoverCss}\n${leftoverRulesToAppend.join('\n')}`
        : leftoverRulesToAppend.join('\n');
    }

    mutatedHtml = await page.evaluate(() => document.getElementById('__ohc_stage__').innerHTML.trim());
  } finally {
    await ctx.close();
  }

  return {
    css,
    html: mutatedHtml,
    leftoverCss,
    report: compiled.report,
    prefix,
    truthRecords,
  };
}

function importPayloadsBatch(opts, jobs) {
  const localPayloadsDir = path.join(SCRATCH_DIR, 'payloads');
  fs.rmSync(localPayloadsDir, { recursive: true, force: true });
  fs.mkdirSync(localPayloadsDir, { recursive: true });

  for (const j of jobs) {
    const payload = {
      title: j.title,
      html: j.html,
      css: j.css,
      leftoverCss: j.leftoverCss || '',
      report: j.report || {},
      prefix: j.prefix,
    };
    fs.writeFileSync(path.join(localPayloadsDir, `${j.slug}.json`), JSON.stringify(payload));
  }

  execOrThrow('rsync', ['-az', '--delete', `${localPayloadsDir}/`, `${opts.host}:/tmp/ohc-live/bench-payloads/`]);
  execOrThrow('ssh', [opts.host, 'chmod -R a+rX /tmp/ohc-live/bench-payloads']);

  const results = [];
  for (const j of jobs) {
    const remotePayload = `/tmp/ohc-live/bench-payloads/${j.slug}.json`;
    const stdout = runWpEvalFile(opts, '/tmp/ohc-live/import-case.php', [remotePayload]);
    const parsed = parseJsonLine(stdout, j.slug);
    if (!parsed.ok || !parsed.result || !parsed.result.success) {
      throw new Error(`Import failed for ${j.slug} (${j.title}): ${parsed.error || parsed.publishError || (parsed.result && parsed.result.error) || 'unknown'}`);
    }
    results.push({
      ...j,
      postId: parsed.result.postId,
      permalink: parsed.permalink || parsed.result.viewUrl,
      counts: parsed.result.counts || {},
      vendorWarnings: parsed.result.vendorWarnings || [],
    });
  }
  return results;
}

/**
 * Snapshot live element state for each defect on a live URL across all 5 widths.
 * Locates targets strictly by semantic DOM structure/text/alt/href inside main#oxy-main (no class names).
 */
async function captureLiveDefectSignals(browser, liveUrl, truthRecords) {
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    ignoreHTTPSErrors: true,
    javaScriptEnabled: true,
  });
  try {
    const page = await ctx.newPage();
    await page.goto(liveUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
    await page.evaluate(() => (document.fonts ? document.fonts.ready : true)).catch(() => {});

    const byWidth = {};
    for (const w of WIDTHS) {
      await page.setViewportSize({ width: w, height: 900 });
      await page.evaluate(() => { void document.documentElement.offsetHeight; });
      await page.waitForTimeout(60);

      byWidth[w] = await page.evaluate((recs) => {
        const root = document.querySelector('[data-ohc-import]')
          || document.querySelector('main#oxy-main')
          || document.body;
        const pageOverflowPx = document.documentElement.scrollWidth - window.innerWidth;

        function normText(s) {
          return String(s || '').replace(/\s+/g, ' ').trim();
        }

        function findBySnippet(tag, snippet, hrefHint) {
          if (!snippet) return null;
          const candidates = Array.from(root.querySelectorAll(tag || '*')).filter((el) => {
            if (el.closest('script,style')) return false;
            const txt = normText(el.textContent);
            if (!txt.includes(snippet)) return false;
            if (hrefHint && el.tagName.toLowerCase() === 'a') {
              return true;
            }
            return true;
          });
          if (candidates.length === 0) return null;
          // Prefer deepest element matching exact tag or smallest textContent
          candidates.sort((a, b) => normText(a.textContent).length - normText(b.textContent).length);
          return candidates[0];
        }

        const items = recs.map((r) => {
          const v = r._verify;
          let el = null;

          if (r.kind === 'missing_media') {
            el = v.altText ? root.querySelector(`img[alt="${CSS.escape(v.altText)}"]`) : null;
            return {
              found: Boolean(el),
              alt: el ? el.getAttribute('alt') : null,
              rect: el ? { w: Math.round(el.getBoundingClientRect().width), h: Math.round(el.getBoundingClientRect().height) } : null,
              pageOverflowPx,
            };
          }

          if (r.kind === 'text_altered') {
            const fromTxt = v.mutation.from;
            const toTxt = v.mutation.to;
            const hasFrom = normText(root.textContent).includes(fromTxt);
            const hasTo = normText(root.textContent).includes(toTxt);
            el = findBySnippet(r.reference_locator.tag, hasTo ? toTxt : fromTxt);
            return {
              found: Boolean(el),
              hasFrom,
              hasTo,
              text: el ? normText(el.textContent).slice(0, 120) : '',
              pageOverflowPx,
            };
          }

          if (r.kind === 'broken_link') {
            el = findBySnippet('a', v.textSnippet, true);
            return {
              found: Boolean(el),
              href: el ? el.getAttribute('href') : null,
              text: el ? normText(el.textContent).slice(0, 80) : '',
              pageOverflowPx,
            };
          }

          if (r.kind === 'element_removed') {
            el = findBySnippet(r.reference_locator.tag, v.textSnippet) || findBySnippet('*', v.textSnippet);
            return {
              found: Boolean(el),
              hasSnippet: normText(root.textContent).includes(v.textSnippet),
              pageOverflowPx,
            };
          }

          // Structural/style defects: try dialectSelector inside root, fall back to semantic snippet lookup
          try {
            el = root.querySelector(v.dialectSelector);
          } catch {
            el = null;
          }
          if (!el || (v.textSnippet && !normText(el.textContent).includes(v.textSnippet))) {
            // For grid containers (layout_breakpoint), find the closest grid ancestor of the snippet
            if (r.kind === 'layout_breakpoint') {
              const child = findBySnippet('*', v.textSnippet);
              let cur = child;
              while (cur && cur !== root) {
                const d = getComputedStyle(cur).display;
                if (d === 'grid' || d === 'inline-grid') {
                  el = cur;
                  break;
                }
                cur = cur.parentElement;
              }
            } else {
              el = findBySnippet(r.reference_locator.tag, v.textSnippet) || findBySnippet('*', v.textSnippet);
            }
          }

          if (!el) {
            return { found: false, pageOverflowPx };
          }
          const cs = getComputedStyle(el);
          const rect = el.getBoundingClientRect();
          const gtc = cs.gridTemplateColumns || 'none';
          const colCount = gtc && gtc !== 'none' ? gtc.trim().split(/\s+/).length : 0;
          return {
            found: true,
            tag: el.tagName.toLowerCase(),
            rect: {
              w: Math.round(rect.width * 10) / 10,
              h: Math.round(rect.height * 10) / 10,
            },
            pageOverflowPx,
            styles: {
              'padding-top': cs.paddingTop,
              'padding-bottom': cs.paddingBottom,
              'margin-top': cs.marginTop,
              gap: cs.gap,
              color: cs.color,
              'background-color': cs.backgroundColor,
              'font-size': cs.fontSize,
              'font-weight': cs.fontWeight,
              display: cs.display,
              'grid-template-columns': gtc,
              gridColCount: colCount,
              'flex-direction': cs.flexDirection,
              width: cs.width,
              'border-radius': cs.borderTopLeftRadius,
              'box-shadow': cs.boxShadow,
              'text-align': cs.textAlign,
              'justify-content': cs.justifyContent,
            },
          };
        });

        return { pageOverflowPx, items };
      }, truthRecords);
    }
    return byWidth;
  } finally {
    await ctx.close();
  }
}

function verifySingleDefectLive(rec, idx, cleanSignals, defSignals) {
  const expectedWidths = new Set(rec.widths);
  const perWidth = {};
  let allExpectedVisible = true;
  let allUnexpectedClean = true;

  for (const w of WIDTHS) {
    const c = cleanSignals[w].items[idx];
    const d = defSignals[w].items[idx];
    let differs = false;
    let detail = '';

    if (rec.kind === 'missing_media') {
      differs = Boolean(c.found) && !d.found;
      detail = `clean=${c.found} def=${d.found}`;
    } else if (rec.kind === 'element_removed') {
      differs = Boolean(c.hasSnippet) && !d.hasSnippet;
      detail = `clean=${c.hasSnippet} def=${d.hasSnippet}`;
    } else if (rec.kind === 'text_altered') {
      differs = Boolean(c.hasFrom && !c.hasTo && d.hasTo && !d.hasFrom);
      detail = `clean(from=${c.hasFrom},to=${c.hasTo}) def(from=${d.hasFrom},to=${d.hasTo})`;
    } else if (rec.kind === 'broken_link') {
      differs = Boolean(c.found && d.found && c.href !== d.href && d.href === rec.after);
      detail = `clean="${c.href}" def="${d.href}"`;
    } else if (rec.kind === 'breakpoint_hidden') {
      const cVis = Boolean(c.found && c.styles && c.styles.display !== 'none' && c.rect && c.rect.w > 5 && c.rect.h > 5);
      const dVis = Boolean(d.found && d.styles && d.styles.display !== 'none' && d.rect && d.rect.w > 5 && d.rect.h > 5);
      differs = cVis && !dVis;
      detail = `cleanVis=${cVis} defVis=${dVis}`;
    } else if (rec.kind === 'mobile_overflow') {
      const cOv = cleanSignals[w].pageOverflowPx;
      const dOv = defSignals[w].pageOverflowPx;
      differs = dOv >= 20 && cOv <= 2;
      detail = `cleanOv=${cOv}px defOv=${dOv}px`;
    } else if (rec.kind === 'spacing_change') {
      const cv = c.found && c.styles ? parseFloat(c.styles[rec.property] || '0') : NaN;
      const dv = d.found && d.styles ? parseFloat(d.styles[rec.property] || '0') : NaN;
      differs = Number.isFinite(cv) && Number.isFinite(dv) && Math.abs(dv - cv) >= 6;
      detail = `${rec.property}: ${cv}px -> ${dv}px`;
    } else if (rec.kind === 'color_change') {
      const cv = c.found && c.styles ? c.styles[rec.property] : '';
      const dv = d.found && d.styles ? d.styles[rec.property] : '';
      differs = Boolean(cv && dv && cv !== dv);
      detail = `${rec.property}: ${cv} -> ${dv}`;
    } else if (rec.kind === 'typography_change') {
      const cfs = c.found && c.styles ? parseFloat(c.styles['font-size'] || '0') : NaN;
      const dfs = d.found && d.styles ? parseFloat(d.styles['font-size'] || '0') : NaN;
      const cfw = c.found && c.styles ? parseInt(c.styles['font-weight'] || '400', 10) : 400;
      const dfw = d.found && d.styles ? parseInt(d.styles['font-weight'] || '400', 10) : 400;
      differs = (Number.isFinite(cfs) && Number.isFinite(dfs) && Math.abs(dfs - cfs) >= 4) || Math.abs(dfw - cfw) >= 200;
      detail = `fs=${cfs}->${dfs} fw=${cfw}->${dfw}`;
    } else if (rec.kind === 'layout_breakpoint') {
      const cc = c.found && c.styles ? c.styles.gridColCount : -1;
      const dc = d.found && d.styles ? d.styles.gridColCount : -1;
      differs = cc > 0 && dc > 0 && cc !== dc;
      detail = `cols=${cc}->${dc}`;
    } else if (rec.kind === 'decoration_removed') {
      const crad = c.found && c.styles ? parseFloat(c.styles['border-radius'] || '0') : NaN;
      const drad = d.found && d.styles ? parseFloat(d.styles['border-radius'] || '0') : NaN;
      const csh = c.found && c.styles ? c.styles['box-shadow'] : 'none';
      const dsh = d.found && d.styles ? d.styles['box-shadow'] : 'none';
      differs = (Number.isFinite(crad) && Number.isFinite(drad) && Math.abs(drad - crad) >= 4) || (csh !== 'none' && dsh === 'none');
      detail = `rad=${crad}->${drad} sh=${csh === 'none' ? 'none' : 'set'}->${dsh === 'none' ? 'none' : 'set'}`;
    } else if (rec.kind === 'alignment_change') {
      const cv = c.found && c.styles ? c.styles[rec.property] : '';
      const dv = d.found && d.styles ? d.styles[rec.property] : '';
      differs = Boolean(cv && dv && cv !== dv);
      detail = `${rec.property}: ${cv} -> ${dv}`;
    }

    perWidth[w] = { expected: expectedWidths.has(w), differs, detail };
    if (expectedWidths.has(w) && !differs) allExpectedVisible = false;
    if (!expectedWidths.has(w) && differs) allUnexpectedClean = false;
  }

  return {
    verified: allExpectedVisible && allUnexpectedClean,
    allExpectedVisible,
    allUnexpectedClean,
    perWidth,
  };
}

function parseArgs(argv) {
  const opts = {
    cleanup: false,
    seed: DEFAULT_SEED,
    host: 'oxytest.lab',
    wpRoot: '/var/www/wordpress',
    baseUrl: 'https://oxytest.lab',
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--cleanup') opts.cleanup = true;
    else if (a === '--seed') opts.seed = Number.parseInt(argv[++i], 10);
    else if (a === '--host') opts.host = argv[++i];
    else if (a === '--wp-root') opts.wpRoot = argv[++i];
    else if (a === '--base-url') opts.baseUrl = argv[++i].replace(/\/+$/, '');
    else if (a === '-h' || a === '--help') {
      console.log(
        'Usage:\n  node bench/seed-defects.cjs [--seed <int>] [--host oxytest.lab]\n  node bench/seed-defects.cjs --cleanup'
      );
      process.exit(0);
    } else {
      throw new Error(`Unknown option: ${a}`);
    }
  }
  return opts;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));

  if (opts.cleanup) {
    console.log(`Cleaning up ${BENCH_TITLE_PREFIX}* posts and ${BENCH_SELECTOR_PREFIX}* selectors on ${opts.host}...`);
    const summary = runBenchCleanup(opts);
    console.log(JSON.stringify(summary, null, 2));
    return;
  }

  const rng = createRng(opts.seed);
  const index = JSON.parse(fs.readFileSync(path.join(HOLDOUT_DIR, 'index.json'), 'utf8'));
  const defectPageIds = index.defect_seed_ids;
  if (!Array.isArray(defectPageIds) || defectPageIds.length !== 5) {
    throw new Error('bench/holdout/index.json must specify exactly 5 defect_seed_ids');
  }

  fs.mkdirSync(SCRATCH_DIR, { recursive: true });
  fs.mkdirSync(PRIVATE_DIR, { recursive: true });

  console.log('[1/5] Cleaning any previous bench pages and selectors on live site...');
  const preClean = runBenchCleanup(opts);
  console.log(`      Removed ${preClean.cleanedCount} prior bench post(s), ${preClean.forceRemovedSelectors} selector(s).`);

  console.log('[2/5] Compiling all 12 clean holdout pages with frozen compiler...');
  const cleanJobs = [];
  for (let i = 0; i < index.pages.length; i++) {
    const entry = index.pages[i];
    const num = String(i + 1).padStart(2, '0');
    const prefix = `${BENCH_SELECTOR_PREFIX}cl-${num}-`;
    const srcPath = path.join(HOLDOUT_DIR, entry.file);
    const outDir = path.join(SCRATCH_DIR, 'clean', entry.id);
    const compiled = compileSinglePage(srcPath, outDir, prefix);
    cleanJobs.push({
      kind: 'clean_holdout',
      pageId: entry.id,
      slug: `clean-${entry.id}`,
      title: `${BENCH_TITLE_PREFIX}clean-${entry.id}`,
      sourcePath: srcPath,
      relSourcePath: path.relative(REPO_ROOT, srcPath),
      ...compiled,
    });
  }

  console.log('[3/5] Generating 10 blinded cases (5 clean twins + 5 defective variants, 30 defects)...');
  const specsByPage = buildPageDefectSpecs(rng);
  const usedHexIds = new Set();
  function nextCaseId() {
    while (true) {
      const hex = randomHex(rng, 4);
      if (!usedHexIds.has(hex)) {
        usedHexIds.add(hex);
        return `case-${hex}`;
      }
    }
  }

  const browser = await chromium.launch({
    executablePath: process.env.OHC_CHROMIUM || '/usr/bin/chromium',
    headless: true,
    args: ['--no-sandbox'],
  });

  const blindedJobs = [];
  const allTruth = [];
  const pairMeta = [];

  try {
    for (const pageId of defectPageIds) {
      const entry = index.pages.find((p) => p.id === pageId);
      if (!entry) throw new Error(`Unknown defect_seed_id: ${pageId}`);
      const srcPath = path.join(HOLDOUT_DIR, entry.file);
      const defs = specsByPage[pageId];
      if (!defs || defs.length !== 6) {
        throw new Error(`Expected 6 defect specs for ${pageId}`);
      }

      const cleanTwinId = nextCaseId();
      const defCaseId = nextCaseId();

      const cleanTwinCompiled = compileSinglePage(
        srcPath,
        path.join(SCRATCH_DIR, 'cases', cleanTwinId),
        `${BENCH_SELECTOR_PREFIX}${cleanTwinId}-`
      );
      const defBaseCompiled = compileSinglePage(
        srcPath,
        path.join(SCRATCH_DIR, 'cases', defCaseId),
        `${BENCH_SELECTOR_PREFIX}${defCaseId}-`
      );

      const { byWidth } = await measureCleanBaselines(
        browser,
        pageId,
        srcPath,
        defBaseCompiled.compiledPath,
        defs
      );
      const mutated = await applyDefectsToDialect(browser, defBaseCompiled, defs, byWidth, rng);

      const pageDefectIds = [];
      for (let idx = 0; idx < mutated.truthRecords.length; idx++) {
        const rec = mutated.truthRecords[idx];
        const defectId = `def-${pageId}-${String(idx + 1).padStart(2, '0')}`;
        pageDefectIds.push(defectId);
        allTruth.push({
          id: defectId,
          page_id: pageId,
          case_id: defCaseId,
          ...rec,
        });
      }

      blindedJobs.push({
        kind: 'blinded_clean',
        pageId,
        caseId: cleanTwinId,
        slug: cleanTwinId,
        title: `${BENCH_TITLE_PREFIX}${cleanTwinId}`,
        sourcePath: srcPath,
        relSourcePath: path.relative(REPO_ROOT, srcPath),
        defectIds: [],
        ...cleanTwinCompiled,
      });

      blindedJobs.push({
        kind: 'blinded_defective',
        pageId,
        caseId: defCaseId,
        cleanTwinCaseId: cleanTwinId,
        slug: defCaseId,
        title: `${BENCH_TITLE_PREFIX}${defCaseId}`,
        sourcePath: srcPath,
        relSourcePath: path.relative(REPO_ROOT, srcPath),
        defectIds: pageDefectIds,
        html: mutated.html,
        css: mutated.css,
        leftoverCss: mutated.leftoverCss,
        report: mutated.report,
        prefix: mutated.prefix,
      });

      pairMeta.push({ pageId, cleanTwinId, defCaseId, defectIds: pageDefectIds });
    }

    console.log('[4/5] Importing 22 pages (12 clean + 10 blinded cases) to live site...');
    const importedClean = importPayloadsBatch(opts, cleanJobs);
    const shuffledImportOrder = shuffle(rng, blindedJobs);
    const importedBlinded = importPayloadsBatch(opts, shuffledImportOrder);
    const importedByCaseId = new Map(importedBlinded.map((r) => [r.caseId, r]));

    console.log('[5/5] Verifying every seeded defect live against its clean twin at 5 widths...');
    const neutralisedDefects = [];
    const unseedableKinds = new Set();

    for (const pair of pairMeta) {
      const cleanRec = importedByCaseId.get(pair.cleanTwinId);
      const defRec = importedByCaseId.get(pair.defCaseId);
      const pageTruth = allTruth.filter((t) => t.case_id === pair.defCaseId);

      const cleanSig = await captureLiveDefectSignals(browser, cleanRec.permalink, pageTruth);
      const defSig = await captureLiveDefectSignals(browser, defRec.permalink, pageTruth);

      for (let i = 0; i < pageTruth.length; i++) {
        const rec = pageTruth[i];
        const verdict = verifySingleDefectLive(rec, i, cleanSig, defSig);
        rec.verified_live = verdict.verified;
        rec.live_verification = verdict;
        if (!verdict.verified) {
          neutralisedDefects.push({
            id: rec.id,
            page_id: rec.page_id,
            kind: rec.kind,
            detail: verdict.perWidth,
          });
          unseedableKinds.add(rec.kind);
        }
        const statusLabel = verdict.verified ? 'VERIFIED' : 'NEUTRALISED';
        console.log(
          `      [${statusLabel}] ${rec.id} (${rec.kind}/${rec.severity}/${rec.scope}) widths=[${rec.widths.join(',')}]`
        );
      }
    }

    // Write bench/defects/truth.json (strip internal _verify helper and case_id so case mapping lives only in private/key.json)
    const cleanTruth = allTruth.map(({ _verify, case_id, ...rest }) => rest);
    const blockersCount = cleanTruth.filter((d) => d.severity === 'blocker').length;
    const visualCount = cleanTruth.filter((d) => d.severity === 'visual').length;
    const verifiedCount = cleanTruth.filter((d) => d.verified_live).length;

    const truthDoc = {
      version: 1,
      seed: opts.seed,
      generated_at: new Date().toISOString(),
      summary: {
        total_defects: cleanTruth.length,
        verified_live: verifiedCount,
        neutralised_count: neutralisedDefects.length,
        blockers: blockersCount,
        visual: visualCount,
        unseedable_kinds: Array.from(unseedableKinds),
      },
      neutralised_defects: neutralisedDefects,
      defects: cleanTruth,
    };
    fs.writeFileSync(path.join(DEFECTS_DIR, 'truth.json'), `${JSON.stringify(truthDoc, null, 2)}\n`);

    // Write blinded bench/defects/cases.json (shuffled order, NO clean/defective labels!)
    const shuffledBlinded = shuffle(rng, importedBlinded);
    const casesDoc = {
      version: 1,
      generated_at: new Date().toISOString(),
      widths: WIDTHS,
      cases: shuffledBlinded.map((r) => ({
        case_id: r.caseId,
        reference_html: r.relSourcePath,
        live_url: r.permalink,
      })),
    };
    fs.writeFileSync(path.join(DEFECTS_DIR, 'cases.json'), `${JSON.stringify(casesDoc, null, 2)}\n`);

    // Write private answer key bench/defects/private/key.json
    const keyCases = {};
    for (const r of shuffledBlinded) {
      keyCases[r.caseId] = {
        status: r.kind === 'blinded_defective' ? 'defective' : 'clean',
        page_id: r.pageId,
        post_id: r.postId,
        live_url: r.permalink,
        defect_ids: r.defectIds,
        ...(r.cleanTwinCaseId ? { clean_twin_case_id: r.cleanTwinCaseId } : {}),
      };
    }
    const keyDoc = {
      _notice: 'PRIVATE BENCHMARK ANSWER KEY. Do NOT expose this file or its contents to benchmarked agents.',
      version: 1,
      seed: opts.seed,
      generated_at: new Date().toISOString(),
      cases: keyCases,
    };
    fs.writeFileSync(path.join(PRIVATE_DIR, 'key.json'), `${JSON.stringify(keyDoc, null, 2)}\n`);

    // Write clean holdout URL map for build-arm scoring
    const cleanUrlMap = {};
    const cleanMeta = {};
    for (const r of importedClean) {
      cleanUrlMap[r.pageId] = r.permalink;
      cleanMeta[r.pageId] = {
        post_id: r.postId,
        title: r.title,
        live_url: r.permalink,
        created_selectors: Number((r.counts && r.counts.createdSelectors) || 0),
        vendor_warnings: r.vendorWarnings,
      };
    }
    fs.writeFileSync(path.join(DEFECTS_DIR, 'clean-map.json'), `${JSON.stringify(cleanUrlMap, null, 2)}\n`);
    fs.writeFileSync(path.join(SCRATCH_DIR, 'clean-import-meta.json'), `${JSON.stringify(cleanMeta, null, 2)}\n`);

    console.log(
      `\nDone! Imported 12 clean holdout pages + 10 blinded cases. Verified ${verifiedCount}/${cleanTruth.length} seeded defects live (${blockersCount} blockers, ${visualCount} visual, ${neutralisedDefects.length} neutralised).`
    );
    if (neutralisedDefects.length > 0) {
      console.error('WARNING: Some defects were neutralised by the importer! Review neutralised_defects in bench/defects/truth.json.');
      process.exitCode = 1;
    }
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error(err && err.stack ? err.stack : String(err));
  process.exit(1);
});
