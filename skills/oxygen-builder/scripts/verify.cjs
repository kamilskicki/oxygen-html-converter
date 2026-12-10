#!/usr/bin/env node
'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { pathToFileURL } = require('url');
const {
  isTruthyFlag,
  loadPlaywright,
  resolveChromiumPath,
  parseOxygenNodeId,
  isLocalRelativeAssetUrl,
} = require('./shared.cjs');

const DEFAULT_WIDTHS = [1440, 1100, 900, 600, 390];
const MAX_AUTO_BREAKPOINT_PROBES = 12;
const VIEWPORT_HEIGHT = 900;
const MAX_SCREENSHOT_HEIGHT = 20000;
const CHANNEL_TOLERANCE = 24;
const DEFAULT_PIXEL_THRESHOLD_PCT = 2.0;
const DEFAULT_HEIGHT_THRESHOLD_PCT = 2.0;
const COMPACT_BYTE_LIMIT = 2048;
const FINGERPRINT_SIZE = 32;
const OXYGEN_PLACEHOLDER_MARKER = 'M0 0h140v140H0z';
const DEFAULT_HIDE_SELECTORS = ['.oxygen-built-with-badge', '.oxy-skip-link'];
const STABILIZE_CSS =
  '*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important;scroll-behavior:auto!important}';

// ---- Pure-Node PNG decode / encode / pixel diff (self-contained, no extra deps) ----

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function paethPredictor(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

function decodePng(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 24 || !buffer.subarray(0, 8).equals(PNG_SIGNATURE)) {
    throw new Error('Invalid PNG signature');
  }
  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  let palette = null;
  let trns = null;
  const idatChunks = [];

  while (offset + 12 <= buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString('ascii', offset + 4, offset + 8);
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > buffer.length) throw new Error(`Truncated PNG chunk: ${type}`);
    const chunk = buffer.subarray(dataStart, dataEnd);
    if (type === 'IHDR') {
      width = chunk.readUInt32BE(0);
      height = chunk.readUInt32BE(4);
      bitDepth = chunk[8];
      colorType = chunk[9];
      interlace = chunk[12];
    } else if (type === 'PLTE') palette = chunk;
    else if (type === 'tRNS') trns = chunk;
    else if (type === 'IDAT') idatChunks.push(chunk);
    else if (type === 'IEND') break;
    offset = dataEnd + 4;
  }

  if (width <= 0 || height <= 0 || bitDepth !== 8 || interlace !== 0) {
    throw new Error(`Unsupported PNG format (${width}x${height} depth=${bitDepth} interlace=${interlace})`);
  }

  const bppMap = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
  const bpp = bppMap[colorType];
  if (!bpp) throw new Error(`Unsupported PNG color type: ${colorType}`);

  const inflated = zlib.inflateSync(Buffer.concat(idatChunks));
  const stride = width * bpp;
  const raw = Buffer.allocUnsafe(height * stride);

  for (let y = 0; y < height; y += 1) {
    const srcRow = y * (stride + 1);
    const filterType = inflated[srcRow];
    const dstRow = y * stride;
    const prevRow = (y - 1) * stride;
    if (filterType === 0) {
      inflated.copy(raw, dstRow, srcRow + 1, srcRow + 1 + stride);
    } else if (filterType === 1) {
      for (let i = 0; i < stride; i += 1) {
        const left = i >= bpp ? raw[dstRow + i - bpp] : 0;
        raw[dstRow + i] = (inflated[srcRow + 1 + i] + left) & 0xff;
      }
    } else if (filterType === 2) {
      for (let i = 0; i < stride; i += 1) {
        const up = y > 0 ? raw[prevRow + i] : 0;
        raw[dstRow + i] = (inflated[srcRow + 1 + i] + up) & 0xff;
      }
    } else if (filterType === 3) {
      for (let i = 0; i < stride; i += 1) {
        const left = i >= bpp ? raw[dstRow + i - bpp] : 0;
        const up = y > 0 ? raw[prevRow + i] : 0;
        raw[dstRow + i] = (inflated[srcRow + 1 + i] + ((left + up) >>> 1)) & 0xff;
      }
    } else if (filterType === 4) {
      for (let i = 0; i < stride; i += 1) {
        const left = i >= bpp ? raw[dstRow + i - bpp] : 0;
        const up = y > 0 ? raw[prevRow + i] : 0;
        const upLeft = y > 0 && i >= bpp ? raw[prevRow + i - bpp] : 0;
        raw[dstRow + i] = (inflated[srcRow + 1 + i] + paethPredictor(left, up, upLeft)) & 0xff;
      }
    } else {
      throw new Error(`Unsupported PNG filter type: ${filterType}`);
    }
  }

  if (colorType === 6) return { width, height, data: raw };
  const rgba = Buffer.allocUnsafe(width * height * 4);
  const pxCount = width * height;
  if (colorType === 2) {
    for (let p = 0; p < pxCount; p += 1) {
      rgba[p * 4] = raw[p * 3];
      rgba[p * 4 + 1] = raw[p * 3 + 1];
      rgba[p * 4 + 2] = raw[p * 3 + 2];
      rgba[p * 4 + 3] = 255;
    }
  } else if (colorType === 0) {
    for (let p = 0; p < pxCount; p += 1) {
      rgba[p * 4] = raw[p];
      rgba[p * 4 + 1] = raw[p];
      rgba[p * 4 + 2] = raw[p];
      rgba[p * 4 + 3] = 255;
    }
  } else if (colorType === 4) {
    for (let p = 0; p < pxCount; p += 1) {
      rgba[p * 4] = raw[p * 2];
      rgba[p * 4 + 1] = raw[p * 2];
      rgba[p * 4 + 2] = raw[p * 2];
      rgba[p * 4 + 3] = raw[p * 2 + 1];
    }
  } else if (colorType === 3 && palette) {
    for (let p = 0; p < pxCount; p += 1) {
      const idx = raw[p];
      rgba[p * 4] = palette[idx * 3] || 0;
      rgba[p * 4 + 1] = palette[idx * 3 + 1] || 0;
      rgba[p * 4 + 2] = palette[idx * 3 + 2] || 0;
      rgba[p * 4 + 3] = trns && idx < trns.length ? trns[idx] : 255;
    }
  }
  return { width, height, data: rgba };
}

function encodePng(width, height, rgba) {
  const makeChunk = (type, data) => {
    const tBuf = Buffer.from(type, 'ascii');
    const lBuf = Buffer.allocUnsafe(4);
    lBuf.writeUInt32BE(data.length, 0);
    const cBuf = Buffer.allocUnsafe(4);
    cBuf.writeUInt32BE(crc32(Buffer.concat([tBuf, data])), 0);
    return Buffer.concat([lBuf, tBuf, data, cBuf]);
  };
  const ihdr = Buffer.allocUnsafe(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const stride = width * 4;
  const raw = Buffer.allocUnsafe(height * (stride + 1));
  for (let y = 0; y < height; y += 1) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const compressed = zlib.deflateSync(raw, { level: 3 });
  return Buffer.concat([PNG_SIGNATURE, makeChunk('IHDR', ihdr), makeChunk('IDAT', compressed), makeChunk('IEND', Buffer.alloc(0))]);
}

function diffImages(src, cmp, channelTolerance = CHANNEL_TOLERANCE, buildDiff = false) {
  const width = Math.max(src.width, cmp.width);
  const height = Math.max(src.height, cmp.height);
  const totalPixels = width * height;
  const diffRgba = buildDiff ? Buffer.allocUnsafe(totalPixels * 4) : null;
  let mismatchedPixels = 0;
  let topBandStart = -1;
  let topBandEnd = -1;
  let cleanStreak = 0;
  let topBandClosed = false;

  for (let y = 0; y < height; y += 1) {
    const inSrcY = y < src.height;
    const inCmpY = y < cmp.height;
    const sRow = y * src.width * 4;
    const cRow = y * cmp.width * 4;
    const dRow = y * width * 4;
    let rowMismatches = 0;
    for (let x = 0; x < width; x += 1) {
      const inSrc = inSrcY && x < src.width;
      const inCmp = inCmpY && x < cmp.width;
      let mismatch = true;
      let sr = 0;
      let sg = 0;
      let sb = 0;
      if (inSrc && inCmp) {
        const si = sRow + x * 4;
        const ci = cRow + x * 4;
        sr = src.data[si];
        sg = src.data[si + 1];
        sb = src.data[si + 2];
        const dr = sr - cmp.data[ci];
        const dg = sg - cmp.data[ci + 1];
        const db = sb - cmp.data[ci + 2];
        const da = src.data[si + 3] - cmp.data[ci + 3];
        mismatch =
          dr > channelTolerance || dr < -channelTolerance ||
          dg > channelTolerance || dg < -channelTolerance ||
          db > channelTolerance || db < -channelTolerance ||
          da > channelTolerance || da < -channelTolerance;
      }
      if (mismatch) {
        mismatchedPixels += 1;
        rowMismatches += 1;
        if (diffRgba) {
          const di = dRow + x * 4;
          diffRgba[di] = 255;
          diffRgba[di + 1] = 0;
          diffRgba[di + 2] = 255;
          diffRgba[di + 3] = 255;
        }
      } else if (diffRgba) {
        const di = dRow + x * 4;
        diffRgba[di] = (sr * 90) >> 8;
        diffRgba[di + 1] = (sg * 90) >> 8;
        diffRgba[di + 2] = (sb * 90) >> 8;
        diffRgba[di + 3] = 255;
      }
    }
    if (rowMismatches > 0) {
      if (!topBandClosed) {
        if (topBandStart === -1) topBandStart = y;
        topBandEnd = y;
        cleanStreak = 0;
      }
    } else if (topBandStart !== -1 && !topBandClosed) {
      cleanStreak += 1;
      if (cleanStreak >= 16) topBandClosed = true;
    }
  }

  return {
    width,
    height,
    totalPixels,
    mismatchedPixels,
    mismatchRatio: totalPixels > 0 ? mismatchedPixels / totalPixels : 0,
    topDiffBand: topBandStart !== -1 ? [topBandStart, topBandEnd] : null,
    diffRgba,
  };
}

// ---- Helpers ----

function isUrl(target) {
  return /^https?:\/\//i.test(String(target || '').trim());
}

function extractUrlHost(rawHref) {
  const s = String(rawHref || '').trim();
  if (!s || s === '(none)' || s.startsWith('#') || /^(?:mailto|tel|javascript|vbscript|data|blob):/i.test(s)) {
    return null;
  }
  try {
    if (s.startsWith('//')) {
      return new URL(`https:${s}`).host.toLowerCase() || null;
    }
    if (/^https?:\/\//i.test(s)) {
      return new URL(s).host.toLowerCase() || null;
    }
  } catch {
    return null;
  }
  return null;
}

function isOxygenPlaceholderSrc(src) {
  if (!src || typeof src !== 'string') return false;
  if (src.includes(OXYGEN_PLACEHOLDER_MARKER)) return true;
  try {
    if (decodeURIComponent(src).includes(OXYGEN_PLACEHOLDER_MARKER)) return true;
  } catch {
    // ignore malformed escape
  }
  const lower = src.trim().toLowerCase();
  if (lower.startsWith('data:image/svg+xml') && lower.includes(';base64,')) {
    const comma = src.indexOf(',');
    if (comma !== -1) {
      try {
        const decoded = Buffer.from(src.slice(comma + 1).replace(/\s+/g, ''), 'base64').toString('utf8');
        if (decoded.includes(OXYGEN_PLACEHOLDER_MARKER)) return true;
      } catch {
        // ignore invalid base64
      }
    }
  }
  return false;
}

function parseRgba(colorStr) {
  if (!colorStr || typeof colorStr !== 'string') return null;
  const s = colorStr.trim().toLowerCase();
  if (s === 'transparent') return [0, 0, 0, 0];
  const m = s.match(/^rgba?\(\s*([\d.]+)\s*[,\s]\s*([\d.]+)\s*[,\s]\s*([\d.]+)(?:\s*[,/]\s*([\d.]+))?\s*\)$/);
  if (!m) return null;
  return [parseFloat(m[1]), parseFloat(m[2]), parseFloat(m[3]), m[4] !== undefined ? parseFloat(m[4]) : 1];
}

function colorsEqual(a, b, tol = 4) {
  if (a === b) return true;
  const ca = parseRgba(a);
  const cb = parseRgba(b);
  if (!ca || !cb) return String(a || '').trim() === String(b || '').trim();
  if (ca[3] === 0 && cb[3] === 0) return true;
  return (
    Math.abs(ca[0] - cb[0]) <= tol &&
    Math.abs(ca[1] - cb[1]) <= tol &&
    Math.abs(ca[2] - cb[2]) <= tol &&
    Math.abs(ca[3] - cb[3]) <= 0.04
  );
}

const EMOJI_SYMBOL_FONT_RE = /emoji|symbol|dingbat|wingding|webding/i;

function fontMetricsClose(a, b) {
  if (!a || !b) return false;
  return (
    Math.abs(a.w1 - b.w1) <= 2.0 &&
    Math.abs(a.wI - b.wI) <= 2.0 &&
    Math.abs(a.wW - b.wW) <= 2.0 &&
    Math.abs(a.asc - b.asc) <= 1.5 &&
    Math.abs(a.desc - b.desc) <= 1.5
  );
}

function fontsEffectivelyMatch(rFont, lFont, sameWeightAndStyle = true) {
  if (!rFont || !lFont) return true;
  // Same loaded webfont family on both sides (subtle variable vs static cut drift is checked via pixel diff).
  if (rFont.isWebFont && lFont.isWebFont && rFont.name && rFont.name === lFont.name) {
    return true;
  }
  const rm = sameWeightAndStyle ? rFont.metrics : rFont.normMetrics || rFont.metrics;
  const lm = sameWeightAndStyle ? lFont.metrics : lFont.normMetrics || lFont.metrics;
  if (rm && lm) {
    return fontMetricsClose(rm, lm);
  }
  return rFont.name === lFont.name;
}

function firstFontFamily(fontFamily) {
  if (!fontFamily) return '';
  const fams = String(fontFamily)
    .split(',')
    .map((x) => x.trim().replace(/^["']|["']$/g, '').toLowerCase())
    .filter(Boolean);
  for (const f of fams) {
    if (!EMOJI_SYMBOL_FONT_RE.test(f)) return f;
  }
  return fams[0] || '';
}

function normalizeTrackCount(val) {
  if (!val || val === 'none') return 0;
  return String(val).trim().split(/\s+/).filter(Boolean).length;
}

function truncate(s, n = 72) {
  const str = String(s || '');
  return str.length <= n ? str : `${str.slice(0, n - 3)}...`;
}

/**
 * Produce compact snippets centered around the first differing character so long
 * identical prefixes never hide the actual mismatch (e.g. "...99.9%..." vs "...95.0%...").
 */
function diffSnippetPair(refStr, liveStr, maxRef = 44, maxLive = 48) {
  const a = String(refStr || '');
  const b = String(liveStr || '');
  if (a.length <= maxRef && b.length <= maxLive) return [a, b];

  let firstDiff = 0;
  const minLen = Math.min(a.length, b.length);
  while (firstDiff < minLen && a[firstDiff] === b[firstDiff]) firstDiff += 1;

  const windowFor = (str, limit) => {
    if (str.length <= limit) return str;
    if (firstDiff < limit - 12) return truncate(str, limit);
    const contextBefore = Math.min(12, Math.floor(limit / 3));
    let start = Math.max(0, firstDiff - contextBefore);
    // Snap forward up to 4 chars to a word boundary if available
    if (start > 0) {
      const sp = str.indexOf(' ', start);
      if (sp !== -1 && sp - start <= 4 && sp < firstDiff) start = sp + 1;
    }
    const prefix = start > 0 ? '...' : '';
    const budget = limit - prefix.length;
    const slice = str.slice(start);
    if (slice.length <= budget) return `${prefix}${slice}`;
    return `${prefix}${slice.slice(0, Math.max(1, budget - 3))}...`;
  };

  return [windowFor(a, maxRef), windowFor(b, maxLive)];
}

/**
 * Select deduplicated breakpoint probe widths from convert's report remaps and
 * the reference's own CSS @media boundaries (capped at maxAutoProbes for ref CSS).
 */
function selectBreakpointProbes(remaps, refBoundaries, gateWidths, maxAutoProbes = MAX_AUTO_BREAKPOINT_PROBES) {
  const gateSet = new Set((gateWidths || []).map((w) => Number(w)));
  const probes = new Map(); // width -> { width, source, remaps: [], boundary: null, isOnePx: boolean }
  const remapsAtGateWidth = [];

  for (const r of remaps || []) {
    if (!r) continue;
    const range = Array.isArray(r.diff_range_px) ? r.diff_range_px : null;
    const span = range && range[1] !== null && range[1] !== undefined
      ? Math.max(0, Number(range[1]) - Number(range[0]) + 1)
      : Infinity;
    const isOnePx = span <= 1;
    const pw = Number(r.probe_width);
    if (!Number.isFinite(pw) || pw < 320 || pw > 2560) continue;
    if (gateSet.has(pw)) {
      remapsAtGateWidth.push({ width: pw, remap: r, isOnePx, span });
      continue;
    }
    if (!probes.has(pw)) {
      probes.set(pw, { width: pw, source: 'report', remaps: [r], boundary: null, isOnePx, span });
    } else {
      const ex = probes.get(pw);
      ex.remaps.push(r);
      if (!isOnePx) ex.isOnePx = false;
      if (span > ex.span) ex.span = span;
    }
  }

  // Check if a reference CSS boundary value is already covered by a report remap range
  const isCoveredByRemap = (val) => {
    for (const r of remaps || []) {
      const range = Array.isArray(r && r.diff_range_px) ? r.diff_range_px : null;
      if (!range) continue;
      const lo = Number(range[0]);
      const hi = range[1] === null || range[1] === undefined ? Infinity : Number(range[1]);
      if (val >= lo - 1 && val <= hi + 1) return true;
    }
    return false;
  };

  let autoAdded = 0;
  for (const b of refBoundaries || []) {
    if (autoAdded >= maxAutoProbes) break;
    if (!b || !Number.isFinite(Number(b.value))) continue;
    if (isCoveredByRemap(Number(b.value))) continue;
    const cands = Array.isArray(b.probes) ? b.probes : [];
    for (const rawW of cands) {
      if (autoAdded >= maxAutoProbes) break;
      const w = Math.round(Number(rawW));
      if (!Number.isFinite(w) || w < 320 || w > 2560) continue;
      if (gateSet.has(w) || probes.has(w)) continue;
      probes.set(w, {
        width: w,
        source: 'ref_css',
        remaps: [],
        boundary: b,
        isOnePx: false,
        span: null,
      });
      autoAdded += 1;
    }
  }

  return {
    probes: [...probes.values()].sort((a, b) => b.width - a.width),
    remapsAtGateWidth,
  };
}

function usage() {
  return [
    'Usage:',
    '  node verify.cjs <reference.html|url> <live-url|file> [options]',
    '',
    'Exit codes:',
    '  0  pass (all gate widths pass pixel/height/overflow checks, 0 blockers, 0 style findings)',
    '  1  fail (gate width failure, blocker, or style regression)',
    '  2  inconclusive (HTTP >= 400, load/navigation error, missing file, or empty content root)',
    '  3  error (invalid CLI flags, missing Playwright/Chromium, or runtime crash)',
    '',
    'Options:',
    '  --widths <list>            Comma-separated gate widths (default: 1440,1100,900,600,390)',
    '  --extra-widths <list>      Comma-separated extra strict gate widths alongside --widths',
    '  --report <report.json>     Convert report.json (or convert dir); probes remapped ranges',
    '  --pixel-threshold <pct>    Max pixel mismatch % at gate widths (default: 2.0)',
    '  --height-threshold <pct>   Max height diff % at gate widths (default: 2.0)',
    '  --root <selector>          Live content root CSS selector (default: auto-detect Oxygen root)',
    '  --hide <selectors>         Comma-separated selectors to hide on live page',
    '  --insecure                 Allow self-signed TLS certificates (or OXY_INSECURE=1)',
    '  --offline                  Block non-file:/data: network requests (for offline tests)',
    '  --out <dir>                Save ref/live/diff PNGs and full report.json to directory',
    '  --full                     Print full un-truncated JSON detail instead of compact <=2KB verdict',
    '  -h, --help                 Show this help message',
  ].join('\n');
}

function parseArgs(argv) {
  const opts = {
    reference: null,
    live: null,
    widths: DEFAULT_WIDTHS.slice(),
    extraWidths: [],
    reportPath: null,
    pixelThresholdPct: DEFAULT_PIXEL_THRESHOLD_PCT,
    heightThresholdPct: DEFAULT_HEIGHT_THRESHOLD_PCT,
    rootSelector: null,
    hideSelectors: DEFAULT_HIDE_SELECTORS.slice(),
    insecure: isTruthyFlag(process.env.OXY_INSECURE),
    offline: false,
    outDir: null,
    full: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') {
      opts.help = true;
      continue;
    }
    if (arg === '--insecure') {
      opts.insecure = true;
      continue;
    }
    if (arg === '--offline') {
      opts.offline = true;
      continue;
    }
    if (arg === '--full') {
      opts.full = true;
      continue;
    }

    let key = arg;
    let val = null;
    const eq = arg.indexOf('=');
    if (arg.startsWith('--') && eq !== -1) {
      key = arg.slice(0, eq);
      val = arg.slice(eq + 1);
    } else if (arg.startsWith('--')) {
      if (i + 1 >= argv.length) throw new Error(`Missing value for ${arg}`);
      val = argv[++i];
    } else if (!opts.reference) {
      opts.reference = arg;
      continue;
    } else if (!opts.live) {
      opts.live = arg;
      continue;
    } else {
      throw new Error(`Unexpected positional argument "${arg}"`);
    }

    switch (key) {
      case '--widths': {
        const ws = val
          .split(',')
          .map((x) => Number.parseInt(x.trim(), 10))
          .filter((n) => Number.isFinite(n) && n > 0);
        if (ws.length === 0) throw new Error(`Invalid --widths "${val}"`);
        opts.widths = ws;
        break;
      }
      case '--extra-widths': {
        const ws = val
          .split(',')
          .map((x) => Number.parseInt(x.trim(), 10))
          .filter((n) => Number.isFinite(n) && n > 0);
        if (ws.length === 0) throw new Error(`Invalid --extra-widths "${val}"`);
        opts.extraWidths.push(...ws);
        break;
      }
      case '--report':
        opts.reportPath = val.trim() || null;
        break;
      case '--pixel-threshold': {
        const n = Number.parseFloat(val);
        if (!Number.isFinite(n) || n < 0 || n > 100) throw new Error(`Invalid --pixel-threshold "${val}"`);
        opts.pixelThresholdPct = n;
        break;
      }
      case '--height-threshold': {
        const n = Number.parseFloat(val);
        if (!Number.isFinite(n) || n < 0 || n > 100) throw new Error(`Invalid --height-threshold "${val}"`);
        opts.heightThresholdPct = n;
        break;
      }
      case '--root':
        opts.rootSelector = val.trim() || null;
        break;
      case '--hide':
        opts.hideSelectors = val
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
        break;
      case '--out':
        opts.outDir = path.resolve(val);
        break;
      default:
        throw new Error(`Unknown option "${key}"`);
    }
  }

  return opts;
}

function raceTimeout(promise, ms, fallback = null) {
  let timer;
  return Promise.race([
    promise.catch(() => fallback),
    new Promise((resolve) => {
      timer = setTimeout(() => resolve(fallback), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function captureSideAtWidth(browser, target, width, options) {
  const { isLive, isTargetUrl, rootSelector, hideSelectors, offline, insecure } = options;
  const ctx = await browser.newContext({
    viewport: { width, height: VIEWPORT_HEIGHT },
    deviceScaleFactor: 1,
    reducedMotion: 'reduce',
    ignoreHTTPSErrors: Boolean(insecure),
  });

  try {
    if (offline) {
      await ctx.route('**/*', (route) => {
        const u = route.request().url();
        if (u.startsWith('file:') || u.startsWith('data:') || u.startsWith('about:')) {
          return route.continue();
        }
        return route.abort('blockedbyclient');
      });
    }

    const page = await ctx.newPage();
    const targetUrl = isTargetUrl ? target : pathToFileURL(path.resolve(target)).href;
    let response = null;
    try {
      response = await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
    } catch (err) {
      return { loadError: `Navigation failed: ${err.message}` };
    }

    if (isTargetUrl && response && response.status() >= 400) {
      return { loadError: `HTTP ${response.status()} from ${targetUrl}`, httpStatus: response.status() };
    }

    await page.waitForLoadState('load', { timeout: offline ? 1500 : 15000 }).catch(() => {});

    const currentUrl = page.url();
    if (/^chrome-error:\/\//i.test(currentUrl)) {
      return { loadError: `Browser error page (${currentUrl})` };
    }

    // Wait for Tailwind Play CDN if present on reference (match injected --tw- rules instead of a magic rule count)
    if (!isLive && !offline) {
      const hasTw = await page.evaluate(() => Boolean(document.querySelector('script[src*="tailwindcss"]'))).catch(() => false);
      if (hasTw) {
        await page
          .waitForFunction(
            () =>
              [...document.styleSheets].some((s) => {
                try {
                  if (s.href) return false;
                  const txt = s.ownerNode && s.ownerNode.textContent ? s.ownerNode.textContent : '';
                  return /--tw-|tailwindcss/.test(txt) && s.cssRules && s.cssRules.length > 0;
                } catch {
                  return false;
                }
              }),
            { timeout: 10000 }
          )
          .catch(() => {});
      }
    }

    const effectiveHide = isLive ? hideSelectors : [];
    const hideCss = effectiveHide.length ? `\n${effectiveHide.join(',')}{display:none!important;visibility:hidden!important}` : '';

    await page.evaluate(
      ({ css, liveSide, rSel }) => {
        const st = document.createElement('style');
        st.setAttribute('data-oxy-verify', '1');
        st.textContent = css;
        (document.head || document.documentElement).appendChild(st);

        if (liveSide && document.body) {
          const oxyRoot = (rSel ? document.querySelector(rSel) : null) || document.querySelector('main#oxy-main');
          if (oxyRoot) {
            for (const el of document.body.querySelectorAll('*')) {
              if (oxyRoot.contains(el) || el.contains(oxyRoot)) continue;
              if (getComputedStyle(el).position === 'fixed') {
                el.style.setProperty('display', 'none', 'important');
                el.style.setProperty('visibility', 'hidden', 'important');
              }
            }
          }
        }

        for (const img of document.querySelectorAll('img[loading="lazy"]')) {
          img.removeAttribute('loading');
          img.loading = 'eager';
        }
      },
      { css: STABILIZE_CSS + hideCss, liveSide: Boolean(isLive), rSel: rootSelector }
    );

    await page.waitForLoadState('networkidle', { timeout: offline ? 1000 : 8000 }).catch(() => {});
    await raceTimeout(page.evaluate(() => (document.fonts ? document.fonts.ready.then(() => true) : true)), 5000, false);

    // Wait for image decode
    const deadline = Date.now() + 4000;
    while (Date.now() < deadline) {
      const pending = await page
        .evaluate(() => [...document.images].filter((i) => !i.complete).length)
        .catch(() => 0);
      if (pending === 0) break;
      await delay(25);
    }
    await raceTimeout(
      page.evaluate(() =>
        Promise.all(
          [...document.images]
            .filter((i) => i.complete && i.naturalWidth > 0 && typeof i.decode === 'function')
            .map((i) => i.decode().catch(() => {}))
        ).then(() => true)
      ),
      2000,
      false
    );
    await raceTimeout(
      page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))),
      1000,
      null
    );
    await delay(40);

    const data = await page.evaluate(
      ({ liveSide, rSel, hideSels, fpSize, extractMedia }) => {
        const docEl = document.documentElement;
        const body = document.body;
        if (!body) return { empty: true };

        const SKIP_TAGS = new Set(['script', 'style', 'link', 'meta', 'noscript', 'template', 'br', 'wbr']);
        const skipChrome = ['[data-oxy-verify]', '.oxygen-built-with-badge', '.oxy-skip-link'].concat(hideSels || []);
        const isChrome = (el) => {
          for (const sel of skipChrome) {
            try {
              if (el.closest(sel)) return true;
            } catch {
              // ignore
            }
          }
          return false;
        };

        let root = body;
        if (liveSide) {
          if (rSel) {
            root = document.querySelector(rSel) || body;
          } else {
            const oxyMain = document.querySelector('main#oxy-main');
            if (oxyMain) {
              const contentChildren = [...oxyMain.children].filter(
                (ch) => !SKIP_TAGS.has(ch.tagName.toLowerCase()) && !isChrome(ch)
              );
              // Unwrap only when main#oxy-main contains a single wrapper <div> (like the skill's .<prefix>page);
              // when there are multiple top-level sections/divs, walk all of main#oxy-main!
              root =
                contentChildren.length === 1 && contentChildren[0].tagName.toLowerCase() === 'div'
                  ? contentChildren[0]
                  : oxyMain;
            } else {
              root = body;
            }
          }
        }

        const pageHeight = Math.max(docEl.scrollHeight, body.scrollHeight, docEl.offsetHeight, body.offsetHeight);
        const clientWidth = docEl.clientWidth || window.innerWidth;
        const scrollWidth = Math.max(docEl.scrollWidth, body.scrollWidth);
        const rootRect = root.getBoundingClientRect();

        // Extract width boundaries from reference CSS @media queries when requested
        const mediaBoundaries = [];
        if (extractMedia) {
          const seenB = new Set();
          const addBoundary = (query, kind, val, probes) => {
            const k = `${kind}:${val}`;
            if (seenB.has(k)) return;
            seenB.add(k);
            mediaBoundaries.push({ query, kind, value: val, probes });
          };
          const walkMedia = (ruleList) => {
            for (const r of ruleList) {
              if (r instanceof CSSMediaRule) {
                const cond = (r.conditionText || (r.media && r.media.mediaText) || '').trim();
                if (cond && !/prefers-|print|orientation:|hover:|pointer:/i.test(cond)) {
                  for (const m of cond.matchAll(/max-width\s*:\s*([\d.]+)(px|em|rem)/gi)) {
                    const b = Math.floor(parseFloat(m[1]) * (m[2].toLowerCase() === 'px' ? 1 : 16));
                    addBoundary(cond, 'max', b, [b, b + 1]);
                  }
                  for (const m of cond.matchAll(/min-width\s*:\s*([\d.]+)(px|em|rem)/gi)) {
                    const b = Math.ceil(parseFloat(m[1]) * (m[2].toLowerCase() === 'px' ? 1 : 16));
                    addBoundary(cond, 'min', b, [b - 1, b]);
                  }
                  for (const m of cond.matchAll(/width\s*<=\s*([\d.]+)(px|em|rem)/gi)) {
                    const b = Math.floor(parseFloat(m[1]) * (m[2].toLowerCase() === 'px' ? 1 : 16));
                    addBoundary(cond, 'max', b, [b, b + 1]);
                  }
                  for (const m of cond.matchAll(/width\s*<\s*([\d.]+)(px|em|rem)/gi)) {
                    const b = Math.ceil(parseFloat(m[1]) * (m[2].toLowerCase() === 'px' ? 1 : 16)) - 1;
                    addBoundary(cond, 'max', b, [b, b + 1]);
                  }
                  for (const m of cond.matchAll(/width\s*>=\s*([\d.]+)(px|em|rem)/gi)) {
                    const b = Math.ceil(parseFloat(m[1]) * (m[2].toLowerCase() === 'px' ? 1 : 16));
                    addBoundary(cond, 'min', b, [b - 1, b]);
                  }
                  for (const m of cond.matchAll(/width\s*>\s*([\d.]+)(px|em|rem)/gi)) {
                    const b = Math.floor(parseFloat(m[1]) * (m[2].toLowerCase() === 'px' ? 1 : 16)) + 1;
                    addBoundary(cond, 'min', b, [b - 1, b]);
                  }
                }
                if (r.cssRules) walkMedia(r.cssRules);
              } else if (r && r.cssRules) {
                walkMedia(r.cssRules);
              }
            }
          };
          for (const sheet of document.styleSheets) {
            let rl;
            try {
              rl = sheet.cssRules;
            } catch {
              continue;
            }
            if (rl) walkMedia(rl);
          }
        }

        const parseOxyNode = (el) => {
          let cur = el;
          for (let depth = 0; cur && depth < 4; depth += 1) {
            if (cur.classList && cur.classList.length) {
              const list = [...cur.classList];
              const set = new Set(list);
              for (const c of list) {
                const m = c.match(/^([a-z][a-z0-9-]+)-(\d+)-(\d+)(?:-\d+)?$/i);
                if (m && set.has(m[1])) return { postId: Number(m[2]), nodeId: Number(m[3]), className: c };
              }
              for (const c of list) {
                const m = c.match(/^((?:oxy|bde|autogenerated)-[a-z0-9-]+)-(\d+)-(\d+)(?:-\d+)?$/i);
                if (m) return { postId: Number(m[2]), nodeId: Number(m[3]), className: c };
              }
            }
            cur = cur.parentElement;
          }
          return null;
        };

        const cssPath = (el) => {
          if (el.id) return `#${CSS.escape(el.id)}`;
          if (el === root || el === body) return el === body ? 'body' : root.tagName.toLowerCase();
          const tag = el.tagName.toLowerCase();
          const cls = el.classList
            ? [...el.classList].filter((c) => !/^(?:oxy|bde)-/.test(c)).slice(0, 2)
            : [];
          const oxy = el.classList ? [...el.classList].find((c) => /^(?:oxy|bde)-[a-z0-9-]+-\d+-\d+$/i.test(c)) : null;
          let seg = tag;
          if (oxy) seg += `.${oxy}`;
          else if (cls.length) seg += cls.map((c) => `.${CSS.escape(c)}`).join('');
          const parent = el.parentElement;
          if (parent && !oxy) {
            const sibs = [...parent.children].filter((x) => x.tagName === el.tagName);
            if (sibs.length > 1) seg += `:nth-of-type(${sibs.indexOf(el) + 1})`;
          }
          if (parent && parent !== root && parent !== body) {
            const pPart = parent.id
              ? `#${CSS.escape(parent.id)}`
              : parent.tagName.toLowerCase() +
                (parent.classList && parent.classList.length ? `.${CSS.escape(parent.classList[0])}` : '');
            return `${pPart} > ${seg}`;
          }
          return seg;
        };

        const normText = (s) => String(s || '').replace(/\s+/g, ' ').trim();

        // Effective rendered font detection: loaded @font-face families + canvas probe metrics
        const loadedWebFonts = new Set();
        if (document.fonts) {
          for (const f of document.fonts) {
            if (f.family && f.status === 'loaded') {
              const clean = String(f.family).trim().replace(/^["']|["']$/g, '').trim().toLowerCase();
              if (clean) loadedWebFonts.add(clean);
            }
          }
        }
        const fontCanvas = document.createElement('canvas');
        const fontCtx = fontCanvas.getContext('2d');
        const PROBE_1 = 'Hamburgefonstiv 0123456789 Il1| O0Q gaeftryWM @#%&';
        const PROBE_I = 'iiiiiiiiii';
        const PROBE_W = 'WWWWWWWWWW';
        const SAFE_GEN = new Set(['system-ui', 'sans-serif', 'serif', 'monospace', 'cursive', 'fantasy']);
        const EMOJI_SYM_RE = /emoji|symbol|dingbat|wingding|webding/i;
        const metricsCache = new Map();
        const effFontCache = new Map();

        const measureFont = (ff, weight, style) => {
          const key = `${style}|${weight}|${ff}`;
          if (metricsCache.has(key)) return metricsCache.get(key);
          if (!fontCtx) return null;
          fontCtx.font = `${style || 'normal'} ${weight || '400'} 72px ${ff}`;
          const m1 = fontCtx.measureText(PROBE_1);
          const mI = fontCtx.measureText(PROBE_I);
          const mW = fontCtx.measureText(PROBE_W);
          const res = {
            w1: Number(m1.width.toFixed(2)),
            wI: Number(mI.width.toFixed(2)),
            wW: Number(mW.width.toFixed(2)),
            asc: Number((m1.fontBoundingBoxAscent || m1.actualBoundingBoxAscent || 0).toFixed(2)),
            desc: Number((m1.fontBoundingBoxDescent || m1.actualBoundingBoxDescent || 0).toFixed(2)),
          };
          metricsCache.set(key, res);
          return res;
        };

        const mClose = (a, b) =>
          Boolean(
            a &&
              b &&
              Math.abs(a.w1 - b.w1) <= 2.0 &&
              Math.abs(a.wI - b.wI) <= 2.0 &&
              Math.abs(a.wW - b.wW) <= 2.0 &&
              Math.abs(a.asc - b.asc) <= 1.5 &&
              Math.abs(a.desc - b.desc) <= 1.5
          );

        const splitFonts = (s) => {
          const out = [];
          let cur = '';
          let q = null;
          for (let i = 0; i < s.length; i += 1) {
            const ch = s[i];
            if (q) {
              cur += ch;
              if (ch === q) q = null;
              continue;
            }
            if (ch === '"' || ch === "'") {
              q = ch;
              cur += ch;
              continue;
            }
            if (ch === ',') {
              if (cur.trim()) out.push(cur.trim());
              cur = '';
              continue;
            }
            cur += ch;
          }
          if (cur.trim()) out.push(cur.trim());
          return out;
        };

        const resolveEffectiveFont = (ff, weight, style) => {
          const key = `${style}|${weight}|${ff}`;
          if (effFontCache.has(key)) return effFontCache.get(key);
          const stackMetrics = measureFont(ff, weight, style);
          const normMetrics = weight === '400' && style === 'normal' ? stackMetrics : measureFont(ff, '400', 'normal');
          const gSans = measureFont('sans-serif', weight, style);
          const gSerif = measureFont('serif', weight, style);
          const gMono = measureFont('monospace', weight, style);
          const fams = splitFonts(String(ff || ''));
          let name = '';
          let isWebFont = false;
          for (const raw of fams) {
            const clean = raw.replace(/^["']|["']$/g, '').trim().toLowerCase();
            if (!clean) continue;
            if (loadedWebFonts.has(clean)) {
              name = clean;
              isWebFont = true;
              break;
            }
            if (SAFE_GEN.has(clean)) {
              name = clean;
              break;
            }
            if (EMOJI_SYM_RE.test(clean)) continue;
            const q = /[\s"']/.test(clean) ? `"${clean.replace(/"/g, '\\"')}"` : clean;
            const mSans = measureFont(`${q}, sans-serif`, weight, style);
            const mSerif = measureFont(`${q}, serif`, weight, style);
            const mMono = measureFont(`${q}, monospace`, weight, style);
            const distinctFromGenerics =
              !mClose(mSans, gSans) && !mClose(mSerif, gSerif) && !mClose(mMono, gMono);
            if (distinctFromGenerics && mClose(mSans, stackMetrics)) {
              name = clean;
              break;
            }
          }
          if (!name && fams.length > 0) {
            name = fams[0].replace(/^["']|["']$/g, '').trim().toLowerCase();
          }
          const info = { name, isWebFont, metrics: stackMetrics, normMetrics };
          effFontCache.set(key, info);
          return info;
        };

        const STYLE_PROPS = [
          'display', 'visibility', 'opacity',
          'color', 'background-color', 'background-image',
          'font-family', 'font-size', 'font-weight', 'font-style', 'line-height',
          'text-align', 'text-transform', 'text-decoration-line',
          'padding-top', 'padding-right', 'padding-bottom', 'padding-left',
          'border-top-width', 'border-top-color', 'border-right-width', 'border-right-color',
          'border-bottom-width', 'border-bottom-color', 'border-left-width', 'border-left-color',
          'border-top-left-radius', 'box-shadow',
          'grid-template-columns', 'flex-direction', 'justify-content', 'align-items',
        ];

        const elements = [];
        const links = [];
        const imgs = [];
        const overflowCulprits = [];
        const anchorIds = new Set();

        for (const el of document.querySelectorAll('[id]')) {
          if (el.id) anchorIds.add(el.id);
        }

        const isPureOxygenWrapper = (el) => {
          if (!liveSide || !el.classList) return false;
          if (el.classList.contains('oxy-css-code')) return true;
          if (el.classList.contains('oxy-image') && el.children.length === 1 && el.children[0].tagName.toLowerCase() === 'img') {
            return true;
          }
          return false;
        };

        const isSyntheticOxyTextChild = (el) => {
          if (!liveSide || !el.classList) return false;
          const t = el.tagName.toLowerCase();
          if (t !== 'div' && t !== 'span') return false;
          if (el.id || el.children.length > 0) return false;
          const classes = [...el.classList];
          if (!classes.includes('oxy-text')) return false;
          return classes.every((c) => c === 'oxy-text' || /^oxy-text-\d+-\d+(?:-\d+)?$/i.test(c));
        };

        const walk = (node, hiddenAnc, parentIdx) => {
          for (const el of node.children) {
            const tag = el.tagName.toLowerCase();
            if (SKIP_TAGS.has(tag) || isChrome(el)) continue;
            if (el.namespaceURI === 'http://www.w3.org/2000/svg' && tag !== 'svg') continue;
            if (isPureOxygenWrapper(el)) {
              if (!el.classList.contains('oxy-css-code')) walk(el, hiddenAnc, parentIdx);
              continue;
            }

            const cs = getComputedStyle(el);
            const rect = el.getBoundingClientRect();
            const isOxySvg = Boolean(liveSide && el.classList && (el.classList.contains('oxy-svg-icon') || el.classList.contains('oxy-svg-icon2')));
            const normTag = isOxySvg ? 'svg' : tag;
            const hasArea = tag === 'img' ? rect.width > 0 && rect.height > 0 : rect.width > 0 || rect.height > 0;
            const shown =
              !hiddenAnc &&
              cs.display !== 'none' &&
              cs.visibility !== 'hidden' &&
              parseFloat(cs.opacity || '1') > 0 &&
              hasArea;
            const oxyInfo = liveSide ? parseOxyNode(el) : null;
            const sel = cssPath(el);

            // Detect horizontal overflow culprits
            if (shown && rect.right > clientWidth + 2 && rect.width > 1) {
              if (overflowCulprits.length < 5) {
                overflowCulprits.push({
                  selector: sel,
                  oxygen_node_id: oxyInfo ? oxyInfo.nodeId : null,
                  right: Math.round(rect.right),
                  clientWidth,
                  overflowPx: Math.round(rect.right - clientWidth),
                });
              }
            }

            const ownText = normText([...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join(' '));
            const fullText = normText(el.textContent).slice(0, 240);
            const styles = {};
            for (const p of STYLE_PROPS) styles[p] = cs.getPropertyValue(p);
            // Compute effectiveFont for every text-containing element (not just ownText) so container-wrapped
            // elements like Oxygen's <li class="oxy-container"><div class="oxy-text">...</div></li> resolve properly.
            const effectiveFont =
              ownText || fullText
                ? resolveEffectiveFont(styles['font-family'], styles['font-weight'], styles['font-style'])
                : null;

            const isTextLink = Boolean(
              liveSide && el.classList && (el.classList.contains('oxy-text-link') || el.classList.contains('oxy-container-link'))
            );
            const elIdx = elements.length;

            elements.push({
              idx: elIdx,
              parentIdx,
              tag: normTag,
              rawTag: tag,
              id: el.id || '',
              selector: sel,
              oxyNodeId: oxyInfo ? oxyInfo.nodeId : null,
              oxyClass: oxyInfo ? oxyInfo.className : null,
              isTextLink,
              isOxySvg,
              isOxyTextWrapper: isSyntheticOxyTextChild(el),
              ownText,
              fullText,
              href: el.hasAttribute('href') ? el.getAttribute('href') : null,
              alt: el.getAttribute('alt') || '',
              title: el.getAttribute('title') || '',
              ariaLabel: el.getAttribute('aria-label') || '',
              placeholder: el.getAttribute('placeholder') || '',
              shown,
              rect: [Math.round(rect.x - rootRect.x), Math.round(rect.y - rootRect.y), Math.round(rect.width), Math.round(rect.height)],
              styles,
              effectiveFont,
            });

            if (tag === 'a') {
              const rawHref = el.hasAttribute('href') ? el.getAttribute('href') : '(none)';
              const hasHref = el.hasAttribute('href') && String(el.getAttribute('href') || '').trim() !== '';
              const firstImg = el.querySelector('img');
              links.push({
                selector: sel,
                oxyNodeId: oxyInfo ? oxyInfo.nodeId : null,
                id: el.id || '',
                text: fullText || ownText || el.getAttribute('aria-label') || el.getAttribute('title') || '',
                imgAlt: firstImg ? (firstImg.getAttribute('alt') || '').trim() : '',
                containsImg: Boolean(firstImg),
                href: rawHref,
                hasHref,
                shown,
                anchorValid: rawHref && rawHref.startsWith('#') && rawHref.length > 1 ? anchorIds.has(rawHref.slice(1)) : true,
              });
            }

            if (tag === 'img') {
              const complete = Boolean(el.complete);
              const naturalWidth = Number(el.naturalWidth) || 0;
              const naturalHeight = Number(el.naturalHeight) || 0;
              // Detect enclosing <a href="..."> (ignoring href-less Oxygen button wrappers)
              let linkHref = null;
              let curAnc = el.parentElement;
              while (curAnc && curAnc !== root && curAnc !== body) {
                if (curAnc.tagName && curAnc.tagName.toLowerCase() === 'a') {
                  const ah = (curAnc.getAttribute('href') || '').trim();
                  if (ah) {
                    linkHref = ah;
                    break;
                  }
                }
                curAnc = curAnc.parentElement;
              }
              let rgbaBase64 = null;
              let canvasTainted = false;
              if (complete && naturalWidth > 0 && naturalHeight > 0) {
                try {
                  const canvas = document.createElement('canvas');
                  canvas.width = fpSize;
                  canvas.height = fpSize;
                  const c2d = canvas.getContext('2d', { willReadFrequently: true });
                  if (c2d) {
                    c2d.clearRect(0, 0, fpSize, fpSize);
                    c2d.drawImage(el, 0, 0, fpSize, fpSize);
                    const px = c2d.getImageData(0, 0, fpSize, fpSize).data;
                    let bin = '';
                    for (let i = 0; i < px.length; i += 1) bin += String.fromCharCode(px[i]);
                    rgbaBase64 = btoa(bin);
                  }
                } catch (err) {
                  if (err && (err.name === 'SecurityError' || /tainted|cross-origin/i.test(String(err.message)))) {
                    canvasTainted = true;
                  }
                }
              }
              imgs.push({
                index: imgs.length,
                selector: sel,
                oxyNodeId: oxyInfo ? oxyInfo.nodeId : null,
                id: el.id || '',
                alt: el.getAttribute('alt') || '',
                title: el.getAttribute('title') || '',
                ariaLabel: el.getAttribute('aria-label') || '',
                rawSrc: el.getAttribute('src') || '',
                resolvedSrc: el.currentSrc || el.src || '',
                linkHref,
                complete,
                naturalWidth,
                naturalHeight,
                shown,
                rect: [Math.round(rect.width), Math.round(rect.height)],
                rgbaBase64,
                canvasTainted,
              });
            }

            if (isOxySvg || tag === 'svg') continue;
            walk(el, hiddenAnc || cs.display === 'none', elIdx);
          }
        };

        walk(root, false, -1);

        return {
          empty: elements.length === 0 && !normText(root.textContent),
          pageHeight,
          clientWidth,
          scrollWidth,
          overflowPx: Math.max(0, scrollWidth - clientWidth),
          overflowCulprits,
          elements,
          links,
          imgs,
          mediaBoundaries,
        };
      },
      {
        liveSide: Boolean(isLive),
        rSel: rootSelector,
        hideSels: effectiveHide,
        fpSize: FINGERPRINT_SIZE,
        extractMedia: Boolean(options.extractMediaBoundaries),
      }
    );

    if (data.empty) {
      return { loadError: 'Page rendered empty content root (0 elements and no visible text).' };
    }

    // Hash image fingerprints in Node
    const imgs = (data.imgs || []).map((img) => {
      let pixelHash = null;
      if (img.rgbaBase64) {
        const buf = Buffer.from(img.rgbaBase64, 'base64');
        pixelHash = crypto.createHash('sha256').update(buf).digest('hex');
      }
      return {
        ...img,
        rgbaBase64: undefined,
        pixelHash,
        isOxygenPlaceholder: isOxygenPlaceholderSrc(img.rawSrc) || isOxygenPlaceholderSrc(img.resolvedSrc),
      };
    });

    const capped = data.pageHeight > MAX_SCREENSHOT_HEIGHT;
    const screenshotOpts = capped
      ? { fullPage: true, clip: { x: 0, y: 0, width, height: MAX_SCREENSHOT_HEIGHT }, type: 'png' }
      : { fullPage: true, type: 'png' };
    const pngBuffer = await page.screenshot(screenshotOpts);

    return {
      ...data,
      imgs,
      pngBuffer,
      capped,
    };
  } finally {
    await ctx.close();
  }
}

// ---- Element, Text, Link, and Image Comparators ----

function tagsCompatible(refEl, liveEl) {
  if (refEl.tag === liveEl.tag) return true;
  if (refEl.tag === 'button' && (liveEl.rawTag === 'a' || liveEl.rawTag === 'div' || liveEl.isTextLink)) return true;
  if (refEl.tag === 'svg' && liveEl.isOxySvg) return true;
  if (refEl.tag === 'main' && liveEl.rawTag === 'div') return true;
  return false;
}

function alignByScore(refList, liveList, scoreFn) {
  const m = refList.length;
  const n = liveList.length;
  if (m === 0 || n === 0) return { pairs: [], unmatchedRef: refList.slice(), unmatchedLive: liveList.slice() };

  // Keep memory bounded for huge pages
  if ((m + 1) * (n + 1) > 4_000_000) {
    const pairs = [];
    const len = Math.min(m, n);
    for (let i = 0; i < len; i += 1) pairs.push([refList[i], liveList[i]]);
    return { pairs, unmatchedRef: refList.slice(len), unmatchedLive: liveList.slice(len) };
  }

  const cols = n + 1;
  const dp = new Float64Array((m + 1) * cols);
  for (let i = m - 1; i >= 0; i -= 1) {
    const row = i * cols;
    const nextRow = (i + 1) * cols;
    for (let j = n - 1; j >= 0; j -= 1) {
      const s = scoreFn(refList[i], liveList[j]);
      let best = Math.max(dp[nextRow + j], dp[row + j + 1]);
      if (s > 0) best = Math.max(best, dp[nextRow + j + 1] + s);
      dp[row + j] = best;
    }
  }

  const pairs = [];
  const unmatchedRef = [];
  const unmatchedLive = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    const s = scoreFn(refList[i], liveList[j]);
    if (s > 0 && Math.abs(dp[i * cols + j] - (dp[(i + 1) * cols + j + 1] + s)) < 1e-6) {
      pairs.push([refList[i], liveList[j]]);
      i += 1;
      j += 1;
    } else if (dp[(i + 1) * cols + j] >= dp[i * cols + j + 1]) {
      unmatchedRef.push(refList[i++]);
    } else {
      unmatchedLive.push(liveList[j++]);
    }
  }
  while (i < m) unmatchedRef.push(refList[i++]);
  while (j < n) unmatchedLive.push(liveList[j++]);
  return { pairs, unmatchedRef, unmatchedLive };
}

function tokenOverlap(a, b) {
  const sa = new Set(String(a || '').toLowerCase().split(/\W+/).filter(Boolean));
  const sb = new Set(String(b || '').toLowerCase().split(/\W+/).filter(Boolean));
  if (sa.size === 0 || sb.size === 0) return 0;
  let common = 0;
  for (const t of sa) if (sb.has(t)) common += 1;
  return common / Math.max(sa.size, sb.size);
}

function compareImages(refImgs, liveImgs, width, addFinding) {
  const sameUrl = (a, b) => {
    const ra = String(a.rawSrc || '').trim();
    const rb = String(b.rawSrc || '').trim();
    if (ra && rb && ra === rb) return true;
    const sa = String(a.resolvedSrc || '').trim();
    const sb = String(b.resolvedSrc || '').trim();
    return Boolean(sa && sb && sa === sb);
  };

  let pairs;
  let unmatchedRef = [];
  let unmatchedLive = [];
  if (refImgs.length === liveImgs.length) {
    pairs = refImgs.map((r, idx) => [r, liveImgs[idx]]);
  } else {
    const aligned = alignByScore(refImgs, liveImgs, (r, l) => {
      if (r.id && l.id && r.id === l.id) return 20;
      if (r.pixelHash && l.pixelHash && r.pixelHash === l.pixelHash) return 15;
      if (r.alt && l.alt && r.alt === l.alt) return 10;
      if (sameUrl(r, l)) return 10;
      return 0;
    });
    pairs = aligned.pairs;
    unmatchedRef = aligned.unmatchedRef;
    unmatchedLive = aligned.unmatchedLive;
  }

  for (const rImg of unmatchedRef) {
    addFinding({
      severity: 'blocker',
      kind: 'missing_image',
      width,
      selector: rImg.selector,
      live_selector: null,
      oxygen_node_id: null,
      property: 'img',
      ref: truncate(rImg.alt || rImg.rawSrc || '<img>', 60),
      live: '(missing)',
      message: `Reference image ${rImg.selector} is missing from live page.`,
    });
  }

  for (const lImg of unmatchedLive) {
    if (lImg.isOxygenPlaceholder) {
      addFinding({
        severity: 'blocker',
        kind: 'oxygen_placeholder',
        width,
        selector: lImg.selector,
        live_selector: lImg.selector,
        oxygen_node_id: lImg.oxyNodeId,
        property: 'img',
        ref: '(none)',
        live: 'oxygen_placeholder',
        message: `Live image ${lImg.selector} is Oxygen's grey placeholder SVG (${OXYGEN_PLACEHOLDER_MARKER}).`,
      });
    } else if (lImg.shown) {
      addFinding({
        severity: 'blocker',
        kind: 'extra_image',
        width,
        selector: lImg.selector,
        live_selector: lImg.selector,
        oxygen_node_id: lImg.oxyNodeId,
        property: 'img',
        ref: '(none)',
        live: truncate(lImg.alt || lImg.rawSrc || '<img>', 60),
        message: `Unexpected extra visible image found on live page at ${lImg.selector}.`,
      });
    }
  }

  for (const [rImg, lImg] of pairs) {
    if (!rImg.linkHref && lImg.linkHref) {
      addFinding({
        severity: 'blocker',
        kind: 'extra_link',
        width,
        selector: rImg.selector,
        live_selector: lImg.selector,
        oxygen_node_id: lImg.oxyNodeId,
        property: 'img.link',
        ref: '(unlinked)',
        live: truncate(lImg.linkHref, 60),
        message: `Image ${rImg.selector} is newly wrapped in a link (${truncate(lImg.linkHref, 50)}) on live page.`,
      });
    }

    if (lImg.isOxygenPlaceholder && !rImg.isOxygenPlaceholder) {
      addFinding({
        severity: 'blocker',
        kind: 'oxygen_placeholder',
        width,
        selector: rImg.selector,
        live_selector: lImg.selector,
        oxygen_node_id: lImg.oxyNodeId,
        property: 'img',
        ref: truncate(rImg.alt || rImg.rawSrc, 50),
        live: 'oxygen_placeholder',
        message: `Image ${rImg.selector} replaced by Oxygen 540x540 placeholder SVG.`,
      });
      continue;
    }

    const rLoaded = rImg.complete && rImg.naturalWidth > 0 && rImg.naturalHeight > 0;
    const lLoaded = lImg.complete && lImg.naturalWidth > 0 && lImg.naturalHeight > 0;

    if (rLoaded && !lLoaded) {
      const relHint = isLocalRelativeAssetUrl(rImg.rawSrc, true)
        ? ' (relative asset path — host at an absolute URL or inline as a data URI)'
        : '';
      addFinding({
        severity: 'blocker',
        kind: 'image_not_loaded',
        width,
        selector: rImg.selector,
        live_selector: lImg.selector,
        oxygen_node_id: lImg.oxyNodeId,
        property: 'img',
        ref: `${rImg.naturalWidth}x${rImg.naturalHeight}`,
        live: `${lImg.naturalWidth}x${lImg.naturalHeight}`,
        message: `Image ${rImg.selector} failed to load on live page${relHint}.`,
      });
      continue;
    }

    if (rImg.shown !== lImg.shown) {
      addFinding({
        severity: 'blocker',
        kind: 'visibility_mismatch',
        width,
        selector: rImg.selector,
        live_selector: lImg.selector,
        oxygen_node_id: lImg.oxyNodeId,
        property: 'img.visibility',
        ref: rImg.shown ? `visible (${rImg.rect[0]}x${rImg.rect[1]})` : 'hidden',
        live: lImg.shown ? `visible (${lImg.rect[0]}x${lImg.rect[1]})` : 'hidden',
        message: `Image ${rImg.selector} is ${rImg.shown ? 'visible' : 'hidden'} in reference but ${lImg.shown ? 'visible' : 'hidden'} on live page.`,
      });
    }

    const rAlt = String(rImg.alt || '').trim();
    const lAlt = String(lImg.alt || '').trim();
    if (rAlt !== lAlt) {
      addFinding({
        severity: 'blocker',
        kind: 'alt_mismatch',
        width,
        selector: rImg.selector,
        live_selector: lImg.selector,
        oxygen_node_id: lImg.oxyNodeId,
        property: 'alt',
        ref: rAlt || '(empty)',
        live: lAlt || '(empty)',
        message: `Image ${rImg.selector} alt changed from "${truncate(rAlt, 40)}" to "${truncate(lAlt, 40)}".`,
      });
    }

    const rImgTitle = String(rImg.title || '').trim();
    const lImgTitle = String(lImg.title || '').trim();
    if (rImgTitle !== lImgTitle) {
      addFinding({
        severity: 'a11y',
        kind: 'a11y_attr_mismatch',
        width,
        selector: rImg.selector,
        live_selector: lImg.selector,
        oxygen_node_id: lImg.oxyNodeId,
        property: 'title',
        ref: rImgTitle || '(empty)',
        live: lImgTitle || '(empty)',
        message: `Image ${rImg.selector} title attribute changed from "${truncate(rImgTitle, 40)}" to "${truncate(lImgTitle, 40)}".`,
      });
    }

    const rImgAria = String(rImg.ariaLabel || '').trim();
    const lImgAria = String(lImg.ariaLabel || '').trim();
    if (rImgAria !== lImgAria) {
      addFinding({
        severity: 'a11y',
        kind: 'a11y_attr_mismatch',
        width,
        selector: rImg.selector,
        live_selector: lImg.selector,
        oxygen_node_id: lImg.oxyNodeId,
        property: 'aria-label',
        ref: rImgAria || '(empty)',
        live: lImgAria || '(empty)',
        message: `Image ${rImg.selector} aria-label changed from "${truncate(rImgAria, 40)}" to "${truncate(lImgAria, 40)}".`,
      });
    }

    if (rLoaded && lLoaded) {
      if (rImg.pixelHash && lImg.pixelHash) {
        if (rImg.pixelHash !== lImg.pixelHash) {
          addFinding({
            severity: 'blocker',
            kind: 'image_pixel_mismatch',
            width,
            selector: rImg.selector,
            live_selector: lImg.selector,
            oxygen_node_id: lImg.oxyNodeId,
            property: 'img',
            ref: `hash:${rImg.pixelHash.slice(0, 10)}`,
            live: `hash:${lImg.pixelHash.slice(0, 10)}`,
            message: `Image ${rImg.selector} decoded pixels differ from reference (swapped or altered image).`,
          });
        }
      } else if (!sameUrl(rImg, lImg)) {
        addFinding({
          severity: 'blocker',
          kind: 'image_src_mismatch',
          width,
          selector: rImg.selector,
          live_selector: lImg.selector,
          oxygen_node_id: lImg.oxyNodeId,
          property: 'src',
          ref: truncate(rImg.rawSrc, 50),
          live: truncate(lImg.rawSrc, 50),
          message: `Cross-origin image ${rImg.selector} src differs from reference.`,
        });
      }
    } else if (rImg.rawSrc && !lImg.rawSrc) {
      addFinding({
        severity: 'blocker',
        kind: 'image_src_missing',
        width,
        selector: rImg.selector,
        live_selector: lImg.selector,
        oxygen_node_id: lImg.oxyNodeId,
        property: 'src',
        ref: truncate(rImg.rawSrc, 50),
        live: '(empty)',
        message: `Image ${rImg.selector} lost its src attribute.`,
      });
    }
  }
}

function compareLinks(refLinks, liveLinks, width, addFinding, { refUrlHost = null } = {}) {
  const { pairs, unmatchedRef, unmatchedLive } = alignByScore(refLinks, liveLinks, (r, l) => {
    if (r.id && l.id && r.id === l.id) return 20;
    if (r.text && l.text && r.text === l.text) return r.href === l.href ? 16 : 12;
    const ov = tokenOverlap(r.text, l.text);
    if (ov >= 0.5) return 6 * ov;
    if (!r.text && !l.text) {
      if (r.href === l.href) return 8;
      if (r.imgAlt && l.imgAlt && r.imgAlt === l.imgAlt) return 8;
    }
    return 0;
  });

  const refHosts = new Set();
  if (refUrlHost) refHosts.add(refUrlHost.toLowerCase());
  for (const rL of refLinks) {
    const h = extractUrlHost(rL.href);
    if (h) refHosts.add(h);
  }

  for (const [rL, lL] of pairs) {
    const rHref = String(rL.href || '').trim();
    const lHref = String(lL.href || '').trim();
    if (rHref !== lHref) {
      const rHost = extractUrlHost(rHref);
      const lHost = extractUrlHost(lHref);
      const hostDiffers = rHost !== lHost && (rHost !== null || lHost !== null);
      addFinding({
        severity: 'blocker',
        kind: hostDiffers ? 'link_host_mismatch' : 'href_mismatch',
        width,
        selector: rL.selector,
        live_selector: lL.selector,
        oxygen_node_id: lL.oxyNodeId,
        property: hostDiffers ? 'href.host' : 'href',
        ref: truncate(rHref, 60),
        live: truncate(lHref, 60),
        message: hostDiffers
          ? `Link "${truncate(rL.text || rL.imgAlt, 30)}" host changed from "${rHost || '(relative)'}" to "${lHost || '(relative)'}" (${truncate(lHref, 40)}).`
          : `Link "${truncate(rL.text || rL.imgAlt, 30)}" href changed from "${truncate(rHref, 40)}" to "${truncate(lHref, 40)}".`,
      });
    } else if (rL.anchorValid && !lL.anchorValid) {
      addFinding({
        severity: 'blocker',
        kind: 'href_mismatch',
        width,
        selector: rL.selector,
        live_selector: lL.selector,
        oxygen_node_id: lL.oxyNodeId,
        property: 'href',
        ref: `${rHref} (target exists)`,
        live: `${lHref} (missing target id)`,
        message: `In-page anchor "${lHref}" has no matching target id on live page.`,
      });
    }
  }

  for (const rL of unmatchedRef) {
    if (!rL.shown) continue;
    addFinding({
      severity: 'blocker',
      kind: 'missing_link',
      width,
      selector: rL.selector,
      live_selector: null,
      oxygen_node_id: null,
      property: 'href',
      ref: truncate(`${rL.text} -> ${rL.href}`, 60),
      live: '(missing)',
      message: `Link "${truncate(rL.text, 30)}" (${truncate(rL.href, 40)}) missing on live page.`,
    });
  }

  // Flag unmatched live links that point to a host absent from the reference (ignoring href-less Oxygen button wrappers)
  for (const lL of unmatchedLive) {
    if (!lL.hasHref) continue;
    const lHost = extractUrlHost(lL.href);
    if (lHost && !refHosts.has(lHost)) {
      addFinding({
        severity: 'blocker',
        kind: 'link_host_mismatch',
        width,
        selector: lL.selector,
        live_selector: lL.selector,
        oxygen_node_id: lL.oxyNodeId,
        property: 'href.host',
        ref: refHosts.size > 0 ? [...refHosts].join(', ') : '(no external host)',
        live: `${lHost} (${truncate(lL.href, 48)})`,
        message: `Live link ${lL.selector} points to unexpected host "${lHost}" (${truncate(lL.href, 50)}).`,
      });
    }
  }
}

function compareTextAndStyles(refEls, liveEls, width, addFinding) {
  // Focus on text-bearing leaf elements, interactive controls, and CSS grid containers for crisp, high-signal diffs
  const isTextTarget = (e) =>
    Boolean(e.ownText) ||
    (Boolean(e.id) && e.id !== 'oxy-main') ||
    (e.styles && (e.styles.display === 'grid' || e.styles.display === 'inline-grid')) ||
    ['input', 'select', 'textarea', 'button', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'a', 'li', 'ul', 'ol', 'td', 'th', 'dt', 'dd', 'label'].includes(e.tag);

  const rTargets = refEls.filter(isTextTarget);
  const lTargets = liveEls.filter(isTextTarget);

  const { pairs, unmatchedRef, unmatchedLive } = alignByScore(rTargets, lTargets, (r, l) => {
    const compat = tagsCompatible(r, l);
    if (r.id && l.id) return r.id === l.id ? 25 : 0;
    if (r.ownText && l.ownText && r.ownText === l.ownText) return compat ? 16 : 8;
    if (r.fullText && l.fullText && r.fullText === l.fullText) return compat ? 12 : 5;
    if (compat) {
      const ov = tokenOverlap(r.ownText || r.fullText, l.ownText || l.fullText);
      if (ov >= 0.4) return 3 + 7 * ov;
      if (r.placeholder && l.placeholder && r.placeholder === l.placeholder) return 10;
    }
    return 0;
  });

  // Pair remaining unmatched same-tag elements by relative index so altered text (e.g. "$49" -> "$99") is caught as text_mismatch
  const usedLive = new Set();
  const stillUnmatchedRef = [];
  for (const rEl of unmatchedRef) {
    let matchedIdx = -1;
    for (let j = 0; j < unmatchedLive.length; j += 1) {
      if (usedLive.has(j)) continue;
      const lEl = unmatchedLive[j];
      if (!tagsCompatible(rEl, lEl)) continue;
      // Match same-tag element at nearby vertical position or matching selector
      const nearY = Math.abs(rEl.rect[1] - lEl.rect[1]) <= 120;
      if (nearY || (rEl.selector === lEl.selector)) {
        matchedIdx = j;
        break;
      }
    }
    if (matchedIdx !== -1) {
      usedLive.add(matchedIdx);
      pairs.push([rEl, unmatchedLive[matchedIdx]]);
    } else {
      stillUnmatchedRef.push(rEl);
    }
  }

  const stillUnmatchedLive = [];
  for (let j = 0; j < unmatchedLive.length; j += 1) {
    if (!usedLive.has(j)) stillUnmatchedLive.push(unmatchedLive[j]);
  }

  // Index live elements by idx and locate Oxygen synthetic <div class="oxy-text"> children
  const liveByIdx = new Map();
  const synthTextChildrenByParent = new Map();
  for (const el of liveEls) {
    liveByIdx.set(el.idx, el);
    if (el.isOxyTextWrapper && el.parentIdx >= 0) {
      if (!synthTextChildrenByParent.has(el.parentIdx)) synthTextChildrenByParent.set(el.parentIdx, []);
      synthTextChildrenByParent.get(el.parentIdx).push(el);
    }
  }

  for (const rEl of stillUnmatchedRef) {
    if (!rEl.shown || !rEl.ownText) continue;
    addFinding({
      severity: 'blocker',
      kind: 'text_mismatch',
      width,
      selector: rEl.selector,
      live_selector: null,
      oxygen_node_id: null,
      property: 'textContent',
      ref: rEl.ownText,
      live: '(missing)',
      message: `Visible text "${truncate(rEl.ownText, 40)}" missing on live page.`,
    });
  }

  // Track which synthetic live oxy-text children are accounted for by a matched parent
  // (e.g. Oxygen converting <li>Item</li> -> <li class="oxy-container"><div class="oxy-text">Item</div></li>)
  const consumedLiveIndices = new Set();
  const remainingRefOwnTextByLiveIdx = new Map();
  for (const [rEl, lEl] of pairs) {
    if (rEl.ownText && !lEl.ownText) {
      remainingRefOwnTextByLiveIdx.set(lEl.idx, rEl.ownText);
    }
  }

  const pxVal = (v) => {
    const m = String(v || '').match(/^(-?[\d.]+)px$/);
    return m ? parseFloat(m[1]) : null;
  };

  for (const [rEl, lEl] of pairs) {
    const synthChildren = !lEl.ownText ? synthTextChildrenByParent.get(lEl.idx) || [] : [];
    const effectiveLiveText = lEl.ownText || synthChildren.map((c) => c.ownText).filter(Boolean).join(' ').trim();
    const lTextStyleEl = !lEl.ownText && synthChildren.length === 1 ? synthChildren[0] : lEl;

    if (rEl.ownText && !lEl.ownText && synthChildren.length > 0) {
      for (const ch of synthChildren) consumedLiveIndices.add(ch.idx);
    }

    if (rEl.ownText && effectiveLiveText && rEl.ownText !== effectiveLiveText) {
      const [refSnip, liveSnip] = diffSnippetPair(rEl.ownText, effectiveLiveText, 44, 48);
      addFinding({
        severity: 'blocker',
        kind: 'text_mismatch',
        width,
        selector: rEl.selector,
        live_selector: lEl.selector,
        oxygen_node_id: lEl.oxyNodeId,
        property: 'textContent',
        ref: rEl.ownText,
        live: effectiveLiveText,
        message: `Text at ${rEl.selector} changed from "${refSnip}" to "${liveSnip}".`,
      });
    }

    // Non-blocker a11y checks (title, aria-label) on non-img matched elements
    if (rEl.tag !== 'img') {
      const rTitle = String(rEl.title || '').trim();
      const lTitle = String(lEl.title || '').trim();
      if (rTitle !== lTitle) {
        addFinding({
          severity: 'a11y',
          kind: 'a11y_attr_mismatch',
          width,
          selector: rEl.selector,
          live_selector: lEl.selector,
          oxygen_node_id: lEl.oxyNodeId,
          property: 'title',
          ref: rTitle || '(empty)',
          live: lTitle || '(empty)',
          message: `Title attribute at ${rEl.selector} changed from "${truncate(rTitle, 40)}" to "${truncate(lTitle, 40)}".`,
        });
      }
      const rAria = String(rEl.ariaLabel || '').trim();
      const lAria = String(lEl.ariaLabel || '').trim();
      if (rAria !== lAria) {
        addFinding({
          severity: 'a11y',
          kind: 'a11y_attr_mismatch',
          width,
          selector: rEl.selector,
          live_selector: lEl.selector,
          oxygen_node_id: lEl.oxyNodeId,
          property: 'aria-label',
          ref: rAria || '(empty)',
          live: lAria || '(empty)',
          message: `aria-label at ${rEl.selector} changed from "${truncate(rAria, 40)}" to "${truncate(lAria, 40)}".`,
        });
      }
    }

    if (rEl.shown !== lEl.shown) {
      addFinding({
        severity: 'blocker',
        kind: 'visibility_mismatch',
        width,
        selector: rEl.selector,
        live_selector: lEl.selector,
        oxygen_node_id: lEl.oxyNodeId,
        property: 'display',
        ref: rEl.shown ? rEl.styles.display : 'hidden',
        live: lEl.shown ? lEl.styles.display : 'hidden',
        message: `Element ${rEl.selector} is ${rEl.shown ? 'visible' : 'hidden'} in reference but ${lEl.shown ? 'visible' : 'hidden'} on live page.`,
      });
      continue;
    }

    if (!rEl.shown) continue;

    // Color & background-color
    if (rEl.ownText && !colorsEqual(rEl.styles.color, lTextStyleEl.styles.color)) {
      addFinding({
        severity: 'visual',
        kind: 'style_mismatch',
        width,
        selector: rEl.selector,
        live_selector: lEl.selector,
        oxygen_node_id: lEl.oxyNodeId,
        property: 'color',
        ref: rEl.styles.color,
        live: lTextStyleEl.styles.color,
        message: `Text color at ${rEl.selector} differs (${rEl.styles.color} vs ${lTextStyleEl.styles.color}).`,
      });
    }

    if (!colorsEqual(rEl.styles['background-color'], lEl.styles['background-color'])) {
      addFinding({
        severity: 'visual',
        kind: 'style_mismatch',
        width,
        selector: rEl.selector,
        live_selector: lEl.selector,
        oxygen_node_id: lEl.oxyNodeId,
        property: 'background-color',
        ref: rEl.styles['background-color'],
        live: lEl.styles['background-color'],
        message: `Background color at ${rEl.selector} differs (${rEl.styles['background-color']} vs ${lEl.styles['background-color']}).`,
      });
    }

    // Typography on text-bearing elements
    if (rEl.ownText) {
      const rFs = pxVal(rEl.styles['font-size']);
      const lFs = pxVal(lTextStyleEl.styles['font-size']);
      if (rFs !== null && lFs !== null && Math.abs(rFs - lFs) > 1.5) {
        addFinding({
          severity: 'visual',
          kind: 'style_mismatch',
          width,
          selector: rEl.selector,
          live_selector: lEl.selector,
          oxygen_node_id: lEl.oxyNodeId,
          property: 'font-size',
          ref: rEl.styles['font-size'],
          live: lTextStyleEl.styles['font-size'],
          message: `Font size at ${rEl.selector} differs (${rEl.styles['font-size']} vs ${lTextStyleEl.styles['font-size']}).`,
        });
      }

      const rFw = parseInt(rEl.styles['font-weight'], 10);
      const lFw = parseInt(lTextStyleEl.styles['font-weight'], 10);
      if (Number.isFinite(rFw) && Number.isFinite(lFw) && Math.abs(rFw - lFw) >= 100) {
        addFinding({
          severity: 'visual',
          kind: 'style_mismatch',
          width,
          selector: rEl.selector,
          live_selector: lEl.selector,
          oxygen_node_id: lEl.oxyNodeId,
          property: 'font-weight',
          ref: rEl.styles['font-weight'],
          live: lTextStyleEl.styles['font-weight'],
          message: `Font weight at ${rEl.selector} differs (${rEl.styles['font-weight']} vs ${lTextStyleEl.styles['font-weight']}).`,
        });
      }

      const rFont = rEl.effectiveFont || { name: firstFontFamily(rEl.styles['font-family']), isWebFont: false, metrics: null };
      const lFont =
        lTextStyleEl.effectiveFont ||
        lEl.effectiveFont ||
        { name: firstFontFamily(lTextStyleEl.styles['font-family']), isWebFont: false, metrics: null };
      const sameWeightAndStyle =
        (!Number.isFinite(rFw) || !Number.isFinite(lFw) || Math.abs(rFw - lFw) < 100) &&
        rEl.styles['font-style'] === lTextStyleEl.styles['font-style'];
      if (rFont.name && lFont.name && !fontsEffectivelyMatch(rFont, lFont, sameWeightAndStyle)) {
        addFinding({
          severity: 'visual',
          kind: 'style_mismatch',
          width,
          selector: rEl.selector,
          live_selector: lEl.selector,
          oxygen_node_id: lEl.oxyNodeId,
          property: 'font-family',
          ref: rFont.name,
          live: lFont.name,
          message: `Font family at ${rEl.selector} differs (${rFont.name} vs ${lFont.name}).`,
        });
      }

      if (rEl.styles['text-align'] !== lTextStyleEl.styles['text-align']) {
        const normAlign = (a) => (a === 'start' ? 'left' : a === 'end' ? 'right' : a);
        if (normAlign(rEl.styles['text-align']) !== normAlign(lTextStyleEl.styles['text-align'])) {
          addFinding({
            severity: 'visual',
            kind: 'style_mismatch',
            width,
            selector: rEl.selector,
            live_selector: lEl.selector,
            oxygen_node_id: lEl.oxyNodeId,
            property: 'text-align',
            ref: rEl.styles['text-align'],
            live: lTextStyleEl.styles['text-align'],
            message: `Text alignment at ${rEl.selector} differs (${rEl.styles['text-align']} vs ${lTextStyleEl.styles['text-align']}).`,
          });
        }
      }

      if (rEl.styles['text-transform'] !== lTextStyleEl.styles['text-transform']) {
        addFinding({
          severity: 'visual',
          kind: 'style_mismatch',
          width,
          selector: rEl.selector,
          live_selector: lEl.selector,
          oxygen_node_id: lEl.oxyNodeId,
          property: 'text-transform',
          ref: rEl.styles['text-transform'],
          live: lTextStyleEl.styles['text-transform'],
          message: `Text transform at ${rEl.selector} differs (${rEl.styles['text-transform']} vs ${lTextStyleEl.styles['text-transform']}).`,
        });
      }
    }

    // Borders & radii
    for (const side of ['top', 'right', 'bottom', 'left']) {
      const rw = pxVal(rEl.styles[`border-${side}-width`]) || 0;
      const lw = pxVal(lEl.styles[`border-${side}-width`]) || 0;
      if (Math.abs(rw - lw) > 0.75) {
        addFinding({
          severity: 'visual',
          kind: 'style_mismatch',
          width,
          selector: rEl.selector,
          live_selector: lEl.selector,
          oxygen_node_id: lEl.oxyNodeId,
          property: `border-${side}-width`,
          ref: `${rw}px`,
          live: `${lw}px`,
          message: `Border ${side} width at ${rEl.selector} differs (${rw}px vs ${lw}px).`,
        });
      } else if (rw > 0 && lw > 0 && !colorsEqual(rEl.styles[`border-${side}-color`], lEl.styles[`border-${side}-color`])) {
        addFinding({
          severity: 'visual',
          kind: 'style_mismatch',
          width,
          selector: rEl.selector,
          live_selector: lEl.selector,
          oxygen_node_id: lEl.oxyNodeId,
          property: `border-${side}-color`,
          ref: rEl.styles[`border-${side}-color`],
          live: lEl.styles[`border-${side}-color`],
          message: `Border ${side} color at ${rEl.selector} differs.`,
        });
      }
    }

    // Padding (flag significant spacing shifts > 4px)
    for (const side of ['top', 'right', 'bottom', 'left']) {
      const rp = pxVal(rEl.styles[`padding-${side}`]);
      const lp = pxVal(lEl.styles[`padding-${side}`]);
      if (rp !== null && lp !== null && Math.abs(rp - lp) > 4) {
        addFinding({
          severity: 'visual',
          kind: 'style_mismatch',
          width,
          selector: rEl.selector,
          live_selector: lEl.selector,
          oxygen_node_id: lEl.oxyNodeId,
          property: `padding-${side}`,
          ref: `${rp}px`,
          live: `${lp}px`,
          message: `Padding-${side} at ${rEl.selector} differs (${rp}px vs ${lp}px).`,
        });
      }
    }

    // Grid columns count
    if (rEl.styles.display === 'grid' && lEl.styles.display === 'grid') {
      const rc = normalizeTrackCount(rEl.styles['grid-template-columns']);
      const lc = normalizeTrackCount(lEl.styles['grid-template-columns']);
      if (rc !== lc) {
        addFinding({
          severity: 'visual',
          kind: 'style_mismatch',
          width,
          selector: rEl.selector,
          live_selector: lEl.selector,
          oxygen_node_id: lEl.oxyNodeId,
          property: 'grid-template-columns',
          ref: `${rc} cols`,
          live: `${lc} cols`,
          message: `Grid column count at ${rEl.selector} differs (${rc} vs ${lc}).`,
        });
      }
    }
  }

  // Flag extra visible text injected on the live page (while ignoring Oxygen's synthetic text wrappers
  // already accounted for by a matched ancestor's reference ownText).
  for (const lEl of stillUnmatchedLive) {
    if (!lEl.shown || !lEl.ownText) continue;
    if (consumedLiveIndices.has(lEl.idx)) continue;

    let coveredByAncestor = false;
    let ancIdx = lEl.parentIdx;
    while (ancIdx >= 0) {
      if (remainingRefOwnTextByLiveIdx.has(ancIdx)) {
        const rem = remainingRefOwnTextByLiveIdx.get(ancIdx);
        const pos = rem.indexOf(lEl.ownText);
        if (pos !== -1) {
          remainingRefOwnTextByLiveIdx.set(ancIdx, (rem.slice(0, pos) + ' ' + rem.slice(pos + lEl.ownText.length)).trim());
          coveredByAncestor = true;
          break;
        }
      }
      const anc = liveByIdx.get(ancIdx);
      ancIdx = anc ? anc.parentIdx : -1;
    }
    if (coveredByAncestor) continue;

    addFinding({
      severity: 'blocker',
      kind: 'extra_text',
      width,
      selector: lEl.selector,
      live_selector: lEl.selector,
      oxygen_node_id: lEl.oxyNodeId,
      property: 'textContent',
      ref: '(none)',
      live: lEl.ownText,
      message: `Unexpected extra visible text "${truncate(lEl.ownText, 48)}" found on live page at ${lEl.selector}.`,
    });
  }
}

function aggregateFindings(rawFindings) {
  const map = new Map();
  for (const f of rawFindings) {
    const keyParts = [f.severity, f.kind, f.selector, f.property, f.ref, f.live];
    if (f.kind === 'pixel_mismatch') keyParts.push(String(f.width));
    const key = keyParts.join('|');
    if (!map.has(key)) {
      map.set(key, {
        severity: f.severity,
        kind: f.kind,
        widths: [f.width],
        selector: f.selector,
        live_selector: f.live_selector || null,
        oxygen_node_id: f.oxygen_node_id ?? null,
        property: f.property,
        ref: f.ref,
        live: f.live,
        ...(f.diff_path ? { diff_path: f.diff_path } : {}),
        ...(f.top_diff_band_px ? { top_diff_band_px: f.top_diff_band_px } : {}),
        message: f.message,
      });
    } else {
      const existing = map.get(key);
      if (!existing.widths.includes(f.width)) existing.widths.push(f.width);
      if (existing.oxygen_node_id === null && f.oxygen_node_id !== null) existing.oxygen_node_id = f.oxygen_node_id;
    }
  }
  const list = [...map.values()];
  const severityRank = { blocker: 0, visual: 1, warn: 2, a11y: 3, info: 4 };
  list.sort((a, b) => (severityRank[a.severity] ?? 9) - (severityRank[b.severity] ?? 9) || b.widths.length - a.widths.length);
  return list;
}

function loadConvertReportRemaps(reportPath) {
  if (!reportPath) return [];
  const resolved = path.resolve(reportPath);
  if (!fs.existsSync(resolved)) {
    throw new Error(`Convert report path not found: ${resolved}`);
  }
  const file = fs.statSync(resolved).isDirectory() ? path.join(resolved, 'report.json') : resolved;
  if (!fs.existsSync(file)) {
    throw new Error(`Convert report.json not found at: ${file}`);
  }
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  return Array.isArray(data && data.breakpoint_remaps) ? data.breakpoint_remaps : [];
}

function buildCompactVerdict(fullReport, maxBytes = COMPACT_BYTE_LIMIT) {
  const gateEntries = [];
  let shiftTotal = 0;
  let shiftChanged = 0;
  let shiftClean = 0;

  for (const [k, v] of Object.entries(fullReport.widths || {})) {
    if (!v || typeof v !== 'object') continue;
    if (v.breakpoint_shift) {
      shiftTotal += 1;
      if (v.pass) shiftClean += 1;
      else shiftChanged += 1;
      continue;
    }
    gateEntries.push([
      k,
      {
        pass: v.pass,
        px_pct: v.px_pct,
        ht_pct: v.ht_pct,
        ht_px: v.ht_px,
        overflow: v.overflow,
      },
    ]);
  }

  // Sort gate widths prioritizing failing widths so they are never dropped if many widths were requested
  gateEntries.sort((a, b) => Number(a[1].pass) - Number(b[1].pass) || Number(b[0]) - Number(a[0]));

  const base = {
    verdict: fullReport.verdict,
    ...(fullReport.reason ? { reason: fullReport.reason } : {}),
    summary: fullReport.summary,
    widths: {},
    ...(shiftTotal > 0 ? { probed_breakpoints: { total: shiftTotal, shifted: shiftChanged, clean: shiftClean } } : {}),
    findings: [],
    truncated_findings: 0,
  };

  // Budget widths table to <= 45% of maxBytes when there are findings, so many extra widths never crowd out findings.
  const all = fullReport.findings || [];
  const widthBudget = all.length > 0 ? Math.floor(maxBytes * 0.45) : maxBytes - 40;
  let includedWidths = 0;
  for (const [k, entry] of gateEntries) {
    const candidateWidths = { ...base.widths, [k]: entry };
    const candidate = {
      ...base,
      widths: candidateWidths,
      ...(gateEntries.length - (includedWidths + 1) > 0
        ? { truncated_widths: gateEntries.length - (includedWidths + 1) }
        : {}),
    };
    if (includedWidths === 0 || Buffer.byteLength(JSON.stringify(candidate), 'utf8') <= widthBudget) {
      base.widths[k] = entry;
      includedWidths += 1;
    }
  }
  const truncatedWidths = gateEntries.length - includedWidths;
  if (truncatedWidths > 0) base.truncated_widths = truncatedWidths;

  for (let i = 0; i < all.length; i += 1) {
    const f = all[i];
    const [refSnip, liveSnip] = diffSnippetPair(f.ref, f.live, 44, 52);
    const slim = {
      sev: f.severity,
      kind: f.kind,
      w: f.widths,
      sel: truncate(f.selector, 48),
      ...(f.oxygen_node_id !== null && f.oxygen_node_id !== undefined ? { node_id: f.oxygen_node_id } : {}),
      prop: f.property,
      ref: refSnip,
      live: liveSnip,
    };
    const candidate = {
      ...base,
      findings: [...base.findings, slim],
      truncated_findings: all.length - (base.findings.length + 1),
    };
    if (Buffer.byteLength(JSON.stringify(candidate), 'utf8') <= maxBytes) {
      base.findings.push(slim);
      base.truncated_findings = all.length - base.findings.length;
    } else {
      base.truncated_findings = all.length - base.findings.length;
      break;
    }
  }
  return base;
}

function formatFirstFailure(finding) {
  if (!finding) return null;
  if (finding.kind === 'pixel_mismatch') {
    const w = Array.isArray(finding.widths) && finding.widths.length ? finding.widths[0] : null;
    const wPart = w !== null ? ` @ ${w}px` : '';
    const bandPart = Array.isArray(finding.top_diff_band_px)
      ? `, top diff y=${finding.top_diff_band_px[0]}-${finding.top_diff_band_px[1]}px`
      : '';
    const diffPart = finding.diff_path
      ? `, diff: ${finding.diff_path}`
      : w !== null
        ? `, diff: diff-${w}.png (pass --out <dir> to save)`
        : '';
    return `pixel_mismatch${wPart}: ${finding.property} (${finding.ref} vs ${finding.live}${bandPart}${diffPart})`;
  }
  const [refSnip, liveSnip] = diffSnippetPair(finding.ref, finding.live, 32, 32);
  const loc = finding.selector && finding.selector !== 'page' ? ` at ${truncate(finding.selector, 36)}` : '';
  return `${finding.kind}: ${finding.property}${loc} (${refSnip} vs ${liveSnip})`;
}

async function verifyPages(opts) {
  if (!opts.reference || !opts.live) {
    throw new Error('Usage: verify.cjs <reference.html|url> <live-url|file>');
  }
  const verifiedWidths = [];
  for (const w of [...(opts.widths || DEFAULT_WIDTHS), ...(opts.extraWidths || [])]) {
    if (Number.isFinite(w) && w > 0 && !verifiedWidths.includes(w)) verifiedWidths.push(w);
  }
  const remaps = opts.reportPath ? loadConvertReportRemaps(opts.reportPath) : [];

  const emptySummary = (passed = 0, maxPx = 0, maxHt = 0) => ({
    gate_widths_passed: passed,
    gate_widths_total: verifiedWidths.length,
    max_pixel_mismatch_pct: maxPx,
    max_height_diff_pct: maxHt,
    blockers: 0,
    style_findings: 0,
    warnings: 0,
    info: 0,
    a11y: 0,
    findings_count: 0,
  });

  const refIsUrl = isUrl(opts.reference);
  const liveIsUrl = isUrl(opts.live);
  if (!refIsUrl && !fs.existsSync(path.resolve(opts.reference))) {
    return {
      verdict: 'inconclusive',
      reason: `Reference file not found: ${path.resolve(opts.reference)}`,
      summary: emptySummary(),
      widths: {},
      findings: [],
    };
  }
  if (!liveIsUrl && !fs.existsSync(path.resolve(opts.live))) {
    return {
      verdict: 'inconclusive',
      reason: `Live file not found: ${path.resolve(opts.live)}`,
      summary: emptySummary(),
      widths: {},
      findings: [],
    };
  }

  const pw = loadPlaywright();
  const executablePath = resolveChromiumPath(pw);
  const browser = await pw.chromium.launch({
    ...(executablePath ? { executablePath } : {}),
    headless: true,
    args: ['--no-sandbox'],
  });

  if (opts.outDir) fs.mkdirSync(opts.outDir, { recursive: true });

  const widthsReport = {};
  const rawFindings = [];
  const addFinding = (f) => rawFindings.push(f);
  let maxPxPct = 0;
  let maxHtPct = 0;
  let passedWidths = 0;
  let loadFailure = null;
  let refMediaBoundaries = [];

  const capturePair = async (width, extractMediaBoundaries = false) => {
    const [refSnap, liveSnap] = await Promise.all([
      captureSideAtWidth(browser, opts.reference, width, {
        isLive: false,
        isTargetUrl: refIsUrl,
        rootSelector: null,
        hideSelectors: [],
        offline: opts.offline,
        insecure: opts.insecure,
        extractMediaBoundaries,
      }),
      captureSideAtWidth(browser, opts.live, width, {
        isLive: true,
        isTargetUrl: liveIsUrl,
        rootSelector: opts.rootSelector,
        hideSelectors: opts.hideSelectors,
        offline: opts.offline,
        insecure: opts.insecure,
        extractMediaBoundaries: false,
      }),
    ]);
    return { refSnap, liveSnap };
  };

  const evaluatePairMetrics = (width, refSnap, liveSnap, savePngs = true) => {
    const srcPng = decodePng(refSnap.pngBuffer);
    const cmpPng = decodePng(liveSnap.pngBuffer);
    const diff = diffImages(srcPng, cmpPng, CHANNEL_TOLERANCE, Boolean(savePngs && opts.outDir));
    const pxPct = Number((diff.mismatchRatio * 100).toFixed(3));
    const htDiffPx = liveSnap.pageHeight - refSnap.pageHeight;
    const htPct =
      refSnap.pageHeight > 0
        ? Number(((Math.abs(htDiffPx) / refSnap.pageHeight) * 100).toFixed(3))
        : liveSnap.pageHeight === 0
          ? 0
          : 100;

    let diffPath = null;
    if (savePngs && opts.outDir) {
      fs.writeFileSync(path.join(opts.outDir, `ref-${width}.png`), refSnap.pngBuffer);
      fs.writeFileSync(path.join(opts.outDir, `live-${width}.png`), liveSnap.pngBuffer);
      if (diff.diffRgba) {
        diffPath = path.join(opts.outDir, `diff-${width}.png`);
        fs.writeFileSync(diffPath, encodePng(diff.width, diff.height, diff.diffRgba));
      }
    }

    const overflowIntroduced = liveSnap.overflowPx > 1 && liveSnap.overflowPx > refSnap.overflowPx + 2;
    const widthPxPass = pxPct <= opts.pixelThresholdPct;
    const widthHtPass = htPct <= opts.heightThresholdPct;
    return {
      pxPct,
      htDiffPx,
      htPct,
      overflowIntroduced,
      widthPxPass,
      widthHtPass,
      diffPath,
      topDiffBand: diff.topDiffBand,
    };
  };

  const refUrlHost = refIsUrl ? extractUrlHost(opts.reference) : null;

  try {
    // 1. Verify all gate widths (extract reference CSS @media boundaries on the first capture)
    for (let wi = 0; wi < verifiedWidths.length; wi += 1) {
      const width = verifiedWidths[wi];
      const { refSnap, liveSnap } = await capturePair(width, wi === 0);

      if (refSnap.loadError || liveSnap.loadError) {
        loadFailure = refSnap.loadError
          ? `Reference error @ ${width}px: ${refSnap.loadError}`
          : `Live page error @ ${width}px: ${liveSnap.loadError}`;
        break;
      }

      if (wi === 0 && Array.isArray(refSnap.mediaBoundaries)) {
        refMediaBoundaries = refSnap.mediaBoundaries;
      }

      const { pxPct, htDiffPx, htPct, overflowIntroduced, widthPxPass, widthHtPass, diffPath, topDiffBand } = evaluatePairMetrics(
        width,
        refSnap,
        liveSnap,
        true
      );

      if (pxPct > maxPxPct) maxPxPct = pxPct;
      if (htPct > maxHtPct) maxHtPct = htPct;

      if (overflowIntroduced) {
        const culprit = liveSnap.overflowCulprits[0] || null;
        addFinding({
          severity: 'blocker',
          kind: 'horizontal_overflow',
          width,
          selector: culprit ? culprit.selector : 'documentElement',
          live_selector: culprit ? culprit.selector : 'documentElement',
          oxygen_node_id: culprit ? culprit.oxygen_node_id : null,
          property: 'overflow-x',
          ref: `scrollW=${refSnap.scrollWidth}`,
          live: `scrollW=${liveSnap.scrollWidth} (+${liveSnap.overflowPx}px)`,
          message: `Horizontal overflow of +${liveSnap.overflowPx}px at ${width}px viewport.`,
        });
      }

      compareImages(refSnap.imgs, liveSnap.imgs, width, addFinding);
      compareLinks(refSnap.links, liveSnap.links, width, addFinding, { refUrlHost });
      compareTextAndStyles(refSnap.elements, liveSnap.elements, width, addFinding);

      if (!widthPxPass) {
        addFinding({
          severity: 'visual',
          kind: 'pixel_mismatch',
          width,
          selector: 'page',
          live_selector: 'page',
          oxygen_node_id: null,
          property: 'pixels',
          ref: `<=${opts.pixelThresholdPct}%`,
          live: `${pxPct}%`,
          diff_path: diffPath,
          top_diff_band_px: topDiffBand,
          message: `Pixel mismatch ${pxPct}% exceeds threshold ${opts.pixelThresholdPct}% at ${width}px${
            topDiffBand ? ` (top diff y=${topDiffBand[0]}-${topDiffBand[1]}px)` : ''
          }${diffPath ? ` (diff: ${diffPath})` : ''}.`,
        });
      }
      if (!widthHtPass) {
        addFinding({
          severity: 'visual',
          kind: 'height_mismatch',
          width,
          selector: 'page',
          live_selector: 'page',
          oxygen_node_id: null,
          property: 'height',
          ref: `${refSnap.pageHeight}px`,
          live: `${liveSnap.pageHeight}px (${htPct}%)`,
          message: `Page height diff ${htDiffPx > 0 ? '+' : ''}${htDiffPx}px (${htPct}%) exceeds ${opts.heightThresholdPct}% at ${width}px.`,
        });
      }

      const wPass = widthPxPass && widthHtPass && !overflowIntroduced;
      if (wPass) passedWidths += 1;
      widthsReport[String(width)] = {
        pass: wPass,
        px_pct: pxPct,
        ht_pct: htPct,
        ht_px: htDiffPx,
        overflow: overflowIntroduced,
      };
    }

    // 2. Probe breakpoint boundaries (convert report remaps + auto-discovered reference CSS @media boundaries)
    if (!loadFailure) {
      // Collect style/visibility issues that already failed across all gate widths so global
      // non-responsive bugs (or text mismatches) do not generate spurious breakpoint_shift warnings.
      const gateStyleCountByKey = new Map();
      const layoutDiffKey = (f) => `${f.kind}|${f.selector}|${f.property}|${f.ref}|${f.live}`;
      for (const f of rawFindings) {
        if (f.kind !== 'style_mismatch' && f.kind !== 'visibility_mismatch') continue;
        const k = layoutDiffKey(f);
        gateStyleCountByKey.set(k, (gateStyleCountByKey.get(k) || 0) + 1);
      }
      const globalGateLayoutKeys = new Set();
      if (verifiedWidths.length > 0) {
        for (const [k, cnt] of gateStyleCountByKey) {
          if (cnt >= verifiedWidths.length) globalGateLayoutKeys.add(k);
        }
      }
      const collectBreakpointLayoutDiffs = (rEls, lEls, w) => {
        const out = [];
        compareTextAndStyles(rEls, lEls, w, (f) => {
          if (f.kind !== 'style_mismatch' && f.kind !== 'visibility_mismatch') return;
          if (globalGateLayoutKeys.has(layoutDiffKey(f))) return;
          out.push(f);
        });
        return out;
      };

      const { probes: bpProbes, remapsAtGateWidth } = selectBreakpointProbes(
        remaps,
        refMediaBoundaries,
        verifiedWidths,
        MAX_AUTO_BREAKPOINT_PROBES
      );

      // Ensure remaps whose probe_width happened to land on a gate width still get an explicit entry
      for (const item of remapsAtGateWidth) {
        const wRec = widthsReport[String(item.width)];
        const clean = Boolean(wRec && wRec.pass);
        const sev = clean || item.isOnePx ? 'info' : 'warn';
        addFinding({
          severity: sev,
          kind: 'breakpoint_shift',
          width: item.width,
          selector: 'page',
          live_selector: 'page',
          oxygen_node_id: null,
          property: '@media',
          ref: item.remap.original_query,
          live: clean
            ? `${item.remap.oxygen_media_query} (probed, no difference; px:${wRec.px_pct}%, ht:${wRec.ht_pct}%)`
            : `${item.remap.oxygen_media_query} (px:${wRec.px_pct}%, ht:${wRec.ht_pct}%)`,
          message: clean
            ? `Remapped breakpoint probed at ${item.width}px with no difference (${item.remap.original_query} -> ${item.remap.oxygen_media_query}).`
            : `Breakpoint shift at ${item.width}px: ${item.remap.original_query} -> ${item.remap.oxygen_media_query}.`,
        });
      }

      for (const probe of bpProbes) {
        const width = probe.width;
        const { refSnap, liveSnap } = await capturePair(width, false);
        if (refSnap.loadError || liveSnap.loadError) {
          loadFailure = refSnap.loadError
            ? `Reference error @ ${width}px: ${refSnap.loadError}`
            : `Live page error @ ${width}px: ${liveSnap.loadError}`;
          break;
        }

        const { pxPct, htDiffPx, htPct, overflowIntroduced, widthPxPass, widthHtPass } = evaluatePairMetrics(
          width,
          refSnap,
          liveSnap,
          true
        );
        const shiftDiffs = collectBreakpointLayoutDiffs(refSnap.elements, liveSnap.elements, width);
        const shiftClean = widthPxPass && widthHtPass && !overflowIntroduced && shiftDiffs.length === 0;

        widthsReport[String(width)] = {
          pass: shiftClean,
          breakpoint_shift: true,
          source: probe.source,
          px_pct: pxPct,
          ht_pct: htPct,
          ht_px: htDiffPx,
          overflow: overflowIntroduced,
          ...(probe.remaps.length > 0
            ? {
                remap: {
                  original_query: probe.remaps[0].original_query,
                  oxygen_breakpoint: probe.remaps[0].oxygen_breakpoint,
                  oxygen_media_query: probe.remaps[0].oxygen_media_query,
                  diff_range_px: probe.remaps[0].diff_range_px,
                },
              }
            : probe.boundary
              ? { boundary: { query: probe.boundary.query, value: probe.boundary.value } }
              : {}),
        };

        if (probe.source === 'report') {
          for (const remap of probe.remaps) {
            const range = Array.isArray(remap.diff_range_px) ? remap.diff_range_px : null;
            const span = range && range[1] !== null && range[1] !== undefined
              ? Math.max(0, Number(range[1]) - Number(range[0]) + 1)
              : Infinity;
            const rangeStr =
              range && range[1] === null
                ? `>=${range[0]}px`
                : range
                  ? `${range[0]}-${range[1]}px`
                  : `${width}px`;
            if (shiftClean) {
              addFinding({
                severity: 'info',
                kind: 'breakpoint_shift',
                width,
                selector: 'page',
                live_selector: 'page',
                oxygen_node_id: null,
                property: '@media',
                ref: remap.original_query,
                live: `${remap.oxygen_media_query} (probed, no difference; px:${pxPct}%, ht:${htPct}%)`,
                message: `Remap probed at ${width}px (range ${rangeStr}): no layout difference (${remap.original_query} -> ${remap.oxygen_media_query}; px:${pxPct}%, ht:${htPct}%).`,
              });
            } else {
              const details = [`px:${pxPct}%`, `ht:${htPct}%`];
              if (overflowIntroduced) details.push(`overflow:+${liveSnap.overflowPx}px`);
              if (shiftDiffs.length > 0) details.push(`diffs:${shiftDiffs.length}`);
              const sev = span <= 1 ? 'info' : 'warn';
              addFinding({
                severity: sev,
                kind: 'breakpoint_shift',
                width,
                selector: 'page',
                live_selector: 'page',
                oxygen_node_id: null,
                property: '@media',
                ref: remap.original_query,
                live: `${remap.oxygen_media_query} (${details.join(', ')})`,
                message: `Breakpoint shift (${span <= 1 ? '<=1px' : `${span}px range`} ${rangeStr}) at ${width}px: reference ${remap.original_query} mapped to ${remap.oxygen_media_query} (${details.join(', ')}).`,
              });
            }
          }
        } else if (!shiftClean && probe.boundary) {
          // Reference CSS @media boundary differed without a convert report:
          // check 1px further in the same direction to distinguish <=1px boundary rounding (info) from larger shifts (warn).
          let isOnePxShift = false;
          const bVal = probe.boundary.value;
          const checkNeighbor = width <= bVal ? width - 1 : width + 1;
          if (checkNeighbor >= 320 && checkNeighbor <= 2560) {
            const neighbor = await capturePair(checkNeighbor, false);
            if (!neighbor.refSnap.loadError && !neighbor.liveSnap.loadError) {
              const nm = evaluatePairMetrics(checkNeighbor, neighbor.refSnap, neighbor.liveSnap, false);
              const nDiffs = collectBreakpointLayoutDiffs(neighbor.refSnap.elements, neighbor.liveSnap.elements, checkNeighbor);
              if (nm.widthPxPass && nm.widthHtPass && !nm.overflowIntroduced && nDiffs.length === 0) {
                isOnePxShift = true;
              }
            }
          }

          const details = [`px:${pxPct}%`, `ht:${htPct}%`];
          if (overflowIntroduced) details.push(`overflow:+${liveSnap.overflowPx}px`);
          if (shiftDiffs.length > 0) details.push(`diffs:${shiftDiffs.length}`);
          addFinding({
            severity: isOnePxShift ? 'info' : 'warn',
            kind: 'breakpoint_shift',
            width,
            selector: 'page',
            live_selector: 'page',
            oxygen_node_id: null,
            property: '@media',
            ref: probe.boundary.query,
            live: `${isOnePxShift ? '<=1px shift' : 'shifted'} at ${width}px (${details.join(', ')})`,
            message: `Reference @media ${probe.boundary.query} shifted on live page at ${width}px (${details.join(', ')}).`,
          });
        }
      }
    }
  } finally {
    await browser.close();
  }

  if (loadFailure) {
    return {
      verdict: 'inconclusive',
      reason: loadFailure,
      summary: emptySummary(passedWidths, maxPxPct, maxHtPct),
      widths: widthsReport,
      findings: [],
    };
  }

  const findings = aggregateFindings(rawFindings);
  const blockerCount = findings.filter((f) => f.severity === 'blocker').length;
  const styleCount = findings.filter((f) => f.severity === 'visual').length;
  const warningCount = findings.filter((f) => f.severity === 'warn').length;
  const infoCount = findings.filter((f) => f.severity === 'info').length;
  const a11yCount = findings.filter((f) => f.severity === 'a11y').length;
  const verdict = passedWidths === verifiedWidths.length && blockerCount === 0 && styleCount === 0 ? 'pass' : 'fail';
  const firstFailObj = verdict === 'fail' ? findings.find((f) => f.severity === 'blocker' || f.severity === 'visual') : null;
  const firstFailure = firstFailObj ? formatFirstFailure(firstFailObj) : null;

  const fullReport = {
    verdict,
    reference: opts.reference,
    live: opts.live,
    thresholds: {
      pixel_mismatch_pct: opts.pixelThresholdPct,
      height_diff_pct: opts.heightThresholdPct,
    },
    summary: {
      gate_widths_passed: passedWidths,
      gate_widths_total: verifiedWidths.length,
      max_pixel_mismatch_pct: maxPxPct,
      max_height_diff_pct: maxHtPct,
      blockers: blockerCount,
      style_findings: styleCount,
      warnings: warningCount,
      info: infoCount,
      a11y: a11yCount,
      findings_count: findings.length,
      ...(firstFailure ? { first_failure: firstFailure } : {}),
    },
    widths: widthsReport,
    findings,
  };

  if (opts.outDir) {
    fs.writeFileSync(path.join(opts.outDir, 'report.json'), `${JSON.stringify(fullReport, null, 2)}\n`, 'utf8');
  }

  return fullReport;
}

async function main(argv = process.argv.slice(2)) {
  const opts = parseArgs(argv);
  if (opts.help) {
    console.error(usage());
    process.exit(0);
  }
  const fullReport = await verifyPages(opts);
  const output = opts.full ? fullReport : buildCompactVerdict(fullReport);
  console.log(JSON.stringify(output, null, opts.full ? 2 : 0));
  if (fullReport.verdict === 'pass') process.exit(0);
  if (fullReport.verdict === 'fail') process.exit(1);
  process.exit(2);
}

module.exports = {
  DEFAULT_WIDTHS,
  MAX_AUTO_BREAKPOINT_PROBES,
  OXYGEN_PLACEHOLDER_MARKER,
  COMPACT_BYTE_LIMIT,
  parseArgs,
  parseOxygenNodeId,
  extractUrlHost,
  formatFirstFailure,
  isOxygenPlaceholderSrc,
  colorsEqual,
  fontMetricsClose,
  fontsEffectivelyMatch,
  diffSnippetPair,
  selectBreakpointProbes,
  decodePng,
  encodePng,
  diffImages,
  loadConvertReportRemaps,
  buildCompactVerdict,
  verifyPages,
  usage,
};

if (require.main === module) {
  main().catch((err) => {
    const msg = err && err.message ? err.message.split(/\r?\n/)[0] : String(err);
    console.error(msg);
    process.exit(3);
  });
}
