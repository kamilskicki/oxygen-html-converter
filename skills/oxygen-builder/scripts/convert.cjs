#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const { chromium } = require('playwright');

// Documented Oxygen 6.2 built-in breakpoints fallback when --breakpoints is omitted.
const DEFAULT_BREAKPOINTS = [
  { id: 'breakpoint_base', label: 'Desktop', minWidth: null, maxWidth: null, mediaQuery: null, isBuiltin: true },
  { id: 'breakpoint_tablet_landscape', label: 'Tablet Landscape', minWidth: null, maxWidth: 1119, mediaQuery: '@media (max-width: 1119px)', isBuiltin: true },
  { id: 'breakpoint_tablet_portrait', label: 'Tablet Portrait', minWidth: null, maxWidth: 1023, mediaQuery: '@media (max-width: 1023px)', isBuiltin: true },
  { id: 'breakpoint_phone_landscape', label: 'Phone Landscape', minWidth: null, maxWidth: 767, mediaQuery: '@media (max-width: 767px)', isBuiltin: true },
  { id: 'breakpoint_phone_portrait', label: 'Phone Portrait', minWidth: null, maxWidth: 479, mediaQuery: '@media (max-width: 479px)', isBuiltin: true },
];

const DEFAULT_OPSZ_OVERRIDES = {
  newsreader: 16,
};

function resolveChromiumPath() {
  if (process.env.OXY_CHROMIUM) return process.env.OXY_CHROMIUM;
  try {
    const pwDefault = chromium.executablePath();
    if (pwDefault && fs.existsSync(pwDefault)) return undefined;
  } catch {
    // Fall through.
  }
  if (fs.existsSync('/usr/bin/chromium')) return '/usr/bin/chromium';
  return undefined;
}

function usage() {
  return [
    'Usage:',
    '  node convert.cjs <reference.html | url> --prefix <pfx> --out <dir> [options]',
    '',
    'Options:',
    '  --prefix <pfx>            Required unique class & variable prefix (e.g. pg1- or sd-01-)',
    '  --out <dir | file.html>   Output directory (writes fragment.html, payload.json, report.json) or .html path',
    '  --breakpoints <json>      Path to oxygen/get-breakpoints JSON output (default: Oxygen 6.2 built-ins)',
    '  --mode <auto|preserve|merged>  Conversion strategy (default: auto)',
    '  --collection <name>       Selector collection name for payload.json',
    '  --variables-collection <name>  Variables collection name for payload.json',
    '  --post-id <id>            Optional post_id to include in payload.json',
    '  --root-px <n>             Target site root font-size in px for rem conversion (default: 16)',
    '  --opsz <Family=N>         Repeatable optical-size pin for variable Google Fonts (default: Newsreader=16)',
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
    postId: null,
    rootPx: 16,
    opsz: { ...DEFAULT_OPSZ_OVERRIDES },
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
      case '--in':
      case '--input':
        opts.input = val;
        break;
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
      case '--post-id': {
        const n = Number.parseInt(val, 10);
        if (!Number.isFinite(n) || n < 1) throw new Error(`Invalid --post-id "${val}"`);
        opts.postId = n;
        break;
      }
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

// Pure CSS transform helpers (exported for unit tests and mirrored into browser evaluation).
function simplifyCalc(cssText) {
  let prev = String(cssText || '');
  for (let pass = 0; pass < 4; pass += 1) {
    let next = prev
      .replace(/calc\(\s*(-?[\d.]+(?:px|em|rem|%|vh|vw|vmin|vmax|ch|ex|svh|dvh|lvh|fr|deg|rad|turn|s|ms)?)\s*\)/gi, '$1')
      .replace(/calc\(\s*(-?[\d.]+)(px|em|rem|%)\s*\*\s*(-?[\d.]+)\s*\)/gi, (_, a, u, b) => `${Number((parseFloat(a) * parseFloat(b)).toFixed(4))}${u}`)
      .replace(/calc\(\s*(-?[\d.]+)\s*\*\s*(-?[\d.]+)(px|em|rem|%)\s*\)/gi, (_, a, b, u) => `${Number((parseFloat(a) * parseFloat(b)).toFixed(4))}${u}`);
    if (next === prev) break;
    prev = next;
  }
  return prev;
}

function fixGridAuto(cssText) {
  return String(cssText || '').replace(
    /\b(grid-(?:column|row|area))\s*:\s*auto\s*(?=(!important)?\s*(?:;|$))/gi,
    '$1: auto / auto'
  );
}

function convertRemToPx(cssText, htmlPx) {
  if (!Number.isFinite(htmlPx) || Math.abs(htmlPx - 16) < 0.001) return String(cssText || '');
  return String(cssText || '').replace(/(-?(?:\d*\.)?\d+)rem\b/g, (_, num) => {
    const px = Number((parseFloat(num) * htmlPx).toFixed(3));
    return `${px}px`;
  });
}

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

const LEADING_UNSAFE_FONTS_RE = /^(ui-sans-serif|ui-serif|ui-monospace|ui-rounded|-apple-system|blinkmacsystemfont|segoe ui|sfmono-regular|menlo|monaco|consolas)$/i;
const GENERIC_FONTS_RE = /^(sans-serif|serif|monospace|cursive|fantasy|system-ui|ui-sans-serif|ui-serif|ui-monospace|ui-rounded|emoji|math|fangsong|inherit|initial|unset|revert)$/i;

function unquoteFont(name) {
  return String(name || '').trim().replace(/^["']|["']$/g, '').trim();
}

/**
 * Oxygen keeps only the FIRST family of a font-family stack and auto-loads it
 * if it matches a Google Font. Promote any detected webfont first; otherwise
 * skip leading ui-* / platform-only tokens without stripping real fonts or
 * cutting an authored stack down to system-ui.
 */
function normalizeFontFamily(value, loadedWebFonts = []) {
  const fams = splitTopLevel(String(value || ''), ',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (fams.length <= 1) return fams.join(', ');

  const webSet = new Set(loadedWebFonts.map((f) => unquoteFont(f).toLowerCase()).filter(Boolean));
  // 1. If any family in the stack is a detected webfont, move it first.
  const webIdx = fams.findIndex((f) => webSet.has(unquoteFont(f).toLowerCase()));
  if (webIdx > 0) {
    const chosen = fams.splice(webIdx, 1)[0];
    fams.unshift(chosen);
    return fams.join(', ');
  }
  if (webIdx === 0) {
    return fams.join(', ');
  }

  // 2. If first family is a ui-*/OS-only alias, shift past leading unsafe tokens.
  const out = fams.slice();
  while (out.length > 1 && LEADING_UNSAFE_FONTS_RE.test(unquoteFont(out[0]))) {
    out.shift();
  }

  // 3. If a named non-generic font (e.g. "Inter", "Roboto", "Liberation Mono")
  // follows system-ui, promote the named font ahead of system-ui so Oxygen
  // doesn't lock onto bare system-ui.
  if (out.length > 1 && unquoteFont(out[0]).toLowerCase() === 'system-ui') {
    const realIdx = out.findIndex(
      (f, idx) => idx > 0 && !GENERIC_FONTS_RE.test(unquoteFont(f)) && !LEADING_UNSAFE_FONTS_RE.test(unquoteFont(f))
    );
    if (realIdx > 0) {
      const real = out.splice(realIdx, 1)[0];
      out.unshift(real);
    }
  }

  return out.join(', ');
}

function isUrl(target) {
  return /^https?:\/\//i.test(String(target || '').trim());
}

async function waitForReferenceReady(page, offline) {
  await page.waitForLoadState('networkidle', { timeout: offline ? 1000 : 12000 }).catch(() => {});
  // If Tailwind Play CDN is loaded, wait briefly for its generated <style> to appear.
  const hasTwScript = await page
    .evaluate(() => Boolean(document.querySelector('script[src*="tailwindcss"]')))
    .catch(() => false);
  if (hasTwScript && !offline) {
    await page
      .waitForFunction(
        () =>
          [...document.styleSheets].some((s) => {
            try {
              return !s.href && s.cssRules && s.cssRules.length > 30;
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

async function convertHtmlToOxygen(opts) {
  if (!opts.input) throw new Error('Missing reference HTML file path or URL.');
  const prefix = normalizePrefix(opts.prefix);
  const { bands, source: bpSource } = loadBreakpoints(opts.breakpointsFile);
  const targetUrl = isUrl(opts.input) ? opts.input : pathToFileURL(path.resolve(opts.input)).href;

  if (!isUrl(opts.input) && !fs.existsSync(path.resolve(opts.input))) {
    throw new Error(`Reference HTML file not found: ${path.resolve(opts.input)}`);
  }

  const executablePath = resolveChromiumPath();
  const browser = await chromium.launch({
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
    await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page.waitForLoadState('load', { timeout: opts.offline ? 2000 : 15000 }).catch(() => {});
    await waitForReferenceReady(page, Boolean(opts.offline));

    // Mirror cross-origin <link rel="stylesheet"> rules that throw SecurityError on sheet.cssRules
    // (e.g. Google Fonts Material Symbols Outlined or external component stylesheets) into a readable <style>.
    if (!opts.offline) {
      const blockedHrefs = await page.evaluate(() => {
        const out = [];
        for (const sheet of document.styleSheets) {
          if (!sheet.href) continue;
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
      ({ prefix: P, bands: BANDS, mode: REQUESTED_MODE, rootPxTarget, rootPxByBand: ROOT_PX_BY_BAND, opszMap }) => {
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
          font_optical_sizing_added: 1,
          opsz_variation_pinned: 0,
          background_none_expanded: 0,
          font_inherit_expanded: 0,
        };
        const warnings = [];
        const droppedMedia = [];
        const droppedAtRules = [];
        const rawCustomCssProps = new Set();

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
        const LEADING_UNSAFE_FONTS_RE = /^(ui-sans-serif|ui-serif|ui-monospace|ui-rounded|-apple-system|blinkmacsystemfont|segoe ui|sfmono-regular|menlo|monaco|consolas)$/i;
        const GENERIC_FONTS_RE = /^(sans-serif|serif|monospace|cursive|fantasy|system-ui|ui-sans-serif|ui-serif|ui-monospace|ui-rounded|emoji|math|fangsong|inherit|initial|unset|revert)$/i;

        const splitTop = (s, sep) => {
          const out = [];
          let depth = 0;
          let quote = null;
          let cur = '';
          for (let i = 0; i < s.length; i += 1) {
            const ch = s[i];
            if (quote) {
              cur += ch;
              if (ch === '\\' && i + 1 < s.length) {
                cur += s[++i];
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
        };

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

        const unquoteFont = (f) => String(f || '').trim().replace(/^["']|["']$/g, '').trim();

        // Detect loaded/linked webfonts (Google Fonts <link>, @font-face, document.fonts)
        const loadedWebFonts = new Set();
        for (const link of document.querySelectorAll('link[rel="stylesheet"][href*="fonts.googleapis.com"]')) {
          const href = link.getAttribute('href') || '';
          for (const m of href.matchAll(/family=([^&:]+)/gi)) {
            const fam = decodeURIComponent(m[1]).replace(/\+/g, ' ').split(':')[0].trim();
            if (fam) loadedWebFonts.add(fam.toLowerCase());
          }
        }
        if (document.fonts) {
          for (const f of document.fonts) {
            if (f.family && (f.status === 'loaded' || f.status === 'loading')) {
              const clean = unquoteFont(f.family).toLowerCase();
              if (clean && !GENERIC_FONTS_RE.test(clean)) loadedWebFonts.add(clean);
            }
          }
        }

        const normalizeFontStack = (val) => {
          const fams = splitTop(val, ',').map((x) => x.trim()).filter(Boolean);
          if (fams.length <= 1) return val;
          const orig = fams.join(', ');
          const webIdx = fams.findIndex((f) => loadedWebFonts.has(unquoteFont(f).toLowerCase()));
          let next;
          if (webIdx > 0) {
            const copy = fams.slice();
            const chosen = copy.splice(webIdx, 1)[0];
            copy.unshift(chosen);
            next = copy.join(', ');
          } else if (webIdx === 0) {
            next = orig;
          } else {
            const copy = fams.slice();
            while (copy.length > 1 && LEADING_UNSAFE_FONTS_RE.test(unquoteFont(copy[0]))) {
              copy.shift();
            }
            if (copy.length > 1 && unquoteFont(copy[0]).toLowerCase() === 'system-ui') {
              const realIdx = copy.findIndex(
                (f, idx) => idx > 0 && !GENERIC_FONTS_RE.test(unquoteFont(f)) && !LEADING_UNSAFE_FONTS_RE.test(unquoteFont(f))
              );
              if (realIdx > 0) {
                const real = copy.splice(realIdx, 1)[0];
                copy.unshift(real);
              }
            }
            next = copy.join(', ');
          }
          if (next !== orig) quirks.font_stacks_reordered += 1;
          return next;
        };

        const simplifyCalcStr = (s) => {
          let prev = s;
          for (let pass = 0; pass < 4; pass += 1) {
            const next = prev
              .replace(/calc\(\s*(-?[\d.]+(?:px|em|rem|%|vh|vw|vmin|vmax|ch|ex|svh|dvh|lvh|fr|deg|rad|turn|s|ms)?)\s*\)/gi, '$1')
              .replace(/calc\(\s*(-?[\d.]+)(px|em|rem|%)\s*\*\s*(-?[\d.]+)\s*\)/gi, (_, a, u, b) => `${Number((parseFloat(a) * parseFloat(b)).toFixed(4))}${u}`)
              .replace(/calc\(\s*(-?[\d.]+)\s*\*\s*(-?[\d.]+)(px|em|rem|%)\s*\)/gi, (_, a, b, u) => `${Number((parseFloat(a) * parseFloat(b)).toFixed(4))}${u}`);
            if (next === prev) break;
            prev = next;
          }
          if (prev !== s) quirks.calc_simplified += 1;
          return prev;
        };

        const fixGridAutoStr = (s) => {
          const next = s.replace(/\b(grid-(?:column|row|area))\s*:\s*auto\s*(?=(!important)?\s*(?:;|$))/gi, '$1: auto / auto');
          if (next !== s) quirks.grid_auto_expanded += 1;
          return next;
        };

        const convertRemStr = (s, htmlPx) => {
          if (Math.abs(htmlPx - rootPxTarget) < 0.001) return s;
          const next = s.replace(/(-?(?:\d*\.)?\d+)rem\b/g, (_, n) => `${Number((parseFloat(n) * htmlPx).toFixed(3))}px`);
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

        const rootVarValues = new Map();
        const normalizeDeclarations = (cssText, el, htmlPx, varRenameFn) => {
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
              if (varM && rootVarValues.has(varM[1])) checkVal = rootVarValues.get(varM[1]);
              const firstFam = unquoteFont(splitTop(checkVal, ',')[0] || '').toLowerCase();
              if (opszMap && Object.prototype.hasOwnProperty.call(opszMap, firstFam) && !hasProp('font-variation-settings')) {
                quirks.opsz_variation_pinned += 1;
                expanded.push({ prop: 'font-variation-settings', val: `'opsz' ${opszMap[firstFam]}`, imp: '' });
              }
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

        // Collect all CSS rules across all readable stylesheets (including @layer, @supports, @media, @keyframes)
        const allStyleRules = []; // { rule, mediaConds: string[] }
        const keyframesCss = [];
        let hasTwVars = false;
        let hasMinWidthMedia = false;

        const walkRules = (ruleList, mediaConds) => {
          for (const r of ruleList) {
            if (r instanceof CSSStyleRule) {
              for (let i = 0; i < r.style.length; i += 1) {
                if (r.style[i].startsWith('--tw-')) hasTwVars = true;
              }
              allStyleRules.push({ rule: r, mediaConds });
            } else if (r instanceof CSSMediaRule) {
              const cond = (r.conditionText || (r.media && r.media.mediaText) || '').trim();
              if (/min-width/i.test(cond)) hasMinWidthMedia = true;
              walkRules(r.cssRules, [...mediaConds, cond]);
            } else if (typeof CSSLayerBlockRule !== 'undefined' && r instanceof CSSLayerBlockRule) {
              walkRules(r.cssRules, mediaConds);
            } else if (typeof CSSSupportsRule !== 'undefined' && r instanceof CSSSupportsRule) {
              let supported = true;
              try {
                supported = CSS.supports(r.conditionText);
              } catch {
                supported = true;
              }
              if (supported) walkRules(r.cssRules, mediaConds);
              else droppedAtRules.push(`@supports ${r.conditionText}`);
            } else if (typeof CSSKeyframesRule !== 'undefined' && r instanceof CSSKeyframesRule) {
              keyframesCss.push(r.cssText);
            } else if (r instanceof CSSFontFaceRule) {
              const fam = unquoteFont(r.style.getPropertyValue('font-family')).toLowerCase();
              if (fam) loadedWebFonts.add(fam);
            } else if (r instanceof CSSImportRule) {
              // Ignored (Google Fonts are auto-loaded by Oxygen via font-family)
            } else if (typeof CSSLayerStatementRule !== 'undefined' && r instanceof CSSLayerStatementRule) {
              // Layer order declaration
            } else {
              droppedAtRules.push((r.cssText || '').slice(0, 80));
            }
          }
        };

        for (const sheet of document.styleSheets) {
          let rulesList;
          try {
            rulesList = sheet.cssRules;
          } catch {
            continue;
          }
          if (rulesList) walkRules(rulesList, []);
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

        // Collect static limitations / non-native audit before DOM mutation
        const body = document.body;
        const htmlEl = document.documentElement;
        const scriptCount = document.querySelectorAll('script').length;
        const noscriptCount = body.querySelectorAll('noscript').length;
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
        let strippedEventHandlers = 0;
        for (const el of [body, ...body.querySelectorAll('*')]) {
          for (const attr of [...el.attributes]) {
            if (/^on[a-z]+$/i.test(attr.name)) strippedEventHandlers += 1;
          }
        }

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
          let order = 0;

          for (const { rule, mediaConds } of allStyleRules) {
            const range = parseMediaRange(mediaConds);
            if (!range) {
              if (mediaConds.length) droppedMedia.push(mediaConds.join(' and '));
              continue;
            }
            const decls = parseDecls(rule.style.cssText);
            if (!decls.length) continue;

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
          const BORDER_TAGS = new Set(['button', 'input', 'select', 'textarea', 'hr', 'fieldset', 'img', 'table', 'iframe']);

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

            if (el === body && state === '') {
              scratch.style.setProperty('font-optical-sizing', 'none');
              any = true;
            }

            for (const r of rules) {
              for (const d of r.decls) {
                if (d.prop.startsWith('--')) continue;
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
                if (d.prop === 'font-family') v = normalizeFontStack(v);
                v = convertRemStr(simplifyCalcStr(v), htmlPx);
                scratch.style.setProperty(d.prop, v, d.imp);
                any = true;
              }
            }

            // Ensure h1-h6 override Oxygen's built-in 1.2 line-height
            if (state === '' && /^h[1-6]$/.test(tag) && !scratch.style.getPropertyValue('line-height')) {
              scratch.style.setProperty('line-height', 'inherit');
              quirks.ua_defaults_restated += 1;
              any = true;
            }

            // Ensure ul/ol that had list-style stripped by Preflight emit list-style: none (Oxygen Modern Normalize keeps markers!)
            if (state === '' && (tag === 'ul' || tag === 'ol') && !scratch.style.getPropertyValue('list-style-type')) {
              const lst = getComputedStyle(el).listStyleType;
              if (lst === 'none') {
                scratch.style.setProperty('list-style-type', 'none');
                quirks.ua_defaults_restated += 1;
                any = true;
              }
            }

            // Ensure inline <svg> carries explicit rendered size (Oxygen wraps <svg> in a 1em div)
            if (state === '' && tag === 'svg' && bandIdx === 0) {
              if (!scratch.style.getPropertyValue('width') && !scratch.style.getPropertyValue('height')) {
                const rr = el.getBoundingClientRect();
                const sw = parseFloat(el.getAttribute('width')) || rr.width;
                const sh = parseFloat(el.getAttribute('height')) || rr.height;
                if (sw > 0 && sh > 0) {
                  scratch.style.setProperty('width', `${Math.round(sw)}px`);
                  scratch.style.setProperty('height', `${Math.round(sh)}px`);
                  scratch.style.setProperty('flex-shrink', '0');
                  quirks.svg_sizes_synthesized += 1;
                  any = true;
                }
              }
            }

            // Carry html background onto body wrapper if body background is transparent and html has one,
            // and ensure body background fills full viewport height like <body> does.
            if (el === body && state === '' && bandIdx === 0) {
              if (!scratch.style.getPropertyValue('background-color')) {
                const hBg = getComputedStyle(htmlEl).backgroundColor;
                if (hBg && hBg !== 'rgba(0, 0, 0, 0)' && hBg !== 'transparent') {
                  scratch.style.setProperty('background-color', hBg);
                  any = true;
                }
              }
              const bBg = scratch.style.getPropertyValue('background-color') || getComputedStyle(body).backgroundColor;
              if (
                bBg &&
                bBg !== 'rgba(0, 0, 0, 0)' &&
                bBg !== 'transparent' &&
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
            .filter((el) => !['SCRIPT', 'STYLE', 'NOSCRIPT'].includes(el.tagName));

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

          const cssChunks = [...keyframesCss, ...baseCss];
          for (let i = 1; i < BANDS.length; i += 1) {
            if (bpCss[i].length) {
              cssChunks.push(`${BANDS[i].mediaQuery} {\n${bpCss[i].join('\n')}\n}`);
            }
          }

          // Serialize clean HTML fragment
          const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
          const escAttr = (v) => String(v).replace(/&/g, '&amp;').replace(/"/g, '&quot;');
          const escText = (v) => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
          const BOOL_ATTRS = new Set(['hidden', 'open', 'disabled', 'checked', 'selected', 'required', 'readonly', 'multiple', 'novalidate']);

          const serialize = (el) => {
            const tag = el.tagName.toLowerCase();
            if (tag === 'svg') {
              const c = el.cloneNode(true);
              c.removeAttribute('class');
              c.removeAttribute('style');
              c.querySelectorAll('[class]').forEach((x) => x.removeAttribute('class'));
              for (const a of [...c.attributes]) {
                if (/^on[a-z]+$/i.test(a.name)) c.removeAttribute(a.name);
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
            for (const n of el.childNodes) {
              if (n.nodeType === 3) s += escText(n.textContent);
              else if (n.nodeType === 1 && !['SCRIPT', 'STYLE', 'NOSCRIPT'].includes(n.tagName)) s += serialize(n);
            }
            return `${s}</${tag}>`;
          };

          let inner = '';
          for (const n of body.childNodes) {
            if (n.nodeType === 1 && !['SCRIPT', 'STYLE', 'NOSCRIPT'].includes(n.tagName)) inner += serialize(n);
            else if (n.nodeType === 3 && n.textContent.trim()) inner += escText(n.textContent);
          }

          const wrapAttrs =
            (wrapDir ? ` dir="${escAttr(wrapDir)}"` : '') + (wrapLang ? ` lang="${escAttr(wrapLang)}"` : '');
          const wrapCls = classOf.get(body) || WRAP;
          const htmlFrag = `<div class="${wrapCls}"${wrapAttrs}>${inner}</div>`;
          const cssOut = cssChunks.join('\n');

          return {
            mode: 'merged',
            html: htmlFrag,
            css: cssOut,
            fragment: `<style>\n${cssOut}\n</style>\n${htmlFrag}`,
            stats: {
              elements: elems.length,
              selectors: rulesBySel.size,
              variables: 0,
              keyframes: keyframesCss.length,
              root_px_by_band: ROOT_PX_BY_BAND,
            },
            quirks,
            raw_custom_css_props: [...rawCustomCssProps].sort(),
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
        const bpForCond = (conds) => {
          if (!conds || conds.length === 0) return 0;
          const joined = conds.join(' and ').trim();
          if (/prefers-|print|orientation:|hover:|pointer:/i.test(joined)) return -1;
          // Extract tightest max-width in px/em/rem
          let maxW = Infinity;
          let found = false;
          for (const m of joined.matchAll(/max-width\s*:\s*([\d.]+)(px|em|rem)/gi)) {
            const unit = m[2].toLowerCase();
            const val = parseFloat(m[1]) * (unit === 'px' ? 1 : 16);
            if (val < maxW) maxW = val;
            found = true;
          }
          if (!found) return -1;
          if (maxW >= BANDS[0].probeWidth) return 0;
          for (let i = 1; i < BANDS.length; i += 1) {
            if (maxW >= BANDS[i].probeWidth) return i;
          }
          return BANDS.length - 1;
        };

        // Discover declared custom properties so we prefix only page-declared variables
        const varNames = new Set();
        for (const { rule } of allStyleRules) {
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

        // Always disable automatic optical sizing on root wrapper for Oxygen variable Google Fonts
        addRule('.' + WRAP, 0, 'font-optical-sizing: none;', true);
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

        for (const { rule, mediaConds } of allStyleRules) {
          const bpIdx = bpForCond(mediaConds);
          if (bpIdx < 0) {
            droppedMedia.push(mediaConds.join(' and '));
            continue;
          }
          const htmlPx = ROOT_PX_BY_BAND[bpIdx] || 16;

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
                  // Normalize Google Font values stored in :root variables too
                  const normVal = /font/i.test(p) && v.includes(',') ? normalizeFontStack(v) : v;
                  varDecls.push(`--${P}${p.slice(2)}: ${convertRemStr(simplifyCalcStr(renameVars(normVal)), htmlPx)}${imp};`);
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
              const norm = normalizeDeclarations(rule.style.cssText, body, htmlPx, renameVars);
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
              const norm = normalizeDeclarations(rule.style.cssText, el0, htmlPx, renameVars);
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
              const norm = normalizeDeclarations(rule.style.cssText, body, htmlPx, renameVars);
              addRule('.' + WRAP + state, bpIdx, norm, true);
              continue;
            }

            let cls = synthByKey.get(matchClean);
            if (!cls) {
              cls = nameFor(matchClean.replace(/^body\b/, 'page'));
              synthByKey.set(matchClean, cls);
              for (const el of els) pendingClasses.push([el, cls]);
            }
            const norm = normalizeDeclarations(rule.style.cssText, els[0], htmlPx, renameVars);
            addRule(`${ancState}.${cls}${state}`, bpIdx, norm, false);
            if (!state && !ancState) {
              recs.push({ key: '.' + cls, bpIdx, text: norm, spec: specOf(sel), order: srcOrder++, els });
            }
          }
        }

        // Restate UA defaults that Oxygen's Modern Normalize strips + h1-h6 line-height:1.2 override
        const UA = {
          h1: { 'line-height': 'inherit', 'margin-top': '0.67em', 'margin-bottom': '0.67em', 'font-size': '2em', 'font-weight': 'bold' },
          h2: { 'line-height': 'inherit', 'margin-top': '0.83em', 'margin-bottom': '0.83em', 'font-size': '1.5em', 'font-weight': 'bold' },
          h3: { 'line-height': 'inherit', 'margin-top': '1em', 'margin-bottom': '1em', 'font-size': '1.17em', 'font-weight': 'bold' },
          h4: { 'line-height': 'inherit', 'margin-top': '1.33em', 'margin-bottom': '1.33em', 'font-weight': 'bold' },
          h5: { 'line-height': 'inherit', 'margin-top': '1.67em', 'margin-bottom': '1.67em', 'font-size': '0.83em', 'font-weight': 'bold' },
          h6: { 'line-height': 'inherit', 'margin-top': '2.33em', 'margin-bottom': '2.33em', 'font-size': '0.67em', 'font-weight': 'bold' },
          p: { 'margin-top': '1em', 'margin-bottom': '1em' },
          dl: { 'margin-top': '1em', 'margin-bottom': '1em' },
          ul: { 'margin-top': '1em', 'margin-bottom': '1em', 'padding-inline-start': '40px' },
          ol: { 'margin-top': '1em', 'margin-bottom': '1em', 'padding-inline-start': '40px' },
          dd: { 'margin-inline-start': '40px' },
          blockquote: { 'margin-top': '1em', 'margin-bottom': '1em', 'margin-left': '40px', 'margin-right': '40px' },
          figure: { 'margin-top': '1em', 'margin-bottom': '1em', 'margin-left': '40px', 'margin-right': '40px' },
          strong: { 'font-weight': 'bold' },
          b: { 'font-weight': 'bold' },
          th: { 'font-weight': 'bold' },
          hr: { 'border-top-width': '1px', 'border-style': 'inset', 'margin-top': '0.5em', 'margin-bottom': '0.5em' },
          button: { 'font-family': '', 'font-size': '', 'line-height': '' },
          input: { 'font-family': '', 'font-size': '', 'line-height': '' },
          select: { 'font-family': '', 'font-size': '', 'line-height': '' },
          textarea: { 'font-family': '', 'font-size': '', 'line-height': '' },
          fieldset: { 'border-width': '2px', 'border-style': 'groove', 'padding': '0.35em 0.75em 0.625em' },
        };

        const uaRules = new Map();
        for (const el of wrapper.querySelectorAll(Object.keys(UA).join(','))) {
          if (el.closest('svg')) continue;
          const tag = el.tagName.toLowerCase();
          const cs = getComputedStyle(el);
          const pcs = getComputedStyle(el.parentElement || body);
          const need = [];
          const aprops = new Set();
          for (const { rule } of allStyleRules) {
            let matched = false;
            try {
              matched = el.matches(
                rule.selectorText.replace(/::?(hover|focus-visible|focus-within|focus|active|visited|before|after|placeholder)/g, '')
              );
            } catch {
              matched = false;
            }
            if (matched) {
              for (let i = 0; i < rule.style.length; i += 1) aprops.add(rule.style[i]);
            }
          }
          for (let i = 0; i < el.style.length; i += 1) aprops.add(el.style[i]);

          for (const [p, v] of Object.entries(UA[tag])) {
            if (v === '') {
              if (aprops.has(p)) continue;
              const cv = cs.getPropertyValue(p);
              if (cv !== pcs.getPropertyValue(p)) {
                need.push(`${p}: ${p === 'font-family' ? normalizeFontStack(cv) : cv}`);
              }
              continue;
            }
            if (aprops.has(p) || (p === 'border-style' && aprops.has('border-top-style'))) continue;
            const cv = cs.getPropertyValue(p);
            let differs;
            if (p.startsWith('margin') || p.startsWith('padding') || p.startsWith('border')) {
              differs = cv !== '0px' && cv !== 'none';
            } else if (p === 'font-size') {
              differs = cv !== pcs.fontSize;
            } else if (p === 'font-weight') {
              differs = cv !== pcs.fontWeight;
            } else {
              differs = true;
            }
            if (p === 'line-height') differs = true;
            if (p === 'border-style') differs = cs.borderTopStyle !== 'solid' && cs.borderTopStyle !== 'none';
            if (differs) need.push(`${p}: ${v}`);
          }
          if (!need.length) continue;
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

        // Ensure page wrapper with background fills viewport height just like <body>
        const baseWrapRule = rules.get(`0|.${WRAP}`);
        const baseWrapCss = baseWrapRule ? baseWrapRule.decls.join(' ') : '';
        const refBodyBg = getComputedStyle(body).backgroundColor;
        if (
          refBodyBg &&
          refBodyBg !== 'rgba(0, 0, 0, 0)' &&
          refBodyBg !== 'transparent' &&
          !/(^|;\s*)(min-)?height\s*:/.test(baseWrapCss)
        ) {
          addRule('.' + WRAP, 0, 'min-height: 100vh;', true);
        }

        // Emit CSS in deterministic order
        const cssOut = [...keyframesCss];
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

        const escAttr = (v) => String(v).replace(/&/g, '&amp;').replace(/"/g, '&quot;');
        const wrapAttrs =
          (wrapDir ? ` dir="${escAttr(wrapDir)}"` : '') + (wrapLang ? ` lang="${escAttr(wrapLang)}"` : '');
        const htmlFrag = `<div class="${WRAP}"${wrapAttrs}>${wrapper.innerHTML}</div>`.replace(/\n\s*\n/g, '\n');
        const cssText = cssOut.join('\n');

        return {
          mode: 'preserve',
          html: htmlFrag,
          css: cssText,
          fragment: `<style>\n${cssText}\n</style>\n${htmlFrag}`,
          stats: {
            elements: wrapper.querySelectorAll('*').length + 1,
            selectors: new Set(all.map((r) => r.sel)).size + uaRules.size + inlineRules.length,
            variables: varNames.size,
            keyframes: keyframesCss.length,
            root_px_by_band: ROOT_PX_BY_BAND,
          },
          quirks,
          raw_custom_css_props: [...rawCustomCssProps].sort(),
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
        bands,
        rootPxTarget: opts.rootPx ?? 16,
        rootPxByBand,
        opszMap: opts.opsz || DEFAULT_OPSZ_OVERRIDES,
        mode: opts.mode || 'auto',
      }
    );

    const collection = opts.collection || prefix.replace(/-+$/, '');
    const variablesCollection = opts.variablesCollection || collection;

    const nonNativeNotes = [];
    if (result.limitations.buttons_converted_to_textlink > 0) {
      nonNativeNotes.push(
        `${result.limitations.buttons_converted_to_textlink} <button> element(s): Oxygen html-to-page converts <button> to a TextLink without href.`
      );
    }
    if (result.limitations.forms_plain_inputs_only > 0 || result.limitations.form_controls > 0) {
      nonNativeNotes.push(
        `${result.limitations.forms_plain_inputs_only} <form> / ${result.limitations.form_controls} input control(s): rendered as plain HTML inputs with no submission wiring (use Oxygen Form Builder via edit-post + set-element-form for live submissions).`
      );
    }
    if (result.limitations.scripts_stripped > 0 || result.limitations.event_handlers_stripped > 0) {
      nonNativeNotes.push(
        `Stripped ${result.limitations.scripts_stripped} <script> tag(s) and ${result.limitations.event_handlers_stripped} inline on* handler(s): client-side JS interactions will not run unless rebuilt with oxygen/set-element-interactions.`
      );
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
      mode: result.mode,
      breakpoints_source: bpSource,
      breakpoints: bands.map((b) => ({ id: b.id, maxWidth: b.maxWidth, mediaQuery: b.mediaQuery, probeWidth: b.probeWidth })),
      stats: {
        ...result.stats,
        fragment_bytes: Buffer.byteLength(result.fragment, 'utf8'),
        css_bytes: Buffer.byteLength(result.css, 'utf8'),
      },
      quirks_applied: result.quirks,
      raw_custom_css_props: result.raw_custom_css_props,
      non_native_notes: nonNativeNotes,
      limitations: result.limitations,
      dropped_media: result.dropped_media,
      dropped_at_rules: result.dropped_at_rules,
      warnings: result.warnings,
    };

    const payload = {
      ...(opts.postId ? { post_id: opts.postId } : {}),
      html: result.fragment,
      collection,
      variables_collection: variablesCollection,
    };

    let outputFiles = null;
    if (opts.out) {
      const outAbs = path.resolve(opts.out);
      if (/\.html?$/i.test(outAbs)) {
        fs.mkdirSync(path.dirname(outAbs), { recursive: true });
        const payloadPath = outAbs.replace(/\.html?$/i, '.payload.json');
        const reportPath = outAbs.replace(/\.html?$/i, '.report.json');
        fs.writeFileSync(outAbs, result.fragment, 'utf8');
        fs.writeFileSync(payloadPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
        fs.writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
        outputFiles = { fragment: outAbs, payload: payloadPath, report: reportPath };
      } else {
        fs.mkdirSync(outAbs, { recursive: true });
        const fragPath = path.join(outAbs, 'fragment.html');
        const payloadPath = path.join(outAbs, 'payload.json');
        const reportPath = path.join(outAbs, 'report.json');
        fs.writeFileSync(fragPath, result.fragment, 'utf8');
        fs.writeFileSync(payloadPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
        fs.writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
        outputFiles = { fragment: fragPath, payload: payloadPath, report: reportPath };
      }
    }

    return { fragment: result.fragment, css: result.css, html: result.html, payload, report, outputFiles };
  } finally {
    await browser.close();
  }
}

async function main(argv = process.argv.slice(2)) {
  const opts = parseArgs(argv);
  if (opts.help) {
    console.error(usage());
    process.exit(0);
  }
  const res = await convertHtmlToOxygen(opts);
  const summary = {
    prefix: res.report.prefix,
    mode: res.report.mode,
    stats: res.report.stats,
    quirks_applied: res.report.quirks_applied,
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
  convertHtmlToOxygen,
  usage,
};

if (require.main === module) {
  main().catch((err) => {
    console.error(err && err.message ? err.message : String(err));
    process.exit(1);
  });
}
