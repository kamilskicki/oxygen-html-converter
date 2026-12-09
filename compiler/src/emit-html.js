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

function isUnsafeUrl(val) {
  if (!val) return false;
  const compact = String(val).replace(/[\x00-\x20]+/g, '').toLowerCase();
  return (
    compact.startsWith('javascript:') ||
    compact.startsWith('vbscript:') ||
    compact.startsWith('data:text/html') ||
    compact.startsWith('data:application/xhtml') ||
    compact.startsWith('data:text/javascript') ||
    compact.startsWith('data:application/javascript')
  );
}

function isAllowedHtmlAttr(nameLower) {
  if (nameLower === 'class' || nameLower === 'style' || nameLower === 'srcdoc') return false;
  if (nameLower.startsWith('on')) return false;
  if (nameLower.startsWith('data-') || nameLower.startsWith('aria-')) return true;
  return ALLOWED_HTML_ATTRS.has(nameLower);
}

function isUnsafeSvgAnimationEl(el) {
  const attrName = (el.getAttribute('attributeName') || el.getAttribute('attributename') || '').trim();
  if (attrName && SVG_ANIM_FORBIDDEN_ATTR_TARGET_RE.test(attrName)) {
    return true;
  }
  const valueAttrs = ['values', 'to', 'from', 'by'];
  for (let i = 0; i < valueAttrs.length; i++) {
    const raw = el.getAttribute(valueAttrs[i]);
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
  const href = el.getAttribute('href') || el.getAttribute('xlink:href') || '';
  const trimmed = href.trim();
  if (!trimmed) return false;
  if (!trimmed.startsWith('#')) return true;
  if (isUnsafeUrl(trimmed)) return true;
  return false;
}

function serializeSvgNode(el, finByEl, elToClass, isSvgRoot, forPreview) {
  const tagName = el.tagName; // preserve SVG case (linearGradient, clipPath, etc.)
  const tagLower = (tagName || '').toLowerCase();
  if (UNSAFE_REMOVE_TAGS.has(tagLower) || SKIP_TAGS.has(tagLower)) return '';
  if (SVG_ANIM_TAGS.has(tagLower) && isUnsafeSvgAnimationEl(el)) return '';
  if (tagLower === 'use' && isExternalSvgUseEl(el)) return '';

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
    if (lower === 'style' || lower === 'class' || lower === 'srcdoc' || lower.startsWith('on')) continue;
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
    if (UNSAFE_REMOVE_TAGS.has(tagLower) || SKIP_TAGS.has(tagLower)) return '';
    if (node.hasAttribute && (node.hasAttribute('data-ohc-host') || node.hasAttribute('data-ohc-harness'))) return '';

    const fin = finByEl.get(node);
    const srcIdxAttr = (forPreview && fin && Number.isInteger(fin.docOrder))
      ? ' data-ohc-src="' + fin.docOrder + '"'
      : '';

    if (tagLower === 'svg') {
      const svgCls = elToClass.get(node) || '';
      if (forPreview) {
        const innerSvg = serializeSvgNode(node, finByEl, elToClass, true, true);
        const wrapCls = svgCls ? (svgCls + ' ohc-svg') : 'ohc-svg';
        return '<div class="' + escapeHtmlAttr(wrapCls) + '"' + srcIdxAttr + '>' + innerSvg + '</div>';
      }
      return serializeSvgNode(node, finByEl, elToClass, true, false);
    }

    const attrs = [];
    const genCls = elToClass.get(node) || '';
    const classes = [];
    if (genCls) {
      const parts = genCls.split(/\s+/).filter(Boolean);
      for (let i = 0; i < parts.length; i++) classes.push(parts[i]);
    }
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
    if (forPreview && fin && Number.isInteger(fin.docOrder)) {
      attrs.push('data-ohc-src="' + fin.docOrder + '"');
    }

    for (let i = 0; i < node.attributes.length; i++) {
      const attr = node.attributes[i];
      const lower = attr.name.toLowerCase();
      if (lower === 'data-ohc-src') continue;
      if (!isAllowedHtmlAttr(lower)) continue;
      let val = attr.value;
      if (URL_ATTRS.has(lower) && isUnsafeUrl(val)) {
        val = '#';
      }
      if (!forPreview && (lower === 'src' && tagLower === 'img') && val && !val.startsWith('data:')) {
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
