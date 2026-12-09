// OHC Compiler - Media Query Classification & Viewport Band Probing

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

function stripHoverHover(cond) {
  // Spec exception: (hover: hover) and (any-hover: hover) are treated as always true.
  let s = cond;
  s = s.replace(/\(\s*(?:any-)?hover\s*:\s*hover\s*\)/gi, 'all');
  // Clean up redundant "all and " or " and all"
  s = s.replace(/\ball\s+and\s+/gi, '');
  s = s.replace(/\s+and\s+all\b/gi, '');
  return s.trim() || 'all';
}

function isPureWidthMediaQuery(cond) {
  const cleaned = stripHoverHover(normalizeMediaCondition(cond));
  if (!cleaned || /^all$/i.test(cleaned) || /^screen$/i.test(cleaned) || /^only\s+screen$/i.test(cleaned)) {
    return { pureWidth: true, probeQuery: cleaned || 'all', hasNonWidthFeature: false };
  }
  // Check for non-screen media types like print, speech, tty
  if (/\b(?:print|speech|tty|tv|projection|handheld|braille|embossed|aural)\b/i.test(cleaned)) {
    return { pureWidth: false, probeQuery: cleaned, hasNonWidthFeature: true };
  }
  // Inspect every parenthesized feature expression
  const featRe = /\(([^()]+)\)/g;
  let m;
  let foundFeature = false;
  while ((m = featRe.exec(cleaned)) !== null) {
    foundFeature = true;
    const inner = m[1].trim().toLowerCase();
    // Allowed: min-width: ..., max-width: ..., width: ..., or Level 4 range involving only width
    const isClassicWidth = /^(?:min-|max-)?width\s*:/.test(inner);
    const isRangeWidth = /\bwidth\b/.test(inner) && !/[a-z-]+/.test(inner.replace(/\bwidth\b/g, '').replace(/\b(?:px|em|rem|vw|ch|cm|mm|in|pt|pc)\b/g, ''));
    if (!isClassicWidth && !isRangeWidth) {
      return { pureWidth: false, probeQuery: cleaned, hasNonWidthFeature: true };
    }
  }
  return { pureWidth: true, probeQuery: cleaned, hasNonWidthFeature: !foundFeature && !/^(?:only\s+)?(?:screen|all)$/i.test(cleaned) };
}

async function evaluateMediaStacks(uniqueStacks, bands, setViewportWidth, strict) {
  // uniqueStacks: Map<key, string[]> where key = stack.join(' && ')
  const results = new Map();
  const pureStacks = [];
  const exactBands = buildBands(bands.slice(1).map(b => b.maxWidth), true);

  for (const [key, stack] of uniqueStacks.entries()) {
    if (stack.length === 0) {
      results.set(key, {
        kind: 'band-exact',
        bands: bands.map(b => b.id),
        isExactEdge: true,
        rawStack: stack
      });
      continue;
    }

    let allPure = true;
    const probeQueries = [];
    for (let i = 0; i < stack.length; i++) {
      const check = isPureWidthMediaQuery(stack[i]);
      if (!check.pureWidth) {
        allPure = false;
        break;
      }
      probeQueries.push(check.probeQuery);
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

  // Collect all unique probe widths needed (both primary bands and exact-edge check if non-strict)
  const widthSet = new Set();
  for (let i = 0; i < bands.length; i++) {
    widthSet.add(bands[i].probes[0]);
    widthSet.add(bands[i].probes[1]);
  }
  if (!strict) {
    for (let i = 0; i < exactBands.length; i++) {
      widthSet.add(exactBands[i].probes[0]);
      widthSet.add(exactBands[i].probes[1]);
    }
  }

  const probeWidths = Array.from(widthSet).sort((a, b) => b - a);
  // Map<queryKey, Map<width, boolean>>
  const evalMatrix = new Map();
  for (let i = 0; i < pureStacks.length; i++) {
    evalMatrix.set(pureStacks[i].key, new Map());
  }

  for (let wIdx = 0; wIdx < probeWidths.length; wIdx++) {
    const w = probeWidths[wIdx];
    if (typeof setViewportWidth === 'function') {
      await setViewportWidth(w);
    }
    for (let i = 0; i < pureStacks.length; i++) {
      const item = pureStacks[i];
      let matched = true;
      for (let q = 0; q < item.probeQueries.length; q++) {
        const pq = item.probeQueries[q];
        if (pq === 'all' || pq === 'screen') continue;
        try {
          if (!window.matchMedia(pq).matches) {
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

  for (let i = 0; i < pureStacks.length; i++) {
    const item = pureStacks[i];
    const widthMap = evalMatrix.get(item.key);
    let bandExact = true;
    const activeBands = [];
    for (let b = 0; b < bands.length; b++) {
      const p0 = widthMap.get(bands[b].probes[0]);
      const p1 = widthMap.get(bands[b].probes[1]);
      if (p0 !== p1) {
        bandExact = false;
        break;
      }
      if (p0) activeBands.push(bands[b].id);
    }

    if (!bandExact) {
      results.set(item.key, {
        kind: 'verbatim',
        bands: null,
        isExactEdge: false,
        rawStack: item.stack
      });
    } else {
      // Check if it also matches exact band edges (exact vs snapped)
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
