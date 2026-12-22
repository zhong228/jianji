'use strict';

/** Helpers for decoding data URLs and reading image dimensions without native deps. */

const MIME_EXT = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/bmp': 'bmp'
};

function extForMime(mime) {
  return MIME_EXT[String(mime || '').toLowerCase()] || 'png';
}

/** Parse "data:image/jpeg;base64,AAAA" into { mime, buffer }. */
function decodeDataUrl(dataUrl) {
  const match = /^data:([^;,]+)(;base64)?,([\s\S]*)$/i.exec(String(dataUrl || ''));
  if (!match) return null;
  const mime = match[1] || 'application/octet-stream';
  let buffer;
  if (match[2]) {
    try {
      buffer = Buffer.from(match[3], 'base64');
    } catch (_) {
      return null;
    }
  } else {
    try {
      buffer = Buffer.from(decodeURIComponent(match[3]), 'utf8');
    } catch (_) {
      buffer = Buffer.from(match[3], 'utf8');
    }
  }
  if (!buffer || !buffer.length) return null;
  return { mime, buffer };
}

/** Read image pixel size from common formats. Returns { width, height } or null. */
function imageSize(buffer) {
  const b = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer || '');
  if (b.length < 24) return null;
  // PNG: IHDR at bytes 16..24
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) {
    return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
  }
  // GIF: logical screen descriptor
  if (b.toString('ascii', 0, 3) === 'GIF') {
    return { width: b.readUInt16LE(6), height: b.readUInt16LE(8) };
  }
  // JPEG: scan markers for SOF0/1/2/3/5/6/7/9/10/11/13/14/15
  if (b[0] === 0xff && b[1] === 0xd8) {
    let offset = 2;
    while (offset + 9 < b.length) {
      if (b[offset] !== 0xff) { offset += 1; continue; }
      const marker = b[offset + 1];
      if (marker === 0xd9 || marker === 0xda) break;
      const size = b.readUInt16BE(offset + 2);
      const isSof = (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf);
      if (isSof && size >= 7) {
        return { height: b.readUInt16BE(offset + 5), width: b.readUInt16BE(offset + 7) };
      }
      offset += 2 + size;
    }
  }
  // WebP: VP8 / VP8L / VP8X
  if (b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') {
    const kind = b.toString('ascii', 12, 16);
    if (kind === 'VP8X') {
      const w = 1 + b.readUIntLE(24, 3);
      const h = 1 + b.readUIntLE(27, 3);
      return { width: w, height: h };
    }
    if (kind === 'VP8 ') {
      return { width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff };
    }
    if (kind === 'VP8L') {
      const bits = b.readUInt32LE(21);
      return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
    }
  }
  return null;
}

/** Clamp a pixel size to a display box while preserving aspect ratio. */
function displaySize(size, maxWidth, maxHeight) {
  const w = size && size.width > 0 ? size.width : maxWidth;
  const h = size && size.height > 0 ? size.height : maxHeight;
  const scale = Math.min(1, maxWidth / w, maxHeight / h);
  return { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) };
}

/** Convert pixels to EMUs (OOXML drawing unit). */
function pxToEmu(px) {
  return Math.max(1, Math.round(Number(px) * 9525));
}

module.exports = { decodeDataUrl, extForMime, imageSize, displaySize, pxToEmu };
