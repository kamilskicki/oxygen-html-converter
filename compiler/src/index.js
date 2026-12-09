// OHC Compiler - Top-Level Entrypoint (window.OHCCompiler)

const VERSION = '0.2.0';

function captureSvgBoxes() {
  const boxes = new Map();
  const svgs = document.querySelectorAll('body svg');
  for (let i = 0; i < svgs.length; i++) {
    const svg = svgs[i];
    // Skip nested SVGs inside another SVG
    if (svg.parentElement && svg.parentElement.closest('svg')) continue;
    const rect = svg.getBoundingClientRect();
    const cs = window.getComputedStyle(svg);
    const hasFillAttr = svg.hasAttribute('fill');
    boxes.set(svg, {
      width: rect.width,
      height: rect.height,
      display: cs.display || '',
      needsBlackFill: !hasFillAttr && cs.fill === 'rgb(0, 0, 0)' && cs.color !== 'rgb(0, 0, 0)'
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

  // Capture SVG rendered dimensions and root html font-size at widest viewport
  if (typeof options.setViewportWidth === 'function') {
    await options.setViewportWidth(1440);
  }
  const svgBoxes = captureSvgBoxes();
  options.sourceHtmlFontSizePx = document.documentElement
    ? (parseFloat(window.getComputedStyle(document.documentElement).fontSize) || 16)
    : 16;
  options.sourceBodyTopCollapsed = false;
  if (document.body) {
    const bcs = window.getComputedStyle(document.body);
    const bmTop = parseFloat(bcs.marginTop) || 0;
    const bpTop = parseFloat(bcs.paddingTop) || 0;
    const bbTop = parseFloat(bcs.borderTopWidth) || 0;
    if (bmTop > 0 && bpTop === 0 && bbTop === 0) {
      const bRectTop = document.body.getBoundingClientRect().top + window.scrollY;
      if (bRectTop > bmTop + 0.5) {
        options.sourceBodyTopCollapsed = true;
      }
    }
  }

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
      mediaEvalMap,
      options,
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
  // Output quality Pass (f): conservative component + modifier split (strictly disjoint property families)
  splitComponentModifiers(synth, bands, options, reportData);
  // Output quality Pass (c): extract page-scoped design tokens (fonts, colors, spacing, radii) onto root class
  extractDesignTokens(resolved.rootFin, synth, bands, options, reportData);
  // Finalize collision-safe deterministic content-hashed class names (after splitting & token extraction)
  finalizeContentHashedNames(synth, bands, options);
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
    false,
    svgBoxes
  );
  const previewHtml = emitBodyHtml(
    emittedCss.rootClass,
    resolved.finByEl,
    synth.elToClass,
    options,
    null,
    true,
    svgBoxes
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
