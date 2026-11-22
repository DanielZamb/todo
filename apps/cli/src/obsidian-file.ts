import { lstatSync, realpathSync } from "node:fs";
import {
  basename,
  dirname,
  isAbsolute,
  join,
  relative,
  resolve,
  sep,
} from "node:path";
import { invalidArgs } from "./output.ts";

const canonicalPath = (path: string): string => {
  if (lstatSync(path, { throwIfNoEntry: false })) return realpathSync(path);
  return join(canonicalPath(dirname(path)), basename(path));
};

function contains(parent: string, child: string) {
  const path = relative(parent, child);
  return path !== ".." && !path.startsWith(`..${sep}`) && !isAbsolute(path);
}

export function obsidianDestination(vault: string, file: string) {
  if (!vault.trim()) throw invalidArgs("--vault is required");
  const root = resolve(vault);
  const path = resolve(root, file);
  const refuse = () =>
    invalidArgs("--file must stay inside the canonical vault");
  if (isAbsolute(file) || !contains(root, path)) throw refuse();

  let canonicalRoot: string;
  let canonicalTarget: string;
  try {
    canonicalRoot = canonicalPath(root);
    canonicalTarget = canonicalPath(path);
  } catch {
    throw refuse();
  }
  if (!contains(canonicalRoot, canonicalTarget)) throw refuse();
  return { path, canonicalTarget };
}
