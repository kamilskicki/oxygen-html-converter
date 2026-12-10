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
