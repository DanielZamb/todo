import { deflateSync } from "node:zlib";

export const TRAY_ICON_SIZE_1X = 18;
export const TRAY_ICON_SIZE_2X = 36;

export interface TrayNativeImageLike {
  addRepresentation(options: {
    scaleFactor?: number;
    width?: number;
    height?: number;
    buffer?: Buffer;
    dataURL?: string;
  }): void;
  setTemplateImage(option: boolean): void;
}

const PNG_SIGNATURE = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]);
const SUPERSAMPLE = 8;

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    const byte = bytes[i] ?? 0;
    crc = (CRC_TABLE[(crc ^ byte) & 0xff] ?? 0) ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Uint8Array): Buffer {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 4, "ascii");
  out.set(data, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

function roundedSquareSdf(
  x: number,
  y: number,
  cx: number,
  cy: number,
  halfSize: number,
  radius: number,
): number {
  const inner = halfSize - radius;
  const qx = Math.abs(x - cx) - inner;
  const qy = Math.abs(y - cy) - inner;
  const ox = Math.max(qx, 0);
  const oy = Math.max(qy, 0);
  return Math.hypot(ox, oy) + Math.min(Math.max(qx, qy), 0) - radius;
}

function segmentDistance(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  const t =
    lenSq === 0
      ? 0
      : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  return Math.hypot(px - (ax + dx * t), py - (ay + dy * t));
}

function checkmarkCapsuleSdf(x: number, y: number): number {
  const left = segmentDistance(x, y, 5.78, 9.14, 8.16, 11.52);
  const right = segmentDistance(x, y, 8.16, 11.52, 12.64, 6.76);
  return Math.min(left, right) - 1.22;
}

/**
 * Rasterizes the monochrome macOS template tray silhouette (Todo rounded card with
 * knockout checkmark derived from `design/icon/Todo.icon`) as 8-bit RGBA pixels.
 */
export function renderTrayIconRgba(size: number): Uint8Array {
  const rgba = new Uint8Array(size * size * 4);
  const sampleCount = SUPERSAMPLE * SUPERSAMPLE;
  const invSize = TRAY_ICON_SIZE_1X / size;

  for (let py = 0; py < size; py += 1) {
    for (let px = 0; px < size; px += 1) {
      let covered = 0;
      for (let sy = 0; sy < SUPERSAMPLE; sy += 1) {
        const y = (py + (sy + 0.5) / SUPERSAMPLE) * invSize;
        for (let sx = 0; sx < SUPERSAMPLE; sx += 1) {
          const x = (px + (sx + 0.5) / SUPERSAMPLE) * invSize;
          const cardDist = roundedSquareSdf(x, y, 9, 9, 7, 3.35);
          if (cardDist <= 0 && checkmarkCapsuleSdf(x, y) > 0) {
            covered += 1;
          }
        }
      }
      const alpha = Math.round((covered / sampleCount) * 255);
      const offset = (py * size + px) * 4;
      rgba[offset] = 0;
      rgba[offset + 1] = 0;
      rgba[offset + 2] = 0;
      rgba[offset + 3] = alpha;
    }
  }
  return rgba;
}

/** Encodes a square 8-bit RGBA pixel buffer into an uncompressed-filter PNG buffer. */
export function encodeRgbaPng(
  width: number,
  height: number,
  rgba: Uint8Array,
): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0; // deflate
  ihdr[11] = 0; // adaptive filtering
  ihdr[12] = 0; // non-interlaced

  const stride = width * 4 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * stride;
    raw[rowStart] = 0;
    raw.set(rgba.subarray(y * width * 4, (y + 1) * width * 4), rowStart + 1);
  }
  const compressed = deflateSync(raw);

  return Buffer.concat([
    PNG_SIGNATURE,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", compressed),
    pngChunk("IEND", new Uint8Array(0)),
  ]);
}

/** Builds the encoded PNG buffer for `@1x` (18x18) or `@2x` (36x36) tray icon density. */
export function createTrayIconPng(scaleFactor: 1 | 2): Buffer {
  const size = scaleFactor === 2 ? TRAY_ICON_SIZE_2X : TRAY_ICON_SIZE_1X;
  return encodeRgbaPng(size, size, renderTrayIconRgba(size));
}

/** Creates a macOS monochrome template `NativeImage` with `@1x` and `@2x` PNG representations. */
export function createTrayIconImage<I extends TrayNativeImageLike>(factory: {
  createEmpty(): I;
}): I {
  const image = factory.createEmpty();
  image.addRepresentation({
    scaleFactor: 1,
    buffer: createTrayIconPng(1),
  });
  image.addRepresentation({
    scaleFactor: 2,
    buffer: createTrayIconPng(2),
  });
  image.setTemplateImage(true);
  return image;
}
