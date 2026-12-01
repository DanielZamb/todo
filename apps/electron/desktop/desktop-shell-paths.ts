import { lstatSync, realpathSync, type Stats } from "node:fs";
import {
  dirname,
  extname,
  isAbsolute,
  join,
  normalize,
  parse,
  relative,
  resolve,
  sep,
} from "node:path";
import type {
  AttachmentOpenInput,
  AttachmentRevealInput,
  DesktopShellActionErrorCode,
  DesktopShellActionResult,
  DesktopShellBridge,
  SnapshotRevealInput,
} from "./bridge.ts";
import {
  type BundleApplicationOpener,
  isMarkdownAttachmentPath,
  OBSIDIAN_BUNDLE_ID,
} from "./desktop-shell-opener.ts";

export const MAX_DESKTOP_PATH_BYTES = 4096;
export const MAX_EXTERNAL_URL_BYTES = 4096;

export const SNAPSHOT_ID_PATTERN =
  /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;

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
]);

export const REFUSED_BUNDLE_SEGMENTS: ReadonlySet<string> = new Set([
  ".app",
  ".bundle",
  ".pkg",
  ".workflow",
  ".action",
]);

export function attachmentsRootForDatabase(database: string): string {
  return join(dirname(resolve(database)), "attachments");
}

export function snapshotsRootForDatabase(database: string): string {
  return join(dirname(resolve(database)), "snapshots");
}

export function isHeadlessOrTestShellEnv(
  scratch: boolean,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  return (
    scratch ||
    env.NODE_ENV === "test" ||
    Boolean(env.VITEST) ||
    env.TODO_ELECTRON_DISABLE_OS_SHELL === "1"
  );
}

function hasWhitespaceOrControl(value: string): boolean {
  if (/\s/u.test(value)) return true;
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 31 || code === 127) return true;
  }
  return false;
}

export function validateExternalLinkUrl(
  raw: unknown,
):
  | { readonly ok: true; readonly url: string }
  | Extract<DesktopShellActionResult, { readonly ok: false }> {
  if (
    typeof raw !== "string" ||
    raw.length === 0 ||
    Buffer.byteLength(raw, "utf8") > MAX_EXTERNAL_URL_BYTES ||
    hasWhitespaceOrControl(raw)
  ) {
    return {
      ok: false,
      code: "invalid_url",
      message: "Enter a valid HTTP or HTTPS link without spaces.",
    };
  }
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return {
      ok: false,
      code: "invalid_url",
      message: "Enter a valid HTTP or HTTPS link.",
    };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return {
      ok: false,
      code: "invalid_url",
      message: "Only HTTP and HTTPS links can be opened.",
    };
  }
  if (!parsed.hostname) {
    return {
      ok: false,
      code: "invalid_url",
      message: "Link must include a host name.",
    };
  }
  if (parsed.username !== "" || parsed.password !== "") {
    return {
      ok: false,
      code: "invalid_url",
      message: "Links containing embedded credentials cannot be opened.",
    };
  }
  return { ok: true, url: parsed.href };
}

type ContainedFileSuccess = {
  readonly ok: true;
  readonly path: string;
  readonly stat: Stats;
  readonly canonicalRoot: string;
  readonly relativePath: string;
};

type ContainedFileFailure = Extract<
  DesktopShellActionResult,
  { readonly ok: false }
>;

type LocalFileSuccess = {
  readonly ok: true;
  readonly path: string;
  readonly stat: Stats;
};

function fail(
  code: DesktopShellActionErrorCode,
  message: string,
): ContainedFileFailure {
  return { ok: false, code, message };
}

function hasTraversalSegment(candidate: string): boolean {
  return candidate.split(/[/\\]+/u).includes("..");
}

function strictlyInside(root: string, target: string): string | undefined {
  const rel = relative(root, target);
  if (
    rel === "" ||
    rel === ".." ||
    rel.startsWith(`..${sep}`) ||
    isAbsolute(rel)
  )
    return undefined;
  return rel;
}

function validateCandidatePathInput(
  candidatePath: unknown,
): { readonly ok: true; readonly path: string } | ContainedFileFailure {
  if (
    typeof candidatePath !== "string" ||
    candidatePath.length === 0 ||
    candidatePath.includes("\0") ||
    Buffer.byteLength(candidatePath, "utf8") > MAX_DESKTOP_PATH_BYTES ||
    !isAbsolute(candidatePath)
  ) {
    return fail("invalid_path", "File path must be an absolute path.");
  }
  if (hasTraversalSegment(candidatePath)) {
    return fail(
      "outside_root",
      "Relative parent path segments are not allowed.",
    );
  }
  return { ok: true, path: candidatePath };
}

function isAllowedMacRootSymlink(
  current: string,
  isLast: boolean,
  index: number,
): string | undefined {
  if (isLast || index !== 0 || process.platform !== "darwin") {
    return undefined;
  }
  if (current !== "/var" && current !== "/tmp") return undefined;
  try {
    const resolved = realpathSync(current);
    if (resolved === "/private/var" || resolved === "/private/tmp") {
      return resolved;
    }
  } catch {
    return undefined;
  }
  return undefined;
}

function hasRefusedBundleAncestor(targetPath: string): boolean {
  const rootPrefix = parse(targetPath).root;
  const segments = targetPath
    .slice(rootPrefix.length)
    .split(sep)
    .filter(Boolean);
  for (let index = 0; index < segments.length - 1; index += 1) {
    const segment = segments[index];
    if (
      segment &&
      REFUSED_BUNDLE_SEGMENTS.has(extname(segment).toLowerCase())
    ) {
      return true;
    }
  }
  return false;
}

function walkPathSegments(
  baseDir: string,
  segments: readonly string[],
  options: {
    readonly checkBundleSegments?: boolean;
    readonly allowMacRootSymlinks?: boolean;
  } = {},
): LocalFileSuccess | ContainedFileFailure {
  if (segments.length === 0) {
    return fail("invalid_path", "File path must identify a file.");
  }
  let current = baseDir;
  let leafStat: Stats | undefined;
  for (let index = 0; index < segments.length; index += 1) {
    const segment = segments[index];
    if (!segment || segment === "." || segment === "..") {
      return fail("outside_root", "Invalid path segment.");
    }
    const isLast = index === segments.length - 1;
    if (
      options.checkBundleSegments &&
      !isLast &&
      REFUSED_BUNDLE_SEGMENTS.has(extname(segment).toLowerCase())
    ) {
      return fail(
        "executable_refused",
        "Executable or application bundles cannot be opened.",
      );
    }
    current = join(current, segment);
    const entry = lstatSync(current, { throwIfNoEntry: false });
    if (!entry) return fail("not_found", "File no longer exists.");
    if (entry.isSymbolicLink()) {
      const macRoot = options.allowMacRootSymlinks
        ? isAllowedMacRootSymlink(current, isLast, index)
        : undefined;
      if (macRoot) {
        current = macRoot;
        continue;
      }
      return fail(
        "symlink_refused",
        "Symbolic links cannot be opened or revealed.",
      );
    }
    if (isLast) {
      if (!entry.isFile()) {
        return fail("invalid_path", "Target must be a regular file.");
      }
      leafStat = entry;
    } else if (!entry.isDirectory()) {
      return fail("invalid_path", "Parent path is not a directory.");
    }
  }
  if (!leafStat) return fail("not_found", "File no longer exists.");
  return { ok: true, path: current, stat: leafStat };
}

export function resolveContainedFile(
  rootDir: string,
  candidatePath: unknown,
  options: { readonly checkBundleSegments?: boolean } = {},
): ContainedFileSuccess | ContainedFileFailure {
  const validated = validateCandidatePathInput(candidatePath);
  if (!validated.ok) return validated;

  const rootStat = lstatSync(rootDir, { throwIfNoEntry: false });
  if (!rootStat) return fail("not_found", "Managed folder does not exist yet.");
  if (rootStat.isSymbolicLink()) {
    return fail("symlink_refused", "Symbolic link folders are not allowed.");
  }
  if (!rootStat.isDirectory()) {
    return fail("outside_root", "Managed folder is not a directory.");
  }

  const canonicalRoot = realpathSync(rootDir);
  const resolvedRoot = resolve(rootDir);
  const normalizedCandidate = normalize(validated.path);

  let lexicalRel = strictlyInside(canonicalRoot, normalizedCandidate);
  if (
    lexicalRel === undefined &&
    canonicalRoot !== resolvedRoot &&
    realpathSync(dirname(resolvedRoot)) === dirname(canonicalRoot)
  ) {
    lexicalRel = strictlyInside(resolvedRoot, normalizedCandidate);
  }
  if (lexicalRel === undefined) {
    return fail("outside_root", "File lies outside the permitted Todo folder.");
  }

  const segments = lexicalRel.split(sep).filter(Boolean);
  const walked = walkPathSegments(canonicalRoot, segments, {
    ...(options.checkBundleSegments === undefined
      ? {}
      : { checkBundleSegments: options.checkBundleSegments }),
  });
  if (!walked.ok) return walked;

  const realTarget = realpathSync(walked.path);
  const realRel = strictlyInside(canonicalRoot, realTarget);
  if (realRel === undefined) {
    return fail(
      "outside_root",
      "File resolves outside the permitted Todo folder.",
    );
  }

  return {
    ok: true,
    path: realTarget,
    stat: walked.stat,
    canonicalRoot,
    relativePath: realRel,
  };
}

/** Resolves an existing regular local Attachment file in-place without symlink, bundle, or executable hazards. */
export function resolveLocalAttachmentPath(
  candidatePath: unknown,
  options: { readonly checkExecutable: boolean },
): LocalFileSuccess | ContainedFileFailure {
  const validated = validateCandidatePathInput(candidatePath);
  if (!validated.ok) return validated;

  const normalized = normalize(validated.path);
  const rootPrefix = parse(normalized).root;
  const segments = normalized
    .slice(rootPrefix.length)
    .split(sep)
    .filter(Boolean);
  const walked = walkPathSegments(rootPrefix, segments, {
    checkBundleSegments: true,
    allowMacRootSymlinks: true,
  });
  if (!walked.ok) return walked;

  let realTarget: string;
  try {
    realTarget = realpathSync(walked.path);
  } catch {
    return fail("not_found", "File no longer exists.");
  }

  if (hasRefusedBundleAncestor(realTarget)) {
    return fail(
      "executable_refused",
      "Executable or application bundles cannot be opened.",
    );
  }

  const extension = extname(realTarget).toLowerCase();
  if (REFUSED_EXECUTABLE_EXTENSIONS.has(extension)) {
    return fail(
      "executable_refused",
      "Executable files, scripts, and bundles cannot be opened.",
    );
  }
  if (options.checkExecutable && (walked.stat.mode & 0o111) !== 0) {
    return fail("executable_refused", "Executable files cannot be opened.");
  }
  return { ok: true, path: realTarget, stat: walked.stat };
}

export function resolveContainedSnapshotPath(
  database: string,
  input: SnapshotRevealInput,
): ContainedFileSuccess | ContainedFileFailure {
  if (!SNAPSHOT_ID_PATTERN.test(input.id)) {
    return {
      ok: false,
      code: "invalid_path",
      message: "Snapshot id must be a UUID.",
    };
  }
  const snapshotsRoot = snapshotsRootForDatabase(database);
  const expectedFile = `${input.id}.sqlite`;
  const candidate = join(snapshotsRoot, expectedFile);
  const pinned = resolveContainedFile(snapshotsRoot, candidate);
  if (!pinned.ok) return pinned;
  if (pinned.relativePath !== expectedFile) {
    return {
      ok: false,
      code: "outside_root",
      message: "Snapshot file path is invalid.",
    };
  }

  if (input.path !== undefined) {
    const provided = resolveContainedFile(snapshotsRoot, input.path);
    if (!provided.ok) return provided;
    if (
      provided.relativePath !== expectedFile ||
      provided.path !== pinned.path
    ) {
      return {
        ok: false,
        code: "outside_root",
        message: "Snapshot path must match its Snapshot database file.",
      };
    }
  }
  return pinned;
}

export type DesktopShellExecutors = {
  readonly database: string;
  openPath(path: string): Promise<string>;
  showItemInFolder(path: string): Promise<void> | void;
  openExternal(url: string): Promise<void>;
  readonly bundleOpener?: BundleApplicationOpener | undefined;
};

export function createDesktopShellActions({
  database,
  openPath,
  showItemInFolder,
  openExternal,
  bundleOpener,
}: DesktopShellExecutors): DesktopShellBridge {
  return {
    async openAttachment(
      input: AttachmentOpenInput,
    ): Promise<DesktopShellActionResult> {
      if (input.kind === "link") {
        const validUrl = validateExternalLinkUrl(input.url);
        if (!validUrl.ok) return validUrl;
        try {
          await openExternal(validUrl.url);
          return { ok: true };
        } catch {
          return {
            ok: false,
            code: "failed",
            message: "Could not open link.",
          };
        }
      }

      // Enforce all validation, symlink, existence, and executable refusals before any app lookup.
      const resolved = resolveLocalAttachmentPath(input.path, {
        checkExecutable: true,
      });
      if (!resolved.ok) return resolved;

      if (bundleOpener && isMarkdownAttachmentPath(resolved.path)) {
        const bundleResult = await bundleOpener.openWithBundleId(
          OBSIDIAN_BUNDLE_ID,
          resolved.path,
        );
        if (bundleResult.kind === "opened") return { ok: true };
        if (bundleResult.kind === "failed") {
          return {
            ok: false,
            code: "failed",
            message: bundleResult.message,
          };
        }
      }

      try {
        const err = await openPath(resolved.path);
        if (typeof err === "string" && err.length > 0) {
          return {
            ok: false,
            code: "failed",
            message: "Could not open Attachment.",
          };
        }
        return { ok: true };
      } catch {
        return {
          ok: false,
          code: "failed",
          message: "Could not open Attachment.",
        };
      }
    },

    async revealAttachment(
      input: AttachmentRevealInput,
    ): Promise<DesktopShellActionResult> {
      if (input.kind !== "file" && input.kind !== "image") {
        return {
          ok: false,
          code: "invalid_path",
          message: "Links cannot be revealed in Finder.",
        };
      }
      const resolved = resolveLocalAttachmentPath(input.path, {
        checkExecutable: false,
      });
      if (!resolved.ok) return resolved;
      try {
        await showItemInFolder(resolved.path);
        return { ok: true };
      } catch {
        return {
          ok: false,
          code: "failed",
          message: "Could not reveal Attachment in Finder.",
        };
      }
    },

    async revealSnapshot(
      input: SnapshotRevealInput,
    ): Promise<DesktopShellActionResult> {
      const resolved = resolveContainedSnapshotPath(database, input);
      if (!resolved.ok) return resolved;
      try {
        await showItemInFolder(resolved.path);
        return { ok: true };
      } catch {
        return {
          ok: false,
          code: "failed",
          message: "Could not reveal Snapshot in Finder.",
        };
      }
    },
  };
}
