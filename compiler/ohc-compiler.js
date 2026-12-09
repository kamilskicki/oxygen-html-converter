/* OHC Compiler - Built from compiler/src/*.js. Do not edit directly. */
(function (global) {
'use strict';

// ===== utils.js =====

// OHC Compiler - Utilities, Hashing, Property Metadata

const INHERITED_PROPS = new Set([
  'accent-color', 'border-collapse', 'border-spacing', 'caption-side',
  'caret-color', 'clip-rule', 'color', 'color-interpolation',
  'color-interpolation-filters', 'color-scheme', 'cursor', 'direction',
  'empty-cells', 'fill', 'fill-opacity', 'fill-rule', 'font', 'font-family',
  'font-feature-settings', 'font-kerning', 'font-language-override',
  'font-optical-sizing', 'font-palette', 'font-size', 'font-size-adjust',
  'font-stretch', 'font-style', 'font-synthesis', 'font-synthesis-small-caps',
  'font-synthesis-style', 'font-synthesis-weight', 'font-variant',
  'font-variant-alternates', 'font-variant-caps', 'font-variant-east-asian',
  'font-variant-emoji', 'font-variant-ligatures', 'font-variant-numeric',
  'font-variant-position', 'font-variation-settings', 'font-weight',
  'forced-color-adjust', 'hanging-punctuation', 'hyphens', 'hyphenate-character',
  'image-orientation', 'image-rendering', 'letter-spacing', 'line-break',
  'line-height', 'list-style', 'list-style-image', 'list-style-position',
  'list-style-type', 'math-depth', 'math-shift', 'math-style', 'orphans',
  'overflow-wrap', 'paint-order', 'pointer-events', 'quotes', 'ruby-align',
  'ruby-position', 'shape-rendering', 'stroke', 'stroke-dasharray',
  'stroke-dashoffset', 'stroke-linecap', 'stroke-linejoin',
  'stroke-miterlimit', 'stroke-opacity', 'stroke-width', 'tab-size',
  'text-align', 'text-align-last', 'text-anchor', 'text-autospace',
  'text-box-edge', 'text-box-trim', 'text-combine-upright', 'text-emphasis',
  'text-emphasis-color', 'text-emphasis-position', 'text-emphasis-style',
  'text-indent', 'text-justify', 'text-orientation', 'text-rendering',
  'text-shadow', 'text-size-adjust', 'text-transform', 'text-underline-position',
  'text-wrap', 'text-wrap-mode', 'text-wrap-style', 'visibility',
  'white-space', 'white-space-collapse', 'widows', 'word-break',
  'word-spacing', 'word-wrap', 'writing-mode',
  '-webkit-font-smoothing', '-moz-osx-font-smoothing',
  '-webkit-text-fill-color', '-webkit-text-size-adjust',
  '-webkit-text-stroke', '-webkit-text-stroke-color',
  '-webkit-text-stroke-width', '-webkit-line-clamp'
]);

function isInheritedProp(prop) {
  return prop.startsWith('--') || INHERITED_PROPS.has(prop);
}

const LOGICAL_TO_PHYSICAL_LTR = {
  'margin-inline-start': 'margin-left',
  'margin-inline-end': 'margin-right',
  'margin-block-start': 'margin-top',
  'margin-block-end': 'margin-bottom',
  'padding-inline-start': 'padding-left',
  'padding-inline-end': 'padding-right',
  'padding-block-start': 'padding-top',
  'padding-block-end': 'padding-bottom',
  'inset-inline-start': 'left',
  'inset-inline-end': 'right',
  'inset-block-start': 'top',
  'inset-block-end': 'bottom',
  'border-inline-start-width': 'border-left-width',
  'border-inline-end-width': 'border-right-width',
  'border-block-start-width': 'border-top-width',
  'border-block-end-width': 'border-bottom-width',
  'border-inline-start-style': 'border-left-style',
  'border-inline-end-style': 'border-right-style',
  'border-block-start-style': 'border-top-style',
  'border-block-end-style': 'border-bottom-style',
  'border-inline-start-color': 'border-left-color',
  'border-inline-end-color': 'border-right-color',
  'border-block-start-color': 'border-top-color',
  'border-block-end-color': 'border-bottom-color',
  'border-start-start-radius': 'border-top-left-radius',
  'border-start-end-radius': 'border-top-right-radius',
  'border-end-start-radius': 'border-bottom-left-radius',
  'border-end-end-radius': 'border-bottom-right-radius',
  'inline-size': 'width',
  'block-size': 'height',
  'min-inline-size': 'min-width',
  'min-block-size': 'min-height',
  'max-inline-size': 'max-width',
  'max-block-size': 'max-height'
};

const INITIAL_PROP_VALUES = {
  'position': 'static',
  'top': 'auto',
  'right': 'auto',
  'bottom': 'auto',
  'left': 'auto',
  'width': 'auto',
  'height': 'auto',
  'min-width': 'auto',
  'min-height': 'auto',
  'max-width': 'none',
  'max-height': 'none',
  'margin-top': '0px',
  'margin-right': '0px',
  'margin-bottom': '0px',
  'margin-left': '0px',
  'padding-top': '0px',
  'padding-right': '0px',
  'padding-bottom': '0px',
  'padding-left': '0px',
  'flex-direction': 'row',
  'flex-wrap': 'nowrap',
  'flex-grow': '0',
  'flex-shrink': '1',
  'flex-basis': 'auto',
  'grid-template-columns': 'none',
  'grid-template-rows': 'none',
  'grid-template-areas': 'none',
  'grid-auto-flow': 'row',
  'grid-auto-columns': 'auto',
  'grid-auto-rows': 'auto',
  'grid-column-start': 'auto',
  'grid-column-end': 'auto',
  'grid-row-start': 'auto',
  'grid-row-end': 'auto',
  'row-gap': 'normal',
  'column-gap': 'normal',
  'justify-content': 'normal',
  'align-items': 'normal',
  'align-content': 'normal',
  'justify-items': 'legacy',
  'align-self': 'auto',
  'justify-self': 'auto',
  'order': '0',
  'z-index': 'auto',
  'opacity': '1',
  'transform': 'none',
  'translate': 'none',
  'scale': 'none',
  'rotate': 'none',
  'filter': 'none',
  'backdrop-filter': 'none',
  '-webkit-backdrop-filter': 'none',
  'box-shadow': 'none',
  'background-color': 'transparent',
  'background-image': 'none',
  'background-position-x': '0%',
  'background-position-y': '0%',
  'background-size': 'auto',
  'background-repeat': 'repeat',
  'background-attachment': 'scroll',
  'background-origin': 'padding-box',
  'background-clip': 'border-box',
  'border-top-width': '0px',
  'border-right-width': '0px',
  'border-bottom-width': '0px',
  'border-left-width': '0px',
  'border-top-style': 'none',
  'border-right-style': 'none',
  'border-bottom-style': 'none',
  'border-left-style': 'none',
  'border-top-color': 'currentcolor',
  'border-right-color': 'currentcolor',
  'border-bottom-color': 'currentcolor',
  'border-left-color': 'currentcolor',
  'border-top-left-radius': '0px',
  'border-top-right-radius': '0px',
  'border-bottom-right-radius': '0px',
  'border-bottom-left-radius': '0px',
  'overflow-x': 'visible',
  'overflow-y': 'visible',
  'float': 'none',
  'clear': 'none',
  'vertical-align': 'baseline',
  'object-fit': 'fill',
  'object-position': '50% 50%',
  'aspect-ratio': 'auto',
  'clip-path': 'none',
  'outline-style': 'none',
  'outline-width': '0px',
  'outline-offset': '0px',
  'text-decoration-line': 'none',
  'text-decoration-style': 'solid',
  'text-decoration-thickness': 'auto',
  'text-underline-offset': 'auto',
  'columns': 'auto',
  'column-count': 'auto',
  'column-width': 'auto',
  'column-gap': 'normal'
};

const SVG_PRESENTATION_ATTRS = new Set([
  'fill', 'fill-opacity', 'fill-rule', 'stroke', 'stroke-width',
  'stroke-linecap', 'stroke-linejoin', 'stroke-miterlimit',
  'stroke-dasharray', 'stroke-dashoffset', 'stroke-opacity',
  'opacity', 'clip-rule', 'stop-color', 'stop-opacity', 'visibility',
  'color', 'display', 'paint-order', 'vector-effect'
]);

const ROLE_BY_TAG = {
  h1: 'heading', h2: 'heading', h3: 'heading',
  h4: 'heading', h5: 'heading', h6: 'heading',
  p: 'text', a: 'link', button: 'button', img: 'image',
  nav: 'nav', header: 'header', footer: 'footer', section: 'section',
  main: 'main', article: 'article', aside: 'aside',
  ul: 'ul', ol: 'ol', li: 'li', form: 'form',
  input: 'input', textarea: 'textarea', select: 'select', label: 'label',
  table: 'table', thead: 'thead', tbody: 'tbody', tr: 'tr', td: 'td', th: 'th',
  svg: 'icon', figure: 'figure', figcaption: 'caption', blockquote: 'quote',
  span: 'span', strong: 'strong', em: 'em', hr: 'divider', video: 'video'
};

const STATE_CLASS_RE = /^(?:active|open|closed|visible|hidden|shown|disabled|enabled|selected|checked|focused|loading|loaded|scrolled|sticky|stuck|expanded|collapsed|current|in-view|revealed|animated|is-.*|has-.*|js-.*|no-js)$/i;

const TW_UTILITY_RE = /[:\[\]\/!]|^(?:flex|inline-flex|grid|inline-grid|block|inline-block|inline|hidden|table|contents|flow-root|static|fixed|absolute|relative|sticky|visible|invisible|collapse|isolate|container|sr-only|not-sr-only|prose|truncate|antialiased|subpixel-antialiased|italic|not-italic|underline|overline|line-through|no-underline|uppercase|lowercase|capitalize|normal-case|group|peer|dark|grow|shrink|rounded|border|shadow|ring|outline|blur|invert|sepia|grayscale|filter|backdrop-blur|transition|transform|animate|cursor|select|resize|snap|scroll|touch|will-change|appearance|pointer-events|accent|caret|fill|stroke|sr|object|overflow|overscroll|clear|float|box|aspect|columns|break|order|col|row|auto-cols|auto-rows|grid-cols|grid-rows|gap|gap-x|gap-y|space-x|space-y|divide-x|divide-y|divide|place-content|place-items|place-self|justify|items|content|self|p|px|py|pt|pr|pb|pl|ps|pe|m|mx|my|mt|mr|mb|ml|ms|me|-m|-mx|-my|-mt|-mr|-mb|-ml|w|min-w|max-w|h|min-h|max-h|size|inset|inset-x|inset-y|top|right|bottom|left|-top|-right|-bottom|-left|-inset|z|-z|font|text|leading|tracking|align|whitespace|break|hyphens|bg|from|via|to|opacity|mix-blend|bg-blend|duration|ease|delay|scale|rotate|-rotate|translate-x|translate-y|-translate-x|-translate-y|skew-x|skew-y|origin|basis|flex-row|flex-col|flex-wrap|flex-nowrap|flex-1|flex-auto|flex-initial|flex-none|grow-0|shrink-0|ring-offset|decoration|underline-offset|indent|list|placeholder|file|marker|first|last)(?:-.+)?$/;

function hashBase36(str, len) {
  let h1 = 0xdeadbeef ^ str.length;
  let h2 = 0x41c6ce57 ^ str.length;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  const combined = (h2 >>> 0).toString(36).padStart(7, '0') + (h1 >>> 0).toString(36).padStart(7, '0');
  return combined.slice(0, len || 5);
}

function sanitizeSemantic(raw) {
  if (!raw) return '';
  const cleaned = String(raw)
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-{2,}/g, '-');
  if (!cleaned || /^[0-9]/.test(cleaned)) {
    return cleaned ? 'el-' + cleaned : '';
  }
  return cleaned.slice(0, 28).replace(/-+$/, '');
}

function isUtilityOrStateClass(cls) {
  if (!cls) return true;
  if (STATE_CLASS_RE.test(cls)) return true;
  if (TW_UTILITY_RE.test(cls)) return true;
  return false;
}

function pickSemanticName(el) {
  if (!el) return 'box';
  const classList = el.getAttribute ? (el.getAttribute('class') || '').trim().split(/\s+/).filter(Boolean) : [];
  let bestClass = '';
  for (let i = 0; i < classList.length; i++) {
    const c = classList[i];
    if (!isUtilityOrStateClass(c)) {
      if (c.length > bestClass.length) bestClass = c;
    }
  }
  if (bestClass) {
    const s = sanitizeSemantic(bestClass);
    if (s) return s;
  }
  const id = el.getAttribute ? el.getAttribute('id') : '';
  if (id) {
    const s = sanitizeSemantic(id);
    if (s) return s;
  }
  const tag = (el.tagName || '').toLowerCase();
  return ROLE_BY_TAG[tag] || 'box';
}

function comparePriority(a, b) {
  for (let i = 0; i < 7; i++) {
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  return 0;
}

function makePriority(important, isInline, layerRank, spec, ruleOrder, declOrder) {
  let originBand = 0;
  let layerScore = 0;
  if (!important) {
    if (isInline) {
      originBand = 2;
    } else if (layerRank === Infinity) {
      originBand = 1;
    } else {
      originBand = 0;
      layerScore = layerRank;
    }
  } else {
    if (isInline) {
      originBand = 5;
    } else if (layerRank === Infinity) {
      originBand = 3;
    } else {
      originBand = 4;
      layerScore = -layerRank;
    }
  }
  return [originBand, layerScore, spec[0], spec[1], spec[2], ruleOrder, declOrder];
}

function extractVarRefs(val, outSet) {
  if (!val || val.indexOf('var(') === -1) return;
  const re = /var\(\s*(--[a-zA-Z0-9_-]+)/g;
  let m;
  while ((m = re.exec(val)) !== null) {
    outSet.add(m[1]);
  }
}

function canonicalStringify(obj) {
  if (obj === null || typeof obj !== 'object') return JSON.stringify(obj);
  if (Array.isArray(obj)) return '[' + obj.map(canonicalStringify).join(',') + ']';
  const keys = Object.keys(obj).sort();
  return '{' + keys.map(k => JSON.stringify(k) + ':' + canonicalStringify(obj[k])).join(',') + '}';
}

function isGoogleFontUrl(href) {
  if (!href) return false;
  return /fonts\.googleapis\.com|fonts\.bunny\.net|use\.typekit\.net/i.test(href);
}

// ===== selectors.js =====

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

// ===== media-bands.js =====

// OHC Compiler - Media Query Classification & Viewport Band Probing

const DEFAULT_BREAKPOINTS = [1119, 1023, 767, 479];

function buildBands(breakpoints, strict) {
  const bps = (breakpoints && breakpoints.length ? breakpoints.slice() : DEFAULT_BREAKPOINTS.slice())
    .sort((a, b) => b - a);
  const bands = [];
  // B0: widest [bps[0] + 1, inf)
  const b0Min = bps[0] + 1;
  bands.push({
    id: 0,
    maxWidth: null,
    minWidth: b0Min,
    probes: strict ? [b0Min, 1920] : [b0Min + 1, 1920]
  });
  for (let i = 0; i < bps.length; i++) {
    const maxW = bps[i];
    const minW = i + 1 < bps.length ? bps[i + 1] + 1 : 0;
    const lowProbe = strict ? (minW === 0 ? 320 : minW) : (minW === 0 ? 320 : minW + 1);
    const highProbe = strict ? maxW : Math.max(lowProbe, maxW - 1);
    bands.push({
      id: i + 1,
      maxWidth: maxW,
      minWidth: minW,
      probes: [lowProbe, highProbe]
    });
  }
  return bands;
}

function normalizeMediaCondition(raw) {
  return String(raw || '').replace(/\s+/g, ' ').trim();
}

function stripHoverHover(cond) {
  // Spec exception: (hover: hover) and (any-hover: hover) are treated as always true.
  let s = cond;
  s = s.replace(/\(\s*(?:any-)?hover\s*:\s*hover\s*\)/gi, 'all');
  // Clean up redundant "all and " or " and all"
  s = s.replace(/\ball\s+and\s+/gi, '');
  s = s.replace(/\s+and\s+all\b/gi, '');
  return s.trim() || 'all';
}

function isPureWidthMediaQuery(cond) {
  const cleaned = stripHoverHover(normalizeMediaCondition(cond));
  if (!cleaned || /^all$/i.test(cleaned) || /^screen$/i.test(cleaned) || /^only\s+screen$/i.test(cleaned)) {
    return { pureWidth: true, probeQuery: cleaned || 'all', hasNonWidthFeature: false };
  }
  // Check for non-screen media types like print, speech, tty
  if (/\b(?:print|speech|tty|tv|projection|handheld|braille|embossed|aural)\b/i.test(cleaned)) {
    return { pureWidth: false, probeQuery: cleaned, hasNonWidthFeature: true };
  }
  // Inspect every parenthesized feature expression
  const featRe = /\(([^()]+)\)/g;
  let m;
  let foundFeature = false;
  while ((m = featRe.exec(cleaned)) !== null) {
    foundFeature = true;
    const inner = m[1].trim().toLowerCase();
    // Allowed: min-width: ..., max-width: ..., width: ..., or Level 4 range involving only width
    const isClassicWidth = /^(?:min-|max-)?width\s*:/.test(inner);
    const isRangeWidth = /\bwidth\b/.test(inner) && !/[a-z-]+/.test(inner.replace(/\bwidth\b/g, '').replace(/\b(?:px|em|rem|vw|ch|cm|mm|in|pt|pc)\b/g, ''));
    if (!isClassicWidth && !isRangeWidth) {
      return { pureWidth: false, probeQuery: cleaned, hasNonWidthFeature: true };
    }
  }
  return { pureWidth: true, probeQuery: cleaned, hasNonWidthFeature: !foundFeature && !/^(?:only\s+)?(?:screen|all)$/i.test(cleaned) };
}

async function evaluateMediaStacks(uniqueStacks, bands, setViewportWidth, strict) {
  // uniqueStacks: Map<key, string[]> where key = stack.join(' && ')
  const results = new Map();
  const pureStacks = [];
  const exactBands = buildBands(bands.slice(1).map(b => b.maxWidth), true);

  for (const [key, stack] of uniqueStacks.entries()) {
    if (stack.length === 0) {
      results.set(key, {
        kind: 'band-exact',
        bands: bands.map(b => b.id),
        isExactEdge: true,
        rawStack: stack
      });
      continue;
    }

    let allPure = true;
    const probeQueries = [];
    for (let i = 0; i < stack.length; i++) {
      const check = isPureWidthMediaQuery(stack[i]);
      if (!check.pureWidth) {
        allPure = false;
        break;
      }
      probeQueries.push(check.probeQuery);
    }

    if (!allPure) {
      results.set(key, {
        kind: 'verbatim',
        bands: null,
        isExactEdge: false,
        rawStack: stack
      });
    } else {
      pureStacks.push({ key, stack, probeQueries });
    }
  }

  if (pureStacks.length === 0) {
    return results;
  }

  // Collect all unique probe widths needed (both primary bands and exact-edge check if non-strict)
  const widthSet = new Set();
  for (let i = 0; i < bands.length; i++) {
    widthSet.add(bands[i].probes[0]);
    widthSet.add(bands[i].probes[1]);
  }
  if (!strict) {
    for (let i = 0; i < exactBands.length; i++) {
      widthSet.add(exactBands[i].probes[0]);
      widthSet.add(exactBands[i].probes[1]);
    }
  }

  const probeWidths = Array.from(widthSet).sort((a, b) => b - a);
  // Map<queryKey, Map<width, boolean>>
  const evalMatrix = new Map();
  for (let i = 0; i < pureStacks.length; i++) {
    evalMatrix.set(pureStacks[i].key, new Map());
  }

  for (let wIdx = 0; wIdx < probeWidths.length; wIdx++) {
    const w = probeWidths[wIdx];
    if (typeof setViewportWidth === 'function') {
      await setViewportWidth(w);
    }
    for (let i = 0; i < pureStacks.length; i++) {
      const item = pureStacks[i];
      let matched = true;
      for (let q = 0; q < item.probeQueries.length; q++) {
        const pq = item.probeQueries[q];
        if (pq === 'all' || pq === 'screen') continue;
        try {
          if (!window.matchMedia(pq).matches) {
            matched = false;
            break;
          }
        } catch (e) {
          matched = false;
          break;
        }
      }
      evalMatrix.get(item.key).set(w, matched);
    }
  }

  for (let i = 0; i < pureStacks.length; i++) {
    const item = pureStacks[i];
    const widthMap = evalMatrix.get(item.key);
    let bandExact = true;
    const activeBands = [];
    for (let b = 0; b < bands.length; b++) {
      const p0 = widthMap.get(bands[b].probes[0]);
      const p1 = widthMap.get(bands[b].probes[1]);
      if (p0 !== p1) {
        bandExact = false;
        break;
      }
      if (p0) activeBands.push(bands[b].id);
    }

    if (!bandExact) {
      results.set(item.key, {
        kind: 'verbatim',
        bands: null,
        isExactEdge: false,
        rawStack: item.stack
      });
    } else {
      // Check if it also matches exact band edges (exact vs snapped)
      let isExactEdge = true;
      if (!strict) {
        for (let b = 0; b < exactBands.length; b++) {
          const p0 = widthMap.get(exactBands[b].probes[0]);
          const p1 = widthMap.get(exactBands[b].probes[1]);
          if (p0 !== p1) {
            isExactEdge = false;
            break;
          }
        }
      }
      results.set(item.key, {
        kind: 'band-exact',
        bands: activeBands,
        isExactEdge,
        rawStack: item.stack
      });
    }
  }

  return results;
}

// ===== collect-rules.js =====

// OHC Compiler - Stylesheet & CSS Rule Collection

function parseDeclBlock(cssText) {
  const decls = [];
  if (!cssText) return decls;
  const s = stripCssComments(cssText);
  let i = 0;
  const len = s.length;
  while (i < len) {
    while (i < len && /[\s;]/.test(s[i])) i++;
    if (i >= len) break;
    const colon = s.indexOf(':', i);
    if (colon === -1) break;
    const rawProp = s.slice(i, colon).trim();
    const prop = rawProp.startsWith('--') ? rawProp : rawProp.toLowerCase();
    i = colon + 1;
    let valStart = i;
    let paren = 0;
    while (i < len) {
      const ch = s[i];
      if (ch === '\\') { i = skipEscape(s, i); continue; }
      if (ch === '"' || ch === "'") { i = skipString(s, i); continue; }
      if (ch === '(') paren++;
      else if (ch === ')' && paren > 0) paren--;
      else if (ch === ';' && paren === 0) break;
      i++;
    }
    const rawSlice = s.slice(valStart, i);
    let rawVal = rawSlice.trim();
    if (i < len && s[i] === ';') i++;
    if (!prop) continue;
    if (!rawVal) {
      if (prop.startsWith('--') && rawSlice.length > 0) {
        decls.push({ prop, value: ' ', important: false });
      }
      continue;
    }
    let important = false;
    const impMatch = /\s*!important\s*$/i.exec(rawVal);
    if (impMatch) {
      important = true;
      rawVal = rawVal.slice(0, impMatch.index).trim();
    }
    if (rawVal || (prop.startsWith('--') && rawSlice.length > 0)) {
      decls.push({ prop, value: rawVal || ' ', important });
    }
  }
  return decls;
}

function splitTopLevelSpaces(val) {
  const tokens = [];
  let start = 0;
  let paren = 0;
  let i = 0;
  const s = val.trim();
  while (i < s.length) {
    const ch = s[i];
    if (ch === '\\') { i = skipEscape(s, i); continue; }
    if (ch === '"' || ch === "'") { i = skipString(s, i); continue; }
    if (ch === '(') paren++;
    else if (ch === ')' && paren > 0) paren--;
    else if (/\s/.test(ch) && paren === 0) {
      if (i > start) tokens.push(s.slice(start, i));
      while (i < s.length && /\s/.test(s[i])) i++;
      start = i;
      continue;
    }
    i++;
  }
  if (start < s.length) tokens.push(s.slice(start));
  return tokens;
}

const BORDER_STYLES = new Set([
  'none', 'hidden', 'dotted', 'dashed', 'solid', 'double', 'groove', 'ridge', 'inset', 'outset'
]);

function tryExpandVarBorderShorthand(prop, value, important) {
  // Expand unambiguous border[-side]: <width> <style> <color> where one token uses var()
  const sideMatch = /^border(?:-(top|right|bottom|left))?$/.exec(prop);
  if (!sideMatch) return null;
  const tokens = splitTopLevelSpaces(value);
  if (tokens.length < 2 || tokens.length > 3) return null;
  let width = null, style = null, color = null;
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (BORDER_STYLES.has(t.toLowerCase()) && style === null) {
      style = t;
    } else if (/^(?:0|\d*\.?\d+(?:px|em|rem|%|pt|vw|vh)|thin|medium|thick)$/i.test(t) && width === null) {
      width = t;
    } else if (color === null) {
      color = t;
    } else {
      return null;
    }
  }
  if (!style) return null;
  const sides = sideMatch[1] ? [sideMatch[1]] : ['top', 'right', 'bottom', 'left'];
  const out = [];
  for (let i = 0; i < sides.length; i++) {
    const s = sides[i];
    out.push({ prop: 'border-' + s + '-width', value: width || 'medium', important, isVarShorthand: false, coveredLonghands: null });
    out.push({ prop: 'border-' + s + '-style', value: style, important, isVarShorthand: false, coveredLonghands: null });
    out.push({ prop: 'border-' + s + '-color', value: color || 'currentcolor', important, isVarShorthand: false, coveredLonghands: null });
  }
  return out;
}

function findRawRuleDeclsFromCss(rawCss, selectorText) {
  if (!rawCss || !selectorText) return null;
  const clean = stripCssComments(rawCss);
  // Normalize whitespace in target selector for tolerant matching
  const targetNorm = selectorText.replace(/\s+/g, ' ').trim();
  let i = 0;
  const len = clean.length;
  const matchedBodies = [];

  function scanBlock(start, end) {
    let pos = start;
    while (pos < end) {
      while (pos < end && /\s/.test(clean[pos])) pos++;
      if (pos >= end) break;
      const headerStart = pos;
      while (pos < end && clean[pos] !== '{' && clean[pos] !== ';') {
        if (clean[pos] === '\\') { pos = skipEscape(clean, pos); continue; }
        if (clean[pos] === '"' || clean[pos] === "'") { pos = skipString(clean, pos); continue; }
        pos++;
      }
      if (pos >= end) break;
      if (clean[pos] === ';') { pos++; continue; }
      const header = clean.slice(headerStart, pos).replace(/\s+/g, ' ').trim();
      const closeBrace = skipBalanced(clean, pos, '{', '}');
      const bodyStart = pos + 1;
      const bodyEnd = closeBrace - 1;
      if (header.startsWith('@')) {
        if (/^@(?:media|supports|layer|container|document|scope)\b/i.test(header)) {
          scanBlock(bodyStart, bodyEnd);
        }
      } else if (header === targetNorm) {
        matchedBodies.push(clean.slice(bodyStart, bodyEnd));
      }
      pos = closeBrace;
    }
  }

  scanBlock(0, len);
  return matchedBodies.length > 0 ? matchedBodies.join(';') : null;
}

function extractDeclarations(styleDecl, scratchStyle, rawFallbackText, lazyRawCssGetter, rawSelectorText) {
  const decls = [];
  const emptyLonghands = new Set();
  for (let i = 0; i < styleDecl.length; i++) {
    const prop = styleDecl[i];
    const val = styleDecl.getPropertyValue(prop);
    const important = styleDecl.getPropertyPriority(prop) === 'important';
    if (prop.startsWith('--')) {
      // Preserve CSS valid-empty custom property values like `--tw-blur: ;`
      const trimmed = val.trim();
      decls.push({ prop, value: trimmed === '' ? ' ' : trimmed, important, isVarShorthand: false, coveredLonghands: null });
    } else if (val === '') {
      emptyLonghands.add(prop);
    } else {
      decls.push({ prop, value: val.trim(), important, isVarShorthand: false, coveredLonghands: null });
    }
  }

  function applyVarShorthandsFromText(sourceText, prepend) {
    const rawDecls = parseDeclBlock(sourceText);
    const added = [];
    for (let i = 0; i < rawDecls.length; i++) {
      const rd = rawDecls[i];
      if (rd.prop.startsWith('--')) continue;
      if (rd.value.indexOf('var(') === -1) continue;
      scratchStyle.cssText = '';
      scratchStyle.setProperty(rd.prop, rd.value);
      const covered = [];
      for (let j = 0; j < scratchStyle.length; j++) {
        covered.push(scratchStyle[j]);
      }
      if (covered.length === 0) continue;
      const touchesEmpty = covered.some(p => emptyLonghands.has(p));
      if (!touchesEmpty) continue;

      const expandedBorder = tryExpandVarBorderShorthand(rd.prop, rd.value, rd.important);
      if (expandedBorder) {
        for (let k = 0; k < expandedBorder.length; k++) {
          if (emptyLonghands.has(expandedBorder[k].prop)) {
            added.push(expandedBorder[k]);
            emptyLonghands.delete(expandedBorder[k].prop);
          }
        }
      } else {
        added.push({
          prop: rd.prop,
          value: rd.value,
          important: rd.important,
          isVarShorthand: true,
          coveredLonghands: covered
        });
        for (let k = 0; k < covered.length; k++) emptyLonghands.delete(covered[k]);
      }
    }
    if (added.length > 0) {
      if (prepend) {
        for (let i = added.length - 1; i >= 0; i--) decls.unshift(added[i]);
      } else {
        for (let i = 0; i < added.length; i++) decls.push(added[i]);
      }
    }
  }

  if (emptyLonghands.size > 0) {
    applyVarShorthandsFromText(rawFallbackText || styleDecl.cssText, false);
  }
  // When a single rule overrides one longhand of a var() shorthand (e.g. padding: var(--p); padding-top: 6px;),
  // Blink drops the shorthand from style.cssText. Recover it from raw stylesheet text!
  if (emptyLonghands.size > 0 && typeof lazyRawCssGetter === 'function') {
    const rawCss = lazyRawCssGetter();
    const rawBody = findRawRuleDeclsFromCss(rawCss, rawSelectorText);
    if (rawBody) {
      // Prepend so explicit longhands in the same rule (like padding-top: 6px) keep higher declOrder!
      applyVarShorthandsFromText(rawBody, true);
    }
  }

  return decls;
}

function createLayerRegistry() {
  const root = { name: '', children: [], map: new Map() };
  let anonCounter = 0;

  function ensurePath(fullName) {
    const parts = fullName.split('.').filter(Boolean);
    let node = root;
    for (let i = 0; i < parts.length; i++) {
      const seg = parts[i];
      let child = node.map.get(seg);
      if (!child) {
        child = { name: node.name ? node.name + '.' + seg : seg, children: [], map: new Map() };
        node.map.set(seg, child);
        node.children.push(child);
      }
      node = child;
    }
    return node.name;
  }

  function registerStatement(prefix, nameList) {
    for (let i = 0; i < nameList.length; i++) {
      const n = String(nameList[i] || '').trim();
      if (!n) continue;
      ensurePath(prefix ? prefix + '.' + n : n);
    }
  }

  function enterBlock(prefix, name) {
    const clean = String(name || '').trim();
    const seg = clean || ('__anon_' + (++anonCounter));
    return ensurePath(prefix ? prefix + '.' + seg : seg);
  }

  function computeRanks() {
    const ranks = new Map();
    let idx = 0;
    function walk(node) {
      for (let i = 0; i < node.children.length; i++) {
        walk(node.children[i]);
      }
      if (node.name) {
        ranks.set(node.name, idx++);
      }
    }
    walk(root);
    return ranks;
  }

  return { registerStatement, enterBlock, computeRanks };
}

function resolveNestedSelector(parentSel, childSel) {
  const parentParts = splitSelectorList(parentSel);
  const childParts = splitSelectorList(childSel);
  const combined = [];
  for (let i = 0; i < parentParts.length; i++) {
    const p = parentParts[i];
    for (let j = 0; j < childParts.length; j++) {
      const c = childParts[j];
      if (c.indexOf('&') !== -1) {
        combined.push(c.replace(/&/g, ':is(' + p + ')'));
      } else {
        combined.push(p + ' ' + c);
      }
    }
  }
  return combined.join(', ');
}

function extractImportsFromCssText(cssText) {
  const imports = [];
  const stripped = cssText.replace(/@import\s+(?:url\(\s*)?(?:"([^"]+)"|'([^']+)'|([^)\s;]+))(?:\s*\))?([^;]*);/gi, (m, u1, u2, u3, media) => {
    const url = u1 || u2 || u3 || '';
    if (url) imports.push({ url: url.trim(), media: (media || '').trim() });
    return '';
  });
  return { imports, stripped };
}

async function collectAllRules(options, reportData) {
  const scratchEl = document.createElement('div');
  const scratchStyle = scratchEl.style;

  const styleRules = [];
  const keyframes = new Map(); // name -> { name, cssText, order }
  const fontFaces = [];
  const propertyRules = [];
  const fontImports = [];
  const fontImportSet = new Set();
  const seenSheetHrefs = new Set();
  const layerRegistry = createLayerRegistry();
  let orderCounter = 0;

  function addFontImport(url) {
    if (!url || fontImportSet.has(url)) return;
    fontImportSet.add(url);
    fontImports.push(url);
    reportData.externalAssets.fonts.push(url);
  }

  async function parseExternalCss(href, parentMediaStack, layerPrefix, isFontSheet) {
    if (!href || seenSheetHrefs.has(href)) return;
    seenSheetHrefs.add(href);
    if (typeof options.fetchStylesheet !== 'function') {
      if (!isFontSheet) {
        reportData.unreadableStylesheets.push(href);
        reportData.warnings.push('Cross-origin stylesheet unreadable (no fetchStylesheet callback): ' + href);
      }
      return;
    }
    let text = null;
    try {
      text = await options.fetchStylesheet(href);
    } catch (err) {
      if (!isFontSheet) {
        reportData.unreadableStylesheets.push(href);
        reportData.warnings.push('Failed to fetch stylesheet ' + href + ': ' + (err && err.message ? err.message : String(err)));
      }
      return;
    }
    if (!text) {
      if (!isFontSheet) {
        reportData.unreadableStylesheets.push(href);
      }
      return;
    }
    const { imports, stripped } = extractImportsFromCssText(text);
    for (let i = 0; i < imports.length; i++) {
      let impUrl = imports[i].url;
      try { impUrl = new URL(impUrl, href).href; } catch (e) {}
      const impIsFont = isGoogleFontUrl(impUrl);
      if (impIsFont) addFontImport(impUrl);
      const nextMedia = imports[i].media && imports[i].media !== 'all'
        ? parentMediaStack.concat([imports[i].media])
        : parentMediaStack;
      await parseExternalCss(impUrl, nextMedia, layerPrefix, impIsFont);
    }
    try {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(stripped);
      await walkRuleList(sheet.cssRules, parentMediaStack, layerPrefix, null, isFontSheet, href, () => stripped);
    } catch (err) {
      reportData.warnings.push('Failed to parse fetched CSS from ' + href + ': ' + (err && err.message ? err.message : String(err)));
    }
  }

  async function walkRuleList(cssRules, mediaStack, layerPrefix, parentSelector, skipFontFace, baseHref, rawCssGetter) {
    if (!cssRules) return;
    for (let i = 0; i < cssRules.length; i++) {
      const rule = cssRules[i];
      if (!rule) continue;
      const ctorName = rule.constructor ? rule.constructor.name : '';

      if (ctorName === 'CSSLayerStatementRule' || (rule.nameList && !rule.cssRules)) {
        layerRegistry.registerStatement(layerPrefix, rule.nameList || []);
        continue;
      }

      if (ctorName === 'CSSLayerBlockRule') {
        const fullLayer = layerRegistry.enterBlock(layerPrefix, rule.name || '');
        await walkRuleList(rule.cssRules, mediaStack, fullLayer, parentSelector, skipFontFace, baseHref, rawCssGetter);
        continue;
      }

      if (rule.type === CSSRule.IMPORT_RULE) {
        const href = rule.href;
        let absHref = href;
        try { absHref = new URL(href, baseHref || document.baseURI).href; } catch (e) {}
        const impIsFont = isGoogleFontUrl(absHref);
        if (impIsFont) addFontImport(absHref);
        const mediaText = rule.media ? normalizeMediaCondition(rule.media.mediaText) : '';
        const nextMedia = mediaText && mediaText !== 'all' ? mediaStack.concat([mediaText]) : mediaStack;
        let childRules = null;
        try {
          if (rule.styleSheet) childRules = rule.styleSheet.cssRules;
        } catch (e) {
          childRules = null;
        }
        if (childRules) {
          await walkRuleList(childRules, nextMedia, layerPrefix, parentSelector, skipFontFace || impIsFont, absHref, null);
        } else {
          await parseExternalCss(absHref, nextMedia, layerPrefix, impIsFont);
        }
        continue;
      }

      if (rule.type === CSSRule.MEDIA_RULE) {
        const cond = normalizeMediaCondition(rule.conditionText || (rule.media ? rule.media.mediaText : ''));
        const nextMedia = cond && cond !== 'all' ? mediaStack.concat([cond]) : mediaStack;
        await walkRuleList(rule.cssRules, nextMedia, layerPrefix, parentSelector, skipFontFace, baseHref, rawCssGetter);
        continue;
      }

      if (rule.type === CSSRule.SUPPORTS_RULE) {
        const cond = rule.conditionText || '';
        let supported = false;
        try {
          supported = typeof CSS !== 'undefined' && typeof CSS.supports === 'function' ? CSS.supports(cond) : true;
        } catch (e) {
          supported = false;
        }
        if (supported) {
          await walkRuleList(rule.cssRules, mediaStack, layerPrefix, parentSelector, skipFontFace, baseHref, rawCssGetter);
        }
        continue;
      }

      if (rule.type === CSSRule.KEYFRAMES_RULE) {
        if (rule.name) {
          keyframes.set(rule.name, { name: rule.name, cssText: rule.cssText, order: ++orderCounter });
        }
        continue;
      }

      if (rule.type === CSSRule.FONT_FACE_RULE) {
        if (!skipFontFace) {
          const fam = rule.style ? rule.style.getPropertyValue('font-family') : '';
          fontFaces.push({
            fontFamily: fam.replace(/^['"]|['"]$/g, '').trim().toLowerCase(),
            cssText: rule.cssText,
            order: ++orderCounter
          });
        }
        continue;
      }

      if (ctorName === 'CSSPropertyRule') {
        propertyRules.push({ name: rule.name || '', cssText: rule.cssText });
        continue;
      }

      if (ctorName === 'CSSNestedDeclarations' && parentSelector && rule.style) {
        const decls = extractDeclarations(rule.style, scratchStyle, null, rawCssGetter, parentSelector);
        if (decls.length > 0) {
          const rawSelectors = splitSelectorList(parentSelector);
          const ruleOrder = ++orderCounter;
          const expanded = [];
          for (let s = 0; s < rawSelectors.length; s++) {
            const vars = expandDynamicIsWhere(rawSelectors[s]);
            for (let v = 0; v < vars.length; v++) {
              const analyzed = analyzeSelector(vars[v].selector, vars[v].specificity);
              if (analyzed) expanded.push(analyzed);
            }
          }
          if (expanded.length > 0) {
            styleRules.push({
              order: ruleOrder,
              layerName: layerPrefix || null,
              layerRank: Infinity,
              mediaStack: mediaStack.slice(),
              mediaKey: mediaStack.join(' && '),
              selectors: expanded,
              declarations: decls,
              rawSelectorText: parentSelector
            });
          }
        }
        continue;
      }

      if (rule.type === CSSRule.STYLE_RULE) {
        const selText = parentSelector ? resolveNestedSelector(parentSelector, rule.selectorText) : rule.selectorText;
        const decls = extractDeclarations(rule.style, scratchStyle, null, rawCssGetter, rule.selectorText);
        if (decls.length > 0 && selText) {
          const rawSelectors = splitSelectorList(selText);
          const ruleOrder = ++orderCounter;
          const expanded = [];
          for (let s = 0; s < rawSelectors.length; s++) {
            const vars = expandDynamicIsWhere(rawSelectors[s]);
            for (let v = 0; v < vars.length; v++) {
              const analyzed = analyzeSelector(vars[v].selector, vars[v].specificity);
              if (analyzed) expanded.push(analyzed);
            }
          }
          if (expanded.length > 0) {
            styleRules.push({
              order: ruleOrder,
              layerName: layerPrefix || null,
              layerRank: Infinity, // filled after layer tree walk
              mediaStack: mediaStack.slice(),
              mediaKey: mediaStack.join(' && '),
              selectors: expanded,
              declarations: decls,
              rawSelectorText: selText
            });
          }
        }
        // CSS Nesting: handle nested rules inside CSSStyleRule
        if (rule.cssRules && rule.cssRules.length > 0) {
          await walkRuleList(rule.cssRules, mediaStack, layerPrefix, selText, skipFontFace, baseHref, rawCssGetter);
        }
        continue;
      }

      if (ctorName === 'CSSContainerRule' || ctorName === 'CSSScopeRule' || ctorName === 'CSSStartingStyleRule') {
        reportData.warnings.push('Unsupported at-rule skipped/partial: ' + ctorName);
        continue;
      }
    }
  }

  // First scan <link rel="stylesheet"> to ensure Google Fonts links are captured even if offline
  const linkEls = document.querySelectorAll('link[rel]');
  for (let i = 0; i < linkEls.length; i++) {
    const rel = (linkEls[i].getAttribute('rel') || '').toLowerCase().split(/\s+/);
    if (rel.includes('stylesheet')) {
      const href = linkEls[i].href || linkEls[i].getAttribute('href');
      if (href && isGoogleFontUrl(href)) {
        addFontImport(href);
      }
    }
  }

  // Walk document.styleSheets in cascade order
  const sheets = Array.from(document.styleSheets || []);
  reportData.input.stylesheets = sheets.length;
  for (let i = 0; i < sheets.length; i++) {
    const sheet = sheets[i];
    if (sheet.disabled) continue;
    // Skip any synthetic host/compiler style elements if present
    if (sheet.ownerNode && sheet.ownerNode.hasAttribute && (
      sheet.ownerNode.hasAttribute('data-ohc-host') ||
      sheet.ownerNode.hasAttribute('data-ohc-harness')
    )) {
      continue;
    }
    const href = sheet.href || null;
    const isFontSheet = href ? isGoogleFontUrl(href) : false;
    if (isFontSheet) addFontImport(href);
    const ownerMedia = sheet.media ? normalizeMediaCondition(sheet.media.mediaText) : '';
    const initMedia = ownerMedia && ownerMedia !== 'all' ? [ownerMedia] : [];

    let cssRules = null;
    try {
      cssRules = sheet.cssRules;
    } catch (e) {
      cssRules = null;
    }

    if (cssRules) {
      if (href) seenSheetHrefs.add(href);
      const rawGetter = (sheet.ownerNode && sheet.ownerNode.tagName && sheet.ownerNode.tagName.toLowerCase() === 'style')
        ? () => sheet.ownerNode.textContent || ''
        : null;
      await walkRuleList(cssRules, initMedia, '', null, isFontSheet, href, rawGetter);
    } else if (href) {
      await parseExternalCss(href, initMedia, '', isFontSheet);
    }
  }

  // Finalize @layer ranks
  const layerRanks = layerRegistry.computeRanks();
  for (let i = 0; i < styleRules.length; i++) {
    const r = styleRules[i];
    if (r.layerName) {
      r.layerRank = layerRanks.has(r.layerName) ? layerRanks.get(r.layerName) : 0;
    } else {
      r.layerRank = Infinity;
    }
  }

  reportData.input.rules = styleRules.length;

  return {
    styleRules,
    keyframes,
    fontFaces,
    propertyRules,
    fontImports
  };
}

// ===== host-defaults.js =====

// OHC Compiler - Blank UA vs Host-Reset Default Inspector (Step 7 & UA Delta Seeding)

const HOST_RESET_SENSITIVE_PROPS = [
  'box-sizing', 'display',
  'margin-top', 'margin-right', 'margin-bottom', 'margin-left',
  'padding-top', 'padding-right', 'padding-bottom', 'padding-left',
  'font-size', 'font-weight', 'font-family', 'line-height', 'letter-spacing',
  'color', 'text-decoration-line', 'text-transform', 'text-align',
  'list-style-type', 'list-style-position',
  'background-color', 'background-image',
  'border-top-width', 'border-right-width', 'border-bottom-width', 'border-left-width',
  'border-top-style', 'border-right-style', 'border-bottom-style', 'border-left-style',
  'border-top-color', 'border-right-color', 'border-bottom-color', 'border-left-color',
  'max-width', 'cursor', 'border-collapse', 'vertical-align'
];

// Explicit UA relative values for tags where host-modern.css resets font-size/margin/etc.
const UA_EM_DEFAULTS = {
  h1: { 'font-size': '2em', 'font-weight': '700', 'margin-top': '0.67em', 'margin-bottom': '0.67em' },
  h2: { 'font-size': '1.5em', 'font-weight': '700', 'margin-top': '0.83em', 'margin-bottom': '0.83em' },
  h3: { 'font-size': '1.17em', 'font-weight': '700', 'margin-top': '1em', 'margin-bottom': '1em' },
  h4: { 'font-weight': '700', 'margin-top': '1.33em', 'margin-bottom': '1.33em' },
  h5: { 'font-size': '0.83em', 'font-weight': '700', 'margin-top': '1.67em', 'margin-bottom': '1.67em' },
  h6: { 'font-size': '0.67em', 'font-weight': '700', 'margin-top': '2.33em', 'margin-bottom': '2.33em' },
  p: { 'margin-top': '1em', 'margin-bottom': '1em' },
  blockquote: { 'margin-top': '1em', 'margin-bottom': '1em', 'margin-left': '40px', 'margin-right': '40px' },
  figure: { 'margin-top': '1em', 'margin-bottom': '1em', 'margin-left': '40px', 'margin-right': '40px' },
  ul: { 'list-style-type': 'disc', 'margin-top': '1em', 'margin-bottom': '1em', 'padding-left': '40px' },
  ol: { 'list-style-type': 'decimal', 'margin-top': '1em', 'margin-bottom': '1em', 'padding-left': '40px' },
  dl: { 'margin-top': '1em', 'margin-bottom': '1em' },
  dd: { 'margin-left': '40px' },
  pre: { 'margin-top': '1em', 'margin-bottom': '1em' },
  hr: { 'margin-top': '0.5em', 'margin-bottom': '0.5em' },
  a: { 'text-decoration-line': 'underline' },
  button: { 'line-height': 'normal', 'letter-spacing': 'normal' },
  input: { 'line-height': 'normal', 'letter-spacing': 'normal' },
  select: { 'line-height': 'normal', 'letter-spacing': 'normal' },
  textarea: { 'line-height': 'normal', 'letter-spacing': 'normal' }
};

function rewriteRootTagsForShadow(cssText) {
  if (!cssText) return '';
  return String(cssText)
    .replace(/(^|[},\s])html(?=\s*[{,:])/gi, '$1.ohc-probe-html')
    .replace(/(^|[},\s])body(?=\s*[{,:])/gi, '$1.ohc-probe-body');
}

function createShadowProbe(cssText) {
  const host = document.createElement('div');
  host.setAttribute('aria-hidden', 'true');
  host.style.cssText = 'all:initial!important;position:fixed!important;left:0!important;top:0!important;width:1024px!important;height:600px!important;opacity:0!important;pointer-events:none!important;z-index:-1!important;';
  document.documentElement.appendChild(host);
  const shadow = host.attachShadow({ mode: 'open' });
  const styleEl = document.createElement('style');
  styleEl.textContent = ':host{all:initial;display:block;font-size:16px;line-height:normal;letter-spacing:normal;color:#000;}\n' + rewriteRootTagsForShadow(cssText || '');
  shadow.appendChild(styleEl);

  const htmlEl = document.createElement('div');
  htmlEl.className = 'ohc-probe-html';
  const bodyEl = document.createElement('div');
  bodyEl.className = 'ohc-probe-body';
  const mainEl = document.createElement('main');
  mainEl.id = 'oxy-main';
  const inhEl = document.createElement('div');
  inhEl.id = 'oxy-inh';
  inhEl.style.cssText = 'line-height:2.345;letter-spacing:3px';
  bodyEl.appendChild(mainEl);
  bodyEl.appendChild(inhEl);
  htmlEl.appendChild(bodyEl);
  shadow.appendChild(htmlEl);

  return {
    node: host,
    doc: document,
    docEl: htmlEl,
    win: window,
    root: mainEl,
    inhRoot: inhEl
  };
}

function createProbeIframe(cssText) {
  const iframe = document.createElement('iframe');
  iframe.setAttribute('aria-hidden', 'true');
  iframe.style.cssText = 'position:fixed;left:-9999px;top:-9999px;width:1024px;height:600px;visibility:hidden;pointer-events:none;border:0;';
  document.documentElement.appendChild(iframe);
  let doc = null;
  try {
    doc = iframe.contentDocument;
  } catch (e) {
    doc = null;
  }
  if (!doc) {
    if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
    return createShadowProbe(cssText);
  }
  doc.open();
  doc.write('<!doctype html><html><head><meta charset="utf-8"><style>' + (cssText || '') + '</style></head><body><main id="oxy-main"></main><div id="oxy-inh" style="line-height:2.345;letter-spacing:3px"></div></body></html>');
  doc.close();
  return {
    node: iframe,
    doc,
    docEl: doc.documentElement,
    win: iframe.contentWindow,
    root: doc.getElementById('oxy-main'),
    inhRoot: doc.getElementById('oxy-inh')
  };
}

function createHostDefaultInspector(hostResetCss) {
  const hostFrame = createProbeIframe(hostResetCss || '');
  const uaFrame = createProbeIframe('');
  const hostCache = new Map();
  const uaCache = new Map();
  const diffCache = new Map();

  function makeProbeEl(doc, tag, inputType) {
    let el;
    if (tag === 'svg') {
      el = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
    } else {
      el = doc.createElement(tag);
    }
    if (tag === 'a') el.setAttribute('href', '#');
    if (tag === 'input' && inputType) el.setAttribute('type', inputType);
    if (tag === 'img') el.setAttribute('alt', '');
    return el;
  }

  function getKey(tag, inputType) {
    return inputType ? tag + ':' + inputType : tag;
  }

  function ensureTag(tag, inputType) {
    const key = getKey(tag, inputType);
    if (hostCache.has(key)) return;

    const hostEl = makeProbeEl(hostFrame.doc, tag, inputType);
    const uaEl = makeProbeEl(uaFrame.doc, tag, inputType);

    // Ensure proper parent for table/list elements so computed display is realistic
    let hostContainer = hostFrame.root;
    let uaContainer = uaFrame.root;
    if (tag === 'li') {
      const u1 = hostFrame.doc.createElement('ul'); hostFrame.root.appendChild(u1); hostContainer = u1;
      const u2 = uaFrame.doc.createElement('ul'); uaFrame.root.appendChild(u2); uaContainer = u2;
    } else if (tag === 'tr' || tag === 'td' || tag === 'th' || tag === 'thead' || tag === 'tbody') {
      const t1 = hostFrame.doc.createElement('table'); hostFrame.root.appendChild(t1); hostContainer = t1;
      const t2 = uaFrame.doc.createElement('table'); uaFrame.root.appendChild(t2); uaContainer = t2;
    }

    hostContainer.appendChild(hostEl);
    uaContainer.appendChild(uaEl);

    const hcs = hostFrame.win.getComputedStyle(hostEl);
    const ucs = uaFrame.win.getComputedStyle(uaEl);
    const hParentCs = hostFrame.win.getComputedStyle(hostContainer);
    const uParentCs = uaFrame.win.getComputedStyle(uaContainer);

    // Also test inheritance breaking for line-height & letter-spacing (e.g. button/input UA resets)
    const hInhEl = makeProbeEl(hostFrame.doc, tag, inputType);
    const uInhEl = makeProbeEl(uaFrame.doc, tag, inputType);
    hostFrame.inhRoot.appendChild(hInhEl);
    uaFrame.inhRoot.appendChild(uInhEl);
    const hInhCs = hostFrame.win.getComputedStyle(hInhEl);
    const uInhCs = uaFrame.win.getComputedStyle(uInhEl);
    const hInhParentCs = hostFrame.win.getComputedStyle(hostFrame.inhRoot);
    const uInhParentCs = uaFrame.win.getComputedStyle(uaFrame.inhRoot);

    hostCache.set(key, { el: hostEl, cs: hcs });
    uaCache.set(key, { el: uaEl, cs: ucs });

    const diffs = new Map();
    const emMap = UA_EM_DEFAULTS[tag] || null;
    for (let i = 0; i < HOST_RESET_SENSITIVE_PROPS.length; i++) {
      const prop = HOST_RESET_SENSITIVE_PROPS[i];
      const hv = hcs.getPropertyValue(prop);
      const uv = ucs.getPropertyValue(prop);
      if (isInheritedProp(prop)) {
        const hostDiffersFromParent = hv !== hParentCs.getPropertyValue(prop);
        const uaDiffersFromParent = uv !== uParentCs.getPropertyValue(prop);
        // Check sentinel inheritance container for line-height (using unitless ratio so
        // tags with UA em font-size like h1..h6 are not mistaken for breaking inheritance)
        // and letter-spacing (e.g. button/input UA resets).
        let inhBreakDiff = false;
        if (prop === 'line-height') {
          const hFs = parseFloat(hInhCs.getPropertyValue('font-size')) || 16;
          const uFs = parseFloat(uInhCs.getPropertyValue('font-size')) || 16;
          const hLh = parseFloat(hInhCs.getPropertyValue('line-height'));
          const uLh = parseFloat(uInhCs.getPropertyValue('line-height'));
          const hInherits = Number.isFinite(hLh) && Math.abs((hLh / hFs) - 2.345) < 0.05;
          const uInherits = Number.isFinite(uLh) && Math.abs((uLh / uFs) - 2.345) < 0.05;
          if (hInherits !== uInherits) inhBreakDiff = true;
        } else if (prop === 'letter-spacing') {
          const hInherits = hInhCs.getPropertyValue(prop) === hInhParentCs.getPropertyValue(prop);
          const uInherits = uInhCs.getPropertyValue(prop) === uInhParentCs.getPropertyValue(prop);
          if (hInherits !== uInherits) inhBreakDiff = true;
        }
        if (hv === uv && !inhBreakDiff) continue;
        if (!hostDiffersFromParent && !uaDiffersFromParent && !inhBreakDiff) continue;
        // For line-height on headings/elements that DO inherit, never treat scaled px as a tag-level diff
        if (prop === 'line-height' && !inhBreakDiff) continue;
      } else if (hv === uv) {
        continue;
      }
      const seedVal = (emMap && emMap[prop]) ? emMap[prop] : uv;
      diffs.set(prop, { uaVal: seedVal, uaComputed: uv, hostComputed: hv });
    }
    hInhEl.remove();
    uInhEl.remove();
    diffCache.set(key, diffs);
  }

  function getHostComputed(tag, inputType, prop) {
    const key = getKey(tag, inputType);
    ensureTag(tag, inputType);
    return hostCache.get(key).cs.getPropertyValue(prop);
  }

  function getHostVsUaDiffs(tag, inputType) {
    const key = getKey(tag, inputType);
    ensureTag(tag, inputType);
    return diffCache.get(key);
  }

  function normalizePropValueForCompare(tag, inputType, prop, rawVal) {
    // Evaluate rawVal on a scratch element in hostFrame to compare computed values reliably
    if (!rawVal || rawVal.indexOf('var(') !== -1 || rawVal.indexOf('calc(') !== -1 || rawVal.indexOf('env(') !== -1) {
      return null;
    }
    if (rawVal === 'initial' || rawVal === 'unset' || rawVal === 'inherit') {
      return rawVal;
    }
    const key = getKey(tag, inputType);
    ensureTag(tag, inputType);
    const probe = makeProbeEl(hostFrame.doc, tag, inputType);
    probe.style.setProperty(prop, rawVal);
    hostFrame.root.appendChild(probe);
    const comp = hostFrame.win.getComputedStyle(probe).getPropertyValue(prop);
    probe.remove();
    return comp;
  }

  function matchesHostDefault(tag, inputType, prop, rawVal) {
    if (!rawVal || rawVal.indexOf('var(') !== -1) return false;
    const hostComp = getHostComputed(tag, inputType, prop);
    if (rawVal === hostComp) return true;
    // Fast-path common keyword/initial matches before DOM append
    if (rawVal === 'initial') {
      const initV = INITIAL_PROP_VALUES[prop];
      if (initV && (initV === hostComp || (initV === 'transparent' && hostComp === 'rgba(0, 0, 0, 0)'))) {
        return true;
      }
      if (prop.startsWith('border-image-') || prop.startsWith('font-variant-')) {
        return true;
      }
    }
    if ((rawVal === '0' || rawVal === '0px') && hostComp === '0px') return true;
    if (rawVal === 'none' && hostComp === 'none') return true;
    if (rawVal === 'normal' && hostComp === 'normal') return true;
    if (rawVal === 'auto' && hostComp === 'auto') return true;
    if (rawVal === 'transparent' && hostComp === 'rgba(0, 0, 0, 0)') return true;
    if (rawVal === 'visible' && hostComp === 'visible') return true;
    if (rawVal === 'static' && hostComp === 'static') return true;
    if (rawVal === 'row' && hostComp === 'row') return true;
    if (rawVal === 'nowrap' && hostComp === 'nowrap') return true;
    if (rawVal === 'repeat' && hostComp === 'repeat') return true;
    if (rawVal === 'scroll' && hostComp === 'scroll') return true;
    if (rawVal === 'border-box' && hostComp === 'border-box') return true;
    if (rawVal === 'padding-box' && hostComp === 'padding-box') return true;
    if (rawVal === 'baseline' && hostComp === 'baseline') return true;
    if (rawVal === 'fill' && hostComp === 'fill') return true;
    if (rawVal === 'solid' && hostComp === 'solid') return true;
    if (rawVal === '0%' && hostComp === '0%') return true;
    if (rawVal === '1' && hostComp === '1') return true;
    if (rawVal === '0' && hostComp === '0') return true;
    return false;
  }

  function getRootLineHeightDiff() {
    const hHtml = hostFrame.win.getComputedStyle(hostFrame.docEl).getPropertyValue('line-height');
    const uHtml = uaFrame.win.getComputedStyle(uaFrame.docEl).getPropertyValue('line-height');
    if (hHtml !== uHtml) {
      return { uaVal: 'normal', hostComputed: hHtml, uaComputed: uHtml };
    }
    return null;
  }

  function destroy() {
    if (hostFrame.node && hostFrame.node.parentNode) hostFrame.node.parentNode.removeChild(hostFrame.node);
    if (uaFrame.node && uaFrame.node.parentNode) uaFrame.node.parentNode.removeChild(uaFrame.node);
  }

  return {
    getHostComputed,
    getHostVsUaDiffs,
    getRootLineHeightDiff,
    matchesHostDefault,
    normalizePropValueForCompare,
    destroy
  };
}

// ===== match-cascade.js =====

// OHC Compiler - DOM Enumeration, Selector Matching, Cascade Winner Resolution & Reveal Fixup

const SKIP_TAGS = new Set([
  'script', 'style', 'link', 'meta', 'base', 'title', 'noscript', 'template'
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
  const tag = el && el.tagName ? el.tagName.toLowerCase() : '';
  if (sel.pseudoElement) {
    if (INPUT_ONLY_PE_RE.test(sel.pseudoElement) && !FORM_CONTROL_TAGS.has(tag)) {
      return false;
    }
    if (sel.pseudoElement.toLowerCase() === '::backdrop' && tag !== 'dialog' && !(el && el.hasAttribute && el.hasAttribute('popover'))) {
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
  const body = document.body;
  if (!body) return { elements, elSet, svgOwnerMap };

  function walk(node, owningSvg) {
    const children = node.children;
    if (!children) return;
    for (let i = 0; i < children.length; i++) {
      const el = children[i];
      const tag = (el.tagName || '').toLowerCase();
      if (SKIP_TAGS.has(tag)) continue;
      if (el.hasAttribute && (el.hasAttribute('data-ohc-host') || el.hasAttribute('data-ohc-harness'))) continue;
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
      isVarShorthand: true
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

function findCtxAncestor(subjectEl, analyzed, rootSentinel) {
  const ancSel = analyzed.staticAncestorSelector;
  const comb = analyzed.directCombinator;
  try {
    if (comb === '>') {
      const p = subjectEl.parentElement;
      if (p && p.matches(ancSel)) {
        return (p === document.documentElement || p === document.body) ? rootSentinel : p;
      }
      return null;
    }
    if (comb === '+') {
      const prev = subjectEl.previousElementSibling;
      if (prev && prev.matches(ancSel)) return prev;
      return null;
    }
    if (comb === '~') {
      let prev = subjectEl.previousElementSibling;
      while (prev) {
        if (prev.matches(ancSel)) return prev;
        prev = prev.previousElementSibling;
      }
      return null;
    }
    if (analyzed.relation === ' ') {
      const p = subjectEl.parentElement;
      if (!p) return null;
      const found = p.closest(ancSel);
      if (!found) return null;
      return (found === document.documentElement || found === document.body) ? rootSentinel : found;
    }
    if (analyzed.relation === '+desc' || analyzed.relation === '~desc') {
      let cur = subjectEl.parentElement;
      while (cur && cur !== document.documentElement) {
        let sib = cur.previousElementSibling;
        if (analyzed.relation === '+desc') {
          if (sib && sib.matches(ancSel)) return sib;
        } else {
          while (sib) {
            if (sib.matches(ancSel)) return sib;
            sib = sib.previousElementSibling;
          }
        }
        cur = cur.parentElement;
      }
      return null;
    }
  } catch (e) {
    return null;
  }
  return null;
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

function matchAndCollectCascade(styleRules, mediaEvalMap, bands, bodyInfo, options, reportData) {
  const rootSentinel = { __isRootSentinel: true };
  const htmlRec = createElementRecord(document.documentElement, -2, false, null);
  const bodyRec = createElementRecord(document.body, -1, false, null);
  const elRecords = new Map();
  const orderedRecords = [];

  // Detect RTL / vertical writing mode per element cheaply (mostly LTR)
  const docCs = document.body ? window.getComputedStyle(document.body) : null;
  const docRtl = docCs ? (docCs.direction === 'rtl' || (docCs.writingMode && !docCs.writingMode.startsWith('horizontal'))) : false;

  for (let i = 0; i < bodyInfo.elements.length; i++) {
    const el = bodyInfo.elements[i];
    const owningSvg = bodyInfo.svgOwnerMap.get(el) || null;
    const rec = createElementRecord(el, i, Boolean(owningSvg), owningSvg);
    elRecords.set(el, rec);
    orderedRecords.push(rec);
  }

  const allTargetsForUniversal = [htmlRec, bodyRec].concat(orderedRecords);
  const scratchEl = document.createElement('div');
  const scratchStyle = scratchEl.style;

  // Track which elements have explicit dir="rtl" or vertical writing-mode
  const rtlEls = new Set();
  if (docRtl) {
    for (let i = 0; i < orderedRecords.length; i++) rtlEls.add(orderedRecords[i].el);
  } else {
    const rtlNodes = document.querySelectorAll('[dir="rtl"]');
    for (let i = 0; i < rtlNodes.length; i++) {
      rtlEls.add(rtlNodes[i]);
      const desc = rtlNodes[i].querySelectorAll('*');
      for (let j = 0; j < desc.length; j++) rtlEls.add(desc[j]);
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
          nodes = document.querySelectorAll(sel.staticSelector);
        } catch (e) {
          continue;
        }
        if (!nodes || nodes.length === 0) continue;
        matchedRecs = [];
        for (let n = 0; n < nodes.length; n++) {
          const el = nodes[n];
          if (el === document.documentElement) matchedRecs.push(htmlRec);
          else if (el === document.body) matchedRecs.push(bodyRec);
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
        let targetKey = sel.target;

        if (sel.kind === 'ctx') {
          if (rec === htmlRec || rec === bodyRec) continue;
          const ancEl = findCtxAncestor(rec.el, sel, rootSentinel);
          if (!ancEl) continue;
          const ancId = getAncId(ancEl);
          const comb = sel.directCombinator || ' ';
          targetKey = 'ctx:' + ancId + '|' + sel.ancestorDynamicChain + '|' + comb + '|' + (sel.subjectDynamicChain || '') + (sel.pseudoElement || '');
          if (!rec.ctxMeta.has(targetKey)) {
            rec.ctxMeta.set(targetKey, {
              ancEl,
              ancDyn: sel.ancestorDynamicChain,
              comb,
              subjectSuffix: (sel.subjectDynamicChain || '') + (sel.pseudoElement || '')
            });
          }
        }

        for (let d = 0; d < rule.declarations.length; d++) {
          const decl = rule.declarations[d];
          const prio = makePriority(decl.important, false, rule.layerRank, sel.specificity, rule.order, d);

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

  // Apply inline style="" attributes to body, html, and all body elements
  const inlineRecords = [htmlRec, bodyRec].concat(orderedRecords);
  let inlineOrderBase = styleRules.length + 10000;
  for (let i = 0; i < inlineRecords.length; i++) {
    const rec = inlineRecords[i];
    const el = rec.el;
    if (!el || !el.getAttribute) continue;
    const rawStyleAttr = el.getAttribute('style');
    if (!rawStyleAttr || !rawStyleAttr.trim()) continue;
    const decls = extractDeclarations(el.style, scratchStyle, rawStyleAttr);
    if (decls.length === 0) continue;
    const isRtl = rtlEls.has(el);
    const ruleOrder = ++inlineOrderBase;
    for (let d = 0; d < decls.length; d++) {
      const decl = decls[d];
      const prio = makePriority(decl.important, true, Infinity, [0, 0, 0], ruleOrder, d);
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
        matchesStripped = rec.el.matches(cand.probeSel);
        if (matchesStripped) matchesOrig = rec.el.matches(cand.origSel);
      } catch (e) {
        continue;
      }
      if (!matchesStripped || matchesOrig) continue;

      const isRtl = rtlEls.has(rec.el);
      const boostOrder = cand.rule.order + 100000;
      for (let d = 0; d < cand.rule.declarations.length; d++) {
        const decl = cand.rule.declarations[d];
        if (!REVEAL_PROPS.has(decl.prop)) continue;
        const prio = makePriority(decl.important, false, cand.rule.layerRank, cand.specificity, boostOrder, d);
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

// ===== resolve.js =====

// OHC Compiler - Post-Cascade Resolution, Host-Default Elision, Custom Props, SVG Box & Band Compression

const SAFE_BOILERPLATE_INHERITED = new Set([
  'font-variant-ligatures', 'font-variant-caps', 'font-variant-numeric',
  'font-variant-east-asian', 'font-variant-alternates', 'font-variant-position',
  'font-variant-emoji', 'font-optical-sizing', 'font-size-adjust',
  'font-kerning', 'font-feature-settings', 'font-variation-settings',
  'font-language-override'
]);

const BORDER_SIDES = ['top', 'right', 'bottom', 'left'];

const ROOT_DROP_PROPS = new Set([
  'margin-top', 'margin-right', 'margin-bottom', 'margin-left'
]);

function finalizeRecord(rec, bands) {
  const bandMaps = [];
  for (let b = 0; b < bands.length; b++) {
    const tMap = new Map();
    for (const [tKey, w] of rec.bandTargets[b].entries()) {
      const fin = finalizeWinnerMap(w);
      if (fin.size > 0) tMap.set(tKey, fin);
    }
    bandMaps.push(tMap);
  }
  const verbatimMaps = new Map();
  for (const [mKey, tMap] of rec.verbatimTargets.entries()) {
    const outT = new Map();
    for (const [tKey, w] of tMap.entries()) {
      const fin = finalizeWinnerMap(w);
      if (fin.size > 0) outT.set(tKey, fin);
    }
    if (outT.size > 0) verbatimMaps.set(mKey, outT);
  }
  return {
    el: rec.el,
    docOrder: rec.docOrder,
    isSvgDescendant: rec.isSvgDescendant,
    owningSvg: rec.owningSvg,
    isRoot: false,
    tag: rec.el && rec.el.tagName ? rec.el.tagName.toLowerCase() : 'div',
    inputType: rec.el && rec.el.tagName && rec.el.tagName.toLowerCase() === 'input'
      ? (rec.el.getAttribute('type') || 'text').toLowerCase()
      : null,
    bandMaps,
    verbatimMaps,
    ctxMeta: rec.ctxMeta,
    // Populated after band compression:
    compressedBands: null, // array of Map<targetKey, Map<prop, {value, important, isVarShorthand, afterShorthand}>>
    compressedVerbatim: null // Map<mediaKey, Map<targetKey, Map<prop, ...>>>
  };
}

function mergeHtmlAndBodyToRoot(htmlFin, bodyFin, bands, rootSentinel) {
  const rootFin = {
    el: rootSentinel,
    docOrder: -1,
    isSvgDescendant: false,
    owningSvg: null,
    isRoot: true,
    tag: 'div',
    inputType: null,
    bandMaps: [],
    verbatimMaps: new Map(),
    ctxMeta: new Map(),
    compressedBands: null,
    compressedVerbatim: null
  };

  for (let b = 0; b < bands.length; b++) {
    const mergedT = new Map();
    const allTargets = new Set();
    for (const k of htmlFin.bandMaps[b].keys()) allTargets.add(k);
    for (const k of bodyFin.bandMaps[b].keys()) allTargets.add(k);

    for (const tKey of allTargets) {
      const hProps = htmlFin.bandMaps[b].get(tKey);
      const bProps = bodyFin.bandMaps[b].get(tKey);
      const out = new Map();
      if (hProps) {
        for (const [p, entry] of hProps.entries()) {
          if (tKey === 'self' && ROOT_DROP_PROPS.has(p)) continue;
          if (tKey === 'self' && (p === 'width' || p === 'height') && entry.value === '100%') continue;
          out.set(p, entry);
        }
      }
      if (bProps) {
        for (const [p, entry] of bProps.entries()) {
          if (tKey === 'self' && ROOT_DROP_PROPS.has(p)) continue;
          // Body wins over html for the same property
          out.set(p, entry);
        }
      }
      if (out.size > 0) mergedT.set(tKey, out);
    }
    rootFin.bandMaps.push(mergedT);
  }

  // Merge verbatim maps from html and body (body wins)
  const allMedia = new Set();
  for (const k of htmlFin.verbatimMaps.keys()) allMedia.add(k);
  for (const k of bodyFin.verbatimMaps.keys()) allMedia.add(k);
  for (const mKey of allMedia) {
    const hM = htmlFin.verbatimMaps.get(mKey);
    const bM = bodyFin.verbatimMaps.get(mKey);
    const outT = new Map();
    const tKeys = new Set();
    if (hM) for (const k of hM.keys()) tKeys.add(k);
    if (bM) for (const k of bM.keys()) tKeys.add(k);
    for (const tKey of tKeys) {
      const out = new Map();
      if (hM && hM.has(tKey)) {
        for (const [p, e] of hM.get(tKey).entries()) {
          if (tKey === 'self' && ROOT_DROP_PROPS.has(p)) continue;
          out.set(p, e);
        }
      }
      if (bM && bM.has(tKey)) {
        for (const [p, e] of bM.get(tKey).entries()) {
          if (tKey === 'self' && ROOT_DROP_PROPS.has(p)) continue;
          out.set(p, e);
        }
      }
      if (out.size > 0) outT.set(tKey, out);
    }
    if (outT.size > 0) rootFin.verbatimMaps.set(mKey, outT);
  }

  // If root has a visible background in B0 and no min-height, add min-height: 100vh so viewport canvas matches body
  const baseSelf = rootFin.bandMaps[0].get('self');
  if (baseSelf) {
    const bgc = baseSelf.get('background-color');
    const bgi = baseSelf.get('background-image');
    const bgSh = baseSelf.get('background');
    const hasBg = Boolean(
      (bgc && bgc.value !== 'transparent' && bgc.value !== 'rgba(0, 0, 0, 0)' && bgc.value !== 'initial') ||
      (bgi && bgi.value !== 'none' && bgi.value !== 'initial') ||
      bgSh
    );
    if (hasBg && !baseSelf.has('min-height')) {
      for (let b = 0; b < bands.length; b++) {
        let sMap = rootFin.bandMaps[b].get('self');
        if (!sMap) {
          sMap = new Map();
          rootFin.bandMaps[b].set('self', sMap);
        }
        if (!sMap.has('min-height')) {
          sMap.set('min-height', { value: '100vh', important: false, prio: [-1, 0, 0, 0, 0, 0, 0] });
        }
      }
    }
  }

  return rootFin;
}

function seedUaVsHostDeltas(fin, bands, hostDefaults) {
  if (fin.isRoot || fin.isSvgDescendant || fin.tag === 'svg') return;
  const diffs = hostDefaults.getHostVsUaDiffs(fin.tag, fin.inputType);
  if (!diffs || diffs.size === 0) return;

  const isAnchorWithHref = fin.tag === 'a' && fin.el && fin.el.hasAttribute && fin.el.hasAttribute('href');
  const baseSelf = fin.bandMaps[0].get('self');
  const hasExplicitBoxSize = baseSelf && (
    baseSelf.has('width') || baseSelf.has('height') ||
    baseSelf.has('min-width') || baseSelf.has('max-width') ||
    baseSelf.has('min-height') || baseSelf.has('max-height')
  );
  const hasPadOrBorder = baseSelf && (
    baseSelf.has('padding-top') || baseSelf.has('padding-right') ||
    baseSelf.has('padding-bottom') || baseSelf.has('padding-left') ||
    baseSelf.has('border-top-width') || baseSelf.has('border-left-width') ||
    baseSelf.has('padding') || baseSelf.has('border')
  );

  for (const [prop, diff] of diffs.entries()) {
    if (prop === 'box-sizing' && !(hasExplicitBoxSize && hasPadOrBorder)) continue;
    if (fin.tag === 'a' && !isAnchorWithHref && (prop === 'color' || prop === 'text-decoration-line')) continue;
    // Do not seed color on non-link elements unless UA differs (e.g. button/input inherits or has UA color)
    if (prop === 'color' && fin.tag !== 'a' && fin.tag !== 'button' && fin.tag !== 'input' && fin.tag !== 'select' && fin.tag !== 'textarea') continue;
    // Skip cursor seeding on button if author didn't care (no visual impact on static screenshot)
    if (prop === 'cursor') continue;

    for (let b = 0; b < bands.length; b++) {
      let sMap = fin.bandMaps[b].get('self');
      if (sMap && sMap.has(prop)) continue;
      // Check if covered by a varShorthand
      if (sMap) {
        let covered = false;
        for (const [k, v] of sMap.entries()) {
          if (v.isVarShorthand && prop.startsWith(k)) { covered = true; break; }
        }
        if (covered) continue;
      }
      if (!sMap) {
        sMap = new Map();
        fin.bandMaps[b].set('self', sMap);
      }
      sMap.set(prop, {
        value: diff.uaVal,
        important: false,
        prio: [-1, 0, 0, 0, 0, 0, 0],
        isUaSeed: true
      });
    }
  }
}

function pruneUselessPseudoElements(fin, bands) {
  const peTargets = new Set();
  for (let b = 0; b < bands.length; b++) {
    for (const tKey of fin.bandMaps[b].keys()) {
      if (tKey.endsWith('::before') || tKey.endsWith('::after')) peTargets.add(tKey);
    }
  }
  for (const tMap of fin.verbatimMaps.values()) {
    for (const tKey of tMap.keys()) {
      if (tKey.endsWith('::before') || tKey.endsWith('::after')) peTargets.add(tKey);
    }
  }

  for (const tKey of peTargets) {
    let hasContent = false;
    for (let b = 0; b < bands.length; b++) {
      const pMap = fin.bandMaps[b].get(tKey);
      if (pMap && pMap.has('content')) {
        const cv = pMap.get('content').value;
        if (cv && cv !== 'none' && cv !== 'normal') { hasContent = true; break; }
      }
    }
    if (!hasContent) {
      for (const tMap of fin.verbatimMaps.values()) {
        const pMap = tMap.get(tKey);
        if (pMap && pMap.has('content')) {
          const cv = pMap.get('content').value;
          if (cv && cv !== 'none' && cv !== 'normal') { hasContent = true; break; }
        }
      }
    }
    if (!hasContent) {
      for (let b = 0; b < bands.length; b++) fin.bandMaps[b].delete(tKey);
      for (const tMap of fin.verbatimMaps.values()) tMap.delete(tKey);
    }
  }
}

function filterOutrankedStatesAndVerbatim(fin, bands) {
  // Step 5: drop self:state declarations strictly outranked by self winner in same band
  for (let b = 0; b < bands.length; b++) {
    const selfMap = fin.bandMaps[b].get('self');
    if (!selfMap) continue;
    for (const [tKey, tMap] of fin.bandMaps[b].entries()) {
      if (tKey === 'self' || tKey.indexOf('::') !== -1) continue;
      for (const [prop, entry] of Array.from(tMap.entries())) {
        const selfEntry = selfMap.get(prop);
        if (selfEntry && !selfEntry.isUaSeed && comparePriority(selfEntry.prio, entry.prio) > 0) {
          tMap.delete(prop);
        }
      }
      if (tMap.size === 0) fin.bandMaps[b].delete(tKey);
    }
  }

  // Step 4: drop verbatim media declarations strictly outranked by band winner across all bands
  for (const [mKey, tMap] of Array.from(fin.verbatimMaps.entries())) {
    for (const [tKey, pMap] of Array.from(tMap.entries())) {
      for (const [prop, entry] of Array.from(pMap.entries())) {
        let outrankedInAllBands = true;
        for (let b = 0; b < bands.length; b++) {
          const bandT = fin.bandMaps[b].get(tKey);
          const bandEntry = bandT ? bandT.get(prop) : null;
          if (!bandEntry || bandEntry.isUaSeed || comparePriority(entry.prio, bandEntry.prio) >= 0) {
            outrankedInAllBands = false;
            break;
          }
        }
        if (outrankedInAllBands) {
          pMap.delete(prop);
        }
      }
      if (pMap.size === 0) tMap.delete(tKey);
    }
    if (tMap.size === 0) fin.verbatimMaps.delete(mKey);
  }
}

function pruneZeroWidthBorders(fin, bands, hostDefaults) {
  if (fin.isRoot || fin.isSvgDescendant) return;
  for (let s = 0; s < BORDER_SIDES.length; s++) {
    const side = BORDER_SIDES[s];
    const wProp = 'border-' + side + '-width';
    const sProp = 'border-' + side + '-style';
    const cProp = 'border-' + side + '-color';

    const hostW = hostDefaults.getHostComputed(fin.tag, fin.inputType, wProp);
    if (hostW !== '0px') continue;

    let hasNonZeroWidth = false;
    function checkMap(pMap) {
      if (!pMap) return;
      if (pMap.has('border') || pMap.has('border-' + side) || pMap.has('border-width')) {
        hasNonZeroWidth = true;
        return;
      }
      const sEntry = pMap.get(sProp);
      if (sEntry && (sEntry.value === 'none' || sEntry.value === 'hidden')) {
        return;
      }
      const wEntry = pMap.get(wProp);
      if (wEntry && wEntry.value !== '0px' && wEntry.value !== '0' && wEntry.value !== 'initial') {
        hasNonZeroWidth = true;
      }
    }

    for (let b = 0; b < bands.length; b++) {
      for (const pMap of fin.bandMaps[b].values()) {
        checkMap(pMap);
        if (hasNonZeroWidth) break;
      }
      if (hasNonZeroWidth) break;
    }
    if (!hasNonZeroWidth) {
      for (const tMap of fin.verbatimMaps.values()) {
        for (const pMap of tMap.values()) {
          checkMap(pMap);
          if (hasNonZeroWidth) break;
        }
        if (hasNonZeroWidth) break;
      }
    }

    if (!hasNonZeroWidth) {
      for (let b = 0; b < bands.length; b++) {
        const selfMap = fin.bandMaps[b].get('self');
        if (selfMap) {
          selfMap.delete(wProp);
          selfMap.delete(sProp);
          selfMap.delete(cProp);
        }
      }
    }
  }
}

function elideHostDefaults(fin, bands, hostDefaults) {
  if (fin.isRoot || fin.isSvgDescendant) return;
  const allSelfProps = new Set();
  for (let b = 0; b < bands.length; b++) {
    const sm = fin.bandMaps[b].get('self');
    if (sm) for (const p of sm.keys()) allSelfProps.add(p);
  }

  for (const prop of allSelfProps) {
    if (prop.startsWith('--')) continue;
    // Never elide width/height/display on <svg> root (wrapper rules depend on them)
    if (fin.tag === 'svg' && (prop === 'width' || prop === 'height' || prop === 'display')) continue;

    if (SAFE_BOILERPLATE_INHERITED.has(prop)) {
      let allDefault = true;
      for (let b = 0; b < bands.length; b++) {
        const sm = fin.bandMaps[b].get('self');
        const e = sm ? sm.get(prop) : null;
        if (e && e.value !== 'initial' && e.value !== 'normal' && e.value !== 'auto' && e.value !== 'none') {
          allDefault = false;
          break;
        }
      }
      if (allDefault) {
        for (let b = 0; b < bands.length; b++) {
          const sm = fin.bandMaps[b].get('self');
          if (sm) sm.delete(prop);
        }
      }
      continue;
    }

    if (isInheritedProp(prop)) continue;

    // Non-inherited property: if all bands match host default (or absent), elide!
    let allMatchHost = true;
    for (let b = 0; b < bands.length; b++) {
      const sm = fin.bandMaps[b].get('self');
      const e = sm ? sm.get(prop) : null;
      if (!e) continue;
      if (e.isVarShorthand || !hostDefaults.matchesHostDefault(fin.tag, fin.inputType, prop, e.value)) {
        allMatchHost = false;
        break;
      }
    }
    if (allMatchHost) {
      for (let b = 0; b < bands.length; b++) {
        const sm = fin.bandMaps[b].get('self');
        if (sm) sm.delete(prop);
      }
    }
  }
}

function normalizeSvgAttrLength(raw) {
  if (!raw) return null;
  const s = String(raw).trim();
  if (!s) return null;
  if (/^\d+(?:\.\d+)?$/.test(s)) return s + 'px';
  return s;
}

function finalizeSvgBoxSizing(fin, bands, svgBoxes) {
  if (fin.tag !== 'svg' || fin.isSvgDescendant) return;
  const box = svgBoxes.get(fin.el);
  const attrW = normalizeSvgAttrLength(fin.el.getAttribute('width'));
  const attrH = normalizeSvgAttrLength(fin.el.getAttribute('height'));
  const fallbackW = attrW || (box && box.width > 0 ? (Math.round(box.width * 100) / 100) + 'px' : null);
  const fallbackH = attrH || (box && box.height > 0 ? (Math.round(box.height * 100) / 100) + 'px' : null);

  for (let b = 0; b < bands.length; b++) {
    let sm = fin.bandMaps[b].get('self');
    if (!sm) {
      sm = new Map();
      fin.bandMaps[b].set('self', sm);
    }
    if (!sm.has('width') && fallbackW) {
      sm.set('width', { value: fallbackW, important: false, prio: [-1, 0, 0, 0, 0, 0, 0] });
    }
    if (!sm.has('height') && fallbackH) {
      sm.set('height', { value: fallbackH, important: false, prio: [-1, 0, 0, 0, 0, 0, 0] });
    }
    // Wrapper <div class="GEN ohc-svg"> defaults to display:inline-flex.
    // A <div> with display:inline ignores width/height, so map inline -> inline-flex!
    const curDisp = sm.get('display');
    if (curDisp && curDisp.value === 'inline') {
      sm.set('display', { value: 'inline-flex', important: curDisp.important, prio: curDisp.prio });
    } else if (!curDisp && box && box.display && box.display !== 'inline' && box.display !== 'inline-flex') {
      sm.set('display', { value: box.display, important: false, prio: [-1, 0, 0, 0, 0, 0, 0] });
    }
  }
}

function pruneAndHoistCustomProps(rootFin, allFins, bands, keyframes, propertyRules) {
  // 1. Collect all var(--x) references transitively
  const referenced = new Set();
  const varDefDeps = new Map(); // --x -> Set<--y>

  function scanDecls(pMap) {
    if (!pMap) return;
    for (const [prop, entry] of pMap.entries()) {
      if (prop.startsWith('--')) {
        if (entry.value && entry.value.indexOf('var(') !== -1) {
          let deps = varDefDeps.get(prop);
          if (!deps) { deps = new Set(); varDefDeps.set(prop, deps); }
          extractVarRefs(entry.value, deps);
        }
      } else {
        extractVarRefs(entry.value, referenced);
      }
    }
  }

  const allWithRoot = [rootFin].concat(allFins);
  for (let i = 0; i < allWithRoot.length; i++) {
    const fin = allWithRoot[i];
    for (let b = 0; b < bands.length; b++) {
      for (const pMap of fin.bandMaps[b].values()) scanDecls(pMap);
    }
    for (const tMap of fin.verbatimMaps.values()) {
      for (const pMap of tMap.values()) scanDecls(pMap);
    }
  }
  for (const kf of keyframes.values()) extractVarRefs(kf.cssText, referenced);
  for (let i = 0; i < propertyRules.length; i++) {
    if (propertyRules[i].name) referenced.add(propertyRules[i].name);
    extractVarRefs(propertyRules[i].cssText, referenced);
  }

  // Transitive closure over varDefDeps
  const queue = Array.from(referenced);
  while (queue.length > 0) {
    const v = queue.pop();
    const deps = varDefDeps.get(v);
    if (!deps) continue;
    for (const d of deps) {
      if (!referenced.has(d)) {
        referenced.add(d);
        queue.push(d);
      }
    }
  }

  // 2. Drop all unreferenced custom properties everywhere
  for (let i = 0; i < allWithRoot.length; i++) {
    const fin = allWithRoot[i];
    for (let b = 0; b < bands.length; b++) {
      for (const pMap of fin.bandMaps[b].values()) {
        for (const prop of Array.from(pMap.keys())) {
          if (prop.startsWith('--') && !referenced.has(prop)) {
            pMap.delete(prop);
          }
        }
      }
    }
    for (const tMap of fin.verbatimMaps.values()) {
      for (const pMap of tMap.values()) {
        for (const prop of Array.from(pMap.keys())) {
          if (prop.startsWith('--') && !referenced.has(prop)) {
            pMap.delete(prop);
          }
        }
      }
    }
  }

  // 3. Identify root custom-prop defaults (in B0..B4) and prune redundant universal resets on descendants
  // Build fast lookup: element -> fin
  const finByEl = new Map();
  for (let i = 0; i < allFins.length; i++) finByEl.set(allFins[i].el, allFins[i]);

  // Precompute which elements have non-root values for each referenced custom prop (in ANY band/target/verbatim)
  const rootBaseSelf = rootFin.bandMaps[0].get('self') || new Map();
  const rootVarDefaults = new Map();
  for (const [p, e] of rootBaseSelf.entries()) {
    if (p.startsWith('--')) rootVarDefaults.set(p, e.value);
  }

  // Track which elements override each custom prop to something != root default (or in state/verbatim)
  const overriddenByEl = new Map(); // el -> Set<--prop>
  for (let i = 0; i < allFins.length; i++) {
    const fin = allFins[i];
    let ovSet = null;
    for (let b = 0; b < bands.length; b++) {
      for (const [tKey, pMap] of fin.bandMaps[b].entries()) {
        for (const [p, e] of pMap.entries()) {
          if (!p.startsWith('--')) continue;
          const rootVal = rootVarDefaults.get(p);
          if (tKey !== 'self' || rootVal === undefined || e.value !== rootVal) {
            if (!ovSet) { ovSet = new Set(); overriddenByEl.set(fin.el, ovSet); }
            ovSet.add(p);
          }
        }
      }
    }
    for (const tMap of fin.verbatimMaps.values()) {
      for (const pMap of tMap.values()) {
        for (const p of pMap.keys()) {
          if (p.startsWith('--')) {
            if (!ovSet) { ovSet = new Set(); overriddenByEl.set(fin.el, ovSet); }
            ovSet.add(p);
          }
        }
      }
    }
  }

  // Also check if root changes a custom prop across bands/verbatim/states
  const rootDynamicVars = new Set();
  for (let b = 1; b < bands.length; b++) {
    const sm = rootFin.bandMaps[b].get('self');
    if (sm) {
      for (const [p, e] of sm.entries()) {
        if (p.startsWith('--') && e.value !== rootVarDefaults.get(p)) rootDynamicVars.add(p);
      }
    }
  }
  for (const tMap of rootFin.verbatimMaps.values()) {
    for (const pMap of tMap.values()) {
      for (const p of pMap.keys()) if (p.startsWith('--')) rootDynamicVars.add(p);
    }
  }

  // For each element, drop `--p: val` from `self` bands if it equals rootVarDefaults.get(p) in all bands
  // AND no ancestor overrides `--p` AND root doesn't dynamically change `--p` differently!
  for (let i = 0; i < allFins.length; i++) {
    const fin = allFins[i];
    const baseSelf = fin.bandMaps[0].get('self');
    if (!baseSelf) continue;

    // Collect custom props overridden by any ancestor
    const ancOverrides = new Set();
    let cur = fin.el ? fin.el.parentElement : null;
    while (cur && cur !== document.body && cur !== document.documentElement) {
      const ov = overriddenByEl.get(cur);
      if (ov) for (const p of ov) ancOverrides.add(p);
      cur = cur.parentElement;
    }

    for (const [p, e] of Array.from(baseSelf.entries())) {
      if (!p.startsWith('--')) continue;
      if (!rootVarDefaults.has(p)) continue;
      if (rootDynamicVars.has(p)) continue;
      if (ancOverrides.has(p)) continue;
      const rootVal = rootVarDefaults.get(p);
      let allMatchRoot = true;
      for (let b = 0; b < bands.length; b++) {
        const sm = fin.bandMaps[b].get('self');
        const be = sm ? sm.get(p) : null;
        if (!be || be.value !== rootVal) { allMatchRoot = false; break; }
      }
      if (allMatchRoot) {
        for (let b = 0; b < bands.length; b++) {
          const sm = fin.bandMaps[b].get('self');
          if (sm) sm.delete(p);
        }
      }
    }
  }
}

function getConcreteResetValue(fin, prop, hostDefaults) {
  if (isInheritedProp(prop)) return 'inherit';
  if (!fin.isRoot && !fin.isSvgDescendant) {
    const hc = hostDefaults.getHostComputed(fin.tag, fin.inputType, prop);
    if (hc && hc !== '') {
      // Avoid emitting resolved px for width/height/top/left/right/bottom when auto is true initial
      if (prop === 'width' || prop === 'height' || prop === 'top' || prop === 'right' || prop === 'bottom' || prop === 'left') {
        return 'auto';
      }
      if (prop === 'transform' && hc === 'none') return 'none';
      return hc;
    }
  }
  return INITIAL_PROP_VALUES[prop] || 'initial';
}

function compressBandsForFin(fin, bands, hostDefaults, reportData) {
  const allTargets = new Set();
  for (let b = 0; b < bands.length; b++) {
    for (const tKey of fin.bandMaps[b].keys()) allTargets.add(tKey);
  }

  const outBands = bands.map(() => new Map());

  for (const tKey of allTargets) {
    const b0 = fin.bandMaps[0].get(tKey) || new Map();
    const active = new Map();
    if (b0.size > 0) {
      const copy = new Map();
      for (const [p, e] of b0.entries()) {
        copy.set(p, { value: e.value, important: e.important, isVarShorthand: Boolean(e.isVarShorthand), afterShorthand: Boolean(e.afterShorthand) });
        active.set(p, { value: e.value, important: e.important });
      }
      outBands[0].set(tKey, copy);
    }

    for (let b = 1; b < bands.length; b++) {
      const cur = fin.bandMaps[b].get(tKey) || new Map();
      const diff = new Map();

      // Properties present in cur that differ from active
      for (const [p, e] of cur.entries()) {
        const prev = active.get(p);
        if (!prev || prev.value !== e.value || prev.important !== e.important) {
          diff.set(p, { value: e.value, important: e.important, isVarShorthand: Boolean(e.isVarShorthand), afterShorthand: Boolean(e.afterShorthand) });
          active.set(p, { value: e.value, important: e.important });
        }
      }

      // Properties present in active that are ABSENT in cur -> synthesize concrete reset!
      for (const [p, prev] of Array.from(active.entries())) {
        if (!cur.has(p)) {
          const resetVal = getConcreteResetValue(fin, p, hostDefaults);
          if (resetVal !== prev.value || prev.important) {
            diff.set(p, { value: resetVal, important: false, isVarShorthand: false, afterShorthand: false });
            active.set(p, { value: resetVal, important: false });
            reportData.synthesizedResets++;
          }
        }
      }

      if (diff.size > 0) {
        outBands[b].set(tKey, diff);
      }
    }
  }

  fin.compressedBands = outBands;

  // Strip internal prio metadata from verbatimMaps
  const compVerb = new Map();
  for (const [mKey, tMap] of fin.verbatimMaps.entries()) {
    const outT = new Map();
    for (const [tKey, pMap] of tMap.entries()) {
      const outP = new Map();
      for (const [p, e] of pMap.entries()) {
        outP.set(p, { value: e.value, important: e.important, isVarShorthand: Boolean(e.isVarShorthand), afterShorthand: Boolean(e.afterShorthand) });
      }
      if (outP.size > 0) outT.set(tKey, outP);
    }
    if (outT.size > 0) compVerb.set(mKey, outT);
  }
  fin.compressedVerbatim = compVerb;
}

function resolveAllElements(cascadeData, bands, hostDefaults, svgBoxes, keyframes, propertyRules, reportData) {
  const htmlFin = finalizeRecord(cascadeData.htmlRec, bands);
  const bodyFin = finalizeRecord(cascadeData.bodyRec, bands);
  const rootFin = mergeHtmlAndBodyToRoot(htmlFin, bodyFin, bands, cascadeData.rootSentinel);

  // If host reset sets html { line-height: 1.5 } (differing from UA normal) and source
  // did not declare line-height on html/body, seed line-height: normal on root once.
  const rootLhDiff = hostDefaults.getRootLineHeightDiff ? hostDefaults.getRootLineHeightDiff() : null;
  if (rootLhDiff) {
    for (let b = 0; b < bands.length; b++) {
      let sm = rootFin.bandMaps[b].get('self');
      if (sm && sm.has('line-height')) continue;
      if (!sm) { sm = new Map(); rootFin.bandMaps[b].set('self', sm); }
      sm.set('line-height', { value: rootLhDiff.uaVal, important: false, prio: [-1, 0, 0, 0, 0, 0, 0], isUaSeed: true });
    }
  }

  const allFins = [];
  const finByEl = new Map();
  finByEl.set(cascadeData.rootSentinel, rootFin);

  for (let i = 0; i < cascadeData.orderedRecords.length; i++) {
    const fin = finalizeRecord(cascadeData.orderedRecords[i], bands);
    allFins.push(fin);
    finByEl.set(fin.el, fin);
  }

  // Prune useless ::before/::after on root and elements
  pruneUselessPseudoElements(rootFin, bands);
  filterOutrankedStatesAndVerbatim(rootFin, bands);

  for (let i = 0; i < allFins.length; i++) {
    const fin = allFins[i];
    seedUaVsHostDeltas(fin, bands, hostDefaults);
    pruneUselessPseudoElements(fin, bands);
    filterOutrankedStatesAndVerbatim(fin, bands);
    finalizeSvgBoxSizing(fin, bands, svgBoxes);
    pruneZeroWidthBorders(fin, bands, hostDefaults);
    elideHostDefaults(fin, bands, hostDefaults);
  }

  // Prune redundant ::selection on non-root elements when identical to root ::selection
  const rootSelB0 = rootFin.bandMaps[0].get('self::selection');
  const rootSelSig = rootSelB0 ? canonicalStringify(Array.from(rootSelB0.entries()).map(([k, v]) => [k, v.value, v.important])) : null;
  if (rootSelSig) {
    for (let i = 0; i < allFins.length; i++) {
      const fin = allFins[i];
      const elSel = fin.bandMaps[0].get('self::selection');
      if (!elSel) continue;
      let allMatch = true;
      for (let b = 0; b < bands.length; b++) {
        const bm = fin.bandMaps[b].get('self::selection');
        if (!bm) { allMatch = false; break; }
        const sig = canonicalStringify(Array.from(bm.entries()).map(([k, v]) => [k, v.value, v.important]));
        if (sig !== rootSelSig) { allMatch = false; break; }
      }
      if (allMatch) {
        for (let b = 0; b < bands.length; b++) fin.bandMaps[b].delete('self::selection');
      }
    }
  }

  // Prune and hoist custom properties
  pruneAndHoistCustomProps(rootFin, allFins, bands, keyframes, propertyRules);

  // Desktop-first band compression
  compressBandsForFin(rootFin, bands, hostDefaults, reportData);
  let hiddenEveryBandCount = 0;
  for (let i = 0; i < allFins.length; i++) {
    const fin = allFins[i];
    compressBandsForFin(fin, bands, hostDefaults, reportData);
    // Count elements with display:none in every band and no revealing state/ctx
    let hiddenAll = true;
    for (let b = 0; b < bands.length; b++) {
      const sm = fin.bandMaps[b].get('self');
      const d = sm ? sm.get('display') : null;
      if (!d || d.value !== 'none') { hiddenAll = false; break; }
    }
    if (hiddenAll) {
      let hasStateReveal = false;
      for (let b = 0; b < bands.length; b++) {
        for (const [tk, pm] of fin.bandMaps[b].entries()) {
          if (tk !== 'self' && pm.has('display') && pm.get('display').value !== 'none') {
            hasStateReveal = true; break;
          }
        }
        if (hasStateReveal) break;
      }
      if (!hasStateReveal) hiddenEveryBandCount++;
    }
  }

  reportData.hiddenElements = hiddenEveryBandCount;

  return { rootFin, allFins, finByEl };
}

// ===== synthesize.js =====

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
    for (const tMap of fin.compressedVerbatim.values()) {
      for (const pMap of tMap.values()) {
        for (const [p, e] of pMap.entries()) {
          if (p === 'animation-name' || p === 'animation') scanValForKf(e.value);
        }
      }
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
    for (const tMap of fin.compressedVerbatim.values()) {
      for (const pMap of tMap.values()) {
        for (const [p, e] of pMap.entries()) {
          if (p === 'animation-name' || p === 'animation') {
            e.value = rewriteVal(e.value);
          }
        }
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
    for (const tMap of fin.compressedVerbatim.values()) {
      for (const pMap of tMap.values()) {
        for (const [p, e] of pMap.entries()) {
          if (p === 'font-family' || p === 'font' || p.startsWith('--')) {
            addFamiliesFromVal(e.value);
          }
        }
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
  return fin.compressedVerbatim.size > 0;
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
      for (const [mKey, tMap] of fin.compressedVerbatim.entries()) {
        const pm = tMap.get(tKey);
        if (pm && pm.size > 0) declSigParts.push('v:' + mKey + ':' + canonicalStringify(serializePropMap(pm)));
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
        v: null,
        m: hasMarkers ? Array.from(markers).sort() : null
      };

      if (fin.compressedVerbatim.size > 0) {
        const vObj = {};
        const mKeys = Array.from(fin.compressedVerbatim.keys()).sort();
        for (let k = 0; k < mKeys.length; k++) {
          const mk = mKeys[k];
          const ser = serializeTargetMap(fin.compressedVerbatim.get(mk), resolveCtxKey);
          if (ser) vObj[mk] = ser;
        }
        if (Object.keys(vObj).length > 0) sigObj.v = vObj;
      }

      const sigStr = canonicalStringify(sigObj);
      let cls = sigToClass.get(sigStr);
      if (!cls) {
        const semantic = pickSemanticName(fin.el);
        const h = hashBase36(sigStr, 5);
        let candidate = prefix + semantic + '-' + h;
        let suffix = 2;
        while (usedNames.has(candidate) && usedNames.get(candidate) !== sigStr) {
          candidate = prefix + semantic + '-' + h + '-' + (suffix++);
        }
        cls = candidate;
        sigToClass.set(sigStr, cls);
        usedNames.set(cls, sigStr);
        classRegistry.set(cls, {
          className: cls,
          fin,
          signature: sigStr,
          firstOrder: fin.docOrder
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
    if (fin.compressedVerbatim.size > 0) onlyPresentationAttrs = false;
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
      v: fin.compressedVerbatim.size > 0 ? Array.from(fin.compressedVerbatim.keys()).sort() : null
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

// ===== emit-css.js =====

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

function formatDeclList(rawMap) {
  const pMap = new Map(rawMap);
  if (!pMap.has('padding')) compactFourSides(pMap, 'padding-', '', 'padding');
  if (!pMap.has('margin')) compactFourSides(pMap, 'margin-', '', 'margin');
  if (!pMap.has('border-radius')) compactBorderRadius(pMap);
  if (!pMap.has('gap')) compactPair(pMap, 'row-gap', 'column-gap', 'gap');
  if (!pMap.has('overflow')) compactPair(pMap, 'overflow-x', 'overflow-y', 'overflow');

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
    parts.push(prop + ':' + entry.value + (entry.important ? '!important' : ''));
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
    const ancClass = elToClass.get(meta.ancEl);
    if (!ancClass) return null;
    const combStr = meta.comb === ' ' ? ' ' : (' ' + meta.comb + ' ');
    return '.' + ancClass + meta.ancDyn + combStr + '.' + className + (meta.subjectSuffix || '');
  }
  return null;
}

function emitTargetRulesForContext(className, tMap, fin, elToClass, seenSet, outRules) {
  if (!tMap || tMap.size === 0) return;
  // Order: self first, then self:state / self::pe, then ctx rules (alphabetical within each group)
  const keys = Array.from(tMap.keys());
  keys.sort((a, b) => {
    const ra = a === 'self' ? 0 : (a.startsWith('self') ? 1 : 2);
    const rb = b === 'self' ? 0 : (b.startsWith('self') ? 1 : 2);
    if (ra !== rb) return ra - rb;
    return a < b ? -1 : (a > b ? 1 : 0);
  });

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

  // 1. Root class first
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

  // Compute deterministic final root class name from whole dialect CSS
  const rawDialect = dialectLines.join('\n');
  const rootHash = hashBase36(rawDialect || 'empty', 5);
  const finalRootClass = prefix + 'page-' + rootHash;

  const finalDialectCss = rawDialect.split(synth.tempRootClass).join(finalRootClass);

  // Build leftover CSS:
  // 1. @import for Google Fonts
  // 2. @font-face (used families)
  // 3. @property
  // 4. Verbatim @media rules
  const leftoverLines = [];
  for (let i = 0; i < fontImports.length; i++) {
    leftoverLines.push('@import url("' + fontImports[i].replace(/"/g, '\\"') + '");');
  }
  for (let i = 0; i < usedFontFaces.length; i++) {
    leftoverLines.push(usedFontFaces[i]);
  }
  for (let i = 0; i < propertyRules.length; i++) {
    leftoverLines.push(propertyRules[i].cssText);
  }

  // Group verbatim rules by mediaKey while preserving order
  const verbatimByMedia = new Map();
  function collectVerbatimFor(className, fin) {
    if (!fin.compressedVerbatim || fin.compressedVerbatim.size === 0) return;
    for (const [mKey, tMap] of fin.compressedVerbatim.entries()) {
      let bucket = verbatimByMedia.get(mKey);
      if (!bucket) {
        bucket = { seen: new Set(), rules: [] };
        verbatimByMedia.set(mKey, bucket);
      }
      emitTargetRulesForContext(className, tMap, fin, synth.elToClass, bucket.seen, bucket.rules);
    }
  }

  collectVerbatimFor(synth.tempRootClass, rootFin);
  for (let i = 0; i < synth.orderedClasses.length; i++) {
    const entry = synth.orderedClasses[i];
    collectVerbatimFor(entry.className, entry.fin);
  }
  for (let i = 0; i < synth.svgDescClasses.length; i++) {
    const item = synth.svgDescClasses[i];
    collectVerbatimFor(item.svgClass + ' .' + item.className, item.fin);
  }

  const verbatimReport = [];
  for (const [mKey, bucket] of verbatimByMedia.entries()) {
    if (bucket.rules.length === 0) continue;
    const mInfo = mediaEvalMap.get(mKey);
    const stack = mInfo && mInfo.rawStack ? mInfo.rawStack : [mKey];
    let wrapped = bucket.rules.join('');
    for (let s = stack.length - 1; s >= 0; s--) {
      wrapped = '@media ' + stack[s] + '{' + wrapped + '}';
    }
    leftoverLines.push(wrapped);
    verbatimReport.push({ media: stack.join(' && '), rules: bucket.rules.length });
  }

  const finalLeftoverCss = leftoverLines.join('\n').split(synth.tempRootClass).join(finalRootClass);

  // Update report metrics
  reportData.breakpoints.verbatim = verbatimReport;
  reportData.output.classes = synth.orderedClasses.length + (rootFin.compressedBands.some(m => m.size > 0) || rootFin.compressedVerbatim.size > 0 ? 1 : 0);
  reportData.output.rules = seenByBand.reduce((acc, s) => acc + s.size, 0);

  return {
    rootClass: finalRootClass,
    css: finalDialectCss,
    leftoverCss: finalLeftoverCss
  };
}

// ===== emit-html.js =====

// OHC Compiler - Safe Dialect & Preview HTML Serialization (Step 12)

const VOID_HTML_TAGS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input',
  'link', 'meta', 'param', 'source', 'track', 'wbr'
]);

const ALLOWED_HTML_ATTRS = new Set([
  'id', 'role', 'href', 'src', 'srcset', 'sizes', 'alt', 'title',
  'target', 'rel', 'width', 'height', 'loading', 'decoding', 'fetchpriority',
  'crossorigin', 'referrerpolicy', 'lang', 'dir', 'tabindex', 'hidden', 'open',
  'colspan', 'rowspan', 'scope', 'headers', 'datetime', 'cite', 'download',
  'controls', 'autoplay', 'loop', 'muted', 'playsinline', 'poster', 'preload',
  'allow', 'allowfullscreen', 'frameborder', 'sandbox',
  // Form attributes
  'type', 'name', 'value', 'placeholder', 'required', 'disabled', 'readonly',
  'checked', 'selected', 'multiple', 'min', 'max', 'step', 'minlength',
  'maxlength', 'pattern', 'autocomplete', 'autofocus', 'for', 'action',
  'method', 'enctype', 'novalidate', 'rows', 'cols', 'wrap', 'accept',
  'capture', 'list', 'form', 'inputmode', 'spellcheck', 'contenteditable',
  'start', 'reversed', 'label', 'media', 'sizes'
]);

const URL_ATTRS = new Set(['href', 'src', 'action', 'formaction', 'poster', 'xlink:href']);

function escapeHtmlText(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeHtmlAttr(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function isUnsafeUrl(val) {
  if (!val) return false;
  const compact = String(val).replace(/[\x00-\x20]+/g, '').toLowerCase();
  return (
    compact.startsWith('javascript:') ||
    compact.startsWith('vbscript:') ||
    compact.startsWith('data:text/html')
  );
}

function isAllowedHtmlAttr(nameLower) {
  if (nameLower === 'class' || nameLower === 'style' || nameLower === 'srcdoc') return false;
  if (nameLower.startsWith('on')) return false;
  if (nameLower.startsWith('data-') || nameLower.startsWith('aria-')) return true;
  return ALLOWED_HTML_ATTRS.has(nameLower);
}

function serializeSvgNode(el, finByEl, elToClass, isSvgRoot, forPreview) {
  const tagName = el.tagName; // preserve SVG case (linearGradient, clipPath, etc.)
  const attrs = [];
  const fin = finByEl.get(el);
  const presAttrs = (!isSvgRoot && fin && fin.svgPresentationAttrs) ? fin.svgPresentationAttrs : null;
  const descCls = (!isSvgRoot && elToClass.has(el)) ? elToClass.get(el) : null;
  const rootCls = (isSvgRoot && !forPreview && elToClass.has(el)) ? elToClass.get(el) : null;

  const emittedAttrNames = new Set();

  if (rootCls) {
    attrs.push('class="' + escapeHtmlAttr(rootCls) + '"');
    emittedAttrNames.add('class');
  } else if (descCls) {
    attrs.push('class="' + escapeHtmlAttr(descCls) + '"');
    emittedAttrNames.add('class');
  }

  for (let i = 0; i < el.attributes.length; i++) {
    const attr = el.attributes[i];
    const name = attr.name;
    const lower = name.toLowerCase();
    if (lower === 'style' || lower === 'class' || lower.startsWith('on')) continue;
    if (isSvgRoot && forPreview && (lower === 'width' || lower === 'height')) continue;
    if (presAttrs && presAttrs.has(lower)) continue; // will emit resolved presentation attr below
    let val = attr.value;
    if (URL_ATTRS.has(lower) && isUnsafeUrl(val)) val = '#';
    attrs.push(name + '="' + escapeHtmlAttr(val) + '"');
    emittedAttrNames.add(lower);
  }

  if (presAttrs) {
    const keys = Array.from(presAttrs.keys()).sort();
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      if (emittedAttrNames.has(k)) continue;
      attrs.push(k + '="' + escapeHtmlAttr(presAttrs.get(k).value) + '"');
    }
  }

  let out = '<' + tagName + (attrs.length ? ' ' + attrs.join(' ') : '') + '>';
  for (let i = 0; i < el.childNodes.length; i++) {
    const child = el.childNodes[i];
    if (child.nodeType === 3) {
      out += escapeHtmlText(child.nodeValue);
    } else if (child.nodeType === 1) {
      const cTag = (child.tagName || '').toLowerCase();
      if (SKIP_TAGS.has(cTag)) continue;
      out += serializeSvgNode(child, finByEl, elToClass, false, forPreview);
    }
  }
  out += '</' + tagName + '>';
  return out;
}

function emitBodyHtml(rootClass, finByEl, elToClass, options, reportData, forPreview) {
  const body = document.body;
  if (!body) return '<div class="' + escapeHtmlAttr(rootClass) + '"></div>';

  const keepAuthored = Boolean(options && options.keepAuthoredClasses);
  const imageSet = new Set();

  function walkNode(node) {
    if (node.nodeType === 3) {
      return escapeHtmlText(node.nodeValue);
    }
    if (node.nodeType !== 1) {
      return '';
    }
    const tagLower = (node.tagName || '').toLowerCase();
    if (SKIP_TAGS.has(tagLower)) return '';
    if (node.hasAttribute && (node.hasAttribute('data-ohc-host') || node.hasAttribute('data-ohc-harness'))) return '';

    if (tagLower === 'svg') {
      const svgCls = elToClass.get(node) || '';
      if (forPreview) {
        const innerSvg = serializeSvgNode(node, finByEl, elToClass, true, true);
        const wrapCls = svgCls ? (svgCls + ' ohc-svg') : 'ohc-svg';
        return '<div class="' + escapeHtmlAttr(wrapCls) + '">' + innerSvg + '</div>';
      }
      return serializeSvgNode(node, finByEl, elToClass, true, false);
    }

    const attrs = [];
    const genCls = elToClass.get(node) || '';
    const classes = [];
    if (genCls) classes.push(genCls);
    if (keepAuthored) {
      const rawCls = (node.getAttribute('class') || '').trim().split(/\s+/).filter(Boolean);
      for (let i = 0; i < rawCls.length; i++) {
        if (!isUtilityOrStateClass(rawCls[i]) && !classes.includes(rawCls[i])) {
          classes.push(rawCls[i]);
        }
      }
    }
    if (classes.length > 0) {
      attrs.push('class="' + escapeHtmlAttr(classes.join(' ')) + '"');
    }

    for (let i = 0; i < node.attributes.length; i++) {
      const attr = node.attributes[i];
      const lower = attr.name.toLowerCase();
      if (!isAllowedHtmlAttr(lower)) continue;
      let val = attr.value;
      if (URL_ATTRS.has(lower) && isUnsafeUrl(val)) {
        val = '#';
      }
      if (!forPreview && (lower === 'src' && tagLower === 'img') && val && !val.startsWith('data:')) {
        imageSet.add(val);
      }
      if (val === '' && (lower === 'disabled' || lower === 'checked' || lower === 'required' || lower === 'readonly' || lower === 'selected' || lower === 'multiple' || lower === 'hidden' || lower === 'open' || lower === 'controls' || lower === 'autoplay' || lower === 'loop' || lower === 'muted' || lower === 'playsinline' || lower === 'novalidate' || lower === 'autofocus')) {
        attrs.push(lower);
      } else {
        attrs.push(lower + '="' + escapeHtmlAttr(val) + '"');
      }
    }

    if (VOID_HTML_TAGS.has(tagLower)) {
      return '<' + tagLower + (attrs.length ? ' ' + attrs.join(' ') : '') + '>';
    }

    let inner = '';
    for (let i = 0; i < node.childNodes.length; i++) {
      inner += walkNode(node.childNodes[i]);
    }
    return '<' + tagLower + (attrs.length ? ' ' + attrs.join(' ') : '') + '>' + inner + '</' + tagLower + '>';
  }

  let bodyInner = '';
  for (let i = 0; i < body.childNodes.length; i++) {
    bodyInner += walkNode(body.childNodes[i]);
  }

  if (!forPreview && reportData) {
    reportData.externalAssets.images = Array.from(imageSet);
  }

  return '<div class="' + escapeHtmlAttr(rootClass) + '">' + bodyInner + '</div>';
}

// ===== index.js =====

// OHC Compiler - Top-Level Entrypoint (window.OHCCompiler)

const VERSION = '0.1.0';

function captureSvgBoxes() {
  const boxes = new Map();
  const svgs = document.querySelectorAll('body svg');
  for (let i = 0; i < svgs.length; i++) {
    const svg = svgs[i];
    // Skip nested SVGs inside another SVG
    if (svg.parentElement && svg.parentElement.closest('svg')) continue;
    const rect = svg.getBoundingClientRect();
    const cs = window.getComputedStyle(svg);
    boxes.set(svg, {
      width: rect.width,
      height: rect.height,
      display: cs.display || ''
    });
  }
  return boxes;
}

async function compile(userOptions) {
  const options = Object.assign({
    prefix: 'ohc-',
    breakpoints: DEFAULT_BREAKPOINTS.slice(),
    strictBreakpoints: false,
    keepAuthoredClasses: false,
    scriptsRan: false,
    hostResetCss: '',
    setViewportWidth: null,
    fetchStylesheet: null
  }, userOptions || {});

  const t0 = performance.now();
  const timings = {};

  const reportData = {
    input: {
      bytes: document.documentElement ? document.documentElement.outerHTML.length : 0,
      elements: 0,
      rules: 0,
      stylesheets: 0
    },
    output: {
      htmlBytes: 0,
      cssBytes: 0,
      leftoverBytes: 0,
      classes: 0,
      rules: 0
    },
    breakpoints: {
      exact: [],
      snapped: [],
      verbatim: []
    },
    scripts: {
      removed: options.scriptsRemoved || 0,
      kept: options.scriptsKept || 0,
      dependsOnScripts: Boolean(options.dependsOnScripts),
      revealFixups: 0
    },
    synthesizedResets: 0,
    hiddenElements: 0,
    unreadableStylesheets: [],
    externalAssets: {
      images: [],
      fonts: []
    },
    warnings: [],
    timings
  };

  // Capture SVG rendered dimensions at widest viewport before probing narrower viewports
  if (typeof options.setViewportWidth === 'function') {
    await options.setViewportWidth(1440);
  }
  const svgBoxes = captureSvgBoxes();

  // Step 1: Collect rules
  const tCollect = performance.now();
  const collected = await collectAllRules(options, reportData);
  timings.collectMs = Math.round(performance.now() - tCollect);

  // Build bands & evaluate all unique media stacks
  const tMedia = performance.now();
  const bands = buildBands(options.breakpoints, options.strictBreakpoints);
  const uniqueStacks = new Map();
  uniqueStacks.set('', []);
  for (let i = 0; i < collected.styleRules.length; i++) {
    const r = collected.styleRules[i];
    if (!uniqueStacks.has(r.mediaKey)) {
      uniqueStacks.set(r.mediaKey, r.mediaStack);
    }
  }
  const mediaEvalMap = await evaluateMediaStacks(uniqueStacks, bands, options.setViewportWidth, options.strictBreakpoints);
  // Restore viewport to 1440 after probing
  if (typeof options.setViewportWidth === 'function') {
    await options.setViewportWidth(1440);
  }
  for (const [mKey, info] of mediaEvalMap.entries()) {
    if (!mKey) continue;
    if (info.kind === 'band-exact') {
      if (info.isExactEdge) {
        reportData.breakpoints.exact.push({ media: mKey, bands: info.bands });
      } else {
        reportData.breakpoints.snapped.push({ media: mKey, bands: info.bands });
      }
    }
  }
  timings.mediaMs = Math.round(performance.now() - tMedia);

  // Step 2 & 3a: Enumerate body elements, match selectors, resolve cascade winners, reveal fixup
  const tMatch = performance.now();
  const bodyInfo = enumerateBodyElements();
  reportData.input.elements = bodyInfo.elements.length;
  const cascadeData = matchAndCollectCascade(
    collected.styleRules,
    mediaEvalMap,
    bands,
    bodyInfo,
    options,
    reportData
  );
  timings.matchMs = Math.round(performance.now() - tMatch);

  // Step 3b-7: Host defaults, elision, custom props, SVG boxes, band compression
  const tResolve = performance.now();
  const hostDefaults = createHostDefaultInspector(options.hostResetCss || '');
  let resolved;
  try {
    resolved = resolveAllElements(
      cascadeData,
      bands,
      hostDefaults,
      svgBoxes,
      collected.keyframes,
      collected.propertyRules,
      reportData
    );
  } finally {
    hostDefaults.destroy();
  }
  timings.resolveMs = Math.round(performance.now() - tResolve);

  // Step 8-11: Keyframes rename, font-face filter, class synthesis & ctx coupling
  const tSynth = performance.now();
  const usedKeyframes = rewriteKeyframesInDeclarations(
    resolved.rootFin,
    resolved.allFins,
    collected.keyframes,
    options.prefix
  );
  const usedFontFaces = collectUsedFontFaces(
    resolved.rootFin,
    resolved.allFins,
    collected.fontFaces
  );
  const synth = synthesizeClasses(
    resolved.rootFin,
    resolved.allFins,
    resolved.finByEl,
    cascadeData.rootSentinel,
    options
  );
  timings.synthesizeMs = Math.round(performance.now() - tSynth);

  // Step 12 & 14: Emit CSS and HTML (both dialect and preview variants)
  const tEmit = performance.now();
  const emittedCss = emitAllCss(
    resolved.rootFin,
    synth,
    bands,
    mediaEvalMap,
    usedKeyframes,
    usedFontFaces,
    collected.propertyRules,
    collected.fontImports,
    options,
    reportData
  );
  const dialectHtml = emitBodyHtml(
    emittedCss.rootClass,
    resolved.finByEl,
    synth.elToClass,
    options,
    reportData,
    false
  );
  const previewHtml = emitBodyHtml(
    emittedCss.rootClass,
    resolved.finByEl,
    synth.elToClass,
    options,
    null,
    true
  );
  timings.emitMs = Math.round(performance.now() - tEmit);
  timings.totalMs = Math.round(performance.now() - t0);

  reportData.output.htmlBytes = new TextEncoder().encode(dialectHtml).length;
  reportData.output.cssBytes = new TextEncoder().encode(emittedCss.css).length;
  reportData.output.leftoverBytes = new TextEncoder().encode(emittedCss.leftoverCss).length;

  return {
    html: dialectHtml,
    previewHtml,
    css: emittedCss.css,
    leftoverCss: emittedCss.leftoverCss,
    rootClass: emittedCss.rootClass,
    report: reportData
  };
}

global.OHCCompiler = {
  version: VERSION,
  compile
};

})(typeof window !== "undefined" ? window : globalThis);
