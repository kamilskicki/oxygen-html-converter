// OHC Compiler - Oxygen 6.2 Round-Trip Compatibility & Fallback Routing (Work Item C)

const OXY_FLEX_DROPPED_PROPS = new Set([
  'flex-direction', 'justify-content', 'align-items', 'align-content'
]);

const OXY_GRID_DROPPED_PROPS = new Set([
  'grid-template-columns', 'grid-template-rows', 'grid-template-areas',
  'grid-auto-columns', 'grid-auto-rows', 'grid-auto-flow',
  'justify-items', 'justify-content', 'align-items', 'align-content'
]);

const OXY_FLEX_ALIGN_PROPS = new Set([
  'align-items', 'align-self', 'justify-content', 'justify-items', 'justify-self',
  'place-items', 'place-self', 'place-content'
]);

const OXY_BG_IMAGE_PROPS = new Set([
  'background-image', 'background', 'mask-image', '-webkit-mask-image'
]);

const OXY_WRAPPED_FORM_TAGS = new Set(['input', 'select', 'textarea']);
const OXY_LTR_HARDCODED_INSET_PROPS = new Set(['inset-inline', 'inset-inline-start', 'inset-inline-end']);

function hasNestedCalc(val) {
  if (!val || val.indexOf('calc(') === -1) return false;
  let i = 0;
  const len = val.length;
  let calcDepth = 0;
  const parenStack = [];
  while (i < len) {
    const ch = val[i];
    if (ch === '"' || ch === "'") { i = skipString(val, i); continue; }
    if ((ch === 'c' || ch === 'C') && val.slice(i, i + 5).toLowerCase() === 'calc(' &&
        (i === 0 || !/[a-zA-Z0-9_-]/.test(val[i - 1]))) {
      if (calcDepth > 0) return true;
      calcDepth++;
      parenStack.push(true);
      i += 5;
      continue;
    }
    if (ch === '(') {
      parenStack.push(false);
    } else if (ch === ')') {
      if (parenStack.pop() && calcDepth > 0) calcDepth--;
    }
    i++;
  }
  return false;
}

function getDirectWrappedFormControls(el) {
  const out = [];
  const children = SAFE_DOM.children(el);
  if (!children) return out;
  for (let i = 0; i < children.length; i++) {
    const child = children[i];
    const ct = SAFE_DOM.tagName(child).toLowerCase();
    if (OXY_WRAPPED_FORM_TAGS.has(ct)) out.push(child);
  }
  return out;
}

function isFlexDisplayVal(d) {
  return d === 'flex' || d === 'inline-flex';
}

function isGridDisplayVal(d) {
  return d === 'grid' || d === 'inline-grid';
}

function getEffectiveSelfDisplay(fin, b, hostDefaults) {
  const sm = fin.bandMaps[b] ? fin.bandMaps[b].get('self') : null;
  if (sm && sm.has('display')) {
    return (sm.get('display').value || '').trim().toLowerCase();
  }
  if (!fin.isRoot && !fin.isSvgDescendant && hostDefaults) {
    return (hostDefaults.getHostComputed(fin.tag, fin.inputType, 'display') || '').trim().toLowerCase();
  }
  return 'block';
}

function hasUnsafeSvgDataUrl(val) {
  if (!val || val.indexOf('data:image/svg+xml') === -1) return false;
  // Oxygen strips outer quotes in url("data:image/svg+xml,...") inside selectors.css,
  // which breaks any non-base64 SVG data URI containing spaces, quotes, or parens.
  const re = /url\(\s*(?:"(data:image\/svg\+xml[^"]*)"|'(data:image\/svg\+xml[^']*)'|(data:image\/svg\+xml[^)\s]*))\s*\)/gi;
  let m;
  while ((m = re.exec(val)) !== null) {
    const inner = m[1] || m[2] || m[3] || '';
    if (/;base64,/i.test(inner)) continue;
    if (/[\s'"()<>]/.test(inner)) return true;
  }
  return false;
}

function moveWholePropsToLeftover(fin, bands, propsToMove, reason, stats) {
  if (!propsToMove || propsToMove.size === 0) return;
  if (!fin.compressedLeftover) fin.compressedLeftover = [];

  let movedCount = 0;
  for (let b = 0; b < bands.length; b++) {
    const tMap = fin.compressedBands[b];
    if (!tMap || tMap.size === 0) continue;
    const mediaKey = b === 0 ? '' : ('(max-width: ' + bands[b].maxWidth + 'px)');
    const tKeys = Array.from(tMap.keys()).sort(compareTargetKeysForEmit);

    for (let ti = 0; ti < tKeys.length; ti++) {
      const tKey = tKeys[ti];
      const pMap = tMap.get(tKey);
      if (!pMap || pMap.size === 0) continue;
      const pNames = Array.from(pMap.keys()).sort();
      for (let pi = 0; pi < pNames.length; pi++) {
        const prop = pNames[pi];
        if (!propsToMove.has(prop)) continue;
        const entry = pMap.get(prop);
        pMap.delete(prop);
        fin.compressedLeftover.push({
          targetKey: tKey,
          mediaKey,
          prop,
          value: entry.value,
          important: Boolean(entry.important),
          isVarShorthand: Boolean(entry.isVarShorthand),
          afterShorthand: Boolean(entry.afterShorthand)
        });
        movedCount++;
      }
      if (pMap.size === 0) tMap.delete(tKey);
    }
  }

  if (movedCount > 0 && stats) {
    stats.totalDeclarations += movedCount;
    stats.byReason[reason] = (stats.byReason[reason] || 0) + movedCount;
  }
}

function getBaseTargetKeyForBorder(tKey) {
  if (tKey === 'self') return 'self';
  const peIdx = tKey.indexOf('::');
  if (peIdx !== -1) {
    return 'self' + tKey.slice(peIdx);
  }
  return 'self';
}

function applyOxygenCompatToFin(fin, bands, hostDefaults, stats) {
  if (!fin || !fin.compressedBands || fin.isSvgDescendant) return;

  const displays = bands.map((_, b) => getEffectiveSelfDisplay(fin, b, hostDefaults));

  // 1. C.4a: Flex/grid container properties on display:none (or non-flex/non-grid) rules
  // Oxygen drops flex-direction/justify-content/align-items/grid-template-* whenever display is none or mismatched.
  const flexGridPropsToRoute = new Set();

  for (let b = 0; b < bands.length; b++) {
    const cSelf = fin.compressedBands[b].get('self');
    const disp = displays[b];

    // If transitioning INTO flex or grid at breakpoint b > 0 from a non-flex/non-grid wider band,
    // re-emit active flex/grid props in this band so Oxygen keeps them natively when possible.
    if (b > 0) {
      const bSelf = fin.bandMaps[b].get('self');
      if (bSelf) {
        if (isFlexDisplayVal(disp) && !isFlexDisplayVal(displays[b - 1])) {
          let targetSelf = cSelf;
          for (const fp of OXY_FLEX_DROPPED_PROPS) {
            if (bSelf.has(fp) && !(targetSelf && targetSelf.has(fp))) {
              if (!targetSelf) { targetSelf = new Map(); fin.compressedBands[b].set('self', targetSelf); }
              const e = bSelf.get(fp);
              targetSelf.set(fp, { value: e.value, important: Boolean(e.important), isVarShorthand: Boolean(e.isVarShorthand), afterShorthand: Boolean(e.afterShorthand) });
            }
          }
          if (bSelf.has('flex-wrap') && bSelf.get('flex-wrap').value !== 'nowrap' && !(targetSelf && targetSelf.has('flex-wrap'))) {
            if (!targetSelf) { targetSelf = new Map(); fin.compressedBands[b].set('self', targetSelf); }
            const e = bSelf.get('flex-wrap');
            targetSelf.set('flex-wrap', { value: e.value, important: Boolean(e.important), isVarShorthand: Boolean(e.isVarShorthand), afterShorthand: Boolean(e.afterShorthand) });
          }
        }
        if (isGridDisplayVal(disp) && !isGridDisplayVal(displays[b - 1])) {
          let targetSelf = fin.compressedBands[b].get('self');
          for (const gp of OXY_GRID_DROPPED_PROPS) {
            if (bSelf.has(gp) && !(targetSelf && targetSelf.has(gp))) {
              if (!targetSelf) { targetSelf = new Map(); fin.compressedBands[b].set('self', targetSelf); }
              const e = bSelf.get(gp);
              targetSelf.set(gp, { value: e.value, important: Boolean(e.important), isVarShorthand: Boolean(e.isVarShorthand), afterShorthand: Boolean(e.afterShorthand) });
            }
          }
        }
      }
    }

    // Any flex/grid container property emitted on a display:none band is dropped by Oxygen;
    // route the whole property for this class to leftoverCss so hidden & revealed states both survive.
    const curSelf = fin.compressedBands[b].get('self');
    if (curSelf && disp === 'none') {
      for (const prop of curSelf.keys()) {
        if (OXY_FLEX_DROPPED_PROPS.has(prop) || OXY_GRID_DROPPED_PROPS.has(prop)) {
          flexGridPropsToRoute.add(prop);
        }
      }
    }
  }

  if (flexGridPropsToRoute.size > 0) {
    moveWholePropsToLeftover(fin, bands, flexGridPropsToRoute, 'flexGridOnDisplayNone', stats);
  }

  // 2. C.4b: Re-emit active flex-wrap when a breakpoint rule emits flex-direction
  // (Oxygen emits `flex-flow: <direction>`, which implicitly resets `flex-wrap: nowrap`).
  for (let b = 1; b < bands.length; b++) {
    for (const [tKey, cMap] of fin.compressedBands[b].entries()) {
      if (!cMap.has('flex-direction') || cMap.has('flex-wrap')) continue;
      const bMap = fin.bandMaps[b].get(tKey);
      const activeWrap = bMap ? bMap.get('flex-wrap') : null;
      if (activeWrap && activeWrap.value && activeWrap.value !== 'nowrap' && activeWrap.value !== 'initial') {
        cMap.set('flex-wrap', {
          value: activeWrap.value,
          important: Boolean(activeWrap.important),
          isVarShorthand: Boolean(activeWrap.isVarShorthand),
          afterShorthand: Boolean(activeWrap.afterShorthand)
        });
      }
    }
  }

  // 3. C.7a: Complete border triples (width + style + color) on every band & target
  // Oxygen silently drops border-{side}-style and border-{side}-color unless width & style are in the same rule.
  const incompleteBorderProps = new Set();
  for (let b = 0; b < bands.length; b++) {
    for (const [tKey, cMap] of fin.compressedBands[b].entries()) {
      if (cMap.has('border')) continue;
      const baseKey = getBaseTargetKeyForBorder(tKey);
      const baseMap = fin.bandMaps[b].get(baseKey);

      for (let s = 0; s < BORDER_SIDES.length; s++) {
        const side = BORDER_SIDES[s];
        if (cMap.has('border-' + side)) continue;
        const wProp = 'border-' + side + '-width';
        const sProp = 'border-' + side + '-style';
        const cProp = 'border-' + side + '-color';
        const hasW = cMap.has(wProp);
        const hasS = cMap.has(sProp);
        const hasC = cMap.has(cProp);
        if (!hasS && !hasC) continue;
        if (hasW && hasS) continue;

        const baseW = baseMap && baseMap.has(wProp)
          ? baseMap.get(wProp).value
          : (baseKey === 'self' && !fin.isRoot ? hostDefaults.getHostComputed(fin.tag, fin.inputType, wProp) : null);
        const baseS = baseMap && baseMap.has(sProp)
          ? baseMap.get(sProp).value
          : (baseKey === 'self' && !fin.isRoot ? hostDefaults.getHostComputed(fin.tag, fin.inputType, sProp) : null);

        const effW = hasW ? cMap.get(wProp).value : baseW;
        const effS = hasS ? cMap.get(sProp).value : baseS;
        const isZeroW = !effW || effW === '0px' || effW === '0' || effW === 'initial';
        const isNoneS = !effS || effS === 'none' || effS === 'hidden' || effS === 'initial';

        if (!hasW && !hasS && hasC && (isZeroW || isNoneS)) {
          // Pure border-*-color on a 0px/none side is an invisible no-op
          cMap.delete(cProp);
          continue;
        }

        const refEntry = cMap.get(sProp) || cMap.get(cProp);
        const canComplete =
          effW && !isZeroW && effW.indexOf('var(') === -1 &&
          effS && !isNoneS && effS.indexOf('var(') === -1;

        if (canComplete) {
          if (!hasW) {
            cMap.set(wProp, { value: effW, important: Boolean(refEntry && refEntry.important), isVarShorthand: false, afterShorthand: false });
          }
          if (!hasS) {
            cMap.set(sProp, { value: effS, important: Boolean(refEntry && refEntry.important), isVarShorthand: false, afterShorthand: false });
          }
          if (!hasC && baseMap && baseMap.has(cProp)) {
            const bc = baseMap.get(cProp);
            cMap.set(cProp, { value: bc.value, important: Boolean(refEntry && refEntry.important), isVarShorthand: false, afterShorthand: false });
          }
        } else {
          // Cannot statically complete width+style -> route side's border props to leftoverCss
          if (hasW) incompleteBorderProps.add(wProp);
          if (hasS) incompleteBorderProps.add(sProp);
          if (hasC) incompleteBorderProps.add(cProp);
        }
      }
    }
  }
  if (incompleteBorderProps.size > 0) {
    moveWholePropsToLeftover(fin, bands, incompleteBorderProps, 'incompleteBorder', stats);
  }

  // 4. General Oxygen-unsafe property fallback router (moves WHOLE property across bands/targets to leftoverCss)
  const flexAlignToRoute = new Set();
  const svgBgToRoute = new Set();
  const emptyVarFbToRoute = new Set();
  const nestedCalcToRoute = new Set();
  const rtlInsetToRoute = new Set();

  for (let b = 0; b < bands.length; b++) {
    for (const [, cMap] of fin.compressedBands[b].entries()) {
      for (const [prop, entry] of cMap.entries()) {
        const val = entry && entry.value ? String(entry.value) : '';
        if (!val) continue;

        if (fin.isRtl && OXY_LTR_HARDCODED_INSET_PROPS.has(prop)) {
          rtlInsetToRoute.add(prop);
          continue;
        }
        if (OXY_FLEX_ALIGN_PROPS.has(prop) && /\bflex-(?:start|end)\b/i.test(val)) {
          flexAlignToRoute.add(prop);
          continue;
        }
        if (OXY_BG_IMAGE_PROPS.has(prop) && hasUnsafeSvgDataUrl(val)) {
          svgBgToRoute.add(prop);
          continue;
        }
        if (/var\(\s*--[a-zA-Z0-9_-]+\s*,\s*\)/.test(val)) {
          emptyVarFbToRoute.add(prop);
          continue;
        }
        if (hasNestedCalc(val)) {
          nestedCalcToRoute.add(prop);
          continue;
        }
      }
    }
  }

  // 5. C.7: Flex/grid containers with direct <input>/<select>/<textarea> children:
  // Oxygen wraps bare form controls in <div class="oxy-text">, breaking flex/grid item status.
  if (!fin.isRoot && fin.el && displays.some(d => isFlexDisplayVal(d) || isGridDisplayVal(d))) {
    const wrappedCtrls = getDirectWrappedFormControls(fin.el);
    if (wrappedCtrls.length > 0) {
      fin.wrappedFormControlChildren = wrappedCtrls;
      fin.needsFormControlWrapperContents = true;
      if (stats) {
        stats.totalDeclarations += 1;
        stats.byReason.formControlFlexWrapper = (stats.byReason.formControlFlexWrapper || 0) + 1;
      }
    }
  }

  // 6. C.7: Sibling ctx rules (~ / +) whose anchor is a wrapped form control (<input>/<select>/<textarea>):
  // Oxygen wraps <input> in <div class="oxy-text"><input></div>, breaking direct `~` / `+` sibling matching.
  // Route those ctx rules to leftoverCss where emit-css.js emits `:is(.anc:checked, .oxy-text:has(> .anc:checked)) ~ .subj`.
  if (fin.ctxMeta && fin.ctxMeta.size > 0) {
    let routedCtx = 0;
    for (let b = 0; b < bands.length; b++) {
      const tMap = fin.compressedBands[b];
      if (!tMap) continue;
      const mediaKey = b === 0 ? '' : ('(max-width: ' + bands[b].maxWidth + 'px)');
      for (const [tKey, pMap] of Array.from(tMap.entries())) {
        if (!tKey.startsWith('ctx:')) continue;
        const meta = fin.ctxMeta.get(tKey);
        if (!meta || (meta.comb !== '~' && meta.comb !== '+')) continue;
        const ancTag = meta.ancEl ? SAFE_DOM.tagName(meta.ancEl).toLowerCase() : '';
        if (!OXY_WRAPPED_FORM_TAGS.has(ancTag)) continue;
        meta.wrapFormControlSibling = true;
        if (!fin.compressedLeftover) fin.compressedLeftover = [];
        for (const [prop, entry] of pMap.entries()) {
          fin.compressedLeftover.push({
            targetKey: tKey,
            mediaKey,
            prop,
            value: entry.value,
            important: Boolean(entry.important),
            isVarShorthand: Boolean(entry.isVarShorthand),
            afterShorthand: Boolean(entry.afterShorthand)
          });
          routedCtx++;
        }
        tMap.delete(tKey);
      }
    }
    if (routedCtx > 0 && stats) {
      stats.totalDeclarations += routedCtx;
      stats.byReason.formControlSiblingCtx = (stats.byReason.formControlSiblingCtx || 0) + routedCtx;
    }
  }

  if (flexAlignToRoute.size > 0) {
    moveWholePropsToLeftover(fin, bands, flexAlignToRoute, 'flexAlignmentKeyword', stats);
  }
  if (svgBgToRoute.size > 0) {
    moveWholePropsToLeftover(fin, bands, svgBgToRoute, 'svgDataUriBackground', stats);
  }
  if (emptyVarFbToRoute.size > 0) {
    moveWholePropsToLeftover(fin, bands, emptyVarFbToRoute, 'emptyVarFallback', stats);
  }
  if (nestedCalcToRoute.size > 0) {
    moveWholePropsToLeftover(fin, bands, nestedCalcToRoute, 'nestedCalc', stats);
  }
  if (rtlInsetToRoute.size > 0) {
    moveWholePropsToLeftover(fin, bands, rtlInsetToRoute, 'rtlLogicalInset', stats);
  }
}

function applyOxygenRoundTripCompat(rootFin, allFins, bands, hostDefaults, reportData) {
  const stats = {
    totalDeclarations: 0,
    byReason: {}
  };

  applyOxygenCompatToFin(rootFin, bands, hostDefaults, stats);
  for (let i = 0; i < allFins.length; i++) {
    applyOxygenCompatToFin(allFins[i], bands, hostDefaults, stats);
  }

  if (reportData) {
    reportData.oxygenFallbacks = stats;
  }
}
