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
