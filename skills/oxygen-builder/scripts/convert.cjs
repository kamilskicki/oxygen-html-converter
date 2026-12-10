#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const {
  SKILL_MARKER_PREFIX_ATTR,
  SKILL_MARKER_COLLECTION_ATTR,
  loadPlaywright,
  resolveChromiumPath,
  createCssAndSecurityHelpers,
  simplifyCalc,
  fixGridAuto,
  convertRemToPx,
  assertSafeFragment,
} = require('./shared.cjs');

// Documented Oxygen 6.2 built-in breakpoints fallback when --breakpoints is omitted.
// Optical size Google serves when a family with an `opsz` axis is requested without it.
// Oxygen always loads the variable build, so the converter pins this value to keep glyph
// widths identical. Measured on Oxygen 6.2.3; extend per family or pass --opsz Family=N.
const STATIC_GOOGLE_OPSZ_DEFAULTS = { newsreader: 16 };

const DEFAULT_BREAKPOINTS = [
  { id: 'breakpoint_base', label: 'Desktop', minWidth: null, maxWidth: null, mediaQuery: null, isBuiltin: true },
  { id: 'breakpoint_tablet_landscape', label: 'Tablet Landscape', minWidth: null, maxWidth: 1119, mediaQuery: '@media (max-width: 1119px)', isBuiltin: true },
  { id: 'breakpoint_tablet_portrait', label: 'Tablet Portrait', minWidth: null, maxWidth: 1023, mediaQuery: '@media (max-width: 1023px)', isBuiltin: true },
  { id: 'breakpoint_phone_landscape', label: 'Phone Landscape', minWidth: null, maxWidth: 767, mediaQuery: '@media (max-width: 767px)', isBuiltin: true },
  { id: 'breakpoint_phone_portrait', label: 'Phone Portrait', minWidth: null, maxWidth: 479, mediaQuery: '@media (max-width: 479px)', isBuiltin: true },
];

function usage() {
  return [
    'Usage:',
    '  node convert.cjs <reference.html | url> --prefix <pfx> --out <dir> [options]',
    '',
    'Options:',
    '  --prefix <pfx>            Required unique class & variable prefix (e.g. hero-v1-)',
    '  --out <dir | file.html>   Output directory (writes fragment.html, report.json) or .html path',
    '  --breakpoints <json>      Path to oxygen/get-breakpoints JSON output (default: Oxygen 6.2 built-ins)',
    '  --mode <auto|preserve|merged>  Conversion strategy (default: auto)',
    '  --collection <name>       Selector collection name recorded in report.json (default: prefix without trailing "-")',
    '  --variables-collection <name>  Variables collection name recorded in report.json (default: --collection)',
    '  --root-px <n>             Target site root font-size in px for rem conversion (default: 16)',
    '  --opsz <Family=N>         Repeatable optical-size pin for a Google Font (built-in: Newsreader=16 when requested without opsz)',
    '  --offline                 Block remote network requests while rendering local reference HTML',
    '  --insecure                Ignore TLS errors when converting an https:// reference URL',
    '  -h, --help                Show this help message',
    '',
    'Environment:',
    '  OXY_CHROMIUM              Path to Chromium binary (defaults to Playwright Chromium)',
  ].join('\n');
}

function normalizePrefix(raw) {
  if (typeof raw !== 'string' || raw.trim() === '') {
    throw new Error('--prefix is required and must be non-empty (e.g. --prefix pg1-)');
  }
  let p = raw.trim();
  if (!/^[a-zA-Z][a-zA-Z0-9_-]*$/.test(p)) {
    throw new Error(`Invalid --prefix "${raw}": must start with a letter and contain only letters, digits, "-" or "_".`);
  }
  if (!p.endsWith('-')) p += '-';
  return p;
}

function parseArgs(argv) {
  const opts = {
    input: null,
    prefix: null,
    out: null,
    breakpointsFile: null,
    mode: 'auto',
    collection: null,
    variablesCollection: null,
    rootPx: 16,
    opsz: {},
    offline: false,
    insecure: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') {
      opts.help = true;
      continue;
    }
    if (arg === '--offline') {
      opts.offline = true;
      continue;
    }
    if (arg === '--insecure') {
      opts.insecure = true;
      continue;
    }

    let key = arg;
    let val = null;
    const eq = arg.indexOf('=');
    if (arg.startsWith('--') && eq !== -1) {
      key = arg.slice(0, eq);
      val = arg.slice(eq + 1);
    } else if (arg.startsWith('--')) {
      if (i + 1 >= argv.length) throw new Error(`Missing value for ${arg}`);
      val = argv[++i];
    } else if (!opts.input) {
      opts.input = arg;
      continue;
    } else {
      throw new Error(`Unexpected positional argument "${arg}"`);
    }

    switch (key) {
      case '--prefix':
        opts.prefix = val;
        break;
      case '--out':
        opts.out = val;
        break;
      case '--breakpoints':
        opts.breakpointsFile = val;
        break;
      case '--mode':
        if (!['auto', 'preserve', 'merged'].includes(val)) {
          throw new Error(`Invalid --mode "${val}". Expected auto|preserve|merged.`);
        }
        opts.mode = val;
        break;
      case '--collection':
        opts.collection = val;
        break;
      case '--variables-collection':
        opts.variablesCollection = val;
        break;
      case '--root-px': {
        const n = Number.parseFloat(val);
        if (!Number.isFinite(n) || n <= 0) throw new Error(`Invalid --root-px "${val}"`);
        opts.rootPx = n;
        break;
      }
      case '--opsz': {
        const eqIdx = val.indexOf('=');
        if (eqIdx <= 0) throw new Error(`Invalid --opsz "${val}". Expected Family=Number (e.g. Newsreader=16).`);
        const fam = val.slice(0, eqIdx).trim().toLowerCase();
        const num = Number.parseFloat(val.slice(eqIdx + 1));
        if (!fam || !Number.isFinite(num)) throw new Error(`Invalid --opsz "${val}".`);
        opts.opsz[fam] = num;
        break;
      }
      default:
        throw new Error(`Unknown option "${key}"`);
    }
  }

  return opts;
}

function loadBreakpoints(filePath) {
  let raw = DEFAULT_BREAKPOINTS;
  let source = 'defaults';
  if (filePath) {
    const abs = path.resolve(filePath);
    if (!fs.existsSync(abs)) {
      throw new Error(`Breakpoints file not found: ${abs}`);
    }
    const parsed = JSON.parse(fs.readFileSync(abs, 'utf8'));
    raw = Array.isArray(parsed) ? parsed : Array.isArray(parsed && parsed.breakpoints) ? parsed.breakpoints : null;
    if (!raw || raw.length === 0) {
      throw new Error(`Invalid breakpoints JSON in ${abs}: expected { breakpoints: [...] } or [...]`);
    }
    source = abs;
  }

  const base = raw.find((b) => !b.mediaQuery && (b.maxWidth === null || b.maxWidth === undefined)) || {
    id: 'breakpoint_base',
    label: 'Desktop',
    minWidth: null,
    maxWidth: null,
    mediaQuery: null,
  };

  const maxBps = raw
    .filter((b) => b && b.mediaQuery && Number.isFinite(Number(b.maxWidth)))
    .map((b) => ({
      id: b.id,
      label: b.label || b.id,
      maxWidth: Number(b.maxWidth),
      mediaQuery: String(b.mediaQuery).trim(),
    }))
    .sort((a, b) => b.maxWidth - a.maxWidth);

  // Compute deterministic probe widths inside each Oxygen breakpoint band.
  // For standard [1119, 1023, 767, 479], this yields [1440, 1100, 900, 600, 390].
  const defaultProbes = { 1119: 1100, 1023: 900, 767: 600, 479: 390 };
  const topMax = maxBps.length > 0 ? maxBps[0].maxWidth : 1119;
  const baseProbe = Math.max(1440, topMax + 200);

  const bands = [{ ...base, mediaQuery: null, maxWidth: null, probeWidth: baseProbe, lowerBound: topMax + 1 }];
  for (let i = 0; i < maxBps.length; i += 1) {
    const cur = maxBps[i];
    const nextMax = i + 1 < maxBps.length ? maxBps[i + 1].maxWidth : 0;
    let probe;
    if (defaultProbes[cur.maxWidth] !== undefined && defaultProbes[cur.maxWidth] > nextMax && defaultProbes[cur.maxWidth] <= cur.maxWidth) {
      probe = defaultProbes[cur.maxWidth];
    } else if (nextMax > 0) {
      probe = Math.max(nextMax + 1, Math.min(cur.maxWidth, Math.round(nextMax + (cur.maxWidth - nextMax) * 0.6)));
    } else {
      probe = Math.min(cur.maxWidth, Math.max(320, Math.round(cur.maxWidth * 0.81)));
    }
    bands.push({
      ...cur,
      probeWidth: probe,
      lowerBound: nextMax + 1,
    });
  }

  return { bands, source };
}

function createFontHelpers() {
  const SAFE_GENERIC_FONTS = new Set(['system-ui', 'sans-serif', 'serif', 'monospace', 'cursive', 'fantasy']);
  const CSS_WIDE_KEYWORDS = new Set(['inherit', 'initial', 'unset', 'revert', 'revert-layer']);
  const EMOJI_SYMBOL_FONT_RE = /emoji|symbol|dingbat|wingding|webding/i;
  const UI_FONT_MAP = {
    'ui-sans-serif': 'system-ui, sans-serif',
    'ui-rounded': 'system-ui, sans-serif',
    'ui-serif': 'serif',
    'ui-monospace': 'monospace',
  };

  function splitTopLevel(str, sep) {
    const out = [];
    let depth = 0;
    let quote = null;
    let cur = '';
    for (let i = 0; i < str.length; i += 1) {
      const ch = str[i];
      if (quote) {
        cur += ch;
        if (ch === '\\' && i + 1 < str.length) {
          cur += str[++i];
          continue;
        }
        if (ch === quote) quote = null;
        continue;
      }
      if (ch === '"' || ch === "'") {
        quote = ch;
        cur += ch;
        continue;
      }
      if (ch === '(') depth += 1;
      else if (ch === ')') depth = Math.max(0, depth - 1);
      if (ch === sep && depth === 0) {
        out.push(cur);
        cur = '';
        continue;
      }
      cur += ch;
    }
    if (cur.trim()) out.push(cur);
    return out;
  }

  function unquoteFont(name) {
    return String(name || '').trim().replace(/^["']|["']$/g, '').trim();
  }

  function inferGenericFromNames(fams) {
    for (const raw of fams) {
      const clean = unquoteFont(raw).toLowerCase();
      if (UI_FONT_MAP[clean]) return UI_FONT_MAP[clean];
    }
    const joined = fams.map((f) => unquoteFont(f).toLowerCase()).join(' ');
    if (/\b(mono|monospace|consolas|menlo|monaco|courier|sfmono|code)\b/.test(joined)) {
      return 'monospace';
    }
    if (/\b(serif|georgia|times|cambria|garamond|palatino|baskerville|didot|bodoni)\b/.test(joined)) {
      return 'serif';
    }
    if (/\b(cursive|comic|brush|script|handwriting)\b/.test(joined)) {
      return 'cursive';
    }
    return 'sans-serif';
  }

  /**
   * Oxygen keeps only the FIRST family of a font-family stack and auto-loads it
   * if it matches a Google Font.
   *
   * 1. Keep var(...) and CSS-wide keywords untouched.
   * 2. Promote the first family in the stack that the reference actually loaded
   *    as a webfont (@font-face / Google Fonts).
   * 3. Otherwise never promote emoji/symbol fonts and never emit an unloaded
   *    named family (which could trigger an unwanted Google Font load in Oxygen):
   *    resolve to the stack's safe generic keyword(s), browser-measured generic,
   *    or an inferred generic.
   */
  function normalizeFontFamily(value, loadedWebFonts = [], opts = {}) {
    const trimmed = String(value || '').trim();
    if (!trimmed) return '';
    if (/^var\(/i.test(trimmed) || CSS_WIDE_KEYWORDS.has(trimmed.toLowerCase())) {
      return trimmed;
    }

    const fams = splitTopLevel(trimmed, ',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (fams.length === 0) return '';

    const webSet = new Set();
    if (loadedWebFonts) {
      for (const f of loadedWebFonts) {
        const clean = unquoteFont(f).toLowerCase();
        if (clean) webSet.add(clean);
      }
    }

    // 1. If any family in the stack is a loaded webfont, promote the first one.
    const webIdx = fams.findIndex((f) => webSet.has(unquoteFont(f).toLowerCase()));
    if (webIdx >= 0) {
      if (webIdx === 0) return fams.join(', ');
      const out = fams.slice();
      const chosen = out.splice(webIdx, 1)[0];
      out.unshift(chosen);
      return out.join(', ');
    }

    // 2. No loaded webfont in stack: resolve to safe generic keyword(s), skipping
    //    emoji/symbol fonts and any unloaded named family.
    const safeGenerics = [];
    for (const raw of fams) {
      const clean = unquoteFont(raw).toLowerCase();
      if (EMOJI_SYMBOL_FONT_RE.test(clean)) continue;
      if (SAFE_GENERIC_FONTS.has(clean) && !safeGenerics.includes(clean)) {
        safeGenerics.push(clean);
      }
    }
    if (safeGenerics.length > 0) {
      return safeGenerics.join(', ');
    }

    // 3. No generic keyword present: prefer browser-measured rendered generic, else infer.
    if (opts && opts.renderedGeneric && SAFE_GENERIC_FONTS.has(opts.renderedGeneric)) {
      return opts.renderedGeneric;
    }
    return inferGenericFromNames(fams);
  }

  return {
    SAFE_GENERIC_FONTS,
    CSS_WIDE_KEYWORDS,
    EMOJI_SYMBOL_FONT_RE,
    UI_FONT_MAP,
    splitTopLevel,
    unquoteFont,
    inferGenericFromNames,
    normalizeFontFamily,
  };
}

const { splitTopLevel, unquoteFont, normalizeFontFamily } = createFontHelpers();

function isUrl(target) {
  return /^https?:\/\//i.test(String(target || '').trim());
}

async function waitForReferenceReady(page, offline) {
  await page.waitForLoadState('networkidle', { timeout: offline ? 1000 : 12000 }).catch(() => {});
  // If Tailwind Play CDN is loaded, wait briefly for its generated <style> to appear
  // (match by injected --tw- rules rather than a magic rule-count threshold so small Tailwind pages don't stall).
  const hasTwScript = await page
    .evaluate(() => Boolean(document.querySelector('script[src*="tailwindcss"]')))
    .catch(() => false);
  if (hasTwScript && !offline) {
    await page
      .waitForFunction(
        () =>
          [...document.styleSheets].some((s) => {
            try {
              if (s.href) return false;
              const txt = s.ownerNode && s.ownerNode.textContent ? s.ownerNode.textContent : '';
              return /--tw-|tailwindcss/.test(txt) && s.cssRules && s.cssRules.length > 0;
            } catch {
              return false;
            }
          }),
        { timeout: 10000 }
      )
      .catch(() => {});
  }
  await page
    .evaluate(() => (document.fonts ? document.fonts.ready.then(() => true) : true))
    .catch(() => {});
  await page
    .evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
    .catch(() => {});
  await page.waitForTimeout(150);
}

function stripUrlHash(u) {
  return String(u || '').split('#')[0];
}

async function convertHtmlToOxygen(opts) {
  if (!opts.input) throw new Error('Missing reference HTML file path or URL.');
  const prefix = normalizePrefix(opts.prefix);
  const collection = opts.collection || prefix.replace(/-+$/, '');
  const variablesCollection = opts.variablesCollection || collection;
  const { bands, source: bpSource } = loadBreakpoints(opts.breakpointsFile);
  const inputIsUrl = isUrl(opts.input);
  const targetUrl = inputIsUrl ? opts.input : pathToFileURL(path.resolve(opts.input)).href;

  if (!inputIsUrl && !fs.existsSync(path.resolve(opts.input))) {
    throw new Error(`Reference HTML file not found: ${path.resolve(opts.input)}`);
  }

  const pw = loadPlaywright();
  const executablePath = resolveChromiumPath(pw);
  const browser = await pw.chromium.launch({
    ...(executablePath ? { executablePath } : {}),
    headless: true,
    args: ['--no-sandbox'],
  });

  try {
    const context = await browser.newContext({
      viewport: { width: bands[0].probeWidth, height: 900 },
      deviceScaleFactor: 1,
      reducedMotion: 'reduce',
      ignoreHTTPSErrors: Boolean(opts.insecure),
    });

    if (opts.offline) {
      await context.route('**/*', (route) => {
        const u = route.request().url();
        if (u.startsWith('file:') || u.startsWith('data:') || u.startsWith('about:')) {
          return route.continue();
        }
        return route.abort('blockedbyclient');
      });
    }

    const page = await context.newPage();
    let response = null;
    try {
      response = await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
    } catch (err) {
      throw new Error(`Refused: failed to load reference "${opts.input}": ${err.message}`);
    }
    if (inputIsUrl && response && response.status() >= 400) {
      throw new Error(`Refused: reference URL returned HTTP ${response.status()} (${targetUrl}).`);
    }
    const postGotoUrl = response ? response.url() : page.url();
    await page.waitForLoadState('load', { timeout: opts.offline ? 2000 : 15000 }).catch(() => {});
    await waitForReferenceReady(page, Boolean(opts.offline));

    // Guard against browser error pages and client-side / meta-refresh redirects
    const finalUrl = page.url();
    if (/^chrome-error:\/\//i.test(finalUrl) || (finalUrl === 'about:blank' && targetUrl !== 'about:blank')) {
      throw new Error(
        `Refused: reference landed on a browser error page (${finalUrl}); check for <meta http-equiv="refresh"> or script redirects.`
      );
    }
    if (!inputIsUrl && stripUrlHash(finalUrl) !== stripUrlHash(targetUrl)) {
      throw new Error(
        `Refused: local reference redirected from ${targetUrl} to ${finalUrl} (meta refresh or script redirect).`
      );
    }
    if (inputIsUrl && postGotoUrl && stripUrlHash(finalUrl) !== stripUrlHash(postGotoUrl)) {
      throw new Error(
        `Refused: reference redirected after initial load from ${postGotoUrl} to ${finalUrl} (meta refresh or script redirect).`
      );
    }

    // Mirror cross-origin <link rel="stylesheet"> rules that throw SecurityError on sheet.cssRules
    // (e.g. Google Fonts Material Symbols Outlined or external component stylesheets) into a readable <style>.
    if (!opts.offline) {
      const blockedHrefs = await page.evaluate(() => {
        const out = [];
        for (const sheet of document.styleSheets) {
          if (!sheet.href) continue;
          if (sheet.ownerNode && document.body && document.body.contains(sheet.ownerNode)) continue;
          try {
            void sheet.cssRules;
          } catch {
            out.push(sheet.href);
          }
        }
        return [...new Set(out)];
      });
      for (const href of blockedHrefs) {
        try {
          const resp = await context.request.get(href, {
            timeout: 10000,
            headers: {
              'User-Agent':
                'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
            },
          });
          if (resp.ok()) {
            const cssText = await resp.text();
            if (cssText && cssText.length < 512 * 1024) {
              await page.evaluate(
                ({ text, src }) => {
                  const st = document.createElement('style');
                  st.setAttribute('data-oxy-inlined-external', src);
                  st.textContent = text;
                  // Prepend so author <style> tags keep higher source-order precedence
                  (document.head || document.documentElement).prepend(st);
                },
                { text: cssText, src: href }
              );
            }
          }
        } catch {
          // Best-effort external stylesheet fetch
        }
      }
    }

    // Ensure declared @font-face entries (including those only used in @media/:hover)
    // have been given a chance to load so document.fonts.check() reflects true availability.
    if (!opts.offline) {
      await page
        .evaluate(async () => {
          if (!document.fonts) return;
          const unloaded = new Set();
          for (const f of document.fonts) {
            if (f.family && f.status === 'unloaded') {
              const clean = String(f.family).trim().replace(/^["']|["']$/g, '').trim();
              if (clean) unloaded.add(clean);
            }
          }
          if (unloaded.size === 0) return;
          const loadAll = Promise.allSettled(
            [...unloaded].slice(0, 24).map((fam) => document.fonts.load(`16px "${fam.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`))
          );
          await Promise.race([loadAll, new Promise((r) => setTimeout(r, 2500))]);
        })
        .catch(() => {});
    }

    // Probe root html font-size at each breakpoint so responsive root font-size changes are captured.
    const rootPxByBand = [];
    for (const band of bands) {
      await page.setViewportSize({ width: band.probeWidth, height: 900 });
      await page.evaluate(() => { void document.documentElement.offsetHeight; }).catch(() => {});
      const px = await page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize) || 16);
      rootPxByBand.push(px);
    }
    await page.setViewportSize({ width: bands[0].probeWidth, height: 900 });
    await page.evaluate(() => { void document.documentElement.offsetHeight; }).catch(() => {});

    // Run full conversion inside the rendered reference DOM so real CSSOM,
    // computed styles, fonts, Tailwind CDN sheets, and layout dimensions are available.
    const result = await page.evaluate(
      ({
        prefix: P,
        collection: COLLECTION,
        markerPrefixAttr: MARKER_PREFIX_ATTR,
        markerCollectionAttr: MARKER_COLLECTION_ATTR,
        bands: BANDS,
        mode: REQUESTED_MODE,
        rootPxTarget,
        rootPxByBand: ROOT_PX_BY_BAND,
        opszMap,
        staticOpszDefaults,
        isOffline: IS_OFFLINE,
        isLocalInput: IS_LOCAL_INPUT,
        fontHelpersSrc,
        cssHelpersSrc,
      }) => {
        const fontHelpers = new Function(`return (${fontHelpersSrc})()`)();
        const {
          SAFE_GENERIC_FONTS,
          splitTopLevel: splitTop,
          unquoteFont,
          normalizeFontFamily: normalizeFontFamilyShared,
        } = fontHelpers;
        const cssHelpers = new Function(`return (${cssHelpersSrc})()`)();
        const {
          decodeHtmlEntities,
          stripControlAndWs,
          checkUrlSafety,
          isLocalRelativeAssetUrl,
          simplifyCalc: simplifyCalcShared,
          fixGridAuto: fixGridAutoShared,
          convertRemToPx: convertRemToPxShared,
          inspectCssValueUrls,
          escapeCssForStyleTag,
        } = cssHelpers;

        const quirks = {
          calc_simplified: 0,
          standalone_border_color_restated: 0,
          grid_auto_expanded: 0,
          reset_keywords_concretized: 0,
          font_stacks_reordered: 0,
          ua_defaults_restated: 0,
          display_none_layout_moved: 0,
          cascade_fixes_added: 0,
          rem_converted_rules: 0,
          svg_sizes_synthesized: 0,
          font_optical_sizing_added: 0,
          opsz_variation_pinned: 0,
          background_none_expanded: 0,
          font_inherit_expanded: 0,
        };
        const fontStackRewritesMap = new Map();
        const breakpointRemapsMap = new Map();
        const warnings = [];
        const droppedMedia = [];
        const droppedAtRules = [];
        const rawCustomCssProps = new Set();
        const removedActiveContent = [];
        const localAssetsMap = new Map();

        const recordRemovedActive = (entry) => {
          removedActiveContent.push(entry);
        };
        const recordLocalAsset = (kind, url, context) => {
          const clean = String(url || '').trim();
          if (!clean) return;
          const key = `${kind}|${clean}`;
          if (!localAssetsMap.has(key)) {
            localAssetsMap.set(key, { kind, url: clean, context: context || kind });
          }
        };

        const RAW_CUSTOM_PROPS = new Set([
          'backdrop-filter', '-webkit-backdrop-filter', 'font-optical-sizing', 'font-variation-settings',
          'clip-path', 'mix-blend-mode', 'mask-image', '-webkit-mask-image', 'text-stroke', '-webkit-text-stroke',
          '-webkit-background-clip', 'background-clip', 'scroll-snap-type', 'scroll-snap-align', 'overscroll-behavior',
          'appearance', '-webkit-appearance', 'resize', 'accent-color', 'caret-color', 'scroll-margin-top',
          'text-wrap', 'writing-mode', 'font-variant-numeric', 'font-feature-settings', 'hyphens',
        ]);

        const INHERITED = new Set([
          'color', 'font-family', 'font-size', 'font-weight', 'font-style', 'line-height', 'letter-spacing',
          'text-align', 'text-transform', 'white-space', 'word-spacing', 'list-style-type', 'list-style-position',
          'list-style-image', 'cursor', 'visibility', 'text-indent', 'word-break', 'overflow-wrap', 'direction',
          'font-feature-settings', 'font-variation-settings', '-webkit-font-smoothing', '-moz-osx-font-smoothing',
          'text-rendering', 'tab-size', '-webkit-text-size-adjust', 'text-size-adjust', 'border-collapse',
          'caption-side', 'quotes', 'text-shadow', 'hyphens', 'font-variant-numeric',
        ]);

        const CONCRETE_INITIALS = {
          'grid-column-start': 'auto',
          'grid-column-end': 'auto',
          'grid-row-start': 'auto',
          'grid-row-end': 'auto',
          'grid-column': 'auto / auto',
          'grid-row': 'auto / auto',
          'grid-area': 'auto / auto',
          'grid-template-columns': 'none',
          'grid-template-rows': 'none',
          'grid-auto-flow': 'row',
          'width': 'auto',
          'height': 'auto',
          'min-width': '0px',
          'min-height': '0px',
          'max-width': 'none',
          'max-height': 'none',
          'position': 'static',
          'top': 'auto',
          'right': 'auto',
          'bottom': 'auto',
          'left': 'auto',
          'inset': 'auto',
          'z-index': 'auto',
          'flex-direction': 'row',
          'flex-wrap': 'nowrap',
          'align-items': 'normal',
          'align-content': 'normal',
          'justify-content': 'normal',
          'justify-items': 'normal',
          'align-self': 'auto',
          'justify-self': 'auto',
          'place-items': 'normal',
          'place-content': 'normal',
          'flex-grow': '0',
          'flex-shrink': '1',
          'flex-basis': 'auto',
          'order': '0',
          'gap': '0px',
          'row-gap': '0px',
          'column-gap': '0px',
          'opacity': '1',
          'transform': 'none',
          'translate': 'none',
          'rotate': 'none',
          'scale': 'none',
          'box-shadow': 'none',
          'background-color': 'transparent',
          'background-image': 'none',
          'overflow': 'visible',
          'overflow-x': 'visible',
          'overflow-y': 'visible',
          'text-decoration-line': 'none',
          'text-decoration': 'none',
          'float': 'none',
          'clear': 'none',
          'aspect-ratio': 'auto',
          'object-fit': 'fill',
          'clip-path': 'none',
          'filter': 'none',
          'backdrop-filter': 'none',
          'pointer-events': 'auto',
          'border-top-width': '0px',
          'border-right-width': '0px',
          'border-bottom-width': '0px',
          'border-left-width': '0px',
          'border-top-style': 'none',
          'border-right-style': 'none',
          'border-bottom-style': 'none',
          'border-left-style': 'none',
          'border-top-left-radius': '0px',
          'border-top-right-radius': '0px',
          'border-bottom-left-radius': '0px',
          'border-bottom-right-radius': '0px',
          'outline-style': 'none',
          'outline-width': '0px',
        };

        const LAYOUT_PROPS_RE = /^(align-items|align-content|justify-content|justify-items|flex-direction|flex-wrap|gap|row-gap|column-gap|grid-template-columns|grid-template-rows|grid-auto-flow|grid-auto-columns|grid-auto-rows|place-items|place-content)$/;

        const parseDecls = (cssText) =>
          splitTop(cssText, ';')
            .map((part) => {
              const i = part.indexOf(':');
              if (i < 0) return null;
              const prop = part.slice(0, i).trim();
              let val = part.slice(i + 1).trim();
              let imp = '';
              if (/!important\s*$/i.test(val)) {
                imp = 'important';
                val = val.replace(/\s*!important\s*$/i, '').trim();
              }
              if (!prop || val === '') return null;
              return { prop, val, imp };
            })
            .filter(Boolean);

        const formatDecls = (decls) =>
          decls
            .map((d) => `${d.prop}: ${d.val}${d.imp ? ' !important' : ''};`)
            .join(' ');

        // Detect loaded webfonts using document.fonts / document.fonts.check(),
        // plus declared Google Fonts links/@imports (tracking whether each requests an opsz axis).
        const declaredGoogleFonts = new Set();
        const staticGoogleFonts = new Set();
        const variableOpszGoogleFonts = new Set();

        const parseGoogleFontsHref = (href) => {
          if (!href) return;
          let fontsHost = '';
          try { fontsHost = new URL(href, 'https://invalid.example/').hostname.toLowerCase(); } catch { return; }
          if (fontsHost !== 'fonts.googleapis.com') return;
          for (const m of href.matchAll(/family=([^&#]+)/gi)) {
            const spec = decodeURIComponent(m[1]);
            const parts = spec.split(':');
            const fam = (parts[0] || '').replace(/\+/g, ' ').trim().toLowerCase();
            if (!fam) continue;
            declaredGoogleFonts.add(fam);
            const axisSpec = parts.slice(1).join(':');
            if (/\bopsz\b/i.test(axisSpec)) {
              variableOpszGoogleFonts.add(fam);
            } else {
              staticGoogleFonts.add(fam);
            }
          }
        };

        for (const link of document.querySelectorAll('link[rel="stylesheet"][href*="fonts.googleapis.com"]')) {
          parseGoogleFontsHref(link.getAttribute('href') || '');
        }
        for (const sheet of document.styleSheets) {
          let rlist;
          try {
            rlist = sheet.cssRules;
          } catch {
            continue;
          }
          if (!rlist) continue;
          for (const r of rlist) {
            if (r instanceof CSSImportRule && r.href) {
              parseGoogleFontsHref(r.href);
            }
          }
        }

        const fontFaceStatuses = new Map();
        if (document.fonts) {
          for (const f of document.fonts) {
            if (!f.family) continue;
            const clean = unquoteFont(f.family).toLowerCase();
            if (!clean) continue;
            if (!fontFaceStatuses.has(clean)) fontFaceStatuses.set(clean, new Set());
            fontFaceStatuses.get(clean).add(f.status);
          }
        }

        const loadedWebFonts = new Set();
        for (const [clean, statuses] of fontFaceStatuses) {
          if (SAFE_GENERIC_FONTS.has(clean)) continue;
          let isLoaded = statuses.has('loaded');
          if (!isLoaded && document.fonts && typeof document.fonts.check === 'function') {
            try {
              isLoaded = document.fonts.check(`16px "${clean.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`);
            } catch {
              isLoaded = false;
            }
          }
          if (isLoaded) loadedWebFonts.add(clean);
        }
        if (IS_OFFLINE) {
          for (const fam of declaredGoogleFonts) {
            if (!fontFaceStatuses.has(fam)) loadedWebFonts.add(fam);
          }
        }

        // Measure rendered generic fallback via canvas when a stack lacks any generic keyword.
        const fontProbeCanvas = document.createElement('canvas');
        const fontProbeCtx = fontProbeCanvas.getContext('2d');
        const PROBE_STR = 'Hamburgefonstiv 0123456789 Il1| O0Q gaeftryWM @#%&';
        const measureStack = (ff) => {
          if (!fontProbeCtx) return null;
          fontProbeCtx.font = `normal 400 72px ${ff}`;
          const m1 = fontProbeCtx.measureText(PROBE_STR);
          const mI = fontProbeCtx.measureText('iiiiiiiiii');
          const mW = fontProbeCtx.measureText('WWWWWWWWWW');
          return {
            w1: m1.width,
            wI: mI.width,
            wW: mW.width,
            asc: m1.fontBoundingBoxAscent || m1.actualBoundingBoxAscent || 0,
            desc: m1.fontBoundingBoxDescent || m1.actualBoundingBoxDescent || 0,
          };
        };
        const genericProbeMetrics = {
          'system-ui': measureStack('system-ui'),
          'sans-serif': measureStack('sans-serif'),
          serif: measureStack('serif'),
          monospace: measureStack('monospace'),
        };
        const renderedGenericCache = new Map();
        const detectRenderedGeneric = (stackStr) => {
          if (renderedGenericCache.has(stackStr)) return renderedGenericCache.get(stackStr);
          const m = measureStack(stackStr);
          let best = null;
          if (m) {
            let bestDist = Infinity;
            for (const g of ['sans-serif', 'system-ui', 'serif', 'monospace']) {
              const gm = genericProbeMetrics[g];
              if (!gm) continue;
              const d = Math.abs(m.w1 - gm.w1) + Math.abs(m.wI - gm.wI) + Math.abs(m.wW - gm.wW) + Math.abs(m.asc - gm.asc);
              if (d < bestDist) {
                bestDist = d;
                best = g;
              }
            }
            if (bestDist > 20) best = null;
          }
          renderedGenericCache.set(stackStr, best);
          return best;
        };

        const normalizeFontStack = (val) => {
          const orig = String(val || '').trim();
          if (!orig) return orig;
          const fams = splitTop(orig, ',').map((x) => x.trim()).filter(Boolean);
          const hasGeneric = fams.some((f) => SAFE_GENERIC_FONTS.has(unquoteFont(f).toLowerCase()));
          const hasWeb = fams.some((f) => loadedWebFonts.has(unquoteFont(f).toLowerCase()));
          const renderedGeneric = !hasWeb && !hasGeneric ? detectRenderedGeneric(orig) : null;
          const next = normalizeFontFamilyShared(orig, loadedWebFonts, { renderedGeneric });
          if (next !== orig) {
            quirks.font_stacks_reordered += 1;
            if (!fontStackRewritesMap.has(orig)) fontStackRewritesMap.set(orig, next);
          }
          return next;
        };

        const simplifyCalcStr = (s) => {
          const next = simplifyCalcShared(s);
          if (next !== s) quirks.calc_simplified += 1;
          return next;
        };

        const fixGridAutoStr = (s) => {
          const next = fixGridAutoShared(s);
          if (next !== s) quirks.grid_auto_expanded += 1;
          return next;
        };

        const convertRemStr = (s, htmlPx) => {
          const next = convertRemToPxShared(s, htmlPx, rootPxTarget);
          if (next !== s) quirks.rem_converted_rules += 1;
          return next;
        };

        const TAG_DEFAULT_DISPLAY = {
          span: 'inline', a: 'inline', strong: 'inline', em: 'inline', b: 'inline', i: 'inline',
          small: 'inline', label: 'inline', code: 'inline', abbr: 'inline', cite: 'inline',
          sub: 'inline', sup: 'inline', time: 'inline', mark: 'inline', kbd: 'inline',
          img: 'inline-block', input: 'inline-block', button: 'inline-block', select: 'inline-block',
          textarea: 'inline-block', svg: 'inline-block',
          li: 'list-item', table: 'table', thead: 'table-header-group', tbody: 'table-row-group',
          tfoot: 'table-footer-group', tr: 'table-row', td: 'table-cell', th: 'table-cell',
        };

        const concreteReset = (prop, el) => {
          quirks.reset_keywords_concretized += 1;
          if (prop === 'display') {
            const tag = el && el.tagName ? el.tagName.toLowerCase() : 'div';
            return TAG_DEFAULT_DISPLAY[tag] || 'block';
          }
          if (/^(margin|padding)(-(top|right|bottom|left))?$/.test(prop)) return '0px';
          if (INHERITED.has(prop)) return 'inherit';
          if (Object.prototype.hasOwnProperty.call(CONCRETE_INITIALS, prop)) return CONCRETE_INITIALS[prop];
          if (el) {
            const cv = getComputedStyle(el).getPropertyValue(prop);
            if (cv && !/^(initial|unset|revert)$/.test(cv)) return cv;
          }
          return 'none';
        };

        const DANGEROUS_CSS_PROPS = new Set(['behavior', '-moz-binding']);
        const ANIM_KEYWORDS = new Set([
          'none', 'ease', 'ease-in', 'ease-out', 'ease-in-out', 'linear',
          'step-start', 'step-end', 'infinite', 'normal', 'reverse', 'alternate',
          'alternate-reverse', 'forwards', 'backwards', 'both', 'running', 'paused',
          'initial', 'inherit', 'unset', 'revert', 'revert-layer', 'auto',
        ]);
        const keyframeRenames = new Map();

        const splitAnimTokens = (str) => {
          const out = [];
          let cur = '';
          let depth = 0;
          let quote = null;
          for (let i = 0; i < str.length; i += 1) {
            const ch = str[i];
            if (quote) {
              cur += ch;
              if (ch === '\\' && i + 1 < str.length) {
                cur += str[++i];
                continue;
              }
              if (ch === quote) quote = null;
              continue;
            }
            if (ch === '"' || ch === "'") {
              quote = ch;
              cur += ch;
              continue;
            }
            if (ch === '(') depth += 1;
            else if (ch === ')') depth = Math.max(0, depth - 1);
            if (/\s/.test(ch) && depth === 0) {
              if (cur) {
                out.push(cur);
                cur = '';
              }
              continue;
            }
            cur += ch;
          }
          if (cur) out.push(cur);
          return out;
        };

        const rewriteAnimationDeclValue = (propLower, val) => {
          if (keyframeRenames.size === 0) return val;
          const layers = splitTop(String(val || ''), ',');
          if (propLower === 'animation-name' || propLower === '-webkit-animation-name') {
            return layers
              .map((layer) => {
                const t = layer.trim();
                const unq = t.replace(/^["']|["']$/g, '').trim();
                return keyframeRenames.has(unq) ? keyframeRenames.get(unq) : t;
              })
              .join(', ');
          }
          if (propLower === 'animation' || propLower === '-webkit-animation') {
            return layers
              .map((layer) => {
                const toks = splitAnimTokens(layer.trim());
                let replaced = false;
                for (let idx = toks.length - 1; idx >= 0; idx -= 1) {
                  const tok = toks[idx];
                  if (tok.includes('(') || /^-?[\d.]+(?:s|ms)?$/i.test(tok)) continue;
                  const unq = tok.replace(/^["']|["']$/g, '').trim();
                  if (ANIM_KEYWORDS.has(unq.toLowerCase()) && tok === unq) continue;
                  if (keyframeRenames.has(unq)) {
                    toks[idx] = keyframeRenames.get(unq);
                    replaced = true;
                    break;
                  }
                }
                if (!replaced) {
                  for (let idx = toks.length - 1; idx >= 0; idx -= 1) {
                    const tok = toks[idx];
                    if (tok.includes('(') || /^-?[\d.]+(?:s|ms)?$/i.test(tok)) continue;
                    const unq = tok.replace(/^["']|["']$/g, '').trim();
                    if (keyframeRenames.has(unq)) {
                      toks[idx] = keyframeRenames.get(unq);
                      break;
                    }
                  }
                }
                return toks.join(' ');
              })
              .join(', ');
          }
          return val;
        };

        const rootVarValues = new Map();
        const normalizeDeclarations = (cssText, el, htmlPx, varRenameFn, { recordRemovals = false, location = '' } = {}) => {
          let txt = cssText;
          if (varRenameFn) txt = varRenameFn(txt);
          txt = simplifyCalcStr(txt);
          txt = convertRemStr(txt, htmlPx);

          // Expand collapsed Chrome font-inherit sequence cleanly
          if (/font-style:\s*inherit;(?:\s*font-[\w-]+:\s*inherit;|\s*line-height:\s*inherit;)+/i.test(txt)) {
            txt = txt.replace(/font-style:\s*inherit;(?:\s*font-[\w-]+:\s*inherit;|\s*line-height:\s*inherit;)+/gi, 'font: inherit; ');
          }

          let decls = parseDecls(txt);
          const expanded = [];
          const hasProp = (p) => decls.some((d) => d.prop === p);

          for (const d of decls) {
            const propLower = d.prop.toLowerCase();
            if (DANGEROUS_CSS_PROPS.has(propLower)) {
              if (recordRemovals) {
                recordRemovedActive({
                  kind: 'dangerous_css_prop',
                  action: 'removed',
                  property: propLower,
                  ...(location ? { location } : {}),
                  detail: `${propLower}: ${d.val.slice(0, 80)}`,
                });
              }
              continue;
            }
            const urlCheck = inspectCssValueUrls(d.val);
            if (!urlCheck.safe) {
              if (recordRemovals) {
                recordRemovedActive({
                  kind: 'dangerous_css_url',
                  action: 'removed',
                  property: propLower,
                  ...(location ? { location } : {}),
                  detail: urlCheck.reasons.join(', '),
                });
              }
              continue;
            }
            for (const u of urlCheck.urls) {
              if (isLocalRelativeAssetUrl(u, IS_LOCAL_INPUT)) {
                recordLocalAsset('css_url', u, propLower);
              }
            }
            if (d.prop === 'font' && d.val.toLowerCase() === 'inherit') {
              quirks.font_inherit_expanded += 1;
              for (const fp of ['font-family', 'font-size', 'font-weight', 'font-style', 'line-height']) {
                if (!hasProp(fp)) expanded.push({ prop: fp, val: 'inherit', imp: d.imp });
              }
              continue;
            }
            if (d.prop === 'background' && d.val.toLowerCase() === 'none') {
              quirks.background_none_expanded += 1;
              expanded.push({ prop: 'background-color', val: 'transparent', imp: d.imp });
              expanded.push({ prop: 'background-image', val: 'none', imp: d.imp });
              continue;
            }
            if (/^(initial|unset|revert)$/i.test(d.val)) {
              const concrete = concreteReset(d.prop, el);
              expanded.push({ prop: d.prop, val: concrete, imp: d.imp });
              continue;
            }
            if (d.prop === 'font-family') {
              const nf = normalizeFontStack(d.val);
              expanded.push({ prop: 'font-family', val: nf, imp: d.imp });
              let checkVal = nf;
              const varM = nf.match(/^var\(\s*(--[\w-]+)/);
              if (varM && rootVarValues.has(varM[1])) {
                checkVal = normalizeFontFamilyShared(rootVarValues.get(varM[1]), loadedWebFonts) || rootVarValues.get(varM[1]);
              }
              const firstFam = unquoteFont(splitTop(checkVal, ',')[0] || '').toLowerCase();
              // General optical-size rule: only disable auto optical sizing when the reference
              // requested a Google Font statically (without an opsz axis), because Oxygen auto-loads
              // the variable font. Leave variable-opsz Google Fonts and non-Google fonts untouched.
              if (
                firstFam &&
                staticGoogleFonts.has(firstFam) &&
                !variableOpszGoogleFonts.has(firstFam) &&
                !hasProp('font-optical-sizing') &&
                !expanded.some((x) => x.prop === 'font-optical-sizing')
              ) {
                quirks.font_optical_sizing_added += 1;
                expanded.push({ prop: 'font-optical-sizing', val: 'none', imp: '' });
              }
              // Explicit --opsz pins always apply. The built-in table applies only when the
              // reference requested the family statically: Google then serves a fixed optical
              // size, which `font-optical-sizing: none` on Oxygen's variable build does not match.
              const isStaticRequest = staticGoogleFonts.has(firstFam) && !variableOpszGoogleFonts.has(firstFam);
              const hasOwn = (m) => m && Object.prototype.hasOwnProperty.call(m, firstFam);
              const pin = hasOwn(opszMap)
                ? opszMap[firstFam]
                : (isStaticRequest && hasOwn(staticOpszDefaults) ? staticOpszDefaults[firstFam] : null);
              if (pin !== null && !hasProp('font-variation-settings')) {
                quirks.opsz_variation_pinned += 1;
                expanded.push({ prop: 'font-variation-settings', val: `'opsz' ${pin}`, imp: '' });
              }
              continue;
            }
            if (
              propLower === 'animation' ||
              propLower === 'animation-name' ||
              propLower === '-webkit-animation' ||
              propLower === '-webkit-animation-name'
            ) {
              expanded.push({ prop: d.prop, val: rewriteAnimationDeclValue(propLower, d.val), imp: d.imp });
              continue;
            }
            if (d.prop === 'border-color') {
              const parts = d.val.match(/(rgba?\([^)]*\)|hsla?\([^)]*\)|oklch\([^)]*\)|color-mix\([^)]*\)|var\([^)]*\)|[^\s]+)/g) || [];
              if (parts.length === 1) {
                for (const sd of ['top', 'right', 'bottom', 'left']) {
                  expanded.push({ prop: `border-${sd}-color`, val: parts[0], imp: d.imp });
                }
                continue;
              }
            }
            expanded.push(d);
          }

          // Quirk: standalone border-*-color without width/style in the same rule -> restate full side shorthand
          const hasAnyBorderWidthOrStyle = expanded.some(
            (d) => /^border(-(top|right|bottom|left))?(-width|-style)?$/.test(d.prop) && !d.prop.endsWith('-color')
          );
          const hasSideColorOnly = expanded.some((d) => /^border-(top|right|bottom|left)-color$/.test(d.prop));
          let finalDecls = expanded;
          if (el && hasSideColorOnly && !hasAnyBorderWidthOrStyle) {
            const cs = getComputedStyle(el);
            let restated = false;
            finalDecls = expanded.map((d) => {
              const m = d.prop.match(/^border-(top|right|bottom|left)-color$/);
              if (!m) return d;
              const sd = m[1];
              const bw = cs.getPropertyValue(`border-${sd}-width`);
              const bs = cs.getPropertyValue(`border-${sd}-style`);
              if (bs && bs !== 'none' && bw && bw !== '0px') {
                restated = true;
                return { prop: `border-${sd}`, val: `${bw} ${bs} ${d.val}`, imp: d.imp };
              }
              return d;
            });
            if (restated) quirks.standalone_border_color_restated += 1;
          }

          for (const d of finalDecls) {
            if (RAW_CUSTOM_PROPS.has(d.prop)) rawCustomCssProps.add(d.prop);
          }

          return fixGridAutoStr(formatDecls(finalDecls));
        };

        // Collect and audit all CSS rules ONCE before choosing preserve/merged mode so
        // removed_active_content is accurate (one entry per removed source item) and identical across modes.
        const body = document.body;
        const htmlEl = document.documentElement;
        const allStyleRules = []; // { rule, mediaConds: string[], sanitizedCssText: string }
        let hasTwVars = false;
        let hasMinWidthMedia = false;

        const auditDeclBlock = (cssBlockText, loc) => {
          for (const d of parseDecls(cssBlockText)) {
            const propLower = d.prop.toLowerCase();
            if (DANGEROUS_CSS_PROPS.has(propLower)) {
              recordRemovedActive({
                kind: 'dangerous_css_prop',
                action: 'removed',
                property: propLower,
                location: loc,
                detail: `${propLower}: ${d.val.slice(0, 80)}`,
              });
              continue;
            }
            const urlCheck = inspectCssValueUrls(d.val);
            if (!urlCheck.safe) {
              recordRemovedActive({
                kind: 'dangerous_css_url',
                action: 'removed',
                property: propLower,
                location: loc,
                detail: urlCheck.reasons.join(', '),
              });
            }
          }
        };

        const walkRawCssForAudit = (cssText, mediaPrefix = '') => {
          const clean = String(cssText || '').replace(/\/\*[\s\S]*?\*\//g, '');
          let i = 0;
          while (i < clean.length) {
            while (i < clean.length && /\s/.test(clean[i])) i += 1;
            if (i >= clean.length) break;

            const start = i;
            let quote = null;
            let paren = 0;
            while (i < clean.length) {
              const ch = clean[i];
              if (quote) {
                if (ch === '\\' && i + 1 < clean.length) {
                  i += 2;
                  continue;
                }
                if (ch === quote) quote = null;
                i += 1;
                continue;
              }
              if (ch === '"' || ch === "'") {
                quote = ch;
                i += 1;
                continue;
              }
              if (ch === '(') paren += 1;
              else if (ch === ')') paren = Math.max(0, paren - 1);
              else if (paren === 0 && (ch === '{' || ch === ';')) break;
              i += 1;
            }
            const prelude = clean.slice(start, i).trim();
            if (i >= clean.length) break;
            if (clean[i] === ';') {
              i += 1;
              if (/^@import\b/i.test(prelude)) {
                recordRemovedActive({
                  kind: 'css_import',
                  action: 'removed',
                  property: '@import',
                  location: mediaPrefix ? `${mediaPrefix} > @import` : '@import',
                  detail: prelude.slice(0, 120),
                });
              }
              continue;
            }

            const bodyStart = i + 1;
            let depth = 1;
            i += 1;
            quote = null;
            while (i < clean.length && depth > 0) {
              const ch = clean[i];
              if (quote) {
                if (ch === '\\' && i + 1 < clean.length) {
                  i += 2;
                  continue;
                }
                if (ch === quote) quote = null;
                i += 1;
                continue;
              }
              if (ch === '"' || ch === "'") {
                quote = ch;
                i += 1;
                continue;
              }
              if (ch === '{') depth += 1;
              else if (ch === '}') depth -= 1;
              i += 1;
            }
            const blockBody = clean.slice(bodyStart, depth === 0 ? i - 1 : i);
            if (!prelude) continue;

            if (prelude.startsWith('@')) {
              if (/^@(?:media|supports|layer|container)\b/i.test(prelude)) {
                const nextPfx = mediaPrefix ? `${mediaPrefix} > ${prelude.slice(0, 60)}` : prelude.slice(0, 60);
                walkRawCssForAudit(blockBody, nextPfx);
              } else if (/^@(?:-(?:webkit|moz|o)-)?keyframes\b/i.test(prelude)) {
                // Walk keyframe step blocks (from / to / 0% / 50% ...)
                const kfLabel = prelude.replace(/\s+/g, ' ').slice(0, 72);
                walkRawCssForAudit(blockBody, kfLabel);
              } else if (/^@font-face\b/i.test(prelude)) {
                auditDeclBlock(blockBody, '@font-face');
              }
              continue;
            }

            const shortPrelude = prelude.replace(/\s+/g, ' ').slice(0, 80);
            const loc = mediaPrefix ? `${mediaPrefix} ${shortPrelude}` : shortPrelude;
            auditDeclBlock(blockBody, loc);
          }
        };

        const sourceAuditedStyleNodes = new Set();
        for (const stEl of document.querySelectorAll('style')) {
          if (stEl.textContent) {
            walkRawCssForAudit(stEl.textContent);
          }
          sourceAuditedStyleNodes.add(stEl);
        }

        const sanitizeDeclText = (cssText, loc, recordRemovals) => {
          const decls = parseDecls(cssText);
          const kept = [];
          for (const d of decls) {
            const propLower = d.prop.toLowerCase();
            if (DANGEROUS_CSS_PROPS.has(propLower)) {
              if (recordRemovals) {
                recordRemovedActive({
                  kind: 'dangerous_css_prop',
                  action: 'removed',
                  property: propLower,
                  location: loc,
                  detail: `${propLower}: ${d.val.slice(0, 80)}`,
                });
              }
              continue;
            }
            const urlCheck = inspectCssValueUrls(d.val);
            if (!urlCheck.safe) {
              if (recordRemovals) {
                recordRemovedActive({
                  kind: 'dangerous_css_url',
                  action: 'removed',
                  property: propLower,
                  location: loc,
                  detail: urlCheck.reasons.join(', '),
                });
              }
              continue;
            }
            kept.push(d);
          }
          return formatDecls(kept);
        };

        const rawKeyframes = []; // { origName, prefixedName, steps: Array<{ keyText, cleaned }> }
        const sanitizeKeyframesRule = (kfRule, isSourceAudited) => {
          const origName = String(kfRule.name || '').trim();
          if (!origName) return null;
          const prefixedName = origName.startsWith(P) ? origName : `${P}${origName}`;
          keyframeRenames.set(origName, prefixedName);
          keyframeRenames.set(prefixedName, prefixedName);
          const steps = [];
          for (const step of kfRule.cssRules || []) {
            const keyText = (step.keyText || '').trim();
            if (!keyText) continue;
            const loc = `@keyframes ${origName} ${keyText}`;
            const cleaned = sanitizeDeclText(step.style ? step.style.cssText : '', loc, !isSourceAudited);
            if (cleaned) {
              steps.push({ keyText, cleaned });
            }
          }
          if (steps.length === 0) return null;
          return { origName, prefixedName, steps };
        };

        const buildKeyframesCss = (transformDeclFn) => {
          const out = [];
          const baseRootPx = ROOT_PX_BY_BAND[0] || 16;
          for (const kf of rawKeyframes) {
            const renderedSteps = [];
            for (const st of kf.steps) {
              let decls = st.cleaned;
              if (transformDeclFn) decls = transformDeclFn(decls);
              decls = convertRemStr(simplifyCalcStr(decls), baseRootPx);
              if (decls && decls.trim()) {
                renderedSteps.push(`  ${st.keyText} { ${decls.trim()} }`);
              }
            }
            if (renderedSteps.length > 0) {
              out.push(`@keyframes ${kf.prefixedName} {\n${renderedSteps.join('\n')}\n}`);
            }
          }
          return out;
        };

        const walkRules = (ruleList, mediaConds, isSourceAudited) => {
          const mediaLabel = mediaConds.length ? `@media ${mediaConds.join(' and ')}` : '';
          for (const r of ruleList) {
            if (r instanceof CSSStyleRule) {
              for (let i = 0; i < r.style.length; i += 1) {
                if (r.style[i].startsWith('--tw-')) hasTwVars = true;
              }
              const loc = mediaLabel ? `${mediaLabel} ${r.selectorText.slice(0, 80)}` : r.selectorText.slice(0, 80);
              const sanitizedCssText = sanitizeDeclText(r.style.cssText, loc, !isSourceAudited);
              allStyleRules.push({ rule: r, mediaConds, sanitizedCssText });
            } else if (r instanceof CSSMediaRule) {
              const cond = (r.conditionText || (r.media && r.media.mediaText) || '').trim();
              if (/min-width/i.test(cond)) hasMinWidthMedia = true;
              walkRules(r.cssRules, [...mediaConds, cond], isSourceAudited);
            } else if (typeof CSSLayerBlockRule !== 'undefined' && r instanceof CSSLayerBlockRule) {
              walkRules(r.cssRules, mediaConds, isSourceAudited);
            } else if (typeof CSSSupportsRule !== 'undefined' && r instanceof CSSSupportsRule) {
              let supported = true;
              try {
                supported = CSS.supports(r.conditionText);
              } catch {
                supported = true;
              }
              if (supported) walkRules(r.cssRules, mediaConds, isSourceAudited);
              else droppedAtRules.push(`@supports ${r.conditionText}`);
            } else if (typeof CSSKeyframesRule !== 'undefined' && r instanceof CSSKeyframesRule) {
              const cleanKf = sanitizeKeyframesRule(r, isSourceAudited);
              if (cleanKf) rawKeyframes.push(cleanKf);
            } else if (r instanceof CSSFontFaceRule) {
              if (!isSourceAudited && r.style) {
                auditDeclBlock(r.style.cssText, '@font-face');
              }
            } else if (r instanceof CSSImportRule) {
              if (!isSourceAudited) {
                recordRemovedActive({
                  kind: 'css_import',
                  action: 'removed',
                  property: '@import',
                  location: mediaLabel ? `${mediaLabel} > @import` : '@import',
                  detail: (r.href || r.cssText || '@import').slice(0, 120),
                });
              }
            } else if (typeof CSSLayerStatementRule !== 'undefined' && r instanceof CSSLayerStatementRule) {
              // Layer order declaration
            } else {
              droppedAtRules.push((r.cssText || '').slice(0, 80));
            }
          }
        };

        for (const sheet of document.styleSheets) {
          // Do not import CSS from <link> elements injected inside <body> (they are removed below)
          if (sheet.ownerNode && body && body.contains(sheet.ownerNode) && (sheet.ownerNode.tagName || '').toLowerCase() === 'link') {
            continue;
          }
          let rulesList;
          try {
            rulesList = sheet.cssRules;
          } catch {
            continue;
          }
          const isSourceAudited = Boolean(sheet.ownerNode && sourceAuditedStyleNodes.has(sheet.ownerNode));
          if (rulesList) walkRules(rulesList, [], isSourceAudited);
        }

        // Detect Tailwind & choose mode
        const hasTwScript = Boolean(document.querySelector('script[src*="tailwindcss"]'));
        const hasEscapedClasses = [...document.body.querySelectorAll('[class]')].some((el) =>
          [...el.classList].some((c) => /[:[\]/!]/.test(c))
        );
        const isTailwind = hasTwScript || hasTwVars || hasEscapedClasses;
        const chosenMode =
          REQUESTED_MODE === 'auto'
            ? isTailwind || hasMinWidthMedia
              ? 'merged'
              : 'preserve'
            : REQUESTED_MODE;

        // Collect static limitations & sanitize hostile/active content across the entire document
        const ACTIVE_TAGS = new Set(['script', 'iframe', 'object', 'embed', 'portal', 'base', 'template']);
        const SMIL_ANIM_TAGS = new Set(['set', 'animate', 'animatetransform', 'animatemotion']);
        const SMIL_VALUE_ATTRS = new Set(['to', 'from', 'by', 'values']);
        const BODY_LINK_ACTIVE_RELS = new Set([
          'stylesheet', 'import', 'preload', 'modulepreload', 'prefetch', 'prerender', 'manifest', 'dns-prefetch', 'preconnect',
        ]);
        const URL_ATTRS = new Set([
          'href', 'src', 'action', 'formaction', 'xlink:href', 'poster', 'data', 'srcset', 'ping', 'background',
        ]);
        const IMAGE_URL_TAGS = new Set(['img', 'source', 'video']);

        let scriptCount = 0;
        let noscriptCount = 0;
        let strippedEventHandlers = 0;

        const shortElementPath = (el, rootLabel = 'body') => {
          const parts = [];
          let cur = el;
          let depth = 0;
          while (cur && cur.nodeType === 1 && depth < 4) {
            const tag = (cur.localName || cur.tagName || '').toLowerCase();
            if (cur === body || cur === document.head) {
              parts.unshift(tag);
              break;
            }
            let seg = tag;
            if (cur.id && /^[A-Za-z0-9_-]{1,32}$/.test(cur.id)) {
              seg += `#${cur.id}`;
            } else {
              const clsAttr = typeof cur.getAttribute === 'function' ? (cur.getAttribute('class') || '').trim() : '';
              const firstCls = clsAttr.split(/\s+/).find((c) => /^[A-Za-z0-9_-]{1,24}$/.test(c));
              if (firstCls) {
                seg += `.${firstCls}`;
              } else if (cur.parentElement) {
                const sibs = [...cur.parentElement.children].filter(
                  (x) => (x.localName || x.tagName || '').toLowerCase() === tag
                );
                if (sibs.length > 1) seg += `:nth-of-type(${sibs.indexOf(cur) + 1})`;
              }
            }
            parts.unshift(seg);
            cur = cur.parentElement;
            depth += 1;
          }
          if (parts.length === 0) return rootLabel;
          if (parts[0] !== rootLabel && rootLabel === 'template') parts.unshift('template');
          return parts.join(' > ').slice(0, 96);
        };

        // Parse srcset candidates safely (handling commas inside data: URIs)
        const parseSrcsetCandidates = (raw) => {
          const s = String(raw || '').trim();
          const out = [];
          let i = 0;
          while (i < s.length) {
            while (i < s.length && /[\s,]/.test(s[i])) i += 1;
            if (i >= s.length) break;
            const start = i;
            if (s.slice(i, i + 5).toLowerCase() === 'data:') {
              // Data URI contains a comma; read until whitespace (or end)
              while (i < s.length && !/\s/.test(s[i])) i += 1;
            } else {
              while (i < s.length && !/[\s,]/.test(s[i])) i += 1;
            }
            const url = s.slice(start, i);
            while (i < s.length && /\s/.test(s[i])) i += 1;
            const descStart = i;
            let inParen = 0;
            while (i < s.length && (s[i] !== ',' || inParen > 0)) {
              if (s[i] === '(') inParen += 1;
              else if (s[i] === ')') inParen = Math.max(0, inParen - 1);
              i += 1;
            }
            const desc = s.slice(descStart, i).trim();
            if (url) out.push({ url, desc });
          }
          return out;
        };

        const sanitizeInlineStyleAttr = (el, tag, elLoc, mutate) => {
          const rawStyle = el.getAttribute('style');
          if (!rawStyle || !rawStyle.trim()) return;
          const decls = parseDecls(rawStyle);
          if (!decls.length) return;
          const kept = [];
          let changed = false;
          for (const d of decls) {
            const propLower = d.prop.toLowerCase();
            if (DANGEROUS_CSS_PROPS.has(propLower)) {
              changed = true;
              recordRemovedActive({
                kind: 'dangerous_css_prop',
                action: 'removed',
                element: tag,
                attr: 'style',
                property: propLower,
                location: `${elLoc}[style]`,
                detail: `${propLower}: ${d.val.slice(0, 80)}`,
              });
              continue;
            }
            const urlCheck = inspectCssValueUrls(d.val);
            if (!urlCheck.safe) {
              changed = true;
              recordRemovedActive({
                kind: 'dangerous_css_url',
                action: 'removed',
                element: tag,
                attr: 'style',
                property: propLower,
                location: `${elLoc}[style]`,
                detail: urlCheck.reasons.join(', '),
              });
              continue;
            }
            kept.push(d);
          }
          if (mutate && changed) {
            if (kept.length > 0) el.setAttribute('style', formatDecls(kept));
            else el.removeAttribute('style');
          }
        };

        const auditAndSanitizeNode = (rootNode, { mutate, location }) => {
          const toRemove = [];
          const walkDom = (node) => {
            if (!node || !node.childNodes) return;
            for (const child of [...node.childNodes]) {
              if (child.nodeType === 8) {
                if (mutate) toRemove.push(child);
                continue;
              }
              if (child.nodeType !== 1) continue;
              const tag = (child.localName || child.tagName || '').toLowerCase();
              const elLoc = shortElementPath(child, location);

              if (tag === 'script') {
                scriptCount += 1;
                recordRemovedActive({
                  kind: 'script',
                  action: 'removed',
                  element: 'script',
                  location: elLoc,
                  detail: location === 'template' ? '<script> inside <template>' : `<script> in <${location}>`,
                });
                if (mutate) toRemove.push(child);
                continue;
              }
              if (tag === 'noscript') {
                noscriptCount += 1;
                if (mutate) toRemove.push(child);
                continue;
              }
              if (tag === 'iframe' || tag === 'object' || tag === 'embed' || tag === 'portal' || tag === 'base') {
                const detailAttr = child.getAttribute('src') || child.getAttribute('data') || child.getAttribute('href') || '';
                recordRemovedActive({
                  kind: tag,
                  action: 'removed',
                  element: tag,
                  location: elLoc,
                  detail: detailAttr ? `<${tag}> (${detailAttr.slice(0, 80)})` : `<${tag}>`,
                });
                if (mutate) toRemove.push(child);
                continue;
              }
              if (tag === 'meta' && child.hasAttribute('http-equiv')) {
                const eqVal = (child.getAttribute('http-equiv') || '').trim();
                const contentVal = (child.getAttribute('content') || '').trim();
                recordRemovedActive({
                  kind: 'meta_http_equiv',
                  action: 'removed',
                  element: 'meta',
                  attr: 'http-equiv',
                  location: elLoc,
                  detail: `${eqVal}${contentVal ? `: ${contentVal.slice(0, 60)}` : ''}`,
                });
                if (mutate) toRemove.push(child);
                continue;
              }
              if (tag === 'template') {
                if (child.content) {
                  auditAndSanitizeNode(child.content, { mutate: false, location: 'template' });
                }
                recordRemovedActive({
                  kind: 'template',
                  action: 'removed',
                  element: 'template',
                  location: elLoc,
                  detail: '<template>',
                });
                if (mutate) toRemove.push(child);
                continue;
              }
              if (tag === 'style' && location === 'body') {
                if (mutate) toRemove.push(child);
                continue;
              }
              if (tag === 'link' && location === 'body') {
                const relRaw = (child.getAttribute('rel') || '').trim().toLowerCase();
                const relTokens = relRaw.split(/\s+/).filter(Boolean);
                const hrefVal = (child.getAttribute('href') || '').trim();
                const isExternalHost = /^(?:https?:)?\/\//i.test(hrefVal);
                const isDangerousHref = checkUrlSafety(hrefVal, 'link').dangerous;
                const isActiveRel = relTokens.some((rt) => BODY_LINK_ACTIVE_RELS.has(rt));
                if (isActiveRel || isExternalHost || isDangerousHref) {
                  recordRemovedActive({
                    kind: 'link_element',
                    action: 'removed',
                    element: 'link',
                    attr: 'href',
                    location: elLoc,
                    detail: `<link${relRaw ? ` rel="${relRaw}"` : ''}${hrefVal ? ` href="${hrefVal.slice(0, 80)}"` : ''}>`,
                  });
                  if (mutate) toRemove.push(child);
                  continue;
                }
              }

              // SVG SMIL animation elements targeting href / xlink:href / on* attributes
              if (SMIL_ANIM_TAGS.has(tag)) {
                let targetAttrName = '';
                for (const a of [...child.attributes]) {
                  if (a.name.toLowerCase() === 'attributename') {
                    targetAttrName = String(a.value || '');
                    break;
                  }
                }
                const normTarget = stripControlAndWs(decodeHtmlEntities(targetAttrName)).toLowerCase();
                if (
                  normTarget === 'href' ||
                  normTarget.endsWith(':href') ||
                  /^on[a-z]+$/i.test(normTarget)
                ) {
                  recordRemovedActive({
                    kind: 'svg_animation',
                    action: 'removed',
                    element: tag,
                    attr: 'attributeName',
                    location: elLoc,
                    detail: `<${tag} attributeName="${targetAttrName.trim().slice(0, 60)}">`,
                  });
                  if (mutate) toRemove.push(child);
                  continue;
                }
              }

              // Sanitize inline style="" ONCE before mode branching
              if (location === 'body' && child.hasAttribute('style')) {
                sanitizeInlineStyleAttr(child, tag, elLoc, mutate);
              }

              // Sanitize attributes on EVERY element (including inside <svg> and <math>)
              for (const attr of [...child.attributes]) {
                const attrLower = attr.name.toLowerCase();
                if (/^on[a-z]+$/i.test(attrLower)) {
                  strippedEventHandlers += 1;
                  recordRemovedActive({
                    kind: 'event_handler',
                    action: 'removed',
                    element: tag,
                    attr: attrLower,
                    location: elLoc,
                    detail: `${tag}[${attrLower}]`,
                  });
                  if (mutate) child.removeAttribute(attr.name);
                  continue;
                }

                // SMIL animation value attributes (to, from, by, values) carrying dangerous URL schemes
                if (SMIL_VALUE_ATTRS.has(attrLower)) {
                  const rawVal = (attr.value || '').trim();
                  if (!rawVal) continue;
                  if (attrLower === 'values') {
                    const segs = rawVal.split(';');
                    const badReasons = [];
                    for (const seg of segs) {
                      const chk = checkUrlSafety(seg, 'link');
                      if (chk.dangerous && !badReasons.includes(chk.reason)) {
                        badReasons.push(chk.reason);
                      }
                    }
                    if (badReasons.length > 0) {
                      recordRemovedActive({
                        kind: 'dangerous_url_attr',
                        action: 'removed',
                        element: tag,
                        attr: 'values',
                        location: elLoc,
                        detail: `${tag}[values]: ${badReasons.join(', ')}`,
                      });
                      if (mutate) child.removeAttribute(attr.name);
                    }
                  } else {
                    const chk = checkUrlSafety(rawVal, 'link');
                    if (chk.dangerous) {
                      recordRemovedActive({
                        kind: 'dangerous_url_attr',
                        action: 'removed',
                        element: tag,
                        attr: attrLower,
                        location: elLoc,
                        detail: `${tag}[${attrLower}]: ${chk.reason}`,
                      });
                      if (mutate) child.removeAttribute(attr.name);
                    }
                  }
                  continue;
                }

                const localLower = (attr.localName || attrLower).toLowerCase();
                const isUrlAttr = URL_ATTRS.has(attrLower) || (attrLower.endsWith(':href') && localLower === 'href');
                if (!isUrlAttr) continue;

                const rawVal = (attr.value || '').trim();
                if (!rawVal) continue;

                if (attrLower === 'srcset') {
                  const cands = parseSrcsetCandidates(rawVal);
                  const kept = [];
                  let changed = false;
                  for (const c of cands) {
                    const chk = checkUrlSafety(c.url, 'image');
                    if (chk.dangerous) {
                      changed = true;
                      recordRemovedActive({
                        kind: 'dangerous_url_attr',
                        action: 'removed',
                        element: tag,
                        attr: 'srcset',
                        location: elLoc,
                        detail: `${tag}[srcset]: ${chk.reason}`,
                      });
                    } else {
                      kept.push(c.desc ? `${c.url} ${c.desc}` : c.url);
                      if (mutate && isLocalRelativeAssetUrl(c.url, IS_LOCAL_INPUT)) {
                        recordLocalAsset('srcset', c.url, `${tag}[srcset]`);
                      }
                    }
                  }
                  if (mutate && changed) {
                    if (kept.length > 0) child.setAttribute('srcset', kept.join(', '));
                    else child.removeAttribute('srcset');
                  }
                  continue;
                }

                if (attrLower === 'ping') {
                  const toks = rawVal.split(/\s+/).filter(Boolean);
                  const kept = [];
                  let changed = false;
                  for (const tok of toks) {
                    const chk = checkUrlSafety(tok, 'link');
                    if (chk.dangerous) {
                      changed = true;
                      recordRemovedActive({
                        kind: 'dangerous_url_attr',
                        action: 'removed',
                        element: tag,
                        attr: 'ping',
                        location: elLoc,
                        detail: `${tag}[ping]: ${chk.reason}`,
                      });
                    } else {
                      kept.push(tok);
                    }
                  }
                  if (mutate && changed) {
                    if (kept.length > 0) child.setAttribute('ping', kept.join(' '));
                    else child.removeAttribute('ping');
                  }
                  continue;
                }

                const ctx =
                  (attrLower === 'src' && IMAGE_URL_TAGS.has(tag)) ||
                  (attrLower === 'poster' && tag === 'video')
                    ? 'image'
                    : 'link';
                const chk = checkUrlSafety(rawVal, ctx);
                if (chk.dangerous) {
                  recordRemovedActive({
                    kind: 'dangerous_url_attr',
                    action: 'removed',
                    element: tag,
                    attr: attrLower,
                    location: elLoc,
                    detail: `${tag}[${attrLower}]: ${chk.reason}`,
                  });
                  if (mutate) {
                    if (attr.namespaceURI) child.removeAttributeNS(attr.namespaceURI, attr.localName);
                    child.removeAttribute(attr.name);
                  }
                  continue;
                }

                // Flag external form action / formaction explicitly (not silently ignored, not falsely claimed stripped)
                if ((attrLower === 'action' && tag === 'form') || attrLower === 'formaction') {
                  if (/^(?:https?:)?\/\//i.test(rawVal)) {
                    recordRemovedActive({
                      kind: 'external_form_action',
                      action: 'flagged',
                      element: tag,
                      attr: attrLower,
                      location: elLoc,
                      detail: rawVal.slice(0, 120),
                    });
                  }
                }

                // Warn on local relative image/poster assets
                if (mutate && ctx === 'image' && isLocalRelativeAssetUrl(rawVal, IS_LOCAL_INPUT)) {
                  recordLocalAsset(attrLower === 'poster' ? 'poster' : 'img_src', rawVal, `${tag}[${attrLower}]`);
                }
              }

              walkDom(child);
            }
          };
          walkDom(rootNode);
          for (const rem of toRemove) rem.remove();
        };

        // Audit <head> active elements (base, meta http-equiv, script, iframe/object/embed/portal/template)
        if (document.head) {
          auditAndSanitizeNode(document.head, { mutate: false, location: 'head' });
        }
        // Sanitize <body> attributes (on*, background, inline style) and remove/neutralise active content inside <body>
        if (body.hasAttribute('style')) {
          sanitizeInlineStyleAttr(body, 'body', 'body', true);
        }
        for (const attr of [...body.attributes]) {
          const al = attr.name.toLowerCase();
          if (/^on[a-z]+$/i.test(al)) {
            strippedEventHandlers += 1;
            recordRemovedActive({ kind: 'event_handler', action: 'removed', element: 'body', attr: al, location: 'body', detail: `body[${al}]` });
            body.removeAttribute(attr.name);
          } else if (al === 'background') {
            const chk = checkUrlSafety(attr.value, 'image');
            if (chk.dangerous) {
              recordRemovedActive({ kind: 'dangerous_url_attr', action: 'removed', element: 'body', attr: al, location: 'body', detail: `body[${al}]: ${chk.reason}` });
              body.removeAttribute(attr.name);
            }
          }
        }
        auditAndSanitizeNode(body, { mutate: true, location: 'body' });

        const buttonCount = body.querySelectorAll('button').length;
        const formCount = body.querySelectorAll('form').length;
        const formControlCount = body.querySelectorAll('input, select, textarea').length;
        const inlineSvgCount = body.querySelectorAll('svg').length;
        const dataUriSvgImgCount = [...body.querySelectorAll('img')].filter((img) =>
          (img.getAttribute('src') || '').trim().toLowerCase().startsWith('data:image/svg+xml')
        ).length;
        const emptySrcImgs = [];
        for (const img of body.querySelectorAll('img')) {
          const src = (img.getAttribute('src') || '').trim();
          if (!src) {
            emptySrcImgs.push(img.getAttribute('alt') || img.className || '<img>');
          }
        }

        // Shared UA default computation (derives un-authored UA defaults from reference computed styles
        // so Oxygen's Modern Normalize zeroing of margin/padding/form-control typography doesn't break parity).
        const UA_TAGS_SEL =
          'h1,h2,h3,h4,h5,h6,p,pre,code,kbd,samp,dl,dd,ul,ol,menu,blockquote,figure,hr,strong,b,small,td,th,details,summary,fieldset,legend,button,input,select,textarea';
        const UA_EM_DEFAULTS = {
          h1: { 'margin-top': '0.67em', 'margin-bottom': '0.67em', 'font-size': '2em', 'font-weight': 'bold' },
          h2: { 'margin-top': '0.83em', 'margin-bottom': '0.83em', 'font-size': '1.5em', 'font-weight': 'bold' },
          h3: { 'margin-top': '1em', 'margin-bottom': '1em', 'font-size': '1.17em', 'font-weight': 'bold' },
          h4: { 'margin-top': '1.33em', 'margin-bottom': '1.33em', 'font-weight': 'bold' },
          h5: { 'margin-top': '1.67em', 'margin-bottom': '1.67em', 'font-size': '0.83em', 'font-weight': 'bold' },
          h6: { 'margin-top': '2.33em', 'margin-bottom': '2.33em', 'font-size': '0.67em', 'font-weight': 'bold' },
          p: { 'margin-top': '1em', 'margin-bottom': '1em' },
          pre: { 'margin-top': '1em', 'margin-bottom': '1em' },
          dl: { 'margin-top': '1em', 'margin-bottom': '1em' },
          ul: { 'margin-top': '1em', 'margin-bottom': '1em' },
          ol: { 'margin-top': '1em', 'margin-bottom': '1em' },
          menu: { 'margin-top': '1em', 'margin-bottom': '1em' },
          blockquote: { 'margin-top': '1em', 'margin-bottom': '1em' },
          figure: { 'margin-top': '1em', 'margin-bottom': '1em' },
          hr: { 'margin-top': '0.5em', 'margin-bottom': '0.5em' },
        };
        const FORM_CONTROL_TAGS = new Set(['button', 'input', 'select', 'textarea']);
        const UA_PADDING_TAGS = new Set(['button', 'input', 'select', 'textarea', 'td', 'th', 'fieldset', 'legend', 'summary', 'details']);
        const UA_MARGIN_TAGS = new Set(['button', 'input', 'select', 'textarea', 'fieldset', 'summary', 'details']);
        const UA_BORDER_TAGS = new Set(['button', 'input', 'select', 'textarea', 'hr', 'fieldset']);

        const isNonZeroPxVal = (v) => {
          if (!v || v === '0px' || v === 'none' || v === 'auto') return false;
          const n = parseFloat(v);
          return Number.isFinite(n) && Math.abs(n) > 0.001;
        };
        const isNonTransparentVal = (v) => Boolean(v && v !== 'rgba(0, 0, 0, 0)' && v !== 'transparent');

        const computeUaDefaults = (el, aprops) => {
          const tag = el.tagName.toLowerCase();
          if (tag === 'input' && String(el.getAttribute('type') || '').toLowerCase() === 'hidden') return [];
          const cs = getComputedStyle(el);
          const pcs = getComputedStyle(el.parentElement || body);
          const out = []; // Array<[prop, val]>

          // 1. Headings: override Oxygen's built-in h1-h6 { line-height: 1.2 }
          if (/^h[1-6]$/.test(tag) && !aprops.has('line-height')) {
            out.push(['line-height', 'inherit']);
          }

          // 2. Em-relative margins & heading size/weight
          const emMap = UA_EM_DEFAULTS[tag];
          if (emMap) {
            for (const [p, emVal] of Object.entries(emMap)) {
              if (aprops.has(p)) continue;
              const cv = cs.getPropertyValue(p);
              if (p.startsWith('margin')) {
                if (isNonZeroPxVal(cv)) out.push([p, emVal]);
              } else if (p === 'font-size') {
                if (cv !== pcs.fontSize) out.push([p, emVal]);
              } else if (p === 'font-weight') {
                if (cv !== pcs.fontWeight) out.push([p, emVal]);
              }
            }
          }

          // 3. Lists: logical padding-inline-start & explicit list-style-type: none when reset
          if (tag === 'ul' || tag === 'ol' || tag === 'menu') {
            if (!aprops.has('padding-left') && !aprops.has('padding-right') && !aprops.has('padding-inline-start')) {
              const pis = cs.getPropertyValue('padding-inline-start');
              if (isNonZeroPxVal(pis)) out.push(['padding-inline-start', pis]);
            }
            if (!aprops.has('list-style-type') && cs.listStyleType === 'none') {
              out.push(['list-style-type', 'none']);
            }
          }

          // 4. dd / blockquote / figure logical inline margins
          if (tag === 'dd') {
            if (!aprops.has('margin-left') && !aprops.has('margin-right') && !aprops.has('margin-inline-start')) {
              const mis = cs.getPropertyValue('margin-inline-start');
              if (isNonZeroPxVal(mis)) out.push(['margin-inline-start', mis]);
            }
          }
          if (tag === 'blockquote' || tag === 'figure') {
            if (!aprops.has('margin-left') && !aprops.has('margin-inline-start')) {
              const mis = cs.getPropertyValue('margin-inline-start');
              if (isNonZeroPxVal(mis)) out.push(['margin-inline-start', mis]);
            }
            if (!aprops.has('margin-right') && !aprops.has('margin-inline-end')) {
              const mie = cs.getPropertyValue('margin-inline-end');
              if (isNonZeroPxVal(mie)) out.push(['margin-inline-end', mie]);
            }
          }

          // 5. strong / b / th / small / summary
          if ((tag === 'strong' || tag === 'b' || tag === 'th') && !aprops.has('font-weight') && cs.fontWeight !== pcs.fontWeight) {
            out.push(['font-weight', cs.fontWeight]);
          }
          if (tag === 'th' && !aprops.has('text-align') && cs.textAlign !== pcs.textAlign) {
            out.push(['text-align', cs.textAlign]);
          }
          if (tag === 'small' && !aprops.has('font-size') && cs.fontSize !== pcs.fontSize) {
            out.push(['font-size', cs.fontSize]);
          }
          if (tag === 'summary' && !aprops.has('display') && cs.display === 'list-item') {
            out.push(['display', 'list-item']);
          }
          if ((tag === 'input' || tag === 'textarea' || tag === 'hr') && !aprops.has('box-sizing') && cs.boxSizing === 'content-box') {
            out.push(['box-sizing', 'content-box']);
          }
          if (tag === 'pre' && !aprops.has('font-family') && cs.fontFamily !== pcs.fontFamily) {
            const nf = normalizeFontStack(cs.fontFamily);
            if (nf) out.push(['font-family', nf]);
          }
          // Modern Normalize forces monospace on pre/code/kbd/samp; if the reference inherited the parent font
          // (e.g. via a universal reset), restate inherit so Oxygen does not force monospace.
          if ((tag === 'pre' || tag === 'code' || tag === 'kbd' || tag === 'samp') && !aprops.has('font-family') && cs.fontFamily === pcs.fontFamily) {
            out.push(['font-family', 'inherit']);
          }

          // 6. Controls, table cells, fieldset, legend, summary/details: padding derived from computed styles
          if (UA_PADDING_TAGS.has(tag)) {
            for (const side of ['top', 'right', 'bottom', 'left']) {
              const p = `padding-${side}`;
              if (aprops.has(p)) continue;
              const cv = cs.getPropertyValue(p);
              if (isNonZeroPxVal(cv)) out.push([p, cv]);
            }
          }

          // 7. Controls, fieldset, summary/details: non-zero UA margins derived from computed styles
          if (UA_MARGIN_TAGS.has(tag)) {
            for (const side of ['top', 'right', 'bottom', 'left']) {
              const p = `margin-${side}`;
              if (aprops.has(p)) continue;
              const cv = cs.getPropertyValue(p);
              if (isNonZeroPxVal(cv)) out.push([p, cv]);
            }
          }

          // 8. Controls, hr, fieldset: UA borders derived from computed styles (full width style color)
          if (UA_BORDER_TAGS.has(tag)) {
            const sides = [];
            for (const side of ['top', 'right', 'bottom', 'left']) {
              if (
                aprops.has(`border-${side}-width`) ||
                aprops.has(`border-${side}-style`) ||
                aprops.has(`border-${side}-color`)
              ) {
                continue;
              }
              const bw = cs.getPropertyValue(`border-${side}-width`);
              const bs = cs.getPropertyValue(`border-${side}-style`);
              const bc = cs.getPropertyValue(`border-${side}-color`);
              if (bs && bs !== 'none' && isNonZeroPxVal(bw)) {
                sides.push([side, `${bw} ${bs} ${bc}`]);
              }
            }
            if (sides.length === 4 && sides.every((s) => s[1] === sides[0][1])) {
              out.push(['border', sides[0][1]]);
            } else {
              for (const [side, val] of sides) out.push([`border-${side}`, val]);
            }
          }

          // 9. Form controls: UA background, color, typography, button text-align
          if (FORM_CONTROL_TAGS.has(tag)) {
            if (!aprops.has('background-color') && !aprops.has('background-image') && isNonTransparentVal(cs.backgroundColor)) {
              out.push(['background-color', cs.backgroundColor]);
            }
            if (!aprops.has('color') && cs.color !== pcs.color) {
              out.push(['color', cs.color]);
            }
            if (!aprops.has('font-family') && cs.fontFamily !== pcs.fontFamily) {
              const nf = normalizeFontStack(cs.fontFamily);
              if (nf) out.push(['font-family', nf]);
            }
            if (!aprops.has('font-size') && cs.fontSize !== pcs.fontSize) {
              out.push(['font-size', cs.fontSize]);
            }
            if (!aprops.has('font-weight') && cs.fontWeight !== pcs.fontWeight) {
              out.push(['font-weight', cs.fontWeight]);
            }
            if (!aprops.has('line-height') && (cs.lineHeight !== pcs.lineHeight || cs.lineHeight === 'normal')) {
              out.push(['line-height', cs.lineHeight]);
            }
            if (tag === 'button' && !aprops.has('text-align') && cs.textAlign !== pcs.textAlign) {
              out.push(['text-align', cs.textAlign]);
            }
          }

          return out;
        };

        // Oxygen maps container tags like <li> to <li class="oxy-container"> and wraps direct
        // text nodes in a block <div class="oxy-text">. When such an element has a static inline
        // ::before/::after pseudo-element (e.g. li::before { content: "→ "; }), the block <div>
        // forces an unintended line break after ::before. Wrapping direct text in <span> makes
        // Oxygen emit an inline <span class="oxy-text"> instead, preserving inline flow.
        const INLINE_PSEUDO_CONTAINER_TAGS = new Set(['li', 'dt', 'dd', 'figcaption', 'td', 'th', 'blockquote', 'summary']);
        const needsInlineTextWrapForPseudo = (el) => {
          const tag = el && el.tagName ? el.tagName.toLowerCase() : '';
          if (!INLINE_PSEUDO_CONTAINER_TAGS.has(tag)) return false;
          const hasDirectText = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim().length > 0);
          if (!hasDirectText) return false;
          const cs = getComputedStyle(el);
          if (!['list-item', 'block', 'table-cell'].includes(cs.display)) return false;
          for (const pseudo of ['::before', '::after']) {
            const ps = getComputedStyle(el, pseudo);
            const c = (ps.content || '').trim();
            if (!c || c === 'none' || c === 'normal' || c === '""' || c === "''") continue;
            if (ps.position === 'static' && (ps.display === 'inline' || ps.display === 'inline-block')) {
              return true;
            }
          }
          return false;
        };

        // Helper: strip layout props sitting next to display:none and move to showing breakpoint(s)
        const moveDisplayNoneLayoutProps = (ruleListBySel) => {
          for (const [, bpEntries] of ruleListBySel) {
            for (const entry of bpEntries) {
              const decls = parseDecls(entry.css);
              const isNone = decls.some((d) => d.prop === 'display' && d.val.toLowerCase() === 'none');
              if (!isNone) continue;
              const layoutDecls = decls.filter((d) => LAYOUT_PROPS_RE.test(d.prop));
              if (layoutDecls.length === 0) continue;
              const showing = bpEntries.filter(
                (other) =>
                  other !== entry &&
                  parseDecls(other.css).some((d) => d.prop === 'display' && /^(inline-)?(flex|grid)$/i.test(d.val))
              );
              if (showing.length === 0) continue;
              const kept = decls.filter((d) => !LAYOUT_PROPS_RE.test(d.prop));
              entry.css = formatDecls(kept);
              for (const showEntry of showing) {
                const existing = parseDecls(showEntry.css);
                const existingProps = new Set(existing.map((d) => d.prop));
                const toAdd = layoutDecls.filter((d) => !existingProps.has(d.prop));
                if (toAdd.length > 0) {
                  showEntry.css = formatDecls([...existing, ...toAdd]);
                }
              }
              quirks.display_none_layout_moved += 1;
            }
          }
        };

        const WRAP = P + 'page';
        const wrapDir = htmlEl.getAttribute('dir');
        const wrapLang = htmlEl.getAttribute('lang');

        const specOf = (sel) => {
          // Strip CSS backslash-escaped characters (e.g. Tailwind \[\#731B19\]) before counting #, ., [...]
          const unescaped = sel.replace(/\\./g, '_');
          const s = unescaped.replace(/:not\(([^)]*)\)/g, ' $1').replace(/:(?:is|where)\(([^)]*)\)/g, (m, inner) =>
            m.startsWith(':where') ? '' : ' ' + inner
          );
          const a = (s.match(/#[\w-]+/g) || []).length;
          const b = (s.match(/\.[\w-]+|\[[^\]]*\]|:(?!:)[a-z-]+/gi) || []).length;
          const c =
            (s.replace(/\[[^\]]*\]/g, '').replace(/\.[\w-]+|#[\w-]+/g, '').match(/(^|[\s>+~])[a-z][a-z0-9-]*/gi) || []).length +
            (s.match(/::[a-z-]+/gi) || []).length;
          return a * 10000 + b * 100 + c;
        };

        const parseMediaRange = (conds) => {
          let minW = 0;
          let maxW = 1e9;
          for (const raw of conds) {
            const m = raw.trim();
            if (!m || /^all$/i.test(m) || /^screen$/i.test(m)) continue;
            if (/prefers-|print|orientation:|hover:|pointer:|color-gamut/i.test(m)) return null;
            // Handle range syntax (width >= 768px) or (min-width: 768px) and (max-width: 1024px)
            for (const mm of m.matchAll(/min-width\s*:\s*([\d.]+)(px|em|rem)/gi)) {
              const unit = mm[2].toLowerCase();
              const val = parseFloat(mm[1]) * (unit === 'px' ? 1 : 16);
              if (val > minW) minW = val;
            }
            for (const mm of m.matchAll(/max-width\s*:\s*([\d.]+)(px|em|rem)/gi)) {
              const unit = mm[2].toLowerCase();
              const val = parseFloat(mm[1]) * (unit === 'px' ? 1 : 16);
              if (val < maxW) maxW = val;
            }
            for (const mm of m.matchAll(/width\s*>=\s*([\d.]+)(px|em|rem)/gi)) {
              const unit = mm[2].toLowerCase();
              const val = parseFloat(mm[1]) * (unit === 'px' ? 1 : 16);
              if (val > minW) minW = val;
            }
            for (const mm of m.matchAll(/width\s*<=\s*([\d.]+)(px|em|rem)/gi)) {
              const unit = mm[2].toLowerCase();
              const val = parseFloat(mm[1]) * (unit === 'px' ? 1 : 16);
              if (val < maxW) maxW = val;
            }
            for (const mm of m.matchAll(/width\s*<\s*([\d.]+)(px|em|rem)/gi)) {
              const unit = mm[2].toLowerCase();
              const val = parseFloat(mm[1]) * (unit === 'px' ? 1 : 16) - 0.01;
              if (val < maxW) maxW = val;
            }
            for (const mm of m.matchAll(/width\s*>\s*([\d.]+)(px|em|rem)/gi)) {
              const unit = mm[2].toLowerCase();
              const val = parseFloat(mm[1]) * (unit === 'px' ? 1 : 16) + 0.01;
              if (val > minW) minW = val;
            }
          }
          if (minW > maxW) return null;
          return { minW, maxW };
        };

        const recordRemap = (origQuery, band, diffMin, diffMax) => {
          const q = String(origQuery || '').trim();
          if (!q) return;
          if (diffMax !== null && diffMin > diffMax) return;
          const oxyBp = band ? band.id : 'unmatched';
          const oxyQuery = band ? band.mediaQuery || 'base (unconditional)' : 'none (outside probed range)';
          const key = `${q}|${oxyBp}|${diffMin}|${diffMax}`;
          if (breakpointRemapsMap.has(key)) return;
          const probeWidth =
            diffMax !== null ? Math.floor((diffMin + diffMax) / 2) : Math.min(2400, diffMin + 20);
          breakpointRemapsMap.set(key, {
            original_query: q,
            oxygen_breakpoint: oxyBp,
            oxygen_media_query: oxyQuery,
            diff_range_px: [diffMin, diffMax],
            probe_width: probeWidth,
          });
        };

        // ============================================================
        // MODE A: MERGED (Tailwind CDN, hybrid Tailwind, or min-width CSS)
        // ============================================================
        if (chosenMode === 'merged') {
          const STATES = [
            ':hover', ':focus-visible', ':focus-within', ':focus', ':active', ':visited',
            '::placeholder', '::before', '::after', '::selection', '::backdrop', '::file-selector-button', '::marker',
          ];
          const SKIP_STATES = new Set(['ANC', '::selection', '::backdrop', '::file-selector-button', '::marker']);
          const matches = new Map();
          const checkedMergedMedia = new Set();
          let order = 0;

          const checkMergedMediaRemap = (mediaConds, range) => {
            if (!mediaConds || mediaConds.length === 0) return;
            const origQuery = mediaConds.join(' and ').trim();
            if (!origQuery || checkedMergedMedia.has(origQuery)) return;
            checkedMergedMedia.add(origQuery);
            const bandMin = (idx) => (idx + 1 < BANDS.length ? BANDS[idx + 1].maxWidth + 1 : 0);
            const bandMax = (idx) => (idx === 0 ? Infinity : BANDS[idx].maxWidth);
            const active = [];
            for (let bi = 0; bi < BANDS.length; bi += 1) {
              if (BANDS[bi].probeWidth >= range.minW && BANDS[bi].probeWidth <= range.maxW) active.push(bi);
            }
            if (active.length === 0) {
              if (range.minW > 0 && range.maxW >= 1e8) {
                recordRemap(origQuery, null, Math.ceil(range.minW), null);
              } else if (range.maxW < 1e8) {
                recordRemap(origQuery, null, Math.max(0, Math.ceil(range.minW)), Math.floor(range.maxW));
              }
              return;
            }
            const oxyMin = bandMin(active[active.length - 1]);
            const oxyMax = bandMax(active[0]);
            if (range.minW > 0 && Math.abs(range.minW - oxyMin) > 0.5) {
              const transIdx = active[active.length - 1] + 1;
              const transBand = transIdx < BANDS.length ? BANDS[transIdx] : BANDS[0];
              if (range.minW < oxyMin) {
                recordRemap(origQuery, transBand, Math.ceil(range.minW), Math.floor(oxyMin) - 1);
              } else {
                recordRemap(origQuery, transBand, Math.ceil(oxyMin), Math.floor(range.minW) - 1);
              }
            }
            if (range.maxW < 1e8) {
              const topBand = BANDS[active[0]];
              if (oxyMax === Infinity) {
                recordRemap(origQuery, topBand, Math.floor(range.maxW) + 1, null);
              } else if (Math.abs(range.maxW - oxyMax) > 0.5) {
                if (range.maxW > oxyMax) {
                  recordRemap(origQuery, topBand, Math.floor(oxyMax) + 1, Math.floor(range.maxW));
                } else {
                  recordRemap(origQuery, topBand, Math.floor(range.maxW) + 1, Math.floor(oxyMax));
                }
              }
            }
          };

          for (const { rule, mediaConds, sanitizedCssText } of allStyleRules) {
            const range = parseMediaRange(mediaConds);
            if (!range) {
              if (mediaConds.length) droppedMedia.push(mediaConds.join(' and '));
              continue;
            }
            const decls = parseDecls(sanitizedCssText);
            if (!decls.length) continue;
            let matchedAnyEl = false;

            for (let part of splitTop(rule.selectorText, ',')) {
              part = part.trim();
              order += 1;
              let state = '';
              let matchSel = part;
              for (const st of STATES) {
                const escapedRe = new RegExp(`(?<!\\\\)${st.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![a-zA-Z0-9_-])`);
                const m = matchSel.match(escapedRe);
                if (m) {
                  if (matchSel.trim().endsWith(st) && !matchSel.trim().endsWith('\\' + st)) {
                    state = st;
                    matchSel = matchSel.slice(0, matchSel.lastIndexOf(st));
                  } else {
                    state = 'ANC';
                  }
                  break;
                }
              }
              if (SKIP_STATES.has(state)) continue;
              if ((state === '::before' || state === '::after') && !decls.some((d) => d.prop === 'content')) continue;
              matchSel = matchSel.trim() || '*';
              if (/:-moz|:-webkit|::-webkit|:host/.test(matchSel)) continue;

              let els;
              try {
                els = [...document.querySelectorAll(matchSel)];
              } catch {
                continue;
              }
              const sp = specOf(part);
              for (let el of els) {
                let isHtml = false;
                if (el === htmlEl) {
                  el = body;
                  isHtml = true;
                }
                if (!(el === body || body.contains(el))) continue;
                if (el.closest('svg') && el.tagName.toLowerCase() !== 'svg') continue;
                if (['SCRIPT', 'STYLE', 'NOSCRIPT'].includes(el.tagName)) continue;
                matchedAnyEl = true;
                if (!matches.has(el)) matches.set(el, []);
                matches.get(el).push({
                  state,
                  minW: range.minW,
                  maxW: range.maxW,
                  spec: isHtml ? -1 : sp,
                  order,
                  decls,
                  star: matchSel === '*',
                });
              }
            }
            if (matchedAnyEl && mediaConds.length > 0) {
              checkMergedMediaRemap(mediaConds, range);
            }
          }

          // Collect inline style="" attributes as highest-specificity base rules
          for (const el of [body, ...body.querySelectorAll('[style]')]) {
            if (el.closest('svg') && el.tagName.toLowerCase() !== 'svg') continue;
            if (!el.getAttribute || !el.getAttribute('style')) continue;
            const decls = parseDecls(el.style.cssText);
            if (!decls.length) continue;
            if (!matches.has(el)) matches.set(el, []);
            matches.get(el).push({
              state: '',
              minW: 0,
              maxW: 1e9,
              spec: 1e9,
              order: 1e9,
              decls,
              star: false,
            });
          }

          // Gather inherited custom properties from :root / html / ancestors
          const resolveVars = (val, vars, depth = 0) => {
            if (depth > 20 || !val.includes('var(')) return val;
            let out = '';
            let i = 0;
            while (i < val.length) {
              const j = val.indexOf('var(', i);
              if (j < 0) {
                out += val.slice(i);
                break;
              }
              out += val.slice(i, j);
              let d = 0;
              let k = j + 3;
              for (; k < val.length; k += 1) {
                if (val[k] === '(') d += 1;
                else if (val[k] === ')') {
                  d -= 1;
                  if (d === 0) break;
                }
              }
              const inner = val.slice(j + 4, k);
              const ci = splitTop(inner, ',');
              const name = ci[0].trim();
              const fb = ci.length > 1 ? inner.slice(inner.indexOf(',') + 1) : null;
              let rep;
              if (vars.has(name)) rep = vars.get(name);
              else if (fb !== null) rep = fb;
              else if (name.startsWith('--tw')) rep = '';
              else rep = `var(${inner})`;
              out += resolveVars(rep, vars, depth + 1).trim();
              i = k + 1;
            }
            return out.replace(/\s+/g, ' ').trim();
          };

          const collectVarsFor = (el, state, w) => {
            const vars = new Map();
            const chain = [];
            let cur = el;
            while (cur && cur.nodeType === 1) {
              chain.unshift(cur);
              if (cur === body) break;
              cur = cur.parentElement;
            }
            for (const node of chain) {
              const list = matches.get(node) || [];
              const rs = list
                .filter((m) => w >= m.minW && w <= m.maxW && (m.state === '' || (node === el && m.state === state)))
                .sort((a, b) => a.spec - b.spec || a.order - b.order);
              for (const r of rs) {
                for (const d of r.decls) {
                  if (d.prop.startsWith('--')) vars.set(d.prop, d.val);
                }
              }
            }
            return vars;
          };

          const scratch = document.createElement('div');
          const uaScratch = document.createElement('div');
          const BORDER_TAGS = new Set(['button', 'input', 'select', 'textarea', 'hr', 'fieldset', 'img', 'table', 'iframe']);
          const uaDefaultsCache = new Map();
          const svgSizeCache = new Map();
          const htmlBgColor = getComputedStyle(htmlEl).backgroundColor;
          const bodyCsInit = getComputedStyle(body);
          const bodyBgColor = bodyCsInit.backgroundColor;
          const bodyFontFamily = normalizeFontStack(bodyCsInit.fontFamily);
          const bodyMargins = {
            top: bodyCsInit.marginTop,
            right: bodyCsInit.marginRight,
            bottom: bodyCsInit.marginBottom,
            left: bodyCsInit.marginLeft,
          };

          const getMergedUaDefaults = (el, list) => {
            if (uaDefaultsCache.has(el)) return uaDefaultsCache.get(el);
            const tag = el === body ? 'body' : el.tagName.toLowerCase();
            if (el === body || !el.matches(UA_TAGS_SEL)) {
              uaDefaultsCache.set(el, []);
              return [];
            }
            const w0 = BANDS[0].probeWidth;
            const aprops = new Set();
            for (const m of list) {
              if (m.state !== '' || w0 < m.minW || w0 > m.maxW) continue;
              for (const d of m.decls) {
                if (d.prop.startsWith('--')) continue;
                uaScratch.removeAttribute('style');
                uaScratch.style.setProperty(d.prop, d.val);
                for (let i = 0; i < uaScratch.style.length; i += 1) aprops.add(uaScratch.style[i]);
                aprops.add(d.prop);
              }
            }
            const res = computeUaDefaults(el, aprops);
            if (res.length > 0) quirks.ua_defaults_restated += 1;
            uaDefaultsCache.set(el, res);
            return res;
          };

          const getSvgSize = (el) => {
            if (svgSizeCache.has(el)) return svgSizeCache.get(el);
            const rr = el.getBoundingClientRect();
            const sw = parseFloat(el.getAttribute('width')) || rr.width;
            const sh = parseFloat(el.getAttribute('height')) || rr.height;
            const sz = sw > 0 && sh > 0 ? [Math.round(sw), Math.round(sh)] : null;
            if (sz) quirks.svg_sizes_synthesized += 1;
            svgSizeCache.set(el, sz);
            return sz;
          };

          const effectiveMap = (el, list, state, bandIdx) => {
            const w = BANDS[bandIdx].probeWidth;
            const htmlPx = ROOT_PX_BY_BAND[bandIdx] || 16;
            const rules = list
              .filter((m) => w >= m.minW && w <= m.maxW && m.state === state)
              .sort((a, b) => a.spec - b.spec || a.order - b.order);
            const tag = el === body ? 'body' : el.tagName.toLowerCase();
            const vars = collectVarsFor(el, state, w);
            const hasBorderUtil = list.some(
              (m) =>
                !m.star &&
                m.decls.some(
                  (d) =>
                    /^border(-(top|right|bottom|left|x|y))?(-width)?$/.test(d.prop) &&
                    /\d/.test(d.val) &&
                    d.val !== '0px' &&
                    !/color/.test(d.prop)
                )
            );
            scratch.removeAttribute('style');
            let any = false;

            for (const r of rules) {
              for (const d of r.decls) {
                if (d.prop.startsWith('--')) continue;
                if (DANGEROUS_CSS_PROPS.has(d.prop.toLowerCase())) {
                  continue;
                }
                if (r.star) {
                  if (d.prop === 'box-sizing') continue;
                  if (/^border/.test(d.prop) && !(hasBorderUtil || BORDER_TAGS.has(tag))) continue;
                }
                if (['margin', 'padding'].includes(d.prop) && r.spec < 100 && d.val === '0') continue;
                let v = resolveVars(d.val, vars);
                if (v === '') continue;
                // If an unresolved CSS variable remains, fall back to computed style for base state
                if (v.includes('var(') && state === '' && !d.prop.startsWith('--')) {
                  const cv = getComputedStyle(el).getPropertyValue(d.prop);
                  if (cv) v = cv.trim();
                }
                if (el === body && r.spec >= 0 && r.spec < 100 && d.val === 'inherit') continue;
                const urlCheck = inspectCssValueUrls(v);
                if (!urlCheck.safe) {
                  continue;
                }
                for (const u of urlCheck.urls) {
                  if (isLocalRelativeAssetUrl(u, IS_LOCAL_INPUT)) {
                    recordLocalAsset('css_url', u, d.prop.toLowerCase());
                  }
                }
                if (d.prop === 'font-family') v = normalizeFontStack(v);
                v = convertRemStr(simplifyCalcStr(v), htmlPx);
                scratch.style.setProperty(d.prop, v, d.imp);
                any = true;
              }
            }

            // Apply computed UA defaults for any element/property not authored (consistent across bands)
            if (state === '' && el !== body) {
              const uaDecls = getMergedUaDefaults(el, list);
              for (const [up, uv] of uaDecls) {
                if (!scratch.style.getPropertyValue(up)) {
                  scratch.style.setProperty(up, uv);
                  any = true;
                }
              }
            }

            // Ensure ul/ol that had list-style stripped by Preflight emit list-style: none (Oxygen Modern Normalize keeps markers!)
            if (state === '' && (tag === 'ul' || tag === 'ol') && !scratch.style.getPropertyValue('list-style-type')) {
              const lst = getComputedStyle(el).listStyleType;
              if (lst === 'none') {
                scratch.style.setProperty('list-style-type', 'none');
                any = true;
              }
            }

            // Ensure inline <svg> carries explicit rendered size across all bands (Oxygen wraps <svg> in a 1em div)
            if (state === '' && tag === 'svg') {
              if (!scratch.style.getPropertyValue('width') && !scratch.style.getPropertyValue('height')) {
                const sz = getSvgSize(el);
                if (sz) {
                  scratch.style.setProperty('width', `${sz[0]}px`);
                  scratch.style.setProperty('height', `${sz[1]}px`);
                  scratch.style.setProperty('flex-shrink', '0');
                  any = true;
                }
              }
            }

            // Carry html background onto body wrapper if body background is transparent and html has one,
            // restate un-authored body UA font-family/margin (Oxygen Modern Normalize overrides them),
            // and ensure body background fills full viewport height like <body> does (consistent across bands).
            if (el === body && state === '') {
              if (!scratch.style.getPropertyValue('font-family') && bodyFontFamily) {
                scratch.style.setProperty('font-family', bodyFontFamily);
                any = true;
              }
              for (const side of ['top', 'right', 'bottom', 'left']) {
                if (!scratch.style.getPropertyValue(`margin-${side}`) && isNonZeroPxVal(bodyMargins[side])) {
                  scratch.style.setProperty(`margin-${side}`, bodyMargins[side]);
                  any = true;
                }
              }
              if (!scratch.style.getPropertyValue('background-color')) {
                if (isNonTransparentVal(htmlBgColor)) {
                  scratch.style.setProperty('background-color', htmlBgColor);
                  any = true;
                }
              }
              const bBg = scratch.style.getPropertyValue('background-color') || bodyBgColor;
              if (
                isNonTransparentVal(bBg) &&
                !scratch.style.getPropertyValue('min-height') &&
                !scratch.style.getPropertyValue('height')
              ) {
                scratch.style.setProperty('min-height', '100vh');
                any = true;
              }
            }

            if (!any) return null;
            const map = {};
            for (let i = 0; i < scratch.style.length; i += 1) {
              const pn = scratch.style[i];
              map[pn] = scratch.style.getPropertyValue(pn) + (scratch.style.getPropertyPriority(pn) ? ' !important' : '');
            }
            return map;
          };

          const mapToCss = (map, el, bandIdx) => {
            scratch.removeAttribute('style');
            for (const [k, v] of Object.entries(map)) {
              const imp = / !important$/i.test(v);
              scratch.style.setProperty(k, v.replace(/ !important$/i, ''), imp ? 'important' : '');
            }
            return normalizeDeclarations(scratch.style.cssText, el, ROOT_PX_BY_BAND[bandIdx] || 16, null);
          };

          const elems = [body, ...body.querySelectorAll('*')]
            .filter((el) => !el.closest('svg') || el.tagName.toLowerCase() === 'svg')
            .filter((el) => !['SCRIPT', 'STYLE', 'NOSCRIPT', 'IFRAME', 'OBJECT', 'EMBED', 'PORTAL', 'BASE', 'TEMPLATE'].includes(el.tagName));

          const classOf = new Map();
          const styleKeys = new Map();
          const counters = {};
          const rulesBySel = new Map(); // sel -> [{ bpIdx, css }]

          for (const el of elems) {
            const list = matches.get(el) || [];
            const states = [...new Set(list.map((m) => m.state))];
            if (!states.includes('')) states.unshift('');
            const blocks = {};
            let hasAny = false;

            for (const st of states) {
              const maps = BANDS.map((_, bi) => effectiveMap(el, list, st, bi) || {});
              const per = [];
              per.push(mapToCss(maps[0], el, 0));
              for (let i = 1; i < BANDS.length; i += 1) {
                const prev = maps[i - 1];
                const cur = maps[i];
                const diff = {};
                for (const [k, v] of Object.entries(cur)) {
                  if (prev[k] !== v) diff[k] = v;
                }
                for (const k of Object.keys(prev)) {
                  if (!(k in cur)) {
                    diff[k] = st === '' ? concreteReset(k, el) : concreteReset(k, el);
                  }
                }
                per.push(Object.keys(diff).length ? mapToCss(diff, el, i) : '');
              }
              if (per.some(Boolean)) {
                blocks[st] = per;
                hasAny = true;
              }
            }

            if (!hasAny) continue;
            const tag = el === body ? 'page' : el.tagName.toLowerCase();
            const key = tag + JSON.stringify(blocks);
            let cls = styleKeys.get(key);
            if (!cls) {
              let base = el === body ? 'page' : el.id ? el.id.replace(/[^a-z0-9-]/gi, '').toLowerCase() : tag;
              if (tag === 'svg') base = 'icon';
              if (!base) base = 'el';
              counters[base] = (counters[base] || 0) + 1;
              cls = el === body ? WRAP : P + base + (counters[base] > 1 ? '-' + counters[base] : '');
              styleKeys.set(key, cls);
              for (const [st, per] of Object.entries(blocks)) {
                const sel = '.' + cls + st;
                const entries = [];
                for (let i = 0; i < BANDS.length; i += 1) {
                  if (per[i]) entries.push({ bpIdx: i, css: per[i] });
                }
                if (entries.length) rulesBySel.set(sel, entries);
              }
            }
            classOf.set(el, cls);
          }

          // Quirk: move layout props out of display:none into showing breakpoint
          moveDisplayNoneLayoutProps(rulesBySel);

          // Assemble CSS in Oxygen breakpoint order
          const baseCss = [];
          const bpCss = BANDS.map(() => []);
          for (const [sel, entries] of rulesBySel) {
            for (const e of entries) {
              if (!e.css) continue;
              if (e.bpIdx === 0) baseCss.push(`${sel} { ${e.css} }`);
              else bpCss[e.bpIdx].push(`  ${sel} { ${e.css} }`);
            }
          }

          const rootVarsForKf = collectVarsFor(body, '', BANDS[0].probeWidth);
          const mergedKeyframesCss = buildKeyframesCss((decls) => resolveVars(decls, rootVarsForKf));
          const cssChunks = [...mergedKeyframesCss, ...baseCss];
          for (let i = 1; i < BANDS.length; i += 1) {
            if (bpCss[i].length) {
              cssChunks.push(`${BANDS[i].mediaQuery} {\n${bpCss[i].join('\n')}\n}`);
            }
          }

          // Serialize clean HTML fragment
          const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
          const escAttr = (v) => String(v).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
          const escText = (v) => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
          const BOOL_ATTRS = new Set(['hidden', 'open', 'disabled', 'checked', 'selected', 'required', 'readonly', 'multiple', 'novalidate']);

          const serialize = (el) => {
            const tag = el.tagName.toLowerCase();
            if (ACTIVE_TAGS.has(tag) || tag === 'style' || tag === 'noscript') return '';
            if (tag === 'meta' && el.hasAttribute('http-equiv')) return '';
            if (tag === 'svg') {
              const c = el.cloneNode(true);
              c.removeAttribute('class');
              c.removeAttribute('style');
              c.querySelectorAll('[class]').forEach((x) => x.removeAttribute('class'));
              for (const node of [c, ...c.querySelectorAll('*')]) {
                for (const a of [...node.attributes]) {
                  if (/^on[a-z]+$/i.test(a.name)) node.removeAttribute(a.name);
                }
              }
              if (classOf.has(el)) c.setAttribute('class', classOf.get(el));
              return c.outerHTML;
            }
            const attrs = [...el.attributes]
              .filter((a) => a.name !== 'class' && a.name !== 'style' && !/^on[a-z]+$/i.test(a.name))
              .map((a) =>
                a.value === '' && BOOL_ATTRS.has(a.name) ? ` ${a.name}` : ` ${a.name}="${escAttr(a.value)}"`
              );
            const cls = classOf.get(el);
            let s = `<${tag}${cls ? ` class="${cls}"` : ''}${attrs.join('')}>`;
            if (VOID.has(tag)) return s;
            const wrapDirectText = needsInlineTextWrapForPseudo(el);
            for (const n of el.childNodes) {
              if (n.nodeType === 3) {
                s += wrapDirectText && n.textContent.trim() ? `<span>${escText(n.textContent)}</span>` : escText(n.textContent);
              } else if (n.nodeType === 1 && !['SCRIPT', 'STYLE', 'NOSCRIPT', 'IFRAME', 'OBJECT', 'EMBED', 'PORTAL', 'BASE', 'TEMPLATE'].includes(n.tagName)) s += serialize(n);
            }
            return `${s}</${tag}>`;
          };

          let inner = '';
          for (const n of body.childNodes) {
            if (n.nodeType === 1 && !['SCRIPT', 'STYLE', 'NOSCRIPT', 'IFRAME', 'OBJECT', 'EMBED', 'PORTAL', 'BASE', 'TEMPLATE'].includes(n.tagName)) inner += serialize(n);
            else if (n.nodeType === 3 && n.textContent.trim()) inner += escText(n.textContent);
          }

          const wrapAttrs =
            ` ${MARKER_PREFIX_ATTR}="${escAttr(P)}"` +
            ` ${MARKER_COLLECTION_ATTR}="${escAttr(COLLECTION)}"` +
            (wrapDir ? ` dir="${escAttr(wrapDir)}"` : '') +
            (wrapLang ? ` lang="${escAttr(wrapLang)}"` : '');
          const wrapCls = classOf.get(body) || WRAP;
          const htmlFrag = `<div class="${wrapCls}"${wrapAttrs}>${inner}</div>`;
          const cssOut = escapeCssForStyleTag(cssChunks.join('\n'));

          return {
            mode: 'merged',
            html: htmlFrag,
            css: cssOut,
            fragment: `<style>\n${cssOut}\n</style>\n${htmlFrag}`,
            stats: {
              elements: elems.length,
              selectors: rulesBySel.size,
              variables: 0,
              keyframes: mergedKeyframesCss.length,
              root_px_by_band: ROOT_PX_BY_BAND,
            },
            quirks,
            font_stack_rewrites: [...fontStackRewritesMap.entries()].map(([from, to]) => ({ from, to })),
            breakpoint_remaps: [...breakpointRemapsMap.values()],
            raw_custom_css_props: [...rawCustomCssProps].sort(),
            removed_active_content: removedActiveContent,
            local_assets: [...localAssetsMap.values()],
            warnings,
            dropped_media: [...new Set(droppedMedia)],
            dropped_at_rules: [...new Set(droppedAtRules)],
            limitations: {
              buttons_converted_to_textlink: buttonCount,
              forms_plain_inputs_only: formCount,
              form_controls: formControlCount,
              scripts_stripped: scriptCount,
              noscripts_stripped: noscriptCount,
              event_handlers_stripped: strippedEventHandlers,
              inline_svgs: inlineSvgCount,
              data_uri_svg_imgs: dataUriSvgImgCount,
              empty_src_imgs: emptySrcImgs,
            },
          };
        }

        // ============================================================
        // MODE B: PRESERVE (authored CSS with max-width breakpoints)
        // ============================================================
        const bpInfoForCond = (conds) => {
          if (!conds || conds.length === 0) return { bpIdx: 0, origMaxW: null, origQuery: '' };
          const joined = conds.join(' and ').trim();
          if (/prefers-|print|orientation:|hover:|pointer:/i.test(joined)) {
            return { bpIdx: -1, origMaxW: null, origQuery: joined };
          }
          // Extract tightest max-width in px/em/rem
          let maxW = Infinity;
          let found = false;
          for (const m of joined.matchAll(/max-width\s*:\s*([\d.]+)(px|em|rem)/gi)) {
            const unit = m[2].toLowerCase();
            const val = parseFloat(m[1]) * (unit === 'px' ? 1 : 16);
            if (val < maxW) maxW = val;
            found = true;
          }
          if (!found) return { bpIdx: -1, origMaxW: null, origQuery: joined };
          let bpIdx = BANDS.length - 1;
          if (maxW >= BANDS[0].probeWidth) {
            bpIdx = 0;
          } else {
            for (let i = 1; i < BANDS.length; i += 1) {
              if (maxW >= BANDS[i].probeWidth) {
                bpIdx = i;
                break;
              }
            }
          }
          return { bpIdx, origMaxW: maxW, origQuery: joined };
        };

        const recordPreserveRemap = (bpInfo) => {
          if (!bpInfo || bpInfo.origMaxW === null || bpInfo.bpIdx < 0) return;
          const targetBand = BANDS[bpInfo.bpIdx];
          const targetMaxW = targetBand.maxWidth;
          if (targetMaxW === null) {
            recordRemap(bpInfo.origQuery, targetBand, Math.floor(bpInfo.origMaxW) + 1, null);
          } else if (Math.abs(bpInfo.origMaxW - targetMaxW) > 0.5) {
            if (bpInfo.origMaxW > targetMaxW) {
              recordRemap(bpInfo.origQuery, targetBand, Math.floor(targetMaxW) + 1, Math.floor(bpInfo.origMaxW));
            } else {
              recordRemap(bpInfo.origQuery, targetBand, Math.floor(bpInfo.origMaxW) + 1, Math.floor(targetMaxW));
            }
          }
        };

        // Discover declared custom properties (and which ones are referenced by font-family)
        const varNames = new Set();
        const fontVarNames = new Set();
        for (const { rule } of allStyleRules) {
          const ff = rule.style.getPropertyValue('font-family');
          if (ff && ff.includes('var(')) {
            for (const m of ff.matchAll(/var\(\s*(--[\w-]+)/g)) fontVarNames.add(m[1]);
          }
          for (let i = 0; i < rule.style.length; i += 1) {
            const prop = rule.style[i];
            if (prop.startsWith('--')) {
              varNames.add(prop);
              rootVarValues.set(`--${P}${prop.slice(2)}`, rule.style.getPropertyValue(prop).trim());
            }
          }
        }
        const renameVars = (t) => {
          let s = t.replace(/var\(\s*--([\w-]+)/g, (m, n) => (varNames.has(`--${n}`) ? `var(--${P}${n}` : m));
          s = s.replace(/(^|[^\w-])--([\w-]+)\s*:/g, (m, a, n) => (varNames.has(`--${n}`) ? `${a}--${P}${n}:` : m));
          return s;
        };

        // Wrap body contents so querySelectorAll runs cleanly against original DOM structure
        const wrapper = document.createElement('div');
        wrapper.setAttribute('data-oxy-skill-wrap', '1');
        while (body.firstChild) wrapper.appendChild(body.firstChild);
        body.appendChild(wrapper);

        const rules = new Map(); // `${bpIdx}|${sel}` -> { sel, bpIdx, decls[], front, fix }
        const addRule = (sel, bpIdx, text, front = false) => {
          if (!text || !text.trim()) return;
          const k = `${bpIdx}|${sel}`;
          if (!rules.has(k)) rules.set(k, { sel, bpIdx, decls: [], front: Boolean(front), fix: false });
          rules.get(k).decls.push(text.trim());
        };

        if (Math.abs((ROOT_PX_BY_BAND[0] || 16) - rootPxTarget) >= 0.001) {
          addRule('.' + WRAP, 0, `font-size: ${ROOT_PX_BY_BAND[0]}px;`, true);
        }

        const STATE_RE = /(::?(hover|focus-visible|focus-within|focus|active|visited|before|after|placeholder|marker|selection|-webkit-[\w-]+))+$/;
        const synthByKey = new Map();
        const usedNames = new Set([WRAP]);
        const nameFor = (s) => {
          let n =
            P +
            s
              .replace(/[^\w-]+/g, '-')
              .replace(/^-+|-+$/g, '')
              .replace(/-{2,}/g, '-')
              .slice(0, 42);
          if (!n || n === P) n = P + 'el';
          const base = n;
          let i = 2;
          while (usedNames.has(n)) n = `${base}-${i++}`;
          usedNames.add(n);
          return n;
        };

        const pendingClasses = []; // [el, cls]
        const recs = []; // stateless emitted rules for cascade-order check
        let srcOrder = 0;

        for (const { rule, mediaConds, sanitizedCssText } of allStyleRules) {
          const bpInfo = bpInfoForCond(mediaConds);
          const bpIdx = bpInfo.bpIdx;
          if (bpIdx < 0) {
            droppedMedia.push(mediaConds.join(' and '));
            continue;
          }
          const htmlPx = ROOT_PX_BY_BAND[bpIdx] || 16;
          if (bpInfo.origMaxW !== null) recordPreserveRemap(bpInfo);

          for (let sel of splitTop(rule.selectorText, ',')) {
            sel = sel.trim();
            if (!sel) continue;

            if (sel === ':root' || sel === 'html') {
              const varDecls = [];
              const otherDecls = [];
              for (let i = 0; i < rule.style.length; i += 1) {
                const p = rule.style[i];
                const v = rule.style.getPropertyValue(p);
                const imp = rule.style.getPropertyPriority(p) ? ' !important' : '';
                if (p.startsWith('--')) {
                  const varUrlCheck = inspectCssValueUrls(v);
                  if (!varUrlCheck.safe) {
                    continue;
                  }
                  for (const u of varUrlCheck.urls) {
                    if (isLocalRelativeAssetUrl(u, IS_LOCAL_INPUT)) {
                      recordLocalAsset('css_url', u, p);
                    }
                  }
                  // Normalize font-family stacks stored in :root variables too
                  const isFontVar =
                    fontVarNames.has(p) ||
                    /(?:^--font$|font[-_]?family|font[-_]?(?:sans|serif|mono|display|heading|body|text|code|ui|alt|primary|secondary))/i.test(p) ||
                    (/font/i.test(p) &&
                      !/font[-_]?(?:size|weight|style|stretch|variant|optical|feature|kerning|line)/i.test(p) &&
                      v.includes(','));
                  const normVal = isFontVar ? normalizeFontStack(v) : v;
                  const finalVal = convertRemStr(simplifyCalcStr(renameVars(normVal)), htmlPx);
                  rootVarValues.set(`--${P}${p.slice(2)}`, finalVal.trim());
                  varDecls.push(`--${P}${p.slice(2)}: ${finalVal}${imp};`);
                } else if (
                  p !== 'font-size' &&
                  !p.startsWith('-webkit-text-size') &&
                  p !== 'text-size-adjust' &&
                  p !== 'scroll-behavior'
                ) {
                  otherDecls.push(`${p}: ${v}${imp};`);
                }
              }
              if (varDecls.length) addRule(':root', bpIdx, varDecls.join(' '), true);
              if (otherDecls.length && sel === 'html') {
                addRule('.' + WRAP, bpIdx, normalizeDeclarations(otherDecls.join(' '), htmlEl, htmlPx, renameVars), true);
              }
              continue;
            }

            if (/^(\*|::)/.test(sel)) continue;

            if (sel === 'body') {
              const norm = normalizeDeclarations(sanitizedCssText, body, htmlPx, renameVars);
              addRule('.' + WRAP, bpIdx, norm, true);
              continue;
            }

            // Simple single-class selector (+ optional pseudo states)
            if (/^\.[\w-]+((::?(hover|focus-visible|focus-within|focus|active|before|after|placeholder|marker))*)$/.test(sel)) {
              const baseSel = sel.replace(/::?[\w-]+/g, '');
              let el0 = null;
              try {
                el0 = wrapper.querySelector(baseSel);
              } catch {
                el0 = null;
              }
              const norm = normalizeDeclarations(sanitizedCssText, el0, htmlPx, renameVars);
              const prefixed = sel.replace(/^\./, '.' + P);
              addRule(prefixed, bpIdx, norm, false);
              if (!/:/.test(sel)) {
                let matched = [];
                try {
                  matched = [...wrapper.querySelectorAll(sel)];
                } catch {
                  matched = [];
                }
                recs.push({ key: prefixed, bpIdx, text: norm, spec: specOf(sel), order: srcOrder++, els: matched });
              }
              continue;
            }

            // Complex selector (descendant, child, tag, attribute, compound)
            const stMatch = sel.match(STATE_RE);
            const state = stMatch ? stMatch[0] : '';
            if (state === '::selection') continue;
            let matchSel = state ? sel.slice(0, -state.length) : sel;

            // Preserve ancestor state (e.g. .card:hover .title -> .p-card:hover .p-synth)
            let ancState = '';
            const am = matchSel.match(/^(\.[\w-]+)(:(hover|focus-within|focus|active))\s+(.+)$/);
            if (am) {
              ancState = `.${P}${am[1].slice(1)}${am[2]} `;
              matchSel = `${am[1]} ${am[4]}`;
            }

            const matchClean = matchSel.replace(/::?(hover|focus-visible|focus-within|focus|active|visited)/g, '');
            const querySel = matchClean.replace(/^body\b/, '[data-oxy-skill-wrap]');
            let els;
            try {
              els = [...document.querySelectorAll(querySel)].filter((e) => e === wrapper || wrapper.contains(e));
            } catch {
              warnings.push(`Skipped unparseable selector: ${sel}`);
              continue;
            }
            if (!els.length) continue;

            if (els.length === 1 && els[0] === wrapper) {
              const norm = normalizeDeclarations(sanitizedCssText, body, htmlPx, renameVars);
              addRule('.' + WRAP + state, bpIdx, norm, true);
              continue;
            }

            let cls = synthByKey.get(matchClean);
            if (!cls) {
              cls = nameFor(matchClean.replace(/^body\b/, 'page'));
              synthByKey.set(matchClean, cls);
              for (const el of els) pendingClasses.push([el, cls]);
            }
            const norm = normalizeDeclarations(sanitizedCssText, els[0], htmlPx, renameVars);
            addRule(`${ancState}.${cls}${state}`, bpIdx, norm, false);
            if (!state && !ancState) {
              recs.push({ key: '.' + cls, bpIdx, text: norm, spec: specOf(sel), order: srcOrder++, els });
            }
          }
        }

        // Restate UA defaults that Oxygen's Modern Normalize or element mappings strip
        const PSEUDO_SKIP_RE = /::?(hover|focus-visible|focus-within|focus|active|visited|before|after|placeholder|marker|selection|disabled|checked)/i;
        const baseStyleRules = allStyleRules.filter(({ mediaConds }) => !mediaConds || mediaConds.length === 0);
        const uaRules = new Map();
        for (const el of wrapper.querySelectorAll(UA_TAGS_SEL)) {
          if (el.closest('svg')) continue;
          const tag = el.tagName.toLowerCase();
          const aprops = new Set();
          for (const { rule } of baseStyleRules) {
            let matched = false;
            for (const rawPart of splitTop(rule.selectorText, ',')) {
              const p = rawPart.trim();
              if (!p || p === '*' || PSEUDO_SKIP_RE.test(p)) continue;
              try {
                if (el.matches(p.replace(/^body\b/, '[data-oxy-skill-wrap]'))) {
                  matched = true;
                  break;
                }
              } catch {
                // ignore
              }
            }
            if (matched) {
              for (let i = 0; i < rule.style.length; i += 1) aprops.add(rule.style[i]);
            }
          }
          for (let i = 0; i < el.style.length; i += 1) aprops.add(el.style[i]);

          const declPairs = computeUaDefaults(el, aprops);
          if (!declPairs.length) continue;
          const need = declPairs.map(([p, v]) => `${p}: ${v}`);
          quirks.ua_defaults_restated += 1;
          const key = `${tag}|${need.join(';')}`;
          if (!uaRules.has(key)) {
            const cls = P + 'ua-' + tag + (uaRules.size ? '-' + uaRules.size : '');
            uaRules.set(key, { cls, decl: need.join('; ') + ';' });
          }
          pendingClasses.unshift([el, uaRules.get(key).cls]);
        }

        // Synthesize size classes for inline <svg> lacking CSS sizing (Oxygen wraps <svg> in 1em div)
        const inlineRules = [];
        const svgCls = new Map();
        for (const sv of wrapper.querySelectorAll('svg')) {
          const rr = sv.getBoundingClientRect();
          const sw = parseFloat(sv.getAttribute('width')) || rr.width;
          const sh = parseFloat(sv.getAttribute('height')) || rr.height;
          if (!sw || !sh) continue;
          const hasExplicitClassSize =
            sv.getAttribute('class') &&
            [...rules.values()].some(
              (r) =>
                [...sv.classList].some((c) => r.sel === '.' + P + c) &&
                /(^|;\s*)(width|height)\s*:/.test(r.decls.join(' '))
            );
          if (hasExplicitClassSize) continue;
          const k = `${Math.round(sw)}x${Math.round(sh)}`;
          if (!svgCls.has(k)) {
            const c = P + 'icon-' + k;
            svgCls.set(k, c);
            inlineRules.push(['.' + c, `width: ${Math.round(sw)}px; height: ${Math.round(sh)}px; flex-shrink: 0;`]);
          }
          quirks.svg_sizes_synthesized += 1;
          pendingClasses.push([sv, svgCls.get(k)]);
        }

        // Lift inline style="" attributes into classes (Oxygen drops inline styles)
        const inl = new Map();
        let ni = 1;
        for (const el of wrapper.querySelectorAll('[style]')) {
          if (el.closest('svg') && el.tagName.toLowerCase() !== 'svg') continue;
          const norm = normalizeDeclarations(el.style.cssText, el, ROOT_PX_BY_BAND[0] || 16, renameVars);
          if (norm) {
            if (!inl.has(norm)) {
              const c = `${P}inline-${el.tagName.toLowerCase()}-${ni++}`;
              inl.set(norm, c);
              inlineRules.push(['.' + c, norm]);
            }
            const cls = inl.get(norm);
            pendingClasses.push([el, cls]);
            recs.push({ key: '.' + cls, bpIdx: 0, text: norm, spec: 1e9, order: 1e9, els: [el] });
          }
          el.removeAttribute('style');
        }

        // Detect container elements with inline ::before/::after before class rewriting
        const inlinePseudoWrapEls = [...wrapper.querySelectorAll('li, dt, dd, figcaption, td, th, blockquote, summary')].filter(
          (el) => !el.closest('svg') && needsInlineTextWrapForPseudo(el)
        );

        // Rewrite DOM classes with prefix, then apply synthesized classes
        for (const el of wrapper.querySelectorAll('[class]')) {
          if (el.closest('svg') && el.tagName.toLowerCase() !== 'svg') continue;
          const orig = [...el.classList].map((c) => P + c);
          el.setAttribute('class', orig.join(' '));
        }
        for (const [el, c] of pendingClasses) {
          if (el === wrapper) continue;
          el.classList.add(c);
        }
        for (const el of inlinePseudoWrapEls) {
          for (const n of [...el.childNodes]) {
            if (n.nodeType === 3 && n.textContent.trim().length > 0) {
              const sp = document.createElement('span');
              sp.textContent = n.textContent;
              el.replaceChild(sp, n);
            }
          }
        }

        // Strip scripts, styles, noscripts, and inline on* event handlers
        wrapper.querySelectorAll('script, style, noscript').forEach((e) => e.remove());
        for (const el of wrapper.querySelectorAll('*')) {
          for (const attr of [...el.attributes]) {
            if (/^on[a-z]+$/i.test(attr.name)) el.removeAttribute(attr.name);
          }
        }

        // Cascade-order check: Oxygen emits each selector's @media blocks right after that selector, all at (0,1,0)
        const selKeys = [
          ...[...rules.values()].filter((r) => r.front).map((r) => r.sel),
          ...[...uaRules.values()].map((u) => '.' + u.cls),
          ...[...rules.values()].filter((r) => !r.front).map((r) => r.sel),
          ...inlineRules.map((r) => r[0]),
        ];
        const selIdx = new Map();
        selKeys.forEach((k, i) => {
          if (!selIdx.has(k)) selIdx.set(k, i);
        });

        const dummy = document.createElement('div').style;
        const parseItems = (text) =>
          splitTop(text, ';')
            .map((x) => x.trim())
            .filter(Boolean)
            .map((it) => {
              dummy.cssText = it;
              const lh = [];
              for (let i = 0; i < dummy.length; i += 1) lh.push(dummy[i]);
              return { it, lh };
            });

        for (const r of recs) {
          r.items = parseItems(r.text);
          r.pos = (selIdx.get(r.key) ?? 0) * 10 + r.bpIdx;
        }
        const byEl = new Map();
        for (const r of recs) {
          for (const e of r.els) {
            if (!byEl.has(e)) byEl.set(e, []);
            byEl.get(e).push(r);
          }
        }

        const fixSets = new Map();
        for (const [e, rs] of byEl) {
          const fixPerBp = {};
          let need = false;
          for (let bi = 1; bi < BANDS.length; bi += 1) {
            const app = rs.filter((r) => r.bpIdx <= bi);
            if (!app.some((r) => r.bpIdx === bi)) continue;
            const win = {};
            const oxy = {};
            for (const r of app) {
              for (const { it, lh } of r.items) {
                for (const p of lh) {
                  const w = win[p];
                  if (!w || r.spec > w.r.spec || (r.spec === w.r.spec && r.order >= w.r.order)) win[p] = { r, it };
                  const o = oxy[p];
                  if (!o || r.pos >= o.r.pos) oxy[p] = { r, it };
                }
              }
            }
            const bad = new Set();
            for (const p of Object.keys(win)) {
              if (win[p].r !== oxy[p].r && win[p].it !== oxy[p].it) bad.add(win[p].it);
            }
            if (bad.size) {
              need = true;
              fixPerBp[bi] = [...bad];
            }
          }
          if (!need) continue;
          const sig = JSON.stringify(fixPerBp);
          if (!fixSets.has(sig)) fixSets.set(sig, { els: [], fixPerBp });
          fixSets.get(sig).els.push(e);
        }

        let nf = 1;
        for (const { els, fixPerBp } of fixSets.values()) {
          const cls = `${P}fix-${nf++}`;
          for (const e of els) e.classList.add(cls);
          const allBi = Object.keys(fixPerBp).map(Number).sort((a, b) => a - b);
          const rs = byEl.get(els[0]);
          const props = new Set();
          for (const bi of allBi) {
            for (const it of fixPerBp[bi]) {
              dummy.cssText = it;
              for (let i = 0; i < dummy.length; i += 1) props.add(dummy[i]);
            }
          }
          for (let bi = allBi[0]; bi < BANDS.length; bi += 1) {
            const app = rs.filter((r) => r.bpIdx <= bi);
            const win = {};
            for (const r of app) {
              for (const { it, lh } of r.items) {
                for (const p of lh) {
                  if (!props.has(p)) continue;
                  const w = win[p];
                  if (!w || r.spec > w.r.spec || (r.spec === w.r.spec && r.order >= w.r.order)) win[p] = { r, it };
                }
              }
            }
            const its = [...new Set(Object.values(win).map((w) => w.it))];
            if (its.length) {
              rules.set(`${bi}|.${cls}`, {
                sel: '.' + cls,
                bpIdx: bi,
                decls: [its.join('; ') + ';'],
                front: false,
                fix: true,
              });
            }
          }
          quirks.cascade_fixes_added += 1;
        }

        // Quirk: move flex/grid layout props sitting next to display:none to the breakpoint(s) showing the element
        const groupedForDisplayFix = new Map();
        for (const r of rules.values()) {
          if (!groupedForDisplayFix.has(r.sel)) groupedForDisplayFix.set(r.sel, []);
          groupedForDisplayFix.get(r.sel).push({ ref: r, bpIdx: r.bpIdx, css: r.decls.join(' ') });
        }
        moveDisplayNoneLayoutProps(groupedForDisplayFix);
        for (const entries of groupedForDisplayFix.values()) {
          for (const e of entries) {
            e.ref.decls = e.css ? [e.css] : [];
          }
        }

        // Restate un-authored body UA font-family & margin (Oxygen Modern Normalize forces system-ui & margin:0)
        // and ensure page wrapper with background fills viewport height just like <body>.
        const baseWrapRule = rules.get(`0|.${WRAP}`);
        const baseWrapCss = baseWrapRule ? baseWrapRule.decls.join(' ') : '';
        const bodyCsFinal = getComputedStyle(body);
        if (!/(^|;\s*)font-family\s*:/i.test(baseWrapCss)) {
          const bf = normalizeFontStack(bodyCsFinal.fontFamily);
          if (bf) {
            addRule('.' + WRAP, 0, `font-family: ${bf};`, true);
            quirks.ua_defaults_restated += 1;
          }
        }
        if (!/(^|;\s*)margin(?:-(?:top|right|bottom|left))?\s*:/i.test(baseWrapCss)) {
          const bMargins = [];
          for (const side of ['top', 'right', 'bottom', 'left']) {
            const mv = bodyCsFinal.getPropertyValue(`margin-${side}`);
            if (isNonZeroPxVal(mv)) bMargins.push(`margin-${side}: ${mv};`);
          }
          if (bMargins.length) {
            addRule('.' + WRAP, 0, bMargins.join(' '), true);
            quirks.ua_defaults_restated += 1;
          }
        }
        const refBodyBg = bodyCsFinal.backgroundColor;
        if (
          refBodyBg &&
          refBodyBg !== 'rgba(0, 0, 0, 0)' &&
          refBodyBg !== 'transparent' &&
          !/(^|;\s*)(min-)?height\s*:/.test(baseWrapCss)
        ) {
          addRule('.' + WRAP, 0, 'min-height: 100vh;', true);
        }

        // Emit CSS in deterministic order
        const preserveKeyframesCss = buildKeyframesCss(renameVars);
        const cssOut = [...preserveKeyframesCss];
        const all = [...rules.values()].filter((r) => r.decls.length > 0);
        const emit = (r) => `${r.sel} { ${r.decls.join(' ')} }`;

        cssOut.push(...all.filter((r) => r.bpIdx === 0 && r.front).map(emit));
        for (const { cls, decl } of uaRules.values()) cssOut.push(`.${cls} { ${decl} }`);
        cssOut.push(...all.filter((r) => r.bpIdx === 0 && !r.front && !r.fix).map(emit));
        for (const [s, t] of inlineRules) cssOut.push(`${s} { ${t} }`);
        // Fix classes get an empty base placeholder last so their media blocks come after everything
        const emittedFixBase = new Set();
        for (const r of all.filter((x) => x.fix)) {
          if (!emittedFixBase.has(r.sel)) {
            emittedFixBase.add(r.sel);
            cssOut.push(`${r.sel} { }`);
          }
        }

        for (let bi = 1; bi < BANDS.length; bi += 1) {
          const rs = all.filter((r) => r.bpIdx === bi);
          if (!rs.length) continue;
          cssOut.push(`${BANDS[bi].mediaQuery} {\n${rs.map((r) => '  ' + emit(r)).join('\n')}\n}`);
        }

        const escAttr = (v) => String(v).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        const wrapAttrs =
          ` ${MARKER_PREFIX_ATTR}="${escAttr(P)}"` +
          ` ${MARKER_COLLECTION_ATTR}="${escAttr(COLLECTION)}"` +
          (wrapDir ? ` dir="${escAttr(wrapDir)}"` : '') +
          (wrapLang ? ` lang="${escAttr(wrapLang)}"` : '');
        const htmlFrag = `<div class="${WRAP}"${wrapAttrs}>${wrapper.innerHTML}</div>`.replace(/\n\s*\n/g, '\n');
        const cssText = escapeCssForStyleTag(cssOut.join('\n'));

        return {
          mode: 'preserve',
          html: htmlFrag,
          css: cssText,
          fragment: `<style>\n${cssText}\n</style>\n${htmlFrag}`,
          stats: {
            elements: wrapper.querySelectorAll('*').length + 1,
            selectors: new Set(all.map((r) => r.sel)).size + uaRules.size + inlineRules.length,
            variables: varNames.size,
            keyframes: preserveKeyframesCss.length,
            root_px_by_band: ROOT_PX_BY_BAND,
          },
          quirks,
          font_stack_rewrites: [...fontStackRewritesMap.entries()].map(([from, to]) => ({ from, to })),
          breakpoint_remaps: [...breakpointRemapsMap.values()],
          raw_custom_css_props: [...rawCustomCssProps].sort(),
          removed_active_content: removedActiveContent,
          local_assets: [...localAssetsMap.values()],
          warnings,
          dropped_media: [...new Set(droppedMedia)],
          dropped_at_rules: [...new Set(droppedAtRules)],
          limitations: {
            buttons_converted_to_textlink: buttonCount,
            forms_plain_inputs_only: formCount,
            form_controls: formControlCount,
            scripts_stripped: scriptCount,
            noscripts_stripped: noscriptCount,
            event_handlers_stripped: strippedEventHandlers,
            inline_svgs: inlineSvgCount,
            data_uri_svg_imgs: dataUriSvgImgCount,
            empty_src_imgs: emptySrcImgs,
          },
        };
      },
      {
        prefix,
        collection,
        markerPrefixAttr: SKILL_MARKER_PREFIX_ATTR,
        markerCollectionAttr: SKILL_MARKER_COLLECTION_ATTR,
        bands,
        rootPxTarget: opts.rootPx ?? 16,
        rootPxByBand,
        opszMap: opts.opsz || {},
        staticOpszDefaults: STATIC_GOOGLE_OPSZ_DEFAULTS,
        mode: opts.mode || 'auto',
        isOffline: Boolean(opts.offline),
        isLocalInput: !inputIsUrl,
        fontHelpersSrc: createFontHelpers.toString(),
        cssHelpersSrc: createCssAndSecurityHelpers.toString(),
      }
    );

    // Final hard assertion guard: refuse to emit any </style breakout, raw '<' in CSS, or <script anywhere.
    assertSafeFragment(result.fragment, { cssText: result.css });

    const removedActive = Array.isArray(result.removed_active_content) ? result.removed_active_content : [];
    const localAssets = Array.isArray(result.local_assets) ? result.local_assets : [];
    const reportWarnings = Array.isArray(result.warnings) ? [...result.warnings] : [];
    const nonNativeNotes = [];

    if (result.limitations.buttons_converted_to_textlink > 0) {
      nonNativeNotes.push(
        `${result.limitations.buttons_converted_to_textlink} <button> element(s): Oxygen html-to-page converts <button> to a TextLink/ContainerLink without href or click handler.`
      );
    }
    if (result.limitations.forms_plain_inputs_only > 0 || result.limitations.form_controls > 0) {
      nonNativeNotes.push(
        `${result.limitations.forms_plain_inputs_only} <form> / ${result.limitations.form_controls} input control(s): rendered as plain HTML inputs with no submission wiring (use Oxygen Form Builder via edit-post + set-element-form for live submissions).`
      );
    }

    const actuallyRemoved = removedActive.filter((x) => x.action === 'removed');
    const flaggedExternalForms = removedActive.filter((x) => x.kind === 'external_form_action');
    if (actuallyRemoved.length > 0) {
      const byKind = new Map();
      for (const item of actuallyRemoved) {
        byKind.set(item.kind, (byKind.get(item.kind) || 0) + 1);
      }
      const breakdown = [...byKind.entries()].map(([k, n]) => `${n} ${k}`).join(', ');
      nonNativeNotes.push(
        `Removed ${actuallyRemoved.length} active-content item(s) (${breakdown}); see report.json removed_active_content for details.`
      );
    }
    for (const extForm of flaggedExternalForms) {
      const msg = `External form target preserved (not stripped): <${extForm.element} ${extForm.attr}="${extForm.detail}"> — verify or replace before publishing.`;
      reportWarnings.push(msg);
      nonNativeNotes.push(msg);
    }
    for (const asset of localAssets) {
      const msg = `Local relative asset "${asset.url}" (${asset.context}) will not load on WordPress: host it at an absolute https:// URL or inline small SVG/PNG assets as a data URI.`;
      reportWarnings.push(msg);
      nonNativeNotes.push(msg);
    }
    if (result.limitations.empty_src_imgs.length > 0) {
      nonNativeNotes.push(
        `WARNING: ${result.limitations.empty_src_imgs.length} <img> element(s) have empty/missing src (${result.limitations.empty_src_imgs.slice(0, 5).join(', ')}); Oxygen substitutes a 540x540 grey placeholder SVG.`
      );
    }
    if (result.raw_custom_css_props.length > 0) {
      nonNativeNotes.push(
        `Properties with no native Oxygen UI control (stored in selector custom_css): ${result.raw_custom_css_props.join(', ')}.`
      );
    }

    const report = {
      source: opts.input,
      prefix,
      collection,
      variables_collection: variablesCollection,
      mode: result.mode,
      breakpoints_source: bpSource,
      breakpoints: bands.map((b) => ({ id: b.id, maxWidth: b.maxWidth, mediaQuery: b.mediaQuery, probeWidth: b.probeWidth })),
      stats: {
        ...result.stats,
        fragment_bytes: Buffer.byteLength(result.fragment, 'utf8'),
        css_bytes: Buffer.byteLength(result.css, 'utf8'),
      },
      quirks_applied: result.quirks,
      font_stack_rewrites: result.font_stack_rewrites || [],
      breakpoint_remaps: result.breakpoint_remaps || [],
      raw_custom_css_props: result.raw_custom_css_props,
      removed_active_content: removedActive,
      local_assets: localAssets,
      non_native_notes: nonNativeNotes,
      limitations: result.limitations,
      dropped_media: result.dropped_media,
      dropped_at_rules: result.dropped_at_rules,
      warnings: reportWarnings,
    };

    let outputFiles = null;
    if (opts.out) {
      const outAbs = path.resolve(opts.out);
      if (/\.html?$/i.test(outAbs)) {
        fs.mkdirSync(path.dirname(outAbs), { recursive: true });
        const reportPath = outAbs.replace(/\.html?$/i, '.report.json');
        fs.writeFileSync(outAbs, result.fragment, 'utf8');
        fs.writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
        outputFiles = { fragment: outAbs, report: reportPath };
      } else {
        fs.mkdirSync(outAbs, { recursive: true });
        const fragPath = path.join(outAbs, 'fragment.html');
        const reportPath = path.join(outAbs, 'report.json');
        fs.writeFileSync(fragPath, result.fragment, 'utf8');
        fs.writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
        outputFiles = { fragment: fragPath, report: reportPath };
      }
    }

    return { fragment: result.fragment, css: result.css, html: result.html, report, outputFiles };
  } finally {
    await browser.close();
  }
}

function formatBreakpointRemapWarning(r) {
  const rangeLabel =
    r.diff_range_px && r.diff_range_px[1] === null
      ? `>=${r.diff_range_px[0]}px`
      : r.diff_range_px
        ? `${r.diff_range_px[0]}-${r.diff_range_px[1]}px`
        : 'unknown';
  return `Warning: remapped @media ${r.original_query} -> ${r.oxygen_media_query} (${r.oxygen_breakpoint}); layout may differ at ${rangeLabel} (probe: ${r.probe_width}px)`;
}

async function main(argv = process.argv.slice(2)) {
  const opts = parseArgs(argv);
  if (opts.help) {
    console.error(usage());
    process.exit(0);
  }
  const res = await convertHtmlToOxygen(opts);
  for (const r of res.report.breakpoint_remaps || []) {
    console.error(formatBreakpointRemapWarning(r));
  }
  for (const asset of res.report.local_assets || []) {
    console.error(`Warning: local relative asset "${asset.url}" (${asset.context}) will not load on WordPress; use an absolute URL or data URI.`);
  }
  const summary = {
    prefix: res.report.prefix,
    collection: res.report.collection,
    mode: res.report.mode,
    stats: res.report.stats,
    quirks_applied: res.report.quirks_applied,
    ...(res.report.font_stack_rewrites && res.report.font_stack_rewrites.length
      ? { font_stack_rewrites: res.report.font_stack_rewrites }
      : {}),
    ...(res.report.breakpoint_remaps && res.report.breakpoint_remaps.length
      ? { breakpoint_remaps: res.report.breakpoint_remaps }
      : {}),
    ...(res.report.removed_active_content && res.report.removed_active_content.length
      ? { removed_active_content: res.report.removed_active_content }
      : {}),
    ...(res.report.local_assets && res.report.local_assets.length
      ? { local_assets: res.report.local_assets }
      : {}),
    non_native_notes: res.report.non_native_notes,
    output: res.outputFiles,
  };
  console.log(JSON.stringify(summary, null, 2));
}

module.exports = {
  DEFAULT_BREAKPOINTS,
  resolveChromiumPath,
  normalizePrefix,
  parseArgs,
  loadBreakpoints,
  simplifyCalc,
  fixGridAuto,
  convertRemToPx,
  normalizeFontFamily,
  formatBreakpointRemapWarning,
  convertHtmlToOxygen,
  usage,
};

if (require.main === module) {
  main().catch((err) => {
    console.error(err && err.message ? err.message : String(err));
    process.exit(1);
  });
}
