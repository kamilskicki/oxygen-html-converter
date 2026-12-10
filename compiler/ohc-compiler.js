/* OHC Compiler - Built from compiler/src/*.js. Do not edit directly. */
(function (global) {
'use strict';

// ===== utils.js =====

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

// OHC Compiler - Media Query Classification, Breakpoint Extraction & Fast Iframe Probing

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

function formatAtStackKey(atStack) {
  if (!atStack || atStack.length === 0) return '';
  const parts = [];
  for (let i = 0; i < atStack.length; i++) {
    const f = atStack[i];
    if (typeof f === 'string') {
      parts.push(f);
    } else if (f.type === 'media') {
      parts.push(f.cond);
    } else {
      parts.push('@' + f.type + (f.cond ? ' ' + f.cond : ''));
    }
  }
  return parts.join(' && ');
}

function stripHoverHover(cond) {
  let s = cond;
  s = s.replace(/\(\s*(?:any-)?hover\s*:\s*hover\s*\)/gi, 'all');
  s = s.replace(/\ball\s+and\s+/gi, '');
  s = s.replace(/(?<!\s)\s+and\s+all\b/gi, '');
  return s.trim() || 'all';
}

function isPureWidthMediaQuery(cond) {
  const cleaned = stripHoverHover(normalizeMediaCondition(cond));
  if (!cleaned || /^all$/i.test(cleaned) || /^screen$/i.test(cleaned) || /^only\s+screen$/i.test(cleaned)) {
    return { pureWidth: true, probeQuery: cleaned || 'all', hasNonWidthFeature: false };
  }
  if (/\b(?:print|speech|tty|tv|projection|handheld|braille|embossed|aural)\b/i.test(cleaned)) {
    return { pureWidth: false, probeQuery: cleaned, hasNonWidthFeature: true };
  }
  const featRe = /\(([^()]+)\)/g;
  let m;
  let foundFeature = false;
  while ((m = featRe.exec(cleaned)) !== null) {
    foundFeature = true;
    const inner = m[1].trim().toLowerCase();
    const isClassicWidth = /^(?:min-|max-)?width\s*:/.test(inner);
    const isRangeWidth = /\bwidth\b/.test(inner) && !/[a-z-]+/.test(inner.replace(/\bwidth\b/g, '').replace(/\b(?:px|em|rem|vw|ch|cm|mm|in|pt|pc)\b/g, ''));
    if (!isClassicWidth && !isRangeWidth) {
      return { pureWidth: false, probeQuery: cleaned, hasNonWidthFeature: true };
    }
  }
  return { pureWidth: true, probeQuery: cleaned, hasNonWidthFeature: !foundFeature && !/^(?:only\s+)?(?:screen|all)$/i.test(cleaned) };
}

function extractWidthBreakpointsPx(cond) {
  const widths = [];
  const s = String(cond || '');
  const len = s.length;
  let i = 0;
  // Track start of immediately preceding contiguous digit run so chained dots like `10.20.30px`
  // match `20.30px` identically to /(\d*\.?\d+)\s*(px|...)\b/gi while keeping a single O(n) pass.
  let prevDigitStart = -1;

  while (i < len) {
    const c = s.charCodeAt(i);
    let numStart = -1;
    let numEnd = -1;
    let nextPrevDigitStart = -1;

    if (c >= 48 && c <= 57) {
      numStart = i;
      i++;
      while (i < len) {
        const d = s.charCodeAt(i);
        if (d >= 48 && d <= 57) i++;
        else break;
      }
      if (i < len && s.charCodeAt(i) === 46 && i + 1 < len) {
        const nextD = s.charCodeAt(i + 1);
        if (nextD >= 48 && nextD <= 57) {
          nextPrevDigitStart = i + 1;
          i += 2;
          while (i < len) {
            const d = s.charCodeAt(i);
            if (d >= 48 && d <= 57) i++;
            else break;
          }
        }
      }
      numEnd = i;
    } else if (c === 46 && i + 1 < len) {
      const nextD = s.charCodeAt(i + 1);
      if (nextD >= 48 && nextD <= 57) {
        numStart = prevDigitStart !== -1 ? prevDigitStart : i;
        nextPrevDigitStart = i + 1;
        i += 2;
        while (i < len) {
          const d = s.charCodeAt(i);
          if (d >= 48 && d <= 57) i++;
          else break;
        }
        numEnd = i;
      } else {
        prevDigitStart = -1;
        i++;
        continue;
      }
    } else {
      prevDigitStart = -1;
      i++;
      continue;
    }

    // Advance past optional whitespace (never revisited on non-match because whitespace cannot start a number)
    const afterNum = i;
    while (i < len && /\s/.test(s[i])) i++;
    if (i >= len) break;

    let unit = '';
    let unitLen = 0;
    if (i + 3 <= len && s.slice(i, i + 3).toLowerCase() === 'rem') {
      unit = 'rem';
      unitLen = 3;
    } else if (i + 2 <= len) {
      const u2 = s.slice(i, i + 2).toLowerCase();
      if (u2 === 'px' || u2 === 'em' || u2 === 'pt' || u2 === 'cm' || u2 === 'mm' || u2 === 'in') {
        unit = u2;
        unitLen = 2;
      }
    }
    if (!unitLen) {
      prevDigitStart = i === afterNum ? nextPrevDigitStart : -1;
      continue;
    }

    // Require word boundary \b after unit (next char must not be [A-Za-z0-9_])
    const afterUnit = i + unitLen;
    if (afterUnit < len && /[A-Za-z0-9_]/.test(s[afterUnit])) {
      prevDigitStart = -1;
      continue;
    }

    i = afterUnit;
    prevDigitStart = -1;
    const val = parseFloat(s.slice(numStart, numEnd));
    if (!Number.isFinite(val) || val <= 0) continue;
    let px = val;
    if (unit === 'em' || unit === 'rem') px = val * 16;
    else if (unit === 'pt') px = val * (96 / 72);
    else if (unit === 'in') px = val * 96;
    else if (unit === 'cm') px = val * (96 / 2.54);
    else if (unit === 'mm') px = val * (96 / 25.4);
    const floored = Math.floor(px);
    const ceiled = Math.ceil(px);
    if (floored > 1) widths.push(floored - 1);
    if (floored >= 1) widths.push(floored);
    widths.push(floored + 1);
    if (ceiled !== floored) {
      widths.push(ceiled);
      widths.push(ceiled + 1);
    }
  }
  return widths;
}

function assignBandProbes(bands, extraWidths, strict) {
  // Build per-band probe lists including extracted breakpoints inside each band's interior
  const bandProbes = bands.map(b => new Set([b.probes[0], b.probes[1]]));
  for (let i = 0; i < extraWidths.length; i++) {
    const w = extraWidths[i];
    if (!Number.isFinite(w) || w < 1) continue;
    // B0: [minWidth, inf)
    if (w >= bands[0].minWidth) {
      if (strict || w > bands[0].probes[0]) {
        bandProbes[0].add(w);
      }
      continue;
    }
    for (let b = 1; b < bands.length; b++) {
      const band = bands[b];
      if (b === bands.length - 1) {
        // Narrowest band B4: [0, maxWidth]
        if (w <= band.maxWidth) {
          if (strict || w < band.probes[1]) {
            bandProbes[b].add(w);
          }
          break;
        }
      } else if (w >= band.minWidth && w <= band.maxWidth) {
        if (strict || (w > band.probes[0] && w < band.probes[1])) {
          bandProbes[b].add(w);
        }
        break;
      }
    }
  }
  return bandProbes.map(s => Array.from(s).sort((a, b) => a - b));
}

function parseMediaLengthPx(raw) {
  const m = /^([+-]?(?:\d+(?:\.\d*)?|\.\d+))\s*(px|em|rem|pt|cm|mm|in|pc)?$/i.exec(String(raw || '').trim());
  if (!m) return null;
  const val = parseFloat(m[1]);
  if (!Number.isFinite(val)) return null;
  const unit = (m[2] || 'px').toLowerCase();
  if (unit === 'px') return val;
  if (unit === 'em' || unit === 'rem') return val * 16;
  if (unit === 'pt') return val * (96 / 72);
  if (unit === 'pc') return val * 16;
  if (unit === 'in') return val * 96;
  if (unit === 'cm') return val * (96 / 2.54);
  if (unit === 'mm') return val * (96 / 25.4);
  return null;
}

function evalWidthFeatureAtPx(inner, w) {
  const s = inner.trim().toLowerCase();
  const classic = /^(min-|max-)?width\s*:\s*(.+)$/.exec(s);
  if (classic) {
    const px = parseMediaLengthPx(classic[2]);
    if (px === null) return false;
    if (classic[1] === 'min-') return w >= px;
    if (classic[1] === 'max-') return w <= px;
    return Math.abs(w - px) < 0.001;
  }
  function cmp(a, op, b) {
    if (op === '<=') return a <= b;
    if (op === '<') return a < b;
    if (op === '>=') return a >= b;
    if (op === '>') return a > b;
    if (op === '=') return Math.abs(a - b) < 0.001;
    return false;
  }
  const tri = /^([^<>=]+)(<=|>=|<|>|=)\s*width\s*(<=|>=|<|>|=)([^<>=]+)$/.exec(s);
  if (tri) {
    const lo = parseMediaLengthPx(tri[1]);
    const hi = parseMediaLengthPx(tri[4]);
    return lo !== null && hi !== null && cmp(lo, tri[2], w) && cmp(w, tri[3], hi);
  }
  const lhs = /^width\s*(<=|>=|<|>|=)([^<>=]+)$/.exec(s);
  if (lhs) {
    const px = parseMediaLengthPx(lhs[2]);
    return px !== null && cmp(w, lhs[1], px);
  }
  const rhs = /^([^<>=]+)(<=|>=|<|>|=)\s*width$/.exec(s);
  if (rhs) {
    const px = parseMediaLengthPx(rhs[1]);
    return px !== null && cmp(px, rhs[2], w);
  }
  return false;
}

function evalPureWidthMediaAtPx(cond, w) {
  const branches = String(cond || '').split(',');
  for (let b = 0; b < branches.length; b++) {
    let br = branches[b].trim();
    if (!br || /^(?:only\s+)?(?:all|screen)$/i.test(br)) return true;
    let negate = false;
    if (/^not\s+/i.test(br)) {
      negate = true;
      br = br.replace(/^not\s+/i, '').trim();
    }
    br = br.replace(/^only\s+/i, '').trim();
    const parts = [];
    let i = 0;
    let ok = true;
    while (i < br.length) {
      while (i < br.length && /\s/.test(br[i])) i++;
      if (i >= br.length) break;
      if (br[i] === '(') {
        const end = skipBalanced(br, i, '(', ')');
        const inner = br.slice(i + 1, end - 1).trim();
        parts.push(evalWidthFeatureAtPx(inner, w));
        i = end;
        continue;
      }
      const start = i;
      while (i < br.length && !/[\s(]/.test(br[i])) i++;
      const word = br.slice(start, i).toLowerCase();
      if (word === 'all' || word === 'screen' || word === 'and') continue;
      if (word === 'or') { parts.push('OR'); continue; }
      ok = false;
      break;
    }
    if (!ok) continue;
    let res = true;
    if (parts.indexOf('OR') !== -1) {
      res = false;
      let cur = true;
      for (let k = 0; k < parts.length; k++) {
        if (parts[k] === 'OR') {
          res = res || cur;
          cur = true;
        } else {
          cur = cur && Boolean(parts[k]);
        }
      }
      res = res || cur;
    } else {
      for (let k = 0; k < parts.length; k++) res = res && Boolean(parts[k]);
    }
    if (negate) res = !res;
    if (res) return true;
  }
  return false;
}

function createMediaProbeIframe() {
  const iframe = SAFE_DOM.createElement(document, 'iframe');
  SAFE_DOM.setAttr(iframe, 'aria-hidden', 'true');
  SAFE_DOM.style(iframe).cssText = 'position:fixed;left:-99999px;top:-99999px;width:1440px;height:600px;visibility:hidden;pointer-events:none;border:0;';
  const docEl = SAFE_DOM.docEl(document);
  SAFE_DOM.appendChild(docEl, iframe);
  try {
    const doc = iframe.contentDocument;
    const win = iframe.contentWindow;
    if (!doc || !win) {
      const p = SAFE_DOM.parentNode(iframe);
      if (p) SAFE_DOM.removeChild(p, iframe);
      return null;
    }
    doc.open();
    doc.write('<!doctype html><html><head><meta charset="utf-8"></head><body></body></html>');
    doc.close();
    return iframe;
  } catch (e) {
    const p = SAFE_DOM.parentNode(iframe);
    if (p) SAFE_DOM.removeChild(p, iframe);
    return null;
  }
}

async function evaluateMediaStacks(uniqueStacks, bands, setViewportWidth, strict) {
  // uniqueStacks: Map<key, Array<{ type: 'media'|'container'|'starting-style', cond: string }>>
  const results = new Map();
  const pureStacks = [];
  const exactBands = buildBands(bands.slice(1).map(b => b.maxWidth), true);
  const extractedWidths = [];

  for (const [key, stack] of uniqueStacks.entries()) {
    if (!stack || stack.length === 0) {
      results.set(key, {
        kind: 'band-exact',
        bands: bands.map(b => b.id),
        isExactEdge: true,
        rawStack: []
      });
      continue;
    }

    let allPure = true;
    const probeQueries = [];
    for (let i = 0; i < stack.length; i++) {
      const frame = stack[i];
      if (frame.type !== 'media') {
        allPure = false;
        break;
      }
      const check = isPureWidthMediaQuery(frame.cond);
      if (!check.pureWidth) {
        allPure = false;
        break;
      }
      probeQueries.push(check.probeQuery);
      const ws = extractWidthBreakpointsPx(check.probeQuery);
      for (let j = 0; j < ws.length; j++) extractedWidths.push(ws[j]);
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

  const perBandProbes = assignBandProbes(bands, extractedWidths, strict);
  const widthSet = new Set();
  for (let b = 0; b < perBandProbes.length; b++) {
    for (let j = 0; j < perBandProbes[b].length; j++) {
      widthSet.add(perBandProbes[b][j]);
    }
  }
  if (!strict) {
    for (let b = 0; b < exactBands.length; b++) {
      widthSet.add(exactBands[b].probes[0]);
      widthSet.add(exactBands[b].probes[1]);
    }
  }

  const probeWidths = Array.from(widthSet).sort((a, b) => b - a);
  const evalMatrix = new Map();
  for (let i = 0; i < pureStacks.length; i++) {
    evalMatrix.set(pureStacks[i].key, new Map());
  }

  // Use offscreen iframe matchMedia for fast synchronous width probing (fallback to setViewportWidth + window.matchMedia)
  let probeIframe = null;
  let useIframe = false;
  try {
    probeIframe = createMediaProbeIframe();
    if (probeIframe && probeIframe.contentWindow) {
      probeIframe.style.width = '500px';
      void probeIframe.offsetWidth;
      const m1 = probeIframe.contentWindow.matchMedia('(min-width: 600px)').matches;
      probeIframe.style.width = '700px';
      void probeIframe.offsetWidth;
      const m2 = probeIframe.contentWindow.matchMedia('(min-width: 600px)').matches;
      if (m1 === false && m2 === true) {
        useIframe = true;
      }
    }
  } catch (e) {
    useIframe = false;
  }

  try {
    for (let wIdx = 0; wIdx < probeWidths.length; wIdx++) {
      const w = probeWidths[wIdx];
      let targetWin = window;
      let canUseMatchMedia = true;
      if (useIframe) {
        probeIframe.style.width = w + 'px';
        void probeIframe.offsetWidth;
        targetWin = probeIframe.contentWindow;
      } else {
        if (typeof setViewportWidth === 'function' && Math.abs((window.innerWidth || 0) - w) > 0.5) {
          await setViewportWidth(w);
        }
        const dEl = SAFE_DOM.docEl(document);
        if (dEl) void dEl.offsetWidth;
        canUseMatchMedia = Math.abs((window.innerWidth || 0) - w) <= 1;
      }
      for (let i = 0; i < pureStacks.length; i++) {
        const item = pureStacks[i];
        let matched = true;
        for (let q = 0; q < item.probeQueries.length; q++) {
          const pq = item.probeQueries[q];
          if (pq === 'all' || pq === 'screen') continue;
          try {
            const ok = canUseMatchMedia
              ? targetWin.matchMedia(pq).matches
              : evalPureWidthMediaAtPx(pq, w);
            if (!ok) {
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
  } finally {
    if (probeIframe) {
      const p = SAFE_DOM.parentNode(probeIframe);
      if (p) SAFE_DOM.removeChild(p, probeIframe);
    }
  }

  for (let i = 0; i < pureStacks.length; i++) {
    const item = pureStacks[i];
    const widthMap = evalMatrix.get(item.key);
    let bandExact = true;
    const activeBands = [];
    for (let b = 0; b < bands.length; b++) {
      const bWidths = perBandProbes[b];
      const firstVal = widthMap.get(bWidths[0]);
      for (let j = 1; j < bWidths.length; j++) {
        if (widthMap.get(bWidths[j]) !== firstVal) {
          bandExact = false;
          break;
        }
      }
      if (!bandExact) break;
      if (firstVal) activeBands.push(bands[b].id);
    }

    // Never silently drop a pure-width query that matched 0 bands: route to verbatim!
    if (!bandExact || activeBands.length === 0) {
      results.set(item.key, {
        kind: 'verbatim',
        bands: null,
        isExactEdge: false,
        rawStack: item.stack
      });
    } else {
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
    if (/!important$/i.test(rawVal)) {
      important = true;
      rawVal = rawVal.slice(0, -10).trim();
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
    } else if (/^(?:0|(?:\d+(?:\.\d+)?|\.\d+)(?:px|em|rem|%|pt|vw|vh)|thin|medium|thick)$/i.test(t) && width === null) {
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

function parseImportLayerPrefix(rest) {
  if (!rest || rest.length < 5 || rest.slice(0, 5).toLowerCase() !== 'layer') {
    return { layerName: null, rest: rest || '' };
  }
  if (rest.length === 5) {
    return { layerName: '', rest: '' };
  }
  const afterKw = rest[5];
  // CSS functional token `layer(<name>)` has no whitespace between `layer` and `(`.
  if (afterKw === '(') {
    const closeIdx = rest.indexOf(')', 6);
    if (closeIdx === -1) {
      return { layerName: null, rest };
    }
    const inner = rest.slice(6, closeIdx);
    if (inner.indexOf('(') !== -1) {
      return { layerName: null, rest };
    }
    return {
      layerName: inner.trim(),
      rest: rest.slice(closeIdx + 1).trim()
    };
  }
  // Bare keyword `layer` must be followed by CSS whitespace (e.g. `layer print`, `layer (min-width: 600px)`).
  // Identifiers like `layerx` or `layer-foo` are not the `layer` keyword.
  if (afterKw === ' ' || afterKw === '\t' || afterKw === '\n' || afterKw === '\r' || afterKw === '\f') {
    return {
      layerName: '',
      rest: rest.slice(6).trim()
    };
  }
  return { layerName: null, rest };
}

function extractImportsFromCssText(cssText) {
  const imports = [];
  if (!cssText || (cssText.indexOf('@') === -1)) {
    return { imports, stripped: cssText || '' };
  }

  const len = cssText.length;
  let out = '';
  let i = 0;
  let noMoreSemi = false;

  while (i < len) {
    const ch = cssText[i];

    // Preserve CSS comments verbatim
    if (ch === '/' && i + 1 < len && cssText[i + 1] === '*') {
      const end = cssText.indexOf('*/', i + 2);
      const next = end === -1 ? len : end + 2;
      out += cssText.slice(i, next);
      i = next;
      continue;
    }

    // Preserve string literals verbatim
    if (ch === '"' || ch === "'") {
      const next = skipString(cssText, i);
      out += cssText.slice(i, next);
      i = next;
      continue;
    }

    // Match @import followed by whitespace (ASCII case-insensitive)
    if (
      !noMoreSemi &&
      ch === '@' &&
      i + 7 < len &&
      cssText.slice(i, i + 7).toLowerCase() === '@import' &&
      /\s/.test(cssText[i + 7])
    ) {
      let p = i + 7;
      while (p < len && /\s/.test(cssText[p])) p++;

      let hasUrlFn = false;
      if (p + 4 <= len && cssText.slice(p, p + 4).toLowerCase() === 'url(') {
        hasUrlFn = true;
        p += 4;
        while (p < len && /\s/.test(cssText[p])) p++;
      }

      let url = '';
      let validUrl = false;
      if (p < len && (cssText[p] === '"' || cssText[p] === "'")) {
        const endStr = skipString(cssText, p);
        if (endStr > p + 1 && cssText[endStr - 1] === cssText[p]) {
          url = cssText.slice(p + 1, endStr - 1);
          validUrl = url.length > 0;
          p = endStr;
        }
      } else {
        const uStart = p;
        while (p < len && !/[\s);]/.test(cssText[p])) p++;
        if (p > uStart) {
          url = cssText.slice(uStart, p);
          validUrl = true;
        }
      }

      if (validUrl && hasUrlFn) {
        while (p < len && /\s/.test(cssText[p])) p++;
        if (p < len && cssText[p] === ')') {
          p++;
        } else {
          validUrl = false;
        }
      }

      if (validUrl) {
        const tailStart = p;
        let semiIdx = -1;
        let parenDepth = 0;
        while (p < len) {
          const c = cssText[p];
          if (c === '"' || c === "'") {
            p = skipString(cssText, p);
            continue;
          }
          if (c === '/' && p + 1 < len && cssText[p + 1] === '*') {
            const cEnd = cssText.indexOf('*/', p + 2);
            p = cEnd === -1 ? len : cEnd + 2;
            continue;
          }
          if (c === '(') {
            parenDepth++;
            p++;
            continue;
          }
          if (c === ')' && parenDepth > 0) {
            parenDepth--;
            p++;
            continue;
          }
          if (c === ';' && parenDepth === 0) {
            semiIdx = p;
            break;
          }
          if ((c === '{' || c === '}') && parenDepth === 0) {
            break;
          }
          p++;
        }

        if (semiIdx !== -1) {
          const parsedLayer = parseImportLayerPrefix(cssText.slice(tailStart, semiIdx).trim());
          const layerName = parsedLayer.layerName;
          const rest = parsedLayer.rest;
          if (url) imports.push({ url: url.trim(), layerName, media: rest });
          i = semiIdx + 1;
          continue;
        }
        if (p >= len) {
          noMoreSemi = true;
        }
      }
      // Malformed @import: emit up to p (or at least '@') and keep scanning linearly
      const advance = Math.max(i + 1, p);
      out += cssText.slice(i, advance);
      i = advance;
      continue;
    }

    const start = i;
    i++;
    while (i < len) {
      const c = cssText[i];
      if (c === '@' || c === '"' || c === "'" || c === '/') break;
      i++;
    }
    out += cssText.slice(start, i);
  }

  return { imports, stripped: out };
}

function recordFailedResource(reportData, kind, url, reason) {
  if (!reportData) return;
  if (!Array.isArray(reportData.failedResources)) reportData.failedResources = [];
  const u = String(url || '').trim();
  if (!u) return;
  for (let i = 0; i < reportData.failedResources.length; i++) {
    if (reportData.failedResources[i].kind === kind && reportData.failedResources[i].url === u) {
      return;
    }
  }
  reportData.failedResources.push({ kind, url: u, reason: String(reason || 'Failed to load') });
}

function recordBlockedOfflineResource(reportData, kind, url, reason) {
  if (!reportData) return;
  if (!Array.isArray(reportData.blockedOfflineResources)) reportData.blockedOfflineResources = [];
  const u = String(url || '').trim();
  if (!u) return;
  for (let i = 0; i < reportData.blockedOfflineResources.length; i++) {
    if (reportData.blockedOfflineResources[i].kind === kind && reportData.blockedOfflineResources[i].url === u) {
      return;
    }
  }
  reportData.blockedOfflineResources.push({ kind, url: u, reason: String(reason || 'blocked (offline)') });
}

async function collectAllRules(options, reportData, urlTracker) {
  const scratchEl = SAFE_DOM.createElement(document, 'div');
  const scratchStyle = SAFE_DOM.style(scratchEl);
  const explicitBaseUrl = (options && typeof options.baseUrl === 'string' && /^https?:\/\//i.test(options.baseUrl.trim()))
    ? options.baseUrl.trim()
    : null;

  const styleRules = [];
  const keyframes = new Map(); // name -> { name, cssText, order }
  const fontFaces = [];
  const propertyRules = [];
  const fontImports = [];
  const fontImportSet = new Set();
  const seenSheetHrefs = new Set();
  const layerRegistry = createLayerRegistry();
  let orderCounter = 0;

  function resolveSheetUrl(rawHref, parentBase) {
    const raw = String(rawHref || '').trim();
    if (!raw) return '';
    if (raw.startsWith('//') && !raw.startsWith('///')) {
      return 'https:' + raw;
    }
    if (/^https?:\/\//i.test(raw) || raw.startsWith('file://')) return raw;
    const effectiveBase = (parentBase && /^https?:\/\//i.test(parentBase))
      ? parentBase
      : explicitBaseUrl;
    if (effectiveBase) {
      try { return new URL(raw, effectiveBase).href; } catch (e) {}
    }
    const docBase = SAFE_DOM.baseURI(document);
    if (docBase && /^https?:|^file:/i.test(docBase)) {
      try { return new URL(raw, docBase).href; } catch (e) {}
    }
    return raw;
  }

  function addFontImport(url) {
    const norm = normalizeProtocolRelativeUrl(url);
    if (!norm || !isAllowedFontImportUrl(norm) || fontImportSet.has(norm)) return;
    fontImportSet.add(norm);
    fontImports.push(norm);
    reportData.externalAssets.fonts.push(norm);
    const info = classifyAndNormalizeUrl(norm, explicitBaseUrl);
    trackClassifiedUrl(info, urlTracker);
  }

  function normalizeDeclsUrls(decls, effectiveBase) {
    for (let i = 0; i < decls.length; i++) {
      const d = decls[i];
      if (!d || !d.value) continue;
      d.value = normalizeAndTrackCssValueUrls(d.value, effectiveBase, urlTracker);
    }
  }

  async function parseExternalCss(href, parentMediaStack, layerPrefix, isFontSheet, isDisallowedImport) {
    const normHref = normalizeProtocolRelativeUrl(href);
    if (!normHref || seenSheetHrefs.has(normHref)) return;
    seenSheetHrefs.add(normHref);
    if (typeof options.fetchStylesheet !== 'function') {
      if (!isFontSheet) {
        reportData.unreadableStylesheets.push(normHref);
        const reason = isDisallowedImport
          ? 'Dropped non-allowlisted @import stylesheet (could not inline; no fetch callback)'
          : 'Cross-origin stylesheet unreadable (no fetchStylesheet callback)';
        recordFailedResource(reportData, 'stylesheet', normHref, reason);
        reportData.warnings.push(reason + ': ' + normHref);
      }
      return;
    }
    let text = null;
    try {
      text = await options.fetchStylesheet(normHref);
    } catch (err) {
      if (!isFontSheet) {
        const msg = err && err.message ? err.message : String(err);
        reportData.unreadableStylesheets.push(normHref);
        const reason = isDisallowedImport
          ? ('Dropped non-allowlisted @import stylesheet (fetch failed: ' + msg + ')')
          : ('Failed to fetch stylesheet: ' + msg);
        recordFailedResource(reportData, 'stylesheet', normHref, reason);
        reportData.warnings.push(reason + ': ' + normHref);
      }
      return;
    }
    if (!text) {
      if (options && options.offline && /^https?:/i.test(normHref)) {
        recordBlockedOfflineResource(reportData, isFontSheet ? 'font' : 'stylesheet', normHref, 'blocked (offline)');
        return;
      }
      if (!isFontSheet) {
        reportData.unreadableStylesheets.push(normHref);
        const reason = isDisallowedImport
          ? 'Dropped non-allowlisted @import stylesheet (fetch returned empty/failed)'
          : 'Stylesheet failed to load or returned empty response';
        recordFailedResource(reportData, 'stylesheet', normHref, reason);
        reportData.warnings.push(reason + ': ' + normHref);
      }
      return;
    }
    const { imports, stripped } = extractImportsFromCssText(text);
    for (let i = 0; i < imports.length; i++) {
      const impUrl = resolveSheetUrl(imports[i].url, normHref);
      const impIsFont = isAllowedFontImportUrl(impUrl);
      if (impIsFont) addFontImport(impUrl);
      const nextMedia = imports[i].media && imports[i].media !== 'all'
        ? parentMediaStack.concat([{ type: 'media', cond: normalizeMediaCondition(imports[i].media) }])
        : parentMediaStack;
      const nextLayer = imports[i].layerName !== null && imports[i].layerName !== undefined
        ? layerRegistry.enterBlock(layerPrefix, imports[i].layerName)
        : layerPrefix;
      await parseExternalCss(impUrl, nextMedia, nextLayer, impIsFont, !impIsFont);
    }
    try {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(stripped);
      await walkRuleList(sheet.cssRules, parentMediaStack, layerPrefix, null, isFontSheet, normHref, () => stripped);
    } catch (err) {
      const msg = err && err.message ? err.message : String(err);
      recordFailedResource(reportData, 'stylesheet', normHref, 'Failed to parse fetched CSS: ' + msg);
      reportData.warnings.push('Failed to parse fetched CSS from ' + normHref + ': ' + msg);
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
        const absHref = resolveSheetUrl(href, baseHref);
        const impIsFont = isAllowedFontImportUrl(absHref);
        if (impIsFont) {
          addFontImport(absHref);
        } else {
          const info = classifyAndNormalizeUrl(href, (baseHref && /^https?:\/\//i.test(baseHref)) ? baseHref : explicitBaseUrl);
          trackClassifiedUrl(info, urlTracker);
        }
        const mediaText = rule.media ? normalizeMediaCondition(rule.media.mediaText) : '';
        const nextMedia = mediaText && mediaText !== 'all'
          ? mediaStack.concat([{ type: 'media', cond: mediaText }])
          : mediaStack;
        const impLayer = (rule.layerName !== null && rule.layerName !== undefined)
          ? layerRegistry.enterBlock(layerPrefix, rule.layerName)
          : layerPrefix;
        let childRules = null;
        try {
          if (rule.styleSheet) childRules = rule.styleSheet.cssRules;
        } catch (e) {
          childRules = null;
        }
        if (childRules) {
          await walkRuleList(childRules, nextMedia, impLayer, parentSelector, skipFontFace || impIsFont, absHref, null);
        } else if (!impIsFont) {
          await parseExternalCss(absHref, nextMedia, impLayer, false, true);
        } else {
          await parseExternalCss(absHref, nextMedia, impLayer, true, false);
        }
        continue;
      }

      if (rule.type === CSSRule.MEDIA_RULE) {
        const cond = normalizeMediaCondition(rule.conditionText || (rule.media ? rule.media.mediaText : ''));
        const nextMedia = cond && cond !== 'all'
          ? mediaStack.concat([{ type: 'media', cond }])
          : mediaStack;
        await walkRuleList(rule.cssRules, nextMedia, layerPrefix, parentSelector, skipFontFace, baseHref, rawCssGetter);
        continue;
      }

      if (ctorName === 'CSSContainerRule') {
        const cond = normalizeMediaCondition(
          rule.conditionText ||
          ((rule.containerName ? rule.containerName + ' ' : '') + (rule.containerQuery || ''))
        );
        const nextMedia = mediaStack.concat([{ type: 'container', cond }]);
        await walkRuleList(rule.cssRules, nextMedia, layerPrefix, parentSelector, skipFontFace, baseHref, rawCssGetter);
        continue;
      }

      if (ctorName === 'CSSStartingStyleRule') {
        const nextMedia = mediaStack.concat([{ type: 'starting-style', cond: '' }]);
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
          const effBase = (baseHref && /^https?:\/\//i.test(baseHref)) ? baseHref : explicitBaseUrl;
          const normCssText = normalizeAndTrackCssValueUrls(rule.cssText, effBase, urlTracker);
          fontFaces.push({
            fontFamily: fam.replace(/^['"]|['"]$/g, '').trim().toLowerCase(),
            cssText: normCssText,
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
        normalizeDeclsUrls(decls, (baseHref && /^https?:\/\//i.test(baseHref)) ? baseHref : explicitBaseUrl);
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
              mediaKey: formatAtStackKey(mediaStack),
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
        normalizeDeclsUrls(decls, (baseHref && /^https?:\/\//i.test(baseHref)) ? baseHref : explicitBaseUrl);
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
              mediaKey: formatAtStackKey(mediaStack),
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

      if (ctorName === 'CSSScopeRule') {
        reportData.warnings.push('Unsupported at-rule skipped: ' + ctorName);
        continue;
      }
    }
  }

  // First scan <link rel="stylesheet"> to capture allowlisted font imports and detect failed stylesheet links (M7)
  const linkEls = SAFE_DOM.docQSA(document, 'link[rel]');
  const failedNonFontLinks = [];
  for (let i = 0; i < linkEls.length; i++) {
    const linkEl = linkEls[i];
    if (SAFE_DOM.hasAttr(linkEl, 'data-ohc-host') || SAFE_DOM.hasAttr(linkEl, 'data-ohc-harness')) continue;
    const rel = (SAFE_DOM.getAttr(linkEl, 'rel') || '').toLowerCase().split(/\s+/);
    if (!rel.includes('stylesheet')) continue;
    const rawHref = (SAFE_DOM.getAttr(linkEl, 'href') || '').trim();
    if (!rawHref) continue;
    const classified = classifyAndNormalizeUrl(rawHref, explicitBaseUrl);
    trackClassifiedUrl(classified, urlTracker);
    const resolvedHref = classified.url || resolveSheetUrl(rawHref, null);
    const isFontSheet = isAllowedFontImportUrl(resolvedHref);
    if (isFontSheet) {
      addFontImport(resolvedHref);
      if (!linkEl.disabled && !linkEl.sheet) {
        if (options && options.offline && /^https?:/i.test(resolvedHref)) {
          recordBlockedOfflineResource(reportData, 'font', resolvedHref, 'blocked (offline)');
        } else {
          recordFailedResource(reportData, 'font', resolvedHref, 'Font stylesheet failed to load');
          reportData.warnings.push('Font stylesheet failed to load: ' + resolvedHref);
        }
      }
    } else if (!linkEl.disabled && !linkEl.sheet) {
      const linkMedia = normalizeMediaCondition(SAFE_DOM.getAttr(linkEl, 'media') || '');
      const initMedia = linkMedia && linkMedia !== 'all' ? [{ type: 'media', cond: linkMedia }] : [];
      failedNonFontLinks.push({ href: resolvedHref, initMedia });
    }
  }

  // Walk document.styleSheets via prototype getter (immune to DOM clobbering, M3)
  const rawSheets = SAFE_DOM.styleSheets(document);
  const sheets = rawSheets ? Array.from(rawSheets) : [];
  reportData.input.stylesheets = sheets.length;
  for (let i = 0; i < sheets.length; i++) {
    const sheet = sheets[i];
    if (sheet.disabled) continue;
    // Skip any synthetic host/compiler style elements if present
    if (sheet.ownerNode && (
      SAFE_DOM.hasAttr(sheet.ownerNode, 'data-ohc-host') ||
      SAFE_DOM.hasAttr(sheet.ownerNode, 'data-ohc-harness')
    )) {
      continue;
    }
    const href = sheet.href ? normalizeProtocolRelativeUrl(sheet.href) : null;
    const isFontSheet = href ? isAllowedFontImportUrl(href) : false;
    if (isFontSheet) addFontImport(href);
    const ownerMedia = sheet.media ? normalizeMediaCondition(sheet.media.mediaText) : '';
    const initMedia = ownerMedia && ownerMedia !== 'all' ? [{ type: 'media', cond: ownerMedia }] : [];

    let cssRules = null;
    try {
      cssRules = sheet.cssRules;
    } catch (e) {
      cssRules = null;
    }

    if (cssRules) {
      if (href) seenSheetHrefs.add(href);
      const ownerTag = sheet.ownerNode ? SAFE_DOM.tagName(sheet.ownerNode).toLowerCase() : '';
      const rawGetter = ownerTag === 'style'
        ? () => SAFE_DOM.textContent(sheet.ownerNode) || ''
        : null;
      await walkRuleList(cssRules, initMedia, '', null, isFontSheet, href, rawGetter);
    } else if (href) {
      await parseExternalCss(href, initMedia, '', isFontSheet, false);
    }
  }

  // Attempt fallback fetch (and record failures) for <link rel="stylesheet"> elements that failed to load in DOM
  for (let i = 0; i < failedNonFontLinks.length; i++) {
    const fl = failedNonFontLinks[i];
    if (!seenSheetHrefs.has(fl.href)) {
      await parseExternalCss(fl.href, fl.initMedia, '', false, false);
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

const CURRENT_COLOR_PROPS = new Set([
  'border-top-color', 'border-right-color', 'border-bottom-color', 'border-left-color',
  'outline-color', 'text-decoration-color', 'column-rule-color'
]);

const EM_SCALABLE_LENGTH_PROPS = new Set([
  'margin-top', 'margin-right', 'margin-bottom', 'margin-left',
  'padding-top', 'padding-right', 'padding-bottom', 'padding-left',
  'top', 'right', 'bottom', 'left'
]);

const HOST_RESET_SENSITIVE_PROPS = [
  'box-sizing', 'display', 'position',
  'top', 'right', 'bottom', 'left',
  'margin-top', 'margin-right', 'margin-bottom', 'margin-left',
  'padding-top', 'padding-right', 'padding-bottom', 'padding-left',
  'font-size', 'font-weight', 'font-family', 'font-style', 'line-height', 'letter-spacing',
  'color', 'text-decoration-line', 'text-transform', 'text-align', 'white-space',
  'list-style-type', 'list-style-position',
  'background-color', 'background-image',
  'border-top-width', 'border-right-width', 'border-bottom-width', 'border-left-width',
  'border-top-style', 'border-right-style', 'border-bottom-style', 'border-left-style',
  'border-top-color', 'border-right-color', 'border-bottom-color', 'border-left-color',
  'max-width', 'overflow-x', 'overflow-y', 'border-collapse', 'vertical-align',
  'cursor', 'visibility', 'direction', 'unicode-bidi', 'writing-mode', 'word-spacing', 'tab-size'
];

const INH_PROBE_STYLE = [
  'font-size:20px',
  'line-height:2.345',
  'letter-spacing:3px',
  'word-spacing:5px',
  'color:rgb(11,22,33)',
  'font-family:fantasy',
  'font-weight:300',
  'font-style:italic',
  'text-align:right',
  'text-transform:uppercase',
  'white-space:pre',
  'visibility:hidden',
  'direction:rtl',
  'list-style-type:square',
  'list-style-position:inside',
  'cursor:crosshair',
  'border-collapse:collapse',
  'tab-size:12'
].join(';');

const COLOR_PROBE_RGB = 'rgb(123, 45, 67)';

function rewriteSelectorForShadow(sel) {
  let out = '';
  let i = 0;
  const len = sel.length;
  let inBracket = 0;
  while (i < len) {
    const ch = sel[i];
    if (ch === '"' || ch === "'") {
      const end = skipString(sel, i);
      out += sel.slice(i, end);
      i = end;
      continue;
    }
    if (ch === '[') { inBracket++; out += ch; i++; continue; }
    if (ch === ']') { if (inBracket > 0) inBracket--; out += ch; i++; continue; }
    if (inBracket > 0) { out += ch; i++; continue; }

    if (ch === ':' && /^:root(?![a-zA-Z0-9_-])/i.test(sel.slice(i))) {
      out += '.ohc-probe-root';
      i += 5;
      continue;
    }

    if ((ch === 'h' || ch === 'H' || ch === 'b' || ch === 'B') &&
        (i === 0 || !/[a-zA-Z0-9_.\-#:*]/.test(sel[i - 1]))) {
      const m = /^(html|body)(?![a-zA-Z0-9_-])/i.exec(sel.slice(i));
      if (m) {
        out += m[1].toLowerCase() === 'html' ? 'ohc-probe-html' : 'ohc-probe-body';
        i += 4;
        continue;
      }
    }

    out += ch;
    i++;
  }
  return out;
}

function rewriteRootTagsForShadow(cssText, outerRootFontSizePx) {
  if (!cssText) return '';
  let src = String(cssText);

  // If outer page changed html font-size away from 16px, convert rem in hostResetCss
  // so shadow probe evaluates rem relative to a clean 16px iframe root.
  if (Number.isFinite(outerRootFontSizePx) && Math.abs(outerRootFontSizePx - 16) > 0.05 && /rem\b/i.test(src)) {
    let rewritten = '';
    let pos = 0;
    const sLen = src.length;
    while (pos < sLen) {
      const ch = src[pos];
      if ((ch >= '0' && ch <= '9') || ch === '.' || ch === '+' || ch === '-') {
        const prev = pos > 0 ? src[pos - 1] : '';
        if (!/[a-zA-Z0-9_.]/.test(prev)) {
          const m = matchCssRemAt(src, pos);
          if (m) {
            const val = parseFloat(m.numStr);
            rewritten += Number.isFinite(val) ? (formatNum(val * 16) + 'px') : src.slice(pos, pos + m.totalLen);
            pos += m.totalLen;
            continue;
          }
        }
      }
      rewritten += ch;
      pos++;
    }
    src = rewritten;
  }

  let out = '';
  let i = 0;
  const len = src.length;
  const NESTED_AT = new Set(['media', 'supports', 'layer', 'container', 'document']);

  function scanRules(endChar) {
    let preludeStart = i;
    while (i < len) {
      const ch = src[i];
      if (ch === '/' && src[i + 1] === '*') {
        const end = src.indexOf('*/', i + 2);
        i = end === -1 ? len : end + 2;
        continue;
      }
      if (ch === '"' || ch === "'") {
        i = skipString(src, i);
        continue;
      }
      if (endChar && ch === endChar) {
        out += src.slice(preludeStart, i);
        i++;
        return;
      }
      if (ch === ';') {
        out += src.slice(preludeStart, i + 1);
        i++;
        preludeStart = i;
        continue;
      }
      if (ch === '{') {
        const prelude = src.slice(preludeStart, i);
        const trimmed = prelude.trim();
        i++; // skip '{'
        if (trimmed.startsWith('@')) {
          const atMatch = /^@([a-zA-Z-]+)/.exec(trimmed);
          const atName = atMatch ? atMatch[1].toLowerCase() : '';
          out += prelude + '{';
          if (NESTED_AT.has(atName)) {
            scanRules('}');
            out += '}';
          } else {
            const closeIdx = skipBalanced(src, i - 1, '{', '}');
            out += src.slice(i, closeIdx);
            i = closeIdx;
          }
        } else {
          out += rewriteSelectorForShadow(prelude) + '{';
          const closeIdx = skipBalanced(src, i - 1, '{', '}');
          out += src.slice(i, closeIdx);
          i = closeIdx;
        }
        preludeStart = i;
        continue;
      }
      i++;
    }
    if (preludeStart < len) out += src.slice(preludeStart);
  }

  scanRules(null);
  return out;
}

function createShadowProbe(cssText) {
  const docEl = SAFE_DOM.docEl(document);
  const outerRootFs = docEl
    ? (parseFloat(SAFE_DOM.getComputedStyle(window, docEl).fontSize) || 16)
    : 16;

  const host = SAFE_DOM.createElement(document, 'div');
  SAFE_DOM.setAttr(host, 'aria-hidden', 'true');
  SAFE_DOM.style(host).cssText = 'all:initial!important;position:fixed!important;left:-99999px!important;top:-99999px!important;width:1024px!important;height:600px!important;opacity:0!important;z-index:-1!important;';
  SAFE_DOM.appendChild(docEl, host);
  const shadow = host.attachShadow({ mode: 'open' });
  const styleEl = SAFE_DOM.createElement(document, 'style');
  styleEl.textContent =
    ':host{all:initial;display:block;font-size:16px;line-height:normal;letter-spacing:normal;color:#000;pointer-events:auto;}\n' +
    ':where(ohc-probe-html){display:block;}\n' +
    ':where(ohc-probe-body){display:block;margin:8px;}\n' +
    rewriteRootTagsForShadow(cssText || '', outerRootFs);
  shadow.appendChild(styleEl);

  const htmlEl = SAFE_DOM.createElement(document, 'ohc-probe-html');
  htmlEl.className = 'ohc-probe-root';
  const bodyEl = SAFE_DOM.createElement(document, 'ohc-probe-body');
  const mainEl = SAFE_DOM.createElement(document, 'main');
  mainEl.id = 'oxy-main';
  const fs32El = SAFE_DOM.createElement(document, 'div');
  fs32El.id = 'oxy-fs32';
  fs32El.style.fontSize = '32px';
  const inhEl = SAFE_DOM.createElement(document, 'div');
  inhEl.id = 'oxy-inh';
  inhEl.style.cssText = INH_PROBE_STYLE;
  bodyEl.appendChild(mainEl);
  bodyEl.appendChild(fs32El);
  bodyEl.appendChild(inhEl);
  htmlEl.appendChild(bodyEl);
  shadow.appendChild(htmlEl);

  return {
    node: host,
    doc: document,
    docEl: htmlEl,
    body: bodyEl,
    win: window,
    root: mainEl,
    fs32Root: fs32El,
    inhRoot: inhEl
  };
}

function createProbeIframe(cssText) {
  const iframe = SAFE_DOM.createElement(document, 'iframe');
  SAFE_DOM.setAttr(iframe, 'aria-hidden', 'true');
  SAFE_DOM.style(iframe).cssText = 'position:fixed;left:-9999px;top:-9999px;width:1024px;height:600px;visibility:hidden;pointer-events:none;border:0;';
  const docEl = SAFE_DOM.docEl(document);
  SAFE_DOM.appendChild(docEl, iframe);
  try {
    const doc = iframe.contentDocument;
    const win = iframe.contentWindow;
    if (!doc || !win) {
      const p = SAFE_DOM.parentNode(iframe);
      if (p) SAFE_DOM.removeChild(p, iframe);
      return createShadowProbe(cssText);
    }
    doc.open();
    doc.write(
      '<!doctype html><html><head><meta charset="utf-8"><style>' +
      (cssText || '') +
      '</style></head><body>' +
      '<main id="oxy-main"></main>' +
      '<div id="oxy-fs32" style="font-size:32px"></div>' +
      '<div id="oxy-inh" style="' + INH_PROBE_STYLE + '"></div>' +
      '</body></html>'
    );
    doc.close();
    const root = SAFE_DOM.docGetById(doc, 'oxy-main');
    const fs32Root = SAFE_DOM.docGetById(doc, 'oxy-fs32');
    const inhRoot = SAFE_DOM.docGetById(doc, 'oxy-inh');
    const body = SAFE_DOM.body(doc);
    if (!body || !root || !fs32Root || !inhRoot) {
      const p = SAFE_DOM.parentNode(iframe);
      if (p) SAFE_DOM.removeChild(p, iframe);
      return createShadowProbe(cssText);
    }
    return {
      node: iframe,
      doc,
      docEl: SAFE_DOM.docEl(doc),
      body,
      win,
      root,
      fs32Root,
      inhRoot
    };
  } catch (e) {
    const p = SAFE_DOM.parentNode(iframe);
    if (p) SAFE_DOM.removeChild(p, iframe);
    return createShadowProbe(cssText);
  }
}

function formatNum(n) {
  return String(parseFloat(n.toFixed(4)));
}

function createHostDefaultInspector(hostResetCss) {
  const hostFrame = createProbeIframe(hostResetCss || '');
  const uaFrame = createProbeIframe('');
  const hostCache = new Map();
  const uaCache = new Map();
  const diffCache = new Map();

  const hostBodyCs = hostFrame.win.getComputedStyle(hostFrame.body);
  const uaBodyCs = uaFrame.win.getComputedStyle(uaFrame.body);
  const hostRootCs = hostFrame.win.getComputedStyle(hostFrame.root);
  const hostInhParentCs = hostFrame.win.getComputedStyle(hostFrame.inhRoot);
  const uaInhParentCs = uaFrame.win.getComputedStyle(uaFrame.inhRoot);

  // M2: Map browser/OS-resolved UA font names back to deterministic generic keywords
  const FORM_CONTROL_UA_TAGS = new Set(['button', 'input', 'select', 'textarea']);
  const FORM_CONTROL_REVERT_PROPS = new Set([
    'font-family', 'font-size', 'line-height',
    'padding-top', 'padding-right', 'padding-bottom', 'padding-left',
    'margin-top', 'margin-right', 'margin-bottom', 'margin-left'
  ]);
  const GENERIC_FONT_KWS = ['serif', 'sans-serif', 'monospace', 'cursive', 'fantasy', 'system-ui'];
  const uaGenericFontByComputed = new Map();
  for (let i = 0; i < GENERIC_FONT_KWS.length; i++) {
    const kw = GENERIC_FONT_KWS[i];
    const sp = SAFE_DOM.createElement(uaFrame.doc, 'span');
    sp.style.fontFamily = kw;
    uaFrame.root.appendChild(sp);
    const comp = uaFrame.win.getComputedStyle(sp).getPropertyValue('font-family');
    sp.remove();
    if (comp) {
      const normKey = comp.replace(/["']/g, '').trim().toLowerCase();
      if (!uaGenericFontByComputed.has(normKey)) {
        uaGenericFontByComputed.set(normKey, kw);
      }
    }
  }
  const uaBodyFontNorm = (uaBodyCs.getPropertyValue('font-family') || '').replace(/["']/g, '').trim().toLowerCase();
  if (uaBodyFontNorm && !uaGenericFontByComputed.has(uaBodyFontNorm)) {
    uaGenericFontByComputed.set(uaBodyFontNorm, 'serif');
  }

  function normalizeUaFontFamily(rawFont, tag) {
    if (!rawFont) return rawFont;
    const norm = rawFont.replace(/["']/g, '').trim().toLowerCase();
    if (GENERIC_FONT_KWS.indexOf(norm) !== -1) return norm;
    if (uaGenericFontByComputed.has(norm)) {
      return uaGenericFontByComputed.get(norm);
    }
    if (tag === 'code' || tag === 'kbd' || tag === 'samp' || tag === 'pre' || tag === 'tt' || tag === 'textarea') {
      return 'monospace';
    }
    if (tag === 'button' || tag === 'input' || tag === 'select') {
      return 'sans-serif';
    }
    return 'serif';
  }

  function makeProbeEl(doc, tag, variant) {
    let el;
    if (tag === 'svg') {
      el = SAFE_DOM.createElementNS(doc, 'http://www.w3.org/2000/svg', 'svg');
    } else {
      el = SAFE_DOM.createElement(doc, tag);
    }
    if (tag === 'a' && variant !== 'nohref') SAFE_DOM.setAttr(el, 'href', '#');
    if (tag === 'input' && variant) SAFE_DOM.setAttr(el, 'type', variant);
    if (tag === 'img') SAFE_DOM.setAttr(el, 'alt', '');
    return el;
  }

  function getKey(tag, variant) {
    return variant ? tag + ':' + variant : tag;
  }

  function wrapInContainer(doc, parent, tag, el) {
    if (tag === 'li') {
      const u = SAFE_DOM.createElement(doc, 'ul');
      u.appendChild(el);
      parent.appendChild(u);
      return { wrapper: u, parentEl: u };
    }
    if (tag === 'summary') {
      const d = SAFE_DOM.createElement(doc, 'details');
      d.appendChild(el);
      parent.appendChild(d);
      return { wrapper: d, parentEl: d };
    }
    if (tag === 'option' || tag === 'optgroup') {
      const s = SAFE_DOM.createElement(doc, 'select');
      s.style.cssText = 'font: inherit; line-height: inherit; color: inherit; letter-spacing: inherit; text-align: inherit;';
      s.appendChild(el);
      parent.appendChild(s);
      return { wrapper: s, parentEl: s };
    }
    if (tag === 'tr' || tag === 'td' || tag === 'th' || tag === 'thead' || tag === 'tbody' || tag === 'tfoot') {
      const t = SAFE_DOM.createElement(doc, 'table');
      t.appendChild(el);
      parent.appendChild(t);
      return { wrapper: t, parentEl: t };
    }
    parent.appendChild(el);
    return { wrapper: el, parentEl: parent };
  }

  function testInherits(prop, elCs, parentCs, elFs32Cs) {
    if (prop === 'line-height') {
      const fs = parseFloat(elCs.getPropertyValue('font-size')) || 16;
      const lh = parseFloat(elCs.getPropertyValue('line-height'));
      return Number.isFinite(lh) && Math.abs((lh / fs) - 2.345) < 0.05;
    }
    if (prop === 'font-size') {
      const fs20 = parseFloat(elCs.getPropertyValue('font-size'));
      const fs32 = parseFloat(elFs32Cs.getPropertyValue('font-size'));
      return Number.isFinite(fs20) && Number.isFinite(fs32) &&
        Math.abs(fs20 - 20) < 0.15 && Math.abs(fs32 - 32) < 0.15;
    }
    if (prop === 'font-weight') {
      return elCs.getPropertyValue('font-weight') === parentCs.getPropertyValue('font-weight');
    }
    return elCs.getPropertyValue(prop) === parentCs.getPropertyValue(prop);
  }

  function ensureTag(tag, variant) {
    const key = getKey(tag, variant);
    if (hostCache.has(key)) return;

    const hostEl = makeProbeEl(hostFrame.doc, tag, variant);
    const uaEl = makeProbeEl(uaFrame.doc, tag, variant);
    const hWrap = wrapInContainer(hostFrame.doc, hostFrame.root, tag, hostEl);
    const uWrap = wrapInContainer(uaFrame.doc, uaFrame.root, tag, uaEl);

    const hFs32El = makeProbeEl(hostFrame.doc, tag, variant);
    const uFs32El = makeProbeEl(uaFrame.doc, tag, variant);
    const hFs32Wrap = wrapInContainer(hostFrame.doc, hostFrame.fs32Root, tag, hFs32El);
    const uFs32Wrap = wrapInContainer(uaFrame.doc, uaFrame.fs32Root, tag, uFs32El);

    const hInhEl = makeProbeEl(hostFrame.doc, tag, variant);
    const uInhEl = makeProbeEl(uaFrame.doc, tag, variant);
    const hInhWrap = wrapInContainer(hostFrame.doc, hostFrame.inhRoot, tag, hInhEl);
    const uInhWrap = wrapInContainer(uaFrame.doc, uaFrame.inhRoot, tag, uInhEl);

    const hColorEl = makeProbeEl(hostFrame.doc, tag, variant);
    const uColorEl = makeProbeEl(uaFrame.doc, tag, variant);
    hColorEl.style.color = COLOR_PROBE_RGB;
    uColorEl.style.color = COLOR_PROBE_RGB;
    const hColWrap = wrapInContainer(hostFrame.doc, hostFrame.root, tag, hColorEl);
    const uColWrap = wrapInContainer(uaFrame.doc, uaFrame.root, tag, uColorEl);

    const hcs = hostFrame.win.getComputedStyle(hostEl);
    const ucs = uaFrame.win.getComputedStyle(uaEl);
    const hFs32Cs = hostFrame.win.getComputedStyle(hFs32El);
    const uFs32Cs = uaFrame.win.getComputedStyle(uFs32El);
    const hInhCs = hostFrame.win.getComputedStyle(hInhEl);
    const uInhCs = uaFrame.win.getComputedStyle(uInhEl);
    const hInhParCs = hInhWrap.parentEl === hostFrame.inhRoot
      ? hostInhParentCs
      : hostFrame.win.getComputedStyle(hInhWrap.parentEl);
    const uInhParCs = uInhWrap.parentEl === uaFrame.inhRoot
      ? uaInhParentCs
      : uaFrame.win.getComputedStyle(uInhWrap.parentEl);
    const hColCs = hostFrame.win.getComputedStyle(hColorEl);
    const uColCs = uaFrame.win.getComputedStyle(uColorEl);

    const hostInheritsSet = new Set();
    const hostTracksCurrentColor = new Set();
    const hostScalesWithEm = new Set();
    const diffs = new Map();

    // Snapshot computed values on hostEl & uaEl so removing temp probes never affects reads
    const hSnap = {};
    const uSnap = {};
    const uaFs1 = parseFloat(ucs.getPropertyValue('font-size')) || 16;
    const uaFs2 = parseFloat(uFs32Cs.getPropertyValue('font-size')) || 32;
    const hostFs1 = parseFloat(hcs.getPropertyValue('font-size')) || 16;
    const hostFs2 = parseFloat(hFs32Cs.getPropertyValue('font-size')) || 32;

    for (let i = 0; i < HOST_RESET_SENSITIVE_PROPS.length; i++) {
      const prop = HOST_RESET_SENSITIVE_PROPS[i];
      const hv = hcs.getPropertyValue(prop);
      const uv = ucs.getPropertyValue(prop);
      hSnap[prop] = hv;
      uSnap[prop] = uv;

      if (CURRENT_COLOR_PROPS.has(prop)) {
        const hTracks = hColCs.getPropertyValue(prop) === COLOR_PROBE_RGB;
        const uTracks = uColCs.getPropertyValue(prop) === COLOR_PROBE_RGB;
        if (hTracks) hostTracksCurrentColor.add(prop);
        if (hTracks && uTracks) continue;
        if (!hTracks && uTracks) {
          diffs.set(prop, { uaVal: 'currentcolor', uaComputed: uv, hostComputed: hv });
        } else if (hTracks && !uTracks) {
          // Only seed non-currentColor UA border/outline color if non-trivial
          diffs.set(prop, { uaVal: uv, uaComputed: uv, hostComputed: hv });
        } else if (hv !== uv) {
          diffs.set(prop, { uaVal: uv, uaComputed: uv, hostComputed: hv });
        }
        continue;
      }

      if (isInheritedProp(prop)) {
        const hInh = testInherits(prop, hInhCs, hInhParCs, hFs32Cs);
        const uInh = testInherits(prop, uInhCs, uInhParCs, uFs32Cs);
        if (hInh) hostInheritsSet.add(prop);

        if (uInh && hInh) {
          // Both inherit from parent — root wrapper handles document-level defaults once.
          continue;
        }
        if (uInh && !hInh) {
          // Host reset broke inheritance (e.g. h1..h6 { line-height: 1.2 } or button { text-transform: none })
          diffs.set(prop, { uaVal: 'inherit', uaComputed: uv, hostComputed: hv });
          continue;
        }
        if (prop === 'font-size') {
          const uR1 = uaFs1 / 16;
          const uR2 = uaFs2 / 32;
          const hR1 = hostFs1 / 16;
          const hR2 = hostFs2 / 32;
          const sameRatios = Math.abs(uR1 - hR1) < 0.01 && Math.abs(uR2 - hR2) < 0.01;
          if (!sameRatios) {
            let seedVal = FORM_CONTROL_UA_TAGS.has(tag) ? 'revert' : uv;
            if (!FORM_CONTROL_UA_TAGS.has(tag) && Math.abs(uR1 - uR2) < 0.02 && uR1 > 0) {
              seedVal = formatNum(uR1) + 'em';
            }
            diffs.set(prop, { uaVal: seedVal, uaComputed: uv, hostComputed: hv });
          }
          continue;
        }
        if (prop === 'line-height') {
          // Both do not inherit or UA does not inherit while host inherits (e.g. button/input)
          const hLh = parseFloat(hv);
          const uLh = parseFloat(uv);
          const hNorm = hv === 'normal';
          const uNorm = uv === 'normal';
          if (hNorm && uNorm && !hInh && !uInh) continue;
          if (!hNorm && !uNorm && Math.abs((hLh / hostFs1) - (uLh / uaFs1)) < 0.01 && !hInh) continue;
          const seedVal = FORM_CONTROL_UA_TAGS.has(tag)
            ? 'revert'
            : (uNorm ? 'normal' : (Number.isFinite(uLh) ? formatNum(uLh / uaFs1) : uv));
          diffs.set(prop, { uaVal: seedVal, uaComputed: uv, hostComputed: hv });
          continue;
        }
        // Other inherited props where !uInh (e.g., button font-family/text-align, code font-family, b font-weight)
        if (!hInh && hv === uv) continue;
        let otherSeedVal = uv;
        if (prop === 'font-family') {
          otherSeedVal = FORM_CONTROL_UA_TAGS.has(tag) ? 'revert' : normalizeUaFontFamily(uv, tag);
        }
        diffs.set(prop, { uaVal: otherSeedVal, uaComputed: uv, hostComputed: hv });
        continue;
      }

      // Non-inherited properties
      if (EM_SCALABLE_LENGTH_PROPS.has(prop)) {
        const hv1 = parseFloat(hv);
        const hv2 = parseFloat(hFs32Cs.getPropertyValue(prop));
        if (Number.isFinite(hv1) && Number.isFinite(hv2) && hv1 !== 0 && hostFs1 > 0 && hostFs2 > hostFs1 * 1.1) {
          const hr1 = hv1 / hostFs1;
          const hr2 = hv2 / hostFs2;
          if (Math.abs(hr1 - hr2) < 0.02) {
            hostScalesWithEm.add(prop);
          }
        }
      }
      if (hv === uv) continue;
      let seedVal = uv;
      if (FORM_CONTROL_UA_TAGS.has(tag) && FORM_CONTROL_REVERT_PROPS.has(prop)) {
        seedVal = 'revert';
      } else if (EM_SCALABLE_LENGTH_PROPS.has(prop)) {
        const v1 = parseFloat(uv);
        const v2 = parseFloat(uFs32Cs.getPropertyValue(prop));
        if (Number.isFinite(v1) && Number.isFinite(v2) && v1 !== 0 && uaFs1 > 0 && uaFs2 > uaFs1 * 1.1) {
          const r1 = v1 / uaFs1;
          const r2 = v2 / uaFs2;
          if (Math.abs(r1 - r2) < 0.02) {
            seedVal = formatNum(r1) + 'em';
          }
        }
      }
      diffs.set(prop, { uaVal: seedVal, uaComputed: uv, hostComputed: hv });
    }

    // Check extra currentColor props that may not be in HOST_RESET_SENSITIVE_PROPS
    for (const ccProp of CURRENT_COLOR_PROPS) {
      if (hColCs.getPropertyValue(ccProp) === COLOR_PROBE_RGB) {
        hostTracksCurrentColor.add(ccProp);
      }
    }

    // Clean up temporary probes (keep hostEl/uaEl attached for live getHostComputed on rare props)
    hFs32Wrap.wrapper.remove();
    uFs32Wrap.wrapper.remove();
    hInhWrap.wrapper.remove();
    uInhWrap.wrapper.remove();
    hColWrap.wrapper.remove();
    uColWrap.wrapper.remove();

    hostCache.set(key, {
      el: hostEl,
      cs: hcs,
      snap: hSnap,
      inherits: hostInheritsSet,
      tracksCurrentColor: hostTracksCurrentColor,
      scalesWithEm: hostScalesWithEm
    });
    uaCache.set(key, { el: uaEl, cs: ucs, snap: uSnap });
    diffCache.set(key, diffs);
  }

  function getHostComputed(tag, variant, prop) {
    const key = getKey(tag, variant);
    ensureTag(tag, variant);
    const entry = hostCache.get(key);
    if (Object.prototype.hasOwnProperty.call(entry.snap, prop)) {
      return entry.snap[prop];
    }
    return entry.cs.getPropertyValue(prop);
  }

  function getUaComputed(tag, variant, prop) {
    const key = getKey(tag, variant);
    ensureTag(tag, variant);
    const entry = uaCache.get(key);
    if (Object.prototype.hasOwnProperty.call(entry.snap, prop)) {
      return entry.snap[prop];
    }
    return entry.cs.getPropertyValue(prop);
  }

  function doesHostInherit(tag, variant, prop) {
    const key = getKey(tag, variant);
    ensureTag(tag, variant);
    const entry = hostCache.get(key);
    if (entry.inherits.has(prop)) return true;
    // For inherited props not in HOST_RESET_SENSITIVE_PROPS, assume normal elements inherit
    if (HOST_RESET_SENSITIVE_PROPS.indexOf(prop) === -1 && isInheritedProp(prop)) {
      return tag !== 'button' && tag !== 'input' && tag !== 'select' && tag !== 'textarea';
    }
    return false;
  }

  function hostPropTracksCurrentColor(tag, variant, prop) {
    if (!CURRENT_COLOR_PROPS.has(prop)) return false;
    const key = getKey(tag, variant);
    ensureTag(tag, variant);
    return hostCache.get(key).tracksCurrentColor.has(prop);
  }

  function getHostVsUaDiffs(tag, variant) {
    const key = getKey(tag, variant);
    ensureTag(tag, variant);
    return diffCache.get(key);
  }

  function getHostRootComputed(prop) {
    return hostRootCs.getPropertyValue(prop);
  }

  function getBodyMarginDelta() {
    const sides = ['top', 'right', 'bottom', 'left'];
    const out = {};
    for (let i = 0; i < sides.length; i++) {
      const s = sides[i];
      const prop = 'margin-' + s;
      out[s] = {
        uaVal: uaBodyCs.getPropertyValue(prop) || '0px',
        hostVal: hostBodyCs.getPropertyValue(prop) || '0px'
      };
    }
    return out;
  }

  function getRootUaDiffs() {
    const diffs = new Map();
    const rootProps = ['font-family', 'line-height', 'font-size', 'color', 'tab-size', 'direction', 'writing-mode'];
    for (let i = 0; i < rootProps.length; i++) {
      const prop = rootProps[i];
      const hv = hostBodyCs.getPropertyValue(prop);
      const uv = uaBodyCs.getPropertyValue(prop);
      if (hv !== uv) {
        let seedVal = uv;
        if (prop === 'line-height' && uv === 'normal') {
          seedVal = 'normal';
        } else if (prop === 'font-family') {
          seedVal = normalizeUaFontFamily(uv, 'body');
        }
        diffs.set(prop, { uaVal: seedVal, uaComputed: uv, hostComputed: hv });
      }
    }
    return diffs;
  }

  function normalizePropValueForCompare(tag, variant, prop, rawVal) {
    if (!rawVal || rawVal.indexOf('var(') !== -1 || rawVal.indexOf('calc(') !== -1 || rawVal.indexOf('env(') !== -1) {
      return null;
    }
    if (rawVal === 'initial' || rawVal === 'unset' || rawVal === 'inherit' || rawVal === 'revert') {
      return rawVal;
    }
    ensureTag(tag, variant);
    const probe = makeProbeEl(hostFrame.doc, tag, variant);
    probe.style.setProperty(prop, rawVal);
    hostFrame.root.appendChild(probe);
    const comp = hostFrame.win.getComputedStyle(probe).getPropertyValue(prop);
    probe.remove();
    return comp;
  }

  function matchesHostDefault(tag, variant, prop, rawVal) {
    if (!rawVal || rawVal.indexOf('var(') !== -1) return false;
    // Never elide an explicit literal color against a host default that is `currentcolor`
    if (hostPropTracksCurrentColor(tag, variant, prop)) {
      const low = rawVal.toLowerCase();
      return low === 'currentcolor' || low === 'initial' || low === 'unset';
    }
    const key = getKey(tag, variant);
    ensureTag(tag, variant);
    // Never elide a fixed px/rem length against an em-scaled host default (e.g. classic.css p{margin:1em} vs margin-top:16px on 14.4px p)
    if (hostCache.get(key).scalesWithEm.has(prop)) {
      const low = rawVal.trim().toLowerCase();
      if (low !== 'initial' && low !== 'unset' && !/^-?(?:\d+(?:\.\d+)?|\.\d+)em$/.test(low)) {
        return false;
      }
    }
    const hostComp = getHostComputed(tag, variant, prop);
    if (rawVal === hostComp) return true;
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

  function destroy() {
    if (hostFrame.node) {
      const p = SAFE_DOM.parentNode(hostFrame.node);
      if (p) SAFE_DOM.removeChild(p, hostFrame.node);
    }
    if (uaFrame.node) {
      const p = SAFE_DOM.parentNode(uaFrame.node);
      if (p) SAFE_DOM.removeChild(p, uaFrame.node);
    }
  }

  return {
    getHostComputed,
    getUaComputed,
    doesHostInherit,
    hostPropTracksCurrentColor,
    getHostVsUaDiffs,
    getHostRootComputed,
    getBodyMarginDelta,
    getRootUaDiffs,
    matchesHostDefault,
    normalizePropValueForCompare,
    destroy
  };
}

// ===== match-cascade.js =====

// OHC Compiler - DOM Enumeration, Selector Matching, Cascade Winner Resolution & Reveal Fixup

const SKIP_TAGS = new Set([
  'script', 'style', 'link', 'meta', 'base', 'title', 'noscript', 'template',
  'iframe', 'foreignobject', 'applet', 'frame', 'frameset'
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
  const tag = SAFE_DOM.tagName(el).toLowerCase();
  if (sel.pseudoElement) {
    if (INPUT_ONLY_PE_RE.test(sel.pseudoElement) && !FORM_CONTROL_TAGS.has(tag)) {
      return false;
    }
    if (sel.pseudoElement.toLowerCase() === '::backdrop' && tag !== 'dialog' && !SAFE_DOM.hasAttr(el, 'popover')) {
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
  const body = SAFE_DOM.body(document);
  if (!body) return { elements, elSet, svgOwnerMap };

  function walk(node, owningSvg) {
    const children = SAFE_DOM.children(node);
    if (!children) return;
    for (let i = 0; i < children.length; i++) {
      const el = children[i];
      const tag = SAFE_DOM.tagName(el).toLowerCase();
      if (SKIP_TAGS.has(tag)) continue;
      if (SAFE_DOM.hasAttr(el, 'data-ohc-host') || SAFE_DOM.hasAttr(el, 'data-ohc-harness')) continue;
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
      isVarShorthand: true,
      covered: sh.covered.slice()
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

function findCtxAncestors(subjectEl, analyzed, rootSentinel) {
  const ancSel = analyzed.staticAncestorSelector;
  const comb = analyzed.directCombinator;
  const docEl = SAFE_DOM.docEl(document);
  const bodyEl = SAFE_DOM.body(document);
  const out = [];
  const seen = new Set();
  function add(el) {
    const mapped = (el === docEl || el === bodyEl) ? rootSentinel : el;
    if (!seen.has(mapped)) {
      seen.add(mapped);
      out.push(mapped);
    }
  }
  try {
    if (comb === '>') {
      const p = SAFE_DOM.parentEl(subjectEl);
      if (p && SAFE_DOM.matches(p, ancSel)) add(p);
      return out;
    }
    if (comb === '+') {
      const prev = SAFE_DOM.prevElSib(subjectEl);
      if (prev && SAFE_DOM.matches(prev, ancSel)) add(prev);
      return out;
    }
    if (comb === '~') {
      let prev = SAFE_DOM.prevElSib(subjectEl);
      while (prev) {
        if (SAFE_DOM.matches(prev, ancSel)) add(prev);
        prev = SAFE_DOM.prevElSib(prev);
      }
      return out;
    }
    if (analyzed.relation === ' ') {
      let cur = SAFE_DOM.parentEl(subjectEl);
      while (cur) {
        if (SAFE_DOM.matches(cur, ancSel)) add(cur);
        cur = SAFE_DOM.parentEl(cur);
      }
      return out;
    }
    if (analyzed.relation === '+desc' || analyzed.relation === '~desc') {
      let cur = SAFE_DOM.parentEl(subjectEl);
      while (cur && cur !== docEl) {
        let sib = SAFE_DOM.prevElSib(cur);
        if (analyzed.relation === '+desc') {
          if (sib && SAFE_DOM.matches(sib, ancSel)) add(sib);
        } else {
          while (sib) {
            if (SAFE_DOM.matches(sib, ancSel)) add(sib);
            sib = SAFE_DOM.prevElSib(sib);
          }
        }
        cur = SAFE_DOM.parentEl(cur);
      }
      return out;
    }
  } catch (e) {
    return out;
  }
  return out;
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
    // all matched mediaKey (including '' base and band-exact queries) -> Map<targetKey, WinnerMap>
    byMedia: new Map(),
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

function matchAndCollectCascade(styleRules, mediaEvalMap, bands, bodyInfo, options, reportData, urlTracker) {
  const rootSentinel = { __isRootSentinel: true };
  const docEl = SAFE_DOM.docEl(document);
  const bodyEl = SAFE_DOM.body(document);
  const htmlRec = createElementRecord(docEl, -2, false, null);
  const bodyRec = createElementRecord(bodyEl, -1, false, null);
  const elRecords = new Map();
  const orderedRecords = [];

  // Detect RTL / vertical writing mode on html, body, or any subtree (H2)
  const htmlCs = docEl ? SAFE_DOM.getComputedStyle(window, docEl) : null;
  const bodyCs = bodyEl ? SAFE_DOM.getComputedStyle(window, bodyEl) : null;
  const htmlDirAttr = (SAFE_DOM.getAttr(docEl, 'dir') || '').trim().toLowerCase();
  const bodyDirAttr = (SAFE_DOM.getAttr(bodyEl, 'dir') || '').trim().toLowerCase();
  const docRtl = Boolean(
    htmlDirAttr === 'rtl' ||
    bodyDirAttr === 'rtl' ||
    (htmlCs && (htmlCs.direction === 'rtl' || (htmlCs.writingMode && !htmlCs.writingMode.startsWith('horizontal')))) ||
    (bodyCs && (bodyCs.direction === 'rtl' || (bodyCs.writingMode && !bodyCs.writingMode.startsWith('horizontal'))))
  );

  for (let i = 0; i < bodyInfo.elements.length; i++) {
    const el = bodyInfo.elements[i];
    const owningSvg = bodyInfo.svgOwnerMap.get(el) || null;
    const rec = createElementRecord(el, i, Boolean(owningSvg), owningSvg);
    elRecords.set(el, rec);
    orderedRecords.push(rec);
  }

  const allTargetsForUniversal = [htmlRec, bodyRec].concat(orderedRecords);
  const scratchEl = SAFE_DOM.createElement(document, 'div');
  const scratchStyle = SAFE_DOM.style(scratchEl);

  // Track which elements have RTL direction or vertical writing-mode (H2)
  const rtlEls = new Set();
  if (docRtl) {
    if (docEl) rtlEls.add(docEl);
    if (bodyEl) rtlEls.add(bodyEl);
    for (let i = 0; i < orderedRecords.length; i++) rtlEls.add(orderedRecords[i].el);
  } else {
    let rtlNodes = [];
    try {
      rtlNodes = SAFE_DOM.docQSA(document, '[dir="rtl" i], [dir="auto" i]');
    } catch (e) {
      rtlNodes = SAFE_DOM.docQSA(document, '[dir="rtl"], [dir="RTL"]');
    }
    for (let i = 0; i < rtlNodes.length; i++) {
      rtlEls.add(rtlNodes[i]);
      const desc = SAFE_DOM.elQSA(rtlNodes[i], '*');
      for (let j = 0; j < desc.length; j++) rtlEls.add(desc[j]);
    }
    // Also detect CSS-only direction: rtl or vertical writing-mode in rules
    const hasCssDirOrWm = styleRules.some(r => r.declarations.some(d =>
      (d.prop === 'direction' && d.value.toLowerCase() === 'rtl') ||
      (d.prop === 'writing-mode' && !d.value.toLowerCase().startsWith('horizontal'))
    ));
    if (hasCssDirOrWm) {
      for (let i = 0; i < orderedRecords.length; i++) {
        const el = orderedRecords[i].el;
        if (rtlEls.has(el)) continue;
        const cs = SAFE_DOM.getComputedStyle(window, el);
        if (cs && (cs.direction === 'rtl' || (cs.writingMode && !cs.writingMode.startsWith('horizontal')))) {
          rtlEls.add(el);
        }
      }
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
          nodes = SAFE_DOM.docQSA(document, sel.staticSelector);
        } catch (e) {
          continue;
        }
        if (!nodes || nodes.length === 0) continue;
        matchedRecs = [];
        for (let n = 0; n < nodes.length; n++) {
          const el = nodes[n];
          if (el === docEl) matchedRecs.push(htmlRec);
          else if (el === bodyEl) matchedRecs.push(bodyRec);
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
        let targetKeys;

        if (sel.kind === 'ctx') {
          if (rec === htmlRec || rec === bodyRec) continue;
          const ancEls = findCtxAncestors(rec.el, sel, rootSentinel);
          if (ancEls.length === 0) continue;
          const comb = sel.directCombinator || ' ';
          targetKeys = [];
          for (let aIdx = 0; aIdx < ancEls.length; aIdx++) {
            const ancEl = ancEls[aIdx];
            const ancId = getAncId(ancEl);
            const tKey = 'ctx:' + ancId + '|' + sel.ancestorDynamicChain + '|' + comb + '|' + (sel.subjectDynamicChain || '') + (sel.pseudoElement || '');
            if (!rec.ctxMeta.has(tKey)) {
              rec.ctxMeta.set(tKey, {
                ancEl,
                ancDyn: sel.ancestorDynamicChain,
                comb,
                subjectSuffix: (sel.subjectDynamicChain || '') + (sel.pseudoElement || '')
              });
            }
            targetKeys.push(tKey);
          }
        } else {
          targetKeys = [sel.target];
        }

        let mMap = rec.byMedia.get(rule.mediaKey);
        if (!mMap) {
          mMap = new Map();
          rec.byMedia.set(rule.mediaKey, mMap);
        }

        for (let tkIdx = 0; tkIdx < targetKeys.length; tkIdx++) {
          const targetKey = targetKeys[tkIdx];
          const wByMedia = getOrCreateTarget(mMap, targetKey);
          for (let d = 0; d < rule.declarations.length; d++) {
            const decl = rule.declarations[d];
            const prio = makePriority(decl.important, false, rule.layerRank, sel.specificity, rule.order, d);

            applyDeclarationToWinners(wByMedia, decl.prop, decl.value, decl.important, prio, decl.isVarShorthand, decl.coveredLonghands, isRtl);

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
  }

  // Apply inline style="" attributes to body, html, and all body elements
  const explicitBaseUrl = (options && typeof options.baseUrl === 'string' && /^https?:\/\//i.test(options.baseUrl.trim()))
    ? options.baseUrl.trim()
    : null;
  const inlineRecords = [htmlRec, bodyRec].concat(orderedRecords);
  let inlineOrderBase = styleRules.length + 10000;
  for (let i = 0; i < inlineRecords.length; i++) {
    const rec = inlineRecords[i];
    const el = rec.el;
    if (!el) continue;
    const rawStyleAttr = SAFE_DOM.getAttr(el, 'style');
    if (!rawStyleAttr || !rawStyleAttr.trim()) continue;
    const elStyle = SAFE_DOM.style(el);
    if (!elStyle) continue;
    const decls = extractDeclarations(elStyle, scratchStyle, rawStyleAttr);
    if (decls.length === 0) continue;
    for (let d = 0; d < decls.length; d++) {
      if (decls[d] && decls[d].value) {
        decls[d].value = normalizeAndTrackCssValueUrls(decls[d].value, explicitBaseUrl, urlTracker);
      }
    }
    const isRtl = rtlEls.has(el);
    const ruleOrder = ++inlineOrderBase;
    let baseMediaMap = rec.byMedia.get('');
    if (!baseMediaMap) {
      baseMediaMap = new Map();
      rec.byMedia.set('', baseMediaMap);
    }
    const wBaseMedia = getOrCreateTarget(baseMediaMap, 'self');
    for (let d = 0; d < decls.length; d++) {
      const decl = decls[d];
      const prio = makePriority(decl.important, true, Infinity, [0, 0, 0], ruleOrder, d);
      applyDeclarationToWinners(wBaseMedia, decl.prop, decl.value, decl.important, prio, decl.isVarShorthand, decl.coveredLonghands, isRtl);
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
        matchesStripped = SAFE_DOM.matches(rec.el, cand.probeSel);
        if (matchesStripped) matchesOrig = SAFE_DOM.matches(rec.el, cand.origSel);
      } catch (e) {
        continue;
      }
      if (!matchesStripped || matchesOrig) continue;

      const isRtl = rtlEls.has(rec.el);
      let revMediaMap = rec.byMedia.get(cand.rule.mediaKey);
      if (!revMediaMap) {
        revMediaMap = new Map();
        rec.byMedia.set(cand.rule.mediaKey, revMediaMap);
      }
      const wRevMedia = getOrCreateTarget(revMediaMap, 'self');
      for (let d = 0; d < cand.rule.declarations.length; d++) {
        const decl = cand.rule.declarations[d];
        if (!REVEAL_PROPS.has(decl.prop)) continue;
        const prio = makePriority(decl.important, false, cand.rule.layerRank, cand.specificity, cand.rule.order, d);
        applyDeclarationToWinners(wRevMedia, decl.prop, decl.value, decl.important, prio, decl.isVarShorthand, decl.coveredLonghands, isRtl);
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

// ===== resolve-special.js =====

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
      const m = matchCssRemAt(val, i);
      if (m) {
        const num = parseFloat(m.numStr);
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
          i += m.totalLen;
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
    const pct = /^((?:\d+(?:\.\d+)?|\.\d+))%$/.exec(val.trim());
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

// ===== oxygen-compat.js =====

// OHC Compiler - Oxygen 6.2 Round-Trip Compatibility & Fallback Routing (Work Item C)

const OXY_FLEX_DROPPED_PROPS = new Set([
  'flex-direction', 'justify-content', 'align-items', 'align-content'
]);

const OXY_GRID_DROPPED_PROPS = new Set([
  'grid-template-columns', 'grid-template-rows', 'grid-template-areas',
  'grid-auto-columns', 'grid-auto-rows', 'grid-auto-flow',
  'justify-items', 'justify-content', 'align-items', 'align-content'
]);

const OXY_FLEX_ALIGN_PROPS = new Set([
  'align-items', 'align-self', 'justify-content', 'justify-items', 'justify-self',
  'place-items', 'place-self', 'place-content'
]);

const OXY_BG_IMAGE_PROPS = new Set([
  'background-image', 'background', 'mask-image', '-webkit-mask-image'
]);

const OXY_WRAPPED_FORM_TAGS = new Set(['input', 'select', 'textarea']);
const OXY_LTR_HARDCODED_INSET_PROPS = new Set(['inset-inline', 'inset-inline-start', 'inset-inline-end']);

function hasNestedCalc(val) {
  if (!val || val.indexOf('calc(') === -1) return false;
  let i = 0;
  const len = val.length;
  let calcDepth = 0;
  const parenStack = [];
  while (i < len) {
    const ch = val[i];
    if (ch === '"' || ch === "'") { i = skipString(val, i); continue; }
    if ((ch === 'c' || ch === 'C') && val.slice(i, i + 5).toLowerCase() === 'calc(' &&
        (i === 0 || !/[a-zA-Z0-9_-]/.test(val[i - 1]))) {
      if (calcDepth > 0) return true;
      calcDepth++;
      parenStack.push(true);
      i += 5;
      continue;
    }
    if (ch === '(') {
      parenStack.push(false);
    } else if (ch === ')') {
      if (parenStack.pop() && calcDepth > 0) calcDepth--;
    }
    i++;
  }
  return false;
}

function getDirectWrappedFormControls(el) {
  const out = [];
  const children = SAFE_DOM.children(el);
  if (!children) return out;
  for (let i = 0; i < children.length; i++) {
    const child = children[i];
    const ct = SAFE_DOM.tagName(child).toLowerCase();
    if (OXY_WRAPPED_FORM_TAGS.has(ct)) out.push(child);
  }
  return out;
}

function isFlexDisplayVal(d) {
  return d === 'flex' || d === 'inline-flex';
}

function isGridDisplayVal(d) {
  return d === 'grid' || d === 'inline-grid';
}

function getEffectiveSelfDisplay(fin, b, hostDefaults) {
  const sm = fin.bandMaps[b] ? fin.bandMaps[b].get('self') : null;
  if (sm && sm.has('display')) {
    return (sm.get('display').value || '').trim().toLowerCase();
  }
  if (!fin.isRoot && !fin.isSvgDescendant && hostDefaults) {
    return (hostDefaults.getHostComputed(fin.tag, fin.inputType, 'display') || '').trim().toLowerCase();
  }
  return 'block';
}

function hasUnsafeSvgDataUrl(val) {
  if (!val || val.indexOf('data:image/svg+xml') === -1) return false;
  // Oxygen strips outer quotes in url("data:image/svg+xml,...") inside selectors.css,
  // which breaks any non-base64 SVG data URI containing spaces, quotes, or parens.
  let found = false;
  scanSvgDataUrls(val, (hit) => {
    const inner = hit.unquotedInner || '';
    if (/;base64,/i.test(inner)) return false;
    if (/[\s'"()<>]/.test(inner)) {
      found = true;
      return true;
    }
    return false;
  });
  return found;
}

function moveWholePropsToLeftover(fin, bands, propsToMove, reason, stats) {
  if (!propsToMove || propsToMove.size === 0) return;
  if (!fin.compressedLeftover) fin.compressedLeftover = [];

  let movedCount = 0;
  for (let b = 0; b < bands.length; b++) {
    const tMap = fin.compressedBands[b];
    if (!tMap || tMap.size === 0) continue;
    const mediaKey = b === 0 ? '' : ('(max-width: ' + bands[b].maxWidth + 'px)');
    const tKeys = Array.from(tMap.keys()).sort(compareTargetKeysForEmit);

    for (let ti = 0; ti < tKeys.length; ti++) {
      const tKey = tKeys[ti];
      const pMap = tMap.get(tKey);
      if (!pMap || pMap.size === 0) continue;
      const pNames = Array.from(pMap.keys()).sort();
      for (let pi = 0; pi < pNames.length; pi++) {
        const prop = pNames[pi];
        if (!propsToMove.has(prop)) continue;
        const entry = pMap.get(prop);
        pMap.delete(prop);
        fin.compressedLeftover.push({
          targetKey: tKey,
          mediaKey,
          prop,
          value: entry.value,
          important: Boolean(entry.important),
          isVarShorthand: Boolean(entry.isVarShorthand),
          afterShorthand: Boolean(entry.afterShorthand)
        });
        movedCount++;
      }
      if (pMap.size === 0) tMap.delete(tKey);
    }
  }

  if (movedCount > 0 && stats) {
    stats.totalDeclarations += movedCount;
    stats.byReason[reason] = (stats.byReason[reason] || 0) + movedCount;
  }
}

function getBaseTargetKeyForBorder(tKey) {
  if (tKey === 'self') return 'self';
  const peIdx = tKey.indexOf('::');
  if (peIdx !== -1) {
    return 'self' + tKey.slice(peIdx);
  }
  return 'self';
}

function applyOxygenCompatToFin(fin, bands, hostDefaults, stats) {
  if (!fin || !fin.compressedBands || fin.isSvgDescendant) return;

  const displays = bands.map((_, b) => getEffectiveSelfDisplay(fin, b, hostDefaults));

  // 1. C.4a: Flex/grid container properties on display:none (or non-flex/non-grid) rules
  // Oxygen drops flex-direction/justify-content/align-items/grid-template-* whenever display is none or mismatched.
  const flexGridPropsToRoute = new Set();

  for (let b = 0; b < bands.length; b++) {
    const cSelf = fin.compressedBands[b].get('self');
    const disp = displays[b];

    // If transitioning INTO flex or grid at breakpoint b > 0 from a non-flex/non-grid wider band,
    // re-emit active flex/grid props in this band so Oxygen keeps them natively when possible.
    if (b > 0) {
      const bSelf = fin.bandMaps[b].get('self');
      if (bSelf) {
        if (isFlexDisplayVal(disp) && !isFlexDisplayVal(displays[b - 1])) {
          let targetSelf = cSelf;
          for (const fp of OXY_FLEX_DROPPED_PROPS) {
            if (bSelf.has(fp) && !(targetSelf && targetSelf.has(fp))) {
              if (!targetSelf) { targetSelf = new Map(); fin.compressedBands[b].set('self', targetSelf); }
              const e = bSelf.get(fp);
              targetSelf.set(fp, { value: e.value, important: Boolean(e.important), isVarShorthand: Boolean(e.isVarShorthand), afterShorthand: Boolean(e.afterShorthand) });
            }
          }
          if (bSelf.has('flex-wrap') && bSelf.get('flex-wrap').value !== 'nowrap' && !(targetSelf && targetSelf.has('flex-wrap'))) {
            if (!targetSelf) { targetSelf = new Map(); fin.compressedBands[b].set('self', targetSelf); }
            const e = bSelf.get('flex-wrap');
            targetSelf.set('flex-wrap', { value: e.value, important: Boolean(e.important), isVarShorthand: Boolean(e.isVarShorthand), afterShorthand: Boolean(e.afterShorthand) });
          }
        }
        if (isGridDisplayVal(disp) && !isGridDisplayVal(displays[b - 1])) {
          let targetSelf = fin.compressedBands[b].get('self');
          for (const gp of OXY_GRID_DROPPED_PROPS) {
            if (bSelf.has(gp) && !(targetSelf && targetSelf.has(gp))) {
              if (!targetSelf) { targetSelf = new Map(); fin.compressedBands[b].set('self', targetSelf); }
              const e = bSelf.get(gp);
              targetSelf.set(gp, { value: e.value, important: Boolean(e.important), isVarShorthand: Boolean(e.isVarShorthand), afterShorthand: Boolean(e.afterShorthand) });
            }
          }
        }
      }
    }

    // Any flex/grid container property emitted on a display:none band is dropped by Oxygen;
    // route the whole property for this class to leftoverCss so hidden & revealed states both survive.
    const curSelf = fin.compressedBands[b].get('self');
    if (curSelf && disp === 'none') {
      for (const prop of curSelf.keys()) {
        if (OXY_FLEX_DROPPED_PROPS.has(prop) || OXY_GRID_DROPPED_PROPS.has(prop)) {
          flexGridPropsToRoute.add(prop);
        }
      }
    }
  }

  if (flexGridPropsToRoute.size > 0) {
    moveWholePropsToLeftover(fin, bands, flexGridPropsToRoute, 'flexGridOnDisplayNone', stats);
  }

  // 2. C.4b: Re-emit active flex-wrap when a breakpoint rule emits flex-direction
  // (Oxygen emits `flex-flow: <direction>`, which implicitly resets `flex-wrap: nowrap`).
  for (let b = 1; b < bands.length; b++) {
    for (const [tKey, cMap] of fin.compressedBands[b].entries()) {
      if (!cMap.has('flex-direction') || cMap.has('flex-wrap')) continue;
      const bMap = fin.bandMaps[b].get(tKey);
      const activeWrap = bMap ? bMap.get('flex-wrap') : null;
      if (activeWrap && activeWrap.value && activeWrap.value !== 'nowrap' && activeWrap.value !== 'initial') {
        cMap.set('flex-wrap', {
          value: activeWrap.value,
          important: Boolean(activeWrap.important),
          isVarShorthand: Boolean(activeWrap.isVarShorthand),
          afterShorthand: Boolean(activeWrap.afterShorthand)
        });
      }
    }
  }

  // 3. C.7a: Complete border triples (width + style + color) on every band & target
  // Oxygen silently drops border-{side}-style and border-{side}-color unless width & style are in the same rule.
  const incompleteBorderProps = new Set();
  for (let b = 0; b < bands.length; b++) {
    for (const [tKey, cMap] of fin.compressedBands[b].entries()) {
      if (cMap.has('border')) continue;
      const baseKey = getBaseTargetKeyForBorder(tKey);
      const baseMap = fin.bandMaps[b].get(baseKey);

      for (let s = 0; s < BORDER_SIDES.length; s++) {
        const side = BORDER_SIDES[s];
        if (cMap.has('border-' + side)) continue;
        const wProp = 'border-' + side + '-width';
        const sProp = 'border-' + side + '-style';
        const cProp = 'border-' + side + '-color';
        const hasW = cMap.has(wProp);
        const hasS = cMap.has(sProp);
        const hasC = cMap.has(cProp);
        if (!hasS && !hasC) continue;
        if (hasW && hasS) continue;

        const baseW = baseMap && baseMap.has(wProp)
          ? baseMap.get(wProp).value
          : (baseKey === 'self' && !fin.isRoot ? hostDefaults.getHostComputed(fin.tag, fin.inputType, wProp) : null);
        const baseS = baseMap && baseMap.has(sProp)
          ? baseMap.get(sProp).value
          : (baseKey === 'self' && !fin.isRoot ? hostDefaults.getHostComputed(fin.tag, fin.inputType, sProp) : null);

        const effW = hasW ? cMap.get(wProp).value : baseW;
        const effS = hasS ? cMap.get(sProp).value : baseS;
        const isZeroW = !effW || effW === '0px' || effW === '0' || effW === 'initial';
        const isNoneS = !effS || effS === 'none' || effS === 'hidden' || effS === 'initial';

        if (!hasW && !hasS && hasC && (isZeroW || isNoneS)) {
          // Pure border-*-color on a 0px/none side is an invisible no-op
          cMap.delete(cProp);
          continue;
        }

        const refEntry = cMap.get(sProp) || cMap.get(cProp);
        const canComplete =
          effW && !isZeroW && effW.indexOf('var(') === -1 &&
          effS && !isNoneS && effS.indexOf('var(') === -1;

        if (canComplete) {
          if (!hasW) {
            cMap.set(wProp, { value: effW, important: Boolean(refEntry && refEntry.important), isVarShorthand: false, afterShorthand: false });
          }
          if (!hasS) {
            cMap.set(sProp, { value: effS, important: Boolean(refEntry && refEntry.important), isVarShorthand: false, afterShorthand: false });
          }
          if (!hasC && baseMap && baseMap.has(cProp)) {
            const bc = baseMap.get(cProp);
            cMap.set(cProp, { value: bc.value, important: Boolean(refEntry && refEntry.important), isVarShorthand: false, afterShorthand: false });
          }
        } else {
          // Cannot statically complete width+style -> route side's border props to leftoverCss
          if (hasW) incompleteBorderProps.add(wProp);
          if (hasS) incompleteBorderProps.add(sProp);
          if (hasC) incompleteBorderProps.add(cProp);
        }
      }
    }
  }
  if (incompleteBorderProps.size > 0) {
    moveWholePropsToLeftover(fin, bands, incompleteBorderProps, 'incompleteBorder', stats);
  }

  // 4. General Oxygen-unsafe property fallback router (moves WHOLE property across bands/targets to leftoverCss)
  const flexAlignToRoute = new Set();
  const svgBgToRoute = new Set();
  const emptyVarFbToRoute = new Set();
  const nestedCalcToRoute = new Set();
  const rtlInsetToRoute = new Set();

  for (let b = 0; b < bands.length; b++) {
    for (const [, cMap] of fin.compressedBands[b].entries()) {
      for (const [prop, entry] of cMap.entries()) {
        const val = entry && entry.value ? String(entry.value) : '';
        if (!val) continue;

        if (fin.isRtl && OXY_LTR_HARDCODED_INSET_PROPS.has(prop)) {
          rtlInsetToRoute.add(prop);
          continue;
        }
        if (OXY_FLEX_ALIGN_PROPS.has(prop) && /\bflex-(?:start|end)\b/i.test(val)) {
          flexAlignToRoute.add(prop);
          continue;
        }
        if (OXY_BG_IMAGE_PROPS.has(prop) && hasUnsafeSvgDataUrl(val)) {
          svgBgToRoute.add(prop);
          continue;
        }
        if (/var\(\s*--[a-zA-Z0-9_-]+\s*,\s*\)/.test(val)) {
          emptyVarFbToRoute.add(prop);
          continue;
        }
        if (hasNestedCalc(val)) {
          nestedCalcToRoute.add(prop);
          continue;
        }
      }
    }
  }

  // 5. C.7: Flex/grid containers with direct <input>/<select>/<textarea> children:
  // Oxygen wraps bare form controls in <div class="oxy-text">, breaking flex/grid item status.
  if (!fin.isRoot && fin.el && displays.some(d => isFlexDisplayVal(d) || isGridDisplayVal(d))) {
    const wrappedCtrls = getDirectWrappedFormControls(fin.el);
    if (wrappedCtrls.length > 0) {
      fin.wrappedFormControlChildren = wrappedCtrls;
      fin.needsFormControlWrapperContents = true;
      if (stats) {
        stats.totalDeclarations += 1;
        stats.byReason.formControlFlexWrapper = (stats.byReason.formControlFlexWrapper || 0) + 1;
      }
    }
  }

  // 6. C.7: Sibling ctx rules (~ / +) whose anchor is a wrapped form control (<input>/<select>/<textarea>):
  // Oxygen wraps <input> in <div class="oxy-text"><input></div>, breaking direct `~` / `+` sibling matching.
  // Route those ctx rules to leftoverCss where emit-css.js emits `:is(.anc:checked, .oxy-text:has(> .anc:checked)) ~ .subj`.
  if (fin.ctxMeta && fin.ctxMeta.size > 0) {
    let routedCtx = 0;
    for (let b = 0; b < bands.length; b++) {
      const tMap = fin.compressedBands[b];
      if (!tMap) continue;
      const mediaKey = b === 0 ? '' : ('(max-width: ' + bands[b].maxWidth + 'px)');
      for (const [tKey, pMap] of Array.from(tMap.entries())) {
        if (!tKey.startsWith('ctx:')) continue;
        const meta = fin.ctxMeta.get(tKey);
        if (!meta || (meta.comb !== '~' && meta.comb !== '+')) continue;
        const ancTag = meta.ancEl ? SAFE_DOM.tagName(meta.ancEl).toLowerCase() : '';
        if (!OXY_WRAPPED_FORM_TAGS.has(ancTag)) continue;
        meta.wrapFormControlSibling = true;
        if (!fin.compressedLeftover) fin.compressedLeftover = [];
        for (const [prop, entry] of pMap.entries()) {
          fin.compressedLeftover.push({
            targetKey: tKey,
            mediaKey,
            prop,
            value: entry.value,
            important: Boolean(entry.important),
            isVarShorthand: Boolean(entry.isVarShorthand),
            afterShorthand: Boolean(entry.afterShorthand)
          });
          routedCtx++;
        }
        tMap.delete(tKey);
      }
    }
    if (routedCtx > 0 && stats) {
      stats.totalDeclarations += routedCtx;
      stats.byReason.formControlSiblingCtx = (stats.byReason.formControlSiblingCtx || 0) + routedCtx;
    }
  }

  if (flexAlignToRoute.size > 0) {
    moveWholePropsToLeftover(fin, bands, flexAlignToRoute, 'flexAlignmentKeyword', stats);
  }
  if (svgBgToRoute.size > 0) {
    moveWholePropsToLeftover(fin, bands, svgBgToRoute, 'svgDataUriBackground', stats);
  }
  if (emptyVarFbToRoute.size > 0) {
    moveWholePropsToLeftover(fin, bands, emptyVarFbToRoute, 'emptyVarFallback', stats);
  }
  if (nestedCalcToRoute.size > 0) {
    moveWholePropsToLeftover(fin, bands, nestedCalcToRoute, 'nestedCalc', stats);
  }
  if (rtlInsetToRoute.size > 0) {
    moveWholePropsToLeftover(fin, bands, rtlInsetToRoute, 'rtlLogicalInset', stats);
  }
}

function applyOxygenRoundTripCompat(rootFin, allFins, bands, hostDefaults, reportData) {
  const stats = {
    totalDeclarations: 0,
    byReason: {}
  };

  applyOxygenCompatToFin(rootFin, bands, hostDefaults, stats);
  for (let i = 0; i < allFins.length; i++) {
    applyOxygenCompatToFin(allFins[i], bands, hostDefaults, stats);
  }

  if (reportData) {
    reportData.oxygenFallbacks = stats;
  }
}

// ===== canonicalize.js =====

// OHC Compiler - Provably-Equivalent CSS Canonicalization & Dead-Declaration Pruning (CSS-A)

const NAMED_COLOR_TO_RGB = {
  black: 'rgb(0, 0, 0)',
  white: 'rgb(255, 255, 255)',
  red: 'rgb(255, 0, 0)',
  lime: 'rgb(0, 255, 0)',
  blue: 'rgb(0, 0, 255)',
  yellow: 'rgb(255, 255, 0)',
  cyan: 'rgb(0, 255, 255)',
  aqua: 'rgb(0, 255, 255)',
  magenta: 'rgb(255, 0, 255)',
  fuchsia: 'rgb(255, 0, 255)',
  silver: 'rgb(192, 192, 192)',
  gray: 'rgb(128, 128, 128)',
  grey: 'rgb(128, 128, 128)',
  maroon: 'rgb(128, 0, 0)',
  olive: 'rgb(128, 128, 0)',
  green: 'rgb(0, 128, 0)',
  purple: 'rgb(128, 0, 128)',
  teal: 'rgb(0, 128, 128)',
  navy: 'rgb(0, 0, 128)',
  orange: 'rgb(255, 165, 0)'
};

const STANDALONE_COLOR_PROPS = new Set([
  'color', 'background-color',
  'border-top-color', 'border-right-color', 'border-bottom-color', 'border-left-color',
  'border-color', 'outline-color', 'text-decoration-color', 'accent-color', 'caret-color',
  'fill', 'stroke', 'column-rule-color', '-webkit-text-fill-color', '-webkit-text-stroke-color'
]);

const SKIP_ZERO_UNIT_PROPS = new Set([
  'content', 'font-family', 'flex', 'flex-basis', 'animation', 'animation-name',
  'animation-duration', 'animation-delay', 'transition', 'transition-property',
  'transition-duration', 'transition-delay', 'counter-reset', 'counter-increment',
  'quotes', 'grid-template-areas', 'grid-area', 'will-change', 'z-index', 'order',
  'font-weight', 'line-height', 'opacity', 'zoom', 'scale'
]);

const TIME_CANON_PROPS = new Set([
  'transition', 'transition-duration', 'transition-delay',
  'animation', 'animation-duration', 'animation-delay'
]);

function rgbToShortHex(r, g, b) {
  const cr = Math.max(0, Math.min(255, Math.round(r)));
  const cg = Math.max(0, Math.min(255, Math.round(g)));
  const cb = Math.max(0, Math.min(255, Math.round(b)));
  const hr = cr.toString(16).padStart(2, '0');
  const hg = cg.toString(16).padStart(2, '0');
  const hb = cb.toString(16).padStart(2, '0');
  if (hr[0] === hr[1] && hg[0] === hg[1] && hb[0] === hb[1]) {
    return '#' + hr[0] + hg[0] + hb[0];
  }
  return '#' + hr + hg + hb;
}

function normalizeCssAlpha(rawAlpha) {
  let s = String(rawAlpha || '').trim();
  let num;
  if (s.endsWith('%')) {
    const pct = parseFloat(s.slice(0, -1));
    if (!Number.isFinite(pct)) return null;
    num = pct / 100;
  } else {
    num = parseFloat(s);
    if (!Number.isFinite(num)) return null;
  }
  num = Math.max(0, Math.min(1, num));
  if (num <= 0) return '0';
  if (num >= 1) return '1';
  const rounded = parseFloat(num.toFixed(4));
  let out = String(rounded);
  if (out.startsWith('0.')) out = out.slice(1);
  return out;
}

function hslToRgbChannels(hDeg, sPct, lPct) {
  const h = (((hDeg % 360) + 360) % 360) / 360;
  const s = Math.max(0, Math.min(100, sPct)) / 100;
  const l = Math.max(0, Math.min(100, lPct)) / 100;
  if (s === 0) {
    const v = Math.round(l * 255);
    return [v, v, v];
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  function hue2rgb(t) {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  }
  return [
    Math.round(hue2rgb(h + 1 / 3) * 255),
    Math.round(hue2rgb(h) * 255),
    Math.round(hue2rgb(h - 1 / 3) * 255)
  ];
}

function formatCanonicalRgba(r, g, b, alphaStr, allowZeroRgbTransparent) {
  const cr = Math.max(0, Math.min(255, Math.round(r)));
  const cg = Math.max(0, Math.min(255, Math.round(g)));
  const cb = Math.max(0, Math.min(255, Math.round(b)));
  if (alphaStr === '1') {
    return 'rgb(' + cr + ', ' + cg + ', ' + cb + ')';
  }
  if (alphaStr === '0' && cr === 0 && cg === 0 && cb === 0 && allowZeroRgbTransparent) {
    return 'transparent';
  }
  return 'rgba(' + cr + ', ' + cg + ', ' + cb + ', ' + alphaStr + ')';
}

function canonicalizeHexToken(hex) {
  const raw = hex.slice(1).toLowerCase();
  if (raw.length === 3) {
    const r = parseInt(raw[0] + raw[0], 16);
    const g = parseInt(raw[1] + raw[1], 16);
    const b = parseInt(raw[2] + raw[2], 16);
    return formatCanonicalRgba(r, g, b, '1', true);
  }
  if (raw.length === 6) {
    const r = parseInt(raw.slice(0, 2), 16);
    const g = parseInt(raw.slice(2, 4), 16);
    const b = parseInt(raw.slice(4, 6), 16);
    return formatCanonicalRgba(r, g, b, '1', true);
  }
  if (raw.length === 4) {
    const r = parseInt(raw[0] + raw[0], 16);
    const g = parseInt(raw[1] + raw[1], 16);
    const b = parseInt(raw[2] + raw[2], 16);
    const a = parseInt(raw[3] + raw[3], 16) / 255;
    const alphaStr = normalizeCssAlpha(String(a));
    if (alphaStr !== null) {
      return formatCanonicalRgba(r, g, b, alphaStr, true);
    }
  }
  if (raw.length === 8) {
    const r = parseInt(raw.slice(0, 2), 16);
    const g = parseInt(raw.slice(2, 4), 16);
    const b = parseInt(raw.slice(4, 6), 16);
    const a = parseInt(raw.slice(6, 8), 16) / 255;
    const alphaStr = normalizeCssAlpha(String(a));
    if (alphaStr !== null) {
      return formatCanonicalRgba(r, g, b, alphaStr, true);
    }
  }
  return hex.toLowerCase();
}

function replaceOutsideStringsAndUrls(str, transformFn) {
  if (!str) return str;
  let out = '';
  let segStart = 0;
  let i = 0;
  const len = str.length;
  while (i < len) {
    const ch = str[i];
    if (ch === '"' || ch === "'") {
      if (i > segStart) out += transformFn(str.slice(segStart, i));
      const end = skipString(str, i);
      out += str.slice(i, end);
      i = end;
      segStart = i;
      continue;
    }
    if ((ch === 'u' || ch === 'U') && str.slice(i, i + 4).toLowerCase() === 'url(' &&
        (i === 0 || !/[a-zA-Z0-9_-]/.test(str[i - 1]))) {
      if (i > segStart) out += transformFn(str.slice(segStart, i));
      const end = skipBalanced(str, i + 3, '(', ')');
      out += str.slice(i, end);
      i = end;
      segStart = i;
      continue;
    }
    i++;
  }
  if (segStart < len) out += transformFn(str.slice(segStart));
  return out;
}

function canonicalizeCssColorsInValue(prop, val) {
  if (!val || prop === 'content' || prop === 'font-family' || prop.startsWith('--')) return val;
  const trimmed = val.trim();
  if (STANDALONE_COLOR_PROPS.has(prop)) {
    const low = trimmed.toLowerCase();
    if (Object.prototype.hasOwnProperty.call(NAMED_COLOR_TO_RGB, low)) {
      return NAMED_COLOR_TO_RGB[low];
    }
  }

  return replaceOutsideStringsAndUrls(trimmed, (chunk) => {
    let s = chunk;
    // rgb(R, G, B) and rgba(R, G, B, A) (comma syntax)
    s = s.replace(/\brgba?\(\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)(?:\s*,\s*([0-9.]+%?))?\s*\)/gi,
      (m, r, g, b, a) => {
        const alphaStr = a !== undefined ? normalizeCssAlpha(a) : '1';
        if (alphaStr === null) return m;
        return formatCanonicalRgba(parseFloat(r), parseFloat(g), parseFloat(b), alphaStr, true);
      });
    // rgb(R G B) and rgb(R G B / A) (CSS Color 4 space syntax)
    s = s.replace(/\brgba?\(\s*(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)\s+(\d+(?:\.\d+)?)(?:\s*\/\s*([0-9.]+%?))?\s*\)/gi,
      (m, r, g, b, a) => {
        const alphaStr = a !== undefined ? normalizeCssAlpha(a) : '1';
        if (alphaStr === null) return m;
        return formatCanonicalRgba(parseFloat(r), parseFloat(g), parseFloat(b), alphaStr, true);
      });
    // hsl(H, S%, L%) / hsla(H, S%, L%, A)
    s = s.replace(/\bhsla?\(\s*(-?\d+(?:\.\d+)?)(?:deg)?\s*,\s*(\d+(?:\.\d+)?)%\s*,\s*(\d+(?:\.\d+)?)%(?:\s*,\s*([0-9.]+%?))?\s*\)/gi,
      (m, h, sat, lig, a) => {
        const alphaStr = a !== undefined ? normalizeCssAlpha(a) : '1';
        if (alphaStr === null) return m;
        const [r, g, b] = hslToRgbChannels(parseFloat(h), parseFloat(sat), parseFloat(lig));
        return formatCanonicalRgba(r, g, b, alphaStr, true);
      });
    // #RRGGBB / #RGB / #RRGGBBAA / #RGBA
    s = s.replace(/#[0-9a-fA-F]{3,8}\b/g, (m) => {
      const n = m.length - 1;
      if (n === 3 || n === 4 || n === 6 || n === 8) return canonicalizeHexToken(m);
      return m;
    });
    return s;
  });
}

function canonicalizeCssZeroUnits(prop, val) {
  if (!val || prop.startsWith('--') || SKIP_ZERO_UNIT_PROPS.has(prop)) return val;
  // Never strip zero units inside math functions where 0px vs 0 can fail CSS parsing
  if (/(?:calc|min|max|clamp)\(/i.test(val)) return val;
  return replaceOutsideStringsAndUrls(val, (chunk) => {
    return chunk.replace(/(^|[\s,(])[-+]?0(?:\.0+)?(?:px|rem|em|pt|pc|cm|mm|in|ex|ch|vw|vh|vmin|vmax)(?=$|[\s,)/])/gi, '$10');
  });
}

function canonicalizeShortestTimeToken(match, numStr, unit) {
  const n = parseFloat(numStr);
  if (!Number.isFinite(n)) return match;
  if (n === 0) return '0s';
  const lowUnit = unit.toLowerCase();
  const ms = lowUnit === 'ms' ? n : n * 1000;
  const sec = lowUnit === 's' ? n : n / 1000;
  const fmtNum = (x) => {
    const s = String(parseFloat(x.toFixed(6)));
    return s.startsWith('0.') ? s.slice(1) : (s.startsWith('-0.') ? '-' + s.slice(2) : s);
  };
  const asMs = fmtNum(ms) + 'ms';
  const asSec = fmtNum(sec) + 's';
  return asSec.length <= asMs.length ? asSec : asMs;
}

function canonicalizeCssNumbersAndTimes(prop, val) {
  if (!val || prop === 'content' || prop === 'font-family' || prop.startsWith('--')) return val;
  if (prop === 'font-weight') {
    const low = val.trim().toLowerCase();
    if (low === 'normal') return '400';
    if (low === 'bold') return '700';
    return val.trim();
  }
  return replaceOutsideStringsAndUrls(val, (chunk) => {
    let s = chunk;
    // Normalize times on transition/animation properties to shortest exact equivalent
    if (TIME_CANON_PROPS.has(prop)) {
      s = s.replace(/\b(\d+(?:\.\d+)?|\.\d+)(ms|s)\b/gi, canonicalizeShortestTimeToken);
    }
    // Trim redundant trailing decimal zeros: 16.0px -> 16px, 0.50 -> 0.5
    s = s.replace(/(\d+)\.(\d*?)0+(?=[a-z%]|$|[\s,)/])/gi, (_, intPart, fracPart) => {
      return fracPart ? (intPart + '.' + fracPart) : intPart;
    });
    s = s.replace(/\s+/g, ' ').trim();
    return s;
  });
}

function canonicalizeCssValue(prop, val) {
  if (!val || typeof val !== 'string') return val;
  if (prop.startsWith('--') || prop === 'content' || prop === 'font-family') {
    return val.trim();
  }
  let out = canonicalizeCssColorsInValue(prop, val);
  out = canonicalizeCssZeroUnits(prop, out);
  out = canonicalizeCssNumbersAndTimes(prop, out);
  return out;
}

function canonicalizeFinDeclarations(rootFin, allFins, bands) {
  const allWithRoot = [rootFin].concat(allFins);
  for (let i = 0; i < allWithRoot.length; i++) {
    const fin = allWithRoot[i];
    for (let b = 0; b < bands.length; b++) {
      const tMap = fin.compressedBands ? fin.compressedBands[b] : fin.bandMaps[b];
      if (!tMap) continue;
      for (const [, pMap] of tMap.entries()) {
        for (const [prop, entry] of pMap.entries()) {
          if (!entry || !entry.value) continue;
          if (entry.isVarShorthand) continue;
          entry.value = canonicalizeCssValue(prop, entry.value);
        }
      }
    }
    if (fin.compressedLeftover) {
      for (let k = 0; k < fin.compressedLeftover.length; k++) {
        const it = fin.compressedLeftover[k];
        if (!it || !it.value || it.isVarShorthand) continue;
        it.value = canonicalizeCssValue(it.prop, it.value);
      }
    }
  }
}

function hostResetCoversPseudoZero(hostResetCss) {
  if (!hostResetCss) return { boxSizing: false, margin: false, padding: false };
  const s = hostResetCss.replace(/\s+/g, '');
  const boxSizing = /\*,::before,::after\{[^}]*box-sizing:border-box/.test(s) ||
    /\*,::after,::before\{[^}]*box-sizing:border-box/.test(s);
  const margin = /\*,::after,::before[^}]*\{[^}]*margin:0/.test(s) ||
    /\*,::before,::after[^}]*\{[^}]*margin:0/.test(s);
  const padding = /\*,::after,::before[^}]*\{[^}]*padding:0/.test(s) ||
    /\*,::before,::after[^}]*\{[^}]*padding:0/.test(s);
  return { boxSizing, margin, padding };
}

function isZeroDurationVal(val) {
  if (!val) return true;
  const parts = splitTopLevelCommas(String(val));
  return parts.length > 0 && parts.every(p => /^0+(?:\.0+)?m?s$/i.test(p.trim()));
}

function pruneDeadDeclarations(rootFin, allFins, bands, hostDefaults, options, reportData) {
  const hostResetCss = (options && options.hostResetCss) || '';
  const pseudoReset = hostResetCoversPseudoZero(hostResetCss);
  let prunedCount = 0;

  // 1. Root wrapper non-inherited host-default elision (e.g. box-sizing:border-box on modern reset)
  if (rootFin && rootFin.compressedBands && hostDefaults) {
    const rootB0 = rootFin.compressedBands[0].get('self');
    if (rootB0) {
      for (const prop of ['box-sizing', 'tab-size', 'text-size-adjust', '-webkit-text-size-adjust']) {
        if (!rootB0.has(prop)) continue;
        // Check no band overrides it
        let overriddenLater = false;
        for (let b = 1; b < bands.length; b++) {
          const sm = rootFin.compressedBands[b].get('self');
          if (sm && sm.has(prop)) { overriddenLater = true; break; }
        }
        if (overriddenLater) continue;
        const val = rootB0.get(prop).value;
        if (prop === 'box-sizing' && hostDefaults.matchesHostDefault('div', null, 'box-sizing', val)) {
          rootB0.delete(prop);
          prunedCount++;
        } else if (prop === 'tab-size' && hostDefaults.getHostRootComputed('tab-size') === String(val).trim()) {
          rootB0.delete(prop);
          prunedCount++;
        } else if ((prop === 'text-size-adjust' || prop === '-webkit-text-size-adjust') &&
          String(val).trim() === '100%' && hostResetCss.indexOf('-webkit-text-size-adjust:100%') !== -1) {
          rootB0.delete(prop);
          prunedCount++;
        }
      }
    }
  }

  // 2. Per-element dead-declaration pruning (after compression & Oxygen compat)
  const allWithRoot = [rootFin].concat(allFins);
  for (let i = 0; i < allWithRoot.length; i++) {
    const fin = allWithRoot[i];
    if (!fin || !fin.compressedBands) continue;

    // 2a. Prune ::before / ::after host-reset redundancies (margin:0, padding:0, box-sizing:border-box)
    if (pseudoReset.boxSizing || pseudoReset.margin || pseudoReset.padding) {
      const peKeys = new Set();
      for (let b = 0; b < bands.length; b++) {
        for (const tKey of fin.compressedBands[b].keys()) {
          if (tKey === 'self::before' || tKey === 'self::after') peKeys.add(tKey);
        }
      }
      for (const peKey of peKeys) {
        const propsToCheck = [];
        if (pseudoReset.boxSizing) propsToCheck.push({ prop: 'box-sizing', def: 'border-box' });
        if (pseudoReset.margin) {
          propsToCheck.push(
            { prop: 'margin-top', def: '0' }, { prop: 'margin-right', def: '0' },
            { prop: 'margin-bottom', def: '0' }, { prop: 'margin-left', def: '0' },
            { prop: 'margin', def: '0' }
          );
        }
        if (pseudoReset.padding) {
          propsToCheck.push(
            { prop: 'padding-top', def: '0' }, { prop: 'padding-right', def: '0' },
            { prop: 'padding-bottom', def: '0' }, { prop: 'padding-left', def: '0' },
            { prop: 'padding', def: '0' }
          );
        }
        for (let pIdx = 0; pIdx < propsToCheck.length; pIdx++) {
          const { prop, def } = propsToCheck[pIdx];
          let allMatch = true;
          let foundAny = false;
          for (let b = 0; b < bands.length; b++) {
            const pm = fin.compressedBands[b].get(peKey);
            const e = pm ? pm.get(prop) : null;
            if (!e) continue;
            foundAny = true;
            const norm = e.value === '0px' ? '0' : e.value;
            if (e.important || e.isVarShorthand || norm !== def) {
              allMatch = false;
              break;
            }
          }
          if (foundAny && allMatch) {
            for (let b = 0; b < bands.length; b++) {
              const pm = fin.compressedBands[b].get(peKey);
              if (pm && pm.delete(prop)) prunedCount++;
            }
          }
        }
      }
    }

    // 2b. Prune inert transition-timing-function / transition-delay / transition-property when no active transition-duration exists
    let hasActiveTransitionDuration = false;
    for (let b = 0; b < bands.length && !hasActiveTransitionDuration; b++) {
      for (const pMap of fin.compressedBands[b].values()) {
        if (pMap.has('transition')) { hasActiveTransitionDuration = true; break; }
        const td = pMap.get('transition-duration');
        if (td && !isZeroDurationVal(td.value)) { hasActiveTransitionDuration = true; break; }
      }
    }
    if (!hasActiveTransitionDuration && fin.compressedLeftover) {
      for (let k = 0; k < fin.compressedLeftover.length; k++) {
        const it = fin.compressedLeftover[k];
        if (it.prop === 'transition' || (it.prop === 'transition-duration' && !isZeroDurationVal(it.value))) {
          hasActiveTransitionDuration = true;
          break;
        }
      }
    }
    if (!hasActiveTransitionDuration) {
      for (let b = 0; b < bands.length; b++) {
        for (const [tKey, pMap] of Array.from(fin.compressedBands[b].entries())) {
          for (const tp of ['transition-property', 'transition-duration', 'transition-timing-function', 'transition-behavior']) {
            if (pMap.delete(tp)) prunedCount++;
          }
          if (pMap.size === 0) fin.compressedBands[b].delete(tKey);
        }
      }
    }

    // 2c. Strip redundant border-{side}-style & border-{side}-color when border-{side}-width is 0 on every band/target
    // (e.g. Tailwind `border: 0 solid #e5e7eb` on <button>: only border-*-width: 0 is needed to zero out UA border!)
    if (!fin.isRoot && !fin.isSvgDescendant) {
      for (let s = 0; s < BORDER_SIDES.length; s++) {
        const side = BORDER_SIDES[s];
        const wProp = 'border-' + side + '-width';
        const sProp = 'border-' + side + '-style';
        const cProp = 'border-' + side + '-color';
        let hasAnyWidth = false;
        let allZeroWidth = true;
        for (let b = 0; b < bands.length; b++) {
          for (const pMap of fin.compressedBands[b].values()) {
            if (pMap.has('border') || pMap.has('border-' + side) || pMap.has('border-width')) {
              allZeroWidth = false;
              break;
            }
            const we = pMap.get(wProp);
            if (we) {
              hasAnyWidth = true;
              const wv = we.value === '0px' ? '0' : we.value;
              if (wv !== '0') { allZeroWidth = false; break; }
            }
          }
          if (!allZeroWidth) break;
        }
        if (hasAnyWidth && allZeroWidth && fin.compressedLeftover) {
          for (let k = 0; k < fin.compressedLeftover.length; k++) {
            const it = fin.compressedLeftover[k];
            if (it.prop === 'border' || it.prop === 'border-' + side || it.prop === 'border-width' ||
                (it.prop === wProp && it.value !== '0' && it.value !== '0px')) {
              allZeroWidth = false;
              break;
            }
          }
        }
        if (hasAnyWidth && allZeroWidth) {
          for (let b = 0; b < bands.length; b++) {
            const sm = fin.compressedBands[b].get('self');
            if (!sm) continue;
            const se = sm.get(sProp);
            if (se && se.value !== 'none' && se.value !== 'hidden' && !se.isVarShorthand) {
              sm.delete(sProp);
              prunedCount++;
            }
            const ce = sm.get(cProp);
            if (ce && !ce.isVarShorthand) {
              sm.delete(cProp);
              prunedCount++;
            }
          }
        }
      }
    }

    // 2d. Prune redundant initial background-* longhands expanded on :hover/:focus/:active
    // (e.g. `.btn:hover { background: #fff }` expands into 7 initial background-* longhands
    // that are dead no-ops whenever `self` does not set a non-initial value for them).
    const INITIAL_BG_LONGHANDS = [
      ['background-image', 'none'],
      ['background-size', 'auto'],
      ['background-position-x', '0%'],
      ['background-position-y', '0%'],
      ['background-repeat', 'repeat'],
      ['background-attachment', 'scroll'],
      ['background-origin', 'padding-box'],
      ['background-clip', 'border-box']
    ];
    for (let b = 0; b < bands.length; b++) {
      const selfMap = fin.bandMaps && fin.bandMaps[b] ? fin.bandMaps[b].get('self') : null;
      for (const [tKey, pMap] of Array.from(fin.compressedBands[b].entries())) {
        if (tKey === 'self' || tKey.indexOf('::') !== -1) continue;
        if (!pMap.has('background-color') || pMap.has('background')) continue;
        for (let bi = 0; bi < INITIAL_BG_LONGHANDS.length; bi++) {
          const [bgProp, initVal] = INITIAL_BG_LONGHANDS[bi];
          const stEntry = pMap.get(bgProp);
          if (!stEntry || stEntry.important || stEntry.isVarShorthand) continue;
          const stVal = stEntry.value === '0px' ? '0' : stEntry.value;
          const normInit = initVal === '0%' ? '0%' : initVal;
          if (stVal !== normInit && !(bgProp.startsWith('background-position-') && stVal === '0')) continue;
          // Ensure base `self` in this band (or any wider band) does not set a non-initial value
          let selfSetsNonInitial = false;
          for (let wb = 0; wb <= b; wb++) {
            const wSelf = fin.bandMaps && fin.bandMaps[wb] ? fin.bandMaps[wb].get('self') : null;
            if (!wSelf) continue;
            if (wSelf.has('background')) { selfSetsNonInitial = true; break; }
            const se = wSelf.get(bgProp);
            if (se && se.value !== initVal && se.value !== 'initial') {
              selfSetsNonInitial = true;
              break;
            }
          }
          if (!selfSetsNonInitial) {
            pMap.delete(bgProp);
            prunedCount++;
          }
        }
      }
    }

    // Clean empty target maps
    for (let b = 0; b < bands.length; b++) {
      for (const [tKey, pMap] of Array.from(fin.compressedBands[b].entries())) {
        if (pMap.size === 0) fin.compressedBands[b].delete(tKey);
      }
    }
  }

  if (reportData) {
    reportData.optimizations = reportData.optimizations || {};
    reportData.optimizations.deadDeclsPruned = prunedCount;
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

const ROOT_BOILERPLATE_INITIAL_PROPS = new Set([
  'font-style', 'font-stretch', 'font-weight', 'font-variant-ligatures',
  'font-variant-caps', 'font-variant-numeric', 'font-variant-east-asian',
  'font-variant-alternates', 'font-variant-position', 'font-variant-emoji',
  'font-optical-sizing', 'font-size-adjust', 'font-kerning',
  'font-feature-settings', 'font-variation-settings', 'font-language-override',
  'font-palette', 'font-synthesis-weight', 'font-synthesis-style', 'font-synthesis-small-caps'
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
  const byMedia = new Map();
  if (rec.byMedia) {
    for (const [mKey, tMap] of rec.byMedia.entries()) {
      const outT = new Map();
      for (const [tKey, w] of tMap.entries()) {
        const fin = finalizeWinnerMap(w);
        if (fin.size > 0) outT.set(tKey, fin);
      }
      if (outT.size > 0) byMedia.set(mKey, outT);
    }
  }
  const tag = rec.el ? (SAFE_DOM.tagName(rec.el).toLowerCase() || 'div') : 'div';
  let hostVariant = null;
  if (tag === 'input' && rec.el) {
    hostVariant = (SAFE_DOM.getAttr(rec.el, 'type') || 'text').toLowerCase();
  } else if (tag === 'a' && rec.el) {
    hostVariant = SAFE_DOM.hasAttr(rec.el, 'href') ? 'href' : 'nohref';
  }
  return {
    el: rec.el,
    docOrder: rec.docOrder,
    isSvgDescendant: rec.isSvgDescendant,
    owningSvg: rec.owningSvg,
    isRoot: false,
    isRtl: false,
    tag,
    inputType: hostVariant,
    bandMaps,
    verbatimMaps,
    byMedia,
    leftoverOrdered: [],
    ctxMeta: rec.ctxMeta,
    // Populated after band compression:
    compressedBands: null, // array of Map<targetKey, Map<prop, {value, important, isVarShorthand, afterShorthand}>>
    compressedLeftover: null // Array<{ targetKey, mediaKey, prop, value, important, isVarShorthand, afterShorthand }>
  };
}

function isZeroCssLength(val) {
  if (!val) return true;
  const t = val.trim().toLowerCase();
  return t === '0' || t === '0px' || t === '0em' || t === '0rem' || t === '0%' || t === 'initial' || t === 'none';
}

function addCssLengths(a, b) {
  if (!a || isZeroCssLength(a)) return b || '0px';
  if (!b || isZeroCssLength(b)) return a;
  const ma = /^(-?(?:\d+(?:\.\d+)?|\.\d+))(px|rem|em|%|vw|vh)$/i.exec(a.trim());
  const mb = /^(-?(?:\d+(?:\.\d+)?|\.\d+))(px|rem|em|%|vw|vh)$/i.exec(b.trim());
  if (ma && mb && ma[2].toLowerCase() === mb[2].toLowerCase()) {
    const sum = parseFloat((parseFloat(ma[1]) + parseFloat(mb[1])).toFixed(4));
    return sum + ma[2].toLowerCase();
  }
  return 'calc(' + a.trim() + ' + ' + b.trim() + ')';
}

function mergeHtmlAndBodyToRoot(htmlFin, bodyFin, bands, rootSentinel, hostDefaults, options, reportData) {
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
    byMedia: new Map(),
    leftoverOrdered: [],
    ctxMeta: new Map(),
    compressedBands: null,
    compressedLeftover: null
  };

  const bodyMarginDelta = hostDefaults && hostDefaults.getBodyMarginDelta ? hostDefaults.getBodyMarginDelta() : null;
  let preservedBodyMarginAsPadding = false;
  let preservedBodyMarginAsMargin = false;
  const addedTopBottomMarginByBand = bands.map(() => ({ top: null, bottom: null }));

  // Check if html or body defines a visible non-white background in any band
  function mapHasVisibleBg(m) {
    if (!m) return false;
    if (m.has('background')) return true;
    const bgi = m.get('background-image');
    if (bgi && bgi.value !== 'none' && bgi.value !== 'initial') return true;
    const bgc = m.get('background-color');
    if (bgc) {
      const bgv = bgc.value.replace(/\s+/g, '').toLowerCase();
      if (bgv && bgv !== 'transparent' && bgv !== 'rgba(0,0,0,0)' && bgv !== 'initial' &&
          bgv !== '#fff' && bgv !== '#ffffff' && bgv !== 'white' && bgv !== 'rgb(255,255,255)') {
        return true;
      }
    }
    return false;
  }

  function mapHasNonZeroPadOrBorder(m) {
    if (!m) return false;
    if (m.has('padding') || m.has('border')) return true;
    for (let s = 0; s < BORDER_SIDES.length; s++) {
      const side = BORDER_SIDES[s];
      const pe = m.get('padding-' + side);
      if (pe && !isZeroCssLength(pe.value)) return true;
      const bw = m.get('border-' + side + '-width');
      if (bw && !isZeroCssLength(bw.value)) return true;
      if (m.has('border-' + side)) return true;
    }
    return false;
  }

  function rootNeedsPaddingForBodyMargin() {
    for (let b = 0; b < bands.length; b++) {
      const hSelf = htmlFin.bandMaps[b] ? htmlFin.bandMaps[b].get('self') : null;
      const bSelf = bodyFin.bandMaps[b] ? bodyFin.bandMaps[b].get('self') : null;
      if (mapHasVisibleBg(hSelf) || mapHasVisibleBg(bSelf) || mapHasNonZeroPadOrBorder(bSelf)) {
        return true;
      }
    }
    return false;
  }

  const usePaddingForBodyMargin = rootNeedsPaddingForBodyMargin();
  const skipCollapsedTopMargin = Boolean(usePaddingForBodyMargin && options && options.sourceBodyTopCollapsed && !mapHasVisibleBg(htmlFin.bandMaps[0] && htmlFin.bandMaps[0].get('self')) && !mapHasVisibleBg(bodyFin.bandMaps[0] && bodyFin.bandMaps[0].get('self')));

  function applyBodyMarginsToRoot(bProps, out, includeUaDelta, bandIdx) {
    const hasMarginSh = bProps && isCoveredByVarShorthand(bProps, 'margin-top');
    for (let s = 0; s < BORDER_SIDES.length; s++) {
      const side = BORDER_SIDES[s];
      const mProp = 'margin-' + side;
      const pProp = 'padding-' + side;
      const bEntry = bProps ? bProps.get(mProp) : null;
      let marginToAdd = null;
      let important = false;
      let prio = [-1, 0, 0, 0, 0, 0, 0];

      if (bEntry) {
        const mv = (bEntry.value || '').trim();
        if (mv.toLowerCase() === 'auto') {
          // Keep margin: auto on root wrapper (e.g. centered max-width body); padding cannot be auto
          out.set(mProp, { ...bEntry, fromHtml: false });
          continue;
        }
        if (!isZeroCssLength(mv) && mv !== 'inherit' && mv !== 'unset') {
          marginToAdd = mv;
          important = Boolean(bEntry.important);
          prio = bEntry.prio || prio;
        }
      } else if (includeUaDelta && !hasMarginSh && bodyMarginDelta && bodyMarginDelta[side]) {
        const d = bodyMarginDelta[side];
        if (!isZeroCssLength(d.uaVal) && isZeroCssLength(d.hostVal)) {
          marginToAdd = d.uaVal;
        }
      }

      if (!marginToAdd) continue;

      if (!usePaddingForBodyMargin) {
        // M5: Keep as real margin on root wrapper when root has no visible bg/border/padding so
        // child margin collapse works naturally across all breakpoints (incl. media queries) AND
        // min-height: 100vh is never shrunk by border-box!
        out.set(mProp, {
          value: marginToAdd,
          important,
          prio,
          fromHtml: false
        });
        preservedBodyMarginAsMargin = true;
        continue;
      }

      if (side === 'top' && skipCollapsedTopMargin) {
        // First in-flow child's larger margin-top already collapsed with body's margin-top in source
        continue;
      }

      const existingPad = out.get(pProp);
      const combined = existingPad && existingPad.value
        ? addCssLengths(existingPad.value, marginToAdd)
        : marginToAdd;
      out.set(pProp, {
        value: combined,
        important: important || Boolean(existingPad && existingPad.important),
        prio: existingPad && existingPad.prio ? existingPad.prio : prio,
        fromHtml: false
      });
      preservedBodyMarginAsPadding = true;
      if (bandIdx !== null && bandIdx !== undefined && (side === 'top' || side === 'bottom')) {
        addedTopBottomMarginByBand[bandIdx][side] = marginToAdd;
      }
    }
  }

  for (let b = 0; b < bands.length; b++) {
    const mergedT = new Map();
    const allTargets = new Set(['self']);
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
          out.set(p, { ...entry, fromHtml: true });
        }
      }
      if (bProps) {
        for (const [p, entry] of bProps.entries()) {
          if (tKey === 'self' && ROOT_DROP_PROPS.has(p)) {
            continue;
          }
          // `body { prop: inherit }` (e.g. Tailwind preflight `body { line-height: inherit }`) inherits from `html`, NOT from Oxygen's host `<html>`!
          if (entry.value === 'inherit' || (entry.value === 'unset' && isInheritedProp(p))) {
            continue;
          }
          // Body wins over html for the same property
          out.set(p, { ...entry, fromHtml: false });
        }
      }
      if (tKey === 'self') {
        applyBodyMarginsToRoot(bProps, out, true, b);
      }
      if (out.size > 0) mergedT.set(tKey, out);
    }
    rootFin.bandMaps.push(mergedT);
  }

  function mergeMediaMapPair(hSource, bSource, dest) {
    const allMedia = new Set();
    for (const k of hSource.keys()) allMedia.add(k);
    for (const k of bSource.keys()) allMedia.add(k);
    for (const mKey of allMedia) {
      const hM = hSource.get(mKey);
      const bM = bSource.get(mKey);
      const outT = new Map();
      const tKeys = new Set();
      if (hM) for (const k of hM.keys()) tKeys.add(k);
      if (bM) for (const k of bM.keys()) tKeys.add(k);
      for (const tKey of tKeys) {
        const out = new Map();
        if (hM && hM.has(tKey)) {
          for (const [p, e] of hM.get(tKey).entries()) {
            if (tKey === 'self' && ROOT_DROP_PROPS.has(p)) continue;
            if (tKey === 'self' && (p === 'width' || p === 'height') && e.value === '100%') continue;
            out.set(p, { ...e, fromHtml: true });
          }
        }
        const bProps = bM && bM.has(tKey) ? bM.get(tKey) : null;
        if (bProps) {
          for (const [p, e] of bProps.entries()) {
            if (tKey === 'self' && ROOT_DROP_PROPS.has(p)) {
              continue;
            }
            if (e.value === 'inherit' || (e.value === 'unset' && isInheritedProp(p))) {
              continue;
            }
            out.set(p, { ...e, fromHtml: false });
          }
          if (tKey === 'self') {
            applyBodyMarginsToRoot(bProps, out, false, null);
          }
        }
        if (out.size > 0) outT.set(tKey, out);
      }
      if (outT.size > 0) dest.set(mKey, outT);
    }
  }

  mergeMediaMapPair(htmlFin.verbatimMaps, bodyFin.verbatimMaps, rootFin.verbatimMaps);
  mergeMediaMapPair(htmlFin.byMedia, bodyFin.byMedia, rootFin.byMedia);

  if (preservedBodyMarginAsPadding && reportData) {
    reportData.bodyMarginPreservedAsPadding = true;
  }
  if (preservedBodyMarginAsMargin && reportData) {
    reportData.bodyMarginPreservedAsMargin = true;
  }

  // If root has a visible non-white background in B0 and no min-height, add min-height: 100vh so viewport canvas matches body
  const baseSelf = rootFin.bandMaps[0].get('self');
  if (baseSelf) {
    const bgc = baseSelf.get('background-color');
    const bgi = baseSelf.get('background-image');
    const bgSh = baseSelf.get('background');
    const bgv = bgc ? bgc.value.replace(/\s+/g, '').toLowerCase() : '';
    const isWhiteOrTransparent = !bgc || bgv === 'transparent' || bgv === 'rgba(0,0,0,0)' || bgv === 'initial' || bgv === '#fff' || bgv === '#ffffff' || bgv === 'white' || bgv === 'rgb(255,255,255)';
    const hasBg = Boolean(
      !isWhiteOrTransparent ||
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

  // M5: When body margin was converted into root padding and the host reset uses border-box,
  // padding would shrink `min-height: 100vh` / `height` layouts. Emit `box-sizing: content-box`
  // on root (when safe: no explicit width and no authored body padding+border-box), or compensate min-height via calc().
  if (preservedBodyMarginAsPadding && hostDefaults && hostDefaults.getHostComputed('div', null, 'box-sizing') === 'border-box') {
    for (let b = 0; b < bands.length; b++) {
      const sMap = rootFin.bandMaps[b].get('self');
      if (!sMap) continue;
      const added = addedTopBottomMarginByBand[b];
      if (!added || (!added.top && !added.bottom)) continue;
      const hasVerticalSizing = sMap.has('min-height') || sMap.has('height');
      if (!hasVerticalSizing) continue;
      const bOrigSelf = bodyFin.bandMaps[b] ? bodyFin.bandMaps[b].get('self') : null;
      const bodyHadExplicitPad = mapHasNonZeroPadOrBorder(bOrigSelf);
      const bodyAuthoredBorderBox = Boolean(
        (bOrigSelf && bOrigSelf.get('box-sizing') && bOrigSelf.get('box-sizing').value === 'border-box') ||
        (htmlFin.bandMaps[b] && htmlFin.bandMaps[b].get('self') && htmlFin.bandMaps[b].get('self').get('box-sizing') && htmlFin.bandMaps[b].get('self').get('box-sizing').value === 'border-box')
      );
      const rootHasExplicitWidth = sMap.has('width') && sMap.get('width').value !== 'auto';
      if (!rootHasExplicitWidth && !(bodyHadExplicitPad && bodyAuthoredBorderBox)) {
        sMap.set('box-sizing', { value: 'content-box', important: false, prio: [-1, 0, 0, 0, 0, 0, 0], isUaSeed: true });
      } else {
        const extraV = added.top && added.bottom
          ? addCssLengths(added.top, added.bottom)
          : (added.top || added.bottom);
        for (const hProp of ['min-height', 'height']) {
          const he = sMap.get(hProp);
          if (he && he.value && he.value !== 'auto' && he.value !== 'none' && he.value !== 'initial') {
            sMap.set(hProp, { ...he, value: addCssLengths(he.value, extraV) });
          }
        }
      }
    }
  }

  return rootFin;
}

function isCoveredByVarShorthand(sMap, prop) {
  if (!sMap) return false;
  for (const [, v] of sMap.entries()) {
    if (v.isVarShorthand && v.covered && v.covered.indexOf(prop) !== -1) {
      return true;
    }
  }
  return false;
}

function seedUaVsHostDeltas(fin, bands, hostDefaults) {
  if (fin.isRoot || fin.isSvgDescendant) return;
  if (fin.tag === 'svg') {
    // L5: When an inline <svg> has border or padding and host reset applies border-box,
    // preserve UA content-box sizing so width/height attributes are not shrunk by borders.
    const hostBs = hostDefaults.getHostComputed('svg', null, 'box-sizing');
    const uaBs = hostDefaults.getUaComputed('svg', null, 'box-sizing');
    if (hostBs && uaBs && hostBs !== uaBs) {
      let hasSvgPadOrBorder = false;
      for (let b = 0; b < bands.length && !hasSvgPadOrBorder; b++) {
        const sm = fin.bandMaps[b].get('self');
        if (!sm) continue;
        if (
          sm.has('padding-top') || sm.has('padding-right') || sm.has('padding-bottom') || sm.has('padding-left') || sm.has('padding') ||
          sm.has('padding-inline') || sm.has('padding-inline-start') || sm.has('padding-inline-end') ||
          sm.has('padding-block') || sm.has('padding-block-start') || sm.has('padding-block-end') ||
          sm.has('border-top-width') || sm.has('border-right-width') || sm.has('border-bottom-width') || sm.has('border-left-width') ||
          sm.has('border') || sm.has('border-top') || sm.has('border-right') || sm.has('border-bottom') || sm.has('border-left') ||
          sm.has('border-inline') || sm.has('border-inline-start') || sm.has('border-inline-end') ||
          sm.has('border-inline-width') || sm.has('border-inline-start-width') || sm.has('border-inline-end-width') ||
          sm.has('border-block') || sm.has('border-block-start') || sm.has('border-block-end') ||
          sm.has('border-block-width') || sm.has('border-block-start-width') || sm.has('border-block-end-width')
        ) {
          hasSvgPadOrBorder = true;
        }
      }
      if (hasSvgPadOrBorder) {
        for (let b = 0; b < bands.length; b++) {
          let sm = fin.bandMaps[b].get('self');
          if (sm && sm.has('box-sizing')) continue;
          if (!sm) { sm = new Map(); fin.bandMaps[b].set('self', sm); }
          sm.set('box-sizing', { value: uaBs, important: false, prio: [-1, 0, 0, 0, 0, 0, 0], isUaSeed: true });
        }
      }
    }
    return;
  }
  const diffs = hostDefaults.getHostVsUaDiffs(fin.tag, fin.inputType);
  if (!diffs || diffs.size === 0) return;

  const uaHasPadOrBorder =
    hostDefaults.getUaComputed(fin.tag, fin.inputType, 'padding-top') !== '0px' ||
    hostDefaults.getUaComputed(fin.tag, fin.inputType, 'padding-right') !== '0px' ||
    hostDefaults.getUaComputed(fin.tag, fin.inputType, 'padding-bottom') !== '0px' ||
    hostDefaults.getUaComputed(fin.tag, fin.inputType, 'padding-left') !== '0px' ||
    hostDefaults.getUaComputed(fin.tag, fin.inputType, 'border-top-width') !== '0px' ||
    hostDefaults.getUaComputed(fin.tag, fin.inputType, 'border-left-width') !== '0px';

  function mapHasPadOrBorder(pMap) {
    if (!pMap) return false;
    return (
      pMap.has('padding-top') || pMap.has('padding-right') ||
      pMap.has('padding-bottom') || pMap.has('padding-left') ||
      pMap.has('padding-inline') || pMap.has('padding-inline-start') || pMap.has('padding-inline-end') ||
      pMap.has('padding-block') || pMap.has('padding-block-start') || pMap.has('padding-block-end') ||
      pMap.has('border-top-width') || pMap.has('border-right-width') ||
      pMap.has('border-bottom-width') || pMap.has('border-left-width') ||
      pMap.has('padding') || pMap.has('border') ||
      pMap.has('border-top') || pMap.has('border-right') ||
      pMap.has('border-bottom') || pMap.has('border-left') ||
      pMap.has('border-inline') || pMap.has('border-inline-start') || pMap.has('border-inline-end') ||
      pMap.has('border-inline-width') || pMap.has('border-inline-start-width') || pMap.has('border-inline-end-width') ||
      pMap.has('border-block') || pMap.has('border-block-start') || pMap.has('border-block-end') ||
      pMap.has('border-block-width') || pMap.has('border-block-start-width') || pMap.has('border-block-end-width')
    );
  }

  let hasPadOrBorder = uaHasPadOrBorder;
  if (!hasPadOrBorder) {
    for (let b = 0; b < bands.length && !hasPadOrBorder; b++) {
      if (mapHasPadOrBorder(fin.bandMaps[b].get('self'))) hasPadOrBorder = true;
    }
  }
  if (!hasPadOrBorder && fin.byMedia) {
    for (const tMap of fin.byMedia.values()) {
      if (mapHasPadOrBorder(tMap.get('self'))) { hasPadOrBorder = true; break; }
    }
  }

  const isRtlList = fin.isRtl && (fin.tag === 'ul' || fin.tag === 'ol' || fin.tag === 'menu' || fin.tag === 'dir');
  const isRtlDd = fin.isRtl && fin.tag === 'dd';

  for (const [prop, diff] of diffs.entries()) {
    if (prop === 'box-sizing' && !hasPadOrBorder) continue;
    // Skip cursor seeding on elements when host differs only on cursor
    if (prop === 'cursor') continue;

    // H2: Browser UA stylesheets define ul/ol/menu/dir indentation as `padding-inline-start: 40px`
    // and dd indentation as `margin-inline-start: 40px`. Our LTR probe observes them on `-left`;
    // under RTL flip the seeded physical side to `-right` unless the author set logical/physical already.
    let emitProp = prop;
    let logicalCoveringProps = null;
    if (isRtlList && prop === 'padding-left') {
      emitProp = 'padding-right';
      logicalCoveringProps = ['padding-inline-start', 'padding-inline', 'padding'];
    } else if (isRtlDd && prop === 'margin-left') {
      emitProp = 'margin-right';
      logicalCoveringProps = ['margin-inline-start', 'margin-inline', 'margin'];
    }

    for (let b = 0; b < bands.length; b++) {
      let sMap = fin.bandMaps[b].get('self');
      if (sMap && (sMap.has(emitProp) || isCoveredByVarShorthand(sMap, emitProp))) continue;
      if (sMap && logicalCoveringProps && logicalCoveringProps.some(lp => sMap.has(lp))) continue;
      if (!sMap) {
        sMap = new Map();
        fin.bandMaps[b].set('self', sMap);
      }
      sMap.set(emitProp, {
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
      for (const tMap of fin.byMedia.values()) tMap.delete(tKey);
    }
  }
}

function filterOutrankedStates(fin, bands) {
  // Step 5: drop self:state / ctx declarations strictly outranked by self winner in same band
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
}

function pruneZeroWidthBorders(fin, bands, hostDefaults) {
  if (fin.isSvgDescendant) return;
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
    if (!hasNonZeroWidth && fin.leftoverOrdered && fin.leftoverOrdered.length > 0) {
      for (let k = 0; k < fin.leftoverOrdered.length; k++) {
        const it = fin.leftoverOrdered[k];
        if (it.prop === 'border' || it.prop === 'border-' + side || it.prop === 'border-width') {
          hasNonZeroWidth = true;
          break;
        }
        if (it.prop === wProp && it.value !== '0px' && it.value !== '0' && it.value !== 'initial') {
          hasNonZeroWidth = true;
          break;
        }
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

function normalizeChromiumInitialNoise(fin, bands) {
  // M2 + L7: Normalize Chromium shorthand expansion `list-style-image: initial` / `list-style-position: initial`
  // to standard keywords (`none` / `outside`) so Firefox/Chromium match and Pass (b) elides redundant inherited values.
  for (let b = 0; b < bands.length; b++) {
    for (const pMap of fin.bandMaps[b].values()) {
      const lsi = pMap.get('list-style-image');
      if (lsi && lsi.value === 'initial') lsi.value = 'none';
      const lsp = pMap.get('list-style-position');
      if (lsp && lsp.value === 'initial') lsp.value = 'outside';
    }
  }
}

function elideHostDefaults(fin, bands, hostDefaults) {
  if (fin.isSvgDescendant) return;
  normalizeChromiumInitialNoise(fin, bands);

  if (fin.isRoot) {
    // L7: Elide boilerplate `font-*` initial longhands expanded from `font:` shorthand on root
    for (const prop of ROOT_BOILERPLATE_INITIAL_PROPS) {
      let allDefault = true;
      for (let b = 0; b < bands.length; b++) {
        const sm = fin.bandMaps[b].get('self');
        const e = sm ? sm.get(prop) : null;
        if (!e) continue;
        if (prop === 'font-style' || prop === 'font-stretch' || prop === 'font-weight') {
          if (e.value !== 'initial') { allDefault = false; break; }
        } else if (e.value !== 'initial' && e.value !== 'normal' && e.value !== 'auto' && e.value !== 'none') {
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
    }
    return;
  }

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

  // Oxygen 6.2 border-mapper guard: Oxygen silently drops border-{side}-style and border-{side}-color
  // unless border-{side}-width AND border-{side}-style are also present in the same rule.
  // Ensure any side that still emits border-{side}-style or border-{side}-color also carries width & style.
  for (let s = 0; s < BORDER_SIDES.length; s++) {
    const side = BORDER_SIDES[s];
    const wProp = 'border-' + side + '-width';
    const sProp = 'border-' + side + '-style';
    const cProp = 'border-' + side + '-color';
    for (let b = 0; b < bands.length; b++) {
      const sm = fin.bandMaps[b].get('self');
      if (!sm) continue;
      if (sm.has('border') || sm.has('border-' + side)) continue;
      const hasS = sm.has(sProp);
      const hasC = sm.has(cProp);
      if (!hasS && !hasC) continue;
      const hostW = hostDefaults.getHostComputed(fin.tag, fin.inputType, wProp);
      const hostS = hostDefaults.getHostComputed(fin.tag, fin.inputType, sProp);
      if (!sm.has(wProp)) {
        if (hostW && hostW !== '0px') {
          sm.set(wProp, { value: hostW, important: false, prio: [-1, 0, 0, 0, 0, 0, 0], isUaSeed: true });
        }
      }
      if (!sm.has(sProp)) {
        if (hostS && hostS !== 'none' && hostS !== 'hidden') {
          sm.set(sProp, { value: hostS, important: false, prio: [-1, 0, 0, 0, 0, 0, 0], isUaSeed: true });
        }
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
  const attrW = normalizeSvgAttrLength(SAFE_DOM.getAttr(fin.el, 'width'));
  const attrH = normalizeSvgAttrLength(SAFE_DOM.getAttr(fin.el, 'height'));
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

  function scanEntry(prop, value) {
    if (prop.startsWith('--')) {
      if (value && value.indexOf('var(') !== -1) {
        let deps = varDefDeps.get(prop);
        if (!deps) { deps = new Set(); varDefDeps.set(prop, deps); }
        extractVarRefs(value, deps);
      }
    } else {
      extractVarRefs(value, referenced);
    }
  }

  function scanDecls(pMap) {
    if (!pMap) return;
    for (const [prop, entry] of pMap.entries()) {
      scanEntry(prop, entry.value);
    }
  }

  const allWithRoot = [rootFin].concat(allFins);
  for (let i = 0; i < allWithRoot.length; i++) {
    const fin = allWithRoot[i];
    for (let b = 0; b < bands.length; b++) {
      for (const pMap of fin.bandMaps[b].values()) scanDecls(pMap);
    }
    for (let k = 0; k < fin.leftoverOrdered.length; k++) {
      scanEntry(fin.leftoverOrdered[k].prop, fin.leftoverOrdered[k].value);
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
    if (fin.leftoverOrdered.length > 0) {
      fin.leftoverOrdered = fin.leftoverOrdered.filter(it => !(it.prop.startsWith('--') && !referenced.has(it.prop)));
    }
  }

  // 2b. L7: Subtree-scoped dead custom property pruning (e.g. `.theme-b` vars already substituted into its descendants)
  const docBody = SAFE_DOM.body(document);
  const docEl = SAFE_DOM.docEl(document);
  const finByEl = new Map();
  for (let i = 0; i < allFins.length; i++) finByEl.set(allFins[i].el, allFins[i]);

  const childrenByFin = new Map();
  for (let i = 0; i < allFins.length; i++) {
    const fin = allFins[i];
    let pFin = rootFin;
    let cur = fin.el ? SAFE_DOM.parentEl(fin.el) : null;
    while (cur && cur !== docBody && cur !== docEl) {
      const f = finByEl.get(cur);
      if (f) { pFin = f; break; }
      cur = SAFE_DOM.parentEl(cur);
    }
    let ch = childrenByFin.get(pFin);
    if (!ch) { ch = []; childrenByFin.set(pFin, ch); }
    ch.push(fin);
  }

  const protectedGlobalVars = new Set();
  for (const kf of keyframes.values()) extractVarRefs(kf.cssText, protectedGlobalVars);
  for (let i = 0; i < propertyRules.length; i++) {
    if (propertyRules[i].name) protectedGlobalVars.add(propertyRules[i].name);
    extractVarRefs(propertyRules[i].cssText, protectedGlobalVars);
  }

  const subtreeUsedByFin = new Map();
  for (let i = allFins.length - 1; i >= 0; i--) {
    const fin = allFins[i];
    const used = new Set();
    const localDeps = new Map();
    function collectFinRefs(pMap) {
      if (!pMap) return;
      for (const [p, e] of pMap.entries()) {
        if (p.startsWith('--')) {
          if (e.value && e.value.indexOf('var(') !== -1) {
            let d = localDeps.get(p);
            if (!d) { d = new Set(); localDeps.set(p, d); }
            extractVarRefs(e.value, d);
          }
        } else {
          extractVarRefs(e.value, used);
        }
      }
    }
    for (let b = 0; b < bands.length; b++) {
      for (const pMap of fin.bandMaps[b].values()) collectFinRefs(pMap);
    }
    for (let k = 0; k < fin.leftoverOrdered.length; k++) {
      const it = fin.leftoverOrdered[k];
      if (it.prop.startsWith('--')) {
        if (it.value && it.value.indexOf('var(') !== -1) {
          let d = localDeps.get(it.prop);
          if (!d) { d = new Set(); localDeps.set(it.prop, d); }
          extractVarRefs(it.value, d);
        }
      } else {
        extractVarRefs(it.value, used);
      }
    }
    const kids = childrenByFin.get(fin) || [];
    for (let k = 0; k < kids.length; k++) {
      const kidUsed = subtreeUsedByFin.get(kids[k]);
      if (kidUsed) for (const v of kidUsed) used.add(v);
    }
    // Transitive closure over local/global varDefDeps
    const q = Array.from(used);
    while (q.length > 0) {
      const v = q.pop();
      const ld = localDeps.get(v);
      if (ld) for (const d of ld) { if (!used.has(d)) { used.add(d); q.push(d); } }
      const gd = varDefDeps.get(v);
      if (gd) for (const d of gd) { if (!used.has(d)) { used.add(d); q.push(d); } }
    }
    subtreeUsedByFin.set(fin, used);

    // Drop custom properties defined on this non-root element that nothing in its subtree references
    for (let b = 0; b < bands.length; b++) {
      for (const pMap of fin.bandMaps[b].values()) {
        for (const prop of Array.from(pMap.keys())) {
          if (prop.startsWith('--') && !used.has(prop) && !protectedGlobalVars.has(prop)) {
            pMap.delete(prop);
          }
        }
      }
    }
    if (fin.leftoverOrdered.length > 0) {
      fin.leftoverOrdered = fin.leftoverOrdered.filter(it => !(it.prop.startsWith('--') && !used.has(it.prop) && !protectedGlobalVars.has(it.prop)));
    }
  }

  // 3. Identify root custom-prop defaults (in B0..B4) and prune redundant universal resets on descendants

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
    for (let k = 0; k < fin.leftoverOrdered.length; k++) {
      const p = fin.leftoverOrdered[k].prop;
      if (p.startsWith('--')) {
        if (!ovSet) { ovSet = new Set(); overriddenByEl.set(fin.el, ovSet); }
        ovSet.add(p);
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
  for (let k = 0; k < rootFin.leftoverOrdered.length; k++) {
    const p = rootFin.leftoverOrdered[k].prop;
    if (p.startsWith('--')) rootDynamicVars.add(p);
  }

  // For each element, drop `--p: val` from `self` bands if it equals rootVarDefaults.get(p) in all bands
  // AND no ancestor overrides `--p` AND root doesn't dynamically change `--p` differently!
  for (let i = 0; i < allFins.length; i++) {
    const fin = allFins[i];
    const baseSelf = fin.bandMaps[0].get('self');
    if (!baseSelf) continue;

    // Collect custom props overridden by any ancestor
    const ancOverrides = new Set();
    let cur = fin.el ? SAFE_DOM.parentEl(fin.el) : null;
    while (cur && cur !== docBody && cur !== docEl) {
      const ov = overriddenByEl.get(cur);
      if (ov) for (const p of ov) ancOverrides.add(p);
      cur = SAFE_DOM.parentEl(cur);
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
    if (hostDefaults.hostPropTracksCurrentColor && hostDefaults.hostPropTracksCurrentColor(fin.tag, fin.inputType, prop)) {
      return 'currentcolor';
    }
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
        if (!cur.has(p) && !isCoveredByVarShorthand(cur, p)) {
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

  // Strip internal prio metadata from leftoverOrdered
  fin.compressedLeftover = fin.leftoverOrdered.map(it => ({
    targetKey: it.targetKey,
    mediaKey: it.mediaKey,
    prop: it.prop,
    value: it.value,
    important: Boolean(it.important),
    isVarShorthand: Boolean(it.isVarShorthand),
    afterShorthand: Boolean(it.afterShorthand)
  }));
}

function resolveAllElements(cascadeData, bands, hostDefaults, svgBoxes, keyframes, propertyRules, mediaEvalMap, options, reportData) {
  const htmlFin = finalizeRecord(cascadeData.htmlRec, bands);
  const bodyFin = finalizeRecord(cascadeData.bodyRec, bands);
  const rootFin = mergeHtmlAndBodyToRoot(htmlFin, bodyFin, bands, cascadeData.rootSentinel, hostDefaults, options, reportData);
  const rtlEls = cascadeData.rtlEls || new Set();
  rootFin.isRtl = Boolean(rtlEls.has(cascadeData.htmlRec.el) || rtlEls.has(cascadeData.bodyRec.el));

  // Seed document-level root UA deltas (e.g. font-family, line-height, tab-size) when host reset overrides UA defaults
  const rootUaDiffs = hostDefaults.getRootUaDiffs ? hostDefaults.getRootUaDiffs() : null;
  if (rootUaDiffs && rootUaDiffs.size > 0) {
    for (const [prop, diff] of rootUaDiffs.entries()) {
      for (let b = 0; b < bands.length; b++) {
        let sm = rootFin.bandMaps[b].get('self');
        if (sm && (sm.has(prop) || isCoveredByVarShorthand(sm, prop))) continue;
        if (!sm) { sm = new Map(); rootFin.bandMaps[b].set('self', sm); }
        sm.set(prop, { value: diff.uaVal, important: false, prio: [-1, 0, 0, 0, 0, 0, 0], isUaSeed: true });
      }
    }
  }

  const allFins = [];
  const finByEl = new Map();
  finByEl.set(cascadeData.rootSentinel, rootFin);

  for (let i = 0; i < cascadeData.orderedRecords.length; i++) {
    const fin = finalizeRecord(cascadeData.orderedRecords[i], bands);
    fin.isRtl = rtlEls.has(fin.el);
    allFins.push(fin);
    finByEl.set(fin.el, fin);
  }

  // Rewrite rem units if source html font-size differs from 16px (before verbatim routing & elision)
  rewriteRemUnitsIfNeeded(htmlFin, rootFin, allFins, bands, keyframes, propertyRules, options, reportData);

  // Prune useless ::before/::after, filter outranked states, route inexact/verbatim properties (C2 rule), resolve state conflicts
  pruneUselessPseudoElements(rootFin, bands);
  filterOutrankedStates(rootFin, bands);
  routeInexactPropertiesToLeftover(rootFin, bands, mediaEvalMap);
  resolveStateAndCtxConflicts(rootFin, bands);
  pruneZeroWidthBorders(rootFin, bands, hostDefaults);
  elideHostDefaults(rootFin, bands, hostDefaults);

  for (let i = 0; i < allFins.length; i++) {
    const fin = allFins[i];
    seedUaVsHostDeltas(fin, bands, hostDefaults);
    pruneUselessPseudoElements(fin, bands);
    filterOutrankedStates(fin, bands);
    routeInexactPropertiesToLeftover(fin, bands, mediaEvalMap);
    resolveStateAndCtxConflicts(fin, bands);
    finalizeSvgBoxSizing(fin, bands, svgBoxes);
    pruneZeroWidthBorders(fin, bands, hostDefaults);
    elideHostDefaults(fin, bands, hostDefaults);
  }

  // Convert body/html overflow-x: hidden -> overflow-x: clip on root wrapper to preserve position: sticky/fixed
  convertRootOverflowForSticky(rootFin, allFins, bands, reportData);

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

  // Output quality Pass (a): substitute page-constant & static custom properties and drop no-ops
  substituteConstantVarsAndPruneNoOps(rootFin, allFins, finByEl, bands, hostDefaults, keyframes, propertyRules, options, reportData);

  // Output quality Pass (b): elide redundant inherited-property declarations matching parent
  elideInheritedRedundancies(rootFin, allFins, finByEl, bands, hostDefaults, reportData);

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

  // Oxygen 6.2 round-trip compatibility pass (C.4 flex/grid on display:none & flex-wrap, C.7 complete borders, unsafe-prop fallback routing)
  if (typeof applyOxygenRoundTripCompat === 'function') {
    applyOxygenRoundTripCompat(rootFin, allFins, bands, hostDefaults, reportData);
  }

  // CSS-A: Provably-equivalent value canonicalization & dead-declaration pruning
  if (typeof canonicalizeFinDeclarations === 'function') {
    canonicalizeFinDeclarations(rootFin, allFins, bands);
  }
  if (typeof pruneDeadDeclarations === 'function') {
    pruneDeadDeclarations(rootFin, allFins, bands, hostDefaults, options, reportData);
  }

  reportData.hiddenElements = hiddenEveryBandCount;

  return { rootFin, allFins, finByEl };
}

// ===== optimize-decls.js =====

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

// ===== optimize-classes.js =====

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
    for (let k = 0; k < fin.compressedLeftover.length; k++) {
      const it = fin.compressedLeftover[k];
      if (it.prop === 'animation-name' || it.prop === 'animation') scanValForKf(it.value);
    }
  }

  if (referencedKf.size === 0) return [];

  const renameMap = new Map();
  const usedKfList = [];
  const usedKfByName = new Map(); // newName -> bodyOnly
  const sortedNames = Array.from(referencedKf).sort();

  for (let i = 0; i < sortedNames.length; i++) {
    const oldName = sortedNames[i];
    const kf = keyframes.get(oldName);
    const bodyOnly = kf.cssText.replace(/^@(?:-webkit-|-moz-|-o-)?keyframes\s+[^\s{]+/i, '').trim();
    const fullHash = hashBase36(bodyOnly, 10);
    let len = 5;
    let newName = prefix + 'kf-' + fullHash.slice(0, len);
    while (usedKfByName.has(newName) && usedKfByName.get(newName) !== bodyOnly && len < fullHash.length) {
      len++;
      newName = prefix + 'kf-' + fullHash.slice(0, len);
    }
    renameMap.set(oldName, newName);
    if (!usedKfByName.has(newName)) {
      usedKfByName.set(newName, bodyOnly);
      const rewrittenCss = '@keyframes ' + newName + ' ' + bodyOnly;
      usedKfList.push({ oldName, newName, cssText: rewrittenCss });
    }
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

function rewritePropertyRulesInDeclarations(rootFin, allFins, propertyRules, usedKeyframes, prefix) {
  if (!propertyRules || propertyRules.length === 0) return [];
  const pfx = prefix || 'ohc-';
  const requiredVarPrefix = '--' + pfx;
  const renameMap = new Map();
  const usedNewNames = new Map();
  const rewrittenRules = [];

  for (let i = 0; i < propertyRules.length; i++) {
    const pr = propertyRules[i];
    if (!pr || !pr.name || !pr.name.startsWith('--')) continue;
    const oldName = pr.name;
    let newName = oldName;
    if (!oldName.startsWith(requiredVarPrefix)) {
      const bodyOnly = pr.cssText.replace(/^@property\s+--[^\s{]+/i, '').trim();
      const slug = sanitizeSemantic(oldName.slice(2)) || 'prop';
      const fullHash = hashBase36(oldName + '|' + bodyOnly, 10);
      let len = 5;
      newName = requiredVarPrefix + slug + '-' + fullHash.slice(0, len);
      while (usedNewNames.has(newName) && usedNewNames.get(newName) !== bodyOnly && len < fullHash.length) {
        len++;
        newName = requiredVarPrefix + slug + '-' + fullHash.slice(0, len);
      }
      usedNewNames.set(newName, bodyOnly);
      renameMap.set(oldName, newName);
      rewrittenRules.push({
        oldName,
        name: newName,
        cssText: '@property ' + newName + ' ' + bodyOnly
      });
    } else {
      rewrittenRules.push(pr);
    }
  }

  if (renameMap.size === 0) return rewrittenRules;

  function rewriteVarRefsInText(val) {
    if (!val || val.indexOf('--') === -1) return val;
    let out = val;
    for (const [oldName, newName] of renameMap.entries()) {
      if (out.indexOf(oldName) !== -1) {
        const re = new RegExp(oldName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![a-zA-Z0-9_-])', 'g');
        out = out.replace(re, newName);
      }
    }
    return out;
  }

  const allWithRoot = [rootFin].concat(allFins);
  for (let i = 0; i < allWithRoot.length; i++) {
    const fin = allWithRoot[i];
    for (let b = 0; b < fin.compressedBands.length; b++) {
      for (const pMap of fin.compressedBands[b].values()) {
        for (const [p, e] of Array.from(pMap.entries())) {
          if (e && e.value && e.value.indexOf('--') !== -1) {
            e.value = rewriteVarRefsInText(e.value);
          }
          if (renameMap.has(p)) {
            pMap.delete(p);
            pMap.set(renameMap.get(p), e);
          }
        }
      }
    }
    if (fin.compressedLeftover) {
      for (let k = 0; k < fin.compressedLeftover.length; k++) {
        const it = fin.compressedLeftover[k];
        if (it.value && it.value.indexOf('--') !== -1) {
          it.value = rewriteVarRefsInText(it.value);
        }
        if (renameMap.has(it.prop)) {
          it.prop = renameMap.get(it.prop);
        }
      }
    }
  }

  if (usedKeyframes) {
    for (let i = 0; i < usedKeyframes.length; i++) {
      if (usedKeyframes[i].cssText && usedKeyframes[i].cssText.indexOf('--') !== -1) {
        usedKeyframes[i].cssText = rewriteVarRefsInText(usedKeyframes[i].cssText);
      }
    }
  }

  return rewrittenRules;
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
        m: hasMarkers ? Array.from(markers).sort() : null,
        f: fin.needsFormControlWrapperContents ? 1 : null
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
        const hFull = hashBase36(sigStr, 10);
        let len = 5;
        let candidate = prefix + semantic + '-' + hFull.slice(0, len);
        while (usedNames.has(candidate) && usedNames.get(candidate) !== sigStr && len < hFull.length) {
          len++;
          candidate = prefix + semantic + '-' + hFull.slice(0, len);
        }
        cls = candidate;
        sigToClass.set(sigStr, cls);
        usedNames.set(cls, sigStr);
        classRegistry.set(cls, {
          className: cls,
          semantic,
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

function canonicalFinOwnSig(fin, bands) {
  const bArr = [];
  for (let b = 0; b < bands.length; b++) {
    const tm = fin.compressedBands[b];
    if (!tm || tm.size === 0) {
      bArr.push(null);
      continue;
    }
    const keys = Array.from(tm.keys()).filter(k => !k.startsWith('ctx:')).sort(compareTargetKeysForEmit);
    if (keys.length === 0) {
      bArr.push(null);
      continue;
    }
    const obj = {};
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      const decl = formatDeclList(tm.get(k));
      if (decl) obj[k] = decl;
    }
    bArr.push(Object.keys(obj).length > 0 ? obj : null);
  }
  const lArr = [];
  if (fin.compressedLeftover && fin.compressedLeftover.length > 0) {
    for (let k = 0; k < fin.compressedLeftover.length; k++) {
      const it = fin.compressedLeftover[k];
      if (it.targetKey && it.targetKey.startsWith('ctx:')) continue;
      lArr.push([it.mediaKey || '', it.targetKey || 'self', it.prop, it.important ? it.value + '!' : it.value]);
    }
  }
  return canonicalStringify({ b: bArr, l: lArr.length > 0 ? lArr : null, f: fin.needsFormControlWrapperContents ? 1 : null });
}

function formatCleanSemanticStem(entry) {
  const raw = entry.semantic || 'el';
  if (entry.isModifier && raw.indexOf('--') !== -1) {
    const idx = raw.indexOf('--');
    const left = sanitizeSemantic(raw.slice(0, idx)) || 'comp';
    const right = sanitizeSemantic(raw.slice(idx + 2)) || 'mod';
    return left + '--' + right;
  }
  return sanitizeSemantic(raw) || 'el';
}

function finalizeContentHashedNames(synth, bands, options) {
  const prefix = (options && options.prefix) || 'ohc-';
  const ordered = synth.orderedClasses || [];
  const svgDescs = synth.svgDescClasses || [];

  const ownSigByOld = new Map();
  const ownHashByOld = new Map();
  ownHashByOld.set(synth.tempRootClass, 'ROOT');

  for (let i = 0; i < ordered.length; i++) {
    const entry = ordered[i];
    const sig = canonicalFinOwnSig(entry.fin, bands);
    ownSigByOld.set(entry.className, sig);
    ownHashByOld.set(entry.className, hashBase36(sig, 8));
  }

  // Index incoming & outgoing ctx rules per old class name
  const incomingCtxByOld = new Map(); // oldSubjName -> Array<string>
  const outgoingCtxByOldAnc = new Map(); // oldAncName -> Array<{ subjOldName, keyPrefix, declSig }>

  for (let i = 0; i < ordered.length; i++) {
    const entry = ordered[i];
    const fin = entry.fin;
    if (!fin.ctxMeta || fin.ctxMeta.size === 0) continue;

    const inList = [];
    for (let b = 0; b < bands.length; b++) {
      const tm = fin.compressedBands[b];
      if (!tm) continue;
      for (const [tKey, pMap] of tm.entries()) {
        if (!tKey.startsWith('ctx:')) continue;
        const meta = fin.ctxMeta.get(tKey);
        if (!meta) continue;
        const rawAnc = synth.elToClass.get(meta.ancEl);
        if (!rawAnc) continue;
        const ancOld = rawAnc.split(/\s+/)[0];
        const declSig = formatDeclList(pMap);
        if (!declSig) continue;
        const ancOwnHash = ownHashByOld.get(ancOld) || ancOld;
        inList.push('b' + b + '|' + ancOwnHash + '|' + meta.ancDyn + '|' + meta.comb + '|' + (meta.subjectSuffix || '') + '|' + declSig);
        let outArr = outgoingCtxByOldAnc.get(ancOld);
        if (!outArr) { outArr = []; outgoingCtxByOldAnc.set(ancOld, outArr); }
        outArr.push({
          subjOldName: entry.className,
          keyPrefix: 'b' + b + '|' + meta.ancDyn + '|' + meta.comb + '|' + (meta.subjectSuffix || ''),
          declSig
        });
      }
    }
    if (fin.compressedLeftover && fin.compressedLeftover.length > 0) {
      for (let k = 0; k < fin.compressedLeftover.length; k++) {
        const it = fin.compressedLeftover[k];
        if (!it.targetKey || !it.targetKey.startsWith('ctx:')) continue;
        const meta = fin.ctxMeta.get(it.targetKey);
        if (!meta) continue;
        const rawAnc = synth.elToClass.get(meta.ancEl);
        if (!rawAnc) continue;
        const ancOld = rawAnc.split(/\s+/)[0];
        const ancOwnHash = ownHashByOld.get(ancOld) || ancOld;
        const valSig = it.prop + ':' + (it.important ? it.value + '!' : it.value);
        inList.push('l|' + (it.mediaKey || '') + '|' + ancOwnHash + '|' + meta.ancDyn + '|' + meta.comb + '|' + (meta.subjectSuffix || '') + '|' + valSig);
        let outArr = outgoingCtxByOldAnc.get(ancOld);
        if (!outArr) { outArr = []; outgoingCtxByOldAnc.set(ancOld, outArr); }
        outArr.push({
          subjOldName: entry.className,
          keyPrefix: 'l|' + (it.mediaKey || '') + '|' + meta.ancDyn + '|' + meta.comb + '|' + (meta.subjectSuffix || ''),
          declSig: valSig
        });
      }
    }
    if (inList.length > 0) {
      inList.sort();
      incomingCtxByOld.set(entry.className, inList);
    }
  }

  // Finalize SVG descendant class names first and index them under their owning SVG class
  const svgDescFinalByOld = new Map();
  const outgoingSvgByOldSvg = new Map();
  const usedSvgDescNames = new Map(); // finalDescName -> sig

  for (let i = 0; i < svgDescs.length; i++) {
    const item = svgDescs[i];
    const svgOwnHash = ownHashByOld.get(item.svgClass) || '';
    const descSig = canonicalFinOwnSig(item.fin, bands) + '|svg:' + svgOwnHash;
    const hFull = hashBase36(descSig, 10);
    let len = 5;
    let finalDesc = prefix + 'svgp-' + hFull.slice(0, len);
    while (usedSvgDescNames.has(finalDesc) && usedSvgDescNames.get(finalDesc) !== descSig && len < hFull.length) {
      len++;
      finalDesc = prefix + 'svgp-' + hFull.slice(0, len);
    }
    usedSvgDescNames.set(finalDesc, descSig);
    svgDescFinalByOld.set(item.className, finalDesc);
    let outSvg = outgoingSvgByOldSvg.get(item.svgClass);
    if (!outSvg) { outSvg = []; outgoingSvgByOldSvg.set(item.svgClass, outSvg); }
    outSvg.push(finalDesc + '|' + descSig);
  }

  // Stabilize final content-hashed class names (DAG fixpoint: leaf subjects -> ancestors)
  let finalNameByOld = new Map();
  let fullSigByOld = new Map();
  for (let pass = 0; pass < 6; pass++) {
    const nextFinal = new Map();
    const nextFullSig = new Map();
    const usedBySig = new Map(); // candidateName -> fullSig
    let changed = false;

    for (let i = 0; i < ordered.length; i++) {
      const entry = ordered[i];
      const oldName = entry.className;
      const inCtx = incomingCtxByOld.get(oldName) || null;
      const rawOutCtx = outgoingCtxByOldAnc.get(oldName);
      let outCtx = null;
      if (rawOutCtx && rawOutCtx.length > 0) {
        outCtx = rawOutCtx.map(x => {
          const subjFinal = finalNameByOld.get(x.subjOldName) || ownHashByOld.get(x.subjOldName) || x.subjOldName;
          return x.keyPrefix + '|' + subjFinal + '|' + x.declSig;
        }).sort();
      }
      const rawOutSvg = outgoingSvgByOldSvg.get(oldName);
      const outSvg = rawOutSvg && rawOutSvg.length > 0 ? rawOutSvg.slice().sort() : null;

      const fullSig = canonicalStringify({
        o: ownSigByOld.get(oldName),
        i: inCtx,
        x: outCtx,
        s: outSvg
      });

      const stem = formatCleanSemanticStem(entry);
      const hFull = hashBase36(fullSig, 10);
      let len = 5;
      let cand = prefix + stem + '-' + hFull.slice(0, len);
      while (usedBySig.has(cand) && usedBySig.get(cand) !== fullSig && len < hFull.length) {
        len++;
        cand = prefix + stem + '-' + hFull.slice(0, len);
      }
      usedBySig.set(cand, fullSig);
      nextFinal.set(oldName, cand);
      nextFullSig.set(oldName, fullSig);
      if (finalNameByOld.get(oldName) !== cand) {
        changed = true;
      }
    }

    finalNameByOld = nextFinal;
    fullSigByOld = nextFullSig;
    if (!changed) break;
  }

  // Apply final names & deduplicate identical classes (keep earliest firstOrder)
  const deduped = [];
  const seenFinal = new Set();
  for (let i = 0; i < ordered.length; i++) {
    const entry = ordered[i];
    const oldName = entry.className;
    const finalName = finalNameByOld.get(oldName) || oldName;
    entry.className = finalName;
    entry.signature = fullSigByOld.get(oldName) || entry.signature;
    if (!seenFinal.has(finalName)) {
      seenFinal.add(finalName);
      deduped.push(entry);
    }
  }
  synth.orderedClasses = deduped;

  // Remap elToClass (handles single classes, split "base mod" pairs, and SVG descendant classes)
  for (const [el, rawCls] of Array.from(synth.elToClass.entries())) {
    if (!rawCls || rawCls === synth.tempRootClass) continue;
    const parts = rawCls.split(/\s+/).filter(Boolean);
    const mapped = [];
    for (let i = 0; i < parts.length; i++) {
      const tok = parts[i];
      const next = finalNameByOld.get(tok) || svgDescFinalByOld.get(tok) || tok;
      if (mapped.indexOf(next) === -1) mapped.push(next);
    }
    synth.elToClass.set(el, mapped.join(' '));
  }

  // Remap svgDescClasses
  const dedupedSvg = [];
  const seenSvgKey = new Set();
  for (let i = 0; i < svgDescs.length; i++) {
    const item = svgDescs[i];
    item.className = svgDescFinalByOld.get(item.className) || item.className;
    item.svgClass = finalNameByOld.get(item.svgClass) || item.svgClass;
    const k = item.svgClass + '::' + item.className;
    if (!seenSvgKey.has(k)) {
      seenSvgKey.add(k);
      dedupedSvg.push(item);
    }
  }
  synth.svgDescClasses = dedupedSvg;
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

// ===== emit-html.js =====

// OHC Compiler - Safe Dialect & Preview HTML Serialization (Step 12)

const VOID_HTML_TAGS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input',
  'link', 'meta', 'param', 'source', 'track', 'wbr'
]);

const UNSAFE_REMOVE_TAGS = new Set([
  'script', 'style', 'link', 'meta', 'base', 'title', 'noscript', 'template',
  'iframe', 'foreignobject', 'applet', 'frame', 'frameset', 'object', 'embed'
]);

const SVG_ANIM_TAGS = new Set([
  'animate', 'set', 'animatetransform', 'animatemotion'
]);

const SVG_ANIM_FORBIDDEN_ATTR_TARGET_RE = /^(?:(?:xlink:)?href|on.*|src|srcdoc|action|formaction|data|style)$/i;

const ALLOWED_HTML_ATTRS = new Set([
  'id', 'role', 'href', 'src', 'srcset', 'sizes', 'alt', 'title',
  'target', 'rel', 'width', 'height', 'loading', 'decoding', 'fetchpriority',
  'crossorigin', 'referrerpolicy', 'lang', 'dir', 'tabindex', 'hidden', 'open',
  'colspan', 'rowspan', 'scope', 'headers', 'datetime', 'cite', 'download',
  'controls', 'autoplay', 'loop', 'muted', 'playsinline', 'poster', 'preload',
  'allow', 'allowfullscreen', 'frameborder', 'sandbox',
  // Microdata, popover & media track attributes
  'itemscope', 'itemprop', 'itemtype', 'itemid', 'itemref',
  'popover', 'popovertarget', 'popovertargetaction',
  'kind', 'srclang', 'default',
  // Form attributes
  'type', 'name', 'value', 'placeholder', 'required', 'disabled', 'readonly',
  'checked', 'selected', 'multiple', 'min', 'max', 'step', 'minlength',
  'maxlength', 'pattern', 'autocomplete', 'autofocus', 'for', 'action',
  'method', 'enctype', 'novalidate', 'rows', 'cols', 'wrap', 'accept',
  'capture', 'list', 'form', 'inputmode', 'spellcheck', 'contenteditable',
  'start', 'reversed', 'label', 'media'
]);

const URL_ATTRS = new Set(['href', 'src', 'action', 'formaction', 'poster', 'xlink:href', 'data']);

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

const ALLOWED_RASTER_DATA_MIMES = new Set([
  'image/png', 'image/jpeg', 'image/jpg', 'image/gif', 'image/webp', 'image/avif'
]);

function isAllowedDataUrl(compactLower, allowSvgImage) {
  const commaIdx = compactLower.indexOf(',');
  if (commaIdx === -1) return false;
  const meta = compactLower.slice(5, commaIdx);
  const semiIdx = meta.indexOf(';');
  const mime = semiIdx === -1 ? meta : meta.slice(0, semiIdx);
  if (ALLOWED_RASTER_DATA_MIMES.has(mime)) {
    return true;
  }
  if (allowSvgImage && mime === 'image/svg+xml') {
    return true;
  }
  return (
    /^(?:font\/|application\/font-)[a-z0-9._-]+$/.test(mime) &&
    mime.indexOf('svg') === -1 &&
    mime.indexOf('xml') === -1 &&
    mime.indexOf('html') === -1
  );
}

function isUnsafeUrl(val, opts) {
  if (!val) return false;
  const compact = String(val).replace(/[\x00-\x20]+/g, '').toLowerCase();
  const allowSvgImage = Boolean(opts && opts.allowSvgImage);
  return (
    compact.startsWith('javascript:') ||
    compact.startsWith('vbscript:') ||
    (compact.startsWith('data:') && !isAllowedDataUrl(compact, allowSvgImage))
  );
}

function isAllowedHtmlAttr(nameLower) {
  if (nameLower === 'class' || nameLower === 'style' || nameLower === 'srcdoc') return false;
  if (nameLower.startsWith('on')) return false;
  if (nameLower.startsWith('data-') || nameLower.startsWith('aria-')) return true;
  return ALLOWED_HTML_ATTRS.has(nameLower);
}

const PRE_HTML_TAGS = new Set(['pre', 'textarea', 'code']);
const PRESERVE_WS_RE = /^(?:pre|pre-wrap|pre-line|break-spaces)$/i;
const PURE_INLINE_TEXT_TAGS = new Set([
  'span', 'strong', 'b', 'em', 'i', 'u', 's', 'small', 'mark', 'sub', 'sup', 'code', 'kbd', 'abbr', 'cite', 'q', 'time'
]);
const NON_TEXT_BLOCK_JOIN_CONTAINERS = new Set([
  'div', 'li', 'figcaption', 'section', 'article', 'header', 'footer', 'nav', 'aside', 'main'
]);

const NON_BLOCK_JOIN_DISPLAYS = new Set([
  'flex', 'inline-flex', 'grid', 'inline-grid',
  'table', 'inline-table', 'table-row', 'table-row-group', 'table-header-group', 'table-footer-group',
  'contents'
]);

function isUnsafeSvgAnimationEl(el) {
  const attrName = (SAFE_DOM.getAttr(el, 'attributeName') || SAFE_DOM.getAttr(el, 'attributename') || '').trim();
  if (attrName && SVG_ANIM_FORBIDDEN_ATTR_TARGET_RE.test(attrName)) {
    return true;
  }
  const valueAttrs = ['values', 'to', 'from', 'by'];
  for (let i = 0; i < valueAttrs.length; i++) {
    const raw = SAFE_DOM.getAttr(el, valueAttrs[i]);
    if (!raw) continue;
    if (isUnsafeUrl(raw)) return true;
    const parts = raw.split(';');
    for (let j = 0; j < parts.length; j++) {
      if (isUnsafeUrl(parts[j])) return true;
    }
  }
  return false;
}

function isExternalSvgUseEl(el) {
  const href = SAFE_DOM.getAttr(el, 'href') || SAFE_DOM.getAttr(el, 'xlink:href') || '';
  const trimmed = href.trim();
  if (!trimmed) return false;
  if (!trimmed.startsWith('#')) return true;
  if (isUnsafeUrl(trimmed)) return true;
  return false;
}

function nodePreservesWhitespace(node, fin) {
  const docBody = SAFE_DOM.body(document);
  let cur = node;
  while (cur && cur !== docBody) {
    if (PRE_HTML_TAGS.has(SAFE_DOM.tagName(cur).toLowerCase())) return true;
    cur = SAFE_DOM.parentEl(cur);
  }
  if (fin && fin.bandMaps) {
    for (let b = 0; b < fin.bandMaps.length; b++) {
      const sm = fin.bandMaps[b].get('self');
      const ws = sm ? sm.get('white-space') : null;
      if (ws && PRESERVE_WS_RE.test(String(ws.value || '').trim())) return true;
    }
  }
  if (fin && fin.compressedLeftover) {
    for (let k = 0; k < fin.compressedLeftover.length; k++) {
      const it = fin.compressedLeftover[k];
      if (it.targetKey === 'self' && it.prop === 'white-space' && PRESERVE_WS_RE.test(String(it.value || '').trim())) {
        return true;
      }
    }
  }
  try {
    const cs = SAFE_DOM.getComputedStyle(window, node);
    if (cs && PRESERVE_WS_RE.test(String(cs.whiteSpace || '').trim())) return true;
  } catch (e) {}
  return false;
}

function normalizeSrcsetAttr(rawSrcset, baseUrl, urlTracker) {
  const s = String(rawSrcset || '');
  if (!s.trim()) return s;
  const parts = [];
  let i = 0;
  const len = s.length;
  while (i < len) {
    while (i < len && /[\s,]/.test(s[i])) i++;
    if (i >= len) break;
    const start = i;
    while (i < len && !/\s/.test(s[i])) i++;
    let urlToken = s.slice(start, i);
    let desc = '';
    if (urlToken.endsWith(',')) {
      urlToken = trimEndChar(urlToken, ',');
    } else {
      const descStart = i;
      let paren = 0;
      while (i < len) {
        if (s[i] === '(') paren++;
        else if (s[i] === ')' && paren > 0) paren--;
        else if (s[i] === ',' && paren === 0) break;
        i++;
      }
      desc = s.slice(descStart, i).trim();
      if (i < len && s[i] === ',') i++;
    }
    if (!urlToken) continue;
    if (isUnsafeUrl(urlToken)) continue;
    const info = classifyAndNormalizeUrl(urlToken, baseUrl);
    trackClassifiedUrl(info, urlTracker);
    const outUrl = info.url || urlToken;
    parts.push(desc ? (outUrl + ' ' + desc) : outUrl);
  }
  return parts.join(', ');
}

function childHasNonInlineDisplay(el, finByEl) {
  const fin = finByEl ? finByEl.get(el) : null;
  if (fin && fin.bandMaps) {
    for (let b = 0; b < fin.bandMaps.length; b++) {
      const sm = fin.bandMaps[b].get('self');
      const d = sm ? sm.get('display') : null;
      if (d && d.value && d.value !== 'inline') return true;
    }
  }
  if (fin && fin.compressedLeftover) {
    for (let k = 0; k < fin.compressedLeftover.length; k++) {
      const it = fin.compressedLeftover[k];
      if (it.targetKey === 'self' && it.prop === 'display' && it.value && it.value !== 'inline') return true;
    }
  }
  return false;
}

const BLOCK_HTML_TAGS = new Set([
  'address', 'article', 'aside', 'blockquote', 'details', 'dialog', 'dd', 'div',
  'dl', 'dt', 'fieldset', 'figcaption', 'figure', 'footer', 'form',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hgroup', 'hr', 'li', 'main',
  'nav', 'ol', 'p', 'pre', 'section', 'table', 'tbody', 'thead', 'tfoot', 'tr', 'ul'
]);

function finHasNonBlockJoinDisplay(fin) {
  if (!fin) return false;
  if (fin.bandMaps) {
    for (let b = 0; b < fin.bandMaps.length; b++) {
      const sm = fin.bandMaps[b].get('self');
      const d = sm ? sm.get('display') : null;
      if (d && d.value && NON_BLOCK_JOIN_DISPLAYS.has(d.value)) return true;
    }
  }
  if (fin.compressedLeftover) {
    for (let k = 0; k < fin.compressedLeftover.length; k++) {
      const it = fin.compressedLeftover[k];
      if (it.targetKey === 'self' && it.prop === 'display' && it.value && NON_BLOCK_JOIN_DISPLAYS.has(it.value)) {
        return true;
      }
    }
  }
  return false;
}

function isPureInlineTextSubtree(el, finByEl) {
  const tag = SAFE_DOM.tagName(el).toLowerCase();
  if (!PURE_INLINE_TEXT_TAGS.has(tag)) return false;
  if (childHasNonInlineDisplay(el, finByEl)) return false;
  const kids = SAFE_DOM.childNodes(el);
  for (let i = 0; i < kids.length; i++) {
    const ch = kids[i];
    if (SAFE_DOM.nodeType(ch) === 1 && !isPureInlineTextSubtree(ch, finByEl)) {
      return false;
    }
  }
  return true;
}

function hasDirectlyAdjacentPureInlinePair(childList) {
  let prevInline = false;
  for (let i = 0; i < childList.length; i++) {
    const ch = childList[i];
    const nt = SAFE_DOM.nodeType(ch);
    if (nt === 8) continue;
    if (nt === 1 && PURE_INLINE_TEXT_TAGS.has(SAFE_DOM.tagName(ch).toLowerCase())) {
      if (prevInline) return true;
      prevInline = true;
    } else {
      prevInline = false;
    }
  }
  return false;
}

function hasDirectChildCtxRuleFrom(parentEl, childEls, finByEl) {
  for (let i = 0; i < childEls.length; i++) {
    const cfin = finByEl ? finByEl.get(childEls[i]) : null;
    if (!cfin || !cfin.ctxMeta) continue;
    for (const meta of cfin.ctxMeta.values()) {
      if (meta && meta.comb === '>' && meta.ancEl === parentEl) return true;
    }
  }
  return false;
}

function finHasFlexOrGridDisplay(fin) {
  if (!fin || !fin.bandMaps) return false;
  for (let b = 0; b < fin.bandMaps.length; b++) {
    const sm = fin.bandMaps[b].get('self');
    const d = sm ? sm.get('display') : null;
    if (d && (d.value === 'flex' || d.value === 'inline-flex' || d.value === 'grid' || d.value === 'inline-grid')) {
      return true;
    }
  }
  if (fin.compressedLeftover) {
    for (let k = 0; k < fin.compressedLeftover.length; k++) {
      const it = fin.compressedLeftover[k];
      if (it.targetKey === 'self' && it.prop === 'display' &&
          (it.value === 'flex' || it.value === 'inline-flex' || it.value === 'grid' || it.value === 'inline-grid')) {
        return true;
      }
    }
  }
  return false;
}

function finHasNonPositionedPseudo(fin) {
  if (!fin || !fin.bandMaps) return false;
  for (let b = 0; b < fin.bandMaps.length; b++) {
    for (const [tKey, pMap] of fin.bandMaps[b].entries()) {
      if (!tKey.endsWith('::before') && !tKey.endsWith('::after')) continue;
      const c = pMap.get('content');
      if (!c || !c.value || c.value === 'none' || c.value === 'normal') continue;
      const pos = pMap.get('position');
      if (pos && (pos.value === 'absolute' || pos.value === 'fixed')) continue;
      return true;
    }
  }
  if (fin.compressedLeftover) {
    const pseudoContent = new Set();
    const pseudoAbs = new Set();
    for (let k = 0; k < fin.compressedLeftover.length; k++) {
      const it = fin.compressedLeftover[k];
      if (!it.targetKey || (!it.targetKey.endsWith('::before') && !it.targetKey.endsWith('::after'))) continue;
      if (it.prop === 'content' && it.value && it.value !== 'none' && it.value !== 'normal') pseudoContent.add(it.targetKey);
      if (it.prop === 'position' && (it.value === 'absolute' || it.value === 'fixed')) pseudoAbs.add(it.targetKey);
    }
    for (const tk of pseudoContent) {
      if (!pseudoAbs.has(tk)) return true;
    }
  }
  return false;
}

function finNeedsListInlineWrap(fin) {
  if (!fin || !fin.bandMaps) return false;
  if (finHasNonPositionedPseudo(fin)) return true;
  for (let b = 0; b < fin.bandMaps.length; b++) {
    const sm = fin.bandMaps[b].get('self');
    if (!sm) continue;
    const lsp = sm.get('list-style-position');
    if (lsp && lsp.value === 'inside') return true;
    const to = sm.get('text-overflow');
    if (to && to.value && to.value !== 'clip' && to.value !== 'initial') return true;
  }
  return false;
}

function serializeSvgNode(el, finByEl, elToClass, isSvgRoot, svgBoxes, explicitBaseUrl, urlTracker) {
  const tagName = SAFE_DOM.tagName(el); // preserve SVG case (linearGradient, clipPath, etc.)
  const tagLower = tagName.toLowerCase();
  if (UNSAFE_REMOVE_TAGS.has(tagLower) || SKIP_TAGS.has(tagLower)) return '';
  if (SVG_ANIM_TAGS.has(tagLower) && isUnsafeSvgAnimationEl(el)) return '';
  if (tagLower === 'use' && isExternalSvgUseEl(el)) return '';

  const attrs = [];
  const fin = finByEl.get(el);
  const presAttrs = (!isSvgRoot && fin && fin.svgPresentationAttrs) ? fin.svgPresentationAttrs : null;
  const descCls = (!isSvgRoot && elToClass.has(el)) ? elToClass.get(el) : null;
  const rootCls = (isSvgRoot && elToClass.has(el)) ? elToClass.get(el) : null;

  const emittedAttrNames = new Set();

  if (rootCls) {
    attrs.push('class="' + escapeHtmlAttr(rootCls) + '"');
    emittedAttrNames.add('class');
  } else if (descCls) {
    attrs.push('class="' + escapeHtmlAttr(descCls) + '"');
    emittedAttrNames.add('class');
  }

  const rawAttrs = SAFE_DOM.attrs(el);
  for (let i = 0; i < rawAttrs.length; i++) {
    const attr = rawAttrs[i];
    const name = attr.name;
    const lower = name.toLowerCase();
    if (lower === 'style' || lower === 'class' || lower === 'srcdoc' || lower === 'data-ohc-shadow-host' || lower.startsWith('on')) continue;
    if (presAttrs && presAttrs.has(lower)) continue; // will emit resolved presentation attr below
    let val = attr.value;
    if (URL_ATTRS.has(lower)) {
      if (isUnsafeUrl(val)) {
        val = '#';
      } else {
        const info = classifyAndNormalizeUrl(val, explicitBaseUrl);
        trackClassifiedUrl(info, urlTracker);
        if (info.url) val = info.url;
      }
    }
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

  if (isSvgRoot && svgBoxes) {
    const box = svgBoxes.get(el);
    if (box && box.needsBlackFill && !emittedAttrNames.has('fill')) {
      attrs.push('fill="rgb(0, 0, 0)"');
      emittedAttrNames.add('fill');
    }
  }

  let out = '<' + tagName + (attrs.length ? ' ' + attrs.join(' ') : '') + '>';
  const kids = SAFE_DOM.childNodes(el);
  for (let i = 0; i < kids.length; i++) {
    const child = kids[i];
    const nt = SAFE_DOM.nodeType(child);
    if (nt === 3) {
      out += escapeHtmlText(SAFE_DOM.nodeValue(child));
    } else if (nt === 1) {
      out += serializeSvgNode(child, finByEl, elToClass, false, svgBoxes, explicitBaseUrl, urlTracker);
    }
  }
  out += '</' + tagName + '>';
  return out;
}

function emitBodyHtml(rootClass, finByEl, elToClass, options, reportData, svgBoxes, urlTracker, extraRootClasses) {
  const body = SAFE_DOM.body(document);
  const docEl = SAFE_DOM.docEl(document);
  const explicitBaseUrl = (options && typeof options.baseUrl === 'string' && /^https?:\/\//i.test(options.baseUrl.trim()))
    ? options.baseUrl.trim()
    : null;

  // H2: Preserve dir and lang from body / html onto the root wrapper
  const rootClassList = [rootClass].concat(Array.isArray(extraRootClasses) ? extraRootClasses : []).filter(Boolean);
  const rootAttrs = ['class="' + escapeHtmlAttr(rootClassList.join(' ')) + '"'];
  const rawDir = (SAFE_DOM.getAttr(body, 'dir') || SAFE_DOM.getAttr(docEl, 'dir') || '').trim().toLowerCase();
  if (rawDir === 'rtl' || rawDir === 'ltr' || rawDir === 'auto') {
    rootAttrs.push('dir="' + escapeHtmlAttr(rawDir) + '"');
  }
  const rawLang = (SAFE_DOM.getAttr(body, 'lang') || SAFE_DOM.getAttr(docEl, 'lang') || '').trim();
  if (rawLang) {
    rootAttrs.push('lang="' + escapeHtmlAttr(rawLang) + '"');
  }

  if (!body) return '<div ' + rootAttrs.join(' ') + '></div>';

  const keepAuthored = Boolean(options && options.keepAuthoredClasses);
  const imageSet = new Set();

  function walkNode(node) {
    const nt = SAFE_DOM.nodeType(node);
    if (nt === 3) {
      return escapeHtmlText(SAFE_DOM.nodeValue(node));
    }
    if (nt !== 1) {
      return '';
    }
    const tagLower = SAFE_DOM.tagName(node).toLowerCase();
    if (UNSAFE_REMOVE_TAGS.has(tagLower) || SKIP_TAGS.has(tagLower)) return '';
    if (SAFE_DOM.hasAttr(node, 'data-ohc-host') || SAFE_DOM.hasAttr(node, 'data-ohc-harness')) return '';

    const fin = finByEl.get(node);

    if (tagLower === 'svg') {
      return serializeSvgNode(node, finByEl, elToClass, true, svgBoxes, explicitBaseUrl, urlTracker);
    }

    const attrs = [];
    const genCls = elToClass.get(node) || '';
    const classes = [];
    if (genCls) {
      const parts = genCls.split(/\s+/).filter(Boolean);
      for (let i = 0; i < parts.length; i++) classes.push(parts[i]);
    }
    if (keepAuthored) {
      const rawCls = (SAFE_DOM.getAttr(node, 'class') || '').trim().split(/\s+/).filter(Boolean);
      for (let i = 0; i < rawCls.length; i++) {
        if (!isUtilityOrStateClass(rawCls[i]) && !classes.includes(rawCls[i])) {
          classes.push(rawCls[i]);
        }
      }
    }
    if (classes.length > 0) {
      attrs.push('class="' + escapeHtmlAttr(classes.join(' ')) + '"');
    }

    const rawAttrs = SAFE_DOM.attrs(node);
    for (let i = 0; i < rawAttrs.length; i++) {
      const attr = rawAttrs[i];
      const lower = attr.name.toLowerCase();
      if (lower === 'data-ohc-src' || lower === 'data-ohc-shadow-host') continue;
      if (!isAllowedHtmlAttr(lower)) continue;
      let val = attr.value;
      if (lower === 'srcset') {
        val = normalizeSrcsetAttr(val, explicitBaseUrl, urlTracker);
      } else if (URL_ATTRS.has(lower)) {
        if (isUnsafeUrl(val, { allowSvgImage: tagLower === 'img' && lower === 'src' })) {
          val = '#';
        } else {
          const info = classifyAndNormalizeUrl(val, explicitBaseUrl);
          trackClassifiedUrl(info, urlTracker);
          if (info.url) val = info.url;
        }
      }
      if ((lower === 'src' && tagLower === 'img') && val && !val.startsWith('data:')) {
        imageSet.add(val);
      }
      if (val === '' && (lower === 'disabled' || lower === 'checked' || lower === 'required' || lower === 'readonly' || lower === 'selected' || lower === 'multiple' || lower === 'hidden' || lower === 'open' || lower === 'controls' || lower === 'autoplay' || lower === 'loop' || lower === 'muted' || lower === 'playsinline' || lower === 'novalidate' || lower === 'autofocus' || lower === 'itemscope' || lower === 'reversed' || lower === 'default')) {
        attrs.push(lower);
      } else {
        attrs.push(lower + '="' + escapeHtmlAttr(val) + '"');
      }
    }

    if (VOID_HTML_TAGS.has(tagLower)) {
      return '<' + tagLower + (attrs.length ? ' ' + attrs.join(' ') : '') + '>';
    }

    const childList = SAFE_DOM.childNodes(node);

    // C.5 + L1b: Oxygen wraps bare text inside <li> and mixed element+text containers in a block <div class="oxy-text">,
    // breaking inline ::before/::after bullets and flex/grid item counts/blockification.
    // Emit surgical explicit <span> wrappers in dialect HTML EXCEPT inside white-space: pre* / <pre>/<textarea>/<code>
    // containers where wrapping or trimming would alter whitespace (L1b).
    let inner = '';
    const preserveWs = nodePreservesWhitespace(node, fin);
    if (fin && !preserveWs) {
      const isFlexOrGrid = finHasFlexOrGridDisplay(fin);
      const visibleElemChildren = [];
      let hasNonWsText = false;
      for (let i = 0; i < childList.length; i++) {
        const ch = childList[i];
        const cnt = SAFE_DOM.nodeType(ch);
        if (cnt === 3) {
          const nv = SAFE_DOM.nodeValue(ch);
          if (nv && nv.trim() !== '') hasNonWsText = true;
        } else if (cnt === 1) {
          const ct = SAFE_DOM.tagName(ch).toLowerCase();
          if (!UNSAFE_REMOVE_TAGS.has(ct) && !SKIP_TAGS.has(ct) &&
              !SAFE_DOM.hasAttr(ch, 'data-ohc-host') && !SAFE_DOM.hasAttr(ch, 'data-ohc-harness')) {
            visibleElemChildren.push(ch);
          }
        }
      }

      if (isFlexOrGrid && hasNonWsText && visibleElemChildren.length > 0) {
        // Wrap each direct non-whitespace text node in <span> so it stays an independent flex/grid item
        for (let i = 0; i < childList.length; i++) {
          const ch = childList[i];
          if (SAFE_DOM.nodeType(ch) === 3) {
            const nv = SAFE_DOM.nodeValue(ch);
            const trimmed = nv ? nv.trim() : '';
            if (trimmed) inner += '<span>' + escapeHtmlText(trimmed) + '</span>';
          } else {
            inner += walkNode(ch);
          }
        }
      } else if (tagLower === 'li' && !isFlexOrGrid && finNeedsListInlineWrap(fin)) {
        const hasBlockChild = visibleElemChildren.some(c => BLOCK_HTML_TAGS.has(SAFE_DOM.tagName(c).toLowerCase()));
        const isAlreadySingleSpan = !hasNonWsText && visibleElemChildren.length === 1 &&
          SAFE_DOM.tagName(visibleElemChildren[0]).toLowerCase() === 'span';
        if (!hasBlockChild && !isAlreadySingleSpan) {
          const hasClassedChild = visibleElemChildren.some(c => Boolean(elToClass.get(c)));
          if (!hasClassedChild) {
            let rawInner = '';
            for (let i = 0; i < childList.length; i++) rawInner += walkNode(childList[i]);
            inner = rawInner.trim() ? '<span>' + rawInner + '</span>' : rawInner;
          } else if (hasNonWsText) {
            for (let i = 0; i < childList.length; i++) {
              const ch = childList[i];
              const nv = SAFE_DOM.nodeType(ch) === 3 ? SAFE_DOM.nodeValue(ch) : '';
              if (SAFE_DOM.nodeType(ch) === 3 && nv && nv.trim() !== '') {
                inner += '<span>' + escapeHtmlText(nv) + '</span>';
              } else {
                inner += walkNode(ch);
              }
            }
          } else {
            for (let i = 0; i < childList.length; i++) inner += walkNode(childList[i]);
          }
        } else {
          for (let i = 0; i < childList.length; i++) inner += walkNode(childList[i]);
        }
      } else if (
        !isFlexOrGrid &&
        !finHasNonBlockJoinDisplay(fin) &&
        NON_TEXT_BLOCK_JOIN_CONTAINERS.has(tagLower) &&
        visibleElemChildren.length >= 2 &&
        visibleElemChildren.every(c => isPureInlineTextSubtree(c, finByEl)) &&
        hasDirectlyAdjacentPureInlinePair(childList) &&
        !hasDirectChildCtxRuleFrom(node, visibleElemChildren, finByEl)
      ) {
        // Live Oxygen Text-split guard (design3/design4 logo): non-TEXT_TAGS containers (such as <div>)
        // holding directly adjacent pure-inline spans (e.g. <span>KA</span><span>MIL</span>) would otherwise
        // be split by Oxygen into separate Text elements whose template newlines inject a +7px space.
        // Wrapping the inline run in a single bare <span> lets Oxygen collapse it into one Text element
        // with verbatim inner_html (0px gap) and zero invisible characters (no U+2060) injected into content.
        let rawInner = '';
        for (let i = 0; i < childList.length; i++) rawInner += walkNode(childList[i]);
        inner = rawInner ? '<span>' + rawInner + '</span>' : rawInner;
      } else {
        for (let i = 0; i < childList.length; i++) inner += walkNode(childList[i]);
      }
    } else {
      for (let i = 0; i < childList.length; i++) {
        inner += walkNode(childList[i]);
      }
    }
    return '<' + tagLower + (attrs.length ? ' ' + attrs.join(' ') : '') + '>' + inner + '</' + tagLower + '>';
  }

  let bodyInner = '';
  const bodyChildren = SAFE_DOM.childNodes(body);
  for (let i = 0; i < bodyChildren.length; i++) {
    bodyInner += walkNode(bodyChildren[i]);
  }

  if (reportData) {
    reportData.externalAssets.images = Array.from(imageSet);
  }

  return '<div ' + rootAttrs.join(' ') + '>' + bodyInner + '</div>';
}

// ===== index.js =====

// OHC Compiler - Top-Level Entrypoint (window.OHCCompiler)

const VERSION = '0.2.0';

function captureSvgBoxes() {
  const boxes = new Map();
  const body = SAFE_DOM.body(document);
  if (!body) return boxes;
  const svgs = SAFE_DOM.elQSA(body, 'svg');
  for (let i = 0; i < svgs.length; i++) {
    const svg = svgs[i];
    // Skip nested SVGs inside another SVG
    const pEl = SAFE_DOM.parentEl(svg);
    if (pEl && SAFE_DOM.closest(pEl, 'svg')) continue;
    const rect = SAFE_DOM.rect(svg);
    const cs = SAFE_DOM.getComputedStyle(window, svg);
    const hasFillAttr = SAFE_DOM.hasAttr(svg, 'fill');
    boxes.set(svg, {
      width: rect.width,
      height: rect.height,
      display: cs.display || '',
      needsBlackFill: !hasFillAttr && cs.fill === 'rgb(0, 0, 0)' && cs.color !== 'rgb(0, 0, 0)'
    });
  }
  return boxes;
}

function replaceHostFunctionalPseudo(sel, hostAttrSel) {
  // ASCII-only lowercasing keeps string length, so indexes stay valid on the original ("\u0130".toLowerCase() is two chars).
  const lower = sel.replace(/[A-Z]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) + 32); });
  if (lower.indexOf(':host(') === -1) return sel;
  const len = sel.length;
  let out = '';
  let i = 0;
  while (i < len) {
    const idx = lower.indexOf(':host(', i);
    if (idx === -1) {
      out += sel.slice(i);
      break;
    }
    const closeIdx = sel.indexOf(')', idx + 6);
    if (closeIdx === -1) {
      // No ')' anywhere in the remainder: no further :host(...) can match.
      out += sel.slice(i);
      break;
    }
    if (closeIdx === idx + 6) {
      // Empty :host() does not match :host(<compound-selector>)
      out += sel.slice(i, idx + 6);
      i = idx + 6;
      continue;
    }
    // Strip leading whitespace inside (...), preserving at least 1 char (matching greedy \s*([^)]+))
    let innerStart = idx + 6;
    while (innerStart < closeIdx - 1 && /\s/.test(sel[innerStart])) innerStart++;
    out += sel.slice(i, idx) + hostAttrSel + sel.slice(innerStart, closeIdx);
    i = closeIdx + 1;
  }
  return out;
}

function scopeShadowCssText(cssText, hostAttrSel) {
  if (!cssText || !cssText.trim()) return '';
  const clean = stripCssComments(cssText);
  let out = '';
  let i = 0;
  const len = clean.length;
  function processBlock(start, end) {
    let pos = start;
    while (pos < end) {
      while (pos < end && /\s/.test(clean[pos])) pos++;
      if (pos >= end) break;
      const hStart = pos;
      while (pos < end && clean[pos] !== '{' && clean[pos] !== ';') {
        if (clean[pos] === '\\') { pos = skipEscape(clean, pos); continue; }
        if (clean[pos] === '"' || clean[pos] === "'") { pos = skipString(clean, pos); continue; }
        pos++;
      }
      if (pos >= end) break;
      if (clean[pos] === ';') {
        out += clean.slice(hStart, pos + 1);
        pos++;
        continue;
      }
      const header = clean.slice(hStart, pos).trim();
      const closeIdx = skipBalanced(clean, pos, '{', '}');
      if (header.startsWith('@')) {
        if (/^@(?:media|supports|layer|container)\b/i.test(header)) {
          out += header + '{';
          processBlock(pos + 1, closeIdx - 1);
          out += '}';
        } else {
          out += clean.slice(hStart, closeIdx);
        }
      } else {
        const parts = splitSelectorList(header);
        const scoped = parts.map((sel) => {
          const s = sel.trim();
          if (!s) return s;
          if (/:host\b/i.test(s)) {
            return replaceHostFunctionalPseudo(s, hostAttrSel).replace(/:host\b/gi, hostAttrSel);
          }
          return hostAttrSel + ' ' + s;
        }).filter(Boolean);
        out += scoped.join(', ') + clean.slice(pos, closeIdx);
      }
      pos = closeIdx;
    }
  }
  processBlock(0, len);
  return out;
}

function inspectAndFlattenShadowDom(reportData) {
  const body = SAFE_DOM.body(document);
  const injectedStyles = [];
  const stampedHosts = [];
  const shadowInfo = { flattened: 0, warnings: 0 };
  if (!body) return { shadowInfo, cleanup() {} };

  const headTarget = SAFE_DOM.head(document) || SAFE_DOM.docEl(document);
  const allEls = Array.from(SAFE_DOM.elQSA(body, '*'));
  let hostCounter = 0;

  for (let i = 0; i < allEls.length; i++) {
    const el = allEls[i];
    const tag = SAFE_DOM.tagName(el).toLowerCase();
    const sr = SAFE_DOM.shadowRoot(el);

    if (sr) {
      hostCounter++;
      const hostAttrVal = String(hostCounter);
      const hostSel = '[data-ohc-shadow-host="' + hostAttrVal + '"]';
      SAFE_DOM.setAttr(el, 'data-ohc-shadow-host', hostAttrVal);
      stampedHosts.push(el);

      // Collect <style> elements and adoptedStyleSheets inside shadow root
      let combinedCss = '';
      if (sr.adoptedStyleSheets && sr.adoptedStyleSheets.length > 0) {
        for (let s = 0; s < sr.adoptedStyleSheets.length; s++) {
          try {
            const rules = sr.adoptedStyleSheets[s].cssRules;
            for (let r = 0; r < rules.length; r++) combinedCss += rules[r].cssText + '\n';
          } catch (e) {}
        }
      }
      const srStyles = sr.querySelectorAll ? sr.querySelectorAll('style') : [];
      for (let s = 0; s < srStyles.length; s++) {
        combinedCss += (SAFE_DOM.textContent(srStyles[s]) || '') + '\n';
      }
      if (combinedCss.trim() && headTarget) {
        const st = SAFE_DOM.createElement(document, 'style');
        SAFE_DOM.setAttr(st, 'data-ohc-shadow-scoped', '1');
        st.textContent = scopeShadowCssText(combinedCss, hostSel);
        SAFE_DOM.appendChild(headTarget, st);
        injectedStyles.push(st);
      }

      // Flatten shadow DOM nodes into light DOM (substituting default <slot> if light children exist)
      const origLightChildren = Array.from(SAFE_DOM.childNodes(el));
      const shadowChildren = Array.from(sr.childNodes || []);
      const frag = SAFE_DOM.createDocumentFragment(document);
      let usedDefaultSlot = false;

      function cloneShadowNode(n) {
        const nt = SAFE_DOM.nodeType(n);
        if (nt === 3) return SAFE_DOM.createTextNode(document, SAFE_DOM.nodeValue(n) || '');
        if (nt !== 1) return null;
        const nTag = SAFE_DOM.tagName(n).toLowerCase();
        if (nTag === 'style' || nTag === 'script' || nTag === 'link') return null;
        if (nTag === 'slot') {
          const slotName = (SAFE_DOM.getAttr(n, 'name') || '').trim();
          const slotFrag = SAFE_DOM.createDocumentFragment(document);
          let matched = 0;
          for (let k = 0; k < origLightChildren.length; k++) {
            const lc = origLightChildren[k];
            const lnt = SAFE_DOM.nodeType(lc);
            if (!slotName) {
              if (lnt === 1 && SAFE_DOM.hasAttr(lc, 'slot')) continue;
              slotFrag.appendChild(lc.cloneNode(true));
              matched++;
            } else if (lnt === 1 && (SAFE_DOM.getAttr(lc, 'slot') || '').trim() === slotName) {
              slotFrag.appendChild(lc.cloneNode(true));
              matched++;
            }
          }
          if (!slotName) usedDefaultSlot = true;
          if (matched === 0) {
            const fbKids = SAFE_DOM.childNodes(n);
            for (let k = 0; k < fbKids.length; k++) {
              const c = cloneShadowNode(fbKids[k]);
              if (c) slotFrag.appendChild(c);
            }
          }
          return slotFrag;
        }
        const clone = n.cloneNode(false);
        const kids = SAFE_DOM.childNodes(n);
        for (let k = 0; k < kids.length; k++) {
          const c = cloneShadowNode(kids[k]);
          if (c) clone.appendChild(c);
        }
        return clone;
      }

      for (let k = 0; k < shadowChildren.length; k++) {
        const cloned = cloneShadowNode(shadowChildren[k]);
        if (cloned) frag.appendChild(cloned);
      }
      // Replace light DOM with flattened shadow tree (discarding old unslotted declarative template)
      while (SAFE_DOM.childNodes(el).length > 0) {
        SAFE_DOM.removeChild(el, SAFE_DOM.childNodes(el)[0]);
      }
      SAFE_DOM.appendChild(el, frag);
      shadowInfo.flattened++;
      continue;
    }

    if (tag === 'template' && SAFE_DOM.hasAttr(el, 'shadowrootmode')) {
      const mode = (SAFE_DOM.getAttr(el, 'shadowrootmode') || '').toLowerCase();
      shadowInfo.warnings++;
      reportData.warnings.push('Shadow DOM <template shadowrootmode="' + mode + '"> could not be flattened automatically');
    } else if (tag.indexOf('-') !== -1 && SAFE_DOM.children(el).length === 0 && !(SAFE_DOM.textContent(el) || '').trim()) {
      shadowInfo.warnings++;
      reportData.warnings.push('Custom element <' + tag + '> has no light DOM content (closed shadow root or JS-rendered content may be missing)');
    }
  }

  if (shadowInfo.flattened > 0) {
    reportData.warnings.push('Flattened ' + shadowInfo.flattened + ' open shadow root(s) into light DOM');
  }

  return {
    shadowInfo,
    cleanup() {
      for (let i = 0; i < injectedStyles.length; i++) {
        const p = SAFE_DOM.parentNode(injectedStyles[i]);
        if (p) SAFE_DOM.removeChild(p, injectedStyles[i]);
      }
      for (let i = 0; i < stampedHosts.length; i++) {
        SAFE_DOM.removeAttr(stampedHosts[i], 'data-ohc-shadow-host');
      }
    }
  };
}

function isTailwindCdnScriptUrl(rawSrc) {
  const norm = normalizeProtocolRelativeUrl(rawSrc);
  if (!norm) return false;
  try {
    const u = new URL(norm);
    if (u.protocol !== 'https:' || u.username || u.password || u.port) {
      return false;
    }
    const host = u.hostname.toLowerCase();
    const pathname = u.pathname || '/';
    if (pathname.indexOf('..') !== -1 || pathname.indexOf('%') !== -1 || pathname.indexOf('\\') !== -1) {
      return false;
    }
    if (host === 'cdn.tailwindcss.com') {
      return /^\/(?:[0-9]+\.[0-9]+\.[0-9]+(?:-[a-zA-Z0-9.-]+)?)?$/.test(pathname);
    }
    if (host === 'cdn.jsdelivr.net') {
      return /^\/npm\/@tailwindcss\/browser@[0-9a-zA-Z._-]+(?:\/dist\/[a-zA-Z0-9._-]+\.js)?$/.test(pathname);
    }
    if (host === 'unpkg.com') {
      return /^\/@tailwindcss\/browser@[0-9a-zA-Z._-]+(?:\/dist\/[a-zA-Z0-9._-]+\.js)?$/.test(pathname);
    }
    return false;
  } catch (e) {
    return false;
  }
}

function detectFailedTailwindCdn(options, collected, reportData) {
  if (options && options.scriptsPolicy === 'none') return;
  let twUrl = (options && typeof options.tailwindScriptUrl === 'string') ? options.tailwindScriptUrl : '';
  if (!twUrl) {
    const scripts = SAFE_DOM.docQSA(document, 'script[src]');
    for (let i = 0; i < scripts.length; i++) {
      const src = SAFE_DOM.getAttr(scripts[i], 'src') || '';
      if (isTailwindCdnScriptUrl(src)) {
        twUrl = normalizeProtocolRelativeUrl(src);
        break;
      }
    }
  }
  const twExpected = Boolean(twUrl || (options && options.tailwindExpected));
  if (!twExpected) return;

  let hasGeneratedTwCss = false;
  const rawSheets = SAFE_DOM.styleSheets(document);
  const sheets = rawSheets ? Array.from(rawSheets) : [];
  for (let i = 0; i < sheets.length; i++) {
    const sh = sheets[i];
    if (!sh || !sh.ownerNode) continue;
    if (SAFE_DOM.tagName(sh.ownerNode).toLowerCase() !== 'style') continue;
    const txt = SAFE_DOM.textContent(sh.ownerNode) || '';
    if (txt.indexOf('--tw-') !== -1 || /tailwindcss/i.test(txt)) {
      hasGeneratedTwCss = true;
      break;
    }
  }
  if (!hasGeneratedTwCss && collected && collected.styleRules) {
    for (let i = 0; i < collected.styleRules.length; i++) {
      const decls = collected.styleRules[i].declarations || [];
      for (let d = 0; d < decls.length; d++) {
        if (decls[d].prop && decls[d].prop.startsWith('--tw-')) {
          hasGeneratedTwCss = true;
          break;
        }
      }
      if (hasGeneratedTwCss) break;
    }
  }

  if (!hasGeneratedTwCss) {
    const url = twUrl || 'https://cdn.tailwindcss.com';
    const reason = 'Tailwind CDN script present but no Tailwind CSS utilities were generated (script failed to load or execute)';
    recordFailedResource(reportData, 'script', url, reason);
    reportData.warnings.push(reason);
  }
}

async function compile(userOptions) {
  const options = Object.assign({
    prefix: 'ohc-',
    breakpoints: DEFAULT_BREAKPOINTS.slice(),
    strictBreakpoints: false,
    keepAuthoredClasses: false,
    scriptsRan: false,
    scriptsPolicy: 'tailwind',
    hostResetCss: '',
    baseUrl: null,
    offline: false,
    failedResources: [],
    blockedOfflineResources: [],
    tailwindExpected: false,
    tailwindScriptUrl: '',
    setViewportWidth: null,
    fetchStylesheet: null
  }, userOptions || {});

  const t0 = performance.now();
  const timings = {};
  const docEl = SAFE_DOM.docEl(document);
  const bodyEl = SAFE_DOM.body(document);

  const reportData = {
    input: {
      bytes: docEl ? SAFE_DOM.outerHTML(docEl).length : 0,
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
    failedResources: [],
    blockedOfflineResources: [],
    externalAssets: {
      hosts: [],
      urls: [],
      images: [],
      fonts: []
    },
    relativeUrls: {
      count: 0,
      urls: []
    },
    shadowDom: {
      flattened: 0,
      warnings: 0
    },
    warnings: [],
    timings
  };

  if (Array.isArray(options.failedResources)) {
    for (let i = 0; i < options.failedResources.length; i++) {
      const fr = options.failedResources[i];
      if (fr && fr.url) {
        recordFailedResource(reportData, fr.kind || 'resource', fr.url, fr.reason || 'Failed to load');
      }
    }
  }
  if (Array.isArray(options.blockedOfflineResources)) {
    for (let i = 0; i < options.blockedOfflineResources.length; i++) {
      const br = options.blockedOfflineResources[i];
      if (br && br.url) {
        recordBlockedOfflineResource(reportData, br.kind || 'resource', br.url, br.reason || 'blocked (offline)');
      }
    }
  }

  const urlTracker = createUrlTracker();

  // Capture SVG rendered dimensions and root html font-size at widest viewport
  if (typeof options.setViewportWidth === 'function') {
    await options.setViewportWidth(1440);
  }

  // L3: Flatten open shadow roots and report unflattened/closed shadow DOM or custom elements
  const shadowHandle = inspectAndFlattenShadowDom(reportData);
  reportData.shadowDom = shadowHandle.shadowInfo;

  let collected;
  let resolved;
  let synth;
  let emittedCss;
  let dialectHtml;

  try {
    const svgBoxes = captureSvgBoxes();
    options.sourceHtmlFontSizePx = docEl
      ? (parseFloat(SAFE_DOM.getComputedStyle(window, docEl).fontSize) || 16)
      : 16;
    options.sourceBodyTopCollapsed = false;
    if (bodyEl) {
      const bcs = SAFE_DOM.getComputedStyle(window, bodyEl);
      const bmTop = parseFloat(bcs.marginTop) || 0;
      const bpTop = parseFloat(bcs.paddingTop) || 0;
      const bbTop = parseFloat(bcs.borderTopWidth) || 0;
      if (bmTop > 0 && bpTop === 0 && bbTop === 0) {
        const bRectTop = SAFE_DOM.rect(bodyEl).top + window.scrollY;
        if (bRectTop > bmTop + 0.5) {
          options.sourceBodyTopCollapsed = true;
        }
      }
    }

    // Step 1: Collect rules
    const tCollect = performance.now();
    collected = await collectAllRules(options, reportData, urlTracker);
    detectFailedTailwindCdn(options, collected, reportData);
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
      reportData,
      urlTracker
    );
    timings.matchMs = Math.round(performance.now() - tMatch);

    // Step 3b-7: Host defaults, elision, custom props, SVG boxes, band compression
    const tResolve = performance.now();
    const hostDefaults = createHostDefaultInspector(options.hostResetCss || '');
    try {
      resolved = resolveAllElements(
        cascadeData,
        bands,
        hostDefaults,
        svgBoxes,
        collected.keyframes,
        collected.propertyRules,
        mediaEvalMap,
        options,
        reportData
      );
    } finally {
      hostDefaults.destroy();
    }
    timings.resolveMs = Math.round(performance.now() - tResolve);

    // Step 8-11: Keyframes rename, @property prefixing (L6), font-face filter, class synthesis & ctx coupling
    const tSynth = performance.now();
    const usedKeyframes = rewriteKeyframesInDeclarations(
      resolved.rootFin,
      resolved.allFins,
      collected.keyframes,
      options.prefix
    );
    const rewrittenPropertyRules = rewritePropertyRulesInDeclarations(
      resolved.rootFin,
      resolved.allFins,
      collected.propertyRules,
      usedKeyframes,
      options.prefix
    );
    const usedFontFaces = collectUsedFontFaces(
      resolved.rootFin,
      resolved.allFins,
      collected.fontFaces
    );
    synth = synthesizeClasses(
      resolved.rootFin,
      resolved.allFins,
      resolved.finByEl,
      cascadeData.rootSentinel,
      options
    );
    // Output quality Pass (f): conservative component + modifier split (strictly disjoint property families)
    splitComponentModifiers(synth, bands, options, reportData);
    // Output quality Pass (c): extract design tokens (shared font-token classes + page-scoped color/space/radius)
    extractDesignTokens(resolved.rootFin, synth, bands, options, reportData);
    // CSS-A Pass (g): extract deterministic cross-page shared utility classes (strictly disjoint base-self families)
    extractSharedUtilityClasses(synth, bands, options, reportData);
    // Finalize collision-safe deterministic content-hashed class names (after splitting, token & utility extraction)
    finalizeContentHashedNames(synth, bands, options);
    timings.synthesizeMs = Math.round(performance.now() - tSynth);

    // Step 12 & 14: Emit ONE unified CSS and dialect HTML output (L1)
    const tEmit = performance.now();
    emittedCss = emitAllCss(
      resolved.rootFin,
      synth,
      bands,
      mediaEvalMap,
      usedKeyframes,
      usedFontFaces,
      rewrittenPropertyRules,
      collected.fontImports,
      options,
      reportData
    );
    dialectHtml = emitBodyHtml(
      emittedCss.rootClass,
      resolved.finByEl,
      synth.elToClass,
      options,
      reportData,
      svgBoxes,
      urlTracker,
      emittedCss.extraRootClasses
    );
    timings.emitMs = Math.round(performance.now() - tEmit);
  } finally {
    shadowHandle.cleanup();
  }

  timings.totalMs = Math.round(performance.now() - t0);

  reportData.externalAssets.hosts = Array.from(urlTracker.externalHosts).sort();
  reportData.externalAssets.urls = Array.from(urlTracker.externalUrls).sort();
  reportData.relativeUrls = {
    count: urlTracker.relativeUrls.size,
    urls: Array.from(urlTracker.relativeUrls).sort()
  };
  if (urlTracker.relativeUrls.size > 0) {
    reportData.warnings.push(
      urlTracker.relativeUrls.size + ' relative URL(s) will not resolve on the site unless rewritten or compiled with --base-url'
    );
  }

  reportData.output.htmlBytes = new TextEncoder().encode(dialectHtml).length;
  reportData.output.cssBytes = new TextEncoder().encode(emittedCss.css).length;
  reportData.output.leftoverBytes = new TextEncoder().encode(emittedCss.leftoverCss).length;

  return {
    html: dialectHtml,
    previewHtml: dialectHtml,
    css: emittedCss.css,
    leftoverCss: emittedCss.leftoverCss,
    rootClass: emittedCss.rootClass,
    report: reportData
  };
}

global.OHCCompiler = {
  version: VERSION,
  compile,
  canonicalizeCssValue: typeof canonicalizeCssValue === 'function' ? canonicalizeCssValue : null
};

})(typeof window !== "undefined" ? window : globalThis);
