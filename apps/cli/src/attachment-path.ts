import { resolve } from "node:path";

/** A path of a Windows drive looks like a URI whose scheme is one letter, and no such scheme exists. */
export const isDrivePath = (value: string) => /^[a-z]:[\\/]/iu.test(value);

/**
 * The whole path of an attached file. The file is on the computer of the server, so a path that is whole on some system
 * stays as it was typed for a remote host.
 */
export function attachedPath(value: string, remote?: string) {
  const isWhole =
    isDrivePath(value) || (remote !== undefined && value.startsWith("/"));
  return isWhole && (remote !== undefined || process.platform !== "win32")
    ? value
    : resolve(value);
}
