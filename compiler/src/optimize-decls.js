// OHC Compiler - Output Quality Passes (a) Constant/Static Var Substitution & No-Op Pruning, (b) Inherited-Value Elision

function parseVarCallAt(str, startIdx) {
  // Assumes str.slice(startIdx, startIdx + 4) === 'var('
  let i = startIdx + 4;
  const len = str.length;
  while (i < len && /\s/.test(str[i])) i++;
  const nameStart = i;
  while (i < len && /[a-zA-Z0-9_-]/.test(str[i])) i++;
  const varName = str.slice(nameStart, i);
  if (!varName.startsWith('--')) return null;

  let depth = 1;
  let commaIdx = -1;
  while (i < len && depth > 0) {
    const ch = str[i];
    if (ch === '\\') { i = skipEscape(str, i); continue; }
    if (ch === '"' || ch === "'") { i = skipString(str, i); continue; }
    if (ch === '(') depth++;
    else if (ch === ')') {
      depth--;
      if (depth === 0) break;
    } else if (ch === ',' && depth === 1 && commaIdx === -1) {
      commaIdx = i;
    }
    i++;
  }
  if (depth !== 0) return null;
  const fallback = commaIdx !== -1 ? str.slice(commaIdx + 1, i).trim() : null;
  return { varName, fallback, endIdx: i + 1 };
}

function substituteVarsInValue(val, resolveFn, depth, seenStack) {
  if (!val || val.indexOf('var(') === -1 || depth > 8) return { value: val, changed: false };
  let out = '';
  let i = 0;
  let changed = false;
  const len = val.length;
  const stack = seenStack || new Set();

  while (i < len) {
    const ch = val[i];
    if (ch === '"' || ch === "'") {
      const end = skipString(val, i);
      out += val.slice(i, end);
      i = end;
      continue;
    }
    if (ch === 'v' && val.slice(i, i + 4) === 'var(') {
      const parsed = parseVarCallAt(val, i);
      if (parsed) {
        if (stack.has(parsed.varName)) {
          // Cycle guard
          out += val.slice(i, parsed.endIdx);
          i = parsed.endIdx;
          continue;
        }
        const resolved = resolveFn(parsed.varName);
        if (resolved && resolved.status === 'value') {
          stack.add(parsed.varName);
          const inner = substituteVarsInValue(resolved.value, resolveFn, depth + 1, stack);
          stack.delete(parsed.varName);
          out += inner.value;
          changed = true;
          i = parsed.endIdx;
          continue;
        }
        if (resolved && resolved.status === 'undefined' && parsed.fallback !== null) {
          const fb = substituteVarsInValue(parsed.fallback, resolveFn, depth + 1, stack);
          out += fb.value;
          changed = true;
          i = parsed.endIdx;
          continue;
        }
        // Keep var() call, but still try substituting inside its fallback if any
        if (parsed.fallback !== null && parsed.fallback.indexOf('var(') !== -1) {
          const fb = substituteVarsInValue(parsed.fallback, resolveFn, depth + 1, stack);
          if (fb.changed) {
            out += 'var(' + parsed.varName + ', ' + fb.value + ')';
            changed = true;
            i = parsed.endIdx;
            continue;
          }
        }
        out += val.slice(i, parsed.endIdx);
        i = parsed.endIdx;
        continue;
      }
    }
    out += ch;
    i++;
  }
  return { value: out, changed };
}

function normalizeSubstitutedColorSyntax(val) {
  if (!val) return val;
  // Normalize Tailwind `rgb(R G B / 1)` -> `rgb(R, G, B)` and `rgb(R G B / 0.5)` -> `rgba(R, G, B, 0.5)`
  return val.replace(/rgb\(\s*(\d+)\s+(\d+)\s+(\d+)\s*\/\s*([0-9.]+%?)\s*\)/gi, (m, r, g, b, a) => {
    let alpha = a;
    if (alpha.endsWith('%')) {
      const pct = parseFloat(alpha);
      if (!Number.isFinite(pct)) return m;
      alpha = String(parseFloat((pct / 100).toFixed(4)));
    } else {
      const num = parseFloat(alpha);
      if (!Number.isFinite(num)) return m;
      alpha = String(num);
    }
    if (alpha === '1') return 'rgb(' + r + ', ' + g + ', ' + b + ')';
    return 'rgba(' + r + ', ' + g + ', ' + b + ', ' + alpha + ')';
  });
}

function splitTopLevelCommas(str) {
  const parts = [];
  let start = 0;
  let depth = 0;
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (ch === '"' || ch === "'") { i = skipString(str, i) - 1; continue; }
    if (ch === '(') depth++;
    else if (ch === ')' && depth > 0) depth--;
    else if (ch === ',' && depth === 0) {
      parts.push(str.slice(start, i).trim());
      start = i + 1;
    }
  }
  parts.push(str.slice(start).trim());
  return parts.filter(Boolean);
}

function isEmptyZeroShadowLayer(layer) {
  const s = layer.replace(/\s+/g, ' ').trim().toLowerCase();
  if (!s) return true;
  if (/^(?:inset\s+)?(?:0(?:px)?\s+){2,4}(?:#0000|#00000000|transparent|rgba?\(\s*0[\s,]+0[\s,]+0[\s,/]+0(?:\.0+)?\s*\))$/.test(s)) {
    return true;
  }
  if (/^(?:#0000|#00000000|transparent|rgba?\(\s*0[\s,]+0[\s,]+0[\s,/]+0(?:\.0+)?\s*\))\s+(?:0(?:px)?(?:\s+0(?:px)?){1,3})(?:\s+inset)?$/.test(s)) {
    return true;
  }
  return false;
}

function cleanBoxShadowValue(val) {
  if (!val || val === 'none' || val.indexOf('var(') !== -1) return val;
  const layers = splitTopLevelCommas(val);
  const kept = layers.filter(l => !isEmptyZeroShadowLayer(l));
  if (kept.length === 0) return 'none';
  if (kept.length === layers.length) return val;
  return kept.join(', ');
}

const IDENTITY_TRANSFORM_FN_RE = /^(?:translate\(\s*0(?:px|%|rem|em)?(?:\s*,\s*0(?:px|%|rem|em)?)?\s*\)|translate3d\(\s*0(?:px|%|rem|em)?\s*,\s*0(?:px|%|rem|em)?\s*,\s*0(?:px|%|rem|em)?\s*\)|translate[xyz]\(\s*0(?:px|%|rem|em)?\s*\)|rotate(?:[xyz])?\(\s*0(?:deg|rad|grad|turn)?\s*\)|skew[xy]?\(\s*0(?:deg|rad|grad|turn)?(?:\s*,\s*0(?:deg|rad|grad|turn)?)?\s*\)|scale\(\s*1(?:\s*,\s*1)?\s*\)|scale[xyz]\(\s*1\s*\)|scale3d\(\s*1\s*,\s*1\s*,\s*1\s*\))$/i;

function simplifyTransformValue(val) {
  if (!val || val === 'none' || val.indexOf('var(') !== -1) return { value: val, isAllIdentity: false };
  // Tokenize top-level transform functions
  const fns = [];
  let i = 0;
  const s = val.trim();
  while (i < s.length) {
    while (i < s.length && /\s/.test(s[i])) i++;
    if (i >= s.length) break;
    const start = i;
    while (i < s.length && s[i] !== '(' && !/\s/.test(s[i])) i++;
    if (i < s.length && s[i] === '(') {
      i = skipBalanced(s, i, '(', ')');
      fns.push(s.slice(start, i));
    } else {
      return { value: val, isAllIdentity: false };
    }
  }
  if (fns.length === 0) return { value: val, isAllIdentity: false };
  const nonIdentity = fns.filter(fn => !IDENTITY_TRANSFORM_FN_RE.test(fn.trim()));
  if (nonIdentity.length === 0) {
    return { value: 'none', isAllIdentity: true };
  }
  if (nonIdentity.length < fns.length) {
    return { value: nonIdentity.join(' '), isAllIdentity: false };
  }
  return { value: val, isAllIdentity: false };
}

function cleanTwEmptyHack(val) {
  if (!val) return '';
  if (val.indexOf('--tw-empty') === -1) return val;

  const len = val.length;
  let out = '';
  let i = 0;

  while (i < len) {
    const ch = val.charCodeAt(i);
    // Match 'var(' case-insensitively (ASCII only, so indices stay exact).
    if (
      (ch === 118 || ch === 86) && // v / V
      i + 3 < len &&
      (val.charCodeAt(i + 1) === 97 || val.charCodeAt(i + 1) === 65) && // a / A
      (val.charCodeAt(i + 2) === 114 || val.charCodeAt(i + 2) === 82) && // r / R
      val.charCodeAt(i + 3) === 40 // (
    ) {
      let p = i + 4;
      while (p < len && /\s/.test(val[p])) p++;
      if (val.startsWith('--tw-empty', p)) {
        p += 10;
        while (p < len && /\s/.test(val[p])) p++;
        if (p < len && val.charCodeAt(p) === 44) { // ','
          p++;
          let unclosedComment = false;
          while (p < len) {
            while (p < len && /\s/.test(val[p])) p++;
            if (p + 1 < len && val.charCodeAt(p) === 47 && val.charCodeAt(p + 1) === 42) { // '/*'
              const closeIdx = val.indexOf('*/', p + 2);
              if (closeIdx === -1) {
                unclosedComment = true;
                p = len;
                break;
              }
              p = closeIdx + 2;
              continue;
            }
            break;
          }
          if (!unclosedComment && p < len && val.charCodeAt(p) === 41) { // ')'
            i = p + 1;
            continue;
          }
        }
      }
      out += val.slice(i, p);
      i = p;
      continue;
    }

    const start = i;
    i++;
    while (i < len) {
      const c = val.charCodeAt(i);
      if (c === 118 || c === 86) break;
      i++;
    }
    out += val.slice(start, i);
  }

  if (out.trim() === '') return '';
  return out;
}

function unwrapNestedCalc(val) {
  if (!val || val.indexOf('calc(') === -1) return val;
  let out = '';
  let i = 0;
  const len = val.length;
  let mathDepth = 0;
  const parenKinds = [];

  while (i < len) {
    const ch = val[i];
    if (ch === '"' || ch === "'") {
      const end = skipString(val, i);
      out += val.slice(i, end);
      i = end;
      continue;
    }
    if (/[a-zA-Z-]/.test(ch)) {
      let j = i;
      while (j < len && /[a-zA-Z0-9_-]/.test(val[j])) j++;
      const ident = val.slice(i, j);
      if (j < len && val[j] === '(') {
        const low = ident.toLowerCase();
        const isMath = low === 'calc' || low === 'min' || low === 'max' || low === 'clamp';
        if (low === 'calc' && mathDepth > 0) {
          // Flatten nested calc( -> (
          parenKinds.push(false);
          out += '(';
        } else {
          parenKinds.push(isMath);
          if (isMath) mathDepth++;
          out += ident + '(';
        }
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
      if (wasMath && mathDepth > 0) mathDepth--;
      out += ch;
      i++;
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

function zeroForCssUnit(unit) {
  const u = (unit || '').toLowerCase();
  if (u === 'deg' || u === 'rad' || u === 'grad' || u === 'turn') return '0deg';
  if (u === 's' || u === 'ms') return '0s';
  if (u === '%') return '0%';
  if (u === '') return '0';
  return '0px';
}

function simplifyCalcExprBody(rawBody) {
  let s = rawBody.replace(/\s+/g, ' ').trim();
  const NUM = '([+-]?(?:\\d+(?:\\.\\d*)?|\\.\\d+))';
  const DIM = '([+-]?(?:\\d+(?:\\.\\d*)?|\\.\\d+))(px|rem|em|%|vw|vh|vmin|vmax|ch|ex|cm|mm|in|pt|pc|deg|rad|grad|turn|s|ms)';

  for (let pass = 0; pass < 8; pass++) {
    const prev = s;

    // 1. Pure-number binary ops inside parens: (1 - 0) -> 1
    s = s.replace(new RegExp('\\(\\s*' + NUM + '\\s*([+\\-*/])\\s*' + NUM + '\\s*\\)', 'g'), (m, a, op, b) => {
      const na = parseFloat(a), nb = parseFloat(b);
      if (!Number.isFinite(na) || !Number.isFinite(nb)) return m;
      if (op === '/' && nb === 0) return m;
      let res;
      if (op === '+') res = na + nb;
      else if (op === '-') res = na - nb;
      else if (op === '*') res = na * nb;
      else res = na / nb;
      return String(parseFloat(res.toFixed(6)));
    });

    // 2. Single-token parens: (2rem) -> 2rem, (1) -> 1
    s = s.replace(/\(\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[a-z%]+)?)\s*\)/gi, '$1');

    // 3. Dimension * 0 or 0 * Dimension (only when isolated from other * or /)
    s = s.replace(new RegExp('(^|[\\s(+-])' + DIM + '\\s*\\*\\s*0(?:\\.0+)?(?=$|[\\s)+-])', 'gi'), (_, pre, _n, unit) => {
      return pre + zeroForCssUnit(unit);
    });
    s = s.replace(new RegExp('(^|[\\s(+-])0(?:\\.0+)?\\s*\\*\\s*' + DIM + '(?=$|[\\s)+-])', 'gi'), (_, pre, _n, unit) => {
      return pre + zeroForCssUnit(unit);
    });

    // 4. Dimension * 1, 1 * Dimension, Dimension / 1
    s = s.replace(new RegExp('(^|[\\s(+-])' + DIM + '\\s*[*/]\\s*1(?:\\.0+)?(?=$|[\\s)+-])', 'gi'), (_, pre, n, unit) => {
      return pre + n + unit;
    });
    s = s.replace(new RegExp('(^|[\\s(+-])1(?:\\.0+)?\\s*\\*\\s*' + DIM + '(?=$|[\\s)+-])', 'gi'), (_, pre, n, unit) => {
      return pre + n + unit;
    });

    // 5. Dimension * number or number * Dimension (when standalone in whole body or parens)
    const wholeMul1 = new RegExp('^' + DIM + '\\s*\\*\\s*' + NUM + '$', 'i').exec(s);
    if (wholeMul1) {
      const prod = parseFloat(wholeMul1[1]) * parseFloat(wholeMul1[3]);
      if (Number.isFinite(prod)) {
        s = prod === 0 ? zeroForCssUnit(wholeMul1[2]) : (parseFloat(prod.toFixed(6)) + wholeMul1[2]);
      }
    }
    const wholeMul2 = new RegExp('^' + NUM + '\\s*\\*\\s*' + DIM + '$', 'i').exec(s);
    if (wholeMul2) {
      const prod = parseFloat(wholeMul2[1]) * parseFloat(wholeMul2[2]);
      if (Number.isFinite(prod)) {
        s = prod === 0 ? zeroForCssUnit(wholeMul2[3]) : (parseFloat(prod.toFixed(6)) + wholeMul2[3]);
      }
    }

    // 6. Pure-number binary op as whole body
    const wholeNum = new RegExp('^' + NUM + '\\s*([+\\-*/])\\s*' + NUM + '$').exec(s);
    if (wholeNum) {
      const na = parseFloat(wholeNum[1]), nb = parseFloat(wholeNum[3]), op = wholeNum[2];
      if (Number.isFinite(na) && Number.isFinite(nb) && !(op === '/' && nb === 0)) {
        const res = op === '+' ? na + nb : (op === '-' ? na - nb : (op === '*' ? na * nb : na / nb));
        s = String(parseFloat(res.toFixed(6)));
      }
    }

    // 7. Addition/subtraction of zero: `2rem + 0px` -> `2rem`
    s = s.replace(new RegExp('(^|[\\s(])' + DIM + '\\s+[+-]\\s+0(?:\\.0+)?(?:px|rem|em|%|deg|s)?(?=$|[\\s)])', 'gi'), (_, pre, n, unit) => {
      return pre + n + unit;
    });

    if (s === prev) break;
  }

  return s.trim();
}

function simplifyCalcInValue(val) {
  if (!val || val.indexOf('calc(') === -1) return val;
  const flat = unwrapNestedCalc(val);
  let out = '';
  let i = 0;
  const len = flat.length;
  while (i < len) {
    const ch = flat[i];
    if (ch === '"' || ch === "'") {
      const end = skipString(flat, i);
      out += flat.slice(i, end);
      i = end;
      continue;
    }
    if ((ch === 'c' || ch === 'C') && flat.slice(i, i + 5).toLowerCase() === 'calc(' &&
        (i === 0 || !/[a-zA-Z0-9_-]/.test(flat[i - 1]))) {
      const end = skipBalanced(flat, i + 4, '(', ')');
      const inner = flat.slice(i + 5, end - 1);
      const simp = simplifyCalcExprBody(inner);
      if (/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:px|rem|em|%|vw|vh|vmin|vmax|ch|ex|cm|mm|in|pt|pc|deg|rad|grad|turn|s|ms)?$/i.test(simp)) {
        out += simp;
      } else {
        out += 'calc(' + simp + ')';
      }
      i = end;
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

function substituteConstantVarsAndPruneNoOps(rootFin, allFins, finByEl, bands, hostDefaults, keyframes, propertyRules, options, reportData) {
  const allWithRoot = [rootFin].concat(allFins);
  const scratchEl = SAFE_DOM.createElement(document, 'div');
  const scratchStyle = SAFE_DOM.style(scratchEl);
  const docBody = SAFE_DOM.body(document);
  const docEl = SAFE_DOM.docEl(document);

  // 1. Collect animated / @property custom properties (never substitute these)
  const animatedVars = new Set();
  if (keyframes) {
    for (const kf of keyframes.values()) extractVarRefs(kf.cssText, animatedVars);
  }
  if (propertyRules) {
    for (let i = 0; i < propertyRules.length; i++) {
      if (propertyRules[i].name) animatedVars.add(propertyRules[i].name);
    }
  }

  // 2. Analyze every custom property across all elements/bands/targets/leftover
  const allDefinedVars = new Set();
  const emptySomewhereVars = new Set();
  const globalValByVar = new Map(); // varName -> string | Symbol('VARIES')
  const VARIES = Symbol('VARIES');
  const dynamicVarsPerEl = new Map(); // fin -> Set<varName>
  const sourceVarNames = new Map(); // canonical value -> preferred non-tw source var name

  function markDynamic(fin, varName) {
    let s = dynamicVarsPerEl.get(fin);
    if (!s) { s = new Set(); dynamicVarsPerEl.set(fin, s); }
    s.add(varName);
  }

  function recordDef(fin, varName, val, selfValForCompare, isStaticSelf) {
    allDefinedVars.add(varName);
    const cleaned = cleanTwEmptyHack(val);
    if (!cleaned || cleaned.trim() === '') {
      emptySomewhereVars.add(varName);
    }
    if (!isStaticSelf && val !== selfValForCompare) {
      markDynamic(fin, varName);
    }
    if (!globalValByVar.has(varName)) {
      globalValByVar.set(varName, val);
    } else if (globalValByVar.get(varName) !== val) {
      globalValByVar.set(varName, VARIES);
    }
    // Capture readable source var name for token extraction (non-Tailwind vars only)
    if (!varName.startsWith('--tw-') && val && val.trim() && val.indexOf('var(') === -1) {
      const canon = normalizeSubstitutedColorSyntax(val.trim()).toLowerCase();
      if (!sourceVarNames.has(canon)) {
        sourceVarNames.set(canon, varName.slice(2));
      }
    }
  }

  for (let i = 0; i < allWithRoot.length; i++) {
    const fin = allWithRoot[i];
    for (let b = 0; b < bands.length; b++) {
      const selfMap = fin.bandMaps[b].get('self');
      for (const [tKey, pMap] of fin.bandMaps[b].entries()) {
        for (const [p, e] of pMap.entries()) {
          if (!p.startsWith('--')) continue;
          const selfVal = selfMap && selfMap.has(p) ? selfMap.get(p).value : undefined;
          recordDef(fin, p, e.value, selfVal, tKey === 'self');
        }
      }
    }
    const b0Self = fin.bandMaps[0].get('self');
    for (let k = 0; k < fin.leftoverOrdered.length; k++) {
      const it = fin.leftoverOrdered[k];
      if (!it.prop.startsWith('--')) continue;
      const selfVal = b0Self && b0Self.has(it.prop) ? b0Self.get(it.prop).value : undefined;
      recordDef(fin, it.prop, it.value, selfVal, false);
    }
  }

  // Save preferred source variable names on options so Pass (c) Token Extraction can reuse them
  if (options) options._sourceVarNames = sourceVarNames;

  // A custom property with the EXACT SAME value at every definition site across the entire page
  // (even if restated in :hover, like Tailwind's `--tw-text-opacity: 1`) is strictly page-constant!
  const pageConstantVars = new Map();
  for (const [vName, val] of globalValByVar.entries()) {
    if (val === VARIES) continue;
    if (animatedVars.has(vName)) continue;
    pageConstantVars.set(vName, val);
  }

  // Build parent pointer lookup for fast ancestor chain walk
  function getParentFin(fin) {
    if (fin.isRoot) return null;
    let cur = fin.el ? SAFE_DOM.parentEl(fin.el) : null;
    while (cur && cur !== docBody && cur !== docEl) {
      const pf = finByEl.get(cur);
      if (pf) return pf;
      cur = SAFE_DOM.parentEl(cur);
    }
    return rootFin;
  }

  function isAutoResolvableDynamicVar(varName) {
    if (animatedVars.has(varName)) return false;
    return varName.startsWith('--tw-') || emptySomewhereVars.has(varName);
  }

  // 2b. C.1 target propagation: if a state/ctx target mutates a --tw-* or empty-somewhere custom prop
  // consumed by a `self` property (e.g. :hover { --tw-blur: blur(4px) } with self { filter: var(--tw-blur) }),
  // copy that consuming property into the state/ctx target so each target resolves to concrete literals!
  function hasStrictAncestorDynamicVar(fin, varName) {
    let cur = getParentFin(fin);
    while (cur) {
      const ds = dynamicVarsPerEl.get(cur);
      if (ds && ds.has(varName)) return true;
      cur = getParentFin(cur);
    }
    return false;
  }

  for (let i = 0; i < allWithRoot.length; i++) {
    const fin = allWithRoot[i];
    for (let b = 0; b < bands.length; b++) {
      const selfMap = fin.bandMaps[b].get('self');
      if (!selfMap || selfMap.size === 0) continue;

      // Build transitive var-dep map for custom props visible on fin in band b
      const localVarDeps = new Map();
      for (const [, pMap] of fin.bandMaps[b].entries()) {
        for (const [p, e] of pMap.entries()) {
          if (p.startsWith('--') && e.value && e.value.indexOf('var(') !== -1) {
            let ds = localVarDeps.get(p);
            if (!ds) { ds = new Set(); localVarDeps.set(p, ds); }
            extractVarRefs(e.value, ds);
          }
        }
      }

      // Compute transitive referenced auto-resolvable vars for each non-custom `self` prop
      const selfConsumers = [];
      for (const [prop, entry] of selfMap.entries()) {
        if (prop.startsWith('--') || !entry.value || entry.value.indexOf('var(') === -1) continue;
        const refs = new Set();
        extractVarRefs(entry.value, refs);
        const queue = Array.from(refs);
        while (queue.length > 0) {
          const v = queue.pop();
          const deps = localVarDeps.get(v);
          if (!deps) continue;
          for (const d of deps) {
            if (!refs.has(d)) { refs.add(d); queue.push(d); }
          }
        }
        const autoRefs = [];
        for (const v of refs) {
          if (isAutoResolvableDynamicVar(v) && !hasStrictAncestorDynamicVar(fin, v)) {
            autoRefs.push(v);
          }
        }
        if (autoRefs.length > 0) {
          selfConsumers.push({ prop, entry, autoRefs });
        }
      }
      if (selfConsumers.length === 0) continue;

      for (const [tKey, tMap] of fin.bandMaps[b].entries()) {
        if (tKey === 'self' || tKey.indexOf('::') !== -1) continue;
        const mutated = new Set();
        for (const p of tMap.keys()) {
          if (p.startsWith('--') && isAutoResolvableDynamicVar(p)) mutated.add(p);
        }
        if (mutated.size === 0) continue;
        for (let c = 0; c < selfConsumers.length; c++) {
          const cons = selfConsumers[c];
          if (tMap.has(cons.prop)) continue;
          if (cons.autoRefs.some(v => mutated.has(v))) {
            tMap.set(cons.prop, { ...cons.entry });
          }
        }
      }
    }
  }

  function makeBandResolver(fin, b, tKey) {
    // Resolve varName for element `fin` in band `b`, target `tKey`
    return function resolveFn(varName) {
      if (animatedVars.has(varName)) return null;
      if (varName === '--tw-empty' && !allDefinedVars.has('--tw-empty')) {
        return { status: 'value', value: '' };
      }
      if (pageConstantVars.has(varName)) {
        return { status: 'value', value: cleanTwEmptyHack(pageConstantVars.get(varName)) };
      }
      if (!allDefinedVars.has(varName)) {
        return { status: 'undefined' };
      }
      const allowPerTarget = isAutoResolvableDynamicVar(varName);
      // Walk up [fin, parent, ..., rootFin] for local/inherited custom property
      let cur = fin;
      let isSelfNode = true;
      while (cur) {
        const dynSet = dynamicVarsPerEl.get(cur);
        if (dynSet && dynSet.has(varName)) {
          if (!isSelfNode || !allowPerTarget) {
            return null;
          }
        }
        // Check target on self node first (only if tKey !== 'self'), then 'self'
        if (isSelfNode && tKey !== 'self') {
          const tm = cur.bandMaps[b].get(tKey);
          if (tm && tm.has(varName)) {
            return { status: 'value', value: cleanTwEmptyHack(tm.get(varName).value) };
          }
        }
        const sm = cur.bandMaps[b].get('self');
        if (sm && sm.has(varName)) {
          return { status: 'value', value: cleanTwEmptyHack(sm.get(varName).value) };
        }
        isSelfNode = false;
        cur = getParentFin(cur);
      }
      return { status: 'undefined' };
    };
  }

  function makeLeftoverResolver() {
    // Inside leftoverOrdered, only substitute strictly page-constant or globally-undefined vars
    return function resolveFn(varName) {
      if (animatedVars.has(varName)) return null;
      if (varName === '--tw-empty' && !allDefinedVars.has('--tw-empty')) {
        return { status: 'value', value: '' };
      }
      if (pageConstantVars.has(varName)) {
        return { status: 'value', value: cleanTwEmptyHack(pageConstantVars.get(varName)) };
      }
      if (!allDefinedVars.has(varName)) {
        return { status: 'undefined' };
      }
      return null;
    };
  }

  function validateSubstituted(prop, rawNew) {
    const noComments = stripCssComments(cleanTwEmptyHack(rawNew));
    const calcSimp = simplifyCalcInValue(noComments);
    const collapsed = normalizeSubstitutedColorSyntax(calcSimp.replace(/\s+/g, ' ').trim());
    if (collapsed === '') {
      if (prop === 'filter' || prop === 'backdrop-filter' || prop === '-webkit-backdrop-filter') {
        return 'none';
      }
      return null;
    }
    if (collapsed.indexOf('var(') !== -1) {
      return collapsed;
    }
    scratchStyle.cssText = '';
    scratchStyle.setProperty(prop, collapsed);
    const check = scratchStyle.getPropertyValue(prop);
    if (!check && prop !== 'content') {
      return null;
    }
    return collapsed;
  }

  let substitutedCount = 0;
  let noOpsDropped = 0;

  // 3. Perform substitution across all bands and leftoverOrdered
  const leftoverResolver = makeLeftoverResolver();
  for (let i = 0; i < allWithRoot.length; i++) {
    const fin = allWithRoot[i];
    for (let b = 0; b < bands.length; b++) {
      for (const [tKey, pMap] of fin.bandMaps[b].entries()) {
        const resolver = makeBandResolver(fin, b, tKey);
        for (const [prop, entry] of Array.from(pMap.entries())) {
          if (prop.startsWith('--')) continue;
          if (!entry.value) continue;
          if (entry.value.indexOf('var(') === -1) {
            if (entry.value.indexOf('calc(') !== -1) {
              const simplified = simplifyCalcInValue(entry.value);
              if (simplified !== entry.value) {
                const validated = validateSubstituted(prop, simplified);
                if (validated !== null) {
                  entry.value = validated;
                  noOpsDropped++;
                }
              }
            }
            continue;
          }
          const res = substituteVarsInValue(entry.value, resolver, 0);
          if (!res.changed) {
            if (entry.value.indexOf('calc(') !== -1) {
              const simplified = simplifyCalcInValue(entry.value);
              if (simplified !== entry.value) {
                const validated = validateSubstituted(prop, simplified);
                if (validated !== null) {
                  entry.value = validated;
                  noOpsDropped++;
                }
              }
            }
            continue;
          }
          const validated = validateSubstituted(prop, res.value);
          if (validated !== null) {
            entry.value = validated;
            // Expand resolved layout/border varShorthands to canonical longhands so band compression,
            // token extraction, and shorthand folding all handle them uniformly (avoiding 8-longhand `background` bloat)
            const expandableShorthand = /^(?:padding|margin|border(?:-(?:top|right|bottom|left|width|style|color|radius))?|inset|gap|overflow)$/.test(prop);
            if (entry.isVarShorthand && validated.indexOf('var(') === -1 && expandableShorthand) {
              scratchStyle.cssText = '';
              scratchStyle.setProperty(prop, validated);
              if (scratchStyle.length > 0) {
                pMap.delete(prop);
                for (let j = 0; j < scratchStyle.length; j++) {
                  const lp = scratchStyle[j];
                  const lv = scratchStyle.getPropertyValue(lp).trim();
                  if (!lv) continue;
                  if (lp.startsWith('border-image-') && lv === 'initial') continue;
                  const existing = pMap.get(lp);
                  if (existing && existing.afterShorthand) {
                    existing.afterShorthand = false;
                    continue;
                  }
                  pMap.set(lp, {
                    value: lv,
                    important: entry.important,
                    prio: entry.prio,
                    isVarShorthand: false,
                    afterShorthand: false
                  });
                }
              } else {
                entry.isVarShorthand = false;
              }
            } else if (entry.isVarShorthand && validated.indexOf('var(') === -1) {
              entry.isVarShorthand = false;
            }
            substitutedCount++;
          }
        }
      }
    }
    for (let k = 0; k < fin.leftoverOrdered.length; k++) {
      const it = fin.leftoverOrdered[k];
      if (it.prop.startsWith('--')) continue;
      if (!it.value) continue;
      if (it.value.indexOf('var(') === -1) {
        if (it.value.indexOf('calc(') !== -1) {
          const simplified = simplifyCalcInValue(it.value);
          if (simplified !== it.value) {
            const validated = validateSubstituted(it.prop, simplified);
            if (validated !== null) it.value = validated;
          }
        }
        continue;
      }
      const res = substituteVarsInValue(it.value, leftoverResolver, 0);
      if (!res.changed) continue;
      const validated = validateSubstituted(it.prop, res.value);
      if (validated !== null) {
        it.value = validated;
        if (it.isVarShorthand && validated.indexOf('var(') === -1) it.isVarShorthand = false;
        substitutedCount++;
      }
    }
  }

  // 4. Drop declarations that became no-ops (empty shadows, empty filters, identity transforms, zero-width borders, text-decoration inherit noise)
  // Check whether page has any position:fixed descendants (conservative guard for dropping identity transform)
  const hasFixedDescendant = new Set();
  for (let i = 0; i < allFins.length; i++) {
    const fin = allFins[i];
    let isFixed = false;
    for (let b = 0; b < bands.length && !isFixed; b++) {
      for (const pMap of fin.bandMaps[b].values()) {
        const pos = pMap.get('position');
        if (pos && pos.value === 'fixed') { isFixed = true; break; }
      }
    }
    if (isFixed) {
      let cur = fin.el ? SAFE_DOM.parentEl(fin.el) : null;
      while (cur && cur !== docBody && cur !== docEl) {
        hasFixedDescendant.add(cur);
        cur = SAFE_DOM.parentEl(cur);
      }
    }
  }

  // Precompute whether any ancestor has non-none text-decoration-line
  const hasUnderlinedAncestor = new Map();
  for (let i = 0; i < allFins.length; i++) {
    const fin = allFins[i];
    const pFin = getParentFin(fin);
    let ancHasTd = Boolean(pFin && hasUnderlinedAncestor.get(pFin));
    if (!ancHasTd && pFin) {
      for (let b = 0; b < bands.length && !ancHasTd; b++) {
        const psm = pFin.bandMaps[b].get('self');
        const td = psm ? psm.get('text-decoration-line') : null;
        if (td && td.value !== 'none' && td.value !== 'inherit') ancHasTd = true;
      }
    }
    hasUnderlinedAncestor.set(fin, ancHasTd);
  }

  for (let i = 0; i < allWithRoot.length; i++) {
    const fin = allWithRoot[i];

    // Check if transform is dynamically used (states/leftover/transition/animation/z-index/fixed children)
    let transformSensitive = hasFixedDescendant.has(fin.el);
    if (!transformSensitive) {
      for (let b = 0; b < bands.length && !transformSensitive; b++) {
        for (const [tKey, pMap] of fin.bandMaps[b].entries()) {
          if (tKey !== 'self' && pMap.has('transform')) { transformSensitive = true; break; }
          const zi = pMap.get('z-index');
          if (zi && zi.value !== 'auto') { transformSensitive = true; break; }
          if (pMap.has('transition-property') || pMap.has('transition') || pMap.has('animation-name') || pMap.has('animation')) {
            transformSensitive = true; break;
          }
        }
      }
    }

    for (let b = 0; b < bands.length; b++) {
      for (const [tKey, pMap] of fin.bandMaps[b].entries()) {
        // Clean box-shadow empty layers
        const bs = pMap.get('box-shadow');
        if (bs) {
          const cleaned = cleanBoxShadowValue(bs.value);
          if (cleaned !== bs.value) {
            bs.value = cleaned;
            noOpsDropped++;
          }
        }
        // Clean identity transform functions
        const tr = pMap.get('transform');
        if (tr) {
          const simplified = simplifyTransformValue(tr.value);
          if (simplified.isAllIdentity) {
            if (!transformSensitive && tKey === 'self') {
              tr.value = 'none';
              noOpsDropped++;
            }
          } else if (simplified.value !== tr.value) {
            tr.value = simplified.value;
            noOpsDropped++;
          }
        }
        // Clean Tailwind preflight `text-decoration-*: inherit` noise on self
        if (tKey === 'self' && !fin.isRoot && !fin.isSvgDescendant) {
          const tdLine = pMap.get('text-decoration-line');
          const ancTd = Boolean(hasUnderlinedAncestor.get(fin));
          if (tdLine && tdLine.value === 'inherit' && !ancTd) {
            // Check no state/leftover sets text-decoration on self
            const hostTd = hostDefaults.getHostComputed(fin.tag, fin.inputType, 'text-decoration-line');
            if (hostTd === 'none') {
              pMap.delete('text-decoration-line');
              noOpsDropped++;
            } else {
              tdLine.value = 'none';
            }
            for (const sub of ['text-decoration-style', 'text-decoration-color', 'text-decoration-thickness']) {
              const se = pMap.get(sub);
              if (se && se.value === 'inherit') {
                pMap.delete(sub);
                noOpsDropped++;
              }
            }
          } else if (!tdLine || tdLine.value === 'none') {
            for (const sub of ['text-decoration-style', 'text-decoration-color', 'text-decoration-thickness']) {
              const se = pMap.get(sub);
              if (se && (se.value === 'inherit' || se.value === 'initial')) {
                pMap.delete(sub);
                noOpsDropped++;
              }
            }
          }
        }
      }
    }

    // Re-run zero-width border pruning & host-default elision now that vars & no-ops resolved!
    pruneZeroWidthBorders(fin, bands, hostDefaults);
    if (!fin.isRoot && !fin.isSvgDescendant) {
      elideHostDefaults(fin, bands, hostDefaults);
    }
  }

  // Re-run custom property pruning to drop all now-unreferenced --tw-* and constant vars!
  pruneAndHoistCustomProps(rootFin, allFins, bands, keyframes, propertyRules);

  if (reportData) {
    reportData.optimizations = reportData.optimizations || {};
    reportData.optimizations.varsSubstituted = substitutedCount;
    reportData.optimizations.noOpsDropped = noOpsDropped;
  }
}

// ===== Pass (b): Inherited-Value Elision =====

const RELATIVE_INH_VALUE_RE = /(?:var\(|calc\(|clamp\(|min\(|max\(|%|\b(?:em|ex|ch|lh|rlh|smaller|larger|bolder|lighter)\b)/i;

function createValueCanonicalizer() {
  const cache = new Map();
  const el = SAFE_DOM.createElement(document, 'span');
  SAFE_DOM.style(el).cssText = 'position:fixed;left:-9999px;visibility:hidden;pointer-events:none;';
  const docEl = SAFE_DOM.docEl(document);
  SAFE_DOM.appendChild(docEl, el);
  const cs = SAFE_DOM.getComputedStyle(window, el);
  const elStyle = SAFE_DOM.style(el);

  function canonicalize(prop, val) {
    if (!val) return '';
    const trimmed = val.trim();
    if (prop === 'font-weight') {
      if (trimmed === 'normal') return '400';
      if (trimmed === 'bold') return '700';
      return trimmed;
    }
    if (prop === 'font-family') {
      return trimmed.split(',').map(p => {
        const t = p.trim();
        const m = /^["']([a-zA-Z0-9_-]+)["']$/.exec(t);
        return (m ? m[1] : t).toLowerCase();
      }).join(', ');
    }
    if (prop === 'color' || prop === 'text-emphasis-color' || prop === 'caret-color' || prop === '-webkit-text-fill-color') {
      const key = 'c:' + trimmed;
      if (cache.has(key)) return cache.get(key);
      elStyle.color = '';
      elStyle.color = trimmed;
      const out = elStyle.color ? cs.color : trimmed.toLowerCase();
      cache.set(key, out);
      return out;
    }
    if (trimmed === '0' || trimmed === '0px') return '0px';
    return trimmed.toLowerCase();
  }

  function destroy() {
    const p = SAFE_DOM.parentNode(el);
    if (p) SAFE_DOM.removeChild(p, el);
  }

  return { canonicalize, destroy };
}

function isSafeToElideInheritedProp(prop, val, parentVal, canonicalize) {
  if (!val || !parentVal || parentVal === '__UNKNOWN__') return false;
  if (val === 'inherit') return true;
  if (RELATIVE_INH_VALUE_RE.test(val) || RELATIVE_INH_VALUE_RE.test(parentVal)) return false;

  if (prop === 'line-height') {
    const uNum = /^(?:\d+(?:\.\d+)?|\.\d+)$/;
    const pxNum = /^(?:\d+(?:\.\d+)?|\.\d+)px$/i;
    if (val === 'normal' && parentVal === 'normal') return true;
    if (uNum.test(val) && uNum.test(parentVal)) {
      return Math.abs(parseFloat(val) - parseFloat(parentVal)) < 0.0001;
    }
    if (pxNum.test(val) && pxNum.test(parentVal)) {
      return Math.abs(parseFloat(val) - parseFloat(parentVal)) < 0.01;
    }
    return false;
  }

  return canonicalize(prop, val) === canonicalize(prop, parentVal);
}

function elideInheritedRedundancies(rootFin, allFins, finByEl, bands, hostDefaults, reportData) {
  const allWithRoot = [rootFin].concat(allFins);
  const canon = createValueCanonicalizer();
  let elidedCount = 0;

  try {
    // 1. Precompute dynamic inherited props per element (changed by any non-self target or leftover)
    const dynPropsByFin = new Map();
    for (let i = 0; i < allWithRoot.length; i++) {
      const fin = allWithRoot[i];
      let dSet = null;
      for (let b = 0; b < bands.length; b++) {
        for (const [tKey, pMap] of fin.bandMaps[b].entries()) {
          if (tKey === 'self') continue;
          for (const p of pMap.keys()) {
            if (!p.startsWith('--') && isInheritedProp(p)) {
              if (!dSet) { dSet = new Set(); dynPropsByFin.set(fin, dSet); }
              dSet.add(p);
            }
          }
        }
      }
      for (let k = 0; k < fin.leftoverOrdered.length; k++) {
        const p = fin.leftoverOrdered[k].prop;
        if (!p.startsWith('--') && isInheritedProp(p)) {
          if (!dSet) { dSet = new Set(); dynPropsByFin.set(fin, dSet); }
          dSet.add(p);
        }
      }
    }

    const docBody = SAFE_DOM.body(document);
    const docEl = SAFE_DOM.docEl(document);
    function getParentFin(fin) {
      if (fin.isRoot) return null;
      let cur = fin.el ? SAFE_DOM.parentEl(fin.el) : null;
      while (cur && cur !== docBody && cur !== docEl) {
        const pf = finByEl.get(cur);
        if (pf) return pf;
        cur = SAFE_DOM.parentEl(cur);
      }
      return rootFin;
    }

    // Track ancestor dynamic sets top-down: ancDynByFin.get(fin) = Set<prop> modified dynamically on any strict ancestor
    const ancDynByFin = new Map();
    ancDynByFin.set(rootFin, new Set());

    // Track effective inherited value per (fin -> Array[bands] of Map<prop, string>)
    const effByFin = new Map();
    const rootEff = bands.map((_, b) => {
      const m = new Map();
      const sm = rootFin.bandMaps[b].get('self');
      if (sm) {
        for (const [p, e] of sm.entries()) {
          if (!p.startsWith('--') && isInheritedProp(p)) {
            if (e.value === 'inherit' || e.value === 'initial' || e.value === 'unset' || e.value === 'revert' || RELATIVE_INH_VALUE_RE.test(e.value)) {
              m.set(p, '__UNKNOWN__');
            } else {
              m.set(p, e.value);
            }
          }
        }
      }
      return m;
    });
    effByFin.set(rootFin, rootEff);

    function getParentEffVal(parentFin, b, prop) {
      const pMap = effByFin.get(parentFin)[b];
      if (pMap.has(prop)) return pMap.get(prop);
      // Fallback to host root default if never set along ancestor chain
      const hc = hostDefaults.getHostRootComputed(prop);
      if (hc && hc !== '') return hc;
      return '__UNKNOWN__';
    }

    // Walk allFins in document order (every parent appears before its children)
    for (let i = 0; i < allFins.length; i++) {
      const fin = allFins[i];
      const parentFin = getParentFin(fin);

      // Compute ancestor dynamic set = parent's ancDyn U parent's own dynProps
      const ancDyn = new Set(ancDynByFin.get(parentFin) || []);
      const pDyn = dynPropsByFin.get(parentFin);
      if (pDyn) for (const p of pDyn) ancDyn.add(p);
      ancDynByFin.set(fin, ancDyn);

      const selfDyn = dynPropsByFin.get(fin);
      const finLeftoverProps = new Set();
      for (let k = 0; k < fin.leftoverOrdered.length; k++) finLeftoverProps.add(fin.leftoverOrdered[k].prop);

      const finEff = bands.map(() => new Map());
      effByFin.set(fin, finEff);

      for (let b = 0; b < bands.length; b++) {
        // Seed finEff[b] from parentEff[b] (marking UNKNOWN for props where this tag breaks host inheritance!)
        const pEffMap = effByFin.get(parentFin)[b];
        for (const [p, v] of pEffMap.entries()) {
          if (fin.isSvgDescendant || !hostDefaults.doesHostInherit(fin.tag, fin.inputType, p)) {
            finEff[b].set(p, '__UNKNOWN__');
          } else {
            finEff[b].set(p, v);
          }
        }

        const sm = fin.bandMaps[b].get('self');
        if (!sm) continue;

        for (const [prop, entry] of Array.from(sm.entries())) {
          if (prop.startsWith('--') || !isInheritedProp(prop)) continue;
          if (entry.isVarShorthand || entry.afterShorthand) {
            finEff[b].set(prop, '__UNKNOWN__');
            continue;
          }

          const canCheckElide =
            !fin.isSvgDescendant &&
            fin.tag !== 'svg' &&
            !ancDyn.has(prop) &&
            !finLeftoverProps.has(prop) &&
            !(entry.important && selfDyn && selfDyn.has(prop)) &&
            hostDefaults.doesHostInherit(fin.tag, fin.inputType, prop);

          const parentVal = getParentEffVal(parentFin, b, prop);

          if (canCheckElide && isSafeToElideInheritedProp(prop, entry.value, parentVal, canon.canonicalize)) {
            sm.delete(prop);
            elidedCount++;
            finEff[b].set(prop, parentVal);
          } else {
            if (entry.value === 'inherit') {
              finEff[b].set(prop, parentVal);
            } else if (entry.value === 'initial' || entry.value === 'unset' || entry.value === 'revert' || RELATIVE_INH_VALUE_RE.test(entry.value)) {
              finEff[b].set(prop, '__UNKNOWN__');
            } else {
              finEff[b].set(prop, entry.value);
            }
          }
        }
      }
    }
  } finally {
    canon.destroy();
  }

  if (reportData) {
    reportData.optimizations = reportData.optimizations || {};
    reportData.optimizations.inheritedElided = elidedCount;
  }
}
