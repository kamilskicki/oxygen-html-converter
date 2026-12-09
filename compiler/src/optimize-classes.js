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
  let cur = el ? el.parentElement : null;
  let depth = 0;
  while (cur && cur !== document.body && cur !== document.documentElement && depth < 12) {
    const tag = (cur.tagName || '').toLowerCase();
    const role = (cur.getAttribute && cur.getAttribute('role')) ? cur.getAttribute('role').toLowerCase() : '';
    if (role === 'navigation') return 'nav';
    if (role === 'banner') return 'header';
    if (role === 'contentinfo') return 'footer';
    if (role === 'dialog') return 'modal';
    if (LANDMARK_TAG_NAME[tag]) return LANDMARK_TAG_NAME[tag];
    if (tag === 'section' || tag === 'main') {
      const id = cur.getAttribute ? cur.getAttribute('id') : '';
      if (id) {
        const cleanId = sanitizeSemantic(id);
        if (cleanId && cleanId.length <= 14) return cleanId;
      }
      if (tag === 'section' && cur.querySelector && cur.querySelector('h1')) {
        return 'hero';
      }
      // Check if ancestor has an authored non-utility semantic class (like `card` or `hero`)
      const cls = cur.getAttribute ? (cur.getAttribute('class') || '').trim().split(/\s+/) : [];
      for (let i = 0; i < cls.length; i++) {
        if (!isUtilityOrStateClass(cls[i]) && !ANIM_HOOK_CLASS_RE.test(cls[i])) {
          const s = sanitizeSemantic(cls[i]);
          if (s && s.length <= 14) return s;
        }
      }
      if (tag === 'section') return 'section';
    }
    cur = cur.parentElement;
    depth++;
  }
  return '';
}

function deriveRoleFromElementAndStyle(el, fin) {
  const tag = (el && el.tagName) ? el.tagName.toLowerCase() : 'div';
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
    const alt = (el.getAttribute && (el.getAttribute('alt') || '')).toLowerCase();
    const src = (el.getAttribute && (el.getAttribute('src') || '')).toLowerCase();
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
    const parentTag = el.parentElement ? (el.parentElement.tagName || '').toLowerCase() : '';
    if (parentTag === 'section' || parentTag === 'main') return 'inner';
    return 'group';
  }

  return ROLE_BY_TAG[tag] || 'panel';
}

function deriveContextSemanticName(el, fin) {
  if (!el) return 'panel';

  // 1. Prefer authored semantic (non-utility, non-state, non-animation-hook) class
  const classList = el.getAttribute ? (el.getAttribute('class') || '').trim().split(/\s+/).filter(Boolean) : [];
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
  const id = el.getAttribute ? el.getAttribute('id') : '';
  if (id) {
    const s = sanitizeSemantic(id);
    if (s) return s;
  }

  // 3. Else role + landmark context (eliminates generic `box-*` on Tailwind pages)
  const role = deriveRoleFromElementAndStyle(el, fin);
  const tag = (el.tagName || '').toLowerCase();
  if (tag === 'header' || tag === 'footer' || tag === 'nav' || tag === 'main' || tag === 'section' || tag === 'aside' || tag === 'form') {
    if (tag === 'section' && el.querySelector && el.querySelector('h1')) return 'hero';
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
  if (eligible.length < 3) return;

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
    if (peers.length < 2) continue;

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

    if (group.length >= 3 && curInterDecls >= 3) {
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
const CONCRETE_LEN_RE = /^\d*\.?\d+(?:px|rem)$/i;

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
  //    single-family `, sans-serif` mutation, and unintended Google variable-font auto-loading)
  const GENERIC_OR_KW_FONT_RE = /^(?:inherit|initial|unset|revert|revert-layer|sans-serif|serif|monospace|cursive|fantasy|system-ui|emoji|math|fangsong)$/i;
  const sortedFonts = Array.from(fontCounts.entries())
    .filter(([, rec]) => rec.isStack || !GENERIC_OR_KW_FONT_RE.test(rec.raw.trim()))
    .sort((a, b) => b[1].count - a[1].count || (a[0] < b[0] ? -1 : 1));
  for (let i = 0; i < sortedFonts.length; i++) {
    const [key, rec] = sortedFonts[i];
    const srcName = sourceVarNames.get(key);
    const desired = srcName
      ? (srcName.startsWith('font-') ? sanitizeSemantic(srcName) : 'font-' + sanitizeSemantic(srcName))
      : ('font-' + slugFromFontStack(rec.raw));
    const varName = allocVarName(desired || 'font', 'font:' + key);
    fontTokenByKey.set(key, varName);
    tokenDefs.push({ name: varName, value: rec.raw });
  }

  // 2. Color tokens (used 3+ times across distinct rules, deterministic content-hashed names)
  const sortedColors = Array.from(colorCounts.entries())
    .filter(([, rec]) => rec.count >= 3)
    .sort((a, b) => b[1].count - a[1].count || (a[0] < b[0] ? -1 : 1));
  for (let i = 0; i < sortedColors.length; i++) {
    const [key, rec] = sortedColors[i];
    const srcName = sourceVarNames.get(key);
    let desired = 'color';
    if (srcName) {
      const cleaned = sanitizeSemantic(srcName);
      if (cleaned) desired = cleaned.startsWith('color-') ? cleaned : ('color-' + cleaned);
    }
    const varName = allocVarName(desired, 'color:' + key);
    colorTokenByKey.set(key, varName);
    tokenDefs.push({ name: varName, value: rec.raw });
  }

  // 3. Spacing tokens (used 3+ times across distinct rules, deterministic content-hashed names)
  const sortedSpace = Array.from(spaceCounts.entries())
    .filter(([, rec]) => rec.count >= 3)
    .sort((a, b) => b[1].count - a[1].count || (a[0] < b[0] ? -1 : 1));
  for (let i = 0; i < sortedSpace.length; i++) {
    const [key, rec] = sortedSpace[i];
    const srcName = sourceVarNames.get(key);
    const cleanSrc = srcName ? sanitizeSemantic(srcName) : '';
    const desired = cleanSrc ? (cleanSrc.startsWith('space-') ? cleanSrc : 'space-' + cleanSrc) : 'space';
    const varName = allocVarName(desired, 'space:' + key);
    spaceTokenByKey.set(key, varName);
    tokenDefs.push({ name: varName, value: rec.raw });
  }

  // 4. Radius tokens (used 3+ times across distinct rules, deterministic content-hashed names)
  const sortedRadii = Array.from(radiusCounts.entries())
    .filter(([, rec]) => rec.count >= 3)
    .sort((a, b) => b[1].count - a[1].count || (a[0] < b[0] ? -1 : 1));
  for (let i = 0; i < sortedRadii.length; i++) {
    const [key, rec] = sortedRadii[i];
    const srcName = sourceVarNames.get(key);
    const cleanSrc = srcName ? sanitizeSemantic(srcName) : '';
    const desired = cleanSrc ? (cleanSrc.startsWith('radius-') ? cleanSrc : 'radius-' + cleanSrc) : 'radius';
    const varName = allocVarName(desired, 'radius:' + key);
    radiusTokenByKey.set(key, varName);
    tokenDefs.push({ name: varName, value: rec.raw });
  }

  if (tokenDefs.length === 0) return;

  // Declare all extracted tokens on rootFin base self rule (page-scoped, never :root)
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
      total: tokenDefs.length
    };
  }
}
