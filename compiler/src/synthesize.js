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
  const sortedNames = Array.from(referencedKf).sort();

  for (let i = 0; i < sortedNames.length; i++) {
    const oldName = sortedNames[i];
    const kf = keyframes.get(oldName);
    const bodyOnly = kf.cssText.replace(/^@(?:-webkit-|-moz-|-o-)?keyframes\s+[^\s{]+/i, '').trim();
    const newName = prefix + 'kf-' + hashBase36(bodyOnly, 5);
    renameMap.set(oldName, newName);
    const rewrittenCss = '@keyframes ' + newName + ' ' + bodyOnly;
    usedKfList.push({ oldName, newName, cssText: rewrittenCss });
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
        m: hasMarkers ? Array.from(markers).sort() : null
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
        let candidate = prefix + semantic;
        let suffix = 2;
        while (usedNames.has(candidate) && usedNames.get(candidate) !== sigStr) {
          candidate = prefix + semantic + '-' + (suffix++);
        }
        cls = candidate;
        sigToClass.set(sigStr, cls);
        usedNames.set(cls, sigStr);
        classRegistry.set(cls, {
          className: cls,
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
