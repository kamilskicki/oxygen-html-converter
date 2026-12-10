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
