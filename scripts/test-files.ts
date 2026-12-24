import { execFileSync } from "node:child_process";
import { chmodSync, lstatSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import {
  hasPrivateMode,
  makeDirectoryPrivate,
  makePrivateFile,
} from "../packages/private-files/src/index.ts";
import { createScratchDirectory } from "./scratch-directory.ts";

// What a test does to a file to break a rule, on each platform. Windows has no mode bits (ADR-0031), so a mode that
// would let others in becomes a grant to Everyone.

const windows = process.platform === "win32";
const everyone = "*S-1-1-0";

const icacls = (...args: string[]) =>
  execFileSync(
    join(process.env.SystemRoot ?? "C:\\Windows", "System32", "icacls.exe"),
    args,
    { stdio: "ignore" },
  );

/** A symbolic link to a folder. Windows keeps those for administrators, but gives everyone a junction, which `lstat` also calls a link. */
export function linkFolder(target: string, path: string) {
  symlinkSync(target, path, windows ? "junction" : "dir");
}

function probeFileLinks() {
  if (!windows) return true;
  const scratch = createScratchDirectory("can-link-");
  try {
    symlinkSync("nowhere", join(scratch.path, "link"), "file");
    return true;
  } catch {
    return false;
  } finally {
    scratch.remove();
  }
}

/** False on Windows without Developer Mode or administrator rights: such an account cannot make a link to a file at all. */
export const canLinkFiles = probeFileLinks();

/** Whether a file is 0600 and a folder 0700, or on Windows whether its access list keeps other accounts out. */
export function isPrivate(path: string) {
  const entry = lstatSync(path);
  return hasPrivateMode(path, entry, entry.isDirectory() ? 0o700 : 0o600);
}

/** `chmod` to a `mode` that lets another account in. */
export function openToOthers(path: string, mode: number) {
  if (windows)
    icacls(path, "/grant", `${everyone}:${mode & 0o022 ? "(M)" : "(R)"}`);
  else chmodSync(path, mode);
}

/** Undoes `openToOthers` for a file. */
export function closeFileToOthers(path: string) {
  makePrivateFile(path);
}

/** Undoes `openToOthers` and `refuseRemoval` for a folder. */
export function closeFolderToOthers(path: string) {
  makeDirectoryPrivate(path);
}

/** Makes every file of a folder impossible to unlink, for its owner too. Returns what undoes it. */
export function refuseRemoval(folder: string): () => void {
  if (!windows) {
    chmodSync(folder, 0o500);
    return () => chmodSync(folder, 0o700);
  }
  icacls(folder, "/deny", `${everyone}:(DC)`, `${everyone}:(OI)(IO)(DE)`);
  return () => icacls(folder, "/remove:d", everyone);
}

/** Makes one file impossible to unlink, for its owner too. macOS and Windows only. */
export function refuseFileRemoval(folder: string, name: string): () => void {
  const path = join(folder, name);
  if (!windows) {
    execFileSync("/usr/bin/chflags", ["uchg", path]);
    return () => execFileSync("/usr/bin/chflags", ["nouchg", path]);
  }
  icacls(folder, "/deny", `${everyone}:(DC)`);
  icacls(path, "/deny", `${everyone}:(DE)`);
  return () => {
    icacls(path, "/remove:d", everyone);
    icacls(folder, "/remove:d", everyone);
  };
}
