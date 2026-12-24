// P2 026f04a4: the part of scripts/guard-bash.ts that reads a command for `bun <script>` (STANDING-ORDERS section 6).
//
// Bun auto-installs a bare import it cannot find when no `node_modules` folder is above the script, and that is a request to
// the package registry. A script inside the workspace resolves from the pinned `node_modules`, so the rule is: a Bun script
// outside the repository runs only with `--no-install`. On 2026-11-22 14:53 a probe run from a session scratchpad made a registry
// request; the repository's `bunfig.toml` (`[install] auto = "disable"`, checked by harness/test/guard-bun.test.ts) is the second
// measure, and covers a run whose working directory is the repository root.
//
// Pure text: nothing the command names is statted, resolved by the filesystem or run. Pure functions of (command, cwd, root,
// home), so the table test needs no scratch folder. The caller removes heredoc bodies first.
//
// Reads: `bun <file>`, `bun run <file>`, `bun -e <code>` (and --eval, -p, --print: they resolve from the working directory), a
// `bun <name>` or `bun run <name>` that is no path (a package script of the working directory), behind env assignments, the wrappers in
// LAUNCHERS (`env`, `timeout 60`, `sudo`...), `pnpm [--dir x] exec`, and `perl -e '... exec @ARGV' bun ...`. A leading `cd <dir>` in an
// earlier segment of the same command moves the working directory for the segments after it. Flags before the script count: `--no-install`,
// and `--cwd <dir>` moves the working directory. A flag after the script belongs to the script, so `bun x.ts --no-install` is refused.
// A path that holds an expansion the guard cannot resolve (`$TMPDIR/x.ts`, `"$(mktemp -d)/x.ts"`) counts as outside, so it is refused:
// `~`, `$HOME` and `${HOME}` are resolved.
//
// Passes: any Bun subcommand that is no script run (`install`, `test`, `build`, `pm`, `x`...), a script whose resolved path is inside the
// repository, and `bun` as an argument of another command (`grep bun f`, `echo bun x.ts`, a commit message).
// Known gaps, which only the standing order covers: a `bun` inside `$(...)` or backticks in double quotes, `bash -c 'bun ...'` and
// `sh script.sh` bodies, a symlink inside the repository that points out, a `cd` inside a subshell that is taken to hold for the rest
// of the command, and a `cd` whose path is computed (it is taken to leave the repository).

import { posix } from "node:path";

export const BUN_REASON =
  "Refused by scripts/guard-bash.ts: this command runs a Bun script from outside the repository without --no-install (STANDING-ORDERS section 6). Bun auto-installs a bare import it cannot find, and that is a request to the package registry. Put a throwaway probe in a git-ignored .scratch folder inside the workspace, or pass --no-install before the script.";

const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;
const KEYWORDS = new Set([
  "!",
  "{",
  "}",
  "if",
  "then",
  "elif",
  "else",
  "do",
  "while",
  "until",
]);
const LAUNCHERS = new Set([
  "builtin",
  "caffeinate",
  "command",
  "doas",
  "env",
  "exec",
  "gtimeout",
  "lockf",
  "nice",
  "nohup",
  "setsid",
  "sudo",
  "time",
  "timeout",
  "xargs",
]);
const PACKAGE_MANAGERS = new Set(["npm", "pnpm", "yarn"]);
// Bun subcommands that are not a script run. `run` is read on its own.
const SUBCOMMANDS = new Set([
  "a",
  "add",
  "audit",
  "build",
  "c",
  "completions",
  "create",
  "exec",
  "feedback",
  "help",
  "i",
  "info",
  "init",
  "install",
  "link",
  "outdated",
  "patch",
  "pm",
  "publish",
  "remove",
  "repl",
  "rm",
  "test",
  "unlink",
  "update",
  "upgrade",
  "why",
  "x",
]);
// Bun's own flags that take the next word as their value.
const VALUE_FLAGS = new Set([
  "--conditions",
  "--config",
  "--cwd",
  "--define",
  "--env-file",
  "--filter",
  "--import",
  "--install",
  "--loader",
  "--main-fields",
  "--port",
  "--preload",
  "--tsconfig-override",
  "-F",
  "-c",
  "-d",
  "-l",
  "-r",
]);
const EVAL_FLAGS = new Set(["-e", "--eval", "-p", "--print"]);
const SCRIPT_FILE = /\.(?:[cm]?[jt]sx?)$/;

const base = (word: string): string => word.split("/").pop() ?? word;

/** The command split into segments of words: quotes removed, operators, comments and substitutions as boundaries. */
export const commandWords = (command: string): string[][] => {
  const text = command.replace(/\\\r?\n/g, " ");
  const segments: string[][] = [];
  let words: string[] = [];
  let word: string | undefined;
  const endWord = () => {
    if (word !== undefined) words.push(word);
    word = undefined;
  };
  const endSegment = () => {
    endWord();
    if (words.length > 0) segments.push(words);
    words = [];
  };
  for (let i = 0; i < text.length; i += 1) {
    const c = text.charAt(i);
    if (c === "'") {
      const end = text.indexOf("'", i + 1);
      const stop = end === -1 ? text.length : end;
      word = (word ?? "") + text.slice(i + 1, stop);
      i = stop;
    } else if (c === '"') {
      let inner = "";
      let j = i + 1;
      while (j < text.length && text.charAt(j) !== '"') {
        // Inside double quotes a backslash escapes only these; before any other character it is itself.
        if (text.charAt(j) === "\\" && /[$`"\\]/.test(text.charAt(j + 1)))
          j += 1;
        inner += text.charAt(j);
        j += 1;
      }
      word = (word ?? "") + inner;
      i = j;
    } else if (c === "\\") {
      word = (word ?? "") + text.charAt(i + 1);
      i += 1;
    } else if (c === "#" && word === undefined) {
      const end = text.indexOf("\n", i);
      i = end === -1 ? text.length : end - 1;
    } else if (c === " " || c === "\t" || c === "\r") {
      endWord();
    } else if (/[;&|\n()`]/.test(c)) {
      endSegment();
    } else {
      word = (word ?? "") + c;
    }
  }
  endSegment();
  return segments;
};

/** The words after the `bun` a segment runs, or `undefined` when it runs none. */
const bunArguments = (words: readonly string[]): string[] | undefined => {
  let k = 0;
  const skipPrefix = () => {
    while (
      k < words.length &&
      (ASSIGNMENT.test(words[k] ?? "") || KEYWORDS.has(words[k] ?? ""))
    )
      k += 1;
  };
  skipPrefix();
  const head = base(words[k] ?? "");
  if (head === "bun") return words.slice(k + 1);
  const after = (from: number) =>
    words.findIndex((word, n) => n >= from && base(word) === "bun");
  if (LAUNCHERS.has(head)) {
    const at = after(k + 1);
    return at === -1 ? undefined : words.slice(at + 1);
  }
  if (PACKAGE_MANAGERS.has(head)) {
    const exec = words.findIndex((word, n) => n > k && word === "exec");
    const at = exec === -1 ? -1 : after(exec + 1);
    return at === -1 ? undefined : words.slice(at + 1);
  }
  if (head === "perl") {
    const code = words.findIndex((word) => word.includes("exec @ARGV"));
    const at = code === -1 ? -1 : after(code + 1);
    return at === -1 ? undefined : words.slice(at + 1);
  }
  return undefined;
};

type Context = {
  readonly root: string;
  readonly home: string;
  /** The one spelling of a path that this platform has several of; Windows writes a folder with either separator and any case. */
  readonly spell: (path: string) => string;
};

const unresolved = (word: string): boolean =>
  /`|\$\(/.test(word) || /\$(?!\{?HOME\b)/.test(word);

/** `text` as an absolute path, resolved against `cwd` by its text alone, or `undefined` when it holds an expansion not known. */
const resolveText = (
  text: string,
  cwd: string | undefined,
  context: Context,
): string | undefined => {
  if (unresolved(text)) return undefined;
  const home = context.home;
  const expanded = context.spell(
    text
      .replace(/^~(?=\/|$)/, home)
      .replace(/^\$HOME(?=\/|$)/, home)
      .replace(/^\$\{HOME\}(?=\/|$)/, home),
  );
  if (expanded.startsWith("/")) return posix.normalize(expanded);
  return cwd === undefined ? undefined : posix.resolve(cwd, expanded);
};

const inside = (path: string | undefined, root: string): boolean =>
  path !== undefined && (path === root || path.startsWith(`${root}/`));

/** Whether `args`, the words after one `bun`, run a script from outside the repository without `--no-install`. */
const refusesRun = (
  args: readonly string[],
  cwd: string | undefined,
  context: Context,
): boolean => {
  let noInstall = false;
  let runCwd = cwd;
  let seenRun = false;
  let target: string | undefined;
  let location: string | undefined;
  for (let n = 0; n < args.length; n += 1) {
    const word = args[n] ?? "";
    if (word === "--no-install") noInstall = true;
    else if (word === "--cwd" || word.startsWith("--cwd=")) {
      if (word === "--cwd") n += 1;
      const value = word === "--cwd" ? (args[n] ?? "") : word.slice(6);
      runCwd = resolveText(value, runCwd, context);
    } else if (EVAL_FLAGS.has(word)) {
      n += 1;
      location = "cwd";
      break;
    } else if (VALUE_FLAGS.has(word)) n += 1;
    else if (word.startsWith("-")) continue;
    else if (!seenRun && word === "run") seenRun = true;
    else if (!seenRun && SUBCOMMANDS.has(word)) return false;
    else {
      target = word;
      break;
    }
  }
  if (noInstall) return false;
  if (location === undefined && target === undefined) return false;
  const isFile =
    target !== undefined &&
    (target.includes("/") ||
      SCRIPT_FILE.test(target) ||
      target.startsWith("~") ||
      target.startsWith("$"));
  const path =
    target !== undefined && isFile
      ? resolveText(target, runCwd, context)
      : runCwd;
  return !inside(path, context.root);
};

/** `undefined` when the command runs no Bun script from outside the repository, or the reason it is refused. */
export const bunScriptRefusal = (
  command: string,
  cwd: string,
  root: string,
  home: string,
  spell: (path: string) => string = (path) => path,
): string | undefined => {
  const context: Context = {
    root: spell(root).replace(/\/+$/, ""),
    home: spell(home),
    spell,
  };
  let where: string | undefined = spell(cwd);
  for (const words of commandWords(command)) {
    let k = 0;
    while (k < words.length && ASSIGNMENT.test(words[k] ?? "")) k += 1;
    if (words[k] === "cd") {
      const to = words[k + 1];
      where =
        to === undefined
          ? context.home
          : to === "-"
            ? undefined
            : resolveText(to, where, context);
      continue;
    }
    const args = bunArguments(words);
    if (args !== undefined && refusesRun(args, where, context))
      return BUN_REASON;
  }
  return undefined;
};
