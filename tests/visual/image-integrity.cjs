'use strict';

const crypto = require('crypto');

const OXYGEN_PLACEHOLDER_MARKER = 'M0 0h140v140H0z';
const FINGERPRINT_SIZE = 32;
const ASPECT_RATIO_REL_TOL = 0.02;
const MAX_SRC_REPORT_LEN = 160;
const MAX_LCS_CELLS = 1_000_000;

function truncateSrc(val, maxLen = MAX_SRC_REPORT_LEN) {
  const s = String(val || '').replace(/\s+/g, ' ').trim();
  if (s.length <= maxLen) return s;
  return s.slice(0, maxLen - 3) + '...';
}

function isOxygenPlaceholderSrc(src) {
  if (!src || typeof src !== 'string') return false;
  if (src.includes(OXYGEN_PLACEHOLDER_MARKER)) return true;
  try {
    const decoded = decodeURIComponent(src);
    if (decoded.includes(OXYGEN_PLACEHOLDER_MARKER)) return true;
  } catch (_) {
    // Ignore malformed percent-encoding
  }
  const lower = src.trim().toLowerCase();
  if (lower.startsWith('data:image/svg+xml') && lower.includes(';base64,')) {
    const comma = src.indexOf(',');
    if (comma !== -1) {
      try {
        const buf = Buffer.from(src.slice(comma + 1).replace(/\s+/g, ''), 'base64').toString('utf8');
        if (buf.includes(OXYGEN_PLACEHOLDER_MARKER)) return true;
      } catch (_) {
        // Ignore invalid base64
      }
    }
  }
  return false;
}

function normalizeRawSrc(raw) {
  const t = String(raw || '').trim();
  if (!t) return '';
  if (t.startsWith('//') && !t.startsWith('///')) {
    return 'https:' + t;
  }
  return t;
}

function canonicalHttpUrl(raw) {
  if (!raw || typeof raw !== 'string') return null;
  const norm = normalizeRawSrc(raw);
  if (!/^https?:\/\//i.test(norm)) return null;
  try {
    return new URL(norm).href;
  } catch (_) {
    return norm;
  }
}

function areImageUrlsEquivalent(srcImg, cmpImg) {
  const sRaw = normalizeRawSrc(srcImg.rawSrc);
  const cRaw = normalizeRawSrc(cmpImg.rawSrc);
  if (sRaw && cRaw && sRaw === cRaw) {
    return true;
  }

  const sResolved = normalizeRawSrc(srcImg.resolvedSrc);
  const cResolved = normalizeRawSrc(cmpImg.resolvedSrc);
  if (sResolved && cResolved && sResolved === cResolved) {
    return true;
  }

  const sHttp = canonicalHttpUrl(sResolved || sRaw);
  const cHttp = canonicalHttpUrl(cResolved || cRaw);
  if (sHttp && cHttp && sHttp === cHttp) {
    return true;
  }

  // Handle root-relative source paths (e.g. /wp-content/uploads/foo.jpg) loaded over file://
  // versus https://host/wp-content/uploads/foo.jpg on a live WordPress site.
  if (sRaw.startsWith('/') && !sRaw.startsWith('//') && cHttp) {
    try {
      const cu = new URL(cHttp);
      if (cu.pathname + cu.search === sRaw) return true;
    } catch (_) {
      // ignore
    }
  }
  if (cRaw.startsWith('/') && !cRaw.startsWith('//') && sHttp) {
    try {
      const su = new URL(sHttp);
      if (su.pathname + su.search === cRaw) return true;
    } catch (_) {
      // ignore
    }
  }

  return false;
}

function areAspectRatiosCompatible(srcImg, cmpImg, relTol = ASPECT_RATIO_REL_TOL) {
  const sw = Number(srcImg.naturalWidth) || 0;
  const sh = Number(srcImg.naturalHeight) || 0;
  const cw = Number(cmpImg.naturalWidth) || 0;
  const ch = Number(cmpImg.naturalHeight) || 0;
  if (sw <= 0 || sh <= 0 || cw <= 0 || ch <= 0) return false;
  const sr = sw / sh;
  const cr = cw / ch;
  return Math.abs(sr - cr) <= Math.max(0.02, relTol * Math.max(sr, cr));
}

function computeRgbaDiffSummary(bufA, bufB) {
  if (!bufA || !bufB || bufA.length !== bufB.length || bufA.length === 0) {
    return '';
  }
  const totalPixels = bufA.length / 4;
  let diffPixels = 0;
  let maxChannelDelta = 0;
  for (let i = 0; i < bufA.length; i += 4) {
    const dr = Math.abs(bufA[i] - bufB[i]);
    const dg = Math.abs(bufA[i + 1] - bufB[i + 1]);
    const db = Math.abs(bufA[i + 2] - bufB[i + 2]);
    const da = Math.abs(bufA[i + 3] - bufB[i + 3]);
    const m = Math.max(dr, dg, db, da);
    if (m > maxChannelDelta) maxChannelDelta = m;
    if (m > 0) diffPixels++;
  }
  const pct = ((diffPixels / totalPixels) * 100).toFixed(1);
  return `, ${diffPixels}/${totalPixels} (${pct}%) fingerprint px differ, maxDelta=${maxChannelDelta}`;
}

/**
 * Capture every <img> inside the target page root along with its load state,
 * natural dimensions, resolved src, selector, and 32x32 decoded-pixel canvas fingerprint.
 * Works with both javaScriptEnabled: true and javaScriptEnabled: false.
 */
async function captureImagesInPage(page, opts = {}) {
  const {
    rootSel = null,
    compiledSide = false,
    hideSelectors = [],
    prefix = 'ohc-',
    size = FINGERPRINT_SIZE,
  } = opts;

  const rawList = await page.evaluate(
    ({ rSel, isCompiled, hideSels, pfx, fpSize }) => {
      const body = document.body;
      if (!body) return [];

      let root = body;
      if (isCompiled) {
        if (rSel) {
          root = document.querySelector(rSel) || body;
          if (root && !root.hasAttribute('data-ohc-import')) {
            const inner = root.querySelector(':scope > [data-ohc-import]') || root.querySelector('[data-ohc-import]');
            if (inner) root = inner;
          }
        } else {
          root =
            document.querySelector('[data-ohc-import]') ||
            document.querySelector('main#oxy-main > div') ||
            document.querySelector('main#oxy-main') ||
            body;
        }
      }

      const skipChromeSelectors = [
        '[data-ohc-harness]',
        '[data-ohc-host]',
        '.oxygen-built-with-badge',
        '.oxy-skip-link',
      ].concat(Array.isArray(hideSels) ? hideSels.filter(Boolean) : []);

      function isHiddenChrome(el) {
        for (let i = 0; i < skipChromeSelectors.length; i++) {
          try {
            if (el.closest(skipChromeSelectors[i])) return true;
          } catch (_) {
            // ignore invalid selector
          }
        }
        return false;
      }

      function shortElSegment(el, isLeaf) {
        const tag = (el.tagName || '').toLowerCase();
        if (el.id) return `${tag}#${el.id}`;
        const cls = el.classList ? Array.from(el.classList) : [];
        const ohc = cls.filter((c) => pfx && c.startsWith(pfx));
        const chosen = (ohc.length > 0 ? ohc : cls).slice(0, 2);
        let seg = tag + (chosen.length ? '.' + chosen.join('.') : '');
        if (isLeaf) {
          const alt = (el.getAttribute('alt') || '').trim();
          if (alt) {
            const safeAlt = alt.slice(0, 40).replace(/[\\"]/g, '\\$&');
            seg += `[alt="${safeAlt}"]`;
          }
          const parent = el.parentElement;
          if (parent) {
            let sameTagCount = 0;
            let nth = 0;
            for (const ch of Array.from(parent.children)) {
              if ((ch.tagName || '').toLowerCase() === tag) {
                sameTagCount++;
                if (ch === el) nth = sameTagCount;
              }
            }
            if (sameTagCount > 1 && nth > 0) {
              seg += `:nth-of-type(${nth})`;
            }
          }
        }
        return seg;
      }

      function buildSelector(el) {
        const parts = [shortElSegment(el, true)];
        let cur = el.parentElement;
        let depth = 0;
        while (cur && cur !== root && cur !== body && depth < 2) {
          parts.unshift(shortElSegment(cur, false));
          if (cur.id) break;
          cur = cur.parentElement;
          depth++;
        }
        return parts.join(' > ');
      }

      const imgs = Array.from(root.querySelectorAll('img'));
      const out = [];
      let idx = 0;
      for (const img of imgs) {
        if (img.namespaceURI === 'http://www.w3.org/2000/svg') continue;
        if (typeof img.closest === 'function' && img.closest('svg')) continue;
        if (isHiddenChrome(img)) continue;

        const rect = img.getBoundingClientRect();
        const classes = img.classList ? Array.from(img.classList) : [];
        const ohcClasses = pfx ? classes.filter((c) => c.startsWith(pfx)) : [];
        const complete = Boolean(img.complete);
        const naturalWidth = Number(img.naturalWidth) || 0;
        const naturalHeight = Number(img.naturalHeight) || 0;

        let rgbaBase64 = null;
        let canvasTainted = false;
        let canvasError = null;

        if (complete && naturalWidth > 0 && naturalHeight > 0) {
          try {
            const canvas = document.createElement('canvas');
            canvas.width = fpSize;
            canvas.height = fpSize;
            const ctx = canvas.getContext('2d', { willReadFrequently: true });
            if (ctx) {
              ctx.clearRect(0, 0, fpSize, fpSize);
              ctx.drawImage(img, 0, 0, fpSize, fpSize);
              const data = ctx.getImageData(0, 0, fpSize, fpSize).data;
              let bin = '';
              for (let i = 0; i < data.length; i++) {
                bin += String.fromCharCode(data[i]);
              }
              rgbaBase64 = btoa(bin);
            } else {
              canvasError = '2d_context_unavailable';
            }
          } catch (err) {
            const name = err && err.name ? String(err.name) : '';
            const msg = err && err.message ? String(err.message) : String(err);
            if (name === 'SecurityError' || /tainted|cross-origin/i.test(msg)) {
              canvasTainted = true;
            } else {
              canvasError = `${name || 'Error'}: ${msg}`;
            }
          }
        }

        out.push({
          index: idx++,
          tag: 'img',
          id: img.id || '',
          alt: img.getAttribute('alt') || '',
          classes,
          ohcClasses,
          selector: buildSelector(img),
          rawSrc: img.getAttribute('src') || '',
          resolvedSrc: img.currentSrc || img.src || '',
          complete,
          naturalWidth,
          naturalHeight,
          rect: {
            width: Math.round(rect.width * 10) / 10,
            height: Math.round(rect.height * 10) / 10,
          },
          visible: rect.width > 0 && rect.height > 0,
          rgbaBase64,
          canvasTainted,
          canvasError,
        });
      }
      return out;
    },
    {
      rSel: rootSel,
      isCompiled: Boolean(compiledSide),
      hideSels: hideSelectors,
      pfx: prefix,
      fpSize: size,
    }
  );

  return rawList.map((item) => {
    let pixelHash = null;
    let rgbaBuf = null;
    if (item.rgbaBase64) {
      rgbaBuf = Buffer.from(item.rgbaBase64, 'base64');
      pixelHash = crypto.createHash('sha256').update(rgbaBuf).digest('hex');
    }
    const entry = {
      index: item.index,
      tag: item.tag,
      id: item.id,
      alt: item.alt,
      classes: item.classes,
      ohcClasses: item.ohcClasses,
      selector: item.selector,
      rawSrc: item.rawSrc,
      resolvedSrc: item.resolvedSrc,
      complete: item.complete,
      naturalWidth: item.naturalWidth,
      naturalHeight: item.naturalHeight,
      rect: item.rect,
      visible: item.visible,
      pixelHash,
      canvasTainted: Boolean(item.canvasTainted),
      canvasError: item.canvasError || null,
      isOxygenPlaceholder: isOxygenPlaceholderSrc(item.rawSrc) || isOxygenPlaceholderSrc(item.resolvedSrc),
    };
    if (rgbaBuf) {
      Object.defineProperty(entry, '_rgba', { value: rgbaBuf, enumerable: false });
    }
    return entry;
  });
}

function summarizeImgForReport(img) {
  if (!img) return null;
  return {
    index: img.index,
    tag: img.tag || 'img',
    selector: img.selector || 'img',
    alt: img.alt || '',
    rawSrc: truncateSrc(img.rawSrc),
    resolvedSrc: truncateSrc(img.resolvedSrc),
    complete: Boolean(img.complete),
    naturalWidth: Number(img.naturalWidth) || 0,
    naturalHeight: Number(img.naturalHeight) || 0,
    pixelHash: img.pixelHash ? img.pixelHash.slice(0, 16) : null,
    canvasTainted: Boolean(img.canvasTainted),
    isOxygenPlaceholder: Boolean(img.isOxygenPlaceholder),
  };
}

function imagesCanAlign(sImg, cImg) {
  if (sImg.id && cImg.id) {
    return sImg.id === cImg.id;
  }
  if (sImg.ohcClasses && sImg.ohcClasses.length && cImg.ohcClasses && cImg.ohcClasses.length) {
    const cSet = new Set(cImg.ohcClasses);
    if (sImg.ohcClasses.some((c) => cSet.has(c))) return true;
  }
  if (sImg.alt && cImg.alt && sImg.alt === cImg.alt) {
    return true;
  }
  if (sImg.pixelHash && cImg.pixelHash && sImg.pixelHash === cImg.pixelHash) {
    return true;
  }
  if (areImageUrlsEquivalent(sImg, cImg)) {
    return true;
  }
  return false;
}

function alignImages(srcImgs, cmpImgs) {
  const m = srcImgs.length;
  const n = cmpImgs.length;
  if (m === 0) {
    return { pairs: [], unmatchedSrc: [], unmatchedCmp: cmpImgs.slice() };
  }
  if (n === 0) {
    return { pairs: [], unmatchedSrc: srcImgs.slice(), unmatchedCmp: [] };
  }
  if (m === n) {
    const pairs = [];
    for (let i = 0; i < m; i++) pairs.push([srcImgs[i], cmpImgs[i]]);
    return { pairs, unmatchedSrc: [], unmatchedCmp: [] };
  }
  if ((m + 1) * (n + 1) > MAX_LCS_CELLS) {
    const len = Math.min(m, n);
    const pairs = [];
    for (let i = 0; i < len; i++) pairs.push([srcImgs[i], cmpImgs[i]]);
    return { pairs, unmatchedSrc: srcImgs.slice(len), unmatchedCmp: cmpImgs.slice(len) };
  }

  const cols = n + 1;
  const dp = new Int32Array((m + 1) * cols);
  for (let i = m - 1; i >= 0; i--) {
    const rowOff = i * cols;
    const nextOff = (i + 1) * cols;
    for (let j = n - 1; j >= 0; j--) {
      if (imagesCanAlign(srcImgs[i], cmpImgs[j])) {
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
  const unmatchedCmp = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (imagesCanAlign(srcImgs[i], cmpImgs[j])) {
      pairs.push([srcImgs[i], cmpImgs[j]]);
      i++;
      j++;
    } else if (dp[(i + 1) * cols + j] >= dp[i * cols + (j + 1)]) {
      unmatchedSrc.push(srcImgs[i++]);
    } else {
      unmatchedCmp.push(cmpImgs[j++]);
    }
  }
  while (i < m) unmatchedSrc.push(srcImgs[i++]);
  while (j < n) unmatchedCmp.push(cmpImgs[j++]);
  return { pairs, unmatchedSrc, unmatchedCmp };
}

function makeFailure(sImg, cImg, reason, message) {
  const oxygenPlaceholder = Boolean(cImg && cImg.isOxygenPlaceholder && !(sImg && sImg.isOxygenPlaceholder));
  return {
    index: sImg ? sImg.index : (cImg ? cImg.index : 0),
    selector: (cImg && cImg.selector) || (sImg && sImg.selector) || 'img',
    sourceSelector: sImg ? sImg.selector : null,
    compiledSelector: cImg ? cImg.selector : null,
    reason,
    oxygenPlaceholder,
    message,
    source: summarizeImgForReport(sImg),
    compiled: summarizeImgForReport(cImg),
  };
}

/**
 * Compare one matched source <img> against its compiled/live counterpart.
 * Returns null on pass, or a structured failure object on hard mismatch.
 */
function compareImagePair(sImg, cImg) {
  if (!cImg) {
    return makeFailure(
      sImg,
      null,
      'missing_img',
      `Source image ${sImg.selector} is missing from compiled/live page.`
    );
  }

  if (cImg.tag && cImg.tag !== 'img') {
    return makeFailure(
      sImg,
      cImg,
      'wrong_element_kind',
      `Source image ${sImg.selector} matched <${cImg.tag}> instead of <img>.`
    );
  }

  // Explicitly flag Oxygen's default grey placeholder SVG (M0 0h140v140H0z).
  if (cImg.isOxygenPlaceholder && !sImg.isOxygenPlaceholder) {
    return makeFailure(
      sImg,
      cImg,
      'oxygen_placeholder',
      `Image ${cImg.selector} was replaced by Oxygen placeholder SVG (${OXYGEN_PLACEHOLDER_MARKER}).`
    );
  }

  const srcLoaded = Boolean(sImg.complete && sImg.naturalWidth > 0 && sImg.naturalHeight > 0);
  const cmpLoaded = Boolean(cImg.complete && cImg.naturalWidth > 0 && cImg.naturalHeight > 0);

  if (srcLoaded) {
    if (!cmpLoaded) {
      return makeFailure(
        sImg,
        cImg,
        'image_not_loaded',
        `Image ${cImg.selector} did not load (complete=${Boolean(cImg.complete)}, naturalSize=${cImg.naturalWidth}x${cImg.naturalHeight}; source was ${sImg.naturalWidth}x${sImg.naturalHeight}).`
      );
    }

    if (sImg.pixelHash && cImg.pixelHash) {
      if (sImg.pixelHash !== cImg.pixelHash) {
        const diffDetail = computeRgbaDiffSummary(sImg._rgba, cImg._rgba);
        return makeFailure(
          sImg,
          cImg,
          'image_pixel_mismatch',
          `Image ${cImg.selector} decoded pixels differ from source (hash ${sImg.pixelHash.slice(0, 12)} != ${cImg.pixelHash.slice(0, 12)}${diffDetail}).`
        );
      }
      return null;
    }

    // Fallback when canvas is tainted (cross-origin image) on either side:
    // require matching resolved src URL AND compatible naturalWidth/naturalHeight ratio.
    if (!areImageUrlsEquivalent(sImg, cImg)) {
      return makeFailure(
        sImg,
        cImg,
        'image_src_mismatch',
        `Image ${cImg.selector} src differs (source="${truncateSrc(sImg.resolvedSrc || sImg.rawSrc)}" vs compiled="${truncateSrc(cImg.resolvedSrc || cImg.rawSrc)}").`
      );
    }

    if (!areAspectRatiosCompatible(sImg, cImg)) {
      const sr = (sImg.naturalWidth / sImg.naturalHeight).toFixed(3);
      const cr = (cImg.naturalWidth / cImg.naturalHeight).toFixed(3);
      return makeFailure(
        sImg,
        cImg,
        'image_aspect_mismatch',
        `Image ${cImg.selector} natural aspect ratio differs (source=${sImg.naturalWidth}x${sImg.naturalHeight} [${sr}] vs compiled=${cImg.naturalWidth}x${cImg.naturalHeight} [${cr}]).`
      );
    }

    return null;
  }

  // Source image itself did not load (e.g. fixture with placeholder relative path or offline mode):
  // still require the compiled <img> to preserve its src and never substitute Oxygen's placeholder.
  const srcHasSrc = Boolean(sImg.rawSrc && sImg.rawSrc.trim() !== '');
  if (srcHasSrc) {
    const cmpHasSrc = Boolean(cImg.rawSrc && cImg.rawSrc.trim() !== '');
    if (!cmpHasSrc) {
      return makeFailure(
        sImg,
        cImg,
        'image_src_missing',
        `Image ${cImg.selector} lost its src attribute (source had "${truncateSrc(sImg.rawSrc)}").`
      );
    }
    if (!areImageUrlsEquivalent(sImg, cImg)) {
      return makeFailure(
        sImg,
        cImg,
        'image_src_mismatch',
        `Image ${cImg.selector} src differs (source="${truncateSrc(sImg.rawSrc)}" vs compiled="${truncateSrc(cImg.rawSrc)}").`
      );
    }
  }

  return null;
}

/**
 * Compare all source <img> elements against compiled/live <img> elements.
 */
function compareImageLists(srcImgs, cmpImgs) {
  const sList = Array.isArray(srcImgs) ? srcImgs : [];
  const cList = Array.isArray(cmpImgs) ? cmpImgs : [];
  const { pairs, unmatchedSrc, unmatchedCmp } = alignImages(sList, cList);
  const failures = [];

  for (const sImg of unmatchedSrc) {
    failures.push(compareImagePair(sImg, null));
  }

  for (const [sImg, cImg] of pairs) {
    const fail = compareImagePair(sImg, cImg);
    if (fail) failures.push(fail);
  }

  // Even if an extra unmatched compiled <img> appears, explicitly flag Oxygen placeholders.
  for (const cImg of unmatchedCmp) {
    if (cImg.isOxygenPlaceholder) {
      failures.push(
        makeFailure(
          null,
          cImg,
          'oxygen_placeholder',
          `Unmatched compiled image ${cImg.selector} is Oxygen placeholder SVG (${OXYGEN_PLACEHOLDER_MARKER}).`
        )
      );
    }
  }

  return {
    passed: failures.length === 0,
    totalSource: sList.length,
    totalCompiled: cList.length,
    aligned: pairs.length,
    failed: failures.length,
    failures,
  };
}

module.exports = {
  OXYGEN_PLACEHOLDER_MARKER,
  FINGERPRINT_SIZE,
  isOxygenPlaceholderSrc,
  areImageUrlsEquivalent,
  areAspectRatiosCompatible,
  captureImagesInPage,
  alignImages,
  compareImagePair,
  compareImageLists,
};
