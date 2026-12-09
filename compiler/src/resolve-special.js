// OHC Compiler - C2 Inexact Media Leftover Routing, State/Ctx Conflict Resolution, Rem Rewriting & Sticky Overflow

const LVHFA_ORDER = {
  ':link': 1,
  ':visited': 2,
  ':focus-within': 3,
  ':focus': 4,
  ':focus-visible': 5,
  ':hover': 6,
  ':active': 7
};

const MUTUALLY_EXCLUSIVE_PSEUDOS = [
  [':disabled', ':enabled'],
  [':valid', ':invalid'],
  [':user-valid', ':user-invalid'],
  [':required', ':optional'],
  [':read-only', ':read-write'],
  [':in-range', ':out-of-range'],
  [':playing', ':paused']
];

function parseSelfStateTarget(tKey) {
  if (!tKey || !tKey.startsWith('self') || tKey === 'self') return null;
  const rest = tKey.slice(4);
  const peIdx = rest.indexOf('::');
  const dynStr = peIdx === -1 ? rest : rest.slice(0, peIdx);
  const pe = peIdx === -1 ? '' : rest.slice(peIdx);
  if (!dynStr) return { pseudos: [], pe };
  const toks = tokenizeCompound(dynStr);
  const pseudos = [];
  for (let i = 0; i < toks.length; i++) {
    if (toks[i].type === 'pseudo-class') pseudos.push(toks[i].raw);
  }
  return { pseudos, pe };
}

function getPseudoRank(p) {
  const low = p.toLowerCase();
  if (Object.prototype.hasOwnProperty.call(LVHFA_ORDER, low)) return LVHFA_ORDER[low];
  if (low.startsWith(':not(')) return 8;
  return 9;
}

function arePseudoListsMutuallyExclusive(aList, bList) {
  const combined = aList.concat(bList).map(x => x.toLowerCase());
  const set = new Set(combined);
  for (let i = 0; i < MUTUALLY_EXCLUSIVE_PSEUDOS.length; i++) {
    if (set.has(MUTUALLY_EXCLUSIVE_PSEUDOS[i][0]) && set.has(MUTUALLY_EXCLUSIVE_PSEUDOS[i][1])) {
      return true;
    }
  }
  for (let i = 0; i < combined.length; i++) {
    const p = combined[i];
    if (p.startsWith(':not(') && p.endsWith(')')) {
      const inner = p.slice(5, -1).trim();
      if (set.has(inner)) return true;
    }
  }
  return false;
}

function combinePseudoLists(aList, bList) {
  const seen = new Set();
  const out = [];
  const all = aList.concat(bList);
  for (let i = 0; i < all.length; i++) {
    const low = all[i].toLowerCase();
    if (!seen.has(low)) {
      seen.add(low);
      out.push(all[i]);
    }
  }
  out.sort((x, y) => {
    const rx = getPseudoRank(x);
    const ry = getPseudoRank(y);
    if (rx !== ry) return rx - ry;
    return x < y ? -1 : (x > y ? 1 : 0);
  });
  return out;
}

function getStateTargetSortKey(tKey) {
  if (tKey === 'self') return { group: 0, count: 0, rank: 0, raw: tKey };
  if (tKey.startsWith('self')) {
    const parsed = parseSelfStateTarget(tKey);
    if (!parsed) return { group: 1, count: 99, rank: 99, raw: tKey };
    if (parsed.pseudos.length === 0) {
      // Pure pseudo-element like self::before
      return { group: 1, count: 0, rank: 0, raw: tKey };
    }
    const maxRank = parsed.pseudos.reduce((m, p) => Math.max(m, getPseudoRank(p)), 0);
    return {
      group: parsed.pe ? 2 : 1,
      count: parsed.pseudos.length,
      rank: maxRank,
      raw: tKey
    };
  }
  // ctx targets: fewer subject pseudos first so combined .anc:hover .subj:hover comes after .anc:hover .subj
  const parts = tKey.split('|');
  const subjSuffix = parts[3] || '';
  return { group: 3, count: subjSuffix ? 2 : 1, rank: 0, raw: tKey };
}

function compareTargetKeysForEmit(a, b) {
  const ka = getStateTargetSortKey(a);
  const kb = getStateTargetSortKey(b);
  if (ka.group !== kb.group) return ka.group - kb.group;
  if (ka.count !== kb.count) return ka.count - kb.count;
  if (ka.rank !== kb.rank) return ka.rank - kb.rank;
  return ka.raw < kb.raw ? -1 : (ka.raw > kb.raw ? 1 : 0);
}

function routeInexactPropertiesToLeftover(fin, bands, mediaEvalMap) {
  if (!fin.verbatimMaps || fin.verbatimMaps.size === 0) return;

  // Collect all (targetKey -> Set<prop>) touched by any verbatim mediaKey
  const touchedByTarget = new Map();
  for (const [mKey, tMap] of fin.verbatimMaps.entries()) {
    for (const [tKey, pMap] of tMap.entries()) {
      let pSet = touchedByTarget.get(tKey);
      if (!pSet) { pSet = new Set(); touchedByTarget.set(tKey, pSet); }
      for (const prop of pMap.keys()) pSet.add(prop);
    }
  }

  for (const [tKey, initialProps] of touchedByTarget.entries()) {
    // Expand prop set to include coupled varShorthands & their covered longhands across all mediaKeys
    const coupledProps = new Set(initialProps);
    let expanded = true;
    while (expanded) {
      expanded = false;
      for (const [, tMap] of fin.byMedia.entries()) {
        const pMap = tMap.get(tKey);
        if (!pMap) continue;
        for (const [p, entry] of pMap.entries()) {
          if (!entry.isVarShorthand || !entry.covered) continue;
          let overlaps = coupledProps.has(p);
          if (!overlaps) {
            for (let i = 0; i < entry.covered.length; i++) {
              if (coupledProps.has(entry.covered[i])) { overlaps = true; break; }
            }
          }
          if (overlaps) {
            if (!coupledProps.has(p)) { coupledProps.add(p); expanded = true; }
            for (let i = 0; i < entry.covered.length; i++) {
              if (!coupledProps.has(entry.covered[i])) {
                coupledProps.add(entry.covered[i]);
                expanded = true;
              }
            }
          }
        }
      }
    }

    // Partition coupledProps into connected groups (each non-shorthand prop alone; shorthand + its covered longhands together)
    const visited = new Set();
    const groups = [];
    for (const prop of coupledProps) {
      if (visited.has(prop)) continue;
      const grp = new Set([prop]);
      let changed = true;
      while (changed) {
        changed = false;
        for (const [, tMap] of fin.byMedia.entries()) {
          const pMap = tMap.get(tKey);
          if (!pMap) continue;
          for (const [p, entry] of pMap.entries()) {
            if (!entry.isVarShorthand || !entry.covered) continue;
            let hit = grp.has(p);
            if (!hit) {
              for (let i = 0; i < entry.covered.length; i++) {
                if (grp.has(entry.covered[i])) { hit = true; break; }
              }
            }
            if (hit) {
              if (!grp.has(p)) { grp.add(p); changed = true; }
              for (let i = 0; i < entry.covered.length; i++) {
                if (!grp.has(entry.covered[i])) { grp.add(entry.covered[i]); changed = true; }
              }
            }
          }
        }
      }
      for (const p of grp) visited.add(p);
      groups.push(grp);
    }

    for (let gIdx = 0; gIdx < groups.length; gIdx++) {
      const propGroup = groups[gIdx];
      // Gather all (mediaKey, prop, entry) contributors across all mediaKeys for this target & propGroup
      const contributors = [];
      for (const [mKey, tMap] of fin.byMedia.entries()) {
        const pMap = tMap.get(tKey);
        if (!pMap) continue;
        for (const prop of propGroup) {
          const entry = pMap.get(prop);
          if (!entry) continue;
          const mInfo = mediaEvalMap.get(mKey);
          const isVerbatim = Boolean(mInfo && mInfo.kind === 'verbatim');
          contributors.push({ mediaKey: mKey, prop, entry, isVerbatim });
        }
      }

      // Include UA seed from bandMaps[0] for `self` if no base rule declared it
      if (tKey === 'self') {
        const b0Self = fin.bandMaps[0].get('self');
        if (b0Self) {
          for (const prop of propGroup) {
            const e0 = b0Self.get(prop);
            if (e0 && e0.isUaSeed) {
              const hasBase = contributors.some(c => c.mediaKey === '' && c.prop === prop);
              if (!hasBase) {
                contributors.push({ mediaKey: '', prop, entry: e0, isVerbatim: false });
              }
            }
          }
        }
      }

      // Dead-verbatim pruning: drop any conditional contributor strictly outranked by an unconditional base entry
      // for the same property (or by a `self` unconditional entry when tKey is a state target)
      const baseWinnerByProp = new Map();
      for (let i = 0; i < contributors.length; i++) {
        const c = contributors[i];
        if (c.mediaKey !== '' || c.entry.isUaSeed) continue;
        const prev = baseWinnerByProp.get(c.prop);
        if (!prev || comparePriority(c.entry.prio, prev.prio) > 0) {
          baseWinnerByProp.set(c.prop, c.entry);
        }
      }

      const selfBaseMap = tKey !== 'self' && tKey.indexOf('::') === -1
        ? (fin.byMedia.get('') ? fin.byMedia.get('').get('self') : null)
        : null;

      const alive = [];
      let hasAliveVerbatim = false;
      for (let i = 0; i < contributors.length; i++) {
        const c = contributors[i];
        if (c.mediaKey !== '') {
          const baseW = baseWinnerByProp.get(c.prop);
          if (baseW && comparePriority(baseW.prio, c.entry.prio) > 0) {
            continue;
          }
        }
        if (selfBaseMap) {
          const selfBase = selfBaseMap.get(c.prop);
          if (selfBase && !selfBase.isUaSeed && comparePriority(selfBase.prio, c.entry.prio) > 0) {
            continue;
          }
        }
        alive.push(c);
        if (c.isVerbatim) hasAliveVerbatim = true;
      }

      if (!hasAliveVerbatim) {
        // Every verbatim contributor was strictly outranked by base/self; keep native in dialect CSS!
        continue;
      }

      // C2 rule: remove the WHOLE property group for this element/target from native bands
      for (let b = 0; b < bands.length; b++) {
        const bTMap = fin.bandMaps[b].get(tKey);
        if (!bTMap) continue;
        for (const prop of propGroup) bTMap.delete(prop);
        if (bTMap.size === 0) fin.bandMaps[b].delete(tKey);
      }

      // Sort all surviving contributors by cascade priority ASCENDING (so later in leftover CSS always wins)
      alive.sort((a, b) => comparePriority(a.entry.prio, b.entry.prio));

      for (let i = 0; i < alive.length; i++) {
        const c = alive[i];
        fin.leftoverOrdered.push({
          targetKey: tKey,
          mediaKey: c.mediaKey,
          prop: c.prop,
          value: c.entry.value,
          important: c.entry.important,
          isVarShorthand: Boolean(c.entry.isVarShorthand),
          afterShorthand: Boolean(c.entry.afterShorthand),
          prio: c.entry.prio
        });
      }
    }
  }

  // All verbatim declarations have now been routed into leftoverOrdered (or pruned as dead)
  fin.verbatimMaps.clear();
}

function resolveStateAndCtxConflicts(fin, bands) {
  for (let b = 0; b < bands.length; b++) {
    const bandTMap = fin.bandMaps[b];
    if (!bandTMap || bandTMap.size < 2) continue;

    // 1. Pairwise simultaneous self:state conflict resolution (LVHA + explicit combined selectors)
    const stateEntries = [];
    for (const [tKey, pMap] of bandTMap.entries()) {
      if (!tKey.startsWith('self') || tKey === 'self') continue;
      const parsed = parseSelfStateTarget(tKey);
      if (!parsed || parsed.pseudos.length === 0) continue;
      stateEntries.push({ tKey, pseudos: parsed.pseudos, pe: parsed.pe, pMap });
    }

    if (stateEntries.length >= 2) {
      // Run up to 2 passes so 3-way simultaneous conflicts (:hover + :focus + :active) also resolve cleanly
      for (let pass = 0; pass < 2; pass++) {
        const current = [];
        for (const [tKey, pMap] of bandTMap.entries()) {
          if (!tKey.startsWith('self') || tKey === 'self') continue;
          const parsed = parseSelfStateTarget(tKey);
          if (!parsed || parsed.pseudos.length === 0) continue;
          current.push({ tKey, pseudos: parsed.pseudos, pe: parsed.pe, pMap });
        }
        let addedAny = false;
        for (let i = 0; i < current.length; i++) {
          for (let j = i + 1; j < current.length; j++) {
            const a = current[i];
            const bState = current[j];
            if (a.pe !== bState.pe) continue;
            if (arePseudoListsMutuallyExclusive(a.pseudos, bState.pseudos)) continue;
            const combined = combinePseudoLists(a.pseudos, bState.pseudos);
            if (combined.length > 4) continue;
            const combKey = 'self' + combined.join('') + a.pe;

            for (const [prop, eA] of a.pMap.entries()) {
              const eB = bState.pMap.get(prop);
              if (!eB) continue;
              if (eA.important !== eB.important) continue; // !important already decides order-independently
              if (eA.value === eB.value) continue;

              const winner = comparePriority(eA.prio, eB.prio) >= 0 ? eA : eB;

              // Check if combKey already exists (or equals one of a / bState)
              let combMap = bandTMap.get(combKey);
              if (combKey === a.tKey) {
                if (winner === eB) a.pMap.set(prop, eB);
                continue;
              }
              if (combKey === bState.tKey) {
                if (winner === eA) bState.pMap.set(prop, eA);
                continue;
              }
              if (!combMap) {
                combMap = new Map();
                bandTMap.set(combKey, combMap);
                addedAny = true;
              }
              const existing = combMap.get(prop);
              if (!existing || comparePriority(winner.prio, existing.prio) > 0) {
                combMap.set(prop, winner);
              }
            }
          }
        }
        if (!addedAny) break;
      }
    }

    // 2. self:state vs ctx: priority resolution (e.g. #t:hover beating .card:hover .title)
    const ctxKeys = [];
    const selfStates = [];
    for (const [tKey, pMap] of bandTMap.entries()) {
      if (tKey.startsWith('ctx:')) ctxKeys.push({ tKey, pMap });
      else if (tKey.startsWith('self') && tKey !== 'self') {
        const parsed = parseSelfStateTarget(tKey);
        if (parsed && parsed.pseudos.length > 0) {
          selfStates.push({ tKey, parsed, pMap });
        }
      }
    }
    if (ctxKeys.length > 0 && selfStates.length > 0) {
      for (let ci = 0; ci < ctxKeys.length; ci++) {
        const ctxItem = ctxKeys[ci];
        const meta = fin.ctxMeta.get(ctxItem.tKey);
        if (!meta) continue;
        // Parse ctx subject suffix
        const ctxSubjParsed = meta.subjectSuffix
          ? parseSelfStateTarget('self' + meta.subjectSuffix)
          : { pseudos: [], pe: '' };
        const ctxSubjPe = ctxSubjParsed ? ctxSubjParsed.pe : '';
        const ctxSubjPseudos = ctxSubjParsed ? ctxSubjParsed.pseudos : [];

        for (let si = 0; si < selfStates.length; si++) {
          const st = selfStates[si];
          if (st.parsed.pe !== ctxSubjPe) continue;
          if (arePseudoListsMutuallyExclusive(ctxSubjPseudos, st.parsed.pseudos)) continue;

          for (const [prop, stEntry] of st.pMap.entries()) {
            const ctxEntry = ctxItem.pMap.get(prop);
            if (!ctxEntry) continue;
            if (stEntry.important !== ctxEntry.important) continue;
            if (stEntry.value === ctxEntry.value) continue;
            // Only needed when self:state beat ctx in source cascade (because compiled .anc:state .subj has higher spec than .subj:state)
            if (comparePriority(stEntry.prio, ctxEntry.prio) <= 0) continue;

            const mergedSubj = combinePseudoLists(ctxSubjPseudos, st.parsed.pseudos);
            const mergedSuffix = mergedSubj.join('') + ctxSubjPe;
            const baseParts = ctxItem.tKey.split('|');
            const newCtxKey = baseParts[0] + '|' + baseParts[1] + '|' + baseParts[2] + '|' + mergedSuffix;
            if (!fin.ctxMeta.has(newCtxKey)) {
              fin.ctxMeta.set(newCtxKey, {
                ancEl: meta.ancEl,
                ancDyn: meta.ancDyn,
                comb: meta.comb,
                subjectSuffix: mergedSuffix
              });
            }
            let newCtxMap = bandTMap.get(newCtxKey);
            if (!newCtxMap) {
              newCtxMap = new Map();
              bandTMap.set(newCtxKey, newCtxMap);
            }
            const existing = newCtxMap.get(prop);
            if (!existing || comparePriority(stEntry.prio, existing.prio) > 0) {
              newCtxMap.set(prop, stEntry);
            }
          }
        }
      }
    }
  }
}

function rewriteRemInCssValue(val, mode, ratio, remVarName) {
  if (!val || val.indexOf('rem') === -1 && val.indexOf('REM') === -1) {
    return { value: val, count: 0 };
  }
  let out = '';
  let i = 0;
  let count = 0;
  const len = val.length;
  let calcDepth = 0;
  const parenKinds = [];

  while (i < len) {
    const ch = val[i];
    if (ch === '"' || ch === "'") {
      const end = skipString(val, i);
      out += val.slice(i, end);
      i = end;
      continue;
    }
    if (val.slice(i, i + 4).toLowerCase() === 'url(') {
      const end = skipBalanced(val, i + 3, '(', ')');
      out += val.slice(i, end);
      i = end;
      continue;
    }
    // Track calc()/min()/max()/clamp() nesting for var-calc mode
    if (/[a-zA-Z-]/.test(ch)) {
      let j = i;
      while (j < len && /[a-zA-Z0-9_-]/.test(val[j])) j++;
      const ident = val.slice(i, j);
      if (j < len && val[j] === '(') {
        const low = ident.toLowerCase();
        const isMath = low === 'calc' || low === 'min' || low === 'max' || low === 'clamp';
        parenKinds.push(isMath);
        if (isMath) calcDepth++;
        out += ident + '(';
        i = j + 1;
        continue;
      }
      out += ident;
      i = j;
      continue;
    }
    if (ch === '(') {
      parenKinds.push(false);
      out += ch;
      i++;
      continue;
    }
    if (ch === ')') {
      const wasMath = parenKinds.pop();
      if (wasMath && calcDepth > 0) calcDepth--;
      out += ch;
      i++;
      continue;
    }
    // Check for signed or unsigned number followed immediately by `rem`
    const prev = i > 0 ? val[i - 1] : '';
    const canStartNum = !/[a-zA-Z0-9_.]/.test(prev);
    if (canStartNum && (/[0-9.]/.test(ch) || ((ch === '-' || ch === '+') && i + 1 < len && /[0-9.]/.test(val[i + 1])))) {
      const m = /^([+-]?(?:\d+\.?\d*|\.\d+))rem(?![a-zA-Z0-9_-])/i.exec(val.slice(i));
      if (m) {
        const num = parseFloat(m[1]);
        if (Number.isFinite(num)) {
          count++;
          if (num === 0) {
            out += '0rem';
          } else if (mode === 'scaled-rem') {
            const scaled = parseFloat((num * ratio).toFixed(6));
            out += scaled + 'rem';
          } else {
            const expr = num + ' * var(' + remVarName + ')';
            out += calcDepth > 0 ? '(' + expr + ')' : 'calc(' + expr + ')';
          }
          i += m[0].length;
          continue;
        }
      }
    }
    out += ch;
    i++;
  }
  return { value: out, count };
}

function rewriteRemUnitsIfNeeded(htmlFin, rootFin, allFins, bands, keyframes, propertyRules, options, reportData) {
  const srcRootPx = (options && Number.isFinite(options.sourceHtmlFontSizePx))
    ? options.sourceHtmlFontSizePx
    : 16;

  // Check if html sets responsive/fluid font-size across bands or verbatim
  let htmlFsVaries = false;
  let htmlFsFluid = false;
  let firstHtmlFs = null;
  for (let b = 0; b < bands.length; b++) {
    const sm = htmlFin.bandMaps[b].get('self');
    const e = sm ? sm.get('font-size') : null;
    const v = e ? e.value : null;
    if (b === 0) firstHtmlFs = v;
    else if (v !== firstHtmlFs) htmlFsVaries = true;
    if (v && /(?:vw|vh|vmin|vmax|vi|vb|clamp\(|min\(|max\(|calc\()/i.test(v)) {
      htmlFsFluid = true;
    }
  }
  if (htmlFin.verbatimMaps && htmlFin.verbatimMaps.size > 0) {
    for (const tMap of htmlFin.verbatimMaps.values()) {
      const sm = tMap.get('self');
      if (sm && sm.has('font-size')) htmlFsVaries = true;
    }
  }

  const differsFrom16 = Math.abs(srcRootPx - 16) > 0.05;
  if (!differsFrom16 && !htmlFsVaries && !htmlFsFluid) return;

  const prefix = (options && options.prefix) || 'ohc-';
  const mode = (htmlFsVaries || htmlFsFluid) ? 'var-calc' : 'scaled-rem';
  const ratio = srcRootPx / 16;

  function normalizeHtmlFsForVar(val) {
    if (!val) return '1rem';
    const pct = /^(\d*\.?\d+)%$/.exec(val.trim());
    if (pct) return parseFloat((parseFloat(pct[1]) / 100).toFixed(6)) + 'rem';
    return val;
  }

  let remVarName = '--' + prefix + 'rem';
  if (mode === 'var-calc') {
    const bandVals = [];
    for (let b = 0; b < bands.length; b++) {
      const hSelf = htmlFin.bandMaps[b].get('self');
      const hFs = hSelf ? hSelf.get('font-size') : null;
      bandVals.push(normalizeHtmlFsForVar(hFs ? hFs.value : (srcRootPx + 'px')));
    }
    remVarName = '--' + prefix + 'rem-' + hashBase36(bandVals.join('|'), 5);
    for (let b = 0; b < bands.length; b++) {
      let rSelf = rootFin.bandMaps[b].get('self');
      if (!rSelf) { rSelf = new Map(); rootFin.bandMaps[b].set('self', rSelf); }
      rSelf.set(remVarName, {
        value: bandVals[b],
        important: false,
        prio: [0, 0, 0, 0, 0, 0, 0]
      });
    }
  }

  let totalRewritten = 0;
  function rewritePropMap(pMap, skipProp, isRoot) {
    if (!pMap) return;
    for (const [prop, entry] of pMap.entries()) {
      if (prop === skipProp) continue;
      if (isRoot && prop === 'font-size' && entry && entry.fromHtml) continue;
      if (!entry || !entry.value) continue;
      const res = rewriteRemInCssValue(entry.value, mode, ratio, remVarName);
      if (res.count > 0) {
        entry.value = res.value;
        totalRewritten += res.count;
      }
    }
  }

  const targets = [rootFin].concat(allFins);
  for (let i = 0; i < targets.length; i++) {
    const fin = targets[i];
    const skipProp = fin.isRoot ? remVarName : null;
    for (let b = 0; b < bands.length; b++) {
      for (const pMap of fin.bandMaps[b].values()) {
        rewritePropMap(pMap, skipProp, fin.isRoot);
      }
    }
    for (const tMap of fin.verbatimMaps.values()) {
      for (const pMap of tMap.values()) {
        rewritePropMap(pMap, skipProp, fin.isRoot);
      }
    }
    for (const tMap of fin.byMedia.values()) {
      for (const pMap of tMap.values()) {
        rewritePropMap(pMap, skipProp, fin.isRoot);
      }
    }
  }

  // Also rewrite rem inside @keyframes bodies
  if (keyframes) {
    for (const kf of keyframes.values()) {
      const res = rewriteRemInCssValue(kf.cssText, mode, ratio, remVarName);
      if (res.count > 0) {
        kf.cssText = res.value;
        totalRewritten += res.count;
      }
    }
  }

  reportData.remBase = {
    sourcePx: Math.round(srcRootPx * 100) / 100,
    ratio: Math.round(ratio * 10000) / 10000,
    mode,
    rewrittenCount: totalRewritten
  };
  reportData.warnings.push(
    'Source html font-size is ' + reportData.remBase.sourcePx + 'px (ratio ' + reportData.remBase.ratio + '); rewrote ' + totalRewritten + ' rem value(s) using ' + mode
  );
}

function convertRootOverflowForSticky(rootFin, allFins, bands, reportData) {
  let hasStickyOrFixed = false;
  for (let i = 0; i < allFins.length && !hasStickyOrFixed; i++) {
    const fin = allFins[i];
    for (let b = 0; b < bands.length && !hasStickyOrFixed; b++) {
      for (const pMap of fin.bandMaps[b].values()) {
        const pos = pMap.get('position');
        if (pos && (pos.value === 'sticky' || pos.value === '-webkit-sticky' || pos.value === 'fixed')) {
          hasStickyOrFixed = true;
          break;
        }
      }
    }
    for (let k = 0; k < fin.leftoverOrdered.length && !hasStickyOrFixed; k++) {
      const item = fin.leftoverOrdered[k];
      if (item.prop === 'position' && (item.value === 'sticky' || item.value === '-webkit-sticky' || item.value === 'fixed')) {
        hasStickyOrFixed = true;
      }
    }
  }

  let converted = false;
  for (let b = 0; b < bands.length; b++) {
    const sm = rootFin.bandMaps[b].get('self');
    if (!sm) continue;
    const ox = sm.get('overflow-x');
    if (!ox || ox.value !== 'hidden') continue;
    const oy = sm.get('overflow-y');
    const oyRestrictive = oy && (oy.value === 'hidden' || oy.value === 'scroll' || oy.value === 'auto');
    if (hasStickyOrFixed || !oyRestrictive) {
      sm.set('overflow-x', { ...ox, value: 'clip' });
      converted = true;
    }
  }
  for (let k = 0; k < rootFin.leftoverOrdered.length; k++) {
    const item = rootFin.leftoverOrdered[k];
    if (item.targetKey === 'self' && item.prop === 'overflow-x' && item.value === 'hidden') {
      item.value = 'clip';
      converted = true;
    }
  }

  if (converted) {
    reportData.rootOverflowClipConverted = true;
    reportData.warnings.push(
      'Converted body/html overflow-x: hidden to overflow-x: clip on root wrapper to preserve position: sticky/fixed'
    );
  }
}
