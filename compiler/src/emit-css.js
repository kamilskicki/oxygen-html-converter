// OHC Compiler - Shorthand Compaction & Dialect / Leftover CSS Emission (Step 14)

function compactFourSides(pMap, prefix, suffix, shorthandName) {
  const t = prefix + 'top' + suffix;
  const r = prefix + 'right' + suffix;
  const b = prefix + 'bottom' + suffix;
  const l = prefix + 'left' + suffix;
  if (!pMap.has(t) || !pMap.has(r) || !pMap.has(b) || !pMap.has(l)) return;
  const et = pMap.get(t), er = pMap.get(r), eb = pMap.get(b), el = pMap.get(l);
  if (et.important !== er.important || et.important !== eb.important || et.important !== el.important) return;
  if (et.afterShorthand || er.afterShorthand || eb.afterShorthand || el.afterShorthand) return;

  const vt = et.value, vr = er.value, vb = eb.value, vl = el.value;
  let val;
  if (vt === vr && vr === vb && vb === vl) val = vt;
  else if (vt === vb && vr === vl) val = vt + ' ' + vr;
  else if (vr === vl) val = vt + ' ' + vr + ' ' + vb;
  else val = vt + ' ' + vr + ' ' + vb + ' ' + vl;

  pMap.delete(t); pMap.delete(r); pMap.delete(b); pMap.delete(l);
  pMap.set(shorthandName, { value: val, important: et.important, isVarShorthand: false, afterShorthand: false });
}

function compactBorderRadius(pMap) {
  const tl = 'border-top-left-radius';
  const tr = 'border-top-right-radius';
  const br = 'border-bottom-right-radius';
  const bl = 'border-bottom-left-radius';
  if (!pMap.has(tl) || !pMap.has(tr) || !pMap.has(br) || !pMap.has(bl)) return;
  const e1 = pMap.get(tl), e2 = pMap.get(tr), e3 = pMap.get(br), e4 = pMap.get(bl);
  if (e1.important !== e2.important || e1.important !== e3.important || e1.important !== e4.important) return;
  // Skip elliptical radii containing '/'
  if ([e1.value, e2.value, e3.value, e4.value].some(v => v.indexOf('/') !== -1 || /\s/.test(v))) return;

  let val;
  if (e1.value === e2.value && e2.value === e3.value && e3.value === e4.value) val = e1.value;
  else if (e1.value === e3.value && e2.value === e4.value) val = e1.value + ' ' + e2.value;
  else if (e2.value === e4.value) val = e1.value + ' ' + e2.value + ' ' + e3.value;
  else val = e1.value + ' ' + e2.value + ' ' + e3.value + ' ' + e4.value;

  pMap.delete(tl); pMap.delete(tr); pMap.delete(br); pMap.delete(bl);
  pMap.set('border-radius', { value: val, important: e1.important, isVarShorthand: false, afterShorthand: false });
}

function compactPair(pMap, propA, propB, shorthandName) {
  if (!pMap.has(propA) || !pMap.has(propB)) return;
  const ea = pMap.get(propA), eb = pMap.get(propB);
  if (ea.important !== eb.important) return;
  if (ea.afterShorthand || eb.afterShorthand) return;
  const val = ea.value === eb.value ? ea.value : (ea.value + ' ' + eb.value);
  pMap.delete(propA); pMap.delete(propB);
  pMap.set(shorthandName, { value: val, important: ea.important, isVarShorthand: false, afterShorthand: false });
}

function compactInset(pMap) {
  if (pMap.has('inset') || pMap.has('inset-block') || pMap.has('inset-inline')) return;
  const props = ['top', 'right', 'bottom', 'left'];
  for (let i = 0; i < 4; i++) {
    if (!pMap.has(props[i])) return;
  }
  const e = props.map(p => pMap.get(p));
  if (e[0].important !== e[1].important || e[0].important !== e[2].important || e[0].important !== e[3].important) return;
  if (e.some(x => x.afterShorthand || x.isVarShorthand)) return;
  const [vt, vr, vb, vl] = e.map(x => x.value);
  let val;
  if (vt === vr && vr === vb && vb === vl) val = vt;
  else if (vt === vb && vr === vl) val = vt + ' ' + vr;
  else if (vr === vl) val = vt + ' ' + vr + ' ' + vb;
  else val = vt + ' ' + vr + ' ' + vb + ' ' + vl;
  for (let i = 0; i < 4; i++) pMap.delete(props[i]);
  pMap.set('inset', { value: val, important: e[0].important, isVarShorthand: false, afterShorthand: false });
}

function compactBorders(pMap) {
  if (pMap.has('border') || pMap.has('border-width') || pMap.has('border-style') || pMap.has('border-color')) return;
  for (const k of pMap.keys()) {
    if (k.startsWith('border-image')) return;
  }
  const sides = ['top', 'right', 'bottom', 'left'];
  const sideEntries = {};
  for (let i = 0; i < sides.length; i++) {
    const s = sides[i];
    if (pMap.has('border-' + s)) continue;
    const wp = 'border-' + s + '-width';
    const sp = 'border-' + s + '-style';
    const cp = 'border-' + s + '-color';
    if (!pMap.has(wp) || !pMap.has(sp) || !pMap.has(cp)) continue;
    const ew = pMap.get(wp), es = pMap.get(sp), ec = pMap.get(cp);
    if (ew.important !== es.important || ew.important !== ec.important) continue;
    if (ew.afterShorthand || es.afterShorthand || ec.afterShorthand) continue;
    if (ew.isVarShorthand || es.isVarShorthand || ec.isVarShorthand) continue;
    // Skip if any single part has spaces (unlikely for single-side longhand)
    if (/\s/.test(ew.value) || /\s/.test(es.value)) continue;
    const colorPart = ec.value.toLowerCase() === 'currentcolor' ? '' : (' ' + ec.value);
    const val = ew.value + ' ' + es.value + colorPart;
    sideEntries[s] = { wp, sp, cp, val, important: ew.important };
  }

  // If all 4 sides folded identically and no other border-{side}-* exists, fold into single `border`
  if (sideEntries.top && sideEntries.right && sideEntries.bottom && sideEntries.left) {
    const t = sideEntries.top;
    if (
      sideEntries.right.val === t.val && sideEntries.bottom.val === t.val && sideEntries.left.val === t.val &&
      sideEntries.right.important === t.important && sideEntries.bottom.important === t.important && sideEntries.left.important === t.important
    ) {
      for (let i = 0; i < sides.length; i++) {
        const se = sideEntries[sides[i]];
        pMap.delete(se.wp); pMap.delete(se.sp); pMap.delete(se.cp);
      }
      pMap.set('border', { value: t.val, important: t.important, isVarShorthand: false, afterShorthand: false });
      return;
    }
  }

  // Otherwise fold individual complete sides into `border-{side}`
  for (let i = 0; i < sides.length; i++) {
    const s = sides[i];
    const se = sideEntries[s];
    if (!se) continue;
    pMap.delete(se.wp); pMap.delete(se.sp); pMap.delete(se.cp);
    pMap.set('border-' + s, { value: se.val, important: se.important, isVarShorthand: false, afterShorthand: false });
  }
}

function sanitizeCssValueForEmit(val) {
  if (!val || (val.indexOf('<') === -1 && val.indexOf('</') === -1)) return val;
  let out = '';
  let last = 0;
  scanSvgDataUrls(val, (hit) => {
    out += val.slice(last, hit.start);
    if (/;base64,/i.test(hit.rawInner)) {
      out += val.slice(hit.start, hit.end);
    } else {
      const encoded = hit.rawInner.replace(/</g, '%3C').replace(/>/g, '%3E');
      out += 'url(' + encoded + ')';
    }
    last = hit.end;
  });
  out = last === 0 ? val : (out + val.slice(last));
  if (out.indexOf('</') !== -1) {
    out = out.replace(/<\//g, '\\3c /');
  }
  return out;
}

function isAllNormalTransitionBehavior(val) {
  if (!val) return true;
  const parts = splitTopLevelCommas(String(val));
  return parts.length > 0 && parts.every(p => p === 'normal' || p === 'initial');
}

function compactTransition(pMap) {
  if (pMap.has('transition')) return;
  const tb = pMap.get('transition-behavior');
  if (tb && !isAllNormalTransitionBehavior(tb.value)) return;
  const ep = pMap.get('transition-property');
  const ed = pMap.get('transition-duration');
  if (!ep || !ed) return;
  const et = pMap.get('transition-timing-function');
  const el = pMap.get('transition-delay');
  const present = [ep, ed];
  if (et) present.push(et);
  if (el) present.push(el);
  for (let i = 0; i < present.length; i++) {
    const e = present[i];
    if (e.important !== ep.important) return;
    if (e.afterShorthand || e.isVarShorthand) return;
    if (!e.value || e.value.indexOf('var(') !== -1) return;
    if (/^(?:inherit|initial|unset|revert|revert-layer)$/i.test(e.value.trim())) return;
  }

  const props = splitTopLevelCommas(ep.value);
  const durs = splitTopLevelCommas(ed.value);
  const tfs = et ? splitTopLevelCommas(et.value) : ['ease'];
  const dels = el ? splitTopLevelCommas(el.value) : ['0s'];
  if (props.length === 0 || durs.length === 0 || tfs.length === 0 || dels.length === 0) return;

  const n = props.length;
  if ((durs.length !== 1 && durs.length !== n) || (tfs.length !== 1 && tfs.length !== n) || (dels.length !== 1 && dels.length !== n)) {
    return;
  }

  if (n === 1 && props[0].toLowerCase() === 'none' && (durs[0] === '0s' || durs[0] === '0ms') && (dels[0] === '0s' || dels[0] === '0ms')) {
    pMap.delete('transition-property');
    pMap.delete('transition-duration');
    pMap.delete('transition-timing-function');
    pMap.delete('transition-delay');
    if (tb) pMap.delete('transition-behavior');
    pMap.set('transition', { value: 'none', important: ep.important, isVarShorthand: false, afterShorthand: false });
    return;
  }

  const items = [];
  for (let i = 0; i < n; i++) {
    const p = props[i];
    const d = durs[i % durs.length];
    const t = tfs[i % tfs.length];
    const dl = dels[i % dels.length];
    const hasDelay = dl !== '0s' && dl !== '0ms';
    const hasCustomEase = t.toLowerCase() !== 'ease';
    let seg = p + ' ' + d;
    if (hasCustomEase) seg += ' ' + t;
    if (hasDelay) seg += ' ' + dl;
    items.push(seg);
  }

  pMap.delete('transition-property');
  pMap.delete('transition-duration');
  pMap.delete('transition-timing-function');
  pMap.delete('transition-delay');
  if (tb) pMap.delete('transition-behavior');
  pMap.set('transition', { value: items.join(', '), important: ep.important, isVarShorthand: false, afterShorthand: false });
}

const ANIMATION_RESERVED_KEYWORDS = new Set([
  'none', 'infinite', 'normal', 'reverse', 'alternate', 'alternate-reverse',
  'forwards', 'backwards', 'both', 'running', 'paused',
  'ease', 'linear', 'ease-in', 'ease-out', 'ease-in-out', 'step-start', 'step-end'
]);

function compactAnimation(pMap) {
  if (pMap.has('animation')) return;
  if (
    pMap.has('animation-timeline') || pMap.has('animation-range') ||
    pMap.has('animation-range-start') || pMap.has('animation-range-end') ||
    pMap.has('animation-composition')
  ) {
    return;
  }
  const en = pMap.get('animation-name');
  const ed = pMap.get('animation-duration');
  if (!en || !ed) return;
  const et = pMap.get('animation-timing-function');
  const el = pMap.get('animation-delay');
  const ei = pMap.get('animation-iteration-count');
  const er = pMap.get('animation-direction');
  const ef = pMap.get('animation-fill-mode');
  const ep = pMap.get('animation-play-state');
  const present = [en, ed];
  if (et) present.push(et);
  if (el) present.push(el);
  if (ei) present.push(ei);
  if (er) present.push(er);
  if (ef) present.push(ef);
  if (ep) present.push(ep);
  for (let i = 0; i < present.length; i++) {
    const e = present[i];
    if (e.important !== en.important) return;
    if (e.afterShorthand || e.isVarShorthand) return;
    if (!e.value || e.value.indexOf('var(') !== -1) return;
    if (/^(?:inherit|initial|unset|revert|revert-layer)$/i.test(e.value.trim())) return;
  }

  const names = splitTopLevelCommas(en.value);
  const durs = splitTopLevelCommas(ed.value);
  const tfs = et ? splitTopLevelCommas(et.value) : ['ease'];
  const dels = el ? splitTopLevelCommas(el.value) : ['0s'];
  const iters = ei ? splitTopLevelCommas(ei.value) : ['1'];
  const dirs = er ? splitTopLevelCommas(er.value) : ['normal'];
  const fills = ef ? splitTopLevelCommas(ef.value) : ['none'];
  const plays = ep ? splitTopLevelCommas(ep.value) : ['running'];
  const n = names.length;
  if (n === 0) return;
  const lists = [durs, tfs, dels, iters, dirs, fills, plays];
  for (let i = 0; i < lists.length; i++) {
    if (lists[i].length !== 1 && lists[i].length !== n) return;
  }

  const items = [];
  for (let i = 0; i < n; i++) {
    const nm = names[i].trim();
    if (!nm || ANIMATION_RESERVED_KEYWORDS.has(nm.toLowerCase()) || /\s/.test(nm)) return;
    const d = durs[i % durs.length];
    const t = tfs[i % tfs.length];
    const dl = dels[i % dels.length];
    const it = iters[i % iters.length];
    const dr = dirs[i % dirs.length];
    const fl = fills[i % fills.length];
    const pl = plays[i % plays.length];
    const segs = [d];
    if (t.toLowerCase() !== 'ease') segs.push(t);
    if (dl !== '0s' && dl !== '0ms') segs.push(dl);
    if (it !== '1') segs.push(it);
    if (dr.toLowerCase() !== 'normal') segs.push(dr);
    if (fl.toLowerCase() !== 'none') segs.push(fl);
    if (pl.toLowerCase() !== 'running') segs.push(pl);
    segs.push(nm);
    items.push(segs.join(' '));
  }

  pMap.delete('animation-name');
  pMap.delete('animation-duration');
  pMap.delete('animation-timing-function');
  pMap.delete('animation-delay');
  pMap.delete('animation-iteration-count');
  pMap.delete('animation-direction');
  pMap.delete('animation-fill-mode');
  pMap.delete('animation-play-state');
  pMap.set('animation', { value: items.join(', '), important: en.important, isVarShorthand: false, afterShorthand: false });
}

function compactFlex(pMap) {
  if (pMap.has('flex')) return;
  const eg = pMap.get('flex-grow');
  const es = pMap.get('flex-shrink');
  const eb = pMap.get('flex-basis');
  if (!eg || !es || !eb) return;
  if (eg.important !== es.important || eg.important !== eb.important) return;
  if (eg.afterShorthand || es.afterShorthand || eb.afterShorthand) return;
  if (eg.isVarShorthand || es.isVarShorthand || eb.isVarShorthand) return;
  const g = eg.value.trim(), s = es.value.trim(), b = eb.value.trim();
  if (/^(?:inherit|initial|unset|revert|revert-layer)$/i.test(g) ||
      /^(?:inherit|initial|unset|revert|revert-layer)$/i.test(s) ||
      /^(?:inherit|initial|unset|revert|revert-layer)$/i.test(b)) return;
  if (g.indexOf('var(') !== -1 || s.indexOf('var(') !== -1 || b.indexOf('var(') !== -1) return;
  let val;
  if (g === '1' && s === '1' && (b === '0%' || b === '0px')) val = '1';
  else if (g === '0' && s === '0' && b === 'auto') val = 'none';
  else if (g === '1' && s === '1' && b === 'auto') val = 'auto';
  else val = g + ' ' + s + ' ' + b;
  pMap.delete('flex-grow');
  pMap.delete('flex-shrink');
  pMap.delete('flex-basis');
  pMap.set('flex', { value: val, important: eg.important, isVarShorthand: false, afterShorthand: false });
}

function formatDeclList(rawMap) {
  const pMap = new Map(rawMap);
  if (!pMap.has('padding')) compactFourSides(pMap, 'padding-', '', 'padding');
  if (!pMap.has('margin')) compactFourSides(pMap, 'margin-', '', 'margin');
  if (!pMap.has('border-radius')) compactBorderRadius(pMap);
  compactInset(pMap);
  compactBorders(pMap);
  if (!pMap.has('border') && !pMap.has('border-width')) {
    compactFourSides(pMap, 'border-', '-width', 'border-width');
  }
  if (!pMap.has('border') && !pMap.has('border-style')) {
    compactFourSides(pMap, 'border-', '-style', 'border-style');
  }
  if (!pMap.has('border') && !pMap.has('border-color')) {
    compactFourSides(pMap, 'border-', '-color', 'border-color');
  }
  compactTransition(pMap);
  compactAnimation(pMap);
  compactFlex(pMap);
  if (!pMap.has('gap')) compactPair(pMap, 'row-gap', 'column-gap', 'gap');
  if (!pMap.has('overflow') && pMap.has('overflow-x') && pMap.has('overflow-y') &&
      pMap.get('overflow-x').value === pMap.get('overflow-y').value) {
    compactPair(pMap, 'overflow-x', 'overflow-y', 'overflow');
  }

  // Order: custom props first, then varShorthands, then normal props, then afterShorthand overrides
  const entries = Array.from(pMap.entries());
  entries.sort((a, b) => {
    const [pa, ea] = a;
    const [pb, eb] = b;
    const rankA = pa.startsWith('--') ? 0 : (ea.isVarShorthand ? 1 : (ea.afterShorthand ? 3 : 2));
    const rankB = pb.startsWith('--') ? 0 : (eb.isVarShorthand ? 1 : (eb.afterShorthand ? 3 : 2));
    if (rankA !== rankB) return rankA - rankB;
    return pa < pb ? -1 : (pa > pb ? 1 : 0);
  });

  const parts = [];
  for (let i = 0; i < entries.length; i++) {
    const [prop, entry] = entries[i];
    parts.push(prop + ':' + sanitizeCssValueForEmit(entry.value) + (entry.important ? '!important' : ''));
  }
  return parts.join(';');
}

function buildSelectorForTarget(className, tKey, fin, elToClass) {
  if (tKey === 'self') return '.' + className;
  if (tKey.startsWith('self')) {
    return '.' + className + tKey.slice(4);
  }
  if (tKey.startsWith('ctx:')) {
    const meta = fin.ctxMeta.get(tKey);
    if (!meta) return null;
    const ancClassRaw = elToClass.get(meta.ancEl);
    if (!ancClassRaw) return null;
    const ancParts = ancClassRaw.trim().split(/\s+/).filter(Boolean);
    if (ancParts.length === 0) return null;
    const ancCompound = '.' + ancParts.join('.');
    const combStr = meta.comb === ' ' ? ' ' : (' ' + meta.comb + ' ');
    if (meta.wrapFormControlSibling) {
      const ancSel = ancCompound + meta.ancDyn;
      return ':is(' + ancSel + ', div:has(> ' + ancSel + '))' + combStr + '.' + className + (meta.subjectSuffix || '');
    }
    return ancCompound + meta.ancDyn + combStr + '.' + className + (meta.subjectSuffix || '');
  }
  return null;
}

function emitTargetRulesForContext(className, tMap, fin, elToClass, seenSet, outRules) {
  if (!tMap || tMap.size === 0) return;
  // Order: self first, then self:state / self::pe in LVHFA baseline order (single states before combined), then ctx rules
  const keys = Array.from(tMap.keys());
  keys.sort(compareTargetKeysForEmit);

  // Merge declarations if two ctx keys happen to produce the identical selector (e.g. shared ancestor class!)
  const bySelector = new Map();
  const selOrder = [];
  for (let i = 0; i < keys.length; i++) {
    const tKey = keys[i];
    const sel = buildSelectorForTarget(className, tKey, fin, elToClass);
    if (!sel) continue;
    const pMap = tMap.get(tKey);
    if (!pMap || pMap.size === 0) continue;
    let merged = bySelector.get(sel);
    if (!merged) {
      merged = new Map();
      bySelector.set(sel, merged);
      selOrder.push(sel);
    }
    for (const [p, e] of pMap.entries()) {
      merged.set(p, e);
    }
  }

  for (let i = 0; i < selOrder.length; i++) {
    const sel = selOrder[i];
    if (seenSet.has(sel)) continue;
    seenSet.add(sel);
    const declText = formatDeclList(bySelector.get(sel));
    if (declText) {
      outRules.push(sel + '{' + declText + '}');
    }
  }
}

function emitClassBlock(className, fin, bands, elToClass, seenByBand, outLines) {
  // Base (B0) rules: self, state/pe, ctx
  emitTargetRulesForContext(className, fin.compressedBands[0], fin, elToClass, seenByBand[0], outLines);

  // Breakpoints widest to narrowest: B1..B4
  for (let b = 1; b < bands.length; b++) {
    const tMap = fin.compressedBands[b];
    if (!tMap || tMap.size === 0) continue;
    const bandRules = [];
    emitTargetRulesForContext(className, tMap, fin, elToClass, seenByBand[b], bandRules);
    if (bandRules.length > 0) {
      outLines.push('@media (max-width: ' + bands[b].maxWidth + 'px){' + bandRules.join('') + '}');
    }
  }
}

function emitAllCss(rootFin, synth, bands, mediaEvalMap, usedKeyframes, usedFontFaces, propertyRules, fontImports, options, reportData) {
  const prefix = options.prefix || 'ohc-';
  const dialectLines = [];
  const seenByBand = bands.map(() => new Set());

  // 1. Shared reusable font-token classes (deduplicated across pages)
  const fontTokenClasses = synth.fontTokenClasses || [];
  for (let i = 0; i < fontTokenClasses.length; i++) {
    const ft = fontTokenClasses[i];
    const rule = '.' + ft.className + '{' + ft.varName + ':' + sanitizeCssValueForEmit(ft.value) + '}';
    dialectLines.push(rule);
    seenByBand[0].add('.' + ft.className);
  }

  // 2. Root class
  emitClassBlock(synth.tempRootClass, rootFin, bands, synth.elToClass, seenByBand, dialectLines);

  // 2. Synthesized classes in document order of first use
  for (let i = 0; i < synth.orderedClasses.length; i++) {
    const entry = synth.orderedClasses[i];
    emitClassBlock(entry.className, entry.fin, bands, synth.elToClass, seenByBand, dialectLines);
  }

  // 3. Nested SVG descendant rules (if any couldn't be simple presentation attributes)
  for (let i = 0; i < synth.svgDescClasses.length; i++) {
    const item = synth.svgDescClasses[i];
    const nestedPrefix = item.svgClass + ' .' + item.className;
    // Emit B0 + B1..B4
    const b0 = item.fin.compressedBands[0];
    if (b0 && b0.size > 0) {
      emitTargetRulesForContext(nestedPrefix, b0, item.fin, synth.elToClass, seenByBand[0], dialectLines);
    }
    for (let b = 1; b < bands.length; b++) {
      const tb = item.fin.compressedBands[b];
      if (!tb || tb.size === 0) continue;
      const bandRules = [];
      emitTargetRulesForContext(nestedPrefix, tb, item.fin, synth.elToClass, seenByBand[b], bandRules);
      if (bandRules.length > 0) {
        dialectLines.push('@media (max-width: ' + bands[b].maxWidth + 'px){' + bandRules.join('') + '}');
      }
    }
  }

  // 4. Used @keyframes (renamed)
  for (let i = 0; i < usedKeyframes.length; i++) {
    dialectLines.push(usedKeyframes[i].cssText);
  }

  const rawDialect = dialectLines.join('\n');

  // Build leftover CSS:
  // 1. @import for Google Fonts
  // 2. @font-face (used families)
  // 3. @property
  // 4. Verbatim @media rules
  const leftoverLines = [];
  for (let i = 0; i < fontImports.length; i++) {
    leftoverLines.push('@import url("' + escapeCssString(fontImports[i], '"') + '");');
  }
  for (let i = 0; i < usedFontFaces.length; i++) {
    leftoverLines.push(usedFontFaces[i]);
  }
  for (let i = 0; i < propertyRules.length; i++) {
    leftoverLines.push(propertyRules[i].cssText);
  }

  // Emit leftover rules preserving exact per-class priority order (C2 inexact-property rule + @container)
  const verbatimReportCounts = new Map(); // mediaKey -> rule count

  function wrapAtRuleStack(ruleText, mKey) {
    if (!mKey) return ruleText;
    const mInfo = mediaEvalMap.get(mKey);
    const stack = mInfo && mInfo.rawStack ? mInfo.rawStack : [{ type: 'media', cond: mKey }];
    let wrapped = ruleText;
    for (let s = stack.length - 1; s >= 0; s--) {
      const f = stack[s];
      if (typeof f === 'string') {
        wrapped = '@media ' + f + '{' + wrapped + '}';
      } else if (f.type === 'media') {
        wrapped = '@media ' + f.cond + '{' + wrapped + '}';
      } else if (f.type === 'container') {
        wrapped = '@container ' + f.cond + '{' + wrapped + '}';
      } else if (f.type === 'starting-style') {
        wrapped = '@starting-style{' + wrapped + '}';
      }
    }
    return wrapped;
  }

  function emitLeftoverFor(className, fin) {
    if (fin.needsFormControlWrapperContents) {
      const childSels = [];
      const ctrls = fin.wrappedFormControlChildren || [];
      for (let c = 0; c < ctrls.length; c++) {
        const cCls = synth.elToClass.get(ctrls[c]);
        if (cCls) {
          const cParts = cCls.trim().split(/\s+/).filter(Boolean);
          const first = '.' + cParts.join('.');
          if (childSels.indexOf('> ' + first) === -1) childSels.push('> ' + first);
        } else {
          const tag = SAFE_DOM.tagName(ctrls[c]).toLowerCase();
          if (tag && childSels.indexOf('> ' + tag) === -1) childSels.push('> ' + tag);
        }
      }
      if (childSels.length > 0) {
        leftoverLines.push('.' + className + '>div:has(' + childSels.join(',') + '){display:contents}');
      }
    }
    if (!fin.compressedLeftover || fin.compressedLeftover.length === 0) return;
    // Coalesce consecutive entries sharing the exact same (mediaKey, selector) without reordering across priorities
    const runs = [];
    for (let i = 0; i < fin.compressedLeftover.length; i++) {
      const it = fin.compressedLeftover[i];
      const sel = buildSelectorForTarget(className, it.targetKey, fin, synth.elToClass);
      if (!sel) continue;
      const last = runs.length > 0 ? runs[runs.length - 1] : null;
      if (last && last.mediaKey === it.mediaKey && last.sel === sel && !last.props.has(it.prop)) {
        last.props.set(it.prop, {
          value: it.value,
          important: it.important,
          isVarShorthand: it.isVarShorthand,
          afterShorthand: it.afterShorthand
        });
      } else {
        const pMap = new Map();
        pMap.set(it.prop, {
          value: it.value,
          important: it.important,
          isVarShorthand: it.isVarShorthand,
          afterShorthand: it.afterShorthand
        });
        runs.push({ mediaKey: it.mediaKey, sel, props: pMap });
      }
    }
    for (let i = 0; i < runs.length; i++) {
      const r = runs[i];
      const declText = formatDeclList(r.props);
      if (!declText) continue;
      const ruleText = r.sel + '{' + declText + '}';
      leftoverLines.push(wrapAtRuleStack(ruleText, r.mediaKey));
      if (r.mediaKey) {
        verbatimReportCounts.set(r.mediaKey, (verbatimReportCounts.get(r.mediaKey) || 0) + 1);
      }
    }
  }

  emitLeftoverFor(synth.tempRootClass, rootFin);
  for (let i = 0; i < synth.orderedClasses.length; i++) {
    const entry = synth.orderedClasses[i];
    emitLeftoverFor(entry.className, entry.fin);
  }
  for (let i = 0; i < synth.svgDescClasses.length; i++) {
    const item = synth.svgDescClasses[i];
    emitLeftoverFor(item.svgClass + ' .' + item.className, item.fin);
  }

  const verbatimReport = [];
  for (const [mKey, ruleCount] of verbatimReportCounts.entries()) {
    verbatimReport.push({ media: mKey, rules: ruleCount });
  }

  const rawLeftover = leftoverLines.join('\n');

  // Compute deterministic final root class name from whole page CSS (dialect + leftover)
  const usedClassSet = new Set(synth.orderedClasses.map(e => e.className));
  for (let i = 0; i < fontTokenClasses.length; i++) usedClassSet.add(fontTokenClasses[i].className);
  const rootSeed = (rawDialect || 'empty') + '\n/*L*/\n' + rawLeftover;
  const fullRootHash = hashBase36(rootSeed, 10);
  let rootHashLen = 5;
  let finalRootClass = prefix + 'page-' + fullRootHash.slice(0, rootHashLen);
  while (usedClassSet.has(finalRootClass) && rootHashLen < fullRootHash.length) {
    rootHashLen++;
    finalRootClass = prefix + 'page-' + fullRootHash.slice(0, rootHashLen);
  }

  const finalDialectCss = rawDialect.split(synth.tempRootClass).join(finalRootClass);
  const finalLeftoverCss = rawLeftover.split(synth.tempRootClass).join(finalRootClass);

  // Update report metrics
  reportData.breakpoints.verbatim = verbatimReport;
  reportData.output.classes = synth.orderedClasses.length + fontTokenClasses.length + (rootFin.compressedBands.some(m => m.size > 0) || (rootFin.compressedLeftover && rootFin.compressedLeftover.length > 0) ? 1 : 0);
  reportData.output.rules = seenByBand.reduce((acc, s) => acc + s.size, 0);

  return {
    rootClass: finalRootClass,
    extraRootClasses: fontTokenClasses.map(ft => ft.className),
    css: finalDialectCss,
    leftoverCss: finalLeftoverCss
  };
}
