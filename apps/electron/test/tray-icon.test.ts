import { readFileSync } from "node:fs";
import { join } from "node:path";
import { inflateSync } from "node:zlib";
import { describe, expect, it } from "@effect/vitest";
import {
  createTrayIconImage,
  createTrayIconPng,
  TRAY_ICON_SIZE_1X,
  TRAY_ICON_SIZE_2X,
  type TrayNativeImageLike,
} from "../desktop/tray-icon.ts";

const PNG_SIGNATURE = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]);

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc & 1) !== 0 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function parsePngChunks(buffer: Buffer) {
  expect(Uint8Array.from(buffer.subarray(0, 8))).toEqual(PNG_SIGNATURE);
  const chunks: Array<{ type: string; data: Buffer }> = [];
  let offset = 8;
  while (offset < buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.subarray(offset + 4, offset + 8).toString("ascii");
    const data = buffer.subarray(offset + 8, offset + 8 + length);
    const expectedCrc = buffer.readUInt32BE(offset + 8 + length);
    const actualCrc = crc32(buffer.subarray(offset + 4, offset + 8 + length));
    expect(actualCrc, `CRC mismatch for chunk ${type}`).toBe(expectedCrc);
    chunks.push({ type, data });
    offset += 12 + length;
  }
  expect(offset).toBe(buffer.length);
  return chunks;
}

function decodeRgbaPixels(png: Buffer, expectedSize: number): Uint8Array {
  const chunks = parsePngChunks(png);
  expect(chunks.map((c) => c.type)).toEqual(["IHDR", "IDAT", "IEND"]);
  const ihdr = chunks[0]?.data;
  const idat = chunks[1]?.data;
  if (!ihdr || !idat) throw new Error("Missing PNG chunks");

  expect(ihdr.readUInt32BE(0)).toBe(expectedSize);
  expect(ihdr.readUInt32BE(4)).toBe(expectedSize);
  expect(ihdr[8]).toBe(8); // 8-bit depth
  expect(ihdr[9]).toBe(6); // RGBA color type
  expect(ihdr[10]).toBe(0); // deflate compression
  expect(ihdr[11]).toBe(0); // adaptive filter
  expect(ihdr[12]).toBe(0); // non-interlaced

  const raw = inflateSync(idat);
  const stride = expectedSize * 4 + 1;
  expect(raw.length).toBe(stride * expectedSize);

  const rgba = new Uint8Array(expectedSize * expectedSize * 4);
  for (let y = 0; y < expectedSize; y += 1) {
    const rowStart = y * stride;
    expect(raw[rowStart]).toBe(0); // filter type None
    rgba.set(
      raw.subarray(rowStart + 1, rowStart + stride),
      y * expectedSize * 4,
    );
  }
  return rgba;
}

function pixelAlpha(
  rgba: Uint8Array,
  size: number,
  x: number,
  y: number,
): number {
  return rgba[(y * size + x) * 4 + 3] ?? -1;
}

describe("UX #5 macOS template tray icon", () => {
  it("encodes valid 18x18 @1x and 36x36 @2x monochrome PNGs with rounded-card + checkmark knockout silhouette", () => {
    expect(TRAY_ICON_SIZE_1X).toBe(18);
    expect(TRAY_ICON_SIZE_2X).toBe(36);

    for (const [scale, size] of [
      [1, TRAY_ICON_SIZE_1X],
      [2, TRAY_ICON_SIZE_2X],
    ] as const) {
      const png = createTrayIconPng(scale);
      const rgba = decodeRgbaPixels(png, size);

      // Every pixel must use pure black RGB so macOS template rendering controls tint cleanly.
      let opaqueCount = 0;
      let transparentCount = 0;
      for (let i = 0; i < rgba.length; i += 4) {
        expect(rgba[i]).toBe(0);
        expect(rgba[i + 1]).toBe(0);
        expect(rgba[i + 2]).toBe(0);
        const alpha = rgba[i + 3] ?? 0;
        if (alpha === 255) opaqueCount += 1;
        if (alpha === 0) transparentCount += 1;
      }
      expect(opaqueCount).toBeGreaterThan(size * size * 0.25);
      expect(transparentCount).toBeGreaterThan(size * size * 0.25);

      // Transparent outer corners (margin outside rounded card).
      expect(pixelAlpha(rgba, size, 0, 0)).toBe(0);
      expect(pixelAlpha(rgba, size, size - 1, 0)).toBe(0);
      expect(pixelAlpha(rgba, size, 0, size - 1)).toBe(0);
      expect(pixelAlpha(rgba, size, size - 1, size - 1)).toBe(0);

      // Solid card body interior pixel (e.g. near top-left of card, away from checkmark).
      const cardSample = Math.round(4 * scale);
      expect(pixelAlpha(rgba, size, cardSample, cardSample)).toBe(255);

      // Knockout checkmark vertex & right arm interior must be transparent inside the opaque card.
      const checkVertexX = Math.floor(8.16 * scale);
      const checkVertexY = Math.floor(11.52 * scale);
      const checkArmX = Math.floor(11.5 * scale);
      const checkArmY = Math.floor(8.0 * scale);
      expect(pixelAlpha(rgba, size, checkVertexX, checkVertexY)).toBe(0);
      expect(pixelAlpha(rgba, size, checkArmX, checkArmY)).toBe(0);
    }
  });

  it("registers @1x and @2x PNG representations on NativeImage and enables macOS template rendering", () => {
    const representations: Array<{
      scaleFactor?: number;
      buffer?: Buffer;
    }> = [];
    let templateFlag: boolean | undefined;

    const fakeFactory = {
      createEmpty(): TrayNativeImageLike {
        return {
          addRepresentation(options) {
            representations.push(options);
          },
          setTemplateImage(option) {
            templateFlag = option;
          },
        };
      },
    };

    createTrayIconImage(fakeFactory);

    expect(templateFlag).toBe(true);
    expect(representations).toHaveLength(2);
    expect(representations[0]?.scaleFactor).toBe(1);
    expect(representations[1]?.scaleFactor).toBe(2);
    expect(representations[0]?.buffer).toEqual(createTrayIconPng(1));
    expect(representations[1]?.buffer).toEqual(createTrayIconPng(2));
  });

  it("wires createTrayIconImage(nativeImage) into apps/electron/desktop/main.ts", () => {
    const mainSource = readFileSync(
      join(import.meta.dirname, "../desktop/main.ts"),
      "utf8",
    );
    expect(mainSource).toContain("new Tray(createTrayIconImage(nativeImage))");
    expect(mainSource).not.toContain("new Tray(nativeImage.createEmpty())");
  });
});
