// The recursive-rm rule of scripts/guard-bash.ts (STANDING-ORDERS section 10; P2 8e5e19ca): a Bash command that runs `rm` with
// a recursive flag is refused, alone or in a compound. Folders go only through `sh scripts/remove-scratch.sh <dir> <prefix>`;
// a compiled file goes with `rm` on its literal absolute path and no -r. On 2026-11-22 a standalone `rm -rf` on a literal temp path
// passed the guard, which refused deletions only inside compound commands.
//
// What it reads. The command is read as shell words, not as masked text, because masking hides a quoted flag. Heredoc bodies are
// stripped by the caller. `#` comments are dropped, line continuations joined, and quotes are removed the way the shell removes
// them, so `rm "-rf" x`, `rm '-r' x`, `rm \-r x`, `r"m" -rf x`, `\rm -rf x` and `rm -$'r' x` are read as `rm -rf x`. Commands
// are split at `;`, `&`, `|`, `(`, `)`, a backtick and a newline. `$( ... )` and backtick spans, inside double quotes too, and the
// string after `sh|bash|zsh|dash|ksh -c`, and the body of a heredoc that a shell reads, are read as commands of their own.
//
// What counts. Only a word in command position: after environment assignments and the keywords `{ ! if then else elif do while
// until time`; or after a wrapper (`builtin command doas env exec nice nohup sudo time xargs`) that is followed anywhere by
// `rm`; or after `find ... -exec|-execdir|-ok|-okdir`. So `echo "rm -rf x"`, `git commit -m "... rm -rf ..."`, `printf 'rm -rf x'`,
// a heredoc body, a comment, `git rm -r`, `npm rm -r`, `grep -r rm .`, `format -r` and `harm -r` are not recursive rm.
//
// The flag. For `rm` only (`rmdir` and `unlink` stay at one level): a word after `rm` that is `--recursive`, or `--r...` as far as
// `--recursive` (GNU abbreviates long options), or a short cluster holding `r` or `R` (`-r -R -rf -fr -Rf -rfv -vfr`). It counts
// after other flags and after operands: GNU `rm` permutes them, BSD `rm` would call a later `-r` a file, and the guard takes the safe
// side, so a file named `-r` needs `rm -- -r`. A bare `--` ends the flags.
//
// A directory operand without a flag is not refused: the guard cannot stat, and `rm` itself refuses a directory without -r (macOS
// `rm -d` removes an empty one, which is not recursive).
//
// Not covered, so the rule still binds where the guard cannot see: `$RM -rf`, `r=rm; $r -rf x`, `eval "$x"`, an alias or function
// named rm, `find -delete`, `rsync --delete`, `git clean -fdx`, `python3 -c 'shutil.rmtree(...)'`, and a script that runs `rm -rf`
// itself (scripts/remove-scratch.sh must). A wrapper followed by any `rm` word is read as running it, so `env grep rm -r x` is refused.

export const RECURSIVE_REASON =
  "Refused by scripts/guard-bash.ts: a recursive rm (-r, -R, --recursive, or any short form that includes them) is refused, alone or in a compound (STANDING-ORDERS section 10). Delete a build folder with `sh scripts/remove-scratch.sh <dir> <prefix>`, run as its own command. Delete a compiled file with `rm` on its literal absolute path and no -r.";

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
const SHELLS = new Set(["sh", "bash", "zsh", "dash", "ksh"]);
const KEYWORDS = new Set([
  "{",
  "!",
  "if",
  "then",
  "else",
  "elif",
  "do",
  "while",
  "until",
  "time",
]);
const FIND_EXEC = new Set(["-exec", "-execdir", "-ok", "-okdir"]);

const base = (word: string): string => word.split("/").pop() ?? word;

/** The index of the `)` that closes a `$(` whose body starts at `from`, or the end of the text. */
const closingParen = (text: string, from: number): number => {
  let depth = 1;
  let i = from;
  while (i < text.length) {
    const c = text.charAt(i);
    if (c === "\\") i += 2;
    else if (c === "'") {
      const end = text.indexOf("'", i + 1);
      i = end === -1 ? text.length : end + 1;
    } else if (c === '"') {
      i += 1;
      while (i < text.length && text.charAt(i) !== '"')
        i += text.charAt(i) === "\\" ? 2 : 1;
      i += 1;
    } else {
      if (c === "(") depth += 1;
      if (c === ")") {
        depth -= 1;
        if (depth === 0) return i;
      }
      i += 1;
    }
  }
  return text.length;
};

/** The index of the backtick that closes a backtick span whose body starts at `from`, or the end of the text. */
const closingTick = (text: string, from: number): number => {
  let i = from;
  while (i < text.length && text.charAt(i) !== "`")
    i += text.charAt(i) === "\\" ? 2 : 1;
  return Math.min(i, text.length);
};

/** The simple commands of a text, each as its words with the quotes removed, and those of every `$( )` and backtick span in it. */
const commands = (text: string): string[][] => {
  const out: string[][] = [];
  let segment: string[] = [];
  let word: string | null = null;
  const endWord = () => {
    if (word !== null) segment.push(word);
    word = null;
  };
  const endSegment = () => {
    endWord();
    if (segment.length > 0) out.push(segment);
    segment = [];
  };
  const add = (more: string) => {
    word = (word ?? "") + more;
  };
  let i = 0;
  while (i < text.length) {
    const c = text.charAt(i);
    const next = text.charAt(i + 1);
    if (c === "\\") {
      if (next !== "\n") add(next);
      i += 2;
    } else if (c === "'") {
      const end = text.indexOf("'", i + 1);
      add(text.slice(i + 1, end === -1 ? text.length : end));
      i = end === -1 ? text.length : end + 1;
    } else if (c === "$" && next === "'") {
      // ANSI-C quoting: the characters between the quotes, escapes not decoded.
      let j = i + 2;
      while (j < text.length && text.charAt(j) !== "'")
        j += text.charAt(j) === "\\" ? 2 : 1;
      add(text.slice(i + 2, j));
      i = j + 1;
    } else if (c === "$" && next === '"') {
      i += 1;
    } else if (c === '"') {
      let j = i + 1;
      let inner = "";
      while (j < text.length && text.charAt(j) !== '"') {
        const d = text.charAt(j);
        const after = text.charAt(j + 1);
        if (d === "\\") {
          if (after === "\n") {
            // a continuation inside quotes: nothing
          } else if (/["\\$`]/.test(after)) inner += after;
          else inner += `\\${after}`;
          j += 2;
        } else if (d === "$" && after === "(") {
          const end = closingParen(text, j + 2);
          out.push(...commands(text.slice(j + 2, end)));
          inner += "?";
          j = end + 1;
        } else if (d === "`") {
          const end = closingTick(text, j + 1);
          out.push(...commands(text.slice(j + 1, end)));
          inner += "?";
          j = end + 1;
        } else {
          inner += d;
          j += 1;
        }
      }
      add(inner);
      i = Math.min(j + 1, text.length);
    } else if (c === "$" && next === "(") {
      const end = closingParen(text, i + 2);
      out.push(...commands(text.slice(i + 2, end)));
      add("?");
      i = end + 1;
    } else if (c === "`") {
      const end = closingTick(text, i + 1);
      out.push(...commands(text.slice(i + 1, end)));
      add("?");
      i = end + 1;
    } else if (c === "#" && word === null) {
      const end = text.indexOf("\n", i);
      i = end === -1 ? text.length : end;
    } else if (c === " " || c === "\t") {
      endWord();
      i += 1;
    } else if (/[\n;&|()]/.test(c)) {
      endSegment();
      i += 1;
    } else {
      add(c);
      i += 1;
    }
  }
  endSegment();
  return out;
};

const isAssignment = (word: string): boolean =>
  /^[A-Za-z_][A-Za-z0-9_]*=/.test(word);

/** Whether the words after an `rm` hold a recursive flag, before any bare `--`. */
const recursiveFlag = (args: readonly string[]): boolean => {
  for (const word of args) {
    if (word === "--") return false;
    if (word.startsWith("--"))
      if (word.length >= 3 && "--recursive".startsWith(word)) return true;
    if (/^-[A-Za-z]+$/.test(word) && /[rR]/.test(word)) return true;
  }
  return false;
};

/** The string a shell is asked to run: the word after its `-c`, `-lc` and the like. */
const shellString = (args: readonly string[]): string | undefined => {
  const at = args.findIndex((word) => /^-[A-Za-z]*c[A-Za-z]*$/.test(word));
  return at === -1 ? undefined : args[at + 1];
};

const recursiveIn = (words: readonly string[]): boolean => {
  let k = 0;
  while (
    k < words.length &&
    (isAssignment(words[k] ?? "") || KEYWORDS.has(words[k] ?? ""))
  )
    k += 1;
  const head = words[k];
  if (head === undefined) return false;
  const rest = words.slice(k + 1);
  const name = base(head);
  if (name === "rm") return recursiveFlag(rest);
  if (SHELLS.has(name)) {
    const string = shellString(rest);
    return string !== undefined && commands(string).some(recursiveIn);
  }
  if (WRAPPERS.has(name)) {
    const rm = rest.findIndex((word) => base(word) === "rm");
    if (rm !== -1 && recursiveFlag(rest.slice(rm + 1))) return true;
    const shell = rest.findIndex((word) => SHELLS.has(base(word)));
    if (shell !== -1 && recursiveIn(rest.slice(shell))) return true;
  }
  return rest.some((word, n) => {
    if (!FIND_EXEC.has(word)) return false;
    const after = rest.slice(n + 1);
    return base(after[0] ?? "") === "rm"
      ? recursiveFlag(after.slice(1))
      : SHELLS.has(base(after[0] ?? "")) && recursiveIn(after);
  });
};

/**
 * The bodies of the heredocs a shell reads (`bash <<'EOF'`, `sh -s <<EOF`): their lines are commands, though the other rules do not read a
 * heredoc body. A heredoc that feeds anything else (`cat`, `python3 -`, `git commit -F -`) is text, and a pipe into a shell is not seen.
 */
const shellHeredocBodies = (raw: string): string[] => {
  const operator =
    /(?:^|[\s;&|(])(?:sh|bash|zsh|dash|ksh)\b[^\n;&|<]*<<(-?)[ \t]*(['"]?)([A-Za-z_][A-Za-z0-9_]*)\2[^\n]*\n/g;
  const bodies: string[] = [];
  for (const match of raw.matchAll(operator)) {
    const strip = match[1] === "-";
    const tag = match[3] ?? "";
    const lines = raw.slice(match.index + match[0].length).split("\n");
    const end = lines.findIndex(
      (line) => (strip ? line.replace(/^\t+/, "") : line) === tag,
    );
    bodies.push((end === -1 ? lines : lines.slice(0, end)).join("\n"));
  }
  return bodies;
};

/**
 * `undefined` when no command is a recursive `rm`, or the reason it is refused. `command` is the text with its heredoc bodies stripped;
 * `raw` is the command as given, read only for the heredocs a shell runs.
 */
export const recursiveRmRefusal = (
  command: string,
  raw: string = command,
): string | undefined =>
  commands(command).some(recursiveIn) ||
  shellHeredocBodies(raw).some((body) => commands(body).some(recursiveIn))
    ? RECURSIVE_REASON
    : undefined;
