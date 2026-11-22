// PreToolUse hook for Claude Code's Bash tool, registered in .claude/settings.json.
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
// Exit 2 blocks the call and shows the reason to the agent. The guard fails
// open twice over: unreadable hook input exits 0 here, and a missing bun or a
// missing script gives a non-2 exit, which Claude Code does not treat as a block.

import { readFileSync } from "node:fs";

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

/** `undefined` when the command may run, or the reason it is refused. */
export const refusal = (command: string): string | undefined => {
  const masked = mask(command);
  const compound = /[;&|\n`]|\$\(/.test(masked);
  if (!compound) return undefined;
  const segments = masked.split(/[;&|\n`(){}]/);
  return segments.some(deletes) ? REASON : undefined;
};

if (import.meta.main) {
  let command: unknown;
  try {
    const input: unknown = JSON.parse(readFileSync(0, "utf8"));
    if (typeof input === "object" && input !== null) {
      const { tool_name, tool_input } = input as {
        tool_name?: unknown;
        tool_input?: { command?: unknown };
      };
      if (tool_name === "Bash") command = tool_input?.command;
    }
  } catch {
    process.exit(0);
  }
  if (typeof command === "string") {
    const reason = refusal(command);
    if (reason !== undefined) {
      process.stderr.write(`${reason}\n`);
      process.exit(2);
    }
  }
  process.exit(0);
}
