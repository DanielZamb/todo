import { isAbsolute, normalize, sep } from "node:path";

/** A path with `/` between its parts. On Windows both separators name the same file, and Node writes the other one. */
export const slashed = (path: string) =>
  sep === "\\" ? path.replaceAll("\\", "/") : path;

/** Whether a path is absolute and has no `.`, `..` or empty part, whichever separator it was written with. */
export const isPlainPath = (path: string) =>
  isAbsolute(path) && slashed(normalize(path)) === slashed(path);

/** Whether a plain path is below `root`. */
export const isInside = (root: string, path: string) =>
  isPlainPath(path) && slashed(path).startsWith(`${slashed(root)}/`);

/**
 * Whether a part of the path is one of the Owner's Todo folders, which no run may touch. Windows ignores case, and
 * drops the dots and spaces a name ends with.
 */
export function namesTodoFolder(path: string) {
  const parts = normalize(path).split(/[\\/]/u);
  const name = (part: string) =>
    sep === "\\" ? part.toLowerCase().replace(/[. ]+$/u, "") : part;
  return parts.some((part) => /^\.todo(?:$|-cli)/u.test(name(part)));
}
