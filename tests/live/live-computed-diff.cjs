'use strict';

const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const {
  COMPUTED_GATE_PROPS,
  isComputedPropEqual
} = require('../../bin/ohc-compile.cjs');
const {
  captureImagesInPage,
  compareImageLists,
} = require('../visual/image-integrity.cjs');

const VIEWPORT_HEIGHT = 900;
const STABILIZE_CSS =
  '*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important;scroll-behavior:auto!important}';
const DEFAULT_HIDE_SELECTORS = ['.oxygen-built-with-badge', '.oxy-skip-link'];
const SKIP_TAGS = [
  'script', 'style', 'link', 'meta', 'base', 'title', 'noscript', 'template',
  'iframe', 'foreignobject', 'applet', 'frame', 'frameset', 'object', 'embed'
];
const MAX_LCS_CELLS = 25_000_000;

function raceTimeout(promise, ms, fallback = null) {
  let timer;
  return Promise.race([
    promise.catch(() => fallback),
    new Promise((resolve) => {
      timer = setTimeout(() => resolve(fallback), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

const VOID_TAGS_SET = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input',
  'link', 'meta', 'param', 'source', 'track', 'wbr',
]);

/**
 * Parse ordered expected elements (idx, tag, id, classes) from unified compiled.html
 * (which derives directly from dialect HTML inside <main id="oxy-main">).
 */
function parseExpectedClassesFromCompiledHtml(compiledHtmlPath, prefix = 'ohc-') {
  const byIdx = new Map();
  const list = [];
  if (!compiledHtmlPath || !fs.existsSync(compiledHtmlPath)) {
    return { byIdx, list };
  }
  const fullHtml = fs.readFileSync(compiledHtmlPath, 'utf8');
  const openMain = /<main\b[^>]*id="oxy-main"[^>]*>/i.exec(fullHtml);
  const closeMainIdx = openMain ? fullHtml.lastIndexOf('</main>') : -1;
  const html = (openMain && closeMainIdx > openMain.index)
    ? fullHtml.slice(openMain.index + openMain[0].length, closeMainIdx)
    : fullHtml;
  const skipSet = new Set(SKIP_TAGS);

  let i = 0;
  const len = html.length;
  let skippedRootWrapper = false;
  let svgDepth = 0;
  let idx = 0;

  while (i < len) {
    const lt = html.indexOf('<', i);
    if (lt === -1) break;
    i = lt;
    if (html.startsWith('<!--', i)) {
      const end = html.indexOf('-->', i + 4);
      i = end === -1 ? len : end + 3;
      continue;
    }
    if (html[i + 1] === '!' || html[i + 1] === '?') {
      const end = html.indexOf('>', i + 2);
      i = end === -1 ? len : end + 1;
      continue;
    }
    const isClose = html[i + 1] === '/';
    let j = isClose ? i + 2 : i + 1;
    while (j < len && /[a-zA-Z0-9:-]/.test(html[j])) j++;
    const rawTag = html.slice(isClose ? i + 2 : i + 1, j).toLowerCase();
    if (!rawTag) {
      i++;
      continue;
    }
    let k = j;
    while (k < len && html[k] !== '>') {
      if (html[k] === '"' || html[k] === "'") {
        const q = html[k++];
        while (k < len && html[k] !== q) k++;
        if (k < len) k++;
      } else {
        k++;
      }
    }
    const tagEnd = k < len ? k + 1 : len;
    const rawAttrs = html.slice(j, k);
    const selfClosing = rawAttrs.trimEnd().endsWith('/');
    i = tagEnd;

    if (isClose) {
      if (rawTag === 'svg' && svgDepth > 0) svgDepth--;
      continue;
    }

    if (!skippedRootWrapper) {
      skippedRootWrapper = true;
      continue;
    }

    const insideSvg = svgDepth > 0;
    if (rawTag === 'svg' && !selfClosing) {
      svgDepth++;
    }
    if (insideSvg || skipSet.has(rawTag)) {
      continue;
    }

    // Skip compiler-inserted bare <span> wrappers (no attributes, hence no ohc-* classes)
    if (rawTag === 'span' && rawAttrs.trim() === '') {
      continue;
    }

    const clsMatch = /\bclass="([^"]*)"/.exec(rawAttrs);
    const rawClasses = clsMatch ? clsMatch[1].trim().split(/\s+/).filter(Boolean) : [];
    const classes = rawClasses.filter((c) => c.startsWith(prefix));
    const idMatch = /\bid="([^"]*)"/.exec(rawAttrs);
    const id = idMatch ? idMatch[1] : '';
    const isEmpty = VOID_TAGS_SET.has(rawTag) || selfClosing || html.slice(tagEnd).startsWith(`</${rawTag}>`);
    const entry = { idx, tag: rawTag, id, isEmpty, classes };
    byIdx.set(idx, classes);
    list.push(entry);
    idx++;
  }
  return { byIdx, list };
}

function attachExpectedClassesToSource(snap, expected) {
  const list = expected && Array.isArray(expected.list) ? expected.list : [];
  if (list.length === 0) {
    for (const el of snap) el.ohcClasses = [];
    return;
  }

  // Fast path: exact count and tag sequence match
  if (snap.length === list.length) {
    let exact = true;
    for (let i = 0; i < snap.length; i++) {
      if (snap[i].tag !== list[i].tag) { exact = false; break; }
    }
    if (exact) {
      for (let i = 0; i < snap.length; i++) snap[i].ohcClasses = list[i].classes;
      return;
    }
  }

  // Fallback when runtime JS inserted/removed elements (e.g. particle generators):
  // align snap to compiled.html expected list by (tag, id) LCS so ohcClasses never shift!
  const m = snap.length;
  const n = list.length;
  for (const el of snap) el.ohcClasses = [];
  if ((m + 1) * (n + 1) > MAX_LCS_CELLS) {
    for (const el of snap) el.ohcClasses = (expected.byIdx && expected.byIdx.get(el.idx)) || [];
    return;
  }
  const canMatch = (s, e) => s.tag === e.tag && (e.id ? s.id === e.id : !s.id) && (s.isEmpty === e.isEmpty);
  const cols = n + 1;
  const dp = new Int32Array((m + 1) * cols);
  for (let i = m - 1; i >= 0; i--) {
    const rowOff = i * cols;
    const nextOff = (i + 1) * cols;
    for (let j = n - 1; j >= 0; j--) {
      if (canMatch(snap[i], list[j])) {
        dp[rowOff + j] = dp[nextOff + j + 1] + 1;
      } else {
        const d = dp[nextOff + j];
        const r = dp[rowOff + j + 1];
        dp[rowOff + j] = d >= r ? d : r;
      }
    }
  }
  let i = 0, j = 0;
  while (i < m && j < n) {
    if (canMatch(snap[i], list[j])) {
      snap[i].ohcClasses = list[j].classes;
      i++; j++;
    } else if (dp[(i + 1) * cols + j] >= dp[i * cols + (j + 1)]) {
      i++;
    } else {
      j++;
    }
  }
}

async function waitForPageReady(page, offline) {
  await page.waitForLoadState('networkidle', { timeout: offline ? 800 : 8000 }).catch(() => {});
  await raceTimeout(
    page.evaluate(() => (document.fonts ? document.fonts.ready.then(() => true) : true)),
    4000,
    false
  );
  await raceTimeout(
    page.evaluate(() => {
      const pending = [];
      for (const img of Array.from(document.images)) {
        if (!img.complete) {
          pending.push(
            new Promise((resolve) => {
              img.addEventListener('load', () => resolve(), { once: true });
              img.addEventListener('error', () => resolve(), { once: true });
            })
          );
        }
      }
      return Promise.all(pending).then(() => true);
    }),
    3000,
    false
  );
  await raceTimeout(
    page.evaluate(() => {
      const decodes = [];
      for (const img of Array.from(document.images)) {
        if (img.complete && img.naturalWidth > 0 && typeof img.decode === 'function') {
          decodes.push(img.decode().catch(() => {}));
        }
      }
      return Promise.all(decodes).then(() => true);
    }),
    2000,
    false
  );
  await raceTimeout(
    page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))),
    1000,
    null
  );
}

async function captureSourceAtWidths(browser, sourcePath, widths, expectedClassMap, opts = {}) {
  const ctx = await browser.newContext({
    viewport: { width: widths[0] || 1440, height: VIEWPORT_HEIGHT },
    deviceScaleFactor: 1,
    reducedMotion: 'reduce',
    javaScriptEnabled: true,
  });
  try {
    const page = await ctx.newPage();
    await page.goto(pathToFileURL(sourcePath).href, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForLoadState('load', { timeout: opts.offline ? 1500 : 15000 }).catch(() => {});
    await page.evaluate((css) => {
      const st = document.createElement('style');
      st.setAttribute('data-ohc-harness', '1');
      st.textContent = css;
      (document.head || document.documentElement).appendChild(st);
      for (const img of document.querySelectorAll('img[loading="lazy"]')) {
        img.removeAttribute('loading');
        img.loading = 'eager';
      }
    }, STABILIZE_CSS);
    await waitForPageReady(page, Boolean(opts.offline));

    const byWidth = {};
    const imagesByWidth = {};
    Object.defineProperty(byWidth, '__images', { value: imagesByWidth, enumerable: false });
    for (const w of widths) {
      await page.setViewportSize({ width: w, height: VIEWPORT_HEIGHT });
      await page.evaluate(() => { void document.documentElement.offsetHeight; }).catch(() => {});
      const snap = await page.evaluate(({ props, skipTags }) => {
        const skip = new Set(skipTags);
        const out = [];
        let docOrder = 0;
        function walk(node, insideSvg) {
          const kids = node.children;
          if (!kids) return;
          for (let i = 0; i < kids.length; i++) {
            const el = kids[i];
            const tag = (el.tagName || '').toLowerCase();
            if (skip.has(tag)) continue;
            if (el.hasAttribute && (el.hasAttribute('data-ohc-host') || el.hasAttribute('data-ohc-harness'))) continue;
            const idx = docOrder++;
            if (!insideSvg) {
              const cs = window.getComputedStyle(el);
              const rect = el.getBoundingClientRect();
              const styles = {};
              for (let p = 0; p < props.length; p++) {
                styles[props[p]] = cs.getPropertyValue(props[p]);
              }
              out.push({
                idx,
                tag,
                id: el.id || '',
                txt: (el.textContent || '').trim().slice(0, 24),
                isEmpty: el.children.length === 0 && (el.textContent || '').trim() === '',
                rect: {
                  width: Math.round(rect.width * 10) / 10,
                  height: Math.round(rect.height * 10) / 10,
                },
                styles,
              });
            }
            walk(el, insideSvg || tag === 'svg');
          }
        }
        if (document.body) walk(document.body, false);
        return out;
      }, { props: COMPUTED_GATE_PROPS, skipTags: SKIP_TAGS });

      attachExpectedClassesToSource(snap, expectedClassMap);
      byWidth[w] = snap;
      imagesByWidth[w] = await captureImagesInPage(page, {
        compiledSide: false,
        prefix: opts.prefix || 'ohc-',
      });
    }
    return byWidth;
  } finally {
    await ctx.close();
  }
}

async function captureLiveAtWidths(browser, liveUrl, widths, opts = {}) {
  const prefix = opts.prefix || 'ohc-';
  const hideSelectors = opts.hide || DEFAULT_HIDE_SELECTORS;
  const ctx = await browser.newContext({
    viewport: { width: widths[0] || 1440, height: VIEWPORT_HEIGHT },
    deviceScaleFactor: 1,
    reducedMotion: 'reduce',
    javaScriptEnabled: true,
    ignoreHTTPSErrors: true,
  });
  try {
    const page = await ctx.newPage();
    await page.goto(liveUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForLoadState('load', { timeout: 15000 }).catch(() => {});
    const hideCss = hideSelectors.length
      ? `\n${hideSelectors.join(',')}{display:none!important;visibility:hidden!important}`
      : '';
    await page.evaluate((css) => {
      const st = document.createElement('style');
      st.setAttribute('data-ohc-harness', '1');
      st.textContent = css;
      (document.head || document.documentElement).appendChild(st);
      for (const img of document.querySelectorAll('img[loading="lazy"]')) {
        img.removeAttribute('loading');
        img.loading = 'eager';
      }
    }, STABILIZE_CSS + hideCss);
    await waitForPageReady(page, false);

    const byWidth = {};
    const imagesByWidth = {};
    Object.defineProperty(byWidth, '__images', { value: imagesByWidth, enumerable: false });
    for (const w of widths) {
      await page.setViewportSize({ width: w, height: VIEWPORT_HEIGHT });
      await page.evaluate(() => { void document.documentElement.offsetHeight; }).catch(() => {});
      const snap = await page.evaluate(({ props, skipTags, pfx }) => {
        const skip = new Set(skipTags);
        const root = document.querySelector('[data-ohc-import]')
          || document.querySelector('main#oxy-main > div')
          || document.querySelector('main#oxy-main')
          || document.body;
        if (!root) return [];

        const out = [];
        let liveIdx = 0;

        function getOhcClasses(el) {
          if (!el.classList) return [];
          const res = [];
          for (const c of el.classList) {
            if (c.startsWith(pfx) && c !== 'ohc-svg') res.push(c);
          }
          return res;
        }

        function isPureVendorWrapper(el, tag, ohcClasses) {
          if (ohcClasses.length > 0 || el.id) return false;
          const cl = el.classList;
          if (!cl) return false;
          // Oxygen CSS Code element wrapper
          if (cl.contains('oxy-css-code')) return true;
          // Oxygen wraps bare container text in <div class="oxy-text"> with no ohc-* class
          if (tag === 'div' && cl.contains('oxy-text') && el.children.length === 0) {
            const p = el.parentElement;
            if (p && p.classList && (p.classList.contains('oxy-container') || p.classList.contains('oxy-container-link') || p.classList.contains('oxy-rich-text'))) {
              return true;
            }
          }
          // Oxygen Image wrapper <div class="oxy-image"> around <img> when ohc-* sits on img or wrapper has no ohc-*
          if (tag === 'div' && cl.contains('oxy-image') && el.children.length === 1 && el.children[0].tagName.toLowerCase() === 'img') {
            return true;
          }
          return false;
        }

        function walk(node, insideSvg) {
          const kids = node.children;
          if (!kids) return;
          for (let i = 0; i < kids.length; i++) {
            const el = kids[i];
            const tag = (el.tagName || '').toLowerCase();
            if (skip.has(tag)) continue;
            if (el.hasAttribute && el.hasAttribute('data-ohc-harness')) continue;
            if (el.classList && (el.classList.contains('oxygen-built-with-badge') || el.classList.contains('oxy-skip-link') || el.classList.contains('oxy-css-code'))) {
              continue;
            }

            const ohcClasses = getOhcClasses(el);
            const isVendorSvgWrap = Boolean(
              el.classList && (el.classList.contains('oxy-svg-icon') || el.classList.contains('oxy-svg-icon2'))
            );

            if (!insideSvg && isPureVendorWrapper(el, tag, ohcClasses)) {
              // Skip wrapper itself, still walk its children (e.g. <img> inside div.oxy-image)
              walk(el, false);
              continue;
            }

            if (!insideSvg) {
              const cs = window.getComputedStyle(el);
              const rect = el.getBoundingClientRect();
              const styles = {};
              for (let p = 0; p < props.length; p++) {
                styles[props[p]] = cs.getPropertyValue(props[p]);
              }
              const normTag = isVendorSvgWrap ? 'svg' : tag;
              const isTextLink = Boolean(el.classList && (el.classList.contains('oxy-text-link') || el.classList.contains('oxy-container-link')));
              out.push({
                idx: liveIdx++,
                tag: normTag,
                rawTag: tag,
                id: el.id || '',
                txt: (el.textContent || '').trim().slice(0, 24),
                ohcClasses,
                cls: ohcClasses.join(' ') || Array.from(el.classList || []).join(' '),
                isVendorSvgWrap,
                isTextLink,
                rect: {
                  width: Math.round(rect.width * 10) / 10,
                  height: Math.round(rect.height * 10) / 10,
                },
                styles,
              });
            }

            if (isVendorSvgWrap) {
              // Do not recurse into inner <svg> inside div.oxy-svg-icon
              continue;
            }
            walk(el, insideSvg || tag === 'svg');
          }
        }

        walk(root, false);
        return out;
      }, { props: COMPUTED_GATE_PROPS, skipTags: SKIP_TAGS, pfx: prefix });

      byWidth[w] = snap;
      imagesByWidth[w] = await captureImagesInPage(page, {
        compiledSide: true,
        hideSelectors,
        prefix,
      });
    }
    return byWidth;
  } finally {
    await ctx.close();
  }
}

function elementsCanAlign(sEl, lEl) {
  const sCls = sEl.ohcClasses && sEl.ohcClasses.length ? sEl.ohcClasses.join(' ') : '';
  const lCls = lEl.ohcClasses && lEl.ohcClasses.length ? lEl.ohcClasses.join(' ') : '';

  // Exact match on both generated class and tag (or documented button -> TextLink/ContainerLink conversion)
  if (sCls && lCls && sCls === lCls) {
    if (sEl.tag === lEl.tag) return true;
    if (sEl.tag === 'button' && (lEl.rawTag === 'a' || lEl.rawTag === 'div' || lEl.isTextLink)) return true;
    if (sEl.tag === 'svg' && lEl.isVendorSvgWrap) return true;
  }

  // Elements without generated ohc-* classes align by tag (+ id if present)
  if (!sCls && !lCls) {
    if (sEl.tag !== lEl.tag) {
      if (sEl.tag === 'button' && lEl.isTextLink && sEl.txt === lEl.txt) return true;
      return false;
    }
    if (sEl.id && lEl.id) return sEl.id === lEl.id;
    return true;
  }

  // Fallback: if Oxygen dropped/shifted an element's wrapper class on a button/svg/img with identical tag & id
  if (sEl.id && lEl.id && sEl.id === lEl.id && sEl.tag === lEl.tag) {
    return true;
  }
  return false;
}

function alignSourceAndLiveLcs(srcList, liveList) {
  const m = srcList.length;
  const n = liveList.length;
  if (m === 0 || n === 0) {
    return { pairs: [], unmatchedSrc: srcList.slice(), unmatchedLive: liveList.slice() };
  }
  if ((m + 1) * (n + 1) > MAX_LCS_CELLS) {
    const pairs = [];
    const len = Math.min(m, n);
    for (let i = 0; i < len; i++) pairs.push([srcList[i], liveList[i]]);
    return {
      pairs,
      unmatchedSrc: srcList.slice(len),
      unmatchedLive: liveList.slice(len),
    };
  }

  const cols = n + 1;
  const dp = new Int32Array((m + 1) * cols);

  for (let i = m - 1; i >= 0; i--) {
    const rowOff = i * cols;
    const nextOff = (i + 1) * cols;
    const sEl = srcList[i];
    for (let j = n - 1; j >= 0; j--) {
      if (elementsCanAlign(sEl, liveList[j])) {
        dp[rowOff + j] = dp[nextOff + j + 1] + 1;
      } else {
        const d = dp[nextOff + j];
        const r = dp[rowOff + j + 1];
        dp[rowOff + j] = d >= r ? d : r;
      }
    }
  }

  const pairs = [];
  const unmatchedSrc = [];
  const unmatchedLive = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (elementsCanAlign(srcList[i], liveList[j])) {
      pairs.push([srcList[i], liveList[j]]);
      i++;
      j++;
    } else if (dp[(i + 1) * cols + j] >= dp[i * cols + (j + 1)]) {
      unmatchedSrc.push(srcList[i++]);
    } else {
      unmatchedLive.push(liveList[j++]);
    }
  }
  while (i < m) unmatchedSrc.push(srcList[i++]);
  while (j < n) unmatchedLive.push(liveList[j++]);
  return { pairs, unmatchedSrc, unmatchedLive };
}

function isLiveComputedPropEqual(prop, sv, lv, sEl, lEl) {
  const boxesMatch =
    Math.abs((sEl.rect ? sEl.rect.width : 0) - (lEl.rect ? lEl.rect.width : 0)) <= 2.0 &&
    Math.abs((sEl.rect ? sEl.rect.height : 0) - (lEl.rect ? lEl.rect.height : 0)) <= 2.0;

  const isSvgWrap = Boolean(sEl.tag === 'svg' && lEl.isVendorSvgWrap);
  if (isComputedPropEqual(prop, sv, lv, sEl.styles, lEl.styles, isSvgWrap && boxesMatch)) {
    return true;
  }

  // Documented Oxygen wrapper consequence on div.oxy-svg-icon ONLY when bounding boxes still match
  if (isSvgWrap && boxesMatch) {
    if (prop === 'display' && (sv === 'inline' || sv === 'block') && (lv === 'inline-flex' || lv === 'flex')) {
      return true;
    }
    if (prop === 'align-items' || prop === 'justify-content') {
      return true;
    }
  }

  return false;
}

async function compareLiveComputedStyles(browser, caseInfo, liveUrl, widths, opts = {}) {
  const maxOffenders = opts.maxOffenders || 30;
  const compiledHtmlPath = caseInfo.caseDir ? path.join(caseInfo.caseDir, 'compiled.html') : (caseInfo.compiledPath || null);
  const expectedClassMap = parseExpectedClassesFromCompiledHtml(compiledHtmlPath, opts.prefix || 'ohc-');

  const srcByWidth = await captureSourceAtWidths(browser, caseInfo.sourcePath, widths, expectedClassMap, opts);
  const liveByWidth = await captureLiveAtWidths(browser, liveUrl, widths, opts);

  let totalElPropsChecked = 0;
  let totalDiffs = 0;
  let unmatchedSource = 0;
  let unmatchedLive = 0;
  let totalImageDiffs = 0;
  const imageFailures = [];
  const diffElementSet = new Set();
  const diffCountsByProp = {};
  const offenders = [];
  const perWidth = {};

  for (const w of widths) {
    const srcList = srcByWidth[w] || [];
    const liveList = liveByWidth[w] || [];
    const { pairs, unmatchedSrc, unmatchedLive: uLive } = alignSourceAndLiveLcs(srcList, liveList);

    const srcImgs = (srcByWidth.__images && srcByWidth.__images[w]) || [];
    const liveImgs = (liveByWidth.__images && liveByWidth.__images[w]) || [];
    const imgCheck = compareImageLists(srcImgs, liveImgs);
    totalImageDiffs += imgCheck.failed;
    for (const f of imgCheck.failures) {
      imageFailures.push({ width: w, ...f });
      diffCountsByProp.__image__ = (diffCountsByProp.__image__ || 0) + 1;
      if (offenders.length < maxOffenders) {
        offenders.push({
          width: w,
          tag: 'img',
          liveTag: f.compiled ? f.compiled.tag : '(missing)',
          cls: f.selector,
          prop: '__image__',
          source: f.source ? (f.source.pixelHash || f.source.rawSrc || '(img)') : '(none)',
          live: `${f.reason}${f.oxygenPlaceholder ? ' [OXYGEN_PLACEHOLDER]' : ''}: ${f.message}`,
        });
      }
    }

    let wDiffs = 0;
    unmatchedSource += unmatchedSrc.length;
    unmatchedLive += uLive.length;

    for (let u = 0; u < unmatchedSrc.length && offenders.length < maxOffenders; u++) {
      const s = unmatchedSrc[u];
      offenders.push({
        width: w,
        tag: s.tag,
        liveTag: '(missing)',
        cls: s.ohcClasses && s.ohcClasses.length ? s.ohcClasses[0] : '',
        prop: '__unmatched_source__',
        source: s.tag,
        live: '(missing)',
      });
    }

    for (let k = 0; k < pairs.length; k++) {
      const [sEl, lEl] = pairs[k];
      const clsLabel = (lEl.ohcClasses && lEl.ohcClasses[0]) || (sEl.ohcClasses && sEl.ohcClasses[0]) || '';
      for (let p = 0; p < COMPUTED_GATE_PROPS.length; p++) {
        const prop = COMPUTED_GATE_PROPS[p];
        totalElPropsChecked++;
        const sv = sEl.styles[prop];
        const lv = lEl.styles[prop];
        if (!isLiveComputedPropEqual(prop, sv, lv, sEl, lEl)) {
          wDiffs++;
          diffElementSet.add(`${w}:${sEl.idx}`);
          diffCountsByProp[prop] = (diffCountsByProp[prop] || 0) + 1;
          if (offenders.length < maxOffenders) {
            offenders.push({
              width: w,
              tag: sEl.tag,
              liveTag: lEl.rawTag,
              cls: clsLabel,
              prop,
              source: sv,
              live: lv,
            });
          }
        }
      }
    }

    totalDiffs += wDiffs;
    perWidth[w] = {
      sourceElements: srcList.length,
      liveElements: liveList.length,
      aligned: pairs.length,
      diffs: wDiffs,
      unmatchedSource: unmatchedSrc.length,
      unmatchedLive: uLive.length,
      imageCheck: imgCheck,
    };
  }

  return {
    passed: totalDiffs === 0 && unmatchedSource === 0 && totalImageDiffs === 0,
    widths,
    elements: (srcByWidth[widths[0]] || []).length,
    totalElPropsChecked,
    totalDiffs,
    diffElements: diffElementSet.size,
    unmatchedSource,
    unmatchedLive,
    imagePassed: totalImageDiffs === 0,
    imageDiffs: totalImageDiffs,
    imageFailures,
    perWidth,
    diffCountsByProp,
    offenders,
  };
}

async function runCli() {
  const { chromium } = require('playwright');
  const argv = process.argv.slice(2);
  let sourcePath = null;
  let liveUrl = null;
  let compiledPath = null;
  let widths = [1440];
  let prefix = 'ohc-';
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--source' && argv[i + 1]) sourcePath = path.resolve(argv[++i]);
    else if (a === '--live' && argv[i + 1]) liveUrl = argv[++i];
    else if (a === '--compiled' && argv[i + 1]) compiledPath = path.resolve(argv[++i]);
    else if (a === '--prefix' && argv[i + 1]) prefix = argv[++i];
    else if (a === '--widths' && argv[i + 1]) {
      widths = argv[++i].split(',').map((n) => parseInt(n.trim(), 10)).filter((n) => Number.isFinite(n) && n > 0);
    }
  }
  if (!sourcePath || !liveUrl) {
    console.error('Usage: node tests/live/live-computed-diff.cjs --source <source.html> --live <url> [--compiled <compiled.html>] [--widths 1440]');
    process.exit(2);
  }
  const browser = await chromium.launch({
    executablePath: process.env.OHC_CHROMIUM || '/usr/bin/chromium',
    headless: true,
  });
  try {
    const res = await compareLiveComputedStyles(browser, { sourcePath, compiledPath }, liveUrl, widths, { prefix });
    console.log(JSON.stringify(res, null, 2));
    process.exit(res.passed ? 0 : 1);
  } finally {
    await browser.close();
  }
}

if (require.main === module) {
  runCli().catch((err) => {
    console.error(err && err.stack ? err.stack : err);
    process.exit(1);
  });
}

module.exports = {
  compareLiveComputedStyles,
  parseExpectedClassesFromCompiledHtml,
};
