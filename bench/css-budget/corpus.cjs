'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const DEFAULT_SEED = 20261210;

/**
 * Deterministic mulberry32 PRNG.
 *
 * @param {number} seed
 * @returns {() => number}
 */
function createPrng(seed) {
  let state = seed >>> 0;
  return function nextRandom() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Normalize a relative fixture path into a safe case identifier matching ohc-compile.cjs.
 *
 * @param {string} relPath
 * @returns {string}
 */
function toCaseId(relPath) {
  return String(relPath)
    .replace(/\.html?$/i, '')
    .replace(/[\\/]+/g, '__')
    .replace(/[^a-zA-Z0-9_-]+/g, '_');
}

/**
 * Measure the CSS bytes authored directly inside an HTML document
 * (inline `<style>` blocks + inline `style="..."` attributes).
 * Note: for Tailwind Play CDN pages, the compiler runner supplements this
 * with the actual runtime-generated Tailwind `<style>` bytes measured in Chromium.
 *
 * @param {string} html
 * @returns {{ styleTagBytes: number, inlineAttrBytes: number, totalBytes: number, gzipBytes: number, isTailwindCdn: boolean }}
 */
function measureAuthoredSourceCss(html) {
  const src = String(html || '');
  const styleBlocks = [];
  const styleRe = /<style\b[^>]*>([\s\S]*?)<\/style>/gi;
  let m;
  while ((m = styleRe.exec(src)) !== null) {
    styleBlocks.push(m[1] || '');
  }
  const styleCss = styleBlocks.join('\n');
  const styleTagBytes = Buffer.byteLength(styleCss, 'utf8');

  const inlinePieces = [];
  const inlineRe = /\bstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;
  while ((m = inlineRe.exec(src)) !== null) {
    const val = (m[1] !== undefined ? m[1] : m[2]) || '';
    if (val.trim()) inlinePieces.push(val.trim());
  }
  const inlineCss = inlinePieces.join(';');
  const inlineAttrBytes = Buffer.byteLength(inlineCss, 'utf8');
  const combined = styleCss + (inlineCss ? '\n' + inlineCss : '');
  const totalBytes = styleTagBytes + inlineAttrBytes;
  const gzipBytes = combined ? zlib.gzipSync(Buffer.from(combined, 'utf8'), { level: 6 }).length : 0;
  const isTailwindCdn = /cdn\.tailwindcss\.com|@tailwindcss\/browser/i.test(src);

  return {
    styleTagBytes,
    inlineAttrBytes,
    totalBytes,
    gzipBytes,
    isTailwindCdn,
  };
}

/**
 * Load the canonical 58-page real corpus:
 * - 42 fixtures from fixtures/html/fixture-index.json
 * - 12 holdout pages from bench/holdout/index.json
 * - 4 holdout2 pages from bench/holdout2/index.json
 *
 * @param {string} repoRoot
 * @param {{ includeFixtures?: boolean, includeBench?: boolean, offlineOnly?: boolean }} [opts]
 * @returns {Array<{
 *   id: string,
 *   title: string,
 *   group: 'fixture'|'holdout'|'holdout2',
 *   archetype: 'real',
 *   relPath: string,
 *   absPath: string,
 *   html: string,
 *   isTailwindCdn: boolean,
 *   authoredCss: ReturnType<typeof measureAuthoredSourceCss>,
 *   sha256: string
 * }>}
 */
function loadBaseCorpus(repoRoot, opts = {}) {
  const includeFixtures = opts.includeFixtures !== false;
  const includeBench = opts.includeBench !== false;
  const offlineOnly = Boolean(opts.offlineOnly);
  const pages = [];

  if (includeFixtures) {
    const fixturesDir = path.join(repoRoot, 'fixtures', 'html');
    const indexPath = path.join(fixturesDir, 'fixture-index.json');
    const indexData = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
    for (const item of indexData.stableHtmlFixtures || []) {
      const absPath = path.join(fixturesDir, item.fixture);
      const html = fs.readFileSync(absPath, 'utf8');
      const authoredCss = measureAuthoredSourceCss(html);
      if (offlineOnly && authoredCss.isTailwindCdn) continue;
      pages.push({
        id: toCaseId(item.fixture),
        title: item.title || item.fixture,
        group: 'fixture',
        archetype: 'real',
        relPath: path.join('fixtures', 'html', item.fixture),
        absPath,
        html,
        isTailwindCdn: authoredCss.isTailwindCdn,
        authoredCss,
        sha256: crypto.createHash('sha256').update(html).digest('hex').slice(0, 12),
      });
    }
  }

  if (includeBench) {
    const benchSets = [
      { group: 'holdout', dir: path.join(repoRoot, 'bench', 'holdout') },
      { group: 'holdout2', dir: path.join(repoRoot, 'bench', 'holdout2') },
    ];
    for (const set of benchSets) {
      const indexPath = path.join(set.dir, 'index.json');
      if (!fs.existsSync(indexPath)) continue;
      const indexData = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
      for (const item of indexData.pages || []) {
        const absPath = path.join(set.dir, item.file);
        const html = fs.readFileSync(absPath, 'utf8');
        const authoredCss = measureAuthoredSourceCss(html);
        if (offlineOnly && authoredCss.isTailwindCdn) continue;
        pages.push({
          id: `${set.group}__${item.id}`,
          title: item.id,
          group: set.group,
          archetype: 'real',
          relPath: path.relative(repoRoot, absPath),
          absPath,
          html,
          isTailwindCdn: authoredCss.isTailwindCdn,
          authoredCss,
          sha256: crypto.createHash('sha256').update(html).digest('hex').slice(0, 12),
        });
      }
    }
  }

  return pages;
}

/**
 * Extract `<style>` text and `<body>` inner HTML from an HTML document.
 *
 * @param {string} html
 * @returns {{ styles: string, body: string, lang: string, dir: string }}
 */
function extractDocumentParts(html) {
  const src = String(html || '');
  const styleParts = [];
  const styleRe = /<style\b[^>]*>([\s\S]*?)<\/style>/gi;
  let m;
  while ((m = styleRe.exec(src)) !== null) {
    styleParts.push(m[1] || '');
  }
  const bodyMatch = /<body\b[^>]*>([\s\S]*?)<\/body>/i.exec(src);
  const body = bodyMatch ? bodyMatch[1] : src.replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '');
  const langMatch = /<html\b[^>]*\blang\s*=\s*["']([^"']+)["']/i.exec(src);
  const dirMatch = /<html\b[^>]*\bdir\s*=\s*["']([^"']+)["']/i.exec(src);
  return {
    styles: styleParts.join('\n'),
    body,
    lang: langMatch ? langMatch[1] : 'en',
    dir: dirMatch ? dirMatch[1] : '',
  };
}

/**
 * Shift 6-digit hex colors deterministically in CSS to model a brand/theme reskin.
 *
 * @param {string} css
 * @param {number} hueStep
 * @returns {string}
 */
function shiftHexColors(css, hueStep) {
  const deltaR = ((hueStep * 37) % 60) - 30;
  const deltaG = ((hueStep * 53) % 60) - 30;
  const deltaB = ((hueStep * 71) % 60) - 30;
  const clamp = (v) => Math.max(0, Math.min(255, Math.round(v)));
  const hex2 = (v) => clamp(v).toString(16).padStart(2, '0');

  return css.replace(/#([0-9a-fA-F]{6})\b/g, (full, hex) => {
    const r = parseInt(hex.slice(0, 2), 16);
    const g = parseInt(hex.slice(2, 4), 16);
    const b = parseInt(hex.slice(4, 6), 16);
    // Keep pure white/black/near-neutrals legible; shift chromatic tones strongly
    const spread = Math.max(r, g, b) - Math.min(r, g, b);
    if (spread < 12) {
      const tiny = ((hueStep % 5) - 2) * 3;
      return `#${hex2(r + tiny)}${hex2(g + tiny)}${hex2(b + tiny)}`;
    }
    return `#${hex2(r + deltaR)}${hex2(g + deltaG)}${hex2(b + deltaB)}`;
  });
}

/**
 * Build a deterministic bespoke page-unique component block + scoped CSS.
 * Models real-world per-page custom promos, callouts, pricing strips, or metrics cards.
 *
 * @param {number} variantIdx
 * @param {() => number} rand
 * @returns {{ css: string, html: string }}
 */
function buildBespokeBlock(variantIdx, rand) {
  const tag = `sv${variantIdx}`;
  const accentH = Math.floor(rand() * 360);
  const accentS = 55 + Math.floor(rand() * 30);
  const accentL = 36 + Math.floor(rand() * 18);
  const bgL = rand() > 0.5 ? 96 : 12;
  const fgColor = bgL > 50 ? '#18181b' : '#f4f4f5';
  const mutedColor = bgL > 50 ? '#52525b' : '#a1a1aa';
  const padY = 24 + Math.floor(rand() * 40);
  const padX = 20 + Math.floor(rand() * 28);
  const radius = 6 + Math.floor(rand() * 20);
  const gap = 12 + Math.floor(rand() * 20);
  const cols = rand() > 0.45 ? 3 : 2;
  const borderW = 1 + Math.floor(rand() * 3);
  const shadowBlur = 12 + Math.floor(rand() * 28);
  const titleSize = 22 + Math.floor(rand() * 14);
  const cardCount = cols + (rand() > 0.5 ? 1 : 0);

  const css = [
    `.${tag}-band { background: hsl(${accentH}, 22%, ${bgL}%); color: ${fgColor}; padding: ${padY}px ${padX}px; border-top: ${borderW}px solid hsl(${accentH}, ${accentS}%, ${accentL}%); }`,
    `.${tag}-inner { max-width: ${960 + Math.floor(rand() * 280)}px; margin: 0 auto; display: flex; flex-direction: column; gap: ${gap}px; }`,
    `.${tag}-eyebrow { font-size: 12px; font-weight: 700; letter-spacing: ${(0.06 + rand() * 0.1).toFixed(2)}em; text-transform: uppercase; color: hsl(${accentH}, ${accentS}%, ${accentL}%); }`,
    `.${tag}-title { font-size: ${titleSize}px; line-height: 1.2; font-weight: 700; margin: 0; color: ${fgColor}; }`,
    `.${tag}-grid { display: grid; grid-template-columns: repeat(${cols}, minmax(0, 1fr)); gap: ${gap}px; }`,
    `.${tag}-card { background: ${bgL > 50 ? '#ffffff' : 'rgba(255,255,255,0.04)'}; border: 1px solid hsla(${accentH}, ${accentS}%, ${accentL}%, 0.25); border-radius: ${radius}px; padding: ${Math.max(16, Math.floor(padX * 0.85))}px; box-shadow: 0 4px ${shadowBlur}px rgba(0,0,0,0.08); }`,
    `.${tag}-card:hover { border-color: hsl(${accentH}, ${accentS}%, ${accentL}%); }`,
    `.${tag}-metric { font-size: ${titleSize + 4}px; font-weight: 800; color: hsl(${accentH}, ${accentS}%, ${accentL}%); margin: 0 0 6px; }`,
    `.${tag}-desc { font-size: 14px; line-height: 1.55; color: ${mutedColor}; margin: 0; }`,
    `.${tag}-cta { display: inline-flex; align-items: center; gap: 8px; padding: ${10 + Math.floor(rand() * 6)}px ${18 + Math.floor(rand() * 14)}px; border-radius: ${Math.max(4, radius - 4)}px; background: hsl(${accentH}, ${accentS}%, ${accentL}%); color: #ffffff; font-weight: 600; text-decoration: none; }`,
    `.${tag}-cta:hover { filter: brightness(1.08); }`,
    `@media (max-width: 767px) { .${tag}-grid { grid-template-columns: 1fr; } .${tag}-band { padding: ${Math.max(16, Math.floor(padY * 0.65))}px 16px; } }`,
  ].join('\n');

  const cards = [];
  for (let c = 0; c < cardCount; c++) {
    cards.push(
      `<article class="${tag}-card"><p class="${tag}-metric">${(variantIdx * 7 + c * 13) % 99 + 1}%</p><p class="${tag}-desc">Variant ${variantIdx} highlight item ${c + 1} with page-specific layout parameters.</p></article>`
    );
  }

  const html = [
    `<section class="${tag}-band" data-synth-variant="${variantIdx}">`,
    `  <div class="${tag}-inner">`,
    `    <span class="${tag}-eyebrow">Edition #${variantIdx}</span>`,
    `    <h2 class="${tag}-title">Tailored Module for Page ${variantIdx}</h2>`,
    `    <div class="${tag}-grid">${cards.join('')}</div>`,
    `    <div><a class="${tag}-cta" href="#action-${variantIdx}">Explore Specification</a></div>`,
    `  </div>`,
    `</section>`,
  ].join('\n');

  return { css, html };
}

/**
 * Inject extra CSS before `</head>` (or at start) and extra HTML before `</body>` (or at end).
 *
 * @param {string} baseHtml
 * @param {string} extraCss
 * @param {string} extraBodyHtml
 * @returns {string}
 */
function injectIntoDocument(baseHtml, extraCss, extraBodyHtml) {
  let out = String(baseHtml || '');
  if (extraCss) {
    const styleTag = `<style data-ohc-synth="1">\n${extraCss}\n</style>`;
    if (/<\/head>/i.test(out)) {
      out = out.replace(/<\/head>/i, `${styleTag}\n</head>`);
    } else if (/<body\b[^>]*>/i.test(out)) {
      out = out.replace(/<body\b[^>]*>/i, (m) => `${styleTag}\n${m}`);
    } else {
      out = `${styleTag}\n${out}`;
    }
  }
  if (extraBodyHtml) {
    if (/<\/body>/i.test(out)) {
      out = out.replace(/<\/body>/i, `\n${extraBodyHtml}\n</body>`);
    } else {
      out = `${out}\n${extraBodyHtml}`;
    }
  }
  return out;
}

/**
 * Deterministically synthesize one variant page from the base corpus.
 *
 * Archetypes (modeling a realistic 500-page WordPress site):
 * - `template-family` (50%): shares a base template's CSS/layout chrome + adds 1-2 bespoke page-specific sections.
 * - `theme-reskin` (30%): shifts palette colors & spacing overrides on a base template + adds a bespoke block.
 * - `hybrid-mashup` (20%): combines sections and styles from two distinct base pages + bespoke block.
 *
 * @param {Array<object>} basePool
 * @param {number} variantIndex 1-based synthetic index
 * @param {() => number} rand
 * @returns {object}
 */
function synthesizeVariant(basePool, variantIndex, rand) {
  const pureCssPool = basePool.filter((p) => !p.isTailwindCdn && p.authoredCss.totalBytes >= 400);
  const pool = pureCssPool.length > 0 ? pureCssPool : basePool;

  const roll = rand();
  const baseA = pool[Math.floor(rand() * pool.length)];
  const bespokeCount = roll < 0.5 ? (rand() > 0.45 ? 2 : 1) : 1;
  const bespokeBlocks = [];
  for (let i = 0; i < bespokeCount; i++) {
    bespokeBlocks.push(buildBespokeBlock(variantIndex * 10 + i, rand));
  }
  const extraCss = bespokeBlocks.map((b) => b.css).join('\n');
  const extraHtml = bespokeBlocks.map((b) => b.html).join('\n');

  let archetype;
  let html;
  let baseIds;

  if (roll < 0.5) {
    // Template-family sibling: preserves shared template styles untouched, adds page-specific sections
    archetype = 'template-family';
    baseIds = [baseA.id];
    html = injectIntoDocument(baseA.html, extraCss, extraHtml);
  } else if (roll < 0.8) {
    // Theme/token reskin: mutates chromatic colors + injects spacing/radius overrides
    archetype = 'theme-reskin';
    baseIds = [baseA.id];
    const hueStep = 1 + Math.floor(rand() * 24);
    const reskinned = baseA.html.replace(
      /(<style\b[^>]*>)([\s\S]*?)(<\/style>)/gi,
      (full, open, body, close) => `${open}${shiftHexColors(body, hueStep)}${close}`
    );
    html = injectIntoDocument(reskinned, extraCss, extraHtml);
  } else {
    // Hybrid mashup: merges baseA with a section + style slice from baseB
    archetype = 'hybrid-mashup';
    let baseB = pool[Math.floor(rand() * pool.length)];
    if (baseB.id === baseA.id && pool.length > 1) {
      baseB = pool[(pool.indexOf(baseA) + 1) % pool.length];
    }
    baseIds = [baseA.id, baseB.id];
    const partsB = extractDocumentParts(baseB.html);
    // Extract first <section> or <main> slice from baseB if present
    const secMatch = /<section\b[^>]*>[\s\S]*?<\/section>/i.exec(partsB.body);
    const sliceHtml = secMatch
      ? `<div class="ohc-mashup-wrap-${variantIndex}">${secMatch[0]}</div>`
      : '';
    const sliceCss = partsB.styles
      ? shiftHexColors(partsB.styles.slice(0, 3500), variantIndex % 17 + 1)
      : '';
    html = injectIntoDocument(
      baseA.html,
      [sliceCss, extraCss].filter(Boolean).join('\n'),
      [sliceHtml, extraHtml].filter(Boolean).join('\n')
    );
  }

  const authoredCss = measureAuthoredSourceCss(html);
  const id = `synth_${String(variantIndex).padStart(4, '0')}_${archetype.replace('-', '_')}`;
  return {
    id,
    title: `Synthetic ${variantIndex} (${archetype} from ${baseIds.join('+')})`,
    group: 'synthetic',
    archetype,
    baseIds,
    relPath: null,
    absPath: null,
    html,
    isTailwindCdn: authoredCss.isTailwindCdn,
    authoredCss,
    sha256: crypto.createHash('sha256').update(html).digest('hex').slice(0, 12),
  };
}

/**
 * Build a deterministic scaled corpus of exactly `targetCount` pages:
 * - First up to 58 pages are the real base corpus (42 fixtures + 16 bench holdouts).
 * - Remaining pages are deterministically synthesized variants.
 *
 * @param {string} repoRoot
 * @param {number} targetCount
 * @param {{ seed?: number, includeFixtures?: boolean, includeBench?: boolean, offlineOnly?: boolean }} [opts]
 */
function buildScaledCorpus(repoRoot, targetCount, opts = {}) {
  const seed = Number.isFinite(opts.seed) ? opts.seed : DEFAULT_SEED;
  const rand = createPrng(seed);
  const base = loadBaseCorpus(repoRoot, opts);

  if (targetCount <= base.length) {
    return base.slice(0, targetCount);
  }

  const pages = base.slice();
  const needed = targetCount - base.length;
  for (let i = 1; i <= needed; i++) {
    pages.push(synthesizeVariant(base, i, rand));
  }
  return pages;
}

module.exports = {
  DEFAULT_SEED,
  createPrng,
  toCaseId,
  measureAuthoredSourceCss,
  loadBaseCorpus,
  synthesizeVariant,
  buildScaledCorpus,
};
