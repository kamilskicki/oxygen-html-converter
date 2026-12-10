// OHC Compiler - Output Quality Passes (e) Semantic Context Naming, (f) Conservative Component/Modifier Split, (c) Token Extraction

const ANIM_HOOK_CLASS_RE = /^(?:reveal|stagger-\d+|delay-\d+|fade-in(?:-[a-z]+)?|slide-(?:up|down|left|right)|animate-[a-z0-9-]+|aos-[a-z0-9-]+|wow|scroll-reveal|animate-on-scroll)$/i;

const LANDMARK_TAG_NAME = {
  nav: 'nav',
  header: 'header',
  footer: 'footer',
  aside: 'sidebar',
  form: 'form',
  article: 'article'
};

function findLandmarkContext(el) {
  const docBody = SAFE_DOM.body(document);
  const docEl = SAFE_DOM.docEl(document);
  let cur = el ? SAFE_DOM.parentEl(el) : null;
  let depth = 0;
  while (cur && cur !== docBody && cur !== docEl && depth < 12) {
    const tag = SAFE_DOM.tagName(cur).toLowerCase();
    const role = (SAFE_DOM.getAttr(cur, 'role') || '').toLowerCase();
    if (role === 'navigation') return 'nav';
    if (role === 'banner') return 'header';
    if (role === 'contentinfo') return 'footer';
    if (role === 'dialog') return 'modal';
    if (LANDMARK_TAG_NAME[tag]) return LANDMARK_TAG_NAME[tag];
    if (tag === 'section' || tag === 'main') {
      const id = SAFE_DOM.getAttr(cur, 'id') || '';
      if (id) {
        const cleanId = sanitizeSemantic(id);
        if (cleanId && cleanId.length <= 14) return cleanId;
      }
      if (tag === 'section' && SAFE_DOM.elQS(cur, 'h1')) {
        return 'hero';
      }
      // Check if ancestor has an authored non-utility semantic class (like `card` or `hero`)
      const cls = (SAFE_DOM.getAttr(cur, 'class') || '').trim().split(/\s+/);
      for (let i = 0; i < cls.length; i++) {
        if (!isUtilityOrStateClass(cls[i]) && !ANIM_HOOK_CLASS_RE.test(cls[i])) {
          const s = sanitizeSemantic(cls[i]);
          if (s && s.length <= 14) return s;
        }
      }
      if (tag === 'section') return 'section';
    }
    cur = SAFE_DOM.parentEl(cur);
    depth++;
  }
  return '';
}

function deriveRoleFromElementAndStyle(el, fin) {
  const tag = SAFE_DOM.tagName(el).toLowerCase() || 'div';
  const b0Self = (fin && fin.compressedBands && fin.compressedBands[0])
    ? fin.compressedBands[0].get('self')
    : null;

  function valOf(prop) {
    if (!b0Self) return '';
    const e = b0Self.get(prop);
    return e ? String(e.value || '') : '';
  }

  const disp = valOf('display');
  const pos = valOf('position');
  const bg = valOf('background-color');
  const bgi = valOf('background-image');
  const hasVisibleBg = Boolean(
    (bg && bg !== 'transparent' && bg !== 'rgba(0, 0, 0, 0)' && bg !== 'initial') ||
    (bgi && bgi !== 'none' && bgi !== 'initial')
  );
  const hasBorder = Boolean(
    valOf('border-top-width') || valOf('border-bottom-width') ||
    valOf('border-left-width') || valOf('border-right-width') ||
    valOf('border')
  );
  const hasPad = Boolean(
    valOf('padding-top') || valOf('padding-left') || valOf('padding-right') || valOf('padding-bottom') || valOf('padding')
  );
  const hasRadius = Boolean(valOf('border-top-left-radius') || valOf('border-radius'));
  const hasShadow = Boolean(valOf('box-shadow') && valOf('box-shadow') !== 'none');
  const ff = valOf('font-family').toLowerCase();

  if (ff.includes('material symbols') || ff.includes('material icons') || ff.includes('font awesome')) {
    return 'icon';
  }
  if (tag === 'h1') return 'title';
  if (tag === 'h2') return 'heading';
  if (tag === 'h3' || tag === 'h4' || tag === 'h5' || tag === 'h6') return 'subheading';
  if (tag === 'p') {
    const fs = parseFloat(valOf('font-size'));
    return (Number.isFinite(fs) && fs >= 18) ? 'lead' : 'text';
  }
  if (tag === 'a') {
    if ((hasVisibleBg || hasBorder) && hasPad && (disp.includes('flex') || disp === 'inline-block')) {
      return 'btn';
    }
    return 'link';
  }
  if (tag === 'button') return 'btn';
  if (tag === 'img') {
    const alt = (SAFE_DOM.getAttr(el, 'alt') || '').toLowerCase();
    const src = (SAFE_DOM.getAttr(el, 'src') || '').toLowerCase();
    if (alt.includes('logo') || src.includes('logo')) return 'logo';
    const r = valOf('border-top-left-radius');
    if (r === '9999px' || r === '50%') return 'avatar';
    return 'image';
  }
  if (tag === 'svg') return 'icon';
  if (tag === 'span') {
    if ((hasVisibleBg || hasBorder) && hasRadius && hasPad) return 'badge';
    return 'label';
  }
  if (tag === 'ul' || tag === 'ol') return 'list';
  if (tag === 'li') return 'list-item';
  if (tag === 'input' || tag === 'textarea' || tag === 'select') return 'field';

  if (tag === 'div') {
    if (disp === 'grid' || disp === 'inline-grid') return 'grid';
    if (pos === 'absolute' || pos === 'fixed') {
      const pe = valOf('pointer-events');
      if (pe === 'none' || (valOf('top') === '0px' && valOf('left') === '0px')) return 'overlay';
      return 'floating';
    }
    const maxW = valOf('max-width');
    const ml = valOf('margin-left');
    const mr = valOf('margin-right');
    if (maxW && maxW !== 'none' && ml === 'auto' && mr === 'auto') {
      return 'container';
    }
    const w = parseFloat(valOf('width'));
    const h = parseFloat(valOf('height'));
    if (Number.isFinite(h) && h <= 2 && !Number.isFinite(w)) return 'divider';
    if (Number.isFinite(w) && Number.isFinite(h) && w <= 72 && h <= 72 && Math.abs(w - h) <= 4 && (hasRadius || hasVisibleBg || hasBorder)) {
      return 'icon-box';
    }
    if ((hasVisibleBg || hasBorder || hasShadow) && (hasPad || hasRadius)) {
      return 'card';
    }
    if (disp === 'flex' || disp === 'inline-flex') {
      const dir = valOf('flex-direction');
      if (dir === 'column' || dir === 'column-reverse') return 'stack';
      return 'row';
    }
    // Check if child of a grid/flex parent
    const parentEl = SAFE_DOM.parentEl(el);
    const parentTag = parentEl ? SAFE_DOM.tagName(parentEl).toLowerCase() : '';
    if (parentTag === 'section' || parentTag === 'main') return 'inner';
    return 'group';
  }

  return ROLE_BY_TAG[tag] || 'panel';
}

function deriveContextSemanticName(el, fin) {
  if (!el) return 'panel';

  // 1. Prefer authored semantic (non-utility, non-state, non-animation-hook) class
  const classList = (SAFE_DOM.getAttr(el, 'class') || '').trim().split(/\s+/).filter(Boolean);
  let bestSemantic = '';
  let fallbackHook = '';
  for (let i = 0; i < classList.length; i++) {
    const c = classList[i];
    if (isUtilityOrStateClass(c)) continue;
    if (ANIM_HOOK_CLASS_RE.test(c)) {
      if (!fallbackHook) fallbackHook = c;
      continue;
    }
    if (c.length > bestSemantic.length) bestSemantic = c;
  }
  if (bestSemantic) {
    const s = sanitizeSemantic(bestSemantic);
    if (s) return s;
  }

  // 2. Else element id
  const id = SAFE_DOM.getAttr(el, 'id') || '';
  if (id) {
    const s = sanitizeSemantic(id);
    if (s) return s;
  }

  // 3. Else role + landmark context (eliminates generic `box-*` on Tailwind pages)
  const role = deriveRoleFromElementAndStyle(el, fin);
  const tag = SAFE_DOM.tagName(el).toLowerCase();
  if (tag === 'header' || tag === 'footer' || tag === 'nav' || tag === 'main' || tag === 'section' || tag === 'aside' || tag === 'form') {
    if (tag === 'section' && SAFE_DOM.elQS(el, 'h1')) return 'hero';
    return sanitizeSemantic(tag) || role;
  }

  const landmark = findLandmarkContext(el);
  if (landmark && landmark !== role && !role.startsWith(landmark + '-')) {
    const combined = sanitizeSemantic(landmark + '-' + role);
    if (combined) return combined;
  }

  if (fallbackHook) {
    const s = sanitizeSemantic(role + '-' + fallbackHook);
    if (s) return s;
  }
  return sanitizeSemantic(role) || 'panel';
}

// ===== Pass (f): Conservative Component + Modifier Split =====

function getPropFamily(prop) {
  if (prop.startsWith('--')) return prop;
  if (prop === 'padding' || prop.startsWith('padding-')) return 'padding';
  if (prop === 'margin' || prop.startsWith('margin-')) return 'margin';
  if (prop === 'border-radius' || /^border-(?:top|bottom)-(?:left|right)-radius$/.test(prop)) return 'border-radius';
  if (prop === 'border' || prop.startsWith('border-')) return 'border';
  if (prop === 'top' || prop === 'right' || prop === 'bottom' || prop === 'left' || prop === 'inset' || prop.startsWith('inset-')) return 'inset';
  if (prop === 'gap' || prop === 'row-gap' || prop === 'column-gap') return 'gap';
  if (prop === 'overflow' || prop === 'overflow-x' || prop === 'overflow-y') return 'overflow';
  if (prop === 'background' || prop.startsWith('background-')) return 'background';
  if (prop === 'flex' || prop.startsWith('flex-')) return 'flex';
  if (prop === 'outline' || prop.startsWith('outline-')) return 'outline';
  if (prop === 'text-decoration' || prop.startsWith('text-decoration-')) return 'text-decoration';
  if (prop === 'transition' || prop.startsWith('transition-')) return 'transition';
  if (prop === 'animation' || prop.startsWith('animation-')) return 'animation';
  if (prop.startsWith('grid-column') || prop.startsWith('grid-row') || prop === 'grid-area') return 'grid-placement';
  return prop;
}

function isClassEligibleForSplit(entry) {
  const fin = entry.fin;
  if (!fin || fin.isRoot || fin.isSvgDescendant) return false;
  if (fin.compressedLeftover && fin.compressedLeftover.length > 0) return false;
  if (fin.needsFormControlWrapperContents) return false;
  if (entry.hasAncMarkers) return false;

  let declCount = 0;
  for (let b = 0; b < fin.compressedBands.length; b++) {
    for (const [tKey, pMap] of fin.compressedBands[b].entries()) {
      if (tKey.startsWith('ctx:')) return false;
      for (const [, e] of pMap.entries()) {
        if (e.isVarShorthand || e.afterShorthand) return false;
        declCount++;
      }
    }
  }
  return declCount >= 4;
}

function buildFamilyProfile(fin, bands) {
  // Group ALL declarations across ALL bands and targets by property family so families are atomic & order-proof
  const families = new Map(); // family -> { sig: string, declCount: number, items: Array<{b, tKey, prop, entry}> }
  let totalDecls = 0;

  for (let b = 0; b < bands.length; b++) {
    for (const [tKey, pMap] of fin.compressedBands[b].entries()) {
      for (const [prop, entry] of pMap.entries()) {
        const fam = getPropFamily(prop);
        let rec = families.get(fam);
        if (!rec) { rec = { items: [], declCount: 0, sig: '' }; families.set(fam, rec); }
        rec.items.push({ b, tKey, prop, entry });
        rec.declCount++;
        totalDecls++;
      }
    }
  }

  for (const [, rec] of families.entries()) {
    rec.items.sort((a, b) => {
      if (a.b !== b.b) return a.b - b.b;
      if (a.tKey !== b.tKey) return a.tKey < b.tKey ? -1 : 1;
      return a.prop < b.prop ? -1 : (a.prop > b.prop ? 1 : 0);
    });
    rec.sig = rec.items.map(it => it.b + '|' + it.tKey + '|' + it.prop + ':' + it.entry.value + (it.entry.important ? '!' : '')).join(';');
  }

  return { families, totalDecls };
}

function makeSubsetFin(srcFin, bands, keepFamilyPredicate) {
  const compressedBands = bands.map(() => new Map());
  let declCount = 0;
  for (let b = 0; b < bands.length; b++) {
    for (const [tKey, pMap] of srcFin.compressedBands[b].entries()) {
      const outP = new Map();
      for (const [prop, entry] of pMap.entries()) {
        if (keepFamilyPredicate(getPropFamily(prop))) {
          outP.set(prop, { ...entry });
          declCount++;
        }
      }
      if (outP.size > 0) compressedBands[b].set(tKey, outP);
    }
  }
  return {
    el: srcFin.el,
    docOrder: srcFin.docOrder,
    isSvgDescendant: false,
    owningSvg: null,
    isRoot: false,
    tag: srcFin.tag,
    inputType: srcFin.inputType,
    ctxMeta: new Map(),
    compressedBands,
    compressedLeftover: [],
    declCount
  };
}

function splitComponentModifiers(synth, bands, options, reportData) {
  const prefix = (options && options.prefix) || 'ohc-';
  const eligible = [];
  for (let i = 0; i < synth.orderedClasses.length; i++) {
    const entry = synth.orderedClasses[i];
    if (!isClassEligibleForSplit(entry)) continue;
    const profile = buildFamilyProfile(entry.fin, bands);
    if (profile.totalDecls >= 4) {
      eligible.push({ entry, profile });
    }
  }
  if (eligible.length < 2) return;

  // Map className -> list of DOM elements using it
  const elsByClass = new Map();
  for (const [el, cls] of synth.elToClass.entries()) {
    let arr = elsByClass.get(cls);
    if (!arr) { arr = []; elsByClass.set(cls, arr); }
    arr.push(el);
  }

  const usedClassNames = new Set();
  for (let i = 0; i < synth.orderedClasses.length; i++) usedClassNames.add(synth.orderedClasses[i].className);
  usedClassNames.add(synth.tempRootClass);

  function allocName(baseStem) {
    const clean = sanitizeSemantic(baseStem) || 'component';
    let cand = prefix + clean;
    let n = 2;
    while (usedClassNames.has(cand)) {
      cand = prefix + clean + '-' + (n++);
    }
    usedClassNames.add(cand);
    return cand;
  }

  function intersectFamilies(famMap, otherProfile) {
    const inter = new Map();
    let count = 0;
    for (const [fam, rec] of famMap.entries()) {
      const o = otherProfile.families.get(fam);
      if (o && o.sig === rec.sig) {
        inter.set(fam, rec);
        count += rec.declCount;
      }
    }
    return { inter, count };
  }

  // Sort eligible by totalDecls descending so larger component cores seed first
  const candidates = eligible.slice().sort((a, b) => b.profile.totalDecls - a.profile.totalDecls || a.entry.firstOrder - b.entry.firstOrder);
  const consumed = new Set();
  const splitGroups = [];

  for (let i = 0; i < candidates.length; i++) {
    const seed = candidates[i];
    if (consumed.has(seed.entry.className)) continue;

    // Gather compatible peers sharing >= 70% declarations with seed
    const peers = [];
    for (let j = 0; j < candidates.length; j++) {
      if (i === j) continue;
      const other = candidates[j];
      if (consumed.has(other.entry.className)) continue;
      const { count } = intersectFamilies(seed.profile.families, other.profile);
      if (count >= 3 && (count / seed.profile.totalDecls) >= 0.70 && (count / other.profile.totalDecls) >= 0.70) {
        peers.push({ item: other, overlap: count });
      }
    }
    if (peers.length < 1) continue;

    // Sort peers by highest overlap first and greedily add while strict intersection stays >= 70% of EVERY member
    peers.sort((a, b) => b.overlap - a.overlap || a.item.entry.firstOrder - b.item.entry.firstOrder);
    const group = [seed];
    let curInter = seed.profile.families;
    let curInterDecls = seed.profile.totalDecls;

    for (let p = 0; p < peers.length; p++) {
      const cand = peers[p].item;
      const next = intersectFamilies(curInter, cand.profile);
      if (next.count < 3) continue;
      let allMeet70 = (next.count / cand.profile.totalDecls) >= 0.70;
      if (allMeet70) {
        for (let g = 0; g < group.length; g++) {
          if ((next.count / group[g].profile.totalDecls) < 0.70) {
            allMeet70 = false;
            break;
          }
        }
      }
      if (allMeet70) {
        group.push(cand);
        curInter = next.inter;
        curInterDecls = next.count;
      }
    }

    const meetsGroupThreshold = (group.length >= 3 && curInterDecls >= 3) || (group.length === 2 && curInterDecls >= 5);
    if (meetsGroupThreshold) {
      // Only commit if splitting actually saves declarations (common core × (k-1) > overhead)
      const sharedSet = new Set(curInter.keys());
      for (let g = 0; g < group.length; g++) consumed.add(group[g].entry.className);
      splitGroups.push({ group, sharedSet, sharedDecls: curInterDecls });
    }
  }

  if (splitGroups.length === 0) return;

  const replacedNames = new Set();
  const addedEntries = [];
  const modSigToClass = new Map(); // deduplicate identical modifiers across groups!

  for (let s = 0; s < splitGroups.length; s++) {
    const { group, sharedSet } = splitGroups[s];
    // Sort group by document order of first use
    group.sort((a, b) => a.entry.firstOrder - b.entry.firstOrder);

    // Derive shared base semantic stem from the most common semantic in group
    const stemCounts = new Map();
    for (let g = 0; g < group.length; g++) {
      const rawSem = group[g].entry.semantic || '';
      const fallbackName = group[g].entry.className;
      const withoutPrefix = fallbackName.startsWith(prefix) ? fallbackName.slice(prefix.length) : fallbackName;
      const stem = rawSem || withoutPrefix.replace(/-[a-z0-9]{4,8}$/, '');
      stemCounts.set(stem, (stemCounts.get(stem) || 0) + 1);
    }
    let bestStem = 'component';
    let bestCount = 0;
    for (const [st, cnt] of stemCounts.entries()) {
      if (cnt > bestCount) { bestCount = cnt; bestStem = st; }
    }

    // Reclaim group's old temporary class names
    for (let g = 0; g < group.length; g++) {
      usedClassNames.delete(group[g].entry.className);
      replacedNames.add(group[g].entry.className);
    }

    const baseClassName = allocName(bestStem);
    const baseFin = makeSubsetFin(group[0].entry.fin, bands, fam => sharedSet.has(fam));
    addedEntries.push({
      className: baseClassName,
      semantic: sanitizeSemantic(bestStem) || 'component',
      fin: baseFin,
      signature: 'comp:' + baseClassName,
      firstOrder: group[0].entry.firstOrder,
      isComponentBase: true
    });

    for (let g = 0; g < group.length; g++) {
      const oldEntry = group[g].entry;
      const modFin = makeSubsetFin(oldEntry.fin, bands, fam => !sharedSet.has(fam));
      const els = elsByClass.get(oldEntry.className) || [];

      if (modFin.declCount === 0) {
        // Exact match to shared core -> single class!
        for (let eIdx = 0; eIdx < els.length; eIdx++) {
          synth.elToClass.set(els[eIdx], baseClassName);
        }
        continue;
      }

      const modSig = canonicalStringify(modFin.compressedBands.map(tm => serializeTargetMap(tm, null)));
      let modClassName = modSigToClass.get(modSig);
      if (!modClassName) {
        // Name modifier nicely when only 1 property differs (e.g. `card-base--delay`), hashed later
        let modSuffix = 'mod';
        if (modFin.declCount === 1 && modFin.compressedBands[0].has('self')) {
          const onlyProp = Array.from(modFin.compressedBands[0].get('self').keys())[0];
          const shortProp = onlyProp.replace(/^transition-/, '').replace(/^animation-/, '').replace(/^background-/, 'bg-').replace(/^border-/, 'bd-');
          modSuffix = sanitizeSemantic(shortProp) || 'mod';
        }
        const modSemantic = (sanitizeSemantic(bestStem) || 'component') + '--' + modSuffix;
        let cand = baseClassName + '--' + modSuffix + '-' + hashBase36(modSig, 5);
        let bump = 6;
        while (usedClassNames.has(cand) && bump <= 10) {
          cand = baseClassName + '--' + modSuffix + '-' + hashBase36(modSig, bump++);
        }
        usedClassNames.add(cand);
        modClassName = cand;
        modSigToClass.set(modSig, modClassName);
        addedEntries.push({
          className: modClassName,
          semantic: modSemantic,
          fin: modFin,
          signature: 'mod:' + modSig,
          firstOrder: oldEntry.firstOrder + 0.001,
          isModifier: true
        });
      }

      const combinedCls = baseClassName + ' ' + modClassName;
      for (let eIdx = 0; eIdx < els.length; eIdx++) {
        synth.elToClass.set(els[eIdx], combinedCls);
      }
    }
  }

  synth.orderedClasses = synth.orderedClasses
    .filter(e => !replacedNames.has(e.className))
    .concat(addedEntries)
    .sort((a, b) => a.firstOrder - b.firstOrder);

  if (reportData) {
    reportData.optimizations = reportData.optimizations || {};
    reportData.optimizations.componentSplits = splitGroups.length;
    reportData.optimizations.classesMerged = replacedNames.size;
  }
}

// ===== Pass (c): Page-Scoped Token Extraction =====

const COLOR_TOKEN_PROPS = new Set([
  'color', 'background-color',
  'border-top-color', 'border-right-color', 'border-bottom-color', 'border-left-color',
  'outline-color', 'text-decoration-color', 'accent-color', 'caret-color', 'fill', 'stroke'
]);

const SPACE_TOKEN_PROPS = new Set([
  'padding-top', 'padding-right', 'padding-bottom', 'padding-left',
  'margin-top', 'margin-right', 'margin-bottom', 'margin-left',
  'row-gap', 'column-gap', 'gap'
]);

const RADIUS_TOKEN_PROPS = new Set([
  'border-top-left-radius', 'border-top-right-radius',
  'border-bottom-right-radius', 'border-bottom-left-radius'
]);

const CONCRETE_COLOR_RE = /^(?:#[0-9a-f]{3,8}|rgba?\([^()]+\)|hsla?\([^()]+\)|oklch\([^()]+\)|oklab\([^()]+\))$/i;
const CONCRETE_LEN_RE = /^(?:\d+(?:\.\d+)?|\.\d+)(?:px|rem)$/i;

function isTrivialTokenColor(val) {
  const s = val.replace(/\s+/g, '').toLowerCase();
  return s === 'transparent' || s === 'currentcolor' || s === 'inherit' || s === 'initial' || s === 'none' || s === 'rgba(0,0,0,0)';
}

function isTrivialTokenLen(val) {
  const s = val.trim().toLowerCase();
  return s === '0' || s === '0px' || s === '0rem' || s === 'auto' || s === 'normal' || s === 'none' || s === 'inherit' || s === 'initial';
}

function slugFromFontStack(stackVal) {
  const first = stackVal.split(',')[0].replace(/['"]/g, '').trim().toLowerCase();
  if (!first) return 'stack';
  if (first === 'ui-sans-serif' || first === 'system-ui' || first === 'sans-serif') return 'sans';
  if (first === 'ui-serif' || first === 'serif') return 'serif';
  if (first === 'ui-monospace' || first === 'monospace') return 'mono';
  return sanitizeSemantic(first) || 'stack';
}

function extractDesignTokens(rootFin, synth, bands, options, reportData) {
  const prefix = (options && options.prefix) || 'ohc-';
  const sourceVarNames = (options && options._sourceVarNames) || new Map();

  // Collect all CSS declaration maps across rootFin, orderedClasses, and svgDescClasses (never svgPresentationAttrs!)
  const ruleMaps = []; // { pMap, isRootBaseSelf }
  const leftoverItems = [];

  function registerFin(fin) {
    for (let b = 0; b < bands.length; b++) {
      for (const [tKey, pMap] of fin.compressedBands[b].entries()) {
        ruleMaps.push({ pMap, isRootBaseSelf: Boolean(fin.isRoot && b === 0 && tKey === 'self') });
      }
    }
    if (fin.compressedLeftover) {
      for (let k = 0; k < fin.compressedLeftover.length; k++) {
        leftoverItems.push(fin.compressedLeftover[k]);
      }
    }
  }

  registerFin(rootFin);
  for (let i = 0; i < synth.orderedClasses.length; i++) registerFin(synth.orderedClasses[i].fin);
  for (let i = 0; i < synth.svgDescClasses.length; i++) registerFin(synth.svgDescClasses[i].fin);

  // Collect existing custom properties so we never collide
  const existingVars = new Set();
  for (let i = 0; i < ruleMaps.length; i++) {
    for (const p of ruleMaps[i].pMap.keys()) {
      if (p.startsWith('--')) existingVars.add(p);
    }
  }

  // Count distinct rule-level occurrences per category (4 identical sides in 1 rule = 1 use!)
  const fontCounts = new Map(); // canonical -> { raw, count, isStack }
  const colorCounts = new Map(); // canonical -> { raw, count }
  const spaceCounts = new Map(); // canonical -> { raw, count }
  const radiusCounts = new Map(); // canonical -> { raw, count }

  function bump(map, key, raw, extra) {
    let rec = map.get(key);
    if (!rec) { rec = Object.assign({ raw, count: 0 }, extra || {}); map.set(key, rec); }
    rec.count++;
  }

  for (let i = 0; i < ruleMaps.length; i++) {
    const pMap = ruleMaps[i].pMap;
    const seenColorInRule = new Set();
    const seenSpaceInRule = new Set();
    const seenRadiusInRule = new Set();

    for (const [prop, entry] of pMap.entries()) {
      const val = entry && entry.value ? entry.value.trim() : '';
      if (!val || val.indexOf('var(') !== -1 || entry.isVarShorthand) continue;

      if (prop === 'font-family') {
        const key = val.replace(/\s+/g, ' ').toLowerCase();
        bump(fontCounts, key, val, { isStack: val.indexOf(',') !== -1 });
      } else if (COLOR_TOKEN_PROPS.has(prop) && !isTrivialTokenColor(val) && CONCRETE_COLOR_RE.test(val)) {
        const norm = normalizeSubstitutedColorSyntax(val).replace(/\s+/g, ' ');
        const key = norm.toLowerCase();
        if (!seenColorInRule.has(key)) {
          seenColorInRule.add(key);
          bump(colorCounts, key, norm);
        }
      } else if (SPACE_TOKEN_PROPS.has(prop) && !isTrivialTokenLen(val) && CONCRETE_LEN_RE.test(val)) {
        const key = val.toLowerCase();
        if (!seenSpaceInRule.has(key)) {
          seenSpaceInRule.add(key);
          bump(spaceCounts, key, val);
        }
      } else if (RADIUS_TOKEN_PROPS.has(prop) && !isTrivialTokenLen(val) && CONCRETE_LEN_RE.test(val)) {
        const key = val.toLowerCase();
        if (!seenRadiusInRule.has(key)) {
          seenRadiusInRule.add(key);
          bump(radiusCounts, key, val);
        }
      }
    }
  }

  for (let i = 0; i < leftoverItems.length; i++) {
    const it = leftoverItems[i];
    const val = it && it.value ? it.value.trim() : '';
    if (!val || val.indexOf('var(') !== -1 || it.isVarShorthand) continue;
    if (it.prop === 'font-family') {
      const key = val.replace(/\s+/g, ' ').toLowerCase();
      bump(fontCounts, key, val, { isStack: val.indexOf(',') !== -1 });
    } else if (COLOR_TOKEN_PROPS.has(it.prop) && !isTrivialTokenColor(val) && CONCRETE_COLOR_RE.test(val)) {
      const norm = normalizeSubstitutedColorSyntax(val).replace(/\s+/g, ' ');
      bump(colorCounts, norm.toLowerCase(), norm);
    } else if (SPACE_TOKEN_PROPS.has(it.prop) && !isTrivialTokenLen(val) && CONCRETE_LEN_RE.test(val)) {
      bump(spaceCounts, val.toLowerCase(), val);
    } else if (RADIUS_TOKEN_PROPS.has(it.prop) && !isTrivialTokenLen(val) && CONCRETE_LEN_RE.test(val)) {
      bump(radiusCounts, val.toLowerCase(), val);
    }
  }

  const existingVarValues = new Map();
  function allocVarName(desired, canonicalVal) {
    const clean = sanitizeSemantic(desired) || 'tok';
    const fullHash = hashBase36(canonicalVal, 10);
    let len = 5;
    let cand = '--' + prefix + clean + '-' + fullHash.slice(0, len);
    while (existingVars.has(cand) && existingVarValues.get(cand) !== canonicalVal && len < fullHash.length) {
      len++;
      cand = '--' + prefix + clean + '-' + fullHash.slice(0, len);
    }
    existingVars.add(cand);
    existingVarValues.set(cand, canonicalVal);
    return cand;
  }

  const fontTokenByKey = new Map();
  const colorTokenByKey = new Map();
  const spaceTokenByKey = new Map();
  const radiusTokenByKey = new Map();
  const tokenDefs = []; // { name, value }

  // 1. Font tokens (ALL concrete font-family values used >= 1 time to prevent Oxygen stack truncation,
  //    single-family `, sans-serif` mutation, and unintended Google variable-font auto-loading).
  //    Named purely by canonical font-stack content hash (never page-specific source var names) and
  //    emitted as reusable shared font-token classes (.ohc-ft-<hash>) on the root wrapper so multiple
  //    pages using the same font stack share ONE selector site-wide!
  const GENERIC_OR_KW_FONT_RE = /^(?:inherit|initial|unset|revert|revert-layer|sans-serif|serif|monospace|cursive|fantasy|system-ui|emoji|math|fangsong)$/i;
  const fontTokenClasses = [];
  const sortedFonts = Array.from(fontCounts.entries())
    .filter(([, rec]) => rec.isStack || !GENERIC_OR_KW_FONT_RE.test(rec.raw.trim()))
    .sort((a, b) => b[1].count - a[1].count || (a[0] < b[0] ? -1 : 1));
  for (let i = 0; i < sortedFonts.length; i++) {
    const [key, rec] = sortedFonts[i];
    const desired = 'font-' + slugFromFontStack(rec.raw);
    const varName = allocVarName(desired || 'font', 'font:' + key);
    fontTokenByKey.set(key, varName);
    const ftHash = hashBase36('ft:' + varName + ':' + key, 5);
    const ftClassName = prefix + 'ft-' + ftHash;
    fontTokenClasses.push({ className: ftClassName, varName, value: rec.raw });
  }

  // 2. Color tokens (used 3+ times across distinct rules, pure canonical content-hashed names)
  const sortedColors = Array.from(colorCounts.entries())
    .filter(([, rec]) => rec.count >= 3)
    .sort((a, b) => b[1].count - a[1].count || (a[0] < b[0] ? -1 : 1));
  for (let i = 0; i < sortedColors.length; i++) {
    const [key, rec] = sortedColors[i];
    const canonColor = typeof canonicalizeCssValue === 'function' ? canonicalizeCssValue('color', rec.raw) : rec.raw;
    const canonKey = canonColor.toLowerCase();
    const varName = allocVarName('color', 'color:' + canonKey);
    colorTokenByKey.set(key, varName);
    tokenDefs.push({ name: varName, value: canonColor });
  }

  // 3. Spacing tokens (used 3+ times across distinct rules, pure canonical content-hashed names)
  const sortedSpace = Array.from(spaceCounts.entries())
    .filter(([, rec]) => rec.count >= 3)
    .sort((a, b) => b[1].count - a[1].count || (a[0] < b[0] ? -1 : 1));
  for (let i = 0; i < sortedSpace.length; i++) {
    const [key, rec] = sortedSpace[i];
    const canonSpace = typeof canonicalizeCssValue === 'function' ? canonicalizeCssValue('padding-top', rec.raw) : rec.raw;
    const canonKey = canonSpace.toLowerCase();
    const varName = allocVarName('space', 'space:' + canonKey);
    spaceTokenByKey.set(key, varName);
    tokenDefs.push({ name: varName, value: canonSpace });
  }

  // 4. Radius tokens (used 3+ times across distinct rules, pure canonical content-hashed names)
  const sortedRadii = Array.from(radiusCounts.entries())
    .filter(([, rec]) => rec.count >= 3)
    .sort((a, b) => b[1].count - a[1].count || (a[0] < b[0] ? -1 : 1));
  for (let i = 0; i < sortedRadii.length; i++) {
    const [key, rec] = sortedRadii[i];
    const canonRad = typeof canonicalizeCssValue === 'function' ? canonicalizeCssValue('border-top-left-radius', rec.raw) : rec.raw;
    const canonKey = canonRad.toLowerCase();
    const varName = allocVarName('radius', 'radius:' + canonKey);
    radiusTokenByKey.set(key, varName);
    tokenDefs.push({ name: varName, value: canonRad });
  }

  synth.fontTokenClasses = fontTokenClasses;

  if (tokenDefs.length === 0 && fontTokenClasses.length === 0) return;

  // Declare non-font page tokens on rootFin base self rule (page-scoped, never :root)
  if (tokenDefs.length > 0) {
    let rootSelf = rootFin.compressedBands[0].get('self');
    if (!rootSelf) {
      rootSelf = new Map();
      rootFin.compressedBands[0].set('self', rootSelf);
    }
    for (let i = 0; i < tokenDefs.length; i++) {
      rootSelf.set(tokenDefs[i].name, {
        value: tokenDefs[i].value,
        important: false,
        isVarShorthand: false,
        afterShorthand: false
      });
    }
  }

  function maybeReplace(prop, entry) {
    if (!entry || !entry.value || entry.isVarShorthand || entry.value.indexOf('var(') !== -1) return;
    const val = entry.value.trim();
    if (prop === 'font-family') {
      const tok = fontTokenByKey.get(val.replace(/\s+/g, ' ').toLowerCase());
      if (tok) entry.value = 'var(' + tok + ')';
    } else if (COLOR_TOKEN_PROPS.has(prop)) {
      const key = normalizeSubstitutedColorSyntax(val).replace(/\s+/g, ' ').toLowerCase();
      const tok = colorTokenByKey.get(key);
      if (tok) entry.value = 'var(' + tok + ')';
    } else if (SPACE_TOKEN_PROPS.has(prop)) {
      const tok = spaceTokenByKey.get(val.toLowerCase());
      if (tok) entry.value = 'var(' + tok + ')';
    } else if (RADIUS_TOKEN_PROPS.has(prop)) {
      const tok = radiusTokenByKey.get(val.toLowerCase());
      if (tok) entry.value = 'var(' + tok + ')';
    }
  }

  for (let i = 0; i < ruleMaps.length; i++) {
    for (const [prop, entry] of ruleMaps[i].pMap.entries()) {
      if (prop.startsWith('--')) continue;
      maybeReplace(prop, entry);
    }
  }
  for (let i = 0; i < leftoverItems.length; i++) {
    if (!leftoverItems[i].prop.startsWith('--')) {
      maybeReplace(leftoverItems[i].prop, leftoverItems[i]);
    }
  }

  if (reportData) {
    reportData.optimizations = reportData.optimizations || {};
    reportData.optimizations.tokens = {
      fonts: fontTokenByKey.size,
      colors: colorTokenByKey.size,
      spacing: spaceTokenByKey.size,
      radii: radiusTokenByKey.size,
      total: tokenDefs.length + fontTokenClasses.length
    };
  }
}

// ===== Pass (g): Deterministic Cross-Page Shared Utility Extraction (CSS-A) =====

const SHORT_FAMILY_SLUG = {
  display: 'disp',
  position: 'pos',
  padding: 'pad',
  margin: 'mar',
  'border-radius': 'rad',
  border: 'bd',
  inset: 'ins',
  gap: 'gap',
  overflow: 'ovf',
  background: 'bg',
  flex: 'flex',
  outline: 'out',
  'text-decoration': 'td',
  transition: 'tr',
  animation: 'anim',
  'grid-placement': 'gp',
  color: 'col',
  'font-family': 'ff',
  'font-size': 'fs',
  'font-weight': 'fw',
  'line-height': 'lh',
  'letter-spacing': 'ls',
  'text-align': 'ta',
  'text-transform': 'tt',
  'align-items': 'ai',
  'justify-content': 'jc',
  'box-shadow': 'sh',
  cursor: 'cur',
  width: 'w',
  height: 'h',
  'max-width': 'mw',
  'white-space': 'ws',
  'pointer-events': 'pe',
  'z-index': 'z',
  opacity: 'op',
  transform: 'tf'
};

const UNIVERSAL_UTILITY_DECLS = new Set([
  'display:flex',
  'display:inline-flex',
  'display:grid',
  'display:block',
  'display:inline-block',
  'position:relative',
  'position:absolute',
  'position:fixed',
  'position:sticky',
  'align-items:center',
  'justify-content:center',
  'justify-content:space-between',
  'flex-direction:column',
  'flex-wrap:wrap',
  'overflow:hidden',
  'overflow-x:hidden;overflow-y:hidden',
  'cursor:pointer',
  'pointer-events:none',
  'text-transform:uppercase',
  'text-decoration-line:none',
  'text-align:center',
  'white-space:nowrap',
  'font-weight:600',
  'font-weight:700',
  'width:100%',
  'margin-left:auto;margin-right:auto'
]);

const LAYOUT_COUPLED_FAMS = new Set([
  'display', 'flex', 'align-items', 'justify-content', 'align-content',
  'justify-items', 'place-items', 'place-content',
  'grid-template-columns', 'grid-template-rows', 'grid-template-areas',
  'grid-auto-columns', 'grid-auto-rows', 'grid-auto-flow'
]);

const GRID_ALIGN_FAMS = new Set([
  'align-items', 'justify-content', 'align-content',
  'justify-items', 'place-items', 'place-content'
]);

const EXTRACTABLE_STATE_TARGETS = new Set(['self:hover', 'self:focus-visible']);

function isEntryEligibleForUtilitySplit(entry) {
  const fin = entry.fin;
  if (!fin || fin.isRoot || fin.isSvgDescendant) return false;
  if (entry.isComponentBase || entry.isModifier || entry.isUtility) return false;
  if (entry.hasAncMarkers) return false;
  if (fin.needsFormControlWrapperContents) return false;
  return hasAnyDeclarations(fin);
}

function estimateDeclBlockOxygenBytes(declText) {
  if (!declText) return 0;
  let bytes = declText.length;
  // Padding/margin/border shorthands expand 4x in Oxygen selectors.twig; gradients add 4 background-* props
  if (/(?:^|;)(?:padding|margin|border):/.test(declText)) {
    bytes += Math.round(declText.length * 1.8);
  }
  if (declText.indexOf('gradient(') !== -1) {
    bytes += 90;
  }
  return bytes;
}

function bandSignatureTag(bands, b) {
  if (b === 0) return '0';
  const band = bands[b];
  if (!band) return String(b);
  return band.query || (band.maxWidth ? ('max-' + band.maxWidth) : String(b));
}

function collectExtractableUnits(entry, bands) {
  const fin = entry.fin;
  const leftoverFams = new Set();
  let leftoverTouchesBefore = false;
  let leftoverTouchesAfter = false;
  if (fin.compressedLeftover) {
    for (let k = 0; k < fin.compressedLeftover.length; k++) {
      const it = fin.compressedLeftover[k];
      leftoverFams.add(getPropFamily(it.prop));
      if (it.targetKey && it.targetKey.indexOf('::before') !== -1) leftoverTouchesBefore = true;
      if (it.targetKey && it.targetKey.indexOf('::after') !== -1) leftoverTouchesAfter = true;
    }
  }

  const ctxFams = new Set();
  let ctxTouchesBefore = false;
  let ctxTouchesAfter = false;
  const dynStateTargetsByFam = new Map(); // fam -> Set<tKey>
  const blockedSelfFams = new Set(leftoverFams);

  let selfHasGridAlign = false;
  let selfHasDisplayNone = false;
  let selfHasDisplayGrid = false;
  let displayTouchedOutsideSelf = leftoverFams.has('display');

  for (let b = 0; b < bands.length; b++) {
    for (const [tKey, pMap] of fin.compressedBands[b].entries()) {
      if (tKey.startsWith('ctx:')) {
        if (tKey.indexOf('::before') !== -1) ctxTouchesBefore = true;
        if (tKey.indexOf('::after') !== -1) ctxTouchesAfter = true;
        for (const prop of pMap.keys()) {
          const fam = getPropFamily(prop);
          ctxFams.add(fam);
          if (fam === 'display') displayTouchedOutsideSelf = true;
        }
        continue;
      }
      if (tKey === 'self') {
        for (const [prop, e] of pMap.entries()) {
          const fam = getPropFamily(prop);
          if (e.isVarShorthand || e.afterShorthand || prop.startsWith('--')) {
            blockedSelfFams.add(fam);
          }
          if (GRID_ALIGN_FAMS.has(fam)) selfHasGridAlign = true;
          if (prop === 'display') {
            const dv = String(e.value || '').trim().toLowerCase();
            if (dv === 'none') selfHasDisplayNone = true;
            if (dv === 'grid' || dv === 'inline-grid') selfHasDisplayGrid = true;
          }
        }
        continue;
      }
      if (tKey.startsWith('self:') && !tKey.startsWith('self::')) {
        for (const prop of pMap.keys()) {
          const fam = getPropFamily(prop);
          if (fam === 'display') displayTouchedOutsideSelf = true;
          let stSet = dynStateTargetsByFam.get(fam);
          if (!stSet) { stSet = new Set(); dynStateTargetsByFam.set(fam, stSet); }
          stSet.add(tKey);
        }
      }
    }
  }

  // Oxygen layout-mode guard: couple layout props when display:none, display toggled outside self,
  // or display:grid combined with alignment controls (Oxygen css-alignment.php depends on grid display).
  if (
    blockedSelfFams.has('display') ||
    displayTouchedOutsideSelf ||
    selfHasDisplayNone ||
    (selfHasDisplayGrid && selfHasGridAlign)
  ) {
    for (const lf of LAYOUT_COUPLED_FAMS) blockedSelfFams.add(lf);
  }

  const units = [];

  // 1. Complete self property families (base + any @media bands for the same family together -> order-independent!)
  const selfFamBands = new Map(); // fam -> Map<b, Map<prop, entry>>
  for (let b = 0; b < bands.length; b++) {
    const pMap = fin.compressedBands[b].get('self');
    if (!pMap || pMap.size === 0) continue;
    for (const [prop, e] of pMap.entries()) {
      const fam = getPropFamily(prop);
      if (blockedSelfFams.has(fam)) continue;
      let bMap = selfFamBands.get(fam);
      if (!bMap) { bMap = new Map(); selfFamBands.set(fam, bMap); }
      let fp = bMap.get(b);
      if (!fp) { fp = new Map(); bMap.set(b, fp); }
      fp.set(prop, e);
    }
  }

  for (const [fam, bMap] of selfFamBands.entries()) {
    const bandNums = Array.from(bMap.keys()).sort((a, b) => a - b);
    const sigParts = [];
    let estOxy = 0;
    let baseDeclText = '';
    const slices = [];
    for (let i = 0; i < bandNums.length; i++) {
      const b = bandNums[i];
      const fp = bMap.get(b);
      const dt = formatDeclList(fp);
      if (!dt) continue;
      if (b === 0) baseDeclText = dt;
      sigParts.push(bandSignatureTag(bands, b) + ':' + dt);
      estOxy += estimateDeclBlockOxygenBytes(dt) + (b > 0 ? 28 : 0);
      slices.push({ b, tKey: 'self', props: Array.from(fp.keys()) });
    }
    if (slices.length === 0) continue;
    const isBaseOnly = bandNums.length === 1 && bandNums[0] === 0;
    const key = 'fam:' + fam + '|' + sigParts.join('|');
    const slug = SHORT_FAMILY_SLUG[fam] || sanitizeSemantic(fam) || 'prop';
    units.push({
      key,
      kind: 'fam',
      fam,
      slug,
      isBaseOnly,
      baseDeclText,
      isUniversal: isBaseOnly && UNIVERSAL_UTILITY_DECLS.has(baseDeclText),
      isHeavyTransition: isBaseOnly && fam === 'transition' && baseDeclText.length >= 60,
      estOxy,
      slices
    });
  }

  // 2. Complete pseudo-element targets (::before / ::after across all bands together -> order-independent!)
  for (const pe of ['::before', '::after']) {
    if (pe === '::before' && (leftoverTouchesBefore || ctxTouchesBefore)) continue;
    if (pe === '::after' && (leftoverTouchesAfter || ctxTouchesAfter)) continue;
    const tKey = 'self' + pe;
    const sigParts = [];
    let estOxy = 0;
    const slices = [];
    let unsafe = false;
    for (let b = 0; b < bands.length; b++) {
      const pMap = fin.compressedBands[b].get(tKey);
      if (!pMap || pMap.size === 0) continue;
      for (const [prop, e] of pMap.entries()) {
        if (prop.startsWith('--') || e.isVarShorthand || e.afterShorthand) {
          unsafe = true;
          break;
        }
      }
      if (unsafe) break;
      const dt = formatDeclList(pMap);
      if (!dt) continue;
      sigParts.push(bandSignatureTag(bands, b) + ':' + dt);
      estOxy += estimateDeclBlockOxygenBytes(dt) + 10 + (b > 0 ? 28 : 0);
      slices.push({ b, tKey, props: Array.from(pMap.keys()) });
    }
    if (unsafe || slices.length === 0) continue;
    const slug = pe === '::before' ? 'bef' : 'aft';
    units.push({
      key: 'pe:' + slug + '|' + sigParts.join('|'),
      kind: 'pe',
      fam: 'pe:' + slug,
      slug,
      isBaseOnly: false,
      baseDeclText: '',
      isUniversal: false,
      isHeavyTransition: false,
      estOxy,
      slices
    });
  }

  // 3. Complete dynamic-state property families (:hover / :focus-visible) when untouched by other states/ctx/leftover
  for (const tKey of EXTRACTABLE_STATE_TARGETS) {
    const stateSlug = tKey === 'self:hover' ? 'hov' : 'foc';
    const stFamBands = new Map();
    const blockedStFams = new Set();
    for (let b = 0; b < bands.length; b++) {
      const pMap = fin.compressedBands[b].get(tKey);
      if (!pMap || pMap.size === 0) continue;
      for (const [prop, e] of pMap.entries()) {
        const fam = getPropFamily(prop);
        const stSet = dynStateTargetsByFam.get(fam);
        if (
          !stSet || stSet.size !== 1 ||
          leftoverFams.has(fam) || ctxFams.has(fam) ||
          prop.startsWith('--') || e.isVarShorthand || e.afterShorthand
        ) {
          blockedStFams.add(fam);
          continue;
        }
        let bMap = stFamBands.get(fam);
        if (!bMap) { bMap = new Map(); stFamBands.set(fam, bMap); }
        let fp = bMap.get(b);
        if (!fp) { fp = new Map(); bMap.set(b, fp); }
        fp.set(prop, e);
      }
    }
    for (const [fam, bMap] of stFamBands.entries()) {
      if (blockedStFams.has(fam)) continue;
      const bandNums = Array.from(bMap.keys()).sort((a, b) => a - b);
      const sigParts = [];
      let estOxy = 0;
      const slices = [];
      for (let i = 0; i < bandNums.length; i++) {
        const b = bandNums[i];
        const fp = bMap.get(b);
        const dt = formatDeclList(fp);
        if (!dt) continue;
        sigParts.push(bandSignatureTag(bands, b) + ':' + dt);
        estOxy += estimateDeclBlockOxygenBytes(dt) + 8 + (b > 0 ? 28 : 0);
        slices.push({ b, tKey, props: Array.from(fp.keys()) });
      }
      if (slices.length === 0) continue;
      const famShort = SHORT_FAMILY_SLUG[fam] || sanitizeSemantic(fam) || 'prop';
      units.push({
        key: 'st:' + stateSlug + ':' + fam + '|' + sigParts.join('|'),
        kind: 'state',
        fam: stateSlug + ':' + fam,
        slug: stateSlug + '-' + famShort,
        isBaseOnly: false,
        baseDeclText: '',
        isUniversal: false,
        isHeavyTransition: false,
        estOxy,
        slices
      });
    }
  }

  return units;
}

function buildFinFromSelectedUnits(srcFin, bands, selectedUnits) {
  const compressedBands = bands.map(() => new Map());
  let declCount = 0;
  for (let u = 0; u < selectedUnits.length; u++) {
    const slices = selectedUnits[u].slices;
    for (let s = 0; s < slices.length; s++) {
      const { b, tKey, props } = slices[s];
      const srcMap = srcFin.compressedBands[b].get(tKey);
      if (!srcMap) continue;
      let dstMap = compressedBands[b].get(tKey);
      if (!dstMap) { dstMap = new Map(); compressedBands[b].set(tKey, dstMap); }
      for (let p = 0; p < props.length; p++) {
        const prop = props[p];
        const e = srcMap.get(prop);
        if (e && !dstMap.has(prop)) {
          dstMap.set(prop, { ...e });
          declCount++;
        }
      }
    }
  }
  return {
    el: srcFin.el,
    docOrder: srcFin.docOrder,
    isSvgDescendant: false,
    owningSvg: null,
    isRoot: false,
    tag: srcFin.tag,
    inputType: srcFin.inputType,
    ctxMeta: new Map(),
    compressedBands,
    compressedLeftover: [],
    declCount
  };
}

function removeUnitFromFin(fin, unit) {
  for (let s = 0; s < unit.slices.length; s++) {
    const { b, tKey, props } = unit.slices[s];
    const pMap = fin.compressedBands[b].get(tKey);
    if (!pMap) continue;
    for (let p = 0; p < props.length; p++) {
      pMap.delete(props[p]);
    }
    if (pMap.size === 0) {
      fin.compressedBands[b].delete(tKey);
    }
  }
}

function canonicalResidualSignature(entry, bands) {
  const fin = entry.fin;
  if (!fin || fin.isRoot || fin.isSvgDescendant) return null;
  if (entry.hasAncMarkers || entry.isComponentBase || entry.isModifier || entry.isUtility) return null;
  if (fin.ctxMeta && fin.ctxMeta.size > 0) return null;
  if (fin.compressedLeftover && fin.compressedLeftover.length > 0) return null;
  if (fin.needsFormControlWrapperContents) return null;
  const parts = [];
  for (let b = 0; b < bands.length; b++) {
    const tKeys = Array.from(fin.compressedBands[b].keys()).sort();
    for (let t = 0; t < tKeys.length; t++) {
      const tk = tKeys[t];
      const dt = formatDeclList(fin.compressedBands[b].get(tk));
      if (dt) parts.push(bandSignatureTag(bands, b) + '|' + tk + '{' + dt + '}');
    }
  }
  return parts.length > 0 ? parts.join('\n') : null;
}

function extractSharedUtilityClasses(synth, bands, options, reportData) {
  const prefix = (options && options.prefix) || 'ohc-';
  const ordered = synth.orderedClasses || [];
  if (ordered.length === 0) return;

  // Map className -> elements currently carrying it (only single-class entries are eligible)
  const elsByClass = new Map();
  for (const [el, rawCls] of synth.elToClass.entries()) {
    if (!rawCls || rawCls.indexOf(' ') !== -1) continue;
    let arr = elsByClass.get(rawCls);
    if (!arr) { arr = []; elsByClass.set(rawCls, arr); }
    arr.push(el);
  }

  const items = [];
  for (let i = 0; i < ordered.length; i++) {
    const entry = ordered[i];
    if (!isEntryEligibleForUtilitySplit(entry)) continue;
    const els = elsByClass.get(entry.className);
    if (!els || els.length === 0) continue;
    const units = collectExtractableUnits(entry, bands);
    if (units.length === 0) continue;
    const unitMap = new Map();
    for (let u = 0; u < units.length; u++) {
      unitMap.set(units[u].key, units[u]);
    }
    items.push({
      entry,
      els,
      unitMap,
      assignedUtils: []
    });
  }

  if (items.length === 0) return;

  const addedUtils = [];
  const utilByKey = new Map();
  let utilitiesExtracted = 0;
  let bundlesExtracted = 0;

  function emitExtraction(unitKeys, memberIndices) {
    const sortedKeys = unitKeys.slice().sort();
    const isBundle = sortedKeys.length > 1;
    const extractKey = isBundle ? ('bundle:' + sortedKeys.join('||')) : sortedKeys[0];
    let rec = utilByKey.get(extractKey);
    if (!rec) {
      const firstItem = items[memberIndices[0]];
      const selectedUnits = sortedKeys.map(k => firstItem.unitMap.get(k));
      const semantic = isBundle ? 's' : ('u-' + selectedUnits[0].slug);
      const tempName = prefix + semantic + '-' + hashBase36(extractKey, 8);
      const utilFin = buildFinFromSelectedUnits(firstItem.entry.fin, bands, selectedUnits);
      const utilEntry = {
        className: tempName,
        semantic,
        fin: utilFin,
        signature: (isBundle ? 'bundle:' : 'util:') + extractKey,
        firstOrder: firstItem.entry.firstOrder - 0.0001,
        hasAncMarkers: false,
        isUtility: true
      };
      rec = { className: tempName, entry: utilEntry };
      utilByKey.set(extractKey, rec);
      addedUtils.push(utilEntry);
      if (isBundle) bundlesExtracted++;
      else utilitiesExtracted++;
    }
    for (let m = 0; m < memberIndices.length; m++) {
      const item = items[memberIndices[m]];
      item.assignedUtils.push(rec.className);
      for (let k = 0; k < sortedKeys.length; k++) {
        const u = item.unitMap.get(sortedKeys[k]);
        if (u) {
          removeUnitFromFin(item.entry.fin, u);
          item.unitMap.delete(sortedKeys[k]);
        }
      }
    }
  }

  // Phase 1: Extract heavy standalone transitions (>= 60B) and universal cross-page single-family utilities (count >= 2)
  const phase1Map = new Map(); // unitKey -> Array<itemIdx>
  for (let i = 0; i < items.length; i++) {
    for (const [k, u] of items[i].unitMap.entries()) {
      if (u.isHeavyTransition || u.isUniversal) {
        let arr = phase1Map.get(k);
        if (!arr) { arr = []; phase1Map.set(k, arr); }
        arr.push(i);
      }
    }
  }
  const phase1Keys = Array.from(phase1Map.keys()).sort();
  for (let i = 0; i < phase1Keys.length; i++) {
    const k = phase1Keys[i];
    const members = phase1Map.get(k);
    const sample = items[members[0]].unitMap.get(k);
    if (!sample) continue;
    if (sample.isHeavyTransition || (sample.isUniversal && members.length >= 2)) {
      emitExtraction([k], members);
    }
  }

  // Phase 2: Unified Greedy Single-Unit + Multi-Unit Bicluster Factorizer (strictly shrinks Oxygen CSS bytes!)
  const SELECTOR_OVERHEAD = 20;
  for (let iter = 0; iter < 240; iter++) {
    // Build inverted index of active frequent units (support >= 2)
    const unitToMembers = new Map(); // unitKey -> Array<itemIdx>
    const unitMeta = new Map(); // unitKey -> sample unit
    for (let i = 0; i < items.length; i++) {
      for (const [k, u] of items[i].unitMap.entries()) {
        let arr = unitToMembers.get(k);
        if (!arr) { arr = []; unitToMembers.set(k, arr); unitMeta.set(k, u); }
        arr.push(i);
      }
    }

    const freqUnits = new Set();
    for (const [k, arr] of unitToMembers.entries()) {
      if (arr.length >= 2) freqUnits.add(k);
    }
    if (freqUnits.size === 0) break;

    let bestCandidate = null; // { keys, members, score, rawGain }

    // 2a. Evaluate single-unit candidates
    for (const k of freqUnits) {
      const members = unitToMembers.get(k);
      const u = unitMeta.get(k);
      const rawGain = (members.length - 1) * u.estOxy - SELECTOR_OVERHEAD;
      if (rawGain <= 0) continue;
      // Small tie-break bonus for clean single-family base utilities to maximize cross-page sharing
      const score = rawGain + (u.kind === 'fam' && u.isBaseOnly ? 6 : 0);
      if (
        !bestCandidate ||
        score > bestCandidate.score ||
        (score === bestCandidate.score && k < bestCandidate.keys[0])
      ) {
        bestCandidate = { keys: [k], members, score, rawGain };
      }
    }

    // 2b. Evaluate multi-unit co-occurring bundles (pairwise intersections of frequent units)
    const activeItemFreq = [];
    for (let i = 0; i < items.length; i++) {
      const fKeys = [];
      for (const k of items[i].unitMap.keys()) {
        if (freqUnits.has(k)) fKeys.push(k);
      }
      if (fKeys.length >= 2) {
        activeItemFreq.push({ idx: i, keys: fKeys, keySet: new Set(fKeys) });
      }
    }

    const seenBundles = new Set();
    for (let a = 0; a < activeItemFreq.length; a++) {
      const ka = activeItemFreq[a].keys;
      for (let b = a + 1; b < activeItemFreq.length; b++) {
        const sb = activeItemFreq[b].keySet;
        const inter = [];
        for (let t = 0; t < ka.length; t++) {
          if (sb.has(ka[t])) inter.push(ka[t]);
        }
        if (inter.length < 2) continue;
        inter.sort();
        const sig = inter.join('||');
        if (seenBundles.has(sig)) continue;
        seenBundles.add(sig);

        // Find all classes containing every unit in `inter`
        const members = [];
        for (let c = 0; c < activeItemFreq.length; c++) {
          const sc = activeItemFreq[c].keySet;
          let allIn = true;
          for (let t = 0; t < inter.length; t++) {
            if (!sc.has(inter[t])) { allIn = false; break; }
          }
          if (allIn) members.push(activeItemFreq[c].idx);
        }
        if (members.length < 2) continue;

        // Anti-over-bundling guard: exclude high-frequency units that are strongly profitable
        // across many MORE classes outside this bundle
        const cleanInter = [];
        for (let t = 0; t < inter.length; t++) {
          const uk = inter[t];
          const sup = unitToMembers.get(uk).length;
          const uEst = unitMeta.get(uk).estOxy;
          const soloGain = (sup - 1) * uEst - SELECTOR_OVERHEAD;
          if (sup <= members.length + 1 || soloGain < 16) {
            cleanInter.push(uk);
          }
        }
        if (cleanInter.length < 2) continue;

        const cleanSig = cleanInter.join('||');
        let bundleMembers = members;
        if (cleanInter.length !== inter.length) {
          if (seenBundles.has(cleanSig)) continue;
          seenBundles.add(cleanSig);
          bundleMembers = [];
          for (let c = 0; c < activeItemFreq.length; c++) {
            const sc = activeItemFreq[c].keySet;
            let allIn = true;
            for (let t = 0; t < cleanInter.length; t++) {
              if (!sc.has(cleanInter[t])) { allIn = false; break; }
            }
            if (allIn) bundleMembers.push(activeItemFreq[c].idx);
          }
          if (bundleMembers.length < 2) continue;
        }

        let oxySum = 0;
        for (let t = 0; t < cleanInter.length; t++) {
          oxySum += unitMeta.get(cleanInter[t]).estOxy;
        }
        const rawGain = (bundleMembers.length - 1) * oxySum - SELECTOR_OVERHEAD;
        if (rawGain <= 0) continue;
        // Prefer bundle when it strictly beats extracting units separately (saves selector overhead & class count!)
        const score = rawGain;
        if (
          !bestCandidate ||
          score > bestCandidate.score ||
          (score === bestCandidate.score && cleanSig < bestCandidate.keys.join('||'))
        ) {
          bestCandidate = { keys: cleanInter, members: bundleMembers, score, rawGain };
        }
      }
    }

    if (!bestCandidate || bestCandidate.rawGain <= 0) break;
    emitExtraction(bestCandidate.keys, bestCandidate.members);
  }

  // Apply assigned utilities and eliminate empty residual classes
  const removedClassNames = new Set();
  let classesEliminated = 0;

  for (let i = 0; i < items.length; i++) {
    const { entry, els, assignedUtils } = items[i];
    if (assignedUtils.length === 0) continue;
    const stillHasDecls = hasAnyDeclarations(entry.fin);
    const mustKeepOwnClass = Boolean(entry.hasAncMarkers || (entry.fin.ctxMeta && entry.fin.ctxMeta.size > 0));
    if (!stillHasDecls && !mustKeepOwnClass) {
      removedClassNames.add(entry.className);
      classesEliminated++;
      const combined = assignedUtils.join(' ');
      for (let eIdx = 0; eIdx < els.length; eIdx++) {
        synth.elToClass.set(els[eIdx], combined);
      }
    } else {
      const combined = assignedUtils.concat([entry.className]).join(' ');
      for (let eIdx = 0; eIdx < els.length; eIdx++) {
        synth.elToClass.set(els[eIdx], combined);
      }
    }
  }

  // Phase 3: Deduplicate any residual classes that became canonically identical after factoring
  const residualBySig = new Map(); // sig -> canonical className
  const residualRemap = new Map(); // oldClassName -> canonical className
  for (let i = 0; i < ordered.length; i++) {
    const entry = ordered[i];
    if (removedClassNames.has(entry.className)) continue;
    const sig = canonicalResidualSignature(entry, bands);
    if (!sig) continue;
    const existing = residualBySig.get(sig);
    if (existing) {
      residualRemap.set(entry.className, existing);
      removedClassNames.add(entry.className);
      classesEliminated++;
    } else {
      residualBySig.set(sig, entry.className);
    }
  }

  if (residualRemap.size > 0) {
    for (const [el, rawCls] of synth.elToClass.entries()) {
      if (!rawCls) continue;
      const parts = rawCls.split(' ');
      let changed = false;
      const nextParts = [];
      for (let p = 0; p < parts.length; p++) {
        const mapped = residualRemap.get(parts[p]) || parts[p];
        if (mapped !== parts[p]) changed = true;
        if (nextParts.indexOf(mapped) === -1) nextParts.push(mapped);
      }
      if (changed) {
        synth.elToClass.set(el, nextParts.join(' '));
      }
    }
  }

  if (addedUtils.length === 0 && removedClassNames.size === 0) return;

  synth.orderedClasses = synth.orderedClasses
    .filter(e => !removedClassNames.has(e.className))
    .concat(addedUtils)
    .sort((a, b) => a.firstOrder - b.firstOrder);

  if (reportData) {
    reportData.optimizations = reportData.optimizations || {};
    reportData.optimizations.sharedUtilities = utilitiesExtracted;
    reportData.optimizations.sharedBundles = bundlesExtracted;
    reportData.optimizations.utilityEliminatedClasses = classesEliminated;
  }
}
