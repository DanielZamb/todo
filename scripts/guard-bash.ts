// PreToolUse hook for Claude Code's Bash tool, and (P1 b3cc2cc2) for Read, Edit, MultiEdit, Write, NotebookEdit, LS,
// Glob and Grep, registered in .claude/settings.json. Bash is read as described below; every other matched tool goes to
// scripts/owner-path-rule.ts, which refuses a path that names or reaches the owner's real-home Todo folders.
//
// It refuses a deletion (rm, rmdir or unlink) that shares its command line with
// anything else: `;`, `&&`, `||`, `|`, `&`, a newline, `$(` or a backtick. The
// repository's deletion rule asks for each deletion to be its own command, on
// literal paths. Twice on 2026-11-22 a worker's suite launch carried a stray
// `rm -f /dev/null` between other commands; only the file's owner saved it.
//
// Passes: a standalone rm or rmdir on literal paths (redirections and line
// continuations included), `sh scripts/remove-scratch.sh <dir> <prefix>`, and
// `git rm`. Quoted text, heredoc bodies and comments are not read as commands,
// so a commit message that mentions rm passes. A deletion whose own arguments
// hold `$(` or a backtick, even inside double quotes, is refused.
//
// This is a backstop, not the rule. The deletion rule still binds where the
// guard cannot see: `bash -c 'rm x; ls'` and `echo "$(rm x)"` pass it.
//
// It also refuses any recursive `rm`, alone or in a compound (STANDING-ORDERS section 10; P2 8e5e19ca): `-r`, `-R`, `--recursive` and
// every short form that holds them. A build folder goes through `sh scripts/remove-scratch.sh <dir> <prefix>`, a compiled file through
// `rm` on its literal absolute path with no -r. The rule, how it reads quoted and escaped words, what it passes and its gaps are in
// scripts/recursive-rm-rule.ts. It runs before the deletion rule above, so `ls; rm -rf x` gets this reason.
//
// It also refuses a Bash command that runs a Bun script from outside the repository without `--no-install`
// (STANDING-ORDERS section 6; P2 026f04a4): Bun auto-installs a bare import it cannot find, and that is a registry request. The
// rule, what it reads and its gaps are in scripts/bun-script-rule.ts; the second measure is `[install] auto = "disable"` in the
// repository's bunfig.toml, which Bun reads from the working directory only. Heredoc bodies are not read as commands.
//
// It also refuses any command whose text names the owner's real-home Todo
// folders (STANDING-ORDERS section 4; P1 ba1339c6): `~/.todo-cli`, `~/.todo`,
// `$HOME/` or `${HOME}/` followed by either, and the account's own home path
// followed by either. The whole text is read: quotes, heredocs and comments are
// not masked, so a commit message or an echo that names them is refused too, and
// `HOME=<scratch> ls ~/.todo` is refused because the guard cannot prove what `~`
// expands to. Passes: paths under a scratch root, `.todo-routing`, `.todos`, a
// bare `.todo-cli` with no real-home prefix. Known gaps, which only the
// standing order covers: `cd ~ && ls .todo-cli`, `ls $(echo ~)/.todo-cli`,
// `d=.todo-cli; ls ~/$d`. The path tools' own gaps are in owner-path-rule.ts: a
// symlink into the folder, a `cd` followed by a relative path, an environment
// variable other than HOME.
//
// Exit 2 blocks the call and shows the reason to the agent. The guard fails
// open: unreadable hook input, a missing tool name, a non-object input and a
// non-string field exit 0; a crash exits 1 and a missing bun or a missing script
// gives a non-2 exit, and Claude Code treats none of those as a block.
//
// Recovering from a broken guard: a guard that crashes blocks nothing. One that
// wrongly refuses blocks only the matched tools, and Bash stays usable, so from a
// Bash call run `git checkout <good commit> -- .claude/settings.json` (the
// matcher goes back to `Bash`) or `git revert` the commit that extended the
// matcher. Claude Code reads the hooks at session start, so a running session
// keeps the broken matcher until it is restarted.

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { userInfo } from "node:os";
import { dirname } from "node:path";
import { bunScriptRefusal } from "./bun-script-rule.ts";
import { folderSource } from "./owner-folder-rule.ts";
import { ownerPathRefusal, pathTools } from "./owner-path-rule.ts";
import { recursiveRmRefusal } from "./recursive-rm-rule.ts";

const DELETERS = new Set(["rm", "rmdir", "unlink"]);
const WRAPPERS = new Set([
  "builtin",
  "command",
  "doas",
  "env",
  "exec",
  "nice",
  "nohup",
  "sudo",
  "time",
  "xargs",
]);
const FIND_EXEC = new Set(["-exec", "-execdir", "-ok", "-okdir"]);

export const REASON =
  "Refused by scripts/guard-bash.ts: a deletion (rm, rmdir or unlink) shares this command with other commands (;, &&, ||, |, &, a newline, $( or a backtick). Run each deletion as its own Bash call on literal paths, or use `sh scripts/remove-scratch.sh <dir> <prefix>`. `git rm` is allowed.";

export const OWNER_REASON =
  "Refused by scripts/guard-bash.ts: this command names the owner's real-home Todo folder (the legacy ~/.todo-cli or the future ~/.todo, STANDING-ORDERS section 4). No command names it, not even to list, stat or check it unchanged; the section 5 controls are the proof of isolation. Use a scratch HOME under the user temp folder.";

/** The refusal of a path tool call (Read, Edit, Glob, Grep and the rest): the Bash rule's wording, the subject changed. */
export const ownerToolReason = (tool: string): string =>
  `Refused by scripts/guard-bash.ts: this ${tool} call names or reaches the owner's real-home Todo folder (the legacy ~/.todo-cli or the future ~/.todo, STANDING-ORDERS section 4). No tool reads, writes, lists or searches it; the section 5 controls are the proof of isolation. Use a scratch HOME under the user temp folder.`;

const escapeRegExp = (text: string): string =>
  text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Bun's userInfo() follows $HOME, so a hook started with another HOME would guard that one. Node asks the account
// database, as harness/src/isolation.ts does for the same reason.
const accountHome = (): string => {
  try {
    const node = Bun.which("node");
    if (node === null) return "";
    return execFileSync(node, ["-p", "require('node:os').userInfo().homedir"], {
      encoding: "utf8",
      timeout: 1000,
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return "";
  }
};

const onWindows = process.platform === "win32";

/**
 * A Windows text in the form the rules read: `C:\\x`, `C:/x` and Git Bash's `/c/x` are one path, and %USERPROFILE% in the
 * spelling of each shell is $HOME. Only the rules read it; the command that runs is untouched.
 */
export const windowsForm = (text: string): string =>
  text
    .replace(/\\+/g, "/")
    .replace(
      /%USERPROFILE%|\$env:(?:USERPROFILE|HOME)\b|\$\{?USERPROFILE\b\}?/gi,
      "$HOME",
    )
    .replace(
      /(?<![A-Za-z0-9])([A-Za-z]):(?=\/)/g,
      (_, drive: string) => `/${drive.toLowerCase()}`,
    );
/**
 * A tool's path in that form. Windows reads a path that starts at the root from the drive the call runs in, so `/Users`
 * there is `C:/Users`, and `//?/C:/x` is the long form of `C:/x`.
 */
export const windowsPath = (text: string, cwd: string): string => {
  const path = windowsForm(text).replace(/^\/+[?.]\/+/, "/");
  const drive = /^\/[a-z](?=\/|$)/.exec(windowsForm(cwd))?.[0] ?? "";
  return /^\/(?![A-Za-z](?:\/|$))/.test(path) ? `${drive}${path}` : path;
};
const readable = (text: string) => (onWindows ? windowsForm(text) : text);
const environmentHome = () =>
  readable(
    process.env.HOME ?? (onWindows ? process.env.USERPROFILE : "") ?? "",
  );

/** The account's home, Bun's view of it and $HOME, each once: never written in a tracked file. */
export const realHomes = (): string[] => {
  const found = [environmentHome(), readable(accountHome())];
  try {
    found.push(readable(userInfo().homedir));
  } catch {
    // no account record: the others alone
  }
  return [...new Set(found.map((home) => home.replace(/\/+$/, "")))].filter(
    (home) => home.startsWith("/"),
  );
};

/** `undefined` when the command names no real-home Todo folder, or the reason it is refused. */
export const ownerFolderRefusal = (
  command: string,
  homes: readonly string[],
): string | undefined => {
  const prefixes = [
    "~",
    "\\$HOME\\b[\"']?",
    "\\$\\{HOME[^}]*\\}[\"']?",
    ...homes.map(escapeRegExp),
  ];
  // Windows paths ignore case.
  const named = new RegExp(
    `(?:${prefixes.join("|")})/+${folderSource}`,
    onWindows ? "i" : "",
  );
  return named.test(command) || (onWindows && named.test(windowsForm(command)))
    ? OWNER_REASON
    : undefined;
};

// Removes each heredoc body and its terminator line, wherever the operator sits.
const stripHeredocs = (text: string): string => {
  const operator = /(?<!<)<<(?!<)(-?)[ \t]*(['"]?)([A-Za-z_][A-Za-z0-9_]*)\2/g;
  let out = text;
  let from = 0;
  for (;;) {
    operator.lastIndex = from;
    const match = operator.exec(out);
    if (match === null) return out;
    const lineEnd = out.indexOf("\n", match.index);
    if (lineEnd === -1) return out;
    const strip = match[1] === "-";
    const tag = match[3] ?? "";
    let cursor = lineEnd + 1;
    let bodyEnd = out.length;
    while (cursor < out.length) {
      const next = out.indexOf("\n", cursor);
      const line = next === -1 ? out.slice(cursor) : out.slice(cursor, next);
      const end = next === -1 ? out.length : next + 1;
      if ((strip ? line.replace(/^\t+/, "") : line) === tag) {
        bodyEnd = end;
        break;
      }
      cursor = end;
    }
    out = out.slice(0, lineEnd + 1) + out.slice(bodyEnd);
    from = match.index + match[0].length;
  }
};

// Masks quoted text, escapes and comments so only shell structure is left.
// A double-quoted string that runs a command keeps a `$(` marker.
const mask = (command: string): string => {
  const text = stripHeredocs(command.replace(/\\\r?\n/g, " "));
  let out = "";
  let wordStart = true;
  let i = 0;
  while (i < text.length) {
    const c = text.charAt(i);
    if (c === "\\") {
      const next = text.charAt(i + 1);
      out += /[A-Za-z0-9_./-]/.test(next) ? next : "E";
      i += 2;
      wordStart = false;
    } else if (c === "'") {
      const end = text.indexOf("'", i + 1);
      i = end === -1 ? text.length : end + 1;
      out += "Q";
      wordStart = false;
    } else if (c === '"') {
      let j = i + 1;
      while (j < text.length && text.charAt(j) !== '"')
        j += text.charAt(j) === "\\" ? 2 : 1;
      const inner = text.slice(i + 1, j);
      out += /\$\(|`/.test(inner) ? "Q$(Q)" : "Q";
      i = Math.min(j + 1, text.length);
      wordStart = false;
    } else if (c === "#" && wordStart) {
      const end = text.indexOf("\n", i);
      i = end === -1 ? text.length : end;
    } else {
      out += c;
      wordStart = /[\s;&|()<>`]/.test(c);
      i += 1;
    }
  }
  return out
    .replace(/\d*[<>]&\d*-?/g, " ")
    .replace(/&>>?/g, " ")
    .replace(/>\|/g, " ")
    .replace(/[\s;]+$/, "")
    .trim();
};

const base = (word: string): string => word.split("/").pop() ?? word;
const isDeleter = (word: string): boolean => DELETERS.has(base(word));

const deletes = (segment: string): boolean => {
  const words = segment
    .trim()
    .split(/\s+/)
    .filter((w) => w.length > 0);
  let k = 0;
  while (k < words.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[k] ?? ""))
    k += 1;
  const head = words[k];
  if (head === undefined) return false;
  if (isDeleter(head)) return true;
  const rest = words.slice(k + 1);
  if (WRAPPERS.has(base(head)) && rest.some(isDeleter)) return true;
  return rest.some((w, n) => FIND_EXEC.has(w) && isDeleter(rest[n + 1] ?? ""));
};

/** This checkout: the folder above scripts/, where the hook is registered. */
const repositoryRoot = dirname(import.meta.dirname);

/** `undefined` when the command may run, or the reason it is refused. */
export const refusal = (
  command: string,
  homes: readonly string[] = realHomes(),
  cwd: string = process.cwd(),
): string | undefined => {
  const owner = ownerFolderRefusal(command, homes);
  if (owner !== undefined) return owner;
  const bun = bunScriptRefusal(
    stripHeredocs(command),
    cwd,
    repositoryRoot,
    process.env.HOME ?? homes[0] ?? "",
    onWindows ? (path) => windowsForm(path).toLowerCase() : undefined,
  );
  if (bun !== undefined) return bun;
  const recursive = recursiveRmRefusal(stripHeredocs(command), command);
  if (recursive !== undefined) return recursive;
  const masked = mask(command);
  const compound = /[;&|\n`]|\$\(/.test(masked);
  if (!compound) return undefined;
  const segments = masked.split(/[;&|\n`(){}]/);
  return segments.some(deletes) ? REASON : undefined;
};

/** `undefined` when a path tool's call may run, or the reason it is refused. */
export const toolRefusal = (
  tool: string,
  input: unknown,
  cwd: string,
  homes: () => readonly string[] = realHomes,
): string | undefined => {
  let known: readonly string[] | undefined;
  const lazy = (): readonly string[] => {
    known ??= homes();
    return known;
  };
  const given =
    onWindows && typeof input === "object" && input !== null
      ? Object.fromEntries(
          Object.entries(input).map(([name, value]) => [
            name,
            // A Grep pattern is text, and its backslashes are escapes: the text rule reads both forms itself.
            typeof value === "string" && !(tool === "Grep" && name !== "path")
              ? windowsPath(value, cwd)
              : value,
          ]),
        )
      : input;
  const refused = ownerPathRefusal(tool, given, {
    cwd: readable(cwd),
    homes: lazy,
    envHome: environmentHome(),
    names: (text) => ownerFolderRefusal(text, lazy()) !== undefined,
  });
  return refused ? ownerToolReason(tool) : undefined;
};

if (import.meta.main) {
  let tool: unknown;
  let toolInput: unknown;
  let cwd: unknown;
  try {
    const input: unknown = JSON.parse(readFileSync(0, "utf8"));
    if (typeof input === "object" && input !== null) {
      ({
        tool_name: tool,
        tool_input: toolInput,
        cwd,
      } = input as Record<string, unknown>);
    }
  } catch {
    process.exit(0);
  }
  let reason: string | undefined;
  if (tool === "Bash") {
    const command = (toolInput as { command?: unknown } | null | undefined)
      ?.command;
    if (typeof command === "string")
      reason = refusal(
        command,
        undefined,
        typeof cwd === "string" && cwd !== "" ? cwd : process.cwd(),
      );
  } else if (typeof tool === "string" && pathTools.includes(tool)) {
    reason = toolRefusal(
      tool,
      toolInput,
      typeof cwd === "string" && cwd !== "" ? cwd : process.cwd(),
    );
  }
  if (reason !== undefined) {
    process.stderr.write(`${reason}\n`);
    process.exit(2);
  }
  process.exit(0);
}
