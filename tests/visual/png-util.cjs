'use strict';

const zlib = require('zlib');

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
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

/**
 * Decode an 8-bit non-interlaced PNG Buffer into { width, height, data } (RGBA Uint8Array/Buffer).
 */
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
    if (dataEnd + 4 > buffer.length) {
      throw new Error(`Truncated PNG chunk: ${type}`);
    }
    const chunk = buffer.subarray(dataStart, dataEnd);

    if (type === 'IHDR') {
      width = chunk.readUInt32BE(0);
      height = chunk.readUInt32BE(4);
      bitDepth = chunk[8];
      colorType = chunk[9];
      interlace = chunk[12];
    } else if (type === 'PLTE') {
      palette = chunk;
    } else if (type === 'tRNS') {
      trns = chunk;
    } else if (type === 'IDAT') {
      idatChunks.push(chunk);
    } else if (type === 'IEND') {
      break;
    }

    offset = dataEnd + 4;
  }

  if (width <= 0 || height <= 0) {
    throw new Error('PNG missing valid IHDR dimensions');
  }
  if (bitDepth !== 8) {
    throw new Error(`Unsupported PNG bit depth: ${bitDepth}`);
  }
  if (interlace !== 0) {
    throw new Error(`Unsupported interlaced PNG (interlace=${interlace})`);
  }

  let bytesPerPixel;
  switch (colorType) {
    case 0: bytesPerPixel = 1; break; // Grayscale
    case 2: bytesPerPixel = 3; break; // RGB
    case 3: bytesPerPixel = 1; break; // Palette
    case 4: bytesPerPixel = 2; break; // Grayscale + Alpha
    case 6: bytesPerPixel = 4; break; // RGBA
    default:
      throw new Error(`Unsupported PNG color type: ${colorType}`);
  }

  const inflated = zlib.inflateSync(Buffer.concat(idatChunks));
  const stride = width * bytesPerPixel;
  const expectedLen = height * (stride + 1);
  if (inflated.length < expectedLen) {
    throw new Error(`PNG inflated data too short: got ${inflated.length}, expected ${expectedLen}`);
  }

  const raw = Buffer.allocUnsafe(height * stride);
  for (let y = 0; y < height; y++) {
    const srcRowStart = y * (stride + 1);
    const filterType = inflated[srcRowStart];
    const dstRowStart = y * stride;
    const prevRowStart = (y - 1) * stride;

    if (filterType === 0) {
      inflated.copy(raw, dstRowStart, srcRowStart + 1, srcRowStart + 1 + stride);
    } else if (filterType === 1) {
      for (let i = 0; i < stride; i++) {
        const left = i >= bytesPerPixel ? raw[dstRowStart + i - bytesPerPixel] : 0;
        raw[dstRowStart + i] = (inflated[srcRowStart + 1 + i] + left) & 0xff;
      }
    } else if (filterType === 2) {
      for (let i = 0; i < stride; i++) {
        const up = y > 0 ? raw[prevRowStart + i] : 0;
        raw[dstRowStart + i] = (inflated[srcRowStart + 1 + i] + up) & 0xff;
      }
    } else if (filterType === 3) {
      for (let i = 0; i < stride; i++) {
        const left = i >= bytesPerPixel ? raw[dstRowStart + i - bytesPerPixel] : 0;
        const up = y > 0 ? raw[prevRowStart + i] : 0;
        raw[dstRowStart + i] = (inflated[srcRowStart + 1 + i] + ((left + up) >>> 1)) & 0xff;
      }
    } else if (filterType === 4) {
      for (let i = 0; i < stride; i++) {
        const left = i >= bytesPerPixel ? raw[dstRowStart + i - bytesPerPixel] : 0;
        const up = y > 0 ? raw[prevRowStart + i] : 0;
        const upLeft = (y > 0 && i >= bytesPerPixel) ? raw[prevRowStart + i - bytesPerPixel] : 0;
        raw[dstRowStart + i] = (inflated[srcRowStart + 1 + i] + paethPredictor(left, up, upLeft)) & 0xff;
      }
    } else {
      throw new Error(`Unsupported PNG filter type: ${filterType}`);
    }
  }

  if (colorType === 6) {
    return { width, height, data: raw };
  }

  const rgba = Buffer.allocUnsafe(width * height * 4);
  const pixelCount = width * height;
  if (colorType === 2) {
    for (let p = 0; p < pixelCount; p++) {
      const si = p * 3;
      const di = p * 4;
      rgba[di] = raw[si];
      rgba[di + 1] = raw[si + 1];
      rgba[di + 2] = raw[si + 2];
      rgba[di + 3] = 255;
    }
  } else if (colorType === 0) {
    for (let p = 0; p < pixelCount; p++) {
      const v = raw[p];
      const di = p * 4;
      rgba[di] = v;
      rgba[di + 1] = v;
      rgba[di + 2] = v;
      rgba[di + 3] = 255;
    }
  } else if (colorType === 4) {
    for (let p = 0; p < pixelCount; p++) {
      const v = raw[p * 2];
      const a = raw[p * 2 + 1];
      const di = p * 4;
      rgba[di] = v;
      rgba[di + 1] = v;
      rgba[di + 2] = v;
      rgba[di + 3] = a;
    }
  } else if (colorType === 3) {
    if (!palette) {
      throw new Error('Indexed PNG missing PLTE chunk');
    }
    for (let p = 0; p < pixelCount; p++) {
      const idx = raw[p];
      const di = p * 4;
      rgba[di] = palette[idx * 3] || 0;
      rgba[di + 1] = palette[idx * 3 + 1] || 0;
      rgba[di + 2] = palette[idx * 3 + 2] || 0;
      rgba[di + 3] = (trns && idx < trns.length) ? trns[idx] : 255;
    }
  }

  return { width, height, data: rgba };
}

function makeChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.allocUnsafe(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.allocUnsafe(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

/**
 * Encode an RGBA buffer into a PNG Buffer.
 */
function encodePng(width, height, rgba) {
  const ihdr = Buffer.allocUnsafe(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0; // deflate
  ihdr[11] = 0; // adaptive filter
  ihdr[12] = 0; // no interlace

  const stride = width * 4;
  const raw = Buffer.allocUnsafe(height * (stride + 1));
  for (let y = 0; y < height; y++) {
    const dstStart = y * (stride + 1);
    raw[dstStart] = 0; // filter None
    rgba.copy(raw, dstStart + 1, y * stride, (y + 1) * stride);
  }

  const compressed = zlib.deflateSync(raw, { level: 3 });
  return Buffer.concat([
    PNG_SIGNATURE,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', compressed),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}

/**
 * Compare two decoded RGBA images over their union canvas.
 * A pixel mismatches if it lies in a padded region or any channel differs by > tolerance.
 * Diff image draws mismatched pixels in magenta (255,0,255,255) over a dimmed source.
 */
function diffImages(src, cmp, channelTolerance = 24) {
  const width = Math.max(src.width, cmp.width);
  const height = Math.max(src.height, cmp.height);
  const totalPixels = width * height;
  const diffRgba = Buffer.allocUnsafe(totalPixels * 4);
  let mismatchedPixels = 0;

  const srcW = src.width;
  const srcH = src.height;
  const cmpW = cmp.width;
  const cmpH = cmp.height;
  const sData = src.data;
  const cData = cmp.data;

  for (let y = 0; y < height; y++) {
    const inSrcY = y < srcH;
    const inCmpY = y < cmpH;
    const sRow = y * srcW * 4;
    const cRow = y * cmpW * 4;
    const dRow = y * width * 4;

    for (let x = 0; x < width; x++) {
      const di = dRow + x * 4;
      const inSrc = inSrcY && x < srcW;
      const inCmp = inCmpY && x < cmpW;

      if (inSrc && inCmp) {
        const si = sRow + x * 4;
        const ci = cRow + x * 4;
        const sr = sData[si];
        const sg = sData[si + 1];
        const sb = sData[si + 2];
        const sa = sData[si + 3];

        const dr = sr - cData[ci];
        const dg = sg - cData[ci + 1];
        const db = sb - cData[ci + 2];
        const da = sa - cData[ci + 3];

        if (
          dr > channelTolerance || dr < -channelTolerance ||
          dg > channelTolerance || dg < -channelTolerance ||
          db > channelTolerance || db < -channelTolerance ||
          da > channelTolerance || da < -channelTolerance
        ) {
          mismatchedPixels++;
          diffRgba[di] = 255;
          diffRgba[di + 1] = 0;
          diffRgba[di + 2] = 255;
          diffRgba[di + 3] = 255;
        } else {
          diffRgba[di] = (sr * 90) >> 8; // ~0.35x dimmed source
          diffRgba[di + 1] = (sg * 90) >> 8;
          diffRgba[di + 2] = (sb * 90) >> 8;
          diffRgba[di + 3] = 255;
        }
      } else {
        mismatchedPixels++;
        diffRgba[di] = 255;
        diffRgba[di + 1] = 0;
        diffRgba[di + 2] = 255;
        diffRgba[di + 3] = 255;
      }
    }
  }

  return {
    width,
    height,
    totalPixels,
    mismatchedPixels,
    mismatchRatio: totalPixels > 0 ? mismatchedPixels / totalPixels : 0,
    diffRgba,
  };
}

module.exports = {
  decodePng,
  encodePng,
  diffImages,
};
