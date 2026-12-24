import { absoluteFilePath } from "@todo/contract";
import { absolutePathExample } from "../platform-words.ts";

export const MAX_ELECTRON_PATH_BYTES = 4096;
export const MAX_ELECTRON_URL_BYTES = 4096;

export const REFUSED_EXECUTABLE_EXTENSIONS: ReadonlySet<string> = new Set([
  ".app",
  ".bundle",
  ".pkg",
  ".command",
  ".sh",
  ".bash",
  ".zsh",
  ".scpt",
  ".applescript",
  ".workflow",
  ".action",
  ".osascript",
  ".exe",
  ".bat",
  ".cmd",
  ".msi",
  ".dmg",
  ".jar",
  ".py",
  ".rb",
  ".pl",
  ".js",
  ".mjs",
  ".cjs",
  ".ts",
  ".webloc",
  ".inetloc",
  ".url",
  ".terminal",
  ".osa",
  ".dylib",
  // What Windows runs, installs or merges into the registry when it is opened. PATHEXT names only some of them.
  ".appinstaller",
  ".application",
  ".appref-ms",
  ".appx",
  ".appxbundle",
  ".chm",
  ".com",
  ".cpl",
  ".gadget",
  ".hta",
  ".inf",
  ".iso",
  ".jse",
  ".lnk",
  ".msc",
  ".msix",
  ".msixbundle",
  ".msp",
  ".mst",
  ".pif",
  ".ps1",
  ".ps1xml",
  ".psc1",
  ".psd1",
  ".psm1",
  ".pyw",
  ".pyz",
  ".rdp",
  ".reg",
  ".scf",
  ".scr",
  ".search-ms",
  ".settingcontent-ms",
  ".sys",
  ".theme",
  ".vb",
  ".vbe",
  ".vbs",
  ".vhd",
  ".vhdx",
  ".website",
  ".ws",
  ".wsc",
  ".wsf",
  ".wsh",
  ".xll",
]);

export const REFUSED_BUNDLE_SEGMENTS: ReadonlySet<string> = new Set([
  ".app",
  ".bundle",
  ".pkg",
  ".workflow",
  ".action",
]);

export type ElectronAttachmentValidationErrorCode =
  | "invalid_url"
  | "invalid_path"
  | "outside_root"
  | "executable_refused";

export type ElectronValidationFailure = {
  readonly ok: false;
  readonly code: ElectronAttachmentValidationErrorCode;
  readonly error: string;
};

const utf8Encoder = new TextEncoder();

export function utf8ByteLength(value: string): number {
  return utf8Encoder.encode(value).byteLength;
}

export function pathSegmentExtension(segment: string): string {
  const dot = segment.lastIndexOf(".");
  return dot <= 0 ? "" : segment.slice(dot).toLowerCase();
}

export function hasWhitespaceOrControl(value: string): boolean {
  if (/\s/u.test(value)) return true;
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 31 || code === 127) return true;
  }
  return false;
}

export function hasPathControlOrNul(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code === 0 || code < 32 || code === 127) return true;
  }
  return false;
}

export function validateElectronLinkUrl(
  raw: string,
): { readonly ok: true; readonly url: string } | ElectronValidationFailure {
  const value = raw.trim();
  if (!value) {
    return {
      ok: false,
      code: "invalid_url",
      error: "Enter an HTTP or HTTPS link URL.",
    };
  }
  if (utf8ByteLength(value) > MAX_ELECTRON_URL_BYTES) {
    return {
      ok: false,
      code: "invalid_url",
      error: `URL must be at most ${MAX_ELECTRON_URL_BYTES} bytes.`,
    };
  }
  if (hasWhitespaceOrControl(value)) {
    return {
      ok: false,
      code: "invalid_url",
      error:
        "Enter a valid HTTP or HTTPS link without spaces or control characters.",
    };
  }
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return {
      ok: false,
      code: "invalid_url",
      error: "Enter a valid HTTP or HTTPS link URL.",
    };
  }
  if (parsed.protocol === "file:") {
    return {
      ok: false,
      code: "invalid_url",
      error:
        "file:// links are blocked; attach local files as File path instead.",
    };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return {
      ok: false,
      code: "invalid_url",
      error: "Only HTTP and HTTPS link URLs are allowed.",
    };
  }
  if (!parsed.hostname) {
    return {
      ok: false,
      code: "invalid_url",
      error: "HTTP(S) URLs must include a host name.",
    };
  }
  if (
    parsed.username !== "" ||
    parsed.password !== "" ||
    /^https?:\/\/[^/?#]*@/iu.test(value)
  ) {
    return {
      ok: false,
      code: "invalid_url",
      error:
        "Links containing embedded credentials cannot be attached or opened.",
    };
  }
  return { ok: true, url: value };
}

export function validateElectronFilePath(
  raw: string,
): { readonly ok: true; readonly path: string } | ElectronValidationFailure {
  if (raw.includes("\0")) {
    return {
      ok: false,
      code: "invalid_path",
      error: "File or image path cannot contain NUL bytes.",
    };
  }
  const value = raw.trim();
  if (!value) {
    return {
      ok: false,
      code: "invalid_path",
      error: `Enter an absolute path starting with ${absolutePathExample}.`,
    };
  }
  if (hasPathControlOrNul(value)) {
    return {
      ok: false,
      code: "invalid_path",
      error: "File or image path cannot contain control characters.",
    };
  }
  if (utf8ByteLength(value) > MAX_ELECTRON_PATH_BYTES) {
    return {
      ok: false,
      code: "invalid_path",
      error: `Path must be at most ${MAX_ELECTRON_PATH_BYTES} bytes.`,
    };
  }
  if (!absoluteFilePath.test(value)) {
    return {
      ok: false,
      code: "invalid_path",
      error: `File or image path must be an absolute path starting with ${absolutePathExample}.`,
    };
  }
  const rawSegments = value.split(/[/\\]+/u);
  if (rawSegments.includes("..")) {
    return {
      ok: false,
      code: "outside_root",
      error: "Relative parent path segments (..) are not allowed.",
    };
  }
  const segments = rawSegments.filter(Boolean);
  if (segments.length === 0) {
    return {
      ok: false,
      code: "invalid_path",
      error: "File path must identify a file.",
    };
  }
  for (let index = 0; index < segments.length - 1; index += 1) {
    const segment = segments[index] ?? "";
    if (REFUSED_BUNDLE_SEGMENTS.has(pathSegmentExtension(segment))) {
      return {
        ok: false,
        code: "executable_refused",
        error:
          "Executable or application bundles cannot be attached or opened.",
      };
    }
  }
  const leaf = segments[segments.length - 1] ?? "";
  if (leaf === ".") {
    return {
      ok: false,
      code: "invalid_path",
      error: "File path must identify a file.",
    };
  }
  if (REFUSED_EXECUTABLE_EXTENSIONS.has(pathSegmentExtension(leaf))) {
    return {
      ok: false,
      code: "executable_refused",
      error:
        "Executable files, scripts, and bundles cannot be attached or opened.",
    };
  }
  return { ok: true, path: value };
}

export type ElectronAttachmentLocationTarget =
  | { readonly kind: "link"; readonly url: string }
  | { readonly kind: "file" | "image"; readonly path: string };

export function validateElectronAttachmentTarget(
  item: ElectronAttachmentLocationTarget,
): ElectronValidationFailure | { readonly ok: true } {
  return item.kind === "link"
    ? validateElectronLinkUrl(item.url)
    : validateElectronFilePath(item.path);
}

export function attachmentBlockReason(
  attachment: ElectronAttachmentLocationTarget,
): string | undefined {
  const result = validateElectronAttachmentTarget(attachment);
  return result.ok ? undefined : `Blocked: ${result.error}`;
}

export function partitionChosenFilePaths(paths: readonly string[]): {
  readonly valid: readonly string[];
  readonly rejected: readonly {
    readonly path: string;
    readonly error: string;
  }[];
} {
  const valid: string[] = [];
  const rejected: Array<{ readonly path: string; readonly error: string }> = [];
  for (const path of paths) {
    const check = validateElectronFilePath(path);
    if (check.ok) valid.push(check.path);
    else rejected.push({ path, error: check.error });
  }
  return { valid, rejected };
}

function chosenFileLeaf(path: string): string {
  return (
    path
      .split(/[/\\]+/u)
      .filter(Boolean)
      .pop() ?? path
  );
}

export function formatRejectedChosenFilesError(
  rejected: readonly { readonly path: string; readonly error: string }[],
  keptCount: number,
): string {
  const first = rejected[0];
  if (!first) return "";
  if (rejected.length === 1 && keptCount === 0) return first.error;
  const names = rejected
    .slice(0, 3)
    .map((item) => chosenFileLeaf(item.path))
    .join(", ");
  const extra = rejected.length > 3 ? ` (+${rejected.length - 3} more)` : "";
  return keptCount > 0
    ? `Skipped ${rejected.length} blocked file(s) (${names}${extra}): ${first.error}`
    : `Blocked ${rejected.length} file(s) (${names}${extra}): ${first.error}`;
}
