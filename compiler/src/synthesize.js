// OHC Compiler - Class Synthesis, Ctx Coupling, Keyframe Renaming & Font-Face Filtering

function serializePropMap(pMap) {
  if (!pMap || pMap.size === 0) return null;
  const keys = Array.from(pMap.keys()).sort();
  const obj = {};
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    const e = pMap.get(k);
    obj[k] = e.important ? e.value + ' !important' : e.value;
  }
  return obj;
}

function serializeTargetMap(tMap, ctxResolver) {
  if (!tMap || tMap.size === 0) return null;
  const obj = {};
  let count = 0;
  for (const [tKey, pMap] of tMap.entries()) {
    const ser = serializePropMap(pMap);
    if (!ser) continue;
    const finalKey = tKey.startsWith('ctx:') && ctxResolver ? ctxResolver(tKey) : tKey;
    if (!finalKey) continue;
    obj[finalKey] = ser;
    count++;
  }
  return count > 0 ? obj : null;
}

function rewriteKeyframesInDeclarations(rootFin, allFins, keyframes, prefix) {
  if (!keyframes || keyframes.size === 0) return [];

  const referencedKf = new Set();
  const kfNames = Array.from(keyframes.keys());

  function scanValForKf(val) {
    if (!val) return;
    for (let i = 0; i < kfNames.length; i++) {
      const name = kfNames[i];
      if (val.indexOf(name) !== -1) {
        const re = new RegExp('(^|[\\s,(])' + name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?=$|[\\s,)])');
        if (re.test(val)) referencedKf.add(name);
      }
    }
  }

  const allWithRoot = [rootFin].concat(allFins);
  for (let i = 0; i < allWithRoot.length; i++) {
    const fin = allWithRoot[i];
    for (let b = 0; b < fin.compressedBands.length; b++) {
      for (const pMap of fin.compressedBands[b].values()) {
        for (const [p, e] of pMap.entries()) {
          if (p === 'animation-name' || p === 'animation') scanValForKf(e.value);
        }
      }
    }
    for (let k = 0; k < fin.compressedLeftover.length; k++) {
      const it = fin.compressedLeftover[k];
      if (it.prop === 'animation-name' || it.prop === 'animation') scanValForKf(it.value);
    }
  }

  if (referencedKf.size === 0) return [];

  const renameMap = new Map();
  const usedKfList = [];
  const usedKfByName = new Map(); // newName -> bodyOnly
  const sortedNames = Array.from(referencedKf).sort();

  for (let i = 0; i < sortedNames.length; i++) {
    const oldName = sortedNames[i];
    const kf = keyframes.get(oldName);
    const bodyOnly = kf.cssText.replace(/^@(?:-webkit-|-moz-|-o-)?keyframes\s+[^\s{]+/i, '').trim();
    const fullHash = hashBase36(bodyOnly, 10);
    let len = 5;
    let newName = prefix + 'kf-' + fullHash.slice(0, len);
    while (usedKfByName.has(newName) && usedKfByName.get(newName) !== bodyOnly && len < fullHash.length) {
      len++;
      newName = prefix + 'kf-' + fullHash.slice(0, len);
    }
    renameMap.set(oldName, newName);
    if (!usedKfByName.has(newName)) {
      usedKfByName.set(newName, bodyOnly);
      const rewrittenCss = '@keyframes ' + newName + ' ' + bodyOnly;
      usedKfList.push({ oldName, newName, cssText: rewrittenCss });
    }
  }

  function rewriteVal(val) {
    let out = val;
    for (const [oldName, newName] of renameMap.entries()) {
      if (out.indexOf(oldName) !== -1) {
        const re = new RegExp('(^|[\\s,(])' + oldName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?=$|[\\s,)])', 'g');
        out = out.replace(re, '$1' + newName);
      }
    }
    return out;
  }

  for (let i = 0; i < allWithRoot.length; i++) {
    const fin = allWithRoot[i];
    for (let b = 0; b < fin.compressedBands.length; b++) {
      for (const pMap of fin.compressedBands[b].values()) {
        for (const [p, e] of pMap.entries()) {
          if (p === 'animation-name' || p === 'animation') {
            e.value = rewriteVal(e.value);
          }
        }
      }
    }
    for (let k = 0; k < fin.compressedLeftover.length; k++) {
      const it = fin.compressedLeftover[k];
      if (it.prop === 'animation-name' || it.prop === 'animation') {
        it.value = rewriteVal(it.value);
      }
    }
  }

  return usedKfList;
}

function rewritePropertyRulesInDeclarations(rootFin, allFins, propertyRules, usedKeyframes, prefix) {
  if (!propertyRules || propertyRules.length === 0) return [];
  const pfx = prefix || 'ohc-';
  const requiredVarPrefix = '--' + pfx;
  const renameMap = new Map();
  const usedNewNames = new Map();
  const rewrittenRules = [];

  for (let i = 0; i < propertyRules.length; i++) {
    const pr = propertyRules[i];
    if (!pr || !pr.name || !pr.name.startsWith('--')) continue;
    const oldName = pr.name;
    let newName = oldName;
    if (!oldName.startsWith(requiredVarPrefix)) {
      const bodyOnly = pr.cssText.replace(/^@property\s+--[^\s{]+/i, '').trim();
      const slug = sanitizeSemantic(oldName.slice(2)) || 'prop';
      const fullHash = hashBase36(oldName + '|' + bodyOnly, 10);
      let len = 5;
      newName = requiredVarPrefix + slug + '-' + fullHash.slice(0, len);
      while (usedNewNames.has(newName) && usedNewNames.get(newName) !== bodyOnly && len < fullHash.length) {
        len++;
        newName = requiredVarPrefix + slug + '-' + fullHash.slice(0, len);
      }
      usedNewNames.set(newName, bodyOnly);
      renameMap.set(oldName, newName);
      rewrittenRules.push({
        oldName,
        name: newName,
        cssText: '@property ' + newName + ' ' + bodyOnly
      });
    } else {
      rewrittenRules.push(pr);
    }
  }

  if (renameMap.size === 0) return rewrittenRules;

  function rewriteVarRefsInText(val) {
    if (!val || val.indexOf('--') === -1) return val;
    let out = val;
    for (const [oldName, newName] of renameMap.entries()) {
      if (out.indexOf(oldName) !== -1) {
        const re = new RegExp(oldName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![a-zA-Z0-9_-])', 'g');
        out = out.replace(re, newName);
      }
    }
    return out;
  }

  const allWithRoot = [rootFin].concat(allFins);
  for (let i = 0; i < allWithRoot.length; i++) {
    const fin = allWithRoot[i];
    for (let b = 0; b < fin.compressedBands.length; b++) {
      for (const pMap of fin.compressedBands[b].values()) {
        for (const [p, e] of Array.from(pMap.entries())) {
          if (e && e.value && e.value.indexOf('--') !== -1) {
            e.value = rewriteVarRefsInText(e.value);
          }
          if (renameMap.has(p)) {
            pMap.delete(p);
            pMap.set(renameMap.get(p), e);
          }
        }
      }
    }
    if (fin.compressedLeftover) {
      for (let k = 0; k < fin.compressedLeftover.length; k++) {
        const it = fin.compressedLeftover[k];
        if (it.value && it.value.indexOf('--') !== -1) {
          it.value = rewriteVarRefsInText(it.value);
        }
        if (renameMap.has(it.prop)) {
          it.prop = renameMap.get(it.prop);
        }
      }
    }
  }

  if (usedKeyframes) {
    for (let i = 0; i < usedKeyframes.length; i++) {
      if (usedKeyframes[i].cssText && usedKeyframes[i].cssText.indexOf('--') !== -1) {
        usedKeyframes[i].cssText = rewriteVarRefsInText(usedKeyframes[i].cssText);
      }
    }
  }

  return rewrittenRules;
}

function collectUsedFontFaces(rootFin, allFins, fontFaces) {
  if (!fontFaces || fontFaces.length === 0) return [];
  const usedFamilies = new Set();

  function addFamiliesFromVal(val) {
    if (!val) return;
    const parts = val.split(',');
    for (let i = 0; i < parts.length; i++) {
      const f = parts[i].replace(/['"]/g, '').trim().toLowerCase();
      if (f) usedFamilies.add(f);
    }
  }

  const allWithRoot = [rootFin].concat(allFins);
  for (let i = 0; i < allWithRoot.length; i++) {
    const fin = allWithRoot[i];
    for (let b = 0; b < fin.compressedBands.length; b++) {
      for (const pMap of fin.compressedBands[b].values()) {
        for (const [p, e] of pMap.entries()) {
          if (p === 'font-family' || p === 'font' || p.startsWith('--')) {
            addFamiliesFromVal(e.value);
          }
        }
      }
    }
    for (let k = 0; k < fin.compressedLeftover.length; k++) {
      const it = fin.compressedLeftover[k];
      if (it.prop === 'font-family' || it.prop === 'font' || it.prop.startsWith('--')) {
        addFamiliesFromVal(it.value);
      }
    }
  }

  const kept = [];
  for (let i = 0; i < fontFaces.length; i++) {
    const ff = fontFaces[i];
    if (!ff.fontFamily || usedFamilies.has(ff.fontFamily)) {
      kept.push(ff.cssText);
    }
  }
  return kept;
}

function hasAnyDeclarations(fin) {
  for (let b = 0; b < fin.compressedBands.length; b++) {
    if (fin.compressedBands[b].size > 0) return true;
  }
  return fin.compressedLeftover && fin.compressedLeftover.length > 0;
}

function synthesizeClasses(rootFin, allFins, finByEl, rootSentinel, options) {
  const prefix = options.prefix || 'ohc-';

  // Build ancestor ctx role markers so ancestors sharing a class never leak ctx rules
  const ancMarkers = new Map(); // ancEl -> Set<string>
  function addAncMarker(ancEl, marker) {
    let s = ancMarkers.get(ancEl);
    if (!s) { s = new Set(); ancMarkers.set(ancEl, s); }
    s.add(marker);
  }

  for (let i = 0; i < allFins.length; i++) {
    const fin = allFins[i];
    if (fin.ctxMeta.size === 0) continue;
    for (const [tKey, meta] of fin.ctxMeta.entries()) {
      // Collect declarations across bands + verbatim for this ctx target
      const declSigParts = [];
      for (let b = 0; b < fin.compressedBands.length; b++) {
        const pm = fin.compressedBands[b].get(tKey);
        if (pm && pm.size > 0) declSigParts.push(b + ':' + canonicalStringify(serializePropMap(pm)));
      }
      for (let k = 0; k < fin.compressedLeftover.length; k++) {
        const it = fin.compressedLeftover[k];
        if (it.targetKey === tKey) {
          declSigParts.push('l:' + it.mediaKey + ':' + it.prop + ':' + it.value + (it.important ? '!' : ''));
        }
      }
      if (declSigParts.length === 0) continue;
      const marker = meta.ancDyn + '|' + meta.comb + '|' + meta.subjectSuffix + '|' + hashBase36(declSigParts.join(';'), 6);
      addAncMarker(meta.ancEl, marker);
    }
  }

  // Assign a placeholder root class name first; final root hash computed after full CSS is known
  const tempRootClass = prefix + 'page-ROOTPLACEHOLDER';
  const elToClass = new Map();
  elToClass.set(rootSentinel, tempRootClass);

  // Two passes to resolve ctx ancestor classes cleanly (including nested ctx ancestors)
  let classRegistry = null; // Map<className, { className, fin, signature, firstOrder }>

  for (let pass = 0; pass < 2; pass++) {
    const sigToClass = new Map();
    const usedNames = new Map(); // className -> sig
    classRegistry = new Map();

    for (let i = 0; i < allFins.length; i++) {
      const fin = allFins[i];
      if (fin.isSvgDescendant) {
        // SVG descendants handled separately (presentation attrs or nested under svg class)
        continue;
      }

      const markers = ancMarkers.get(fin.el);
      const hasMarkers = Boolean(markers && markers.size > 0);
      const hasDecls = hasAnyDeclarations(fin);

      if (!hasDecls && !hasMarkers) {
        elToClass.delete(fin.el);
        continue;
      }

      function resolveCtxKey(tKey) {
        const meta = fin.ctxMeta.get(tKey);
        if (!meta) return null;
        const ancClass = elToClass.get(meta.ancEl);
        if (!ancClass) {
          // On pass 0 before ancestor class assigned, use deterministic placeholder
          return 'ctx-pending:' + meta.ancDyn + '|' + meta.comb + '|' + meta.subjectSuffix;
        }
        return 'ctx-resolved:' + ancClass + '|' + meta.ancDyn + '|' + meta.comb + '|' + meta.subjectSuffix;
      }

      const sigObj = {
        b: fin.compressedBands.map(tm => serializeTargetMap(tm, resolveCtxKey)),
        l: null,
        m: hasMarkers ? Array.from(markers).sort() : null,
        f: fin.needsFormControlWrapperContents ? 1 : null
      };

      if (fin.compressedLeftover && fin.compressedLeftover.length > 0) {
        const lArr = [];
        for (let k = 0; k < fin.compressedLeftover.length; k++) {
          const it = fin.compressedLeftover[k];
          const fk = it.targetKey.startsWith('ctx:') ? resolveCtxKey(it.targetKey) : it.targetKey;
          if (!fk) continue;
          lArr.push([it.mediaKey, fk, it.prop, it.important ? it.value + ' !important' : it.value]);
        }
        if (lArr.length > 0) sigObj.l = lArr;
      }

      const sigStr = canonicalStringify(sigObj);
      let cls = sigToClass.get(sigStr);
      if (!cls) {
        const semantic = deriveContextSemanticName(fin.el, fin);
        const hFull = hashBase36(sigStr, 10);
        let len = 5;
        let candidate = prefix + semantic + '-' + hFull.slice(0, len);
        while (usedNames.has(candidate) && usedNames.get(candidate) !== sigStr && len < hFull.length) {
          len++;
          candidate = prefix + semantic + '-' + hFull.slice(0, len);
        }
        cls = candidate;
        sigToClass.set(sigStr, cls);
        usedNames.set(cls, sigStr);
        classRegistry.set(cls, {
          className: cls,
          semantic,
          fin,
          signature: sigStr,
          firstOrder: fin.docOrder,
          hasAncMarkers: hasMarkers
        });
      }

      elToClass.set(fin.el, cls);
    }
  }

  // Handle SVG descendants that have non-presentation or state/media CSS rules
  const svgDescClasses = new Map(); // descEl -> { cls, svgClass, fin }
  const svgDescSigMap = new Map();
  for (let i = 0; i < allFins.length; i++) {
    const fin = allFins[i];
    if (!fin.isSvgDescendant) continue;
    if (!hasAnyDeclarations(fin)) continue;

    // Check if ALL declarations are simple base B0 self SVG presentation attributes (no var(), no important, no media/states)
    let onlyPresentationAttrs = true;
    for (let b = 1; b < fin.compressedBands.length; b++) {
      if (fin.compressedBands[b].size > 0) { onlyPresentationAttrs = false; break; }
    }
    if (fin.compressedLeftover && fin.compressedLeftover.length > 0) onlyPresentationAttrs = false;
    if (onlyPresentationAttrs) {
      for (const [tKey, pMap] of fin.compressedBands[0].entries()) {
        if (tKey !== 'self') { onlyPresentationAttrs = false; break; }
        for (const [p, e] of pMap.entries()) {
          if (!SVG_PRESENTATION_ATTRS.has(p) || e.important || (e.value && e.value.indexOf('var(') !== -1)) {
            onlyPresentationAttrs = false;
            break;
          }
        }
        if (!onlyPresentationAttrs) break;
      }
    }

    if (onlyPresentationAttrs) {
      // Stored as presentation attrs on the SVG descendant in emit-html.js
      fin.svgPresentationAttrs = fin.compressedBands[0].get('self') || null;
      continue;
    }

    // Needs a CSS rule nested under owning SVG's class: .{svgClass} .{descClass}
    const svgClass = elToClass.get(fin.owningSvg);
    if (!svgClass) continue;
    const sigStr = canonicalStringify({
      b: fin.compressedBands.map(tm => serializeTargetMap(tm, null)),
      l: fin.compressedLeftover && fin.compressedLeftover.length > 0 ? fin.compressedLeftover : null
    });
    const key = svgClass + '::' + sigStr;
    let descCls = svgDescSigMap.get(key);
    if (!descCls) {
      descCls = prefix + 'svgp-' + hashBase36(key, 5);
      svgDescSigMap.set(key, descCls);
      svgDescClasses.set(descCls, { className: descCls, svgClass, fin });
    }
    elToClass.set(fin.el, descCls);
  }

  // Ordered list of synthesized classes (document order of first use)
  const orderedClasses = Array.from(classRegistry.values()).sort((a, b) => a.firstOrder - b.firstOrder);

  return {
    tempRootClass,
    elToClass,
    orderedClasses,
    svgDescClasses: Array.from(svgDescClasses.values())
  };
}

function canonicalFinOwnSig(fin, bands) {
  const bArr = [];
  for (let b = 0; b < bands.length; b++) {
    const tm = fin.compressedBands[b];
    if (!tm || tm.size === 0) {
      bArr.push(null);
      continue;
    }
    const keys = Array.from(tm.keys()).filter(k => !k.startsWith('ctx:')).sort(compareTargetKeysForEmit);
    if (keys.length === 0) {
      bArr.push(null);
      continue;
    }
    const obj = {};
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      const decl = formatDeclList(tm.get(k));
      if (decl) obj[k] = decl;
    }
    bArr.push(Object.keys(obj).length > 0 ? obj : null);
  }
  const lArr = [];
  if (fin.compressedLeftover && fin.compressedLeftover.length > 0) {
    for (let k = 0; k < fin.compressedLeftover.length; k++) {
      const it = fin.compressedLeftover[k];
      if (it.targetKey && it.targetKey.startsWith('ctx:')) continue;
      lArr.push([it.mediaKey || '', it.targetKey || 'self', it.prop, it.important ? it.value + '!' : it.value]);
    }
  }
  return canonicalStringify({ b: bArr, l: lArr.length > 0 ? lArr : null, f: fin.needsFormControlWrapperContents ? 1 : null });
}

function formatCleanSemanticStem(entry) {
  const raw = entry.semantic || 'el';
  if (entry.isModifier && raw.indexOf('--') !== -1) {
    const idx = raw.indexOf('--');
    const left = sanitizeSemantic(raw.slice(0, idx)) || 'comp';
    const right = sanitizeSemantic(raw.slice(idx + 2)) || 'mod';
    return left + '--' + right;
  }
  return sanitizeSemantic(raw) || 'el';
}

function finalizeContentHashedNames(synth, bands, options) {
  const prefix = (options && options.prefix) || 'ohc-';
  const ordered = synth.orderedClasses || [];
  const svgDescs = synth.svgDescClasses || [];

  const ownSigByOld = new Map();
  const ownHashByOld = new Map();
  ownHashByOld.set(synth.tempRootClass, 'ROOT');

  for (let i = 0; i < ordered.length; i++) {
    const entry = ordered[i];
    const sig = canonicalFinOwnSig(entry.fin, bands);
    ownSigByOld.set(entry.className, sig);
    ownHashByOld.set(entry.className, hashBase36(sig, 8));
  }

  // Index incoming & outgoing ctx rules per old class name
  const incomingCtxByOld = new Map(); // oldSubjName -> Array<string>
  const outgoingCtxByOldAnc = new Map(); // oldAncName -> Array<{ subjOldName, keyPrefix, declSig }>

  for (let i = 0; i < ordered.length; i++) {
    const entry = ordered[i];
    const fin = entry.fin;
    if (!fin.ctxMeta || fin.ctxMeta.size === 0) continue;

    const inList = [];
    for (let b = 0; b < bands.length; b++) {
      const tm = fin.compressedBands[b];
      if (!tm) continue;
      for (const [tKey, pMap] of tm.entries()) {
        if (!tKey.startsWith('ctx:')) continue;
        const meta = fin.ctxMeta.get(tKey);
        if (!meta) continue;
        const rawAnc = synth.elToClass.get(meta.ancEl);
        if (!rawAnc) continue;
        const ancOld = rawAnc.split(/\s+/)[0];
        const declSig = formatDeclList(pMap);
        if (!declSig) continue;
        const ancOwnHash = ownHashByOld.get(ancOld) || ancOld;
        inList.push('b' + b + '|' + ancOwnHash + '|' + meta.ancDyn + '|' + meta.comb + '|' + (meta.subjectSuffix || '') + '|' + declSig);
        let outArr = outgoingCtxByOldAnc.get(ancOld);
        if (!outArr) { outArr = []; outgoingCtxByOldAnc.set(ancOld, outArr); }
        outArr.push({
          subjOldName: entry.className,
          keyPrefix: 'b' + b + '|' + meta.ancDyn + '|' + meta.comb + '|' + (meta.subjectSuffix || ''),
          declSig
        });
      }
    }
    if (fin.compressedLeftover && fin.compressedLeftover.length > 0) {
      for (let k = 0; k < fin.compressedLeftover.length; k++) {
        const it = fin.compressedLeftover[k];
        if (!it.targetKey || !it.targetKey.startsWith('ctx:')) continue;
        const meta = fin.ctxMeta.get(it.targetKey);
        if (!meta) continue;
        const rawAnc = synth.elToClass.get(meta.ancEl);
        if (!rawAnc) continue;
        const ancOld = rawAnc.split(/\s+/)[0];
        const ancOwnHash = ownHashByOld.get(ancOld) || ancOld;
        const valSig = it.prop + ':' + (it.important ? it.value + '!' : it.value);
        inList.push('l|' + (it.mediaKey || '') + '|' + ancOwnHash + '|' + meta.ancDyn + '|' + meta.comb + '|' + (meta.subjectSuffix || '') + '|' + valSig);
        let outArr = outgoingCtxByOldAnc.get(ancOld);
        if (!outArr) { outArr = []; outgoingCtxByOldAnc.set(ancOld, outArr); }
        outArr.push({
          subjOldName: entry.className,
          keyPrefix: 'l|' + (it.mediaKey || '') + '|' + meta.ancDyn + '|' + meta.comb + '|' + (meta.subjectSuffix || ''),
          declSig: valSig
        });
      }
    }
    if (inList.length > 0) {
      inList.sort();
      incomingCtxByOld.set(entry.className, inList);
    }
  }

  // Finalize SVG descendant class names first and index them under their owning SVG class
  const svgDescFinalByOld = new Map();
  const outgoingSvgByOldSvg = new Map();
  const usedSvgDescNames = new Map(); // finalDescName -> sig

  for (let i = 0; i < svgDescs.length; i++) {
    const item = svgDescs[i];
    const svgOwnHash = ownHashByOld.get(item.svgClass) || '';
    const descSig = canonicalFinOwnSig(item.fin, bands) + '|svg:' + svgOwnHash;
    const hFull = hashBase36(descSig, 10);
    let len = 5;
    let finalDesc = prefix + 'svgp-' + hFull.slice(0, len);
    while (usedSvgDescNames.has(finalDesc) && usedSvgDescNames.get(finalDesc) !== descSig && len < hFull.length) {
      len++;
      finalDesc = prefix + 'svgp-' + hFull.slice(0, len);
    }
    usedSvgDescNames.set(finalDesc, descSig);
    svgDescFinalByOld.set(item.className, finalDesc);
    let outSvg = outgoingSvgByOldSvg.get(item.svgClass);
    if (!outSvg) { outSvg = []; outgoingSvgByOldSvg.set(item.svgClass, outSvg); }
    outSvg.push(finalDesc + '|' + descSig);
  }

  // Stabilize final content-hashed class names (DAG fixpoint: leaf subjects -> ancestors)
  let finalNameByOld = new Map();
  let fullSigByOld = new Map();
  for (let pass = 0; pass < 6; pass++) {
    const nextFinal = new Map();
    const nextFullSig = new Map();
    const usedBySig = new Map(); // candidateName -> fullSig
    let changed = false;

    for (let i = 0; i < ordered.length; i++) {
      const entry = ordered[i];
      const oldName = entry.className;
      const inCtx = incomingCtxByOld.get(oldName) || null;
      const rawOutCtx = outgoingCtxByOldAnc.get(oldName);
      let outCtx = null;
      if (rawOutCtx && rawOutCtx.length > 0) {
        outCtx = rawOutCtx.map(x => {
          const subjFinal = finalNameByOld.get(x.subjOldName) || ownHashByOld.get(x.subjOldName) || x.subjOldName;
          return x.keyPrefix + '|' + subjFinal + '|' + x.declSig;
        }).sort();
      }
      const rawOutSvg = outgoingSvgByOldSvg.get(oldName);
      const outSvg = rawOutSvg && rawOutSvg.length > 0 ? rawOutSvg.slice().sort() : null;

      const fullSig = canonicalStringify({
        o: ownSigByOld.get(oldName),
        i: inCtx,
        x: outCtx,
        s: outSvg
      });

      const stem = formatCleanSemanticStem(entry);
      const hFull = hashBase36(fullSig, 10);
      let len = 5;
      let cand = prefix + stem + '-' + hFull.slice(0, len);
      while (usedBySig.has(cand) && usedBySig.get(cand) !== fullSig && len < hFull.length) {
        len++;
        cand = prefix + stem + '-' + hFull.slice(0, len);
      }
      usedBySig.set(cand, fullSig);
      nextFinal.set(oldName, cand);
      nextFullSig.set(oldName, fullSig);
      if (finalNameByOld.get(oldName) !== cand) {
        changed = true;
      }
    }

    finalNameByOld = nextFinal;
    fullSigByOld = nextFullSig;
    if (!changed) break;
  }

  // Apply final names & deduplicate identical classes (keep earliest firstOrder)
  const deduped = [];
  const seenFinal = new Set();
  for (let i = 0; i < ordered.length; i++) {
    const entry = ordered[i];
    const oldName = entry.className;
    const finalName = finalNameByOld.get(oldName) || oldName;
    entry.className = finalName;
    entry.signature = fullSigByOld.get(oldName) || entry.signature;
    if (!seenFinal.has(finalName)) {
      seenFinal.add(finalName);
      deduped.push(entry);
    }
  }
  synth.orderedClasses = deduped;

  // Remap elToClass (handles single classes, split "base mod" pairs, and SVG descendant classes)
  for (const [el, rawCls] of Array.from(synth.elToClass.entries())) {
    if (!rawCls || rawCls === synth.tempRootClass) continue;
    const parts = rawCls.split(/\s+/).filter(Boolean);
    const mapped = [];
    for (let i = 0; i < parts.length; i++) {
      const tok = parts[i];
      const next = finalNameByOld.get(tok) || svgDescFinalByOld.get(tok) || tok;
      if (mapped.indexOf(next) === -1) mapped.push(next);
    }
    synth.elToClass.set(el, mapped.join(' '));
  }

  // Remap svgDescClasses
  const dedupedSvg = [];
  const seenSvgKey = new Set();
  for (let i = 0; i < svgDescs.length; i++) {
    const item = svgDescs[i];
    item.className = svgDescFinalByOld.get(item.className) || item.className;
    item.svgClass = finalNameByOld.get(item.svgClass) || item.svgClass;
    const k = item.svgClass + '::' + item.className;
    if (!seenSvgKey.has(k)) {
      seenSvgKey.add(k);
      dedupedSvg.push(item);
    }
  }
  synth.svgDescClasses = dedupedSvg;
}
