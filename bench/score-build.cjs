#!/usr/bin/env node
'use strict';

const fs = require('fs');
const http = require('http');
const https = require('https');
const path = require('path');
const { spawnSync } = require('child_process');
const { runCompare } = require('../tests/visual/compare.cjs');

const REPO_ROOT = path.resolve(__dirname, '..');
const OXY_CLI = path.join(__dirname, 'oxy.cjs');
const DEFAULT_INDEX_PATH = path.join(__dirname, 'holdout', 'index.json');
const WIDTHS = [1440, 1100, 900, 600, 390];
const PIXEL_THRESHOLD = 0.02;
const HEIGHT_THRESHOLD_PCT = 2.0;
const HIDE_SELECTORS = ['.oxygen-built-with-badge', '.oxy-skip-link'];
const COMPILED_ROOT = 'main#oxy-main';

const CODE_ELEMENT_RE = /(HtmlCode|CssCode|JavaScriptCode|JsCode|PhpCode|CodeBlock|RawHtml|CustomHtml|Shortcode)$/i;

function parseArgs(argv) {
  const opts = {
    mapPath: null,
    arm: null,
    indexPath: DEFAULT_INDEX_PATH,
    outPath: null,
    workDir: null,
    concurrency: 4,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--map') opts.mapPath = path.resolve(argv[++i]);
    else if (a === '--arm') opts.arm = argv[++i];
    else if (a === '--index') opts.indexPath = path.resolve(argv[++i]);
    else if (a === '--out') opts.outPath = path.resolve(argv[++i]);
    else if (a === '--work-dir') opts.workDir = path.resolve(argv[++i]);
    else if (a === '--concurrency') opts.concurrency = Number.parseInt(argv[++i], 10);
    else if (a === '-h' || a === '--help') {
      console.log(
        [
          'Usage:',
          '  node bench/score-build.cjs --map <holdout-to-url.json> --arm <name> [--out <report.json>]',
        ].join('\n')
      );
      process.exit(0);
    } else {
      throw new Error(`Unknown option: ${a}`);
    }
  }
  if (!opts.mapPath || !opts.arm) {
    throw new Error('Both --map <json> and --arm <name> are required.');
  }
  if (!opts.outPath) {
    opts.outPath = path.join(REPO_ROOT, '.overhaul', 'tmp', 'w21', 'scores', `build-${opts.arm}.json`);
  }
  if (!opts.workDir) {
    opts.workDir = path.join(REPO_ROOT, '.overhaul', 'tmp', 'w21', `build-work-${opts.arm}`);
  }
  return opts;
}

function runOxy(ability, inputObj) {
  const res = spawnSync('node', [OXY_CLI, 'run', ability, JSON.stringify(inputObj || {})], {
    encoding: 'utf8',
    maxBuffer: 50 * 1024 * 1024,
    timeout: 120000,
  });
  if (res.error) throw res.error;
  if (res.status !== 0) {
    throw new Error(`oxy.cjs ${ability} failed: ${(res.stderr || res.stdout || '').trim()}`);
  }
  return JSON.parse(res.stdout);
}

function fetchUrlText(urlStr) {
  return new Promise((resolve, reject) => {
    const u = new URL(urlStr);
    const mod = u.protocol === 'https:' ? https : http;
    const opts = u.protocol === 'https:' ? { rejectUnauthorized: false, timeout: 30000 } : { timeout: 30000 };
    const req = mod.get(u, opts, (res) => {
      if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        resolve(fetchUrlText(new URL(res.headers.location, u).toString()));
        return;
      }
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        if (res.statusCode && res.statusCode >= 400) {
          resolve('');
          return;
        }
        resolve(Buffer.concat(chunks).toString('utf8'));
      });
    });
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error(`Timeout fetching ${urlStr}`)));
  });
}

function normalizeUrl(u) {
  try {
    const parsed = new URL(u);
    return `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}${parsed.search}`;
  } catch {
    return String(u || '').replace(/\/+$/, '');
  }
}

function fetchAllPublishedPosts() {
  const all = [];
  let offset = 0;
  const limit = 100;
  while (true) {
    const page = runOxy('oxygen/search-posts', {
      post_type: ['page', 'post'],
      status: ['publish', 'draft', 'private'],
      limit,
      offset,
    });
    const list = Array.isArray(page.posts) ? page.posts : [];
    all.push(...list);
    if (all.length >= (page.total || 0) || list.length < limit) break;
    offset += limit;
  }
  return all;
}

function collectCustomCssBytesInObject(obj, visited = new Set()) {
  if (!obj || typeof obj !== 'object' || visited.has(obj)) return 0;
  visited.add(obj);
  let bytes = 0;
  if (Array.isArray(obj)) {
    for (const item of obj) bytes += collectCustomCssBytesInObject(item, visited);
    return bytes;
  }
  for (const [k, v] of Object.entries(obj)) {
    const kl = k.toLowerCase();
    if ((kl === 'custom_css' || kl === 'css_code') && typeof v === 'string') {
      bytes += Buffer.byteLength(v, 'utf8');
    } else if (v && typeof v === 'object') {
      bytes += collectCustomCssBytesInObject(v, visited);
    }
  }
  return bytes;
}

function analyzePostTree(tree) {
  const root = (tree && tree.root) || tree;
  let elementCount = 0;
  let codeBlockElements = 0;
  let cssCodeElements = 0;
  let htmlCodeElements = 0;
  let cssCodeBytes = 0;
  let elementCustomCssBytes = 0;
  let inlineStyleTagBytes = 0;
  const elementTypes = {};
  const selectorRefs = new Set();

  function walk(node) {
    if (!node || typeof node !== 'object') return;
    const type = node.data && node.data.type;
    if (type && type !== 'root') {
      elementCount++;
      elementTypes[type] = (elementTypes[type] || 0) + 1;
      const props = (node.data && node.data.properties) || {};

      const isCode = CODE_ELEMENT_RE.test(type);
      if (isCode) {
        codeBlockElements++;
        if (/CssCode$/i.test(type)) {
          cssCodeElements++;
          cssCodeBytes += collectCustomCssBytesInObject(props);
        } else {
          if (/HtmlCode|CodeBlock|RawHtml|CustomHtml/i.test(type)) {
            htmlCodeElements++;
          }
          // Capture any <style> blocks embedded inside HTML/CodeBlock elements
          const rawStr = JSON.stringify(props);
          const styleMatches = rawStr.match(/<style[^>]*>[\s\S]*?<\/style>/gi) || [];
          for (const sm of styleMatches) {
            inlineStyleTagBytes += Buffer.byteLength(sm, 'utf8');
          }
          elementCustomCssBytes += collectCustomCssBytesInObject(props);
        }
      } else {
        elementCustomCssBytes += collectCustomCssBytesInObject(props);
      }

      // Collect referenced Oxygen global selector IDs/names neutrally (no ohc-* assumption)
      const metaClasses = props.meta && props.meta.classes;
      if (Array.isArray(metaClasses)) {
        for (const c of metaClasses) {
          if (typeof c === 'string' && c.trim()) selectorRefs.add(c.trim());
        }
      }
      const advClasses = props.settings && props.settings.advanced && props.settings.advanced.classes;
      if (Array.isArray(advClasses)) {
        for (const c of advClasses) {
          if (typeof c === 'string' && c.trim()) selectorRefs.add(c.trim());
        }
      }
    }

    if (Array.isArray(node.children)) {
      for (const ch of node.children) walk(ch);
    }
  }

  walk(root);

  const nativeElements = elementCount - codeBlockElements;
  return {
    elementCount,
    nativeElements,
    codeBlockElements,
    cssCodeElements,
    htmlCodeElements,
    codeElementSharePct: elementCount > 0 ? Number(((codeBlockElements / elementCount) * 100).toFixed(2)) : 0,
    nativeElementSharePct: elementCount > 0 ? Number(((nativeElements / elementCount) * 100).toFixed(2)) : 0,
    cssCodeBytes,
    elementCustomCssBytes,
    inlineStyleTagBytes,
    selectorRefs: Array.from(selectorRefs),
    elementTypes,
  };
}

function fetchSelectorsByRefs(refs) {
  if (!refs || refs.length === 0) return [];
  const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const ids = refs.filter((r) => uuidRe.test(r));
  const names = refs.filter((r) => !uuidRe.test(r));
  const found = [];

  // Batch in chunks of 80 so GET query strings stay well within URL length limits
  for (let i = 0; i < ids.length; i += 80) {
    const chunk = ids.slice(i, i + 80);
    const res = runOxy('oxygen/get-css-selectors', { ids: chunk, include_properties: true });
    if (Array.isArray(res.selectors)) found.push(...res.selectors);
  }
  for (let i = 0; i < names.length; i += 80) {
    const chunk = names.slice(i, i + 80);
    const res = runOxy('oxygen/get-css-selectors', { names: chunk, include_properties: true });
    if (Array.isArray(res.selectors)) found.push(...res.selectors);
  }
  return found;
}

function sumSelectorCustomCssBytes(selectors) {
  let bytes = 0;
  function walkSel(sel) {
    if (!sel || typeof sel !== 'object') return;
    if (sel.properties) {
      bytes += collectCustomCssBytesInObject(sel.properties);
    }
    if (Array.isArray(sel.children)) {
      for (const ch of sel.children) walkSel(ch);
    }
  }
  for (const s of selectors) walkSel(s);
  return bytes;
}

/**
 * Extract bytes of published rules in selectors.css that belong to this post's
 * referenced selector names, handling nested @media / @supports blocks cleanly.
 */
function measurePostSelectorsCssBytes(selectorsCssText, selectorNames) {
  if (!selectorsCssText || selectorNames.length === 0) return 0;
  const nameSet = new Set(selectorNames.map((n) => n.replace(/^\./, '')));

  function selectorHeaderMatches(header) {
    const tokens = header.match(/\.[A-Za-z_-][A-Za-z0-9_-]*/g);
    if (!tokens) return false;
    for (const tok of tokens) {
      if (nameSet.has(tok.slice(1))) return true;
    }
    return false;
  }

  function scanBlock(css, start, end) {
    let matchedBytes = 0;
    let i = start;
    while (i < end) {
      while (i < end && /\s/.test(css[i])) i++;
      if (i >= end) break;
      const ruleStart = i;
      let braceIdx = -1;
      let semiIdx = -1;
      let inStr = null;
      while (i < end) {
        const ch = css[i];
        if (inStr) {
          if (ch === '\\') { i += 2; continue; }
          if (ch === inStr) inStr = null;
          i++;
          continue;
        }
        if (ch === '"' || ch === "'") { inStr = ch; i++; continue; }
        if (ch === '/' && css[i + 1] === '*') {
          const closeC = css.indexOf('*/', i + 2);
          i = closeC === -1 ? end : closeC + 2;
          continue;
        }
        if (ch === '{') { braceIdx = i; break; }
        if (ch === ';') { semiIdx = i; break; }
        i++;
      }
      if (semiIdx !== -1 && (braceIdx === -1 || semiIdx < braceIdx)) {
        i = semiIdx + 1;
        continue;
      }
      if (braceIdx === -1) break;

      const header = css.slice(ruleStart, braceIdx).trim();
      // Find matching closing brace
      let depth = 1;
      let j = braceIdx + 1;
      inStr = null;
      while (j < end && depth > 0) {
        const ch = css[j];
        if (inStr) {
          if (ch === '\\') { j += 2; continue; }
          if (ch === inStr) inStr = null;
          j++;
          continue;
        }
        if (ch === '"' || ch === "'") { inStr = ch; j++; continue; }
        if (ch === '{') depth++;
        else if (ch === '}') depth--;
        j++;
      }
      const blockEnd = j;
      if (/^@(media|supports|container|layer)\b/i.test(header)) {
        const innerBytes = scanBlock(css, braceIdx + 1, blockEnd - 1);
        if (innerBytes > 0) {
          matchedBytes += Buffer.byteLength(header, 'utf8') + 2 + innerBytes;
        }
      } else if (selectorHeaderMatches(header)) {
        matchedBytes += Buffer.byteLength(css.slice(ruleStart, blockEnd), 'utf8');
      }
      i = blockEnd;
    }
    return matchedBytes;
  }

  return scanBlock(selectorsCssText, 0, selectorsCssText.length);
}

function padR(s, n) {
  const str = String(s);
  return str.length >= n ? str : str + ' '.repeat(n - str.length);
}

function padL(s, n) {
  const str = String(s);
  return str.length >= n ? str : ' '.repeat(n - str.length) + str;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const rawMap = JSON.parse(fs.readFileSync(opts.mapPath, 'utf8'));
  const holdoutIndex = JSON.parse(fs.readFileSync(opts.indexPath, 'utf8'));
  const holdoutById = new Map((holdoutIndex.pages || []).map((p) => [p.id, p]));

  const entries = Object.entries(rawMap);
  if (entries.length === 0) {
    throw new Error(`No holdout id -> URL mappings found in ${opts.mapPath}`);
  }

  // Stage visual pairs dir (source.html + compiled.url only, no ohc-* alignment)
  const pairsDir = path.join(opts.workDir, 'pairs');
  const visualOutDir = path.join(opts.workDir, 'visual');
  fs.rmSync(pairsDir, { recursive: true, force: true });
  fs.rmSync(visualOutDir, { recursive: true, force: true });
  fs.mkdirSync(pairsDir, { recursive: true });

  const pageOrder = [];
  for (const [holdoutId, liveUrl] of entries) {
    const meta = holdoutById.get(holdoutId);
    if (!meta) {
      throw new Error(`Unknown holdout id "${holdoutId}" (not in ${opts.indexPath})`);
    }
    const srcAbs = path.resolve(path.dirname(opts.indexPath), meta.file);
    const caseDir = path.join(pairsDir, holdoutId);
    fs.mkdirSync(caseDir, { recursive: true });
    fs.copyFileSync(srcAbs, path.join(caseDir, 'source.html'));
    fs.writeFileSync(path.join(caseDir, 'compiled.url'), `${liveUrl}\n`, 'utf8');
    pageOrder.push({ holdoutId, kind: meta.kind, liveUrl, srcAbs });
  }

  console.log(`[1/2] Running visual + height compare across ${pageOrder.length} page(s) at 5 widths (${WIDTHS.join(',')})...`);
  const visualSummary = await runCompare({
    pairsDir,
    widths: WIDTHS,
    outDir: visualOutDir,
    threshold: PIXEL_THRESHOLD,
    only: null,
    offline: false,
    concurrency: opts.concurrency,
    compiledRoot: COMPILED_ROOT,
    hide: HIDE_SELECTORS,
  });
  const visById = new Map((visualSummary.cases || []).map((c) => [c.name, c]));

  console.log(`[2/2] Reading Oxygen editability metrics via node bench/oxy.cjs for ${pageOrder.length} page(s)...`);
  const allPosts = fetchAllPublishedPosts();
  const postByUrl = new Map(allPosts.map((p) => [normalizeUrl(p.url), p]));
  const fetchedCssCache = new Map();

  async function cachedFetch(url) {
    if (!fetchedCssCache.has(url)) {
      fetchedCssCache.set(url, await fetchUrlText(url));
    }
    return fetchedCssCache.get(url);
  }

  const pageReports = [];
  for (const item of pageOrder) {
    const vis = visById.get(item.holdoutId);
    const widthsOut = {};
    let maxMismatchPct = 0;
    let maxHeightDiffPct = 0;
    let passedWidths = 0;

    for (const w of WIDTHS) {
      const wr = vis && vis.widths ? vis.widths[String(w)] : null;
      if (!wr) continue;
      const pxPct = Number((wr.mismatchRatio * 100).toFixed(4));
      const htPct = Number(wr.heightDiffPct.toFixed(4));
      const ok = pxPct <= PIXEL_THRESHOLD * 100 && htPct <= HEIGHT_THRESHOLD_PCT;
      if (ok) passedWidths++;
      if (pxPct > maxMismatchPct) maxMismatchPct = pxPct;
      if (htPct > maxHeightDiffPct) maxHeightDiffPct = htPct;
      widthsOut[String(w)] = {
        passed: ok,
        pixel_mismatch_pct: pxPct,
        height_diff_px: wr.heightDiffPx,
        height_diff_pct: htPct,
      };
    }

    const visualPassed = passedWidths === WIDTHS.length;

    // Resolve post via Oxygen API
    const post = postByUrl.get(normalizeUrl(item.liveUrl)) || null;
    let editability = null;
    if (post) {
      const tree = runOxy('oxygen/get-post-tree', { post_id: post.id });
      const treeStats = analyzePostTree(tree);
      const selectors = fetchSelectorsByRefs(treeStats.selectorRefs);
      const selectorCustomCssBytes = sumSelectorCustomCssBytes(selectors);
      const selectorNames = selectors.map((s) => s.name).filter(Boolean);

      const cssFilesRes = runOxy('oxygen/get-post-css-files', { post_id: post.id });
      const cssFiles = Array.isArray(cssFilesRes.css_files) ? cssFilesRes.css_files : [];
      let postRenderedCssBytes = 0;
      let postSelectorsCssBytes = 0;
      for (const cf of cssFiles) {
        if (cf.slot === 'all-rendered-posts' && cf.url) {
          const txt = await cachedFetch(cf.url);
          postRenderedCssBytes += Buffer.byteLength(txt, 'utf8');
        } else if ((cf.slot === 'oxy-selectors' || cf.slot === 'selectors') && cf.url) {
          const txt = await cachedFetch(cf.url);
          postSelectorsCssBytes += measurePostSelectorsCssBytes(txt, selectorNames);
        }
      }

      const rawCustomCssBytes =
        treeStats.cssCodeBytes +
        treeStats.elementCustomCssBytes +
        treeStats.inlineStyleTagBytes +
        selectorCustomCssBytes;
      const totalCssBytes = postRenderedCssBytes + postSelectorsCssBytes + treeStats.inlineStyleTagBytes;
      const customCssSharePct =
        totalCssBytes > 0 ? Number(((rawCustomCssBytes / totalCssBytes) * 100).toFixed(1)) : 0;

      editability = {
        post_id: post.id,
        element_count: treeStats.elementCount,
        native_elements: treeStats.nativeElements,
        code_block_elements: treeStats.codeBlockElements,
        css_code_elements: treeStats.cssCodeElements,
        html_code_elements: treeStats.htmlCodeElements,
        code_element_share_pct: treeStats.codeElementSharePct,
        native_element_share_pct: treeStats.nativeElementSharePct,
        selectors_created: selectors.length,
        css_code_bytes: treeStats.cssCodeBytes,
        selector_custom_css_bytes: selectorCustomCssBytes,
        element_custom_css_bytes: treeStats.elementCustomCssBytes,
        raw_custom_css_bytes: rawCustomCssBytes,
        post_selectors_css_bytes: postSelectorsCssBytes,
        post_rendered_css_bytes: postRenderedCssBytes,
        total_css_bytes: totalCssBytes,
        raw_custom_css_pct: customCssSharePct,
        element_types: treeStats.elementTypes,
      };
    }

    pageReports.push({
      id: item.holdoutId,
      kind: item.kind,
      live_url: item.liveUrl,
      passed: visualPassed,
      passed_widths: passedWidths,
      max_pixel_mismatch_pct: Number(maxMismatchPct.toFixed(3)),
      max_height_diff_pct: Number(maxHeightDiffPct.toFixed(3)),
      widths: widthsOut,
      editability,
    });
  }

  const passedPages = pageReports.filter((p) => p.passed).length;
  const passedChecks = pageReports.reduce((a, p) => a + p.passed_widths, 0);
  const totalChecks = pageReports.length * WIDTHS.length;
  const withEdit = pageReports.filter((p) => p.editability);
  const avg = (fn) =>
    withEdit.length ? Number((withEdit.reduce((a, p) => a + fn(p.editability), 0) / withEdit.length).toFixed(2)) : 0;

  const report = {
    arm: opts.arm,
    scored_at: new Date().toISOString(),
    map_file: path.relative(REPO_ROOT, opts.mapPath),
    widths: WIDTHS,
    thresholds: { pixel_mismatch_pct: PIXEL_THRESHOLD * 100, height_diff_pct: HEIGHT_THRESHOLD_PCT },
    summary: {
      pages_total: pageReports.length,
      pages_passed: passedPages,
      checks_total: totalChecks,
      checks_passed: passedChecks,
      mean_element_count: avg((e) => e.element_count),
      mean_code_element_share_pct: avg((e) => e.code_element_share_pct),
      mean_selectors_created: avg((e) => e.selectors_created),
      total_raw_custom_css_bytes: withEdit.reduce((a, p) => a + p.editability.raw_custom_css_bytes, 0),
      total_css_bytes: withEdit.reduce((a, p) => a + p.editability.total_css_bytes, 0),
      overall_raw_custom_css_pct: (() => {
        const raw = withEdit.reduce((a, p) => a + p.editability.raw_custom_css_bytes, 0);
        const tot = withEdit.reduce((a, p) => a + p.editability.total_css_bytes, 0);
        return tot > 0 ? Number(((raw / tot) * 100).toFixed(1)) : 0;
      })(),
    },
    pages: pageReports,
  };

  fs.mkdirSync(path.dirname(opts.outPath), { recursive: true });
  fs.writeFileSync(opts.outPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');

  // Print readable table
  console.log(`\n=== Build-Arm Score: arm="${opts.arm}" ===`);
  const hdr = [
    padR('Holdout Page', 22),
    padR('Kind', 4),
    padR('Pass', 4),
    padL('1440px', 7),
    padL('1100px', 7),
    padL('900px', 7),
    padL('600px', 7),
    padL('390px', 7),
    padL('MaxHt%', 7),
    padL('Elems', 5),
    padL('Code%', 6),
    padL('Sels', 4),
    padL('CustomCSS/TotCSS', 18),
  ].join('  ');
  console.log(hdr);
  console.log('-'.repeat(hdr.length));

  for (const p of pageReports) {
    const e = p.editability;
    const wCells = WIDTHS.map((w) => {
      const r = p.widths[String(w)];
      return padL(r ? `${r.pixel_mismatch_pct.toFixed(2)}%` : 'n/a', 7);
    });
    const cssCell = e
      ? `${e.raw_custom_css_bytes}/${e.total_css_bytes} (${e.raw_custom_css_pct.toFixed(0)}%)`
      : 'n/a';
    console.log(
      [
        padR(p.id, 22),
        padR(p.kind === 'tailwind' ? 'tw' : 'css', 4),
        padR(p.passed ? 'PASS' : 'FAIL', 4),
        ...wCells,
        padL(`${p.max_height_diff_pct.toFixed(2)}%`, 7),
        padL(e ? e.element_count : 'n/a', 5),
        padL(e ? `${e.code_element_share_pct.toFixed(1)}%` : 'n/a', 6),
        padL(e ? e.selectors_created : 'n/a', 4),
        padL(cssCell, 18),
      ].join('  ')
    );
  }

  const s = report.summary;
  console.log(
    `\nBuild Summary (${opts.arm}): ${s.pages_passed}/${s.pages_total} pages PASS ` +
      `(${s.checks_passed}/${s.checks_total} page-width checks <=2% px & <=2% ht) | ` +
      `Mean elems=${s.mean_element_count}, code-block share=${s.mean_code_element_share_pct}%, ` +
      `mean selectors=${s.mean_selectors_created}, raw custom CSS=${s.total_raw_custom_css_bytes}/${s.total_css_bytes}B (${s.overall_raw_custom_css_pct}%)`
  );
  console.log(`Report JSON: ${opts.outPath}`);
}

main().catch((err) => {
  console.error(err && err.stack ? err.stack : String(err));
  process.exit(1);
});
