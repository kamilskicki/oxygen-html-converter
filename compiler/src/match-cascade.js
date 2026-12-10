// OHC Compiler - DOM Enumeration, Selector Matching, Cascade Winner Resolution & Reveal Fixup

const SKIP_TAGS = new Set([
  'script', 'style', 'link', 'meta', 'base', 'title', 'noscript', 'template',
  'iframe', 'foreignobject', 'applet', 'frame', 'frameset'
]);

const REVEAL_PROPS = new Set([
  'opacity', 'visibility', 'transform', 'translate', 'scale', 'rotate', 'filter', 'clip-path'
]);

const FORM_CONTROL_TAGS = new Set(['input', 'textarea', 'select']);
const FORM_STATE_TAGS = new Set(['button', 'input', 'select', 'textarea', 'fieldset', 'optgroup', 'option']);

const INPUT_ONLY_PE_RE = /^::(?:-webkit-date|-webkit-file-upload-button|-webkit-inner-spin-button|-webkit-outer-spin-button|-webkit-search-|file-selector-button|placeholder|-webkit-input-placeholder|-moz-placeholder|-webkit-calendar-picker-indicator)/i;
const FORM_ONLY_PC_RE = /^:(?:disabled|enabled|checked|indeterminate|placeholder-shown|valid|invalid|required|optional|read-only|read-write|autofill|-webkit-autofill|user-valid|user-invalid|in-range|out-of-range)\b/i;

function isTargetRelevantForElement(sel, el) {
  if (!sel || sel.kind === 'self') return true;
  const tag = SAFE_DOM.tagName(el).toLowerCase();
  if (sel.pseudoElement) {
    if (INPUT_ONLY_PE_RE.test(sel.pseudoElement) && !FORM_CONTROL_TAGS.has(tag)) {
      return false;
    }
    if (sel.pseudoElement.toLowerCase() === '::backdrop' && tag !== 'dialog' && !SAFE_DOM.hasAttr(el, 'popover')) {
      return false;
    }
  }
  if (sel.subjectDynamicChain && FORM_ONLY_PC_RE.test(sel.subjectDynamicChain) && !FORM_STATE_TAGS.has(tag)) {
    return false;
  }
  return true;
}

function enumerateBodyElements() {
  const elements = [];
  const elSet = new Set();
  const svgOwnerMap = new Map(); // descendant -> owning <svg>
  const body = SAFE_DOM.body(document);
  if (!body) return { elements, elSet, svgOwnerMap };

  function walk(node, owningSvg) {
    const children = SAFE_DOM.children(node);
    if (!children) return;
    for (let i = 0; i < children.length; i++) {
      const el = children[i];
      const tag = SAFE_DOM.tagName(el).toLowerCase();
      if (SKIP_TAGS.has(tag)) continue;
      if (SAFE_DOM.hasAttr(el, 'data-ohc-host') || SAFE_DOM.hasAttr(el, 'data-ohc-harness')) continue;
      elements.push(el);
      elSet.add(el);
      if (owningSvg) {
        svgOwnerMap.set(el, owningSvg);
      }
      const nextSvg = tag === 'svg' ? el : owningSvg;
      walk(el, nextSvg);
    }
  }

  walk(body, null);
  return { elements, elSet, svgOwnerMap };
}

function createWinnerMap() {
  // prop -> { value, important, prio, isVarShorthand, coveredLonghands, orderHint }
  // plus varShorthands: Map<prop, entry>
  return {
    props: new Map(),
    varShorthands: new Map()
  };
}

function mapPropName(prop, isRtlOrVertical) {
  if (isRtlOrVertical) return prop;
  return LOGICAL_TO_PHYSICAL_LTR[prop] || prop;
}

function applyDeclarationToWinners(winMap, rawProp, value, important, prio, isVarShorthand, coveredLonghands, isRtlOrVertical) {
  const prop = mapPropName(rawProp, isRtlOrVertical);

  if (isVarShorthand && coveredLonghands) {
    const mappedCovered = coveredLonghands.map(p => mapPropName(p, isRtlOrVertical));
    const existingSh = winMap.varShorthands.get(prop);
    if (!existingSh || comparePriority(prio, existingSh.prio) >= 0) {
      winMap.varShorthands.set(prop, {
        prop, value, important, prio, covered: mappedCovered
      });
    }
    // Remove any covered longhand with priority <= prio
    for (let i = 0; i < mappedCovered.length; i++) {
      const lp = mappedCovered[i];
      const existing = winMap.props.get(lp);
      if (existing && comparePriority(prio, existing.prio) >= 0) {
        winMap.props.delete(lp);
      }
    }
    return;
  }

  const existing = winMap.props.get(prop);
  if (!existing || comparePriority(prio, existing.prio) >= 0) {
    winMap.props.set(prop, { prop, value, important, prio });
  }
}

function finalizeWinnerMap(winMap) {
  // Returns Map<prop, { value, important, prio, isVarShorthand, afterShorthand }>
  // Drops varShorthands that have been completely superseded by higher-priority longhands
  const out = new Map();
  const activeShorthands = [];

  for (const [shProp, sh] of winMap.varShorthands.entries()) {
    let allOverridden = sh.covered.length > 0;
    for (let i = 0; i < sh.covered.length; i++) {
      const lp = sh.covered[i];
      const lEntry = winMap.props.get(lp);
      if (!lEntry || comparePriority(lEntry.prio, sh.prio) < 0) {
        allOverridden = false;
        break;
      }
    }
    if (!allOverridden) {
      activeShorthands.push(sh);
    }
  }

  // Emit active var shorthands first, then non-superseded longhands
  activeShorthands.sort((a, b) => comparePriority(a.prio, b.prio));
  const coveredByShorthand = new Map(); // lp -> max shorthand prio
  for (let i = 0; i < activeShorthands.length; i++) {
    const sh = activeShorthands[i];
    out.set(sh.prop, {
      value: sh.value,
      important: sh.important,
      prio: sh.prio,
      isVarShorthand: true,
      covered: sh.covered.slice()
    });
    for (let j = 0; j < sh.covered.length; j++) {
      const lp = sh.covered[j];
      const prev = coveredByShorthand.get(lp);
      if (!prev || comparePriority(sh.prio, prev) > 0) {
        coveredByShorthand.set(lp, sh.prio);
      }
    }
  }

  for (const [prop, entry] of winMap.props.entries()) {
    const shPrio = coveredByShorthand.get(prop);
    if (shPrio && comparePriority(entry.prio, shPrio) <= 0) {
      continue;
    }
    out.set(prop, {
      value: entry.value,
      important: entry.important,
      prio: entry.prio,
      isVarShorthand: false,
      afterShorthand: Boolean(shPrio)
    });
  }

  return out;
}

function findCtxAncestors(subjectEl, analyzed, rootSentinel) {
  const ancSel = analyzed.staticAncestorSelector;
  const comb = analyzed.directCombinator;
  const docEl = SAFE_DOM.docEl(document);
  const bodyEl = SAFE_DOM.body(document);
  const out = [];
  const seen = new Set();
  function add(el) {
    const mapped = (el === docEl || el === bodyEl) ? rootSentinel : el;
    if (!seen.has(mapped)) {
      seen.add(mapped);
      out.push(mapped);
    }
  }
  try {
    if (comb === '>') {
      const p = SAFE_DOM.parentEl(subjectEl);
      if (p && SAFE_DOM.matches(p, ancSel)) add(p);
      return out;
    }
    if (comb === '+') {
      const prev = SAFE_DOM.prevElSib(subjectEl);
      if (prev && SAFE_DOM.matches(prev, ancSel)) add(prev);
      return out;
    }
    if (comb === '~') {
      let prev = SAFE_DOM.prevElSib(subjectEl);
      while (prev) {
        if (SAFE_DOM.matches(prev, ancSel)) add(prev);
        prev = SAFE_DOM.prevElSib(prev);
      }
      return out;
    }
    if (analyzed.relation === ' ') {
      let cur = SAFE_DOM.parentEl(subjectEl);
      while (cur) {
        if (SAFE_DOM.matches(cur, ancSel)) add(cur);
        cur = SAFE_DOM.parentEl(cur);
      }
      return out;
    }
    if (analyzed.relation === '+desc' || analyzed.relation === '~desc') {
      let cur = SAFE_DOM.parentEl(subjectEl);
      while (cur && cur !== docEl) {
        let sib = SAFE_DOM.prevElSib(cur);
        if (analyzed.relation === '+desc') {
          if (sib && SAFE_DOM.matches(sib, ancSel)) add(sib);
        } else {
          while (sib) {
            if (SAFE_DOM.matches(sib, ancSel)) add(sib);
            sib = SAFE_DOM.prevElSib(sib);
          }
        }
        cur = SAFE_DOM.parentEl(cur);
      }
      return out;
    }
  } catch (e) {
    return out;
  }
  return out;
}

function createElementRecord(el, docOrder, isSvgDescendant, owningSvg) {
  return {
    el,
    docOrder,
    isSvgDescendant,
    owningSvg,
    // bandIndex (0..4) -> Map<targetKey, WinnerMap>
    bandTargets: [new Map(), new Map(), new Map(), new Map(), new Map()],
    // verbatimMediaKey -> Map<targetKey, WinnerMap>
    verbatimTargets: new Map(),
    // all matched mediaKey (including '' base and band-exact queries) -> Map<targetKey, WinnerMap>
    byMedia: new Map(),
    // ctxKey -> { ancEl, ancDyn, comb, subjectSuffix }
    ctxMeta: new Map()
  };
}

function getOrCreateTarget(map, targetKey) {
  let w = map.get(targetKey);
  if (!w) {
    w = createWinnerMap();
    map.set(targetKey, w);
  }
  return w;
}

function matchAndCollectCascade(styleRules, mediaEvalMap, bands, bodyInfo, options, reportData, urlTracker) {
  const rootSentinel = { __isRootSentinel: true };
  const docEl = SAFE_DOM.docEl(document);
  const bodyEl = SAFE_DOM.body(document);
  const htmlRec = createElementRecord(docEl, -2, false, null);
  const bodyRec = createElementRecord(bodyEl, -1, false, null);
  const elRecords = new Map();
  const orderedRecords = [];

  // Detect RTL / vertical writing mode on html, body, or any subtree (H2)
  const htmlCs = docEl ? SAFE_DOM.getComputedStyle(window, docEl) : null;
  const bodyCs = bodyEl ? SAFE_DOM.getComputedStyle(window, bodyEl) : null;
  const htmlDirAttr = (SAFE_DOM.getAttr(docEl, 'dir') || '').trim().toLowerCase();
  const bodyDirAttr = (SAFE_DOM.getAttr(bodyEl, 'dir') || '').trim().toLowerCase();
  const docRtl = Boolean(
    htmlDirAttr === 'rtl' ||
    bodyDirAttr === 'rtl' ||
    (htmlCs && (htmlCs.direction === 'rtl' || (htmlCs.writingMode && !htmlCs.writingMode.startsWith('horizontal')))) ||
    (bodyCs && (bodyCs.direction === 'rtl' || (bodyCs.writingMode && !bodyCs.writingMode.startsWith('horizontal'))))
  );

  for (let i = 0; i < bodyInfo.elements.length; i++) {
    const el = bodyInfo.elements[i];
    const owningSvg = bodyInfo.svgOwnerMap.get(el) || null;
    const rec = createElementRecord(el, i, Boolean(owningSvg), owningSvg);
    elRecords.set(el, rec);
    orderedRecords.push(rec);
  }

  const allTargetsForUniversal = [htmlRec, bodyRec].concat(orderedRecords);
  const scratchEl = SAFE_DOM.createElement(document, 'div');
  const scratchStyle = SAFE_DOM.style(scratchEl);

  // Track which elements have RTL direction or vertical writing-mode (H2)
  const rtlEls = new Set();
  if (docRtl) {
    if (docEl) rtlEls.add(docEl);
    if (bodyEl) rtlEls.add(bodyEl);
    for (let i = 0; i < orderedRecords.length; i++) rtlEls.add(orderedRecords[i].el);
  } else {
    let rtlNodes = [];
    try {
      rtlNodes = SAFE_DOM.docQSA(document, '[dir="rtl" i], [dir="auto" i]');
    } catch (e) {
      rtlNodes = SAFE_DOM.docQSA(document, '[dir="rtl"], [dir="RTL"]');
    }
    for (let i = 0; i < rtlNodes.length; i++) {
      rtlEls.add(rtlNodes[i]);
      const desc = SAFE_DOM.elQSA(rtlNodes[i], '*');
      for (let j = 0; j < desc.length; j++) rtlEls.add(desc[j]);
    }
    // Also detect CSS-only direction: rtl or vertical writing-mode in rules
    const hasCssDirOrWm = styleRules.some(r => r.declarations.some(d =>
      (d.prop === 'direction' && d.value.toLowerCase() === 'rtl') ||
      (d.prop === 'writing-mode' && !d.value.toLowerCase().startsWith('horizontal'))
    ));
    if (hasCssDirOrWm) {
      for (let i = 0; i < orderedRecords.length; i++) {
        const el = orderedRecords[i].el;
        if (rtlEls.has(el)) continue;
        const cs = SAFE_DOM.getComputedStyle(window, el);
        if (cs && (cs.direction === 'rtl' || (cs.writingMode && !cs.writingMode.startsWith('horizontal')))) {
          rtlEls.add(el);
        }
      }
    }
  }

  // Build ctx registry: unique ID per ancestor element
  const ancIdMap = new Map();
  let nextAncId = 0;
  function getAncId(ancEl) {
    let id = ancIdMap.get(ancEl);
    if (id === undefined) {
      id = ++nextAncId;
      ancIdMap.set(ancEl, id);
    }
    return id;
  }

  for (let rIdx = 0; rIdx < styleRules.length; rIdx++) {
    const rule = styleRules[rIdx];
    const mediaInfo = mediaEvalMap.get(rule.mediaKey);
    if (!mediaInfo) continue;
    if (mediaInfo.kind === 'band-exact' && mediaInfo.bands.length === 0) continue;

    for (let sIdx = 0; sIdx < rule.selectors.length; sIdx++) {
      const sel = rule.selectors[sIdx];
      let matchedRecs = null;

      if (sel.staticSelector === '*') {
        matchedRecs = allTargetsForUniversal;
      } else {
        let nodes = null;
        try {
          nodes = SAFE_DOM.docQSA(document, sel.staticSelector);
        } catch (e) {
          continue;
        }
        if (!nodes || nodes.length === 0) continue;
        matchedRecs = [];
        for (let n = 0; n < nodes.length; n++) {
          const el = nodes[n];
          if (el === docEl) matchedRecs.push(htmlRec);
          else if (el === bodyEl) matchedRecs.push(bodyRec);
          else {
            const rec = elRecords.get(el);
            if (rec) matchedRecs.push(rec);
          }
        }
      }

      if (!matchedRecs || matchedRecs.length === 0) continue;

      for (let m = 0; m < matchedRecs.length; m++) {
        const rec = matchedRecs[m];
        if (!isTargetRelevantForElement(sel, rec.el)) continue;
        const isRtl = rtlEls.has(rec.el);
        let targetKeys;

        if (sel.kind === 'ctx') {
          if (rec === htmlRec || rec === bodyRec) continue;
          const ancEls = findCtxAncestors(rec.el, sel, rootSentinel);
          if (ancEls.length === 0) continue;
          const comb = sel.directCombinator || ' ';
          targetKeys = [];
          for (let aIdx = 0; aIdx < ancEls.length; aIdx++) {
            const ancEl = ancEls[aIdx];
            const ancId = getAncId(ancEl);
            const tKey = 'ctx:' + ancId + '|' + sel.ancestorDynamicChain + '|' + comb + '|' + (sel.subjectDynamicChain || '') + (sel.pseudoElement || '');
            if (!rec.ctxMeta.has(tKey)) {
              rec.ctxMeta.set(tKey, {
                ancEl,
                ancDyn: sel.ancestorDynamicChain,
                comb,
                subjectSuffix: (sel.subjectDynamicChain || '') + (sel.pseudoElement || '')
              });
            }
            targetKeys.push(tKey);
          }
        } else {
          targetKeys = [sel.target];
        }

        let mMap = rec.byMedia.get(rule.mediaKey);
        if (!mMap) {
          mMap = new Map();
          rec.byMedia.set(rule.mediaKey, mMap);
        }

        for (let tkIdx = 0; tkIdx < targetKeys.length; tkIdx++) {
          const targetKey = targetKeys[tkIdx];
          const wByMedia = getOrCreateTarget(mMap, targetKey);
          for (let d = 0; d < rule.declarations.length; d++) {
            const decl = rule.declarations[d];
            const prio = makePriority(decl.important, false, rule.layerRank, sel.specificity, rule.order, d);

            applyDeclarationToWinners(wByMedia, decl.prop, decl.value, decl.important, prio, decl.isVarShorthand, decl.coveredLonghands, isRtl);

            if (mediaInfo.kind === 'band-exact') {
              for (let b = 0; b < mediaInfo.bands.length; b++) {
                const bId = mediaInfo.bands[b];
                const w = getOrCreateTarget(rec.bandTargets[bId], targetKey);
                applyDeclarationToWinners(w, decl.prop, decl.value, decl.important, prio, decl.isVarShorthand, decl.coveredLonghands, isRtl);
              }
            } else {
              let vMap = rec.verbatimTargets.get(rule.mediaKey);
              if (!vMap) {
                vMap = new Map();
                rec.verbatimTargets.set(rule.mediaKey, vMap);
              }
              const w = getOrCreateTarget(vMap, targetKey);
              applyDeclarationToWinners(w, decl.prop, decl.value, decl.important, prio, decl.isVarShorthand, decl.coveredLonghands, isRtl);
            }
          }
        }
      }
    }
  }

  // Apply inline style="" attributes to body, html, and all body elements
  const explicitBaseUrl = (options && typeof options.baseUrl === 'string' && /^https?:\/\//i.test(options.baseUrl.trim()))
    ? options.baseUrl.trim()
    : null;
  const inlineRecords = [htmlRec, bodyRec].concat(orderedRecords);
  let inlineOrderBase = styleRules.length + 10000;
  for (let i = 0; i < inlineRecords.length; i++) {
    const rec = inlineRecords[i];
    const el = rec.el;
    if (!el) continue;
    const rawStyleAttr = SAFE_DOM.getAttr(el, 'style');
    if (!rawStyleAttr || !rawStyleAttr.trim()) continue;
    const elStyle = SAFE_DOM.style(el);
    if (!elStyle) continue;
    const decls = extractDeclarations(elStyle, scratchStyle, rawStyleAttr);
    if (decls.length === 0) continue;
    for (let d = 0; d < decls.length; d++) {
      if (decls[d] && decls[d].value) {
        decls[d].value = normalizeAndTrackCssValueUrls(decls[d].value, explicitBaseUrl, urlTracker);
      }
    }
    const isRtl = rtlEls.has(el);
    const ruleOrder = ++inlineOrderBase;
    let baseMediaMap = rec.byMedia.get('');
    if (!baseMediaMap) {
      baseMediaMap = new Map();
      rec.byMedia.set('', baseMediaMap);
    }
    const wBaseMedia = getOrCreateTarget(baseMediaMap, 'self');
    for (let d = 0; d < decls.length; d++) {
      const decl = decls[d];
      const prio = makePriority(decl.important, true, Infinity, [0, 0, 0], ruleOrder, d);
      applyDeclarationToWinners(wBaseMedia, decl.prop, decl.value, decl.important, prio, decl.isVarShorthand, decl.coveredLonghands, isRtl);
      for (let b = 0; b < bands.length; b++) {
        const w = getOrCreateTarget(rec.bandTargets[b], 'self');
        applyDeclarationToWinners(w, decl.prop, decl.value, decl.important, prio, decl.isVarShorthand, decl.coveredLonghands, isRtl);
      }
    }
  }

  // Step 13: JS final-state reveal fixup when scripts were NOT run
  if (!options.scriptsRan) {
    applyRevealFixups(styleRules, mediaEvalMap, orderedRecords, bands, rtlEls, reportData);
  }

  return {
    rootSentinel,
    htmlRec,
    bodyRec,
    elRecords,
    orderedRecords,
    rtlEls
  };
}

function isHiddenInAllBands(rec, bands) {
  for (let b = 0; b < bands.length; b++) {
    const w = rec.bandTargets[b].get('self');
    if (!w) return false;
    const op = w.props.get('opacity');
    const vis = w.props.get('visibility');
    const opZero = op && (op.value === '0' || parseFloat(op.value) === 0);
    const visHidden = vis && vis.value === 'hidden';
    if (!opZero && !visHidden) return false;
  }
  // Do NOT touch if revealed by any :hover / state / ctx rule targeting the element itself
  // (ignore pseudo-element targets like :hover::before which never reveal `self`)
  for (let b = 0; b < bands.length; b++) {
    for (const [tKey, w] of rec.bandTargets[b].entries()) {
      if (tKey === 'self' || tKey.indexOf('::') !== -1) continue;
      const op = w.props.get('opacity');
      const vis = w.props.get('visibility');
      if ((op && parseFloat(op.value) > 0) || (vis && vis.value === 'visible')) {
        return false;
      }
    }
  }
  return true;
}

function stripOneClassFromCompound(compound) {
  const toks = tokenizeCompound(compound);
  const classIndices = [];
  for (let i = 0; i < toks.length; i++) {
    if (toks[i].type === 'class') classIndices.push(i);
  }
  if (classIndices.length < 2) return [];
  const candidates = [];
  for (let c = 0; c < classIndices.length; c++) {
    const dropIdx = classIndices[c];
    const kept = [];
    for (let i = 0; i < toks.length; i++) {
      if (i !== dropIdx) kept.push(toks[i].raw);
    }
    if (kept.length > 0) {
      candidates.push({ stripped: kept.join(''), droppedClass: toks[dropIdx].raw });
    }
  }
  return candidates;
}

function applyRevealFixups(styleRules, mediaEvalMap, orderedRecords, bands, rtlEls, reportData) {
  // Collect candidate hidden elements first (usually a tiny subset)
  const hiddenRecs = [];
  for (let i = 0; i < orderedRecords.length; i++) {
    if (isHiddenInAllBands(orderedRecords[i], bands)) {
      hiddenRecs.push(orderedRecords[i]);
    }
  }
  if (hiddenRecs.length === 0) return;

  // Pre-filter style rules that restore opacity > 0 or visibility: visible
  const revealCandidates = [];
  for (let rIdx = 0; rIdx < styleRules.length; rIdx++) {
    const rule = styleRules[rIdx];
    const mediaInfo = mediaEvalMap.get(rule.mediaKey);
    if (!mediaInfo || mediaInfo.kind !== 'band-exact' || mediaInfo.bands.length === 0) continue;

    let restoresVisibility = false;
    for (let d = 0; d < rule.declarations.length; d++) {
      const decl = rule.declarations[d];
      if (decl.prop === 'opacity' && parseFloat(decl.value) > 0) restoresVisibility = true;
      if (decl.prop === 'visibility' && decl.value === 'visible') restoresVisibility = true;
    }
    if (!restoresVisibility) continue;

    for (let sIdx = 0; sIdx < rule.selectors.length; sIdx++) {
      const sel = rule.selectors[sIdx];
      if (sel.kind !== 'self') continue;
      // Generate selectors with 1 class removed from subject or an ancestor compound
      const segs = sel.segments;
      for (let segIdx = 0; segIdx < segs.length; segIdx++) {
        const strippedList = stripOneClassFromCompound(segs[segIdx].staticCompound);
        for (let k = 0; k < strippedList.length; k++) {
          const cloned = segs.map((s, idx) => ({
            combinatorBefore: s.combinatorBefore,
            staticCompound: idx === segIdx ? strippedList[k].stripped : s.staticCompound
          }));
          const probeSel = joinSegments(cloned);
          revealCandidates.push({
            probeSel,
            origSel: sel.staticSelector,
            rule,
            mediaBands: mediaInfo.bands,
            specificity: sel.specificity
          });
        }
      }
    }
  }

  if (revealCandidates.length === 0) return;

  const fixedSet = new Set();
  for (let c = 0; c < revealCandidates.length; c++) {
    const cand = revealCandidates[c];
    for (let h = 0; h < hiddenRecs.length; h++) {
      const rec = hiddenRecs[h];
      let matchesStripped = false;
      let matchesOrig = false;
      try {
        matchesStripped = SAFE_DOM.matches(rec.el, cand.probeSel);
        if (matchesStripped) matchesOrig = SAFE_DOM.matches(rec.el, cand.origSel);
      } catch (e) {
        continue;
      }
      if (!matchesStripped || matchesOrig) continue;

      const isRtl = rtlEls.has(rec.el);
      let revMediaMap = rec.byMedia.get(cand.rule.mediaKey);
      if (!revMediaMap) {
        revMediaMap = new Map();
        rec.byMedia.set(cand.rule.mediaKey, revMediaMap);
      }
      const wRevMedia = getOrCreateTarget(revMediaMap, 'self');
      for (let d = 0; d < cand.rule.declarations.length; d++) {
        const decl = cand.rule.declarations[d];
        if (!REVEAL_PROPS.has(decl.prop)) continue;
        const prio = makePriority(decl.important, false, cand.rule.layerRank, cand.specificity, cand.rule.order, d);
        applyDeclarationToWinners(wRevMedia, decl.prop, decl.value, decl.important, prio, decl.isVarShorthand, decl.coveredLonghands, isRtl);
        for (let b = 0; b < cand.mediaBands.length; b++) {
          const bId = cand.mediaBands[b];
          const w = getOrCreateTarget(rec.bandTargets[bId], 'self');
          applyDeclarationToWinners(w, decl.prop, decl.value, decl.important, prio, decl.isVarShorthand, decl.coveredLonghands, isRtl);
        }
      }
      fixedSet.add(rec.el);
    }
  }

  if (fixedSet.size > 0) {
    reportData.scripts.revealFixups = fixedSet.size;
    reportData.scripts.dependsOnScripts = true;
  }
}
