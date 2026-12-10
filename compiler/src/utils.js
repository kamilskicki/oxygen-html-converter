// OHC Compiler - Utilities, Safe DOM Accessors (M3), URL Helpers (H1/L4), Hashing, Property Metadata

const SAFE_DOM = (function () {
  const docProto = typeof Document !== 'undefined' ? Document.prototype : null;
  const htmlDocProto = typeof HTMLDocument !== 'undefined' ? HTMLDocument.prototype : null;
  const nodeProto = typeof Node !== 'undefined' ? Node.prototype : null;
  const elProto = typeof Element !== 'undefined' ? Element.prototype : null;
  const htmlElProto = typeof HTMLElement !== 'undefined' ? HTMLElement.prototype : null;
  const svgElProto = typeof SVGElement !== 'undefined' ? SVGElement.prototype : null;

  function findGetter(protos, prop) {
    for (let i = 0; i < protos.length; i++) {
      const p = protos[i];
      if (!p) continue;
      const desc = Object.getOwnPropertyDescriptor(p, prop);
      if (desc && typeof desc.get === 'function') return desc.get;
    }
    return null;
  }

  const getBody = findGetter([docProto, htmlDocProto], 'body');
  const getHead = findGetter([docProto, htmlDocProto], 'head');
  const getDocEl = findGetter([docProto, htmlDocProto], 'documentElement');
  const getStyleSheets = findGetter([docProto, htmlDocProto], 'styleSheets');
  const getDefaultView = findGetter([docProto, htmlDocProto], 'defaultView');
  const getBaseURI = findGetter([nodeProto, docProto], 'baseURI');
  const getChildNodes = findGetter([nodeProto], 'childNodes');
  const getParentNode = findGetter([nodeProto], 'parentNode');
  const getParentElement = findGetter([nodeProto], 'parentElement');
  const getNodeType = findGetter([nodeProto], 'nodeType');
  const getNodeValue = findGetter([nodeProto], 'nodeValue');
  const getTextContent = findGetter([nodeProto], 'textContent');
  const getTagName = findGetter([elProto], 'tagName');
  const getAttributes = findGetter([elProto], 'attributes');
  const getChildren = findGetter([elProto], 'children');
  const getOuterHTML = findGetter([elProto], 'outerHTML');
  const getPrevElSib = findGetter([elProto], 'previousElementSibling');
  const getShadowRoot = findGetter([elProto], 'shadowRoot');
  const getHtmlStyle = findGetter([htmlElProto, svgElProto, elProto], 'style');
  const getSvgStyle = findGetter([svgElProto, htmlElProto, elProto], 'style');

  const docCreateElement = docProto && docProto.createElement;
  const docCreateElementNS = docProto && docProto.createElementNS;
  const docCreateTextNode = docProto && docProto.createTextNode;
  const docCreateFragment = docProto && docProto.createDocumentFragment;
  const docQSA = docProto && docProto.querySelectorAll;
  const docQS = docProto && docProto.querySelector;
  const docGetById = docProto && docProto.getElementById;
  const elQSA = elProto && elProto.querySelectorAll;
  const elQS = elProto && elProto.querySelector;
  const elGetAttr = elProto && elProto.getAttribute;
  const elHasAttr = elProto && elProto.hasAttribute;
  const elSetAttr = elProto && elProto.setAttribute;
  const elRemoveAttr = elProto && elProto.removeAttribute;
  const elMatches = elProto && elProto.matches;
  const elClosest = elProto && elProto.closest;
  const elGetRect = elProto && elProto.getBoundingClientRect;
  const nodeAppendChild = nodeProto && nodeProto.appendChild;
  const nodeRemoveChild = nodeProto && nodeProto.removeChild;
  const winGetComputedStyle = typeof window !== 'undefined' && typeof window.getComputedStyle === 'function'
    ? window.getComputedStyle.bind(window)
    : null;

  return {
    body(doc) {
      const d = doc || document;
      return getBody ? getBody.call(d) : d.body;
    },
    head(doc) {
      const d = doc || document;
      return getHead ? getHead.call(d) : d.head;
    },
    docEl(doc) {
      const d = doc || document;
      return getDocEl ? getDocEl.call(d) : d.documentElement;
    },
    styleSheets(doc) {
      const d = doc || document;
      return getStyleSheets ? getStyleSheets.call(d) : d.styleSheets;
    },
    defaultView(doc) {
      const d = doc || document;
      return getDefaultView ? getDefaultView.call(d) : d.defaultView;
    },
    baseURI(doc) {
      const d = doc || document;
      return getBaseURI ? getBaseURI.call(d) : d.baseURI;
    },
    createElement(doc, tag) {
      const d = doc || document;
      return docCreateElement ? docCreateElement.call(d, tag) : d.createElement(tag);
    },
    createElementNS(doc, ns, tag) {
      const d = doc || document;
      return docCreateElementNS ? docCreateElementNS.call(d, ns, tag) : d.createElementNS(ns, tag);
    },
    createTextNode(doc, text) {
      const d = doc || document;
      return docCreateTextNode ? docCreateTextNode.call(d, text) : d.createTextNode(text);
    },
    createDocumentFragment(doc) {
      const d = doc || document;
      return docCreateFragment ? docCreateFragment.call(d) : d.createDocumentFragment();
    },
    docQSA(doc, sel) {
      const d = doc || document;
      return docQSA ? docQSA.call(d, sel) : d.querySelectorAll(sel);
    },
    docQS(doc, sel) {
      const d = doc || document;
      return docQS ? docQS.call(d, sel) : d.querySelector(sel);
    },
    docGetById(doc, id) {
      const d = doc || document;
      return docGetById ? docGetById.call(d, id) : d.getElementById(id);
    },
    elQSA(el, sel) {
      return elQSA ? elQSA.call(el, sel) : el.querySelectorAll(sel);
    },
    elQS(el, sel) {
      return elQS ? elQS.call(el, sel) : el.querySelector(sel);
    },
    getAttr(el, name) {
      if (!el) return null;
      return elGetAttr ? elGetAttr.call(el, name) : (el.getAttribute ? el.getAttribute(name) : null);
    },
    hasAttr(el, name) {
      if (!el) return false;
      return elHasAttr ? elHasAttr.call(el, name) : Boolean(el.hasAttribute && el.hasAttribute(name));
    },
    setAttr(el, name, val) {
      if (!el) return;
      if (elSetAttr) elSetAttr.call(el, name, val);
      else if (el.setAttribute) el.setAttribute(name, val);
    },
    removeAttr(el, name) {
      if (!el) return;
      if (elRemoveAttr) elRemoveAttr.call(el, name);
      else if (el.removeAttribute) el.removeAttribute(name);
    },
    matches(el, sel) {
      if (!el) return false;
      return elMatches ? elMatches.call(el, sel) : Boolean(el.matches && el.matches(sel));
    },
    closest(el, sel) {
      if (!el) return null;
      return elClosest ? elClosest.call(el, sel) : (el.closest ? el.closest(sel) : null);
    },
    rect(el) {
      return elGetRect ? elGetRect.call(el) : el.getBoundingClientRect();
    },
    tagName(el) {
      if (!el) return '';
      try {
        return getTagName ? getTagName.call(el) : (el.tagName || '');
      } catch (e) {
        return '';
      }
    },
    attrs(el) {
      if (!el) return [];
      try {
        return getAttributes ? getAttributes.call(el) : (el.attributes || []);
      } catch (e) {
        return [];
      }
    },
    children(el) {
      if (!el) return [];
      try {
        return getChildren ? getChildren.call(el) : (el.children || []);
      } catch (e) {
        return [];
      }
    },
    childNodes(node) {
      if (!node) return [];
      try {
        return getChildNodes ? getChildNodes.call(node) : (node.childNodes || []);
      } catch (e) {
        return [];
      }
    },
    parentNode(node) {
      if (!node) return null;
      try {
        return getParentNode ? getParentNode.call(node) : node.parentNode;
      } catch (e) {
        return null;
      }
    },
    parentEl(node) {
      if (!node) return null;
      try {
        return getParentElement ? getParentElement.call(node) : node.parentElement;
      } catch (e) {
        return null;
      }
    },
    prevElSib(el) {
      if (!el) return null;
      try {
        return getPrevElSib ? getPrevElSib.call(el) : el.previousElementSibling;
      } catch (e) {
        return null;
      }
    },
    nodeType(node) {
      if (!node) return 0;
      try {
        return getNodeType ? getNodeType.call(node) : node.nodeType;
      } catch (e) {
        return 0;
      }
    },
    nodeValue(node) {
      if (!node) return '';
      try {
        return getNodeValue ? getNodeValue.call(node) : node.nodeValue;
      } catch (e) {
        return '';
      }
    },
    textContent(node) {
      if (!node) return '';
      try {
        return getTextContent ? getTextContent.call(node) : node.textContent;
      } catch (e) {
        return '';
      }
    },
    outerHTML(el) {
      if (!el) return '';
      try {
        return getOuterHTML ? getOuterHTML.call(el) : (el.outerHTML || '');
      } catch (e) {
        return '';
      }
    },
    shadowRoot(el) {
      if (!el) return null;
      try {
        return getShadowRoot ? getShadowRoot.call(el) : el.shadowRoot;
      } catch (e) {
        return null;
      }
    },
    style(el) {
      if (!el) return null;
      try {
        if (typeof SVGElement !== 'undefined' && el instanceof SVGElement && getSvgStyle) {
          return getSvgStyle.call(el);
        }
        return getHtmlStyle ? getHtmlStyle.call(el) : el.style;
      } catch (e) {
        return el.style || null;
      }
    },
    appendChild(parent, child) {
      return nodeAppendChild ? nodeAppendChild.call(parent, child) : parent.appendChild(child);
    },
    removeChild(parent, child) {
      return nodeRemoveChild ? nodeRemoveChild.call(parent, child) : parent.removeChild(child);
    },
    getComputedStyle(win, el, pseudo) {
      if (win && win !== window && typeof win.getComputedStyle === 'function') {
        return win.getComputedStyle(el, pseudo || null);
      }
      if (winGetComputedStyle) return winGetComputedStyle(el, pseudo || null);
      return window.getComputedStyle(el, pseudo || null);
    }
  };
})();

const PLACEHOLDER_BASE_URL = 'https://ohc-placeholder.invalid/';
const ALLOWED_FONT_IMPORT_HOSTS = [
  'fonts.googleapis.com',
  'fonts.bunny.net',
  'use.typekit.net',
  'rsms.me/inter'
];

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
  'column-gap': 'normal',
  'list-style-image': 'none',
  'list-style-position': 'outside',
  'list-style-type': 'disc',
  'direction': 'ltr',
  'unicode-bidi': 'normal',
  'writing-mode': 'horizontal-tb',
  'font-style': 'normal',
  'font-stretch': '100%'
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

function trimChar(str, ch) {
  let start = 0;
  let end = str.length;
  while (start < end && str[start] === ch) start++;
  while (end > start && str[end - 1] === ch) end--;
  return start === 0 && end === str.length ? str : str.slice(start, end);
}

function trimEndChar(str, ch) {
  let end = str.length;
  while (end > 0 && str[end - 1] === ch) end--;
  return end === str.length ? str : str.slice(0, end);
}

function matchCssRemAt(str, start) {
  const len = str.length;
  let p = start;
  if (p < len && (str[p] === '+' || str[p] === '-')) p++;
  const digitStart = p;
  while (p < len && str.charCodeAt(p) >= 48 && str.charCodeAt(p) <= 57) p++;
  const hasInt = p > digitStart;
  if (p < len && str[p] === '.') {
    p++;
    const fracStart = p;
    while (p < len && str.charCodeAt(p) >= 48 && str.charCodeAt(p) <= 57) p++;
    if (!hasInt && p === fracStart) return null;
  } else if (!hasInt) {
    return null;
  }
  const numEnd = p;
  if (p + 3 > len || str.slice(p, p + 3).toLowerCase() !== 'rem') return null;
  p += 3;
  if (p < len && /[a-zA-Z0-9_-]/.test(str[p])) return null;
  return { numStr: str.slice(start, numEnd), totalLen: p - start };
}

function scanSvgDataUrls(val, visitor) {
  if (!val || val.length < 23) return;
  // ASCII-only lowercasing keeps string length, so indexes stay valid on the original ("\u0130".toLowerCase() is two chars).
  const lower = val.replace(/[A-Z]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) + 32); });
  if (lower.indexOf('data:image/svg+xml') === -1) return;
  const len = val.length;
  const lastCloseParen = val.lastIndexOf(')');
  if (lastCloseParen === -1) return;

  let i = 0;
  let noMoreDbl = false;
  let noMoreSgl = false;
  let unquotedFailUntil = -1;

  while (i < lastCloseParen) {
    const idx = lower.indexOf('url(', i);
    if (idx === -1 || idx >= lastCloseParen) break;

    let p = idx + 4;
    while (p < len && /\s/.test(val[p])) p++;
    if (p >= lastCloseParen) break;

    const ch = val[p];
    if (ch === '"' || ch === "'") {
      if ((ch === '"' && !noMoreDbl) || (ch === "'" && !noMoreSgl)) {
        if (lower.startsWith('data:image/svg+xml', p + 1)) {
          const qEnd = val.indexOf(ch, p + 1);
          if (qEnd === -1) {
            if (ch === '"') noMoreDbl = true;
            else noMoreSgl = true;
          } else {
            let afterWs = qEnd + 1;
            while (afterWs < len && /\s/.test(val[afterWs])) afterWs++;
            if (afterWs < len && val[afterWs] === ')') {
              const stop = visitor({
                start: idx,
                end: afterWs + 1,
                rawInner: val.slice(p, qEnd + 1),
                unquotedInner: val.slice(p + 1, qEnd)
              });
              if (stop === true) return;
              i = afterWs + 1;
              continue;
            }
          }
        }
      }
      i = idx + 4;
      continue;
    }

    if (p >= unquotedFailUntil && lower.startsWith('data:image/svg+xml', p)) {
      let uEnd = p + 18;
      while (uEnd < len && val[uEnd] !== ')' && !/\s/.test(val[uEnd])) uEnd++;
      let afterWs = uEnd;
      while (afterWs < len && /\s/.test(val[afterWs])) afterWs++;
      if (afterWs < len && val[afterWs] === ')') {
        const inner = val.slice(p, uEnd);
        const stop = visitor({
          start: idx,
          end: afterWs + 1,
          rawInner: inner,
          unquotedInner: inner
        });
        if (stop === true) return;
        i = afterWs + 1;
        continue;
      }
      unquotedFailUntil = Math.max(unquotedFailUntil, uEnd);
    }
    i = idx + 4;
  }
}

function sanitizeSemantic(raw) {
  if (!raw) return '';
  const cleaned = trimChar(
    String(raw).toLowerCase().replace(/[^a-z0-9_-]+/g, '-'),
    '-'
  ).replace(/-{2,}/g, '-');
  if (!cleaned || /^[0-9]/.test(cleaned)) {
    return cleaned ? 'el-' + cleaned : '';
  }
  return trimEndChar(cleaned.slice(0, 28), '-');
}

function isUtilityOrStateClass(cls) {
  if (!cls) return true;
  if (STATE_CLASS_RE.test(cls)) return true;
  if (TW_UTILITY_RE.test(cls)) return true;
  return false;
}

function pickSemanticName(el) {
  if (!el) return 'box';
  const rawClass = SAFE_DOM.getAttr(el, 'class') || '';
  const classList = rawClass.trim().split(/\s+/).filter(Boolean);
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
  const id = SAFE_DOM.getAttr(el, 'id') || '';
  if (id) {
    const s = sanitizeSemantic(id);
    if (s) return s;
  }
  const tag = SAFE_DOM.tagName(el).toLowerCase();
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

function normalizeProtocolRelativeUrl(raw) {
  const s = String(raw || '').trim();
  if (s.startsWith('//') && !s.startsWith('///')) {
    return 'https:' + s;
  }
  return s;
}

function isAllowedFontImportUrl(href) {
  if (!href) return false;
  const norm = normalizeProtocolRelativeUrl(href);
  if (!/^https:\/\//i.test(norm)) return false;
  let u;
  try {
    u = new URL(norm);
  } catch (e) {
    return false;
  }
  if (u.protocol !== 'https:') return false;
  if (u.username || u.password) return false;
  if (u.port && u.port !== '443') return false;
  const host = (u.hostname || '').toLowerCase();
  const path = (u.pathname || '').toLowerCase();
  if (!host || path.indexOf('\\') !== -1 || /(?:^|\/)\.\.(?:\/|$)/.test(path)) return false;
  for (let i = 0; i < ALLOWED_FONT_IMPORT_HOSTS.length; i++) {
    const entry = ALLOWED_FONT_IMPORT_HOSTS[i];
    const slash = entry.indexOf('/');
    if (slash === -1) {
      if (host === entry) return true;
    } else {
      const eHost = entry.slice(0, slash);
      const ePath = entry.slice(slash);
      if (host === eHost && (path === ePath || path.startsWith(ePath + '/'))) return true;
    }
  }
  return false;
}

function isGoogleFontUrl(href) {
  return isAllowedFontImportUrl(href);
}

function classifyAndNormalizeUrl(rawUrl, baseUrl) {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return { url: '', host: null, isExternal: false, isRelative: false };
  if (trimmed.startsWith('#')) return { url: trimmed, host: null, isExternal: false, isRelative: false };
  const compactLower = trimmed.replace(/[\x00-\x20]+/g, '').toLowerCase();
  if (
    compactLower.startsWith('data:') ||
    compactLower.startsWith('mailto:') ||
    compactLower.startsWith('tel:') ||
    compactLower.startsWith('javascript:') ||
    compactLower.startsWith('vbscript:') ||
    compactLower.startsWith('blob:') ||
    compactLower.startsWith('about:')
  ) {
    return { url: trimmed, host: null, isExternal: false, isRelative: false };
  }

  // Protocol-relative -> normalize to https://
  if (trimmed.startsWith('//')) {
    const norm = 'https:' + trimmed;
    try {
      const u = new URL(norm);
      return { url: u.href, host: u.host.toLowerCase(), isExternal: true, isRelative: false };
    } catch (e) {
      return { url: norm, host: null, isExternal: false, isRelative: false };
    }
  }

  // Explicit http(s)://
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const u = new URL(trimmed);
      return { url: trimmed, host: u.host.toLowerCase(), isExternal: true, isRelative: false };
    } catch (e) {
      return { url: trimmed, host: null, isExternal: false, isRelative: false };
    }
  }

  // Any other non-scheme URL is relative
  if (/^[a-z][a-z0-9+.-]*:/i.test(compactLower)) {
    return { url: trimmed, host: null, isExternal: false, isRelative: false };
  }

  // Resolve against explicit --base-url if provided
  if (baseUrl && /^https?:\/\//i.test(baseUrl)) {
    try {
      const resolved = new URL(trimmed, baseUrl);
      return { url: resolved.href, host: resolved.host.toLowerCase(), isExternal: true, isRelative: false };
    } catch (e) {
      // fall through
    }
  }

  // Otherwise resolve against placeholder base: stays relative (will not resolve on site)
  try {
    const resolved = new URL(trimmed, PLACEHOLDER_BASE_URL);
    if (resolved.host === 'ohc-placeholder.invalid') {
      return { url: trimmed, host: null, isExternal: false, isRelative: true };
    }
    return { url: resolved.href, host: resolved.host.toLowerCase(), isExternal: true, isRelative: false };
  } catch (e) {
    return { url: trimmed, host: null, isExternal: false, isRelative: true };
  }
}

function createUrlTracker() {
  return {
    externalHosts: new Set(),
    externalUrls: new Set(),
    relativeUrls: new Set()
  };
}

function trackClassifiedUrl(info, tracker) {
  if (!tracker || !info) return;
  if (info.isExternal && info.url) {
    tracker.externalUrls.add(info.url);
    if (info.host) tracker.externalHosts.add(info.host);
  } else if (info.isRelative && info.url) {
    tracker.relativeUrls.add(info.url);
  }
}

function escapeCssString(str, quote) {
  const q = quote === "'" ? "'" : '"';
  const s = String(str == null ? '' : str);
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    const code = s.charCodeAt(i);
    if (ch === '\\') {
      out += '\\\\';
    } else if (ch === q) {
      out += '\\' + q;
    } else if (code === 0x0a) {
      out += '\\a ';
    } else if (code === 0x0d) {
      out += '\\d ';
    } else if (code === 0x0c) {
      out += '\\c ';
    } else if (code === 0x00) {
      out += '\\fffd ';
    } else if (ch === '<' && s[i + 1] === '/') {
      out += '\\3c ';
    } else {
      out += ch;
    }
  }
  return out;
}

function normalizeAndTrackCssValueUrls(val, baseUrl, tracker) {
  if (!val || typeof val !== 'string') return val;
  if (
    val.indexOf('url(') === -1 &&
    val.indexOf('URL(') === -1 &&
    val.indexOf('src(') === -1 &&
    val.indexOf('image-set(') === -1 &&
    val.indexOf('image(') === -1
  ) {
    return val;
  }

  let out = '';
  let i = 0;
  const len = val.length;
  const fnStack = [];

  while (i < len) {
    const ch = val[i];

    // String token
    if (ch === '"' || ch === "'") {
      const end = skipString(val, i);
      const rawStr = val.slice(i, end);
      const inner = rawStr.slice(1, -1);
      const curFn = fnStack.length > 0 ? fnStack[fnStack.length - 1] : '';
      if (curFn === 'url' || curFn === 'src' || curFn === 'image-set' || curFn === '-webkit-image-set' || curFn === 'image') {
        const info = classifyAndNormalizeUrl(inner, baseUrl);
        trackClassifiedUrl(info, tracker);
        if (info.url && info.url !== inner) {
          out += ch + escapeCssString(info.url, ch) + ch;
        } else {
          out += rawStr;
        }
      } else {
        out += rawStr;
      }
      i = end;
      continue;
    }

    // Function name
    if (/[a-zA-Z_-]/.test(ch)) {
      let j = i;
      while (j < len && /[a-zA-Z0-9_-]/.test(val[j])) j++;
      const ident = val.slice(i, j);
      if (j < len && val[j] === '(') {
        const low = ident.toLowerCase();
        if (low === 'url') {
          // Check for unquoted url(...)
          let k = j + 1;
          while (k < len && /\s/.test(val[k])) k++;
          if (k < len && val[k] !== '"' && val[k] !== "'") {
            let close = k;
            while (close < len && val[close] !== ')') close++;
            const rawInner = val.slice(k, close).trim();
            const info = classifyAndNormalizeUrl(rawInner, baseUrl);
            trackClassifiedUrl(info, tracker);
            const emitted = info.url && info.url !== rawInner ? info.url : rawInner;
            out += ident + '(' + (/[\x00\s"'()\\]/.test(emitted) ? '"' + escapeCssString(emitted, '"') + '"' : emitted) + ')';
            i = close < len ? close + 1 : len;
            continue;
          }
        }
        fnStack.push(low);
        out += ident + '(';
        i = j + 1;
        continue;
      }
      out += ident;
      i = j;
      continue;
    }

    if (ch === '(') {
      fnStack.push('');
      out += ch;
      i++;
      continue;
    }
    if (ch === ')') {
      if (fnStack.length > 0) fnStack.pop();
      out += ch;
      i++;
      continue;
    }
    out += ch;
    i++;
  }

  return out;
}
