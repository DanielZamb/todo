import { attachmentImageLimit, type ImageMime } from "@todo/domain";

export const imageExtension = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
} satisfies Record<ImageMime, string>;

const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const jpeg = Buffer.from([255, 216, 255]);

export function imageMime(bytes: Buffer): ImageMime | null {
  if (bytes.subarray(0, png.length).equals(png)) return "image/png";
  if (bytes.subarray(0, jpeg.length).equals(jpeg)) return "image/jpeg";
  if (["GIF87a", "GIF89a"].includes(bytes.toString("latin1", 0, 6)))
    return "image/gif";
  if (
    bytes.toString("latin1", 0, 4) === "RIFF" &&
    bytes.toString("latin1", 8, 12) === "WEBP"
  )
    return "image/webp";
  return null;
}

export function decodeImage(data: string, mime: ImageMime) {
  if (data.length > Math.ceil(attachmentImageLimit / 3) * 4) return null;
  const bytes = Buffer.from(data, "base64");
  if (
    bytes.length > attachmentImageLimit ||
    bytes.toString("base64") !== data ||
    imageMime(bytes) !== mime
  )
    return null;
  return bytes;
}
