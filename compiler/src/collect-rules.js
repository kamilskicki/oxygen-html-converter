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
