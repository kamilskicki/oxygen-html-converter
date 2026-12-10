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
