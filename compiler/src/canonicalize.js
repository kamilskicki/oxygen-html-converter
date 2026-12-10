// OHC Compiler - Provably-Equivalent CSS Canonicalization & Dead-Declaration Pruning (CSS-A)

const NAMED_COLOR_TO_RGB = {
  black: 'rgb(0, 0, 0)',
  white: 'rgb(255, 255, 255)',
  red: 'rgb(255, 0, 0)',
  lime: 'rgb(0, 255, 0)',
  blue: 'rgb(0, 0, 255)',
  yellow: 'rgb(255, 255, 0)',
  cyan: 'rgb(0, 255, 255)',
  aqua: 'rgb(0, 255, 255)',
  magenta: 'rgb(255, 0, 255)',
  fuchsia: 'rgb(255, 0, 255)',
  silver: 'rgb(192, 192, 192)',
  gray: 'rgb(128, 128, 128)',
  grey: 'rgb(128, 128, 128)',
  maroon: 'rgb(128, 0, 0)',
  olive: 'rgb(128, 128, 0)',
  green: 'rgb(0, 128, 0)',
  purple: 'rgb(128, 0, 128)',
  teal: 'rgb(0, 128, 128)',
  navy: 'rgb(0, 0, 128)',
  orange: 'rgb(255, 165, 0)'
};

const STANDALONE_COLOR_PROPS = new Set([
  'color', 'background-color',
  'border-top-color', 'border-right-color', 'border-bottom-color', 'border-left-color',
  'border-color', 'outline-color', 'text-decoration-color', 'accent-color', 'caret-color',
  'fill', 'stroke', 'column-rule-color', '-webkit-text-fill-color', '-webkit-text-stroke-color'
]);

const SKIP_ZERO_UNIT_PROPS = new Set([
  'content', 'font-family', 'flex', 'flex-basis', 'animation', 'animation-name',
  'animation-duration', 'animation-delay', 'transition', 'transition-property',
  'transition-duration', 'transition-delay', 'counter-reset', 'counter-increment',
  'quotes', 'grid-template-areas', 'grid-area', 'will-change', 'z-index', 'order',
  'font-weight', 'line-height', 'opacity', 'zoom', 'scale'
]);

const TIME_CANON_PROPS = new Set([
  'transition', 'transition-duration', 'transition-delay',
  'animation', 'animation-duration', 'animation-delay'
]);

function rgbToShortHex(r, g, b) {
  const cr = Math.max(0, Math.min(255, Math.round(r)));
  const cg = Math.max(0, Math.min(255, Math.round(g)));
  const cb = Math.max(0, Math.min(255, Math.round(b)));
  const hr = cr.toString(16).padStart(2, '0');
  const hg = cg.toString(16).padStart(2, '0');
  const hb = cb.toString(16).padStart(2, '0');
  if (hr[0] === hr[1] && hg[0] === hg[1] && hb[0] === hb[1]) {
    return '#' + hr[0] + hg[0] + hb[0];
  }
  return '#' + hr + hg + hb;
}

function normalizeCssAlpha(rawAlpha) {
  let s = String(rawAlpha || '').trim();
  let num;
  if (s.endsWith('%')) {
    const pct = parseFloat(s.slice(0, -1));
    if (!Number.isFinite(pct)) return null;
    num = pct / 100;
  } else {
    num = parseFloat(s);
    if (!Number.isFinite(num)) return null;
  }
  num = Math.max(0, Math.min(1, num));
  if (num <= 0) return '0';
  if (num >= 1) return '1';
  const rounded = parseFloat(num.toFixed(4));
  let out = String(rounded);
  if (out.startsWith('0.')) out = out.slice(1);
  return out;
}

function hslToRgbChannels(hDeg, sPct, lPct) {
  const h = (((hDeg % 360) + 360) % 360) / 360;
  const s = Math.max(0, Math.min(100, sPct)) / 100;
  const l = Math.max(0, Math.min(100, lPct)) / 100;
  if (s === 0) {
    const v = Math.round(l * 255);
    return [v, v, v];
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  function hue2rgb(t) {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  }
  return [
    Math.round(hue2rgb(h + 1 / 3) * 255),
    Math.round(hue2rgb(h) * 255),
    Math.round(hue2rgb(h - 1 / 3) * 255)
  ];
}

function formatCanonicalRgba(r, g, b, alphaStr, allowZeroRgbTransparent) {
  const cr = Math.max(0, Math.min(255, Math.round(r)));
  const cg = Math.max(0, Math.min(255, Math.round(g)));
  const cb = Math.max(0, Math.min(255, Math.round(b)));
  if (alphaStr === '1') {
    return 'rgb(' + cr + ', ' + cg + ', ' + cb + ')';
  }
  if (alphaStr === '0' && cr === 0 && cg === 0 && cb === 0 && allowZeroRgbTransparent) {
    return 'transparent';
  }
  return 'rgba(' + cr + ', ' + cg + ', ' + cb + ', ' + alphaStr + ')';
}

function canonicalizeHexToken(hex) {
  const raw = hex.slice(1).toLowerCase();
  if (raw.length === 3) {
    const r = parseInt(raw[0] + raw[0], 16);
    const g = parseInt(raw[1] + raw[1], 16);
    const b = parseInt(raw[2] + raw[2], 16);
    return formatCanonicalRgba(r, g, b, '1', true);
  }
  if (raw.length === 6) {
    const r = parseInt(raw.slice(0, 2), 16);
    const g = parseInt(raw.slice(2, 4), 16);
    const b = parseInt(raw.slice(4, 6), 16);
    return formatCanonicalRgba(r, g, b, '1', true);
  }
  if (raw.length === 4) {
    const r = parseInt(raw[0] + raw[0], 16);
    const g = parseInt(raw[1] + raw[1], 16);
    const b = parseInt(raw[2] + raw[2], 16);
    const a = parseInt(raw[3] + raw[3], 16) / 255;
    const alphaStr = normalizeCssAlpha(String(a));
    if (alphaStr !== null) {
      return formatCanonicalRgba(r, g, b, alphaStr, true);
    }
  }
  if (raw.length === 8) {
    const r = parseInt(raw.slice(0, 2), 16);
    const g = parseInt(raw.slice(2, 4), 16);
    const b = parseInt(raw.slice(4, 6), 16);
    const a = parseInt(raw.slice(6, 8), 16) / 255;
    const alphaStr = normalizeCssAlpha(String(a));
    if (alphaStr !== null) {
      return formatCanonicalRgba(r, g, b, alphaStr, true);
    }
  }
  return hex.toLowerCase();
}

function replaceOutsideStringsAndUrls(str, transformFn) {
  if (!str) return str;
  let out = '';
  let segStart = 0;
  let i = 0;
  const len = str.length;
  while (i < len) {
    const ch = str[i];
    if (ch === '"' || ch === "'") {
      if (i > segStart) out += transformFn(str.slice(segStart, i));
      const end = skipString(str, i);
      out += str.slice(i, end);
      i = end;
      segStart = i;
      continue;
    }
    if ((ch === 'u' || ch === 'U') && str.slice(i, i + 4).toLowerCase() === 'url(' &&
        (i === 0 || !/[a-zA-Z0-9_-]/.test(str[i - 1]))) {
      if (i > segStart) out += transformFn(str.slice(segStart, i));
      const end = skipBalanced(str, i + 3, '(', ')');
      out += str.slice(i, end);
      i = end;
      segStart = i;
      continue;
    }
    i++;
  }
  if (segStart < len) out += transformFn(str.slice(segStart));
  return out;
}

function canonicalizeCssColorsInValue(prop, val) {
  if (!val || prop === 'content' || prop === 'font-family' || prop.startsWith('--')) return val;
  const trimmed = val.trim();
  if (STANDALONE_COLOR_PROPS.has(prop)) {
    const low = trimmed.toLowerCase();
    if (Object.prototype.hasOwnProperty.call(NAMED_COLOR_TO_RGB, low)) {
      return NAMED_COLOR_TO_RGB[low];
    }
  }

  return replaceOutsideStringsAndUrls(trimmed, (chunk) => {
    let s = chunk;
    // rgb(R, G, B) and rgba(R, G, B, A) (comma syntax)
    s = s.replace(/\brgba?\(\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)(?:\s*,\s*([0-9.]+%?))?\s*\)/gi,
      (m, r, g, b, a) => {
        const alphaStr = a !== undefined ? normalizeCssAlpha(a) : '1';
        if (alphaStr === null) return m;
        return formatCanonicalRgba(parseFloat(r), parseFloat(g), parseFloat(b), alphaStr, true);
      });
    // rgb(R G B) and rgb(R G B / A) (CSS Color 4 space syntax)
    s = s.replace(/\brgba?\(\s*(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)(?:\s*\/\s*([0-9.]+%?))?\s*\)/gi,
      (m, r, g, b, a) => {
        const alphaStr = a !== undefined ? normalizeCssAlpha(a) : '1';
        if (alphaStr === null) return m;
        return formatCanonicalRgba(parseFloat(r), parseFloat(g), parseFloat(b), alphaStr, true);
      });
    // hsl(H, S%, L%) / hsla(H, S%, L%, A)
    s = s.replace(/\bhsla?\(\s*(-?\d+(?:\.\d+)?)(?:deg)?\s*,\s*(\d+(?:\.\d+)?)%\s*,\s*(\d+(?:\.\d+)?)%(?:\s*,\s*([0-9.]+%?))?\s*\)/gi,
      (m, h, sat, lig, a) => {
        const alphaStr = a !== undefined ? normalizeCssAlpha(a) : '1';
        if (alphaStr === null) return m;
        const [r, g, b] = hslToRgbChannels(parseFloat(h), parseFloat(sat), parseFloat(lig));
        return formatCanonicalRgba(r, g, b, alphaStr, true);
      });
    // #RRGGBB / #RGB / #RRGGBBAA / #RGBA
    s = s.replace(/#[0-9a-fA-F]{3,8}\b/g, (m) => {
      const n = m.length - 1;
      if (n === 3 || n === 4 || n === 6 || n === 8) return canonicalizeHexToken(m);
      return m;
    });
    return s;
  });
}

function canonicalizeCssZeroUnits(prop, val) {
  if (!val || prop.startsWith('--') || SKIP_ZERO_UNIT_PROPS.has(prop)) return val;
  // Never strip zero units inside math functions where 0px vs 0 can fail CSS parsing
  if (/(?:calc|min|max|clamp)\(/i.test(val)) return val;
  return replaceOutsideStringsAndUrls(val, (chunk) => {
    return chunk.replace(/(^|[\s,(])[-+]?0(?:\.0+)?(?:px|rem|em|pt|pc|cm|mm|in|ex|ch|vw|vh|vmin|vmax)(?=$|[\s,)/])/gi, '$10');
  });
}

function canonicalizeShortestTimeToken(match, numStr, unit) {
  const n = parseFloat(numStr);
  if (!Number.isFinite(n)) return match;
  if (n === 0) return '0s';
  const lowUnit = unit.toLowerCase();
  const ms = lowUnit === 'ms' ? n : n * 1000;
  const sec = lowUnit === 's' ? n : n / 1000;
  const fmtNum = (x) => {
    const s = String(parseFloat(x.toFixed(6)));
    return s.startsWith('0.') ? s.slice(1) : (s.startsWith('-0.') ? '-' + s.slice(2) : s);
  };
  const asMs = fmtNum(ms) + 'ms';
  const asSec = fmtNum(sec) + 's';
  return asSec.length <= asMs.length ? asSec : asMs;
}

function canonicalizeCssNumbersAndTimes(prop, val) {
  if (!val || prop === 'content' || prop === 'font-family' || prop.startsWith('--')) return val;
  if (prop === 'font-weight') {
    const low = val.trim().toLowerCase();
    if (low === 'normal') return '400';
    if (low === 'bold') return '700';
    return val.trim();
  }
  return replaceOutsideStringsAndUrls(val, (chunk) => {
    let s = chunk;
    // Normalize times on transition/animation properties to shortest exact equivalent
    if (TIME_CANON_PROPS.has(prop)) {
      s = s.replace(/\b(\d+(?:\.\d+)?|\.\d+)(ms|s)\b/gi, canonicalizeShortestTimeToken);
    }
    // Trim redundant trailing decimal zeros: 16.0px -> 16px, 0.50 -> 0.5
    s = s.replace(/(\d+)\.(\d*?)0+(?=[a-z%]|$|[\s,)/])/gi, (_, intPart, fracPart) => {
      return fracPart ? (intPart + '.' + fracPart) : intPart;
    });
    s = s.replace(/\s+/g, ' ').trim();
    return s;
  });
}

function canonicalizeCssValue(prop, val) {
  if (!val || typeof val !== 'string') return val;
  if (prop.startsWith('--') || prop === 'content' || prop === 'font-family') {
    return val.trim();
  }
  let out = canonicalizeCssColorsInValue(prop, val);
  out = canonicalizeCssZeroUnits(prop, out);
  out = canonicalizeCssNumbersAndTimes(prop, out);
  return out;
}

function canonicalizeFinDeclarations(rootFin, allFins, bands) {
  const allWithRoot = [rootFin].concat(allFins);
  for (let i = 0; i < allWithRoot.length; i++) {
    const fin = allWithRoot[i];
    for (let b = 0; b < bands.length; b++) {
      const tMap = fin.compressedBands ? fin.compressedBands[b] : fin.bandMaps[b];
      if (!tMap) continue;
      for (const [, pMap] of tMap.entries()) {
        for (const [prop, entry] of pMap.entries()) {
          if (!entry || !entry.value) continue;
          if (entry.isVarShorthand) continue;
          entry.value = canonicalizeCssValue(prop, entry.value);
        }
      }
    }
    if (fin.compressedLeftover) {
      for (let k = 0; k < fin.compressedLeftover.length; k++) {
        const it = fin.compressedLeftover[k];
        if (!it || !it.value || it.isVarShorthand) continue;
        it.value = canonicalizeCssValue(it.prop, it.value);
      }
    }
  }
}

function hostResetCoversPseudoZero(hostResetCss) {
  if (!hostResetCss) return { boxSizing: false, margin: false, padding: false };
  const s = hostResetCss.replace(/\s+/g, '');
  const boxSizing = /\*,::before,::after\{[^}]*box-sizing:border-box/.test(s) ||
    /\*,::after,::before\{[^}]*box-sizing:border-box/.test(s);
  const margin = /\*,::after,::before[^}]*\{[^}]*margin:0/.test(s) ||
    /\*,::before,::after[^}]*\{[^}]*margin:0/.test(s);
  const padding = /\*,::after,::before[^}]*\{[^}]*padding:0/.test(s) ||
    /\*,::before,::after[^}]*\{[^}]*padding:0/.test(s);
  return { boxSizing, margin, padding };
}

function isZeroDurationVal(val) {
  if (!val) return true;
  const parts = splitTopLevelCommas(String(val));
  return parts.length > 0 && parts.every(p => /^0+(?:\.0+)?m?s$/i.test(p.trim()));
}

function pruneDeadDeclarations(rootFin, allFins, bands, hostDefaults, options, reportData) {
  const hostResetCss = (options && options.hostResetCss) || '';
  const pseudoReset = hostResetCoversPseudoZero(hostResetCss);
  let prunedCount = 0;

  // 1. Root wrapper non-inherited host-default elision (e.g. box-sizing:border-box on modern reset)
  if (rootFin && rootFin.compressedBands && hostDefaults) {
    const rootB0 = rootFin.compressedBands[0].get('self');
    if (rootB0) {
      for (const prop of ['box-sizing', 'tab-size', 'text-size-adjust', '-webkit-text-size-adjust']) {
        if (!rootB0.has(prop)) continue;
        // Check no band overrides it
        let overriddenLater = false;
        for (let b = 1; b < bands.length; b++) {
          const sm = rootFin.compressedBands[b].get('self');
          if (sm && sm.has(prop)) { overriddenLater = true; break; }
        }
        if (overriddenLater) continue;
        const val = rootB0.get(prop).value;
        if (prop === 'box-sizing' && hostDefaults.matchesHostDefault('div', null, 'box-sizing', val)) {
          rootB0.delete(prop);
          prunedCount++;
        } else if (prop === 'tab-size' && hostDefaults.getHostRootComputed('tab-size') === String(val).trim()) {
          rootB0.delete(prop);
          prunedCount++;
        } else if ((prop === 'text-size-adjust' || prop === '-webkit-text-size-adjust') &&
          String(val).trim() === '100%' && hostResetCss.indexOf('-webkit-text-size-adjust:100%') !== -1) {
          rootB0.delete(prop);
          prunedCount++;
        }
      }
    }
  }

  // 2. Per-element dead-declaration pruning (after compression & Oxygen compat)
  const allWithRoot = [rootFin].concat(allFins);
  for (let i = 0; i < allWithRoot.length; i++) {
    const fin = allWithRoot[i];
    if (!fin || !fin.compressedBands) continue;

    // 2a. Prune ::before / ::after host-reset redundancies (margin:0, padding:0, box-sizing:border-box)
    if (pseudoReset.boxSizing || pseudoReset.margin || pseudoReset.padding) {
      const peKeys = new Set();
      for (let b = 0; b < bands.length; b++) {
        for (const tKey of fin.compressedBands[b].keys()) {
          if (tKey === 'self::before' || tKey === 'self::after') peKeys.add(tKey);
        }
      }
      for (const peKey of peKeys) {
        const propsToCheck = [];
        if (pseudoReset.boxSizing) propsToCheck.push({ prop: 'box-sizing', def: 'border-box' });
        if (pseudoReset.margin) {
          propsToCheck.push(
            { prop: 'margin-top', def: '0' }, { prop: 'margin-right', def: '0' },
            { prop: 'margin-bottom', def: '0' }, { prop: 'margin-left', def: '0' },
            { prop: 'margin', def: '0' }
          );
        }
        if (pseudoReset.padding) {
          propsToCheck.push(
            { prop: 'padding-top', def: '0' }, { prop: 'padding-right', def: '0' },
            { prop: 'padding-bottom', def: '0' }, { prop: 'padding-left', def: '0' },
            { prop: 'padding', def: '0' }
          );
        }
        for (let pIdx = 0; pIdx < propsToCheck.length; pIdx++) {
          const { prop, def } = propsToCheck[pIdx];
          let allMatch = true;
          let foundAny = false;
          for (let b = 0; b < bands.length; b++) {
            const pm = fin.compressedBands[b].get(peKey);
            const e = pm ? pm.get(prop) : null;
            if (!e) continue;
            foundAny = true;
            const norm = e.value === '0px' ? '0' : e.value;
            if (e.important || e.isVarShorthand || norm !== def) {
              allMatch = false;
              break;
            }
          }
          if (foundAny && allMatch) {
            for (let b = 0; b < bands.length; b++) {
              const pm = fin.compressedBands[b].get(peKey);
              if (pm && pm.delete(prop)) prunedCount++;
            }
          }
        }
      }
    }

    // 2b. Prune inert transition-timing-function / transition-delay / transition-property when no active transition-duration exists
    let hasActiveTransitionDuration = false;
    for (let b = 0; b < bands.length && !hasActiveTransitionDuration; b++) {
      for (const pMap of fin.compressedBands[b].values()) {
        if (pMap.has('transition')) { hasActiveTransitionDuration = true; break; }
        const td = pMap.get('transition-duration');
        if (td && !isZeroDurationVal(td.value)) { hasActiveTransitionDuration = true; break; }
      }
    }
    if (!hasActiveTransitionDuration && fin.compressedLeftover) {
      for (let k = 0; k < fin.compressedLeftover.length; k++) {
        const it = fin.compressedLeftover[k];
        if (it.prop === 'transition' || (it.prop === 'transition-duration' && !isZeroDurationVal(it.value))) {
          hasActiveTransitionDuration = true;
          break;
        }
      }
    }
    if (!hasActiveTransitionDuration) {
      for (let b = 0; b < bands.length; b++) {
        for (const [tKey, pMap] of Array.from(fin.compressedBands[b].entries())) {
          for (const tp of ['transition-property', 'transition-duration', 'transition-timing-function', 'transition-behavior']) {
            if (pMap.delete(tp)) prunedCount++;
          }
          if (pMap.size === 0) fin.compressedBands[b].delete(tKey);
        }
      }
    }

    // 2c. Strip redundant border-{side}-style & border-{side}-color when border-{side}-width is 0 on every band/target
    // (e.g. Tailwind `border: 0 solid #e5e7eb` on <button>: only border-*-width: 0 is needed to zero out UA border!)
    if (!fin.isRoot && !fin.isSvgDescendant) {
      for (let s = 0; s < BORDER_SIDES.length; s++) {
        const side = BORDER_SIDES[s];
        const wProp = 'border-' + side + '-width';
        const sProp = 'border-' + side + '-style';
        const cProp = 'border-' + side + '-color';
        let hasAnyWidth = false;
        let allZeroWidth = true;
        for (let b = 0; b < bands.length; b++) {
          for (const pMap of fin.compressedBands[b].values()) {
            if (pMap.has('border') || pMap.has('border-' + side) || pMap.has('border-width')) {
              allZeroWidth = false;
              break;
            }
            const we = pMap.get(wProp);
            if (we) {
              hasAnyWidth = true;
              const wv = we.value === '0px' ? '0' : we.value;
              if (wv !== '0') { allZeroWidth = false; break; }
            }
          }
          if (!allZeroWidth) break;
        }
        if (hasAnyWidth && allZeroWidth && fin.compressedLeftover) {
          for (let k = 0; k < fin.compressedLeftover.length; k++) {
            const it = fin.compressedLeftover[k];
            if (it.prop === 'border' || it.prop === 'border-' + side || it.prop === 'border-width' ||
                (it.prop === wProp && it.value !== '0' && it.value !== '0px')) {
              allZeroWidth = false;
              break;
            }
          }
        }
        if (hasAnyWidth && allZeroWidth) {
          for (let b = 0; b < bands.length; b++) {
            const sm = fin.compressedBands[b].get('self');
            if (!sm) continue;
            const se = sm.get(sProp);
            if (se && se.value !== 'none' && se.value !== 'hidden' && !se.isVarShorthand) {
              sm.delete(sProp);
              prunedCount++;
            }
            const ce = sm.get(cProp);
            if (ce && !ce.isVarShorthand) {
              sm.delete(cProp);
              prunedCount++;
            }
          }
        }
      }
    }

    // 2d. Prune redundant initial background-* longhands expanded on :hover/:focus/:active
    // (e.g. `.btn:hover { background: #fff }` expands into 7 initial background-* longhands
    // that are dead no-ops whenever `self` does not set a non-initial value for them).
    const INITIAL_BG_LONGHANDS = [
      ['background-image', 'none'],
      ['background-size', 'auto'],
      ['background-position-x', '0%'],
      ['background-position-y', '0%'],
      ['background-repeat', 'repeat'],
      ['background-attachment', 'scroll'],
      ['background-origin', 'padding-box'],
      ['background-clip', 'border-box']
    ];
    for (let b = 0; b < bands.length; b++) {
      const selfMap = fin.bandMaps && fin.bandMaps[b] ? fin.bandMaps[b].get('self') : null;
      for (const [tKey, pMap] of Array.from(fin.compressedBands[b].entries())) {
        if (tKey === 'self' || tKey.indexOf('::') !== -1) continue;
        if (!pMap.has('background-color') || pMap.has('background')) continue;
        for (let bi = 0; bi < INITIAL_BG_LONGHANDS.length; bi++) {
          const [bgProp, initVal] = INITIAL_BG_LONGHANDS[bi];
          const stEntry = pMap.get(bgProp);
          if (!stEntry || stEntry.important || stEntry.isVarShorthand) continue;
          const stVal = stEntry.value === '0px' ? '0' : stEntry.value;
          const normInit = initVal === '0%' ? '0%' : initVal;
          if (stVal !== normInit && !(bgProp.startsWith('background-position-') && stVal === '0')) continue;
          // Ensure base `self` in this band (or any wider band) does not set a non-initial value
          let selfSetsNonInitial = false;
          for (let wb = 0; wb <= b; wb++) {
            const wSelf = fin.bandMaps && fin.bandMaps[wb] ? fin.bandMaps[wb].get('self') : null;
            if (!wSelf) continue;
            if (wSelf.has('background')) { selfSetsNonInitial = true; break; }
            const se = wSelf.get(bgProp);
            if (se && se.value !== initVal && se.value !== 'initial') {
              selfSetsNonInitial = true;
              break;
            }
          }
          if (!selfSetsNonInitial) {
            pMap.delete(bgProp);
            prunedCount++;
          }
        }
      }
    }

    // Clean empty target maps
    for (let b = 0; b < bands.length; b++) {
      for (const [tKey, pMap] of Array.from(fin.compressedBands[b].entries())) {
        if (pMap.size === 0) fin.compressedBands[b].delete(tKey);
      }
    }
  }

  if (reportData) {
    reportData.optimizations = reportData.optimizations || {};
    reportData.optimizations.deadDeclsPruned = prunedCount;
  }
}
