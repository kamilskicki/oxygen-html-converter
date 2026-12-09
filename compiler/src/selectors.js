// OHC Compiler - CSS Selector Parsing, Specificity, Dynamic-Pseudo & Ctx Analysis

const DYNAMIC_PSEUDO_CLASSES = new Set([
  'hover', 'focus', 'focus-visible', 'focus-within', 'active', 'visited',
  'target', 'checked', 'disabled', 'enabled', 'placeholder-shown', 'open',
  'invalid', 'valid', 'required', 'optional', 'indeterminate', 'autofill',
  'read-only', 'read-write', 'user-invalid', 'user-valid', 'in-range',
  'out-of-range', 'default', 'playing', 'paused', 'muted', 'fullscreen',
  'modal', 'popover-open', '-webkit-autofill'
]);

const LEGACY_PSEUDO_ELEMENTS = new Set([
  'before', 'after', 'first-line', 'first-letter'
]);

function skipEscape(str, i) {
  // Assumes str[i] === '\\'
  let j = i + 1;
  if (j >= str.length) return j;
  if (/[0-9a-fA-F]/.test(str[j])) {
    let hexCount = 0;
    while (j < str.length && hexCount < 6 && /[0-9a-fA-F]/.test(str[j])) {
      j++;
      hexCount++;
    }
    if (j < str.length && /\s/.test(str[j])) j++;
    return j;
  }
  return j + 1;
}

function skipString(str, i) {
  const quote = str[i];
  let j = i + 1;
  while (j < str.length) {
    if (str[j] === '\\') {
      j = skipEscape(str, j);
      continue;
    }
    if (str[j] === quote) return j + 1;
    j++;
  }
  return j;
}

function skipBalanced(str, i, openCh, closeCh) {
  let depth = 0;
  let j = i;
  while (j < str.length) {
    const ch = str[j];
    if (ch === '\\') {
      j = skipEscape(str, j);
      continue;
    }
    if (ch === '"' || ch === "'") {
      j = skipString(str, j);
      continue;
    }
    if (ch === openCh) depth++;
    else if (ch === closeCh) {
      depth--;
      if (depth === 0) return j + 1;
    }
    j++;
  }
  return j;
}

function stripCssComments(css) {
  if (!css || css.indexOf('/*') === -1) return css || '';
  let out = '';
  let i = 0;
  while (i < css.length) {
    const ch = css[i];
    if (ch === '\\') {
      const next = skipEscape(css, i);
      out += css.slice(i, next);
      i = next;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const next = skipString(css, i);
      out += css.slice(i, next);
      i = next;
      continue;
    }
    if (ch === '/' && css[i + 1] === '*') {
      const end = css.indexOf('*/', i + 2);
      if (end === -1) break;
      out += ' ';
      i = end + 2;
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

function splitSelectorList(selectorText) {
  const clean = stripCssComments(selectorText);
  const parts = [];
  let start = 0;
  let parenDepth = 0;
  let bracketDepth = 0;
  let i = 0;
  while (i < clean.length) {
    const ch = clean[i];
    if (ch === '\\') {
      i = skipEscape(clean, i);
      continue;
    }
    if (ch === '"' || ch === "'") {
      i = skipString(clean, i);
      continue;
    }
    if (ch === '(') parenDepth++;
    else if (ch === ')' && parenDepth > 0) parenDepth--;
    else if (ch === '[') bracketDepth++;
    else if (ch === ']' && bracketDepth > 0) bracketDepth--;
    else if (ch === ',' && parenDepth === 0 && bracketDepth === 0) {
      const seg = clean.slice(start, i).trim();
      if (seg) parts.push(seg);
      start = i + 1;
    }
    i++;
  }
  const tail = clean.slice(start).trim();
  if (tail) parts.push(tail);
  return parts;
}

function parseComplexSelector(selector) {
  const s = stripCssComments(selector).trim();
  const segments = [];
  let i = 0;
  let curStart = 0;
  let pendingComb = null;

  function flushCompound(endIdx) {
    const text = s.slice(curStart, endIdx).trim();
    if (text) {
      segments.push({ compound: text, combinatorBefore: pendingComb });
    }
  }

  while (i < s.length) {
    const ch = s[i];
    if (ch === '\\') {
      i = skipEscape(s, i);
      continue;
    }
    if (ch === '"' || ch === "'") {
      i = skipString(s, i);
      continue;
    }
    if (ch === '(') {
      i = skipBalanced(s, i, '(', ')');
      continue;
    }
    if (ch === '[') {
      i = skipBalanced(s, i, '[', ']');
      continue;
    }
    if (ch === '>' || ch === '+' || ch === '~' || /\s/.test(ch)) {
      flushCompound(i);
      let comb = ' ';
      while (i < s.length && (/\s/.test(s[i]) || s[i] === '>' || s[i] === '+' || s[i] === '~')) {
        if (s[i] === '>' || s[i] === '+' || s[i] === '~') comb = s[i];
        i++;
      }
      pendingComb = comb;
      curStart = i;
      continue;
    }
    i++;
  }
  flushCompound(s.length);
  return segments;
}

function tokenizeCompound(compound) {
  const tokens = [];
  let i = 0;
  const len = compound.length;
  while (i < len) {
    const ch = compound[i];
    if (ch === '[') {
      const end = skipBalanced(compound, i, '[', ']');
      tokens.push({ type: 'attr', raw: compound.slice(i, end) });
      i = end;
      continue;
    }
    if (ch === ':') {
      const isDouble = compound[i + 1] === ':';
      let j = i + (isDouble ? 2 : 1);
      const nameStart = j;
      while (j < len && /[a-zA-Z0-9_-]/.test(compound[j])) j++;
      const name = compound.slice(nameStart, j).toLowerCase();
      let args = null;
      if (j < len && compound[j] === '(') {
        const end = skipBalanced(compound, j, '(', ')');
        args = compound.slice(j + 1, end - 1);
        j = end;
      }
      const raw = compound.slice(i, j);
      if (isDouble || LEGACY_PSEUDO_ELEMENTS.has(name)) {
        tokens.push({
          type: 'pseudo-element',
          name,
          args,
          raw: isDouble ? raw : '::' + raw.slice(1)
        });
      } else {
        tokens.push({ type: 'pseudo-class', name, args, raw });
      }
      i = j;
      continue;
    }
    if (ch === '#' || ch === '.') {
      let j = i + 1;
      while (j < len) {
        if (compound[j] === '\\') {
          j = skipEscape(compound, j);
          continue;
        }
        if (/[.#:\[\s>+~]/.test(compound[j])) break;
        j++;
      }
      tokens.push({ type: ch === '#' ? 'id' : 'class', raw: compound.slice(i, j) });
      i = j;
      continue;
    }
    if (ch === '*') {
      tokens.push({ type: 'universal', raw: '*' });
      i++;
      continue;
    }
    if (ch === '&') {
      tokens.push({ type: 'nesting', raw: '&' });
      i++;
      continue;
    }
    // Type selector (possibly with namespace prefix)
    let j = i;
    while (j < len) {
      if (compound[j] === '\\') {
        j = skipEscape(compound, j);
        continue;
      }
      if (/[.#:\[\s>+~*]/.test(compound[j])) break;
      j++;
    }
    if (j === i) {
      i++;
    } else {
      tokens.push({ type: 'type', raw: compound.slice(i, j) });
      i = j;
    }
  }
  return tokens;
}

function maxSpecificity(list) {
  let best = [0, 0, 0];
  for (let i = 0; i < list.length; i++) {
    const s = computeSpecificity(list[i]);
    if (s[0] > best[0] || (s[0] === best[0] && (s[1] > best[1] || (s[1] === best[1] && s[2] > best[2])))) {
      best = s;
    }
  }
  return best;
}

function computeSpecificity(selector) {
  const segs = parseComplexSelector(selector);
  let a = 0, b = 0, c = 0;
  for (let i = 0; i < segs.length; i++) {
    const toks = tokenizeCompound(segs[i].compound);
    for (let j = 0; j < toks.length; j++) {
      const t = toks[j];
      if (t.type === 'id') {
        a++;
      } else if (t.type === 'class' || t.type === 'attr') {
        b++;
      } else if (t.type === 'type' || t.type === 'pseudo-element') {
        c++;
      } else if (t.type === 'pseudo-class') {
        if (t.name === 'where') {
          // Always zero specificity
        } else if (t.name === 'is' || t.name === 'not' || t.name === 'has' || t.name === 'matches' || t.name === '-webkit-any') {
          if (t.args) {
            const sub = maxSpecificity(splitSelectorList(t.args));
            a += sub[0]; b += sub[1]; c += sub[2];
          }
        } else if ((t.name === 'nth-child' || t.name === 'nth-last-child') && t.args) {
          b++;
          const ofMatch = /\bof\s+([\s\S]+)$/i.exec(t.args);
          if (ofMatch) {
            const sub = maxSpecificity(splitSelectorList(ofMatch[1]));
            a += sub[0]; b += sub[1]; c += sub[2];
          }
        } else {
          b++;
        }
      }
    }
  }
  return [a, b, c];
}

function hasDynamicPseudoInText(text) {
  if (!text || text.indexOf(':') === -1) return false;
  const segs = parseComplexSelector(text);
  for (let i = 0; i < segs.length; i++) {
    const toks = tokenizeCompound(segs[i].compound);
    for (let j = 0; j < toks.length; j++) {
      const t = toks[j];
      if (t.type === 'pseudo-class') {
        if (DYNAMIC_PSEUDO_CLASSES.has(t.name)) return true;
        if (t.args && hasDynamicPseudoInText(t.args)) return true;
      }
    }
  }
  return false;
}

function splitCompoundDynamic(compound) {
  const toks = tokenizeCompound(compound);
  const staticParts = [];
  const dynamicPseudos = [];
  let pseudoElement = null;

  for (let i = 0; i < toks.length; i++) {
    const t = toks[i];
    if (t.type === 'pseudo-element') {
      pseudoElement = (pseudoElement || '') + t.raw;
    } else if (t.type === 'pseudo-class' && DYNAMIC_PSEUDO_CLASSES.has(t.name)) {
      dynamicPseudos.push(t.raw);
    } else if (t.type === 'pseudo-class' && t.name === 'not' && t.args && hasDynamicPseudoInText(t.args)) {
      dynamicPseudos.push(t.raw);
    } else {
      staticParts.push(t.raw);
    }
  }

  return {
    staticCompound: staticParts.length > 0 ? staticParts.join('') : '*',
    hasNonWildcardStatic: staticParts.length > 0,
    dynamicPseudos,
    pseudoElement
  };
}

function expandDynamicIsWhere(selector) {
  // Expand top-level :is(:hover, :focus) or :where(:hover, :focus) inside compounds
  // while keeping the original selector's computed specificity.
  const origSpec = computeSpecificity(selector);
  const segs = parseComplexSelector(selector);
  let variants = [[]];

  for (let i = 0; i < segs.length; i++) {
    const seg = segs[i];
    const toks = tokenizeCompound(seg.compound);
    let compVariants = [''];
    for (let j = 0; j < toks.length; j++) {
      const t = toks[j];
      if (
        t.type === 'pseudo-class' &&
        (t.name === 'is' || t.name === 'where') &&
        t.args &&
        hasDynamicPseudoInText(t.args)
      ) {
        const branches = splitSelectorList(t.args);
        const next = [];
        for (let a = 0; a < compVariants.length; a++) {
          for (let b = 0; b < branches.length; b++) {
            next.push(compVariants[a] + branches[b]);
          }
        }
        compVariants = next;
      } else {
        for (let a = 0; a < compVariants.length; a++) {
          compVariants[a] += t.raw;
        }
      }
    }
    const nextVariants = [];
    for (let a = 0; a < variants.length; a++) {
      for (let b = 0; b < compVariants.length; b++) {
        nextVariants.push(variants[a].concat([{ compound: compVariants[b], combinatorBefore: seg.combinatorBefore }]));
      }
    }
    variants = nextVariants;
    if (variants.length > 32) {
      // Safety cap against combinatorial blowup
      return [{ selector, specificity: origSpec }];
    }
  }

  return variants.map(v => {
    let text = '';
    for (let i = 0; i < v.length; i++) {
      if (i > 0) {
        const c = v[i].combinatorBefore || ' ';
        text += c === ' ' ? ' ' : ' ' + c + ' ';
      }
      text += v[i].compound;
    }
    return { selector: text, specificity: origSpec };
  });
}

function joinSegments(segs) {
  let out = '';
  for (let i = 0; i < segs.length; i++) {
    if (i > 0) {
      const c = segs[i].combinatorBefore || ' ';
      out += c === ' ' ? ' ' : ' ' + c + ' ';
    }
    out += segs[i].staticCompound;
  }
  return out;
}

function analyzeSelector(rawSelector, precomputedSpec) {
  const specificity = precomputedSpec || computeSpecificity(rawSelector);
  const segs = parseComplexSelector(rawSelector);
  if (segs.length === 0) return null;

  const parsedSegs = segs.map(seg => {
    const info = splitCompoundDynamic(seg.compound);
    return {
      combinatorBefore: seg.combinatorBefore,
      rawCompound: seg.compound,
      staticCompound: info.staticCompound,
      dynamicPseudos: info.dynamicPseudos,
      pseudoElement: info.pseudoElement
    };
  });

  // Find dynamic pseudos on non-subject segments (ancestors / preceding siblings)
  const ancestorDynIndices = [];
  for (let i = 0; i < parsedSegs.length - 1; i++) {
    if (parsedSegs[i].dynamicPseudos.length > 0) {
      ancestorDynIndices.push(i);
    }
  }

  const subject = parsedSegs[parsedSegs.length - 1];
  const staticFullSelector = joinSegments(parsedSegs);
  const subjectDynamicChain = subject.dynamicPseudos.join('');
  const subjectPE = subject.pseudoElement || '';

  if (ancestorDynIndices.length === 0) {
    const isSelf = !subjectDynamicChain && !subjectPE;
    const target = isSelf ? 'self' : ('self' + subjectDynamicChain + subjectPE);
    return {
      kind: isSelf ? 'self' : 'self-state',
      rawSelector,
      specificity,
      staticSelector: staticFullSelector,
      target,
      subjectDynamicChain,
      pseudoElement: subjectPE,
      segments: parsedSegs
    };
  }

  // Dynamic pseudo on an ancestor or sibling (use the rightmost dynamic ancestor)
  const dynIdx = ancestorDynIndices[ancestorDynIndices.length - 1];
  const ancSegs = parsedSegs.slice(0, dynIdx + 1);
  const staticAncestorSelector = joinSegments(ancSegs);
  const ancestorDynamicChain = parsedSegs[dynIdx].dynamicPseudos.join('');
  const tailSegs = parsedSegs.slice(dynIdx + 1);
  // Direct combinator if only 1 step between dynamic ancestor and subject
  let relation = ' ';
  if (tailSegs.length === 1) {
    relation = tailSegs[0].combinatorBefore || ' ';
  } else {
    // Check if the chain has sibling combinator at start
    const firstComb = tailSegs[0].combinatorBefore || ' ';
    if (firstComb === '+' || firstComb === '~') {
      relation = firstComb + 'desc';
    } else {
      relation = ' ';
    }
  }

  return {
    kind: 'ctx',
    rawSelector,
    specificity,
    staticSelector: staticFullSelector,
    staticAncestorSelector,
    ancestorDynamicChain,
    relation,
    directCombinator: tailSegs.length === 1 ? (tailSegs[0].combinatorBefore || ' ') : null,
    subjectDynamicChain,
    pseudoElement: subjectPE,
    multiDynamicAncestors: ancestorDynIndices.length > 1,
    segments: parsedSegs
  };
}
