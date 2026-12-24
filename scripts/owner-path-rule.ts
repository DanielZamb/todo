// The path half of the owner-folder guard (STANDING-ORDERS section 4; P1 b3cc2cc2): the Read, Edit, MultiEdit, Write,
// NotebookEdit, LS, Glob and Grep tools must not name or reach the owner's real-home Todo folders (`~/.todo-cli` with any
// suffix, and `~/.todo`). `scripts/guard-bash.ts` routes every matched tool that is not Bash here and builds the refusal.
//
// Text only. No stat, realpath or exists call is ever made on a path the tool gave: a check that touched the folder to
// prove it was not touching it would be the thing the rule forbids. What the text can say:
//   - a home form (`~`, `~/x`, `~name/x` for the account's own user, `$HOME/x`, `${HOME...}/x`) expands to each real home;
//     a relative path resolves against the hook's cwd; `.` `..` and repeated slashes are walked left to right, so a walk
//     that enters a protected folder and comes back out (`<home>/.todo-cli/../x`) is still a visit;
//   - the compare ignores case (APFS does) and a leading /System/Volumes/Data (a second spelling of the same path);
//   - a path is refused when it passes through `<home>/<folder>`: the folder segment is `folderSource`, anchored.
// Glob and Grep search recursively and include hidden entries, so a search ROOT that is a real home or one of its
// ancestors (`/`, `/Users`, `~`) reaches the folders without naming them and is refused too. A Glob pattern resolves
// against its root; its literal root (the segments before the first `* ? [ {`) is what is tested.
//
// Fields read: file_path (Read, Edit, MultiEdit, Write), notebook_path (NotebookEdit), path (LS), path and pattern
// (Glob), path, glob and pattern (Grep: `glob` and `pattern` are text, tested only for a home form followed by a
// folder, so a bare `\.todo-cli` content search in the repo passes). Content fields are never read. A missing or
// non-string field passes.
//
// Cost: every Read, Glob and Grep in the repository goes through the hook, so the real homes (a node child) are asked
// for only when the input could match: the text holds `.todo` (any case), a home form is a root, or a root is `/`,
// `/Users`, a user's home directory, a path under /System, or an ancestor of $HOME.
//
// Known gaps, which only the standing order covers: a symlink or hard link into the folder, a `cd` in an earlier Bash call
// followed by a relative path (the hook's cwd is the session's, not the shell's), a `..` after a wildcard segment (it
// cancels that segment, as for one match), and an environment variable other than HOME in a path.

import { posix } from "node:path";
import { folderSource } from "./owner-folder-rule.ts";

export type PathEnv = {
  readonly cwd: string;
  /** The real homes. A node child: asked for only when the input could match. */
  readonly homes: () => readonly string[];
  /** $HOME as the hook sees it: the one home known without a spawn. */
  readonly envHome: string;
  /** The Bash rule's text test: a home form followed by a folder. */
  readonly names: (text: string) => boolean;
};

type Kind = "path" | "root" | "glob" | "text";
type Field = { readonly name: string; readonly kind: Kind };

const FILE: readonly Field[] = [{ name: "file_path", kind: "path" }];
const FIELDS: Readonly<Record<string, readonly Field[]>> = {
  Read: FILE,
  Edit: FILE,
  MultiEdit: FILE,
  Write: FILE,
  NotebookEdit: [{ name: "notebook_path", kind: "path" }],
  LS: [{ name: "path", kind: "path" }],
  Glob: [
    { name: "path", kind: "root" },
    { name: "pattern", kind: "glob" },
  ],
  Grep: [
    { name: "path", kind: "root" },
    { name: "glob", kind: "text" },
    { name: "pattern", kind: "text" },
  ],
};

/** The tools this rule reads. */
export const pathTools: readonly string[] = Object.keys(FIELDS);

const protectedName = new RegExp(`^${folderSource}`, "i");
const wildcard = /[*?[{]/;
const homeForm = /^(?:~([^/]*)|\$HOME\b|\$\{HOME[^}]*\})(?=\/|$)/;
const dataVolume = "/system/volumes/data";

const fold = (text: string): string => text.toLowerCase();
const plain = (path: string): string => {
  const folded = fold(path);
  if (folded === dataVolume) return "/";
  return folded.startsWith(`${dataVolume}/`)
    ? folded.slice(dataVolume.length)
    : folded;
};

// Every position the text walks through, left to right, and the literal root it ends on.
const walk = (
  start: string,
  rest: string,
  globs: boolean,
): { steps: string[]; root: string } => {
  const stack = start.split("/").filter((segment) => segment !== "");
  const steps: string[] = [];
  let literal = stack.length;
  for (const segment of rest.split("/")) {
    if (segment === "" || segment === ".") continue;
    if (segment === "..") {
      stack.pop();
      literal = Math.min(literal, stack.length);
      continue;
    }
    stack.push(segment);
    if (literal === stack.length - 1 && !(globs && wildcard.test(segment))) {
      literal = stack.length;
      steps.push(`/${stack.join("/")}`);
    }
  }
  return { steps, root: `/${stack.slice(0, literal).join("/")}` };
};

// A step that passes through `<home>/<protected folder>`.
const inside = (step: string, homes: readonly string[]): boolean => {
  const where = plain(step);
  return homes.some((home) => {
    const base = plain(home);
    if (!where.startsWith(`${base}/`)) return false;
    return protectedName.test(
      where.slice(base.length + 1).split("/", 1)[0] ?? "",
    );
  });
};

// The root is a home or one of its ancestors: a recursive search from it reaches the folders.
const covers = (root: string, homes: readonly string[]): boolean => {
  const where = plain(root);
  return homes.some((home) => {
    const base = plain(home);
    return where === "/" || base === where || base.startsWith(`${where}/`);
  });
};

// A root that could be a home or an ancestor, without asking for the real homes.
const mayCover = (root: string, envHome: string): boolean => {
  const where = plain(root);
  const base = plain(envHome);
  return (
    where === "/" ||
    // On Windows a drive comes first: `/c`, `/c/users`.
    /^\/(?:[a-z]|(?:[a-z]\/)?users(?:\/[^/]+)?|system(?:\/.*)?)$/.test(where) ||
    (base !== "" && (base === where || base.startsWith(`${where}/`)))
  );
};

type Reading = { readonly start: string; readonly rest: string };

// The absolute readings of a path text: a home form gives one per real home (a spawn, asked for here).
const readings = (text: string, base: string, env: PathEnv): Reading[] => {
  const form = homeForm.exec(text);
  if (form === null)
    return text.startsWith("/")
      ? [{ start: "", rest: text }]
      : [{ start: base, rest: text }];
  const name = form[1];
  return env
    .homes()
    .filter(
      (home) =>
        name === undefined ||
        name === "" ||
        fold(posix.basename(home)) === fold(name),
    )
    .map((home) => ({ start: home, rest: text.slice(form[0].length) }));
};

const hasFolderText = (text: string): boolean => /\.todo/i.test(text);

// The alternatives of the first `{a,b}` in a glob, recursively and bounded: `{<home>/<folder>,/tmp}/x` is two roots.
const expandBraces = (text: string, left = 32): string[] => {
  const open = text.indexOf("{");
  if (open === -1 || left <= 1) return [text];
  let depth = 0;
  const cuts: number[] = [open];
  for (let i = open; i < text.length; i += 1) {
    const char = text.charAt(i);
    if (char === "{") depth += 1;
    else if (char === "}") {
      depth -= 1;
      if (depth === 0) {
        cuts.push(i);
        const head = text.slice(0, open);
        const tail = text.slice(i + 1);
        const out: string[] = [];
        for (let k = 0; k < cuts.length - 1; k += 1) {
          const from = (cuts[k] ?? 0) + 1;
          const to = cuts[k + 1] ?? text.length;
          out.push(
            ...expandBraces(
              head + text.slice(from, to) + tail,
              left - out.length,
            ),
          );
        }
        return out.length > 0 && out.length <= left ? out : [text];
      }
    } else if (char === "," && depth === 1) cuts.push(i);
  }
  return [text];
};

// Whether one field's text names or reaches a protected folder.
const refuses = (
  kind: Kind,
  text: string,
  base: string,
  env: PathEnv,
): boolean => {
  if (kind === "text") return hasFolderText(text) && env.names(text);
  const named = hasFolderText(text);
  // Only a Glob or a Grep searches recursively, so only their roots can reach a folder whose name the text does not hold:
  // a Read of a directory is an error, not a listing.
  const searches = kind === "root" || kind === "glob";
  if (!named && !searches) return false;
  const homeFormed = homeForm.test(text);
  const alternatives = kind === "glob" ? expandBraces(text) : [text];
  for (const { start, rest } of alternatives.flatMap((each) =>
    readings(each, base, env),
  )) {
    const { steps, root } = walk(start, rest, kind === "glob");
    if (!named && !homeFormed && !mayCover(root, env.envHome)) continue;
    const homes = env.homes();
    if (steps.some((step) => inside(step, homes))) return true;
    if (searches && covers(root, homes)) return true;
  }
  return false;
};

/** Whether the tool call names or reaches a protected folder. A tool or a field this rule does not read passes. */
export const ownerPathRefusal = (
  tool: string,
  input: unknown,
  env: PathEnv,
): boolean => {
  const fields = FIELDS[tool];
  if (fields === undefined || typeof input !== "object" || input === null)
    return false;
  const given = input as Record<string, unknown>;
  const text = (name: string): string | undefined => {
    const value = given[name];
    return typeof value === "string" && value !== "" ? value : undefined;
  };
  // The directory a Glob or a Grep searches, and what a relative Glob pattern resolves against.
  const searched = text("path");
  const root = searched === undefined ? env.cwd : resolveBase(searched, env);
  for (const { name, kind } of fields) {
    const value = text(name);
    if (value === undefined) continue;
    const base = kind === "glob" ? root : env.cwd;
    if (refuses(kind, value, base, env)) return true;
  }
  // A search with no path starts at the cwd.
  if (
    searched === undefined &&
    (tool === "Glob" || tool === "Grep") &&
    refuses("root", ".", env.cwd, env)
  )
    return true;
  return false;
};

// The absolute directory a search path names, for resolving a relative pattern; a home form that cannot be read as one
// (no real home) falls back to the text itself.
const resolveBase = (text: string, env: PathEnv): string => {
  const form = homeForm.exec(text);
  if (form === null) return posix.resolve(env.cwd, text);
  const home = env.homes()[0];
  return home === undefined
    ? text
    : posix.resolve(home, `.${text.slice(form[0].length)}`);
};
