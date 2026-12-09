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
