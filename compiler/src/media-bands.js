// OHC Compiler - Media Query Classification, Breakpoint Extraction & Fast Iframe Probing

const DEFAULT_BREAKPOINTS = [1119, 1023, 767, 479];

function buildBands(breakpoints, strict) {
  const bps = (breakpoints && breakpoints.length ? breakpoints.slice() : DEFAULT_BREAKPOINTS.slice())
    .sort((a, b) => b - a);
  const bands = [];
  // B0: widest [bps[0] + 1, inf)
  const b0Min = bps[0] + 1;
  bands.push({
    id: 0,
    maxWidth: null,
    minWidth: b0Min,
    probes: strict ? [b0Min, 1920] : [b0Min + 1, 1920]
  });
  for (let i = 0; i < bps.length; i++) {
    const maxW = bps[i];
    const minW = i + 1 < bps.length ? bps[i + 1] + 1 : 0;
    const lowProbe = strict ? (minW === 0 ? 320 : minW) : (minW === 0 ? 320 : minW + 1);
    const highProbe = strict ? maxW : Math.max(lowProbe, maxW - 1);
    bands.push({
      id: i + 1,
      maxWidth: maxW,
      minWidth: minW,
      probes: [lowProbe, highProbe]
    });
  }
  return bands;
}

function normalizeMediaCondition(raw) {
  return String(raw || '').replace(/\s+/g, ' ').trim();
}

function formatAtStackKey(atStack) {
  if (!atStack || atStack.length === 0) return '';
  const parts = [];
  for (let i = 0; i < atStack.length; i++) {
    const f = atStack[i];
    if (typeof f === 'string') {
      parts.push(f);
    } else if (f.type === 'media') {
      parts.push(f.cond);
    } else {
      parts.push('@' + f.type + (f.cond ? ' ' + f.cond : ''));
    }
  }
  return parts.join(' && ');
}

function stripHoverHover(cond) {
  let s = cond;
  s = s.replace(/\(\s*(?:any-)?hover\s*:\s*hover\s*\)/gi, 'all');
  s = s.replace(/\ball\s+and\s+/gi, '');
  s = s.replace(/(?<!\s)\s+and\s+all\b/gi, '');
  return s.trim() || 'all';
}

function isPureWidthMediaQuery(cond) {
  const cleaned = stripHoverHover(normalizeMediaCondition(cond));
  if (!cleaned || /^all$/i.test(cleaned) || /^screen$/i.test(cleaned) || /^only\s+screen$/i.test(cleaned)) {
    return { pureWidth: true, probeQuery: cleaned || 'all', hasNonWidthFeature: false };
  }
  if (/\b(?:print|speech|tty|tv|projection|handheld|braille|embossed|aural)\b/i.test(cleaned)) {
    return { pureWidth: false, probeQuery: cleaned, hasNonWidthFeature: true };
  }
  const featRe = /\(([^()]+)\)/g;
  let m;
  let foundFeature = false;
  while ((m = featRe.exec(cleaned)) !== null) {
    foundFeature = true;
    const inner = m[1].trim().toLowerCase();
    const isClassicWidth = /^(?:min-|max-)?width\s*:/.test(inner);
    const isRangeWidth = /\bwidth\b/.test(inner) && !/[a-z-]+/.test(inner.replace(/\bwidth\b/g, '').replace(/\b(?:px|em|rem|vw|ch|cm|mm|in|pt|pc)\b/g, ''));
    if (!isClassicWidth && !isRangeWidth) {
      return { pureWidth: false, probeQuery: cleaned, hasNonWidthFeature: true };
    }
  }
  return { pureWidth: true, probeQuery: cleaned, hasNonWidthFeature: !foundFeature && !/^(?:only\s+)?(?:screen|all)$/i.test(cleaned) };
}

function extractWidthBreakpointsPx(cond) {
  const widths = [];
  const s = String(cond || '');
  const len = s.length;
  let i = 0;
  // Track start of immediately preceding contiguous digit run so chained dots like `10.20.30px`
  // match `20.30px` identically to /(\d*\.?\d+)\s*(px|...)\b/gi while keeping a single O(n) pass.
  let prevDigitStart = -1;

  while (i < len) {
    const c = s.charCodeAt(i);
    let numStart = -1;
    let numEnd = -1;
    let nextPrevDigitStart = -1;

    if (c >= 48 && c <= 57) {
      numStart = i;
      i++;
      while (i < len) {
        const d = s.charCodeAt(i);
        if (d >= 48 && d <= 57) i++;
        else break;
      }
      if (i < len && s.charCodeAt(i) === 46 && i + 1 < len) {
        const nextD = s.charCodeAt(i + 1);
        if (nextD >= 48 && nextD <= 57) {
          nextPrevDigitStart = i + 1;
          i += 2;
          while (i < len) {
            const d = s.charCodeAt(i);
            if (d >= 48 && d <= 57) i++;
            else break;
          }
        }
      }
      numEnd = i;
    } else if (c === 46 && i + 1 < len) {
      const nextD = s.charCodeAt(i + 1);
      if (nextD >= 48 && nextD <= 57) {
        numStart = prevDigitStart !== -1 ? prevDigitStart : i;
        nextPrevDigitStart = i + 1;
        i += 2;
        while (i < len) {
          const d = s.charCodeAt(i);
          if (d >= 48 && d <= 57) i++;
          else break;
        }
        numEnd = i;
      } else {
        prevDigitStart = -1;
        i++;
        continue;
      }
    } else {
      prevDigitStart = -1;
      i++;
      continue;
    }

    // Advance past optional whitespace (never revisited on non-match because whitespace cannot start a number)
    const afterNum = i;
    while (i < len && /\s/.test(s[i])) i++;
    if (i >= len) break;

    let unit = '';
    let unitLen = 0;
    if (i + 3 <= len && s.slice(i, i + 3).toLowerCase() === 'rem') {
      unit = 'rem';
      unitLen = 3;
    } else if (i + 2 <= len) {
      const u2 = s.slice(i, i + 2).toLowerCase();
      if (u2 === 'px' || u2 === 'em' || u2 === 'pt' || u2 === 'cm' || u2 === 'mm' || u2 === 'in') {
        unit = u2;
        unitLen = 2;
      }
    }
    if (!unitLen) {
      prevDigitStart = i === afterNum ? nextPrevDigitStart : -1;
      continue;
    }

    // Require word boundary \b after unit (next char must not be [A-Za-z0-9_])
    const afterUnit = i + unitLen;
    if (afterUnit < len && /[A-Za-z0-9_]/.test(s[afterUnit])) {
      prevDigitStart = -1;
      continue;
    }

    i = afterUnit;
    prevDigitStart = -1;
    const val = parseFloat(s.slice(numStart, numEnd));
    if (!Number.isFinite(val) || val <= 0) continue;
    let px = val;
    if (unit === 'em' || unit === 'rem') px = val * 16;
    else if (unit === 'pt') px = val * (96 / 72);
    else if (unit === 'in') px = val * 96;
    else if (unit === 'cm') px = val * (96 / 2.54);
    else if (unit === 'mm') px = val * (96 / 25.4);
    const floored = Math.floor(px);
    const ceiled = Math.ceil(px);
    if (floored > 1) widths.push(floored - 1);
    if (floored >= 1) widths.push(floored);
    widths.push(floored + 1);
    if (ceiled !== floored) {
      widths.push(ceiled);
      widths.push(ceiled + 1);
    }
  }
  return widths;
}

function assignBandProbes(bands, extraWidths, strict) {
  // Build per-band probe lists including extracted breakpoints inside each band's interior
  const bandProbes = bands.map(b => new Set([b.probes[0], b.probes[1]]));
  for (let i = 0; i < extraWidths.length; i++) {
    const w = extraWidths[i];
    if (!Number.isFinite(w) || w < 1) continue;
    // B0: [minWidth, inf)
    if (w >= bands[0].minWidth) {
      if (strict || w > bands[0].probes[0]) {
        bandProbes[0].add(w);
      }
      continue;
    }
    for (let b = 1; b < bands.length; b++) {
      const band = bands[b];
      if (b === bands.length - 1) {
        // Narrowest band B4: [0, maxWidth]
        if (w <= band.maxWidth) {
          if (strict || w < band.probes[1]) {
            bandProbes[b].add(w);
          }
          break;
        }
      } else if (w >= band.minWidth && w <= band.maxWidth) {
        if (strict || (w > band.probes[0] && w < band.probes[1])) {
          bandProbes[b].add(w);
        }
        break;
      }
    }
  }
  return bandProbes.map(s => Array.from(s).sort((a, b) => a - b));
}

function parseMediaLengthPx(raw) {
  const m = /^([+-]?(?:\d+(?:\.\d*)?|\.\d+))\s*(px|em|rem|pt|cm|mm|in|pc)?$/i.exec(String(raw || '').trim());
  if (!m) return null;
  const val = parseFloat(m[1]);
  if (!Number.isFinite(val)) return null;
  const unit = (m[2] || 'px').toLowerCase();
  if (unit === 'px') return val;
  if (unit === 'em' || unit === 'rem') return val * 16;
  if (unit === 'pt') return val * (96 / 72);
  if (unit === 'pc') return val * 16;
  if (unit === 'in') return val * 96;
  if (unit === 'cm') return val * (96 / 2.54);
  if (unit === 'mm') return val * (96 / 25.4);
  return null;
}

function evalWidthFeatureAtPx(inner, w) {
  const s = inner.trim().toLowerCase();
  const classic = /^(min-|max-)?width\s*:\s*(.+)$/.exec(s);
  if (classic) {
    const px = parseMediaLengthPx(classic[2]);
    if (px === null) return false;
    if (classic[1] === 'min-') return w >= px;
    if (classic[1] === 'max-') return w <= px;
    return Math.abs(w - px) < 0.001;
  }
  function cmp(a, op, b) {
    if (op === '<=') return a <= b;
    if (op === '<') return a < b;
    if (op === '>=') return a >= b;
    if (op === '>') return a > b;
    if (op === '=') return Math.abs(a - b) < 0.001;
    return false;
  }
  const tri = /^([^<>=]+)(<=|>=|<|>|=)\s*width\s*(<=|>=|<|>|=)([^<>=]+)$/.exec(s);
  if (tri) {
    const lo = parseMediaLengthPx(tri[1]);
    const hi = parseMediaLengthPx(tri[4]);
    return lo !== null && hi !== null && cmp(lo, tri[2], w) && cmp(w, tri[3], hi);
  }
  const lhs = /^width\s*(<=|>=|<|>|=)([^<>=]+)$/.exec(s);
  if (lhs) {
    const px = parseMediaLengthPx(lhs[2]);
    return px !== null && cmp(w, lhs[1], px);
  }
  const rhs = /^([^<>=]+)(<=|>=|<|>|=)\s*width$/.exec(s);
  if (rhs) {
    const px = parseMediaLengthPx(rhs[1]);
    return px !== null && cmp(px, rhs[2], w);
  }
  return false;
}

function evalPureWidthMediaAtPx(cond, w) {
  const branches = String(cond || '').split(',');
  for (let b = 0; b < branches.length; b++) {
    let br = branches[b].trim();
    if (!br || /^(?:only\s+)?(?:all|screen)$/i.test(br)) return true;
    let negate = false;
    if (/^not\s+/i.test(br)) {
      negate = true;
      br = br.replace(/^not\s+/i, '').trim();
    }
    br = br.replace(/^only\s+/i, '').trim();
    const parts = [];
    let i = 0;
    let ok = true;
    while (i < br.length) {
      while (i < br.length && /\s/.test(br[i])) i++;
      if (i >= br.length) break;
      if (br[i] === '(') {
        const end = skipBalanced(br, i, '(', ')');
        const inner = br.slice(i + 1, end - 1).trim();
        parts.push(evalWidthFeatureAtPx(inner, w));
        i = end;
        continue;
      }
      const start = i;
      while (i < br.length && !/[\s(]/.test(br[i])) i++;
      const word = br.slice(start, i).toLowerCase();
      if (word === 'all' || word === 'screen' || word === 'and') continue;
      if (word === 'or') { parts.push('OR'); continue; }
      ok = false;
      break;
    }
    if (!ok) continue;
    let res = true;
    if (parts.indexOf('OR') !== -1) {
      res = false;
      let cur = true;
      for (let k = 0; k < parts.length; k++) {
        if (parts[k] === 'OR') {
          res = res || cur;
          cur = true;
        } else {
          cur = cur && Boolean(parts[k]);
        }
      }
      res = res || cur;
    } else {
      for (let k = 0; k < parts.length; k++) res = res && Boolean(parts[k]);
    }
    if (negate) res = !res;
    if (res) return true;
  }
  return false;
}

function createMediaProbeIframe() {
  const iframe = SAFE_DOM.createElement(document, 'iframe');
  SAFE_DOM.setAttr(iframe, 'aria-hidden', 'true');
  SAFE_DOM.style(iframe).cssText = 'position:fixed;left:-99999px;top:-99999px;width:1440px;height:600px;visibility:hidden;pointer-events:none;border:0;';
  const docEl = SAFE_DOM.docEl(document);
  SAFE_DOM.appendChild(docEl, iframe);
  try {
    const doc = iframe.contentDocument;
    const win = iframe.contentWindow;
    if (!doc || !win) {
      const p = SAFE_DOM.parentNode(iframe);
      if (p) SAFE_DOM.removeChild(p, iframe);
      return null;
    }
    doc.open();
    doc.write('<!doctype html><html><head><meta charset="utf-8"></head><body></body></html>');
    doc.close();
    return iframe;
  } catch (e) {
    const p = SAFE_DOM.parentNode(iframe);
    if (p) SAFE_DOM.removeChild(p, iframe);
    return null;
  }
}

async function evaluateMediaStacks(uniqueStacks, bands, setViewportWidth, strict) {
  // uniqueStacks: Map<key, Array<{ type: 'media'|'container'|'starting-style', cond: string }>>
  const results = new Map();
  const pureStacks = [];
  const exactBands = buildBands(bands.slice(1).map(b => b.maxWidth), true);
  const extractedWidths = [];

  for (const [key, stack] of uniqueStacks.entries()) {
    if (!stack || stack.length === 0) {
      results.set(key, {
        kind: 'band-exact',
        bands: bands.map(b => b.id),
        isExactEdge: true,
        rawStack: []
      });
      continue;
    }

    let allPure = true;
    const probeQueries = [];
    for (let i = 0; i < stack.length; i++) {
      const frame = stack[i];
      if (frame.type !== 'media') {
        allPure = false;
        break;
      }
      const check = isPureWidthMediaQuery(frame.cond);
      if (!check.pureWidth) {
        allPure = false;
        break;
      }
      probeQueries.push(check.probeQuery);
      const ws = extractWidthBreakpointsPx(check.probeQuery);
      for (let j = 0; j < ws.length; j++) extractedWidths.push(ws[j]);
    }

    if (!allPure) {
      results.set(key, {
        kind: 'verbatim',
        bands: null,
        isExactEdge: false,
        rawStack: stack
      });
    } else {
      pureStacks.push({ key, stack, probeQueries });
    }
  }

  if (pureStacks.length === 0) {
    return results;
  }

  const perBandProbes = assignBandProbes(bands, extractedWidths, strict);
  const widthSet = new Set();
  for (let b = 0; b < perBandProbes.length; b++) {
    for (let j = 0; j < perBandProbes[b].length; j++) {
      widthSet.add(perBandProbes[b][j]);
    }
  }
  if (!strict) {
    for (let b = 0; b < exactBands.length; b++) {
      widthSet.add(exactBands[b].probes[0]);
      widthSet.add(exactBands[b].probes[1]);
    }
  }

  const probeWidths = Array.from(widthSet).sort((a, b) => b - a);
  const evalMatrix = new Map();
  for (let i = 0; i < pureStacks.length; i++) {
    evalMatrix.set(pureStacks[i].key, new Map());
  }

  // Use offscreen iframe matchMedia for fast synchronous width probing (fallback to setViewportWidth + window.matchMedia)
  let probeIframe = null;
  let useIframe = false;
  try {
    probeIframe = createMediaProbeIframe();
    if (probeIframe && probeIframe.contentWindow) {
      probeIframe.style.width = '500px';
      void probeIframe.offsetWidth;
      const m1 = probeIframe.contentWindow.matchMedia('(min-width: 600px)').matches;
      probeIframe.style.width = '700px';
      void probeIframe.offsetWidth;
      const m2 = probeIframe.contentWindow.matchMedia('(min-width: 600px)').matches;
      if (m1 === false && m2 === true) {
        useIframe = true;
      }
    }
  } catch (e) {
    useIframe = false;
  }

  try {
    for (let wIdx = 0; wIdx < probeWidths.length; wIdx++) {
      const w = probeWidths[wIdx];
      let targetWin = window;
      let canUseMatchMedia = true;
      if (useIframe) {
        probeIframe.style.width = w + 'px';
        void probeIframe.offsetWidth;
        targetWin = probeIframe.contentWindow;
      } else {
        if (typeof setViewportWidth === 'function' && Math.abs((window.innerWidth || 0) - w) > 0.5) {
          await setViewportWidth(w);
        }
        const dEl = SAFE_DOM.docEl(document);
        if (dEl) void dEl.offsetWidth;
        canUseMatchMedia = Math.abs((window.innerWidth || 0) - w) <= 1;
      }
      for (let i = 0; i < pureStacks.length; i++) {
        const item = pureStacks[i];
        let matched = true;
        for (let q = 0; q < item.probeQueries.length; q++) {
          const pq = item.probeQueries[q];
          if (pq === 'all' || pq === 'screen') continue;
          try {
            const ok = canUseMatchMedia
              ? targetWin.matchMedia(pq).matches
              : evalPureWidthMediaAtPx(pq, w);
            if (!ok) {
              matched = false;
              break;
            }
          } catch (e) {
            matched = false;
            break;
          }
        }
        evalMatrix.get(item.key).set(w, matched);
      }
    }
  } finally {
    if (probeIframe) {
      const p = SAFE_DOM.parentNode(probeIframe);
      if (p) SAFE_DOM.removeChild(p, probeIframe);
    }
  }

  for (let i = 0; i < pureStacks.length; i++) {
    const item = pureStacks[i];
    const widthMap = evalMatrix.get(item.key);
    let bandExact = true;
    const activeBands = [];
    for (let b = 0; b < bands.length; b++) {
      const bWidths = perBandProbes[b];
      const firstVal = widthMap.get(bWidths[0]);
      for (let j = 1; j < bWidths.length; j++) {
        if (widthMap.get(bWidths[j]) !== firstVal) {
          bandExact = false;
          break;
        }
      }
      if (!bandExact) break;
      if (firstVal) activeBands.push(bands[b].id);
    }

    // Never silently drop a pure-width query that matched 0 bands: route to verbatim!
    if (!bandExact || activeBands.length === 0) {
      results.set(item.key, {
        kind: 'verbatim',
        bands: null,
        isExactEdge: false,
        rawStack: item.stack
      });
    } else {
      let isExactEdge = true;
      if (!strict) {
        for (let b = 0; b < exactBands.length; b++) {
          const p0 = widthMap.get(exactBands[b].probes[0]);
          const p1 = widthMap.get(exactBands[b].probes[1]);
          if (p0 !== p1) {
            isExactEdge = false;
            break;
          }
        }
      }
      results.set(item.key, {
        kind: 'band-exact',
        bands: activeBands,
        isExactEdge,
        rawStack: item.stack
      });
    }
  }

  return results;
}
