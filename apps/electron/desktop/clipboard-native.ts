export const MAX_TASK_ID_UTF16_LENGTH = 128;
export const MAX_MERMAID_COPY_BYTES = 1024 * 1024;
export const MAX_CLIPBOARD_TEXT_BYTES = 1024 * 1024;
export const MAX_CLIPBOARD_IMAGE_BYTES = 20 * 1024 * 1024;

export const SUPPORTED_CLIPBOARD_IMAGE_MIMES = [
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
] as const;

export type SupportedClipboardImageMime =
  (typeof SUPPORTED_CLIPBOARD_IMAGE_MIMES)[number];

export type ClipboardCopyKind = "task-id" | "mermaid" | "text";

export type ClipboardCopyInput =
  | string
  | {
      readonly kind: ClipboardCopyKind;
      readonly text: string;
    };

export interface ClipboardWriter {
  writeText(text: string): void;
}

export interface ClipboardNativeImage {
  isEmpty(): boolean;
  toPNG(): Uint8Array;
}

export interface ClipboardImageAdapter {
  availableFormats(): readonly string[];
  readBuffer(format: string): Uint8Array;
  readImage?: () => ClipboardNativeImage;
}

export interface ClipboardAsyncItemLike {
  readonly types: readonly string[];
  getType(
    type: string,
  ): Promise<
    | { arrayBuffer(): Promise<ArrayBuffer> }
    | { readonly title: string; readonly url: string }
  >;
}

export interface AsyncClipboardImageAdapter {
  read(): Promise<readonly ClipboardAsyncItemLike[]>;
}

export type ClipboardImageSource =
  | ClipboardImageAdapter
  | AsyncClipboardImageAdapter;

export type ClipboardImagePayload = {
  readonly bytes: Uint8Array<ArrayBuffer>;
  readonly mimeType: SupportedClipboardImageMime;
  readonly fileName: string;
};

export interface FileChooserDialogOptions {
  readonly title?: string;
  readonly defaultPath?: string;
  readonly buttonLabel?: string;
  readonly properties: ("openFile" | "multiSelections")[];
}

export interface FileChooserDialogResult {
  readonly canceled: boolean;
  readonly filePaths: readonly string[];
}

export interface FileChooserDialogAdapter {
  showOpenDialog(
    options: FileChooserDialogOptions,
  ): Promise<FileChooserDialogResult>;
}

const IMAGE_EXTENSIONS: Record<SupportedClipboardImageMime, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
};

const FORMAT_ALIASES: Readonly<Record<string, SupportedClipboardImageMime>> = {
  "image/png": "image/png",
  "public.png": "image/png",
  "image/jpeg": "image/jpeg",
  "image/jpg": "image/jpeg",
  "public.jpeg": "image/jpeg",
  "image/gif": "image/gif",
  "com.compuserve.gif": "image/gif",
  "image/webp": "image/webp",
  "org.webmproject.webp": "image/webp",
};

const TIFF_FORMATS = new Set(["image/tiff", "public.tiff"]);

function hasAsciiControlChars(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

function hasDisallowedMultilineControlChars(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (
      (code <= 0x1f && code !== 0x09 && code !== 0x0a && code !== 0x0d) ||
      code === 0x7f
    ) {
      return true;
    }
  }
  return false;
}

function copyBytes(source: Uint8Array): Uint8Array<ArrayBuffer> {
  const copied = new Uint8Array(source.byteLength);
  copied.set(source);
  return copied;
}

/** Validates a full Task id before copying to the clipboard (no control chars, <= 128 UTF-16 units). */
export function validateTaskIdCopy(value: unknown): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error("Todo clipboard copy received an invalid Task id.");
  }
  if (value.length > MAX_TASK_ID_UTF16_LENGTH) {
    throw new Error("Todo clipboard copy rejected an oversized Task id.");
  }
  if (hasAsciiControlChars(value)) {
    throw new Error(
      "Todo clipboard copy rejected control characters in Task id.",
    );
  }
  return value;
}

/** Validates Mermaid diagram text before copying to the clipboard. */
export function validateMermaidCopy(value: unknown): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error("Todo clipboard copy received invalid Mermaid text.");
  }
  if (Buffer.byteLength(value, "utf8") > MAX_MERMAID_COPY_BYTES) {
    throw new Error("Todo clipboard copy rejected oversized Mermaid text.");
  }
  if (hasDisallowedMultilineControlChars(value)) {
    throw new Error(
      "Todo clipboard copy rejected control characters in Mermaid text.",
    );
  }
  return value;
}

/** Validates general clipboard copy text while permitting empty strings and newlines. */
export function validateClipboardCopyText(value: unknown): string {
  if (typeof value !== "string") {
    throw new Error("Todo bridge received invalid text.");
  }
  if (Buffer.byteLength(value, "utf8") > MAX_CLIPBOARD_TEXT_BYTES) {
    throw new Error("Todo clipboard copy rejected oversized text.");
  }
  if (hasDisallowedMultilineControlChars(value)) {
    throw new Error("Todo clipboard copy rejected control characters.");
  }
  return value;
}

/** Wraps clipboard text writes with Task id, Mermaid, and general validation. */
export function createClipboardCopyHandler(writer: ClipboardWriter) {
  function copyTaskId(value: unknown): string {
    const validated = validateTaskIdCopy(value);
    writer.writeText(validated);
    return validated;
  }

  function copyMermaid(value: unknown): string {
    const validated = validateMermaidCopy(value);
    writer.writeText(validated);
    return validated;
  }

  function copyText(value: unknown): string {
    const validated = validateClipboardCopyText(value);
    writer.writeText(validated);
    return validated;
  }

  function copy(input: ClipboardCopyInput): string {
    if (typeof input === "string") return copyText(input);
    if (typeof input !== "object" || input === null || Array.isArray(input)) {
      throw new Error("Todo clipboard copy received an invalid request.");
    }
    switch (input.kind) {
      case "task-id":
        return copyTaskId(input.text);
      case "mermaid":
        return copyMermaid(input.text);
      case "text":
        return copyText(input.text);
      default:
        throw new Error("Todo clipboard copy received an unsupported kind.");
    }
  }

  return {
    copy,
    copyTaskId,
    copyMermaid,
    copyText,
  };
}

/** Maps a clipboard format or macOS UTI to a supported Attachment image MIME type. */
export function normalizeClipboardImageMime(
  format: string,
): SupportedClipboardImageMime | null {
  return FORMAT_ALIASES[format.trim().toLowerCase()] ?? null;
}

/** Returns the default filename for a clipboard image of the given MIME type. */
export function fileNameForImageMime(
  mimeType: SupportedClipboardImageMime,
): string {
  return `clipboard-image.${IMAGE_EXTENSIONS[mimeType]}`;
}

/**
 * Reads the first supported image (`png`, `jpeg`, `gif`, `webp`) from the clipboard adapter,
 * returning `null` when no supported image is present.
 */
export function readClipboardImage(
  adapter: ClipboardImageAdapter,
  options?: { readonly maxBytes?: number },
): ClipboardImagePayload | null {
  const maxBytes = options?.maxBytes ?? MAX_CLIPBOARD_IMAGE_BYTES;
  const formats = adapter.availableFormats();

  let hasImageHint = formats.length === 0;
  for (const format of formats) {
    const normalized = format.trim().toLowerCase();
    if (TIFF_FORMATS.has(normalized)) {
      hasImageHint = true;
      continue;
    }
    const mimeType = normalizeClipboardImageMime(format);
    if (!mimeType) continue;
    hasImageHint = true;

    let raw = adapter.readBuffer(format);
    if (raw.byteLength === 0 && format !== mimeType) {
      raw = adapter.readBuffer(mimeType);
    }
    if (raw.byteLength === 0) continue;
    if (raw.byteLength > maxBytes) {
      throw new Error("Todo clipboard image exceeds maximum size.");
    }
    return {
      bytes: copyBytes(raw),
      mimeType,
      fileName: fileNameForImageMime(mimeType),
    };
  }

  if (!hasImageHint || !adapter.readImage) return null;

  const nativeImage = adapter.readImage();
  if (nativeImage.isEmpty()) return null;
  const png = nativeImage.toPNG();
  if (png.byteLength === 0) return null;
  if (png.byteLength > maxBytes) {
    throw new Error("Todo clipboard image exceeds maximum size.");
  }
  return {
    bytes: copyBytes(png),
    mimeType: "image/png",
    fileName: fileNameForImageMime("image/png"),
  };
}

function isSyncClipboardImageAdapter(
  source: ClipboardImageSource,
): source is ClipboardImageAdapter {
  return "availableFormats" in source && "readBuffer" in source;
}

function hasArrayBuffer(
  value: unknown,
): value is { arrayBuffer(): Promise<ArrayBuffer> } {
  return (
    typeof value === "object" &&
    value !== null &&
    "arrayBuffer" in value &&
    typeof value.arrayBuffer === "function"
  );
}

/**
 * Reads the first supported image from either a synchronous `ClipboardImageAdapter`
 * or Electron's async `Clipboard.read()` interface.
 */
export async function readClipboardImageFromSource(
  source: ClipboardImageSource,
  options?: { readonly maxBytes?: number },
): Promise<ClipboardImagePayload | null> {
  if (isSyncClipboardImageAdapter(source)) {
    return readClipboardImage(source, options);
  }
  const maxBytes = options?.maxBytes ?? MAX_CLIPBOARD_IMAGE_BYTES;
  const items = await source.read();
  for (const item of items) {
    for (const type of item.types) {
      const mimeType = normalizeClipboardImageMime(type);
      if (!mimeType) continue;
      const entry = await item.getType(type);
      if (!hasArrayBuffer(entry)) continue;
      const raw = new Uint8Array(await entry.arrayBuffer());
      if (raw.byteLength === 0) continue;
      if (raw.byteLength > maxBytes) {
        throw new Error("Todo clipboard image exceeds maximum size.");
      }
      return {
        bytes: copyBytes(raw),
        mimeType,
        fileName: fileNameForImageMime(mimeType),
      };
    }
  }
  return null;
}

/** Wraps the OS open-file dialog with multi-selection enabled, returning `[]` on cancel. */
export function createFileChooser(
  dialog: FileChooserDialogAdapter,
  defaults?: {
    readonly title?: string;
    readonly buttonLabel?: string;
  },
) {
  async function chooseFiles(options?: {
    readonly title?: string;
    readonly defaultPath?: string;
    readonly buttonLabel?: string;
  }): Promise<readonly string[]> {
    const title = options?.title ?? defaults?.title;
    const buttonLabel = options?.buttonLabel ?? defaults?.buttonLabel;
    const dialogOptions: FileChooserDialogOptions = {
      ...(title === undefined ? {} : { title }),
      ...(options?.defaultPath === undefined
        ? {}
        : { defaultPath: options.defaultPath }),
      ...(buttonLabel === undefined ? {} : { buttonLabel }),
      properties: ["openFile", "multiSelections"],
    };
    const result = await dialog.showOpenDialog(dialogOptions);
    if (result.canceled) return [];
    return result.filePaths.filter(
      (filePath) =>
        typeof filePath === "string" &&
        filePath.length > 0 &&
        !filePath.includes("\0"),
    );
  }

  return { chooseFiles };
}
