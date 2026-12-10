// OHC Compiler - Post-Cascade Resolution, Host-Default Elision, Custom Props, SVG Box & Band Compression

const SAFE_BOILERPLATE_INHERITED = new Set([
  'font-variant-ligatures', 'font-variant-caps', 'font-variant-numeric',
  'font-variant-east-asian', 'font-variant-alternates', 'font-variant-position',
  'font-variant-emoji', 'font-optical-sizing', 'font-size-adjust',
  'font-kerning', 'font-feature-settings', 'font-variation-settings',
  'font-language-override'
]);

const ROOT_BOILERPLATE_INITIAL_PROPS = new Set([
  'font-style', 'font-stretch', 'font-weight', 'font-variant-ligatures',
  'font-variant-caps', 'font-variant-numeric', 'font-variant-east-asian',
  'font-variant-alternates', 'font-variant-position', 'font-variant-emoji',
  'font-optical-sizing', 'font-size-adjust', 'font-kerning',
  'font-feature-settings', 'font-variation-settings', 'font-language-override',
  'font-palette', 'font-synthesis-weight', 'font-synthesis-style', 'font-synthesis-small-caps'
]);

const BORDER_SIDES = ['top', 'right', 'bottom', 'left'];

const ROOT_DROP_PROPS = new Set([
  'margin-top', 'margin-right', 'margin-bottom', 'margin-left'
]);

function finalizeRecord(rec, bands) {
  const bandMaps = [];
  for (let b = 0; b < bands.length; b++) {
    const tMap = new Map();
    for (const [tKey, w] of rec.bandTargets[b].entries()) {
      const fin = finalizeWinnerMap(w);
      if (fin.size > 0) tMap.set(tKey, fin);
    }
    bandMaps.push(tMap);
  }
  const verbatimMaps = new Map();
  for (const [mKey, tMap] of rec.verbatimTargets.entries()) {
    const outT = new Map();
    for (const [tKey, w] of tMap.entries()) {
      const fin = finalizeWinnerMap(w);
      if (fin.size > 0) outT.set(tKey, fin);
    }
    if (outT.size > 0) verbatimMaps.set(mKey, outT);
  }
  const byMedia = new Map();
  if (rec.byMedia) {
    for (const [mKey, tMap] of rec.byMedia.entries()) {
      const outT = new Map();
      for (const [tKey, w] of tMap.entries()) {
        const fin = finalizeWinnerMap(w);
        if (fin.size > 0) outT.set(tKey, fin);
      }
      if (outT.size > 0) byMedia.set(mKey, outT);
    }
  }
  const tag = rec.el ? (SAFE_DOM.tagName(rec.el).toLowerCase() || 'div') : 'div';
  let hostVariant = null;
  if (tag === 'input' && rec.el) {
    hostVariant = (SAFE_DOM.getAttr(rec.el, 'type') || 'text').toLowerCase();
  } else if (tag === 'a' && rec.el) {
    hostVariant = SAFE_DOM.hasAttr(rec.el, 'href') ? 'href' : 'nohref';
  }
  return {
    el: rec.el,
    docOrder: rec.docOrder,
    isSvgDescendant: rec.isSvgDescendant,
    owningSvg: rec.owningSvg,
    isRoot: false,
    isRtl: false,
    tag,
    inputType: hostVariant,
    bandMaps,
    verbatimMaps,
    byMedia,
    leftoverOrdered: [],
    ctxMeta: rec.ctxMeta,
    // Populated after band compression:
    compressedBands: null, // array of Map<targetKey, Map<prop, {value, important, isVarShorthand, afterShorthand}>>
    compressedLeftover: null // Array<{ targetKey, mediaKey, prop, value, important, isVarShorthand, afterShorthand }>
  };
}

function isZeroCssLength(val) {
  if (!val) return true;
  const t = val.trim().toLowerCase();
  return t === '0' || t === '0px' || t === '0em' || t === '0rem' || t === '0%' || t === 'initial' || t === 'none';
}

function addCssLengths(a, b) {
  if (!a || isZeroCssLength(a)) return b || '0px';
  if (!b || isZeroCssLength(b)) return a;
  const ma = /^(-?(?:\d+(?:\.\d+)?|\.\d+))(px|rem|em|%|vw|vh)$/i.exec(a.trim());
  const mb = /^(-?(?:\d+(?:\.\d+)?|\.\d+))(px|rem|em|%|vw|vh)$/i.exec(b.trim());
  if (ma && mb && ma[2].toLowerCase() === mb[2].toLowerCase()) {
    const sum = parseFloat((parseFloat(ma[1]) + parseFloat(mb[1])).toFixed(4));
    return sum + ma[2].toLowerCase();
  }
  return 'calc(' + a.trim() + ' + ' + b.trim() + ')';
}

function mergeHtmlAndBodyToRoot(htmlFin, bodyFin, bands, rootSentinel, hostDefaults, options, reportData) {
  const rootFin = {
    el: rootSentinel,
    docOrder: -1,
    isSvgDescendant: false,
    owningSvg: null,
    isRoot: true,
    tag: 'div',
    inputType: null,
    bandMaps: [],
    verbatimMaps: new Map(),
    byMedia: new Map(),
    leftoverOrdered: [],
    ctxMeta: new Map(),
    compressedBands: null,
    compressedLeftover: null
  };

  const bodyMarginDelta = hostDefaults && hostDefaults.getBodyMarginDelta ? hostDefaults.getBodyMarginDelta() : null;
  let preservedBodyMarginAsPadding = false;
  let preservedBodyMarginAsMargin = false;
  const addedTopBottomMarginByBand = bands.map(() => ({ top: null, bottom: null }));

  // Check if html or body defines a visible non-white background in any band
  function mapHasVisibleBg(m) {
    if (!m) return false;
    if (m.has('background')) return true;
    const bgi = m.get('background-image');
    if (bgi && bgi.value !== 'none' && bgi.value !== 'initial') return true;
    const bgc = m.get('background-color');
    if (bgc) {
      const bgv = bgc.value.replace(/\s+/g, '').toLowerCase();
      if (bgv && bgv !== 'transparent' && bgv !== 'rgba(0,0,0,0)' && bgv !== 'initial' &&
          bgv !== '#fff' && bgv !== '#ffffff' && bgv !== 'white' && bgv !== 'rgb(255,255,255)') {
        return true;
      }
    }
    return false;
  }

  function mapHasNonZeroPadOrBorder(m) {
    if (!m) return false;
    if (m.has('padding') || m.has('border')) return true;
    for (let s = 0; s < BORDER_SIDES.length; s++) {
      const side = BORDER_SIDES[s];
      const pe = m.get('padding-' + side);
      if (pe && !isZeroCssLength(pe.value)) return true;
      const bw = m.get('border-' + side + '-width');
      if (bw && !isZeroCssLength(bw.value)) return true;
      if (m.has('border-' + side)) return true;
    }
    return false;
  }

  function rootNeedsPaddingForBodyMargin() {
    for (let b = 0; b < bands.length; b++) {
      const hSelf = htmlFin.bandMaps[b] ? htmlFin.bandMaps[b].get('self') : null;
      const bSelf = bodyFin.bandMaps[b] ? bodyFin.bandMaps[b].get('self') : null;
      if (mapHasVisibleBg(hSelf) || mapHasVisibleBg(bSelf) || mapHasNonZeroPadOrBorder(bSelf)) {
        return true;
      }
    }
    return false;
  }

  const usePaddingForBodyMargin = rootNeedsPaddingForBodyMargin();
  const skipCollapsedTopMargin = Boolean(usePaddingForBodyMargin && options && options.sourceBodyTopCollapsed && !mapHasVisibleBg(htmlFin.bandMaps[0] && htmlFin.bandMaps[0].get('self')) && !mapHasVisibleBg(bodyFin.bandMaps[0] && bodyFin.bandMaps[0].get('self')));

  function applyBodyMarginsToRoot(bProps, out, includeUaDelta, bandIdx) {
    const hasMarginSh = bProps && isCoveredByVarShorthand(bProps, 'margin-top');
    for (let s = 0; s < BORDER_SIDES.length; s++) {
      const side = BORDER_SIDES[s];
      const mProp = 'margin-' + side;
      const pProp = 'padding-' + side;
      const bEntry = bProps ? bProps.get(mProp) : null;
      let marginToAdd = null;
      let important = false;
      let prio = [-1, 0, 0, 0, 0, 0, 0];

      if (bEntry) {
        const mv = (bEntry.value || '').trim();
        if (mv.toLowerCase() === 'auto') {
          // Keep margin: auto on root wrapper (e.g. centered max-width body); padding cannot be auto
          out.set(mProp, { ...bEntry, fromHtml: false });
          continue;
        }
        if (!isZeroCssLength(mv) && mv !== 'inherit' && mv !== 'unset') {
          marginToAdd = mv;
          important = Boolean(bEntry.important);
          prio = bEntry.prio || prio;
        }
      } else if (includeUaDelta && !hasMarginSh && bodyMarginDelta && bodyMarginDelta[side]) {
        const d = bodyMarginDelta[side];
        if (!isZeroCssLength(d.uaVal) && isZeroCssLength(d.hostVal)) {
          marginToAdd = d.uaVal;
        }
      }

      if (!marginToAdd) continue;

      if (!usePaddingForBodyMargin) {
        // M5: Keep as real margin on root wrapper when root has no visible bg/border/padding so
        // child margin collapse works naturally across all breakpoints (incl. media queries) AND
        // min-height: 100vh is never shrunk by border-box!
        out.set(mProp, {
          value: marginToAdd,
          important,
          prio,
          fromHtml: false
        });
        preservedBodyMarginAsMargin = true;
        continue;
      }

      if (side === 'top' && skipCollapsedTopMargin) {
        // First in-flow child's larger margin-top already collapsed with body's margin-top in source
        continue;
      }

      const existingPad = out.get(pProp);
      const combined = existingPad && existingPad.value
        ? addCssLengths(existingPad.value, marginToAdd)
        : marginToAdd;
      out.set(pProp, {
        value: combined,
        important: important || Boolean(existingPad && existingPad.important),
        prio: existingPad && existingPad.prio ? existingPad.prio : prio,
        fromHtml: false
      });
      preservedBodyMarginAsPadding = true;
      if (bandIdx !== null && bandIdx !== undefined && (side === 'top' || side === 'bottom')) {
        addedTopBottomMarginByBand[bandIdx][side] = marginToAdd;
      }
    }
  }

  for (let b = 0; b < bands.length; b++) {
    const mergedT = new Map();
    const allTargets = new Set(['self']);
    for (const k of htmlFin.bandMaps[b].keys()) allTargets.add(k);
    for (const k of bodyFin.bandMaps[b].keys()) allTargets.add(k);

    for (const tKey of allTargets) {
      const hProps = htmlFin.bandMaps[b].get(tKey);
      const bProps = bodyFin.bandMaps[b].get(tKey);
      const out = new Map();
      if (hProps) {
        for (const [p, entry] of hProps.entries()) {
          if (tKey === 'self' && ROOT_DROP_PROPS.has(p)) continue;
          if (tKey === 'self' && (p === 'width' || p === 'height') && entry.value === '100%') continue;
          out.set(p, { ...entry, fromHtml: true });
        }
      }
      if (bProps) {
        for (const [p, entry] of bProps.entries()) {
          if (tKey === 'self' && ROOT_DROP_PROPS.has(p)) {
            continue;
          }
          // `body { prop: inherit }` (e.g. Tailwind preflight `body { line-height: inherit }`) inherits from `html`, NOT from Oxygen's host `<html>`!
          if (entry.value === 'inherit' || (entry.value === 'unset' && isInheritedProp(p))) {
            continue;
          }
          // Body wins over html for the same property
          out.set(p, { ...entry, fromHtml: false });
        }
      }
      if (tKey === 'self') {
        applyBodyMarginsToRoot(bProps, out, true, b);
      }
      if (out.size > 0) mergedT.set(tKey, out);
    }
    rootFin.bandMaps.push(mergedT);
  }

  function mergeMediaMapPair(hSource, bSource, dest) {
    const allMedia = new Set();
    for (const k of hSource.keys()) allMedia.add(k);
    for (const k of bSource.keys()) allMedia.add(k);
    for (const mKey of allMedia) {
      const hM = hSource.get(mKey);
      const bM = bSource.get(mKey);
      const outT = new Map();
      const tKeys = new Set();
      if (hM) for (const k of hM.keys()) tKeys.add(k);
      if (bM) for (const k of bM.keys()) tKeys.add(k);
      for (const tKey of tKeys) {
        const out = new Map();
        if (hM && hM.has(tKey)) {
          for (const [p, e] of hM.get(tKey).entries()) {
            if (tKey === 'self' && ROOT_DROP_PROPS.has(p)) continue;
            if (tKey === 'self' && (p === 'width' || p === 'height') && e.value === '100%') continue;
            out.set(p, { ...e, fromHtml: true });
          }
        }
        const bProps = bM && bM.has(tKey) ? bM.get(tKey) : null;
        if (bProps) {
          for (const [p, e] of bProps.entries()) {
            if (tKey === 'self' && ROOT_DROP_PROPS.has(p)) {
              continue;
            }
            if (e.value === 'inherit' || (e.value === 'unset' && isInheritedProp(p))) {
              continue;
            }
            out.set(p, { ...e, fromHtml: false });
          }
          if (tKey === 'self') {
            applyBodyMarginsToRoot(bProps, out, false, null);
          }
        }
        if (out.size > 0) outT.set(tKey, out);
      }
      if (outT.size > 0) dest.set(mKey, outT);
    }
  }

  mergeMediaMapPair(htmlFin.verbatimMaps, bodyFin.verbatimMaps, rootFin.verbatimMaps);
  mergeMediaMapPair(htmlFin.byMedia, bodyFin.byMedia, rootFin.byMedia);

  if (preservedBodyMarginAsPadding && reportData) {
    reportData.bodyMarginPreservedAsPadding = true;
  }
  if (preservedBodyMarginAsMargin && reportData) {
    reportData.bodyMarginPreservedAsMargin = true;
  }

  // If root has a visible non-white background in B0 and no min-height, add min-height: 100vh so viewport canvas matches body
  const baseSelf = rootFin.bandMaps[0].get('self');
  if (baseSelf) {
    const bgc = baseSelf.get('background-color');
    const bgi = baseSelf.get('background-image');
    const bgSh = baseSelf.get('background');
    const bgv = bgc ? bgc.value.replace(/\s+/g, '').toLowerCase() : '';
    const isWhiteOrTransparent = !bgc || bgv === 'transparent' || bgv === 'rgba(0,0,0,0)' || bgv === 'initial' || bgv === '#fff' || bgv === '#ffffff' || bgv === 'white' || bgv === 'rgb(255,255,255)';
    const hasBg = Boolean(
      !isWhiteOrTransparent ||
      (bgi && bgi.value !== 'none' && bgi.value !== 'initial') ||
      bgSh
    );
    if (hasBg && !baseSelf.has('min-height')) {
      for (let b = 0; b < bands.length; b++) {
        let sMap = rootFin.bandMaps[b].get('self');
        if (!sMap) {
          sMap = new Map();
          rootFin.bandMaps[b].set('self', sMap);
        }
        if (!sMap.has('min-height')) {
          sMap.set('min-height', { value: '100vh', important: false, prio: [-1, 0, 0, 0, 0, 0, 0] });
        }
      }
    }
  }

  // M5: When body margin was converted into root padding and the host reset uses border-box,
  // padding would shrink `min-height: 100vh` / `height` layouts. Emit `box-sizing: content-box`
  // on root (when safe: no explicit width and no authored body padding+border-box), or compensate min-height via calc().
  if (preservedBodyMarginAsPadding && hostDefaults && hostDefaults.getHostComputed('div', null, 'box-sizing') === 'border-box') {
    for (let b = 0; b < bands.length; b++) {
      const sMap = rootFin.bandMaps[b].get('self');
      if (!sMap) continue;
      const added = addedTopBottomMarginByBand[b];
      if (!added || (!added.top && !added.bottom)) continue;
      const hasVerticalSizing = sMap.has('min-height') || sMap.has('height');
      if (!hasVerticalSizing) continue;
      const bOrigSelf = bodyFin.bandMaps[b] ? bodyFin.bandMaps[b].get('self') : null;
      const bodyHadExplicitPad = mapHasNonZeroPadOrBorder(bOrigSelf);
      const bodyAuthoredBorderBox = Boolean(
        (bOrigSelf && bOrigSelf.get('box-sizing') && bOrigSelf.get('box-sizing').value === 'border-box') ||
        (htmlFin.bandMaps[b] && htmlFin.bandMaps[b].get('self') && htmlFin.bandMaps[b].get('self').get('box-sizing') && htmlFin.bandMaps[b].get('self').get('box-sizing').value === 'border-box')
      );
      const rootHasExplicitWidth = sMap.has('width') && sMap.get('width').value !== 'auto';
      if (!rootHasExplicitWidth && !(bodyHadExplicitPad && bodyAuthoredBorderBox)) {
        sMap.set('box-sizing', { value: 'content-box', important: false, prio: [-1, 0, 0, 0, 0, 0, 0], isUaSeed: true });
      } else {
        const extraV = added.top && added.bottom
          ? addCssLengths(added.top, added.bottom)
          : (added.top || added.bottom);
        for (const hProp of ['min-height', 'height']) {
          const he = sMap.get(hProp);
          if (he && he.value && he.value !== 'auto' && he.value !== 'none' && he.value !== 'initial') {
            sMap.set(hProp, { ...he, value: addCssLengths(he.value, extraV) });
          }
        }
      }
    }
  }

  return rootFin;
}

function isCoveredByVarShorthand(sMap, prop) {
  if (!sMap) return false;
  for (const [, v] of sMap.entries()) {
    if (v.isVarShorthand && v.covered && v.covered.indexOf(prop) !== -1) {
      return true;
    }
  }
  return false;
}

function seedUaVsHostDeltas(fin, bands, hostDefaults) {
  if (fin.isRoot || fin.isSvgDescendant) return;
  if (fin.tag === 'svg') {
    // L5: When an inline <svg> has border or padding and host reset applies border-box,
    // preserve UA content-box sizing so width/height attributes are not shrunk by borders.
    const hostBs = hostDefaults.getHostComputed('svg', null, 'box-sizing');
    const uaBs = hostDefaults.getUaComputed('svg', null, 'box-sizing');
    if (hostBs && uaBs && hostBs !== uaBs) {
      let hasSvgPadOrBorder = false;
      for (let b = 0; b < bands.length && !hasSvgPadOrBorder; b++) {
        const sm = fin.bandMaps[b].get('self');
        if (!sm) continue;
        if (
          sm.has('padding-top') || sm.has('padding-right') || sm.has('padding-bottom') || sm.has('padding-left') || sm.has('padding') ||
          sm.has('padding-inline') || sm.has('padding-inline-start') || sm.has('padding-inline-end') ||
          sm.has('padding-block') || sm.has('padding-block-start') || sm.has('padding-block-end') ||
          sm.has('border-top-width') || sm.has('border-right-width') || sm.has('border-bottom-width') || sm.has('border-left-width') ||
          sm.has('border') || sm.has('border-top') || sm.has('border-right') || sm.has('border-bottom') || sm.has('border-left') ||
          sm.has('border-inline') || sm.has('border-inline-start') || sm.has('border-inline-end') ||
          sm.has('border-inline-width') || sm.has('border-inline-start-width') || sm.has('border-inline-end-width') ||
          sm.has('border-block') || sm.has('border-block-start') || sm.has('border-block-end') ||
          sm.has('border-block-width') || sm.has('border-block-start-width') || sm.has('border-block-end-width')
        ) {
          hasSvgPadOrBorder = true;
        }
      }
      if (hasSvgPadOrBorder) {
        for (let b = 0; b < bands.length; b++) {
          let sm = fin.bandMaps[b].get('self');
          if (sm && sm.has('box-sizing')) continue;
          if (!sm) { sm = new Map(); fin.bandMaps[b].set('self', sm); }
          sm.set('box-sizing', { value: uaBs, important: false, prio: [-1, 0, 0, 0, 0, 0, 0], isUaSeed: true });
        }
      }
    }
    return;
  }
  const diffs = hostDefaults.getHostVsUaDiffs(fin.tag, fin.inputType);
  if (!diffs || diffs.size === 0) return;

  const uaHasPadOrBorder =
    hostDefaults.getUaComputed(fin.tag, fin.inputType, 'padding-top') !== '0px' ||
    hostDefaults.getUaComputed(fin.tag, fin.inputType, 'padding-right') !== '0px' ||
    hostDefaults.getUaComputed(fin.tag, fin.inputType, 'padding-bottom') !== '0px' ||
    hostDefaults.getUaComputed(fin.tag, fin.inputType, 'padding-left') !== '0px' ||
    hostDefaults.getUaComputed(fin.tag, fin.inputType, 'border-top-width') !== '0px' ||
    hostDefaults.getUaComputed(fin.tag, fin.inputType, 'border-left-width') !== '0px';

  function mapHasPadOrBorder(pMap) {
    if (!pMap) return false;
    return (
      pMap.has('padding-top') || pMap.has('padding-right') ||
      pMap.has('padding-bottom') || pMap.has('padding-left') ||
      pMap.has('padding-inline') || pMap.has('padding-inline-start') || pMap.has('padding-inline-end') ||
      pMap.has('padding-block') || pMap.has('padding-block-start') || pMap.has('padding-block-end') ||
      pMap.has('border-top-width') || pMap.has('border-right-width') ||
      pMap.has('border-bottom-width') || pMap.has('border-left-width') ||
      pMap.has('padding') || pMap.has('border') ||
      pMap.has('border-top') || pMap.has('border-right') ||
      pMap.has('border-bottom') || pMap.has('border-left') ||
      pMap.has('border-inline') || pMap.has('border-inline-start') || pMap.has('border-inline-end') ||
      pMap.has('border-inline-width') || pMap.has('border-inline-start-width') || pMap.has('border-inline-end-width') ||
      pMap.has('border-block') || pMap.has('border-block-start') || pMap.has('border-block-end') ||
      pMap.has('border-block-width') || pMap.has('border-block-start-width') || pMap.has('border-block-end-width')
    );
  }

  let hasPadOrBorder = uaHasPadOrBorder;
  if (!hasPadOrBorder) {
    for (let b = 0; b < bands.length && !hasPadOrBorder; b++) {
      if (mapHasPadOrBorder(fin.bandMaps[b].get('self'))) hasPadOrBorder = true;
    }
  }
  if (!hasPadOrBorder && fin.byMedia) {
    for (const tMap of fin.byMedia.values()) {
      if (mapHasPadOrBorder(tMap.get('self'))) { hasPadOrBorder = true; break; }
    }
  }

  const isRtlList = fin.isRtl && (fin.tag === 'ul' || fin.tag === 'ol' || fin.tag === 'menu' || fin.tag === 'dir');
  const isRtlDd = fin.isRtl && fin.tag === 'dd';

  for (const [prop, diff] of diffs.entries()) {
    if (prop === 'box-sizing' && !hasPadOrBorder) continue;
    // Skip cursor seeding on elements when host differs only on cursor
    if (prop === 'cursor') continue;

    // H2: Browser UA stylesheets define ul/ol/menu/dir indentation as `padding-inline-start: 40px`
    // and dd indentation as `margin-inline-start: 40px`. Our LTR probe observes them on `-left`;
    // under RTL flip the seeded physical side to `-right` unless the author set logical/physical already.
    let emitProp = prop;
    let logicalCoveringProps = null;
    if (isRtlList && prop === 'padding-left') {
      emitProp = 'padding-right';
      logicalCoveringProps = ['padding-inline-start', 'padding-inline', 'padding'];
    } else if (isRtlDd && prop === 'margin-left') {
      emitProp = 'margin-right';
      logicalCoveringProps = ['margin-inline-start', 'margin-inline', 'margin'];
    }

    for (let b = 0; b < bands.length; b++) {
      let sMap = fin.bandMaps[b].get('self');
      if (sMap && (sMap.has(emitProp) || isCoveredByVarShorthand(sMap, emitProp))) continue;
      if (sMap && logicalCoveringProps && logicalCoveringProps.some(lp => sMap.has(lp))) continue;
      if (!sMap) {
        sMap = new Map();
        fin.bandMaps[b].set('self', sMap);
      }
      sMap.set(emitProp, {
        value: diff.uaVal,
        important: false,
        prio: [-1, 0, 0, 0, 0, 0, 0],
        isUaSeed: true
      });
    }
  }
}

function pruneUselessPseudoElements(fin, bands) {
  const peTargets = new Set();
  for (let b = 0; b < bands.length; b++) {
    for (const tKey of fin.bandMaps[b].keys()) {
      if (tKey.endsWith('::before') || tKey.endsWith('::after')) peTargets.add(tKey);
    }
  }
  for (const tMap of fin.verbatimMaps.values()) {
    for (const tKey of tMap.keys()) {
      if (tKey.endsWith('::before') || tKey.endsWith('::after')) peTargets.add(tKey);
    }
  }

  for (const tKey of peTargets) {
    let hasContent = false;
    for (let b = 0; b < bands.length; b++) {
      const pMap = fin.bandMaps[b].get(tKey);
      if (pMap && pMap.has('content')) {
        const cv = pMap.get('content').value;
        if (cv && cv !== 'none' && cv !== 'normal') { hasContent = true; break; }
      }
    }
    if (!hasContent) {
      for (const tMap of fin.verbatimMaps.values()) {
        const pMap = tMap.get(tKey);
        if (pMap && pMap.has('content')) {
          const cv = pMap.get('content').value;
          if (cv && cv !== 'none' && cv !== 'normal') { hasContent = true; break; }
        }
      }
    }
    if (!hasContent) {
      for (let b = 0; b < bands.length; b++) fin.bandMaps[b].delete(tKey);
      for (const tMap of fin.verbatimMaps.values()) tMap.delete(tKey);
      for (const tMap of fin.byMedia.values()) tMap.delete(tKey);
    }
  }
}

function filterOutrankedStates(fin, bands) {
  // Step 5: drop self:state / ctx declarations strictly outranked by self winner in same band
  for (let b = 0; b < bands.length; b++) {
    const selfMap = fin.bandMaps[b].get('self');
    if (!selfMap) continue;
    for (const [tKey, tMap] of fin.bandMaps[b].entries()) {
      if (tKey === 'self' || tKey.indexOf('::') !== -1) continue;
      for (const [prop, entry] of Array.from(tMap.entries())) {
        const selfEntry = selfMap.get(prop);
        if (selfEntry && !selfEntry.isUaSeed && comparePriority(selfEntry.prio, entry.prio) > 0) {
          tMap.delete(prop);
        }
      }
      if (tMap.size === 0) fin.bandMaps[b].delete(tKey);
    }
  }
}

function pruneZeroWidthBorders(fin, bands, hostDefaults) {
  if (fin.isSvgDescendant) return;
  for (let s = 0; s < BORDER_SIDES.length; s++) {
    const side = BORDER_SIDES[s];
    const wProp = 'border-' + side + '-width';
    const sProp = 'border-' + side + '-style';
    const cProp = 'border-' + side + '-color';

    const hostW = hostDefaults.getHostComputed(fin.tag, fin.inputType, wProp);
    if (hostW !== '0px') continue;

    let hasNonZeroWidth = false;
    function checkMap(pMap) {
      if (!pMap) return;
      if (pMap.has('border') || pMap.has('border-' + side) || pMap.has('border-width')) {
        hasNonZeroWidth = true;
        return;
      }
      const sEntry = pMap.get(sProp);
      if (sEntry && (sEntry.value === 'none' || sEntry.value === 'hidden')) {
        return;
      }
      const wEntry = pMap.get(wProp);
      if (wEntry && wEntry.value !== '0px' && wEntry.value !== '0' && wEntry.value !== 'initial') {
        hasNonZeroWidth = true;
      }
    }

    for (let b = 0; b < bands.length; b++) {
      for (const pMap of fin.bandMaps[b].values()) {
        checkMap(pMap);
        if (hasNonZeroWidth) break;
      }
      if (hasNonZeroWidth) break;
    }
    if (!hasNonZeroWidth && fin.leftoverOrdered && fin.leftoverOrdered.length > 0) {
      for (let k = 0; k < fin.leftoverOrdered.length; k++) {
        const it = fin.leftoverOrdered[k];
        if (it.prop === 'border' || it.prop === 'border-' + side || it.prop === 'border-width') {
          hasNonZeroWidth = true;
          break;
        }
        if (it.prop === wProp && it.value !== '0px' && it.value !== '0' && it.value !== 'initial') {
          hasNonZeroWidth = true;
          break;
        }
      }
    }

    if (!hasNonZeroWidth) {
      for (let b = 0; b < bands.length; b++) {
        const selfMap = fin.bandMaps[b].get('self');
        if (selfMap) {
          selfMap.delete(wProp);
          selfMap.delete(sProp);
          selfMap.delete(cProp);
        }
      }
    }
  }
}

function normalizeChromiumInitialNoise(fin, bands) {
  // M2 + L7: Normalize Chromium shorthand expansion `list-style-image: initial` / `list-style-position: initial`
  // to standard keywords (`none` / `outside`) so Firefox/Chromium match and Pass (b) elides redundant inherited values.
  for (let b = 0; b < bands.length; b++) {
    for (const pMap of fin.bandMaps[b].values()) {
      const lsi = pMap.get('list-style-image');
      if (lsi && lsi.value === 'initial') lsi.value = 'none';
      const lsp = pMap.get('list-style-position');
      if (lsp && lsp.value === 'initial') lsp.value = 'outside';
    }
  }
}

function elideHostDefaults(fin, bands, hostDefaults) {
  if (fin.isSvgDescendant) return;
  normalizeChromiumInitialNoise(fin, bands);

  if (fin.isRoot) {
    // L7: Elide boilerplate `font-*` initial longhands expanded from `font:` shorthand on root
    for (const prop of ROOT_BOILERPLATE_INITIAL_PROPS) {
      let allDefault = true;
      for (let b = 0; b < bands.length; b++) {
        const sm = fin.bandMaps[b].get('self');
        const e = sm ? sm.get(prop) : null;
        if (!e) continue;
        if (prop === 'font-style' || prop === 'font-stretch' || prop === 'font-weight') {
          if (e.value !== 'initial') { allDefault = false; break; }
        } else if (e.value !== 'initial' && e.value !== 'normal' && e.value !== 'auto' && e.value !== 'none') {
          allDefault = false;
          break;
        }
      }
      if (allDefault) {
        for (let b = 0; b < bands.length; b++) {
          const sm = fin.bandMaps[b].get('self');
          if (sm) sm.delete(prop);
        }
      }
    }
    return;
  }

  const allSelfProps = new Set();
  for (let b = 0; b < bands.length; b++) {
    const sm = fin.bandMaps[b].get('self');
    if (sm) for (const p of sm.keys()) allSelfProps.add(p);
  }

  for (const prop of allSelfProps) {
    if (prop.startsWith('--')) continue;
    // Never elide width/height/display on <svg> root (wrapper rules depend on them)
    if (fin.tag === 'svg' && (prop === 'width' || prop === 'height' || prop === 'display')) continue;

    if (SAFE_BOILERPLATE_INHERITED.has(prop)) {
      let allDefault = true;
      for (let b = 0; b < bands.length; b++) {
        const sm = fin.bandMaps[b].get('self');
        const e = sm ? sm.get(prop) : null;
        if (e && e.value !== 'initial' && e.value !== 'normal' && e.value !== 'auto' && e.value !== 'none') {
          allDefault = false;
          break;
        }
      }
      if (allDefault) {
        for (let b = 0; b < bands.length; b++) {
          const sm = fin.bandMaps[b].get('self');
          if (sm) sm.delete(prop);
        }
      }
      continue;
    }

    if (isInheritedProp(prop)) continue;

    // Non-inherited property: if all bands match host default (or absent), elide!
    let allMatchHost = true;
    for (let b = 0; b < bands.length; b++) {
      const sm = fin.bandMaps[b].get('self');
      const e = sm ? sm.get(prop) : null;
      if (!e) continue;
      if (e.isVarShorthand || !hostDefaults.matchesHostDefault(fin.tag, fin.inputType, prop, e.value)) {
        allMatchHost = false;
        break;
      }
    }
    if (allMatchHost) {
      for (let b = 0; b < bands.length; b++) {
        const sm = fin.bandMaps[b].get('self');
        if (sm) sm.delete(prop);
      }
    }
  }

  // Oxygen 6.2 border-mapper guard: Oxygen silently drops border-{side}-style and border-{side}-color
  // unless border-{side}-width AND border-{side}-style are also present in the same rule.
  // Ensure any side that still emits border-{side}-style or border-{side}-color also carries width & style.
  for (let s = 0; s < BORDER_SIDES.length; s++) {
    const side = BORDER_SIDES[s];
    const wProp = 'border-' + side + '-width';
    const sProp = 'border-' + side + '-style';
    const cProp = 'border-' + side + '-color';
    for (let b = 0; b < bands.length; b++) {
      const sm = fin.bandMaps[b].get('self');
      if (!sm) continue;
      if (sm.has('border') || sm.has('border-' + side)) continue;
      const hasS = sm.has(sProp);
      const hasC = sm.has(cProp);
      if (!hasS && !hasC) continue;
      const hostW = hostDefaults.getHostComputed(fin.tag, fin.inputType, wProp);
      const hostS = hostDefaults.getHostComputed(fin.tag, fin.inputType, sProp);
      if (!sm.has(wProp)) {
        if (hostW && hostW !== '0px') {
          sm.set(wProp, { value: hostW, important: false, prio: [-1, 0, 0, 0, 0, 0, 0], isUaSeed: true });
        }
      }
      if (!sm.has(sProp)) {
        if (hostS && hostS !== 'none' && hostS !== 'hidden') {
          sm.set(sProp, { value: hostS, important: false, prio: [-1, 0, 0, 0, 0, 0, 0], isUaSeed: true });
        }
      }
    }
  }
}

function normalizeSvgAttrLength(raw) {
  if (!raw) return null;
  const s = String(raw).trim();
  if (!s) return null;
  if (/^\d+(?:\.\d+)?$/.test(s)) return s + 'px';
  return s;
}

function finalizeSvgBoxSizing(fin, bands, svgBoxes) {
  if (fin.tag !== 'svg' || fin.isSvgDescendant) return;
  const box = svgBoxes.get(fin.el);
  const attrW = normalizeSvgAttrLength(SAFE_DOM.getAttr(fin.el, 'width'));
  const attrH = normalizeSvgAttrLength(SAFE_DOM.getAttr(fin.el, 'height'));
  const fallbackW = attrW || (box && box.width > 0 ? (Math.round(box.width * 100) / 100) + 'px' : null);
  const fallbackH = attrH || (box && box.height > 0 ? (Math.round(box.height * 100) / 100) + 'px' : null);

  for (let b = 0; b < bands.length; b++) {
    let sm = fin.bandMaps[b].get('self');
    if (!sm) {
      sm = new Map();
      fin.bandMaps[b].set('self', sm);
    }
    if (!sm.has('width') && fallbackW) {
      sm.set('width', { value: fallbackW, important: false, prio: [-1, 0, 0, 0, 0, 0, 0] });
    }
    if (!sm.has('height') && fallbackH) {
      sm.set('height', { value: fallbackH, important: false, prio: [-1, 0, 0, 0, 0, 0, 0] });
    }
    // Wrapper <div class="GEN ohc-svg"> defaults to display:inline-flex.
    // A <div> with display:inline ignores width/height, so map inline -> inline-flex!
    const curDisp = sm.get('display');
    if (curDisp && curDisp.value === 'inline') {
      sm.set('display', { value: 'inline-flex', important: curDisp.important, prio: curDisp.prio });
    } else if (!curDisp && box && box.display && box.display !== 'inline' && box.display !== 'inline-flex') {
      sm.set('display', { value: box.display, important: false, prio: [-1, 0, 0, 0, 0, 0, 0] });
    }
  }
}

function pruneAndHoistCustomProps(rootFin, allFins, bands, keyframes, propertyRules) {
  // 1. Collect all var(--x) references transitively
  const referenced = new Set();
  const varDefDeps = new Map(); // --x -> Set<--y>

  function scanEntry(prop, value) {
    if (prop.startsWith('--')) {
      if (value && value.indexOf('var(') !== -1) {
        let deps = varDefDeps.get(prop);
        if (!deps) { deps = new Set(); varDefDeps.set(prop, deps); }
        extractVarRefs(value, deps);
      }
    } else {
      extractVarRefs(value, referenced);
    }
  }

  function scanDecls(pMap) {
    if (!pMap) return;
    for (const [prop, entry] of pMap.entries()) {
      scanEntry(prop, entry.value);
    }
  }

  const allWithRoot = [rootFin].concat(allFins);
  for (let i = 0; i < allWithRoot.length; i++) {
    const fin = allWithRoot[i];
    for (let b = 0; b < bands.length; b++) {
      for (const pMap of fin.bandMaps[b].values()) scanDecls(pMap);
    }
    for (let k = 0; k < fin.leftoverOrdered.length; k++) {
      scanEntry(fin.leftoverOrdered[k].prop, fin.leftoverOrdered[k].value);
    }
  }
  for (const kf of keyframes.values()) extractVarRefs(kf.cssText, referenced);
  for (let i = 0; i < propertyRules.length; i++) {
    if (propertyRules[i].name) referenced.add(propertyRules[i].name);
    extractVarRefs(propertyRules[i].cssText, referenced);
  }

  // Transitive closure over varDefDeps
  const queue = Array.from(referenced);
  while (queue.length > 0) {
    const v = queue.pop();
    const deps = varDefDeps.get(v);
    if (!deps) continue;
    for (const d of deps) {
      if (!referenced.has(d)) {
        referenced.add(d);
        queue.push(d);
      }
    }
  }

  // 2. Drop all unreferenced custom properties everywhere
  for (let i = 0; i < allWithRoot.length; i++) {
    const fin = allWithRoot[i];
    for (let b = 0; b < bands.length; b++) {
      for (const pMap of fin.bandMaps[b].values()) {
        for (const prop of Array.from(pMap.keys())) {
          if (prop.startsWith('--') && !referenced.has(prop)) {
            pMap.delete(prop);
          }
        }
      }
    }
    if (fin.leftoverOrdered.length > 0) {
      fin.leftoverOrdered = fin.leftoverOrdered.filter(it => !(it.prop.startsWith('--') && !referenced.has(it.prop)));
    }
  }

  // 2b. L7: Subtree-scoped dead custom property pruning (e.g. `.theme-b` vars already substituted into its descendants)
  const docBody = SAFE_DOM.body(document);
  const docEl = SAFE_DOM.docEl(document);
  const finByEl = new Map();
  for (let i = 0; i < allFins.length; i++) finByEl.set(allFins[i].el, allFins[i]);

  const childrenByFin = new Map();
  for (let i = 0; i < allFins.length; i++) {
    const fin = allFins[i];
    let pFin = rootFin;
    let cur = fin.el ? SAFE_DOM.parentEl(fin.el) : null;
    while (cur && cur !== docBody && cur !== docEl) {
      const f = finByEl.get(cur);
      if (f) { pFin = f; break; }
      cur = SAFE_DOM.parentEl(cur);
    }
    let ch = childrenByFin.get(pFin);
    if (!ch) { ch = []; childrenByFin.set(pFin, ch); }
    ch.push(fin);
  }

  const protectedGlobalVars = new Set();
  for (const kf of keyframes.values()) extractVarRefs(kf.cssText, protectedGlobalVars);
  for (let i = 0; i < propertyRules.length; i++) {
    if (propertyRules[i].name) protectedGlobalVars.add(propertyRules[i].name);
    extractVarRefs(propertyRules[i].cssText, protectedGlobalVars);
  }

  const subtreeUsedByFin = new Map();
  for (let i = allFins.length - 1; i >= 0; i--) {
    const fin = allFins[i];
    const used = new Set();
    const localDeps = new Map();
    function collectFinRefs(pMap) {
      if (!pMap) return;
      for (const [p, e] of pMap.entries()) {
        if (p.startsWith('--')) {
          if (e.value && e.value.indexOf('var(') !== -1) {
            let d = localDeps.get(p);
            if (!d) { d = new Set(); localDeps.set(p, d); }
            extractVarRefs(e.value, d);
          }
        } else {
          extractVarRefs(e.value, used);
        }
      }
    }
    for (let b = 0; b < bands.length; b++) {
      for (const pMap of fin.bandMaps[b].values()) collectFinRefs(pMap);
    }
    for (let k = 0; k < fin.leftoverOrdered.length; k++) {
      const it = fin.leftoverOrdered[k];
      if (it.prop.startsWith('--')) {
        if (it.value && it.value.indexOf('var(') !== -1) {
          let d = localDeps.get(it.prop);
          if (!d) { d = new Set(); localDeps.set(it.prop, d); }
          extractVarRefs(it.value, d);
        }
      } else {
        extractVarRefs(it.value, used);
      }
    }
    const kids = childrenByFin.get(fin) || [];
    for (let k = 0; k < kids.length; k++) {
      const kidUsed = subtreeUsedByFin.get(kids[k]);
      if (kidUsed) for (const v of kidUsed) used.add(v);
    }
    // Transitive closure over local/global varDefDeps
    const q = Array.from(used);
    while (q.length > 0) {
      const v = q.pop();
      const ld = localDeps.get(v);
      if (ld) for (const d of ld) { if (!used.has(d)) { used.add(d); q.push(d); } }
      const gd = varDefDeps.get(v);
      if (gd) for (const d of gd) { if (!used.has(d)) { used.add(d); q.push(d); } }
    }
    subtreeUsedByFin.set(fin, used);

    // Drop custom properties defined on this non-root element that nothing in its subtree references
    for (let b = 0; b < bands.length; b++) {
      for (const pMap of fin.bandMaps[b].values()) {
        for (const prop of Array.from(pMap.keys())) {
          if (prop.startsWith('--') && !used.has(prop) && !protectedGlobalVars.has(prop)) {
            pMap.delete(prop);
          }
        }
      }
    }
    if (fin.leftoverOrdered.length > 0) {
      fin.leftoverOrdered = fin.leftoverOrdered.filter(it => !(it.prop.startsWith('--') && !used.has(it.prop) && !protectedGlobalVars.has(it.prop)));
    }
  }

  // 3. Identify root custom-prop defaults (in B0..B4) and prune redundant universal resets on descendants

  // Precompute which elements have non-root values for each referenced custom prop (in ANY band/target/verbatim)
  const rootBaseSelf = rootFin.bandMaps[0].get('self') || new Map();
  const rootVarDefaults = new Map();
  for (const [p, e] of rootBaseSelf.entries()) {
    if (p.startsWith('--')) rootVarDefaults.set(p, e.value);
  }

  // Track which elements override each custom prop to something != root default (or in state/verbatim)
  const overriddenByEl = new Map(); // el -> Set<--prop>
  for (let i = 0; i < allFins.length; i++) {
    const fin = allFins[i];
    let ovSet = null;
    for (let b = 0; b < bands.length; b++) {
      for (const [tKey, pMap] of fin.bandMaps[b].entries()) {
        for (const [p, e] of pMap.entries()) {
          if (!p.startsWith('--')) continue;
          const rootVal = rootVarDefaults.get(p);
          if (tKey !== 'self' || rootVal === undefined || e.value !== rootVal) {
            if (!ovSet) { ovSet = new Set(); overriddenByEl.set(fin.el, ovSet); }
            ovSet.add(p);
          }
        }
      }
    }
    for (let k = 0; k < fin.leftoverOrdered.length; k++) {
      const p = fin.leftoverOrdered[k].prop;
      if (p.startsWith('--')) {
        if (!ovSet) { ovSet = new Set(); overriddenByEl.set(fin.el, ovSet); }
        ovSet.add(p);
      }
    }
  }

  // Also check if root changes a custom prop across bands/verbatim/states
  const rootDynamicVars = new Set();
  for (let b = 1; b < bands.length; b++) {
    const sm = rootFin.bandMaps[b].get('self');
    if (sm) {
      for (const [p, e] of sm.entries()) {
        if (p.startsWith('--') && e.value !== rootVarDefaults.get(p)) rootDynamicVars.add(p);
      }
    }
  }
  for (let k = 0; k < rootFin.leftoverOrdered.length; k++) {
    const p = rootFin.leftoverOrdered[k].prop;
    if (p.startsWith('--')) rootDynamicVars.add(p);
  }

  // For each element, drop `--p: val` from `self` bands if it equals rootVarDefaults.get(p) in all bands
  // AND no ancestor overrides `--p` AND root doesn't dynamically change `--p` differently!
  for (let i = 0; i < allFins.length; i++) {
    const fin = allFins[i];
    const baseSelf = fin.bandMaps[0].get('self');
    if (!baseSelf) continue;

    // Collect custom props overridden by any ancestor
    const ancOverrides = new Set();
    let cur = fin.el ? SAFE_DOM.parentEl(fin.el) : null;
    while (cur && cur !== docBody && cur !== docEl) {
      const ov = overriddenByEl.get(cur);
      if (ov) for (const p of ov) ancOverrides.add(p);
      cur = SAFE_DOM.parentEl(cur);
    }

    for (const [p, e] of Array.from(baseSelf.entries())) {
      if (!p.startsWith('--')) continue;
      if (!rootVarDefaults.has(p)) continue;
      if (rootDynamicVars.has(p)) continue;
      if (ancOverrides.has(p)) continue;
      const rootVal = rootVarDefaults.get(p);
      let allMatchRoot = true;
      for (let b = 0; b < bands.length; b++) {
        const sm = fin.bandMaps[b].get('self');
        const be = sm ? sm.get(p) : null;
        if (!be || be.value !== rootVal) { allMatchRoot = false; break; }
      }
      if (allMatchRoot) {
        for (let b = 0; b < bands.length; b++) {
          const sm = fin.bandMaps[b].get('self');
          if (sm) sm.delete(p);
        }
      }
    }
  }
}

function getConcreteResetValue(fin, prop, hostDefaults) {
  if (isInheritedProp(prop)) return 'inherit';
  if (!fin.isRoot && !fin.isSvgDescendant) {
    if (hostDefaults.hostPropTracksCurrentColor && hostDefaults.hostPropTracksCurrentColor(fin.tag, fin.inputType, prop)) {
      return 'currentcolor';
    }
    const hc = hostDefaults.getHostComputed(fin.tag, fin.inputType, prop);
    if (hc && hc !== '') {
      // Avoid emitting resolved px for width/height/top/left/right/bottom when auto is true initial
      if (prop === 'width' || prop === 'height' || prop === 'top' || prop === 'right' || prop === 'bottom' || prop === 'left') {
        return 'auto';
      }
      if (prop === 'transform' && hc === 'none') return 'none';
      return hc;
    }
  }
  return INITIAL_PROP_VALUES[prop] || 'initial';
}

function compressBandsForFin(fin, bands, hostDefaults, reportData) {
  const allTargets = new Set();
  for (let b = 0; b < bands.length; b++) {
    for (const tKey of fin.bandMaps[b].keys()) allTargets.add(tKey);
  }

  const outBands = bands.map(() => new Map());

  for (const tKey of allTargets) {
    const b0 = fin.bandMaps[0].get(tKey) || new Map();
    const active = new Map();
    if (b0.size > 0) {
      const copy = new Map();
      for (const [p, e] of b0.entries()) {
        copy.set(p, { value: e.value, important: e.important, isVarShorthand: Boolean(e.isVarShorthand), afterShorthand: Boolean(e.afterShorthand) });
        active.set(p, { value: e.value, important: e.important });
      }
      outBands[0].set(tKey, copy);
    }

    for (let b = 1; b < bands.length; b++) {
      const cur = fin.bandMaps[b].get(tKey) || new Map();
      const diff = new Map();

      // Properties present in cur that differ from active
      for (const [p, e] of cur.entries()) {
        const prev = active.get(p);
        if (!prev || prev.value !== e.value || prev.important !== e.important) {
          diff.set(p, { value: e.value, important: e.important, isVarShorthand: Boolean(e.isVarShorthand), afterShorthand: Boolean(e.afterShorthand) });
          active.set(p, { value: e.value, important: e.important });
        }
      }

      // Properties present in active that are ABSENT in cur -> synthesize concrete reset!
      for (const [p, prev] of Array.from(active.entries())) {
        if (!cur.has(p) && !isCoveredByVarShorthand(cur, p)) {
          const resetVal = getConcreteResetValue(fin, p, hostDefaults);
          if (resetVal !== prev.value || prev.important) {
            diff.set(p, { value: resetVal, important: false, isVarShorthand: false, afterShorthand: false });
            active.set(p, { value: resetVal, important: false });
            reportData.synthesizedResets++;
          }
        }
      }

      if (diff.size > 0) {
        outBands[b].set(tKey, diff);
      }
    }
  }

  fin.compressedBands = outBands;

  // Strip internal prio metadata from leftoverOrdered
  fin.compressedLeftover = fin.leftoverOrdered.map(it => ({
    targetKey: it.targetKey,
    mediaKey: it.mediaKey,
    prop: it.prop,
    value: it.value,
    important: Boolean(it.important),
    isVarShorthand: Boolean(it.isVarShorthand),
    afterShorthand: Boolean(it.afterShorthand)
  }));
}

function resolveAllElements(cascadeData, bands, hostDefaults, svgBoxes, keyframes, propertyRules, mediaEvalMap, options, reportData) {
  const htmlFin = finalizeRecord(cascadeData.htmlRec, bands);
  const bodyFin = finalizeRecord(cascadeData.bodyRec, bands);
  const rootFin = mergeHtmlAndBodyToRoot(htmlFin, bodyFin, bands, cascadeData.rootSentinel, hostDefaults, options, reportData);
  const rtlEls = cascadeData.rtlEls || new Set();
  rootFin.isRtl = Boolean(rtlEls.has(cascadeData.htmlRec.el) || rtlEls.has(cascadeData.bodyRec.el));

  // Seed document-level root UA deltas (e.g. font-family, line-height, tab-size) when host reset overrides UA defaults
  const rootUaDiffs = hostDefaults.getRootUaDiffs ? hostDefaults.getRootUaDiffs() : null;
  if (rootUaDiffs && rootUaDiffs.size > 0) {
    for (const [prop, diff] of rootUaDiffs.entries()) {
      for (let b = 0; b < bands.length; b++) {
        let sm = rootFin.bandMaps[b].get('self');
        if (sm && (sm.has(prop) || isCoveredByVarShorthand(sm, prop))) continue;
        if (!sm) { sm = new Map(); rootFin.bandMaps[b].set('self', sm); }
        sm.set(prop, { value: diff.uaVal, important: false, prio: [-1, 0, 0, 0, 0, 0, 0], isUaSeed: true });
      }
    }
  }

  const allFins = [];
  const finByEl = new Map();
  finByEl.set(cascadeData.rootSentinel, rootFin);

  for (let i = 0; i < cascadeData.orderedRecords.length; i++) {
    const fin = finalizeRecord(cascadeData.orderedRecords[i], bands);
    fin.isRtl = rtlEls.has(fin.el);
    allFins.push(fin);
    finByEl.set(fin.el, fin);
  }

  // Rewrite rem units if source html font-size differs from 16px (before verbatim routing & elision)
  rewriteRemUnitsIfNeeded(htmlFin, rootFin, allFins, bands, keyframes, propertyRules, options, reportData);

  // Prune useless ::before/::after, filter outranked states, route inexact/verbatim properties (C2 rule), resolve state conflicts
  pruneUselessPseudoElements(rootFin, bands);
  filterOutrankedStates(rootFin, bands);
  routeInexactPropertiesToLeftover(rootFin, bands, mediaEvalMap);
  resolveStateAndCtxConflicts(rootFin, bands);
  pruneZeroWidthBorders(rootFin, bands, hostDefaults);
  elideHostDefaults(rootFin, bands, hostDefaults);

  for (let i = 0; i < allFins.length; i++) {
    const fin = allFins[i];
    seedUaVsHostDeltas(fin, bands, hostDefaults);
    pruneUselessPseudoElements(fin, bands);
    filterOutrankedStates(fin, bands);
    routeInexactPropertiesToLeftover(fin, bands, mediaEvalMap);
    resolveStateAndCtxConflicts(fin, bands);
    finalizeSvgBoxSizing(fin, bands, svgBoxes);
    pruneZeroWidthBorders(fin, bands, hostDefaults);
    elideHostDefaults(fin, bands, hostDefaults);
  }

  // Convert body/html overflow-x: hidden -> overflow-x: clip on root wrapper to preserve position: sticky/fixed
  convertRootOverflowForSticky(rootFin, allFins, bands, reportData);

  // Prune redundant ::selection on non-root elements when identical to root ::selection
  const rootSelB0 = rootFin.bandMaps[0].get('self::selection');
  const rootSelSig = rootSelB0 ? canonicalStringify(Array.from(rootSelB0.entries()).map(([k, v]) => [k, v.value, v.important])) : null;
  if (rootSelSig) {
    for (let i = 0; i < allFins.length; i++) {
      const fin = allFins[i];
      const elSel = fin.bandMaps[0].get('self::selection');
      if (!elSel) continue;
      let allMatch = true;
      for (let b = 0; b < bands.length; b++) {
        const bm = fin.bandMaps[b].get('self::selection');
        if (!bm) { allMatch = false; break; }
        const sig = canonicalStringify(Array.from(bm.entries()).map(([k, v]) => [k, v.value, v.important]));
        if (sig !== rootSelSig) { allMatch = false; break; }
      }
      if (allMatch) {
        for (let b = 0; b < bands.length; b++) fin.bandMaps[b].delete('self::selection');
      }
    }
  }

  // Prune and hoist custom properties
  pruneAndHoistCustomProps(rootFin, allFins, bands, keyframes, propertyRules);

  // Output quality Pass (a): substitute page-constant & static custom properties and drop no-ops
  substituteConstantVarsAndPruneNoOps(rootFin, allFins, finByEl, bands, hostDefaults, keyframes, propertyRules, options, reportData);

  // Output quality Pass (b): elide redundant inherited-property declarations matching parent
  elideInheritedRedundancies(rootFin, allFins, finByEl, bands, hostDefaults, reportData);

  // Desktop-first band compression
  compressBandsForFin(rootFin, bands, hostDefaults, reportData);
  let hiddenEveryBandCount = 0;
  for (let i = 0; i < allFins.length; i++) {
    const fin = allFins[i];
    compressBandsForFin(fin, bands, hostDefaults, reportData);
    // Count elements with display:none in every band and no revealing state/ctx
    let hiddenAll = true;
    for (let b = 0; b < bands.length; b++) {
      const sm = fin.bandMaps[b].get('self');
      const d = sm ? sm.get('display') : null;
      if (!d || d.value !== 'none') { hiddenAll = false; break; }
    }
    if (hiddenAll) {
      let hasStateReveal = false;
      for (let b = 0; b < bands.length; b++) {
        for (const [tk, pm] of fin.bandMaps[b].entries()) {
          if (tk !== 'self' && pm.has('display') && pm.get('display').value !== 'none') {
            hasStateReveal = true; break;
          }
        }
        if (hasStateReveal) break;
      }
      if (!hasStateReveal) hiddenEveryBandCount++;
    }
  }

  // Oxygen 6.2 round-trip compatibility pass (C.4 flex/grid on display:none & flex-wrap, C.7 complete borders, unsafe-prop fallback routing)
  if (typeof applyOxygenRoundTripCompat === 'function') {
    applyOxygenRoundTripCompat(rootFin, allFins, bands, hostDefaults, reportData);
  }

  // CSS-A: Provably-equivalent value canonicalization & dead-declaration pruning
  if (typeof canonicalizeFinDeclarations === 'function') {
    canonicalizeFinDeclarations(rootFin, allFins, bands);
  }
  if (typeof pruneDeadDeclarations === 'function') {
    pruneDeadDeclarations(rootFin, allFins, bands, hostDefaults, options, reportData);
  }

  reportData.hiddenElements = hiddenEveryBandCount;

  return { rootFin, allFins, finByEl };
}
