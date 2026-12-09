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
  s = s.replace(/\s+and\s+all\b/gi, '');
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
  const re = /(\d*\.?\d+)\s*(px|em|rem|pt|cm|mm|in)\b/gi;
  let m;
  while ((m = re.exec(cond)) !== null) {
    const val = parseFloat(m[1]);
    if (!Number.isFinite(val) || val <= 0) continue;
    const unit = m[2].toLowerCase();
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

function createMediaProbeIframe() {
  const iframe = document.createElement('iframe');
  iframe.setAttribute('aria-hidden', 'true');
  iframe.style.cssText = 'position:fixed;left:-99999px;top:-99999px;width:1440px;height:600px;visibility:hidden;pointer-events:none;border:0;';
  document.documentElement.appendChild(iframe);
  const doc = iframe.contentDocument;
  doc.open();
  doc.write('<!doctype html><html><head><meta charset="utf-8"></head><body></body></html>');
  doc.close();
  return iframe;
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

  // Use offscreen iframe matchMedia for fast synchronous width probing (fallback to setViewportWidth)
  let probeIframe = null;
  let useIframe = false;
  try {
    probeIframe = createMediaProbeIframe();
    probeIframe.style.width = '500px';
    void probeIframe.offsetWidth;
    const m1 = probeIframe.contentWindow.matchMedia('(min-width: 600px)').matches;
    probeIframe.style.width = '700px';
    void probeIframe.offsetWidth;
    const m2 = probeIframe.contentWindow.matchMedia('(min-width: 600px)').matches;
    if (m1 === false && m2 === true) {
      useIframe = true;
    }
  } catch (e) {
    useIframe = false;
  }

  try {
    for (let wIdx = 0; wIdx < probeWidths.length; wIdx++) {
      const w = probeWidths[wIdx];
      let targetWin = window;
      if (useIframe) {
        probeIframe.style.width = w + 'px';
        void probeIframe.offsetWidth;
        targetWin = probeIframe.contentWindow;
      } else if (typeof setViewportWidth === 'function') {
        await setViewportWidth(w);
      }
      for (let i = 0; i < pureStacks.length; i++) {
        const item = pureStacks[i];
        let matched = true;
        for (let q = 0; q < item.probeQueries.length; q++) {
          const pq = item.probeQueries[q];
          if (pq === 'all' || pq === 'screen') continue;
          try {
            if (!targetWin.matchMedia(pq).matches) {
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
    if (probeIframe && probeIframe.parentNode) {
      probeIframe.parentNode.removeChild(probeIframe);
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
