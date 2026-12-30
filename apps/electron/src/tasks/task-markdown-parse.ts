export type MarkdownInline =
  | { readonly id: string; readonly kind: "text"; readonly value: string }
  | { readonly id: string; readonly kind: "code"; readonly value: string }
  | {
      readonly id: string;
      readonly kind: "strong";
      readonly children: readonly MarkdownInline[];
    }
  | {
      readonly id: string;
      readonly kind: "em";
      readonly children: readonly MarkdownInline[];
    }
  | {
      readonly id: string;
      readonly kind: "del";
      readonly children: readonly MarkdownInline[];
    }
  | {
      readonly id: string;
      readonly kind: "link";
      readonly href: string;
      readonly children: readonly MarkdownInline[];
    };

export type MarkdownListItem = {
  readonly lineIndex: number;
  readonly checked?: boolean;
  readonly inline: readonly MarkdownInline[];
};

export type TableAlignment = "left" | "center" | "right" | null;

export type MarkdownTableCell = {
  readonly id: string;
  readonly align: TableAlignment;
  readonly inline: readonly MarkdownInline[];
};

export type MarkdownTableRow = {
  readonly lineIndex: number;
  readonly cells: readonly MarkdownTableCell[];
};

export type MarkdownParagraphLine = {
  readonly lineIndex: number;
  readonly inline: readonly MarkdownInline[];
};

export type MarkdownBlock =
  | {
      readonly id: string;
      readonly kind: "heading";
      readonly level: 1 | 2 | 3 | 4 | 5 | 6;
      readonly lineIndex: number;
      readonly inline: readonly MarkdownInline[];
    }
  | {
      readonly id: string;
      readonly kind: "code";
      readonly lineIndex: number;
      readonly language: string;
      readonly code: string;
    }
  | {
      readonly id: string;
      readonly kind: "blockquote";
      readonly lineIndex: number;
      readonly blocks: readonly MarkdownBlock[];
    }
  | { readonly id: string; readonly kind: "hr"; readonly lineIndex: number }
  | {
      readonly id: string;
      readonly kind: "list";
      readonly lineIndex: number;
      readonly ordered: boolean;
      readonly start: number;
      readonly items: readonly MarkdownListItem[];
    }
  | {
      readonly id: string;
      readonly kind: "table";
      readonly lineIndex: number;
      readonly headers: readonly MarkdownTableCell[];
      readonly rows: readonly MarkdownTableRow[];
    }
  | {
      readonly id: string;
      readonly kind: "paragraph";
      readonly lineIndex: number;
      readonly lines: readonly MarkdownParagraphLine[];
    };

const WORD_CHAR = /[A-Za-z0-9_]/;
const ESCAPABLE = new Set("\\`*_{}[]()#+-.!~|>");

function hasWhitespaceOrControl(value: string): boolean {
  if (/\s/.test(value)) return true;
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 31 || code === 127) return true;
  }
  return false;
}

export function safeMarkdownHref(raw: string): string | undefined {
  const trimmed = raw.trim();
  if (!trimmed || hasWhitespaceOrControl(trimmed)) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return undefined;
    }
    if (!parsed.hostname || parsed.username !== "" || parsed.password !== "") {
      return undefined;
    }
    return parsed.href;
  } catch {
    return undefined;
  }
}

function findClosingDelimiter(
  text: string,
  from: number,
  delim: string,
  wordBound: boolean,
): number {
  let cursor = from;
  while (cursor < text.length) {
    const idx = text.indexOf(delim, cursor);
    if (idx === -1) return -1;
    if (idx > 0 && text[idx - 1] === "\\") {
      cursor = idx + 1;
      continue;
    }
    if (idx === from) return -1;
    const before = text[idx - 1] ?? "";
    const after = text[idx + delim.length] ?? "";
    if (!/\s/.test(before) && (!wordBound || !WORD_CHAR.test(after))) {
      return idx;
    }
    cursor = idx + 1;
  }
  return -1;
}

function matchLink(
  text: string,
  start: number,
): {
  readonly label: string;
  readonly url: string;
  readonly end: number;
} | null {
  let depth = 0;
  let closeBracket = -1;
  for (let i = start; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === "\\") {
      i += 1;
      continue;
    }
    if (ch === "[") depth += 1;
    else if (ch === "]") {
      depth -= 1;
      if (depth === 0) {
        closeBracket = i;
        break;
      }
    }
  }
  if (closeBracket === -1 || text[closeBracket + 1] !== "(") return null;
  let parenDepth = 0;
  let closeParen = -1;
  for (let i = closeBracket + 1; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === "\\") {
      i += 1;
      continue;
    }
    if (ch === "(") parenDepth += 1;
    else if (ch === ")") {
      parenDepth -= 1;
      if (parenDepth === 0) {
        closeParen = i;
        break;
      }
    }
  }
  if (closeParen === -1) return null;
  const label = text.slice(start + 1, closeBracket);
  let url = text.slice(closeBracket + 2, closeParen).trim();
  if (url.startsWith("<") && url.endsWith(">")) {
    url = url.slice(1, -1).trim();
  } else {
    const spaceIdx = url.search(/\s/);
    if (spaceIdx > 0) url = url.slice(0, spaceIdx);
  }
  return { label, url, end: closeParen + 1 };
}

function matchAutoUrl(
  text: string,
  start: number,
): { readonly url: string; readonly end: number } | null {
  const slice = text.slice(start);
  const match = /^https?:\/\/[^\s<>()]+/u.exec(slice);
  if (!match) return null;
  let raw = match[0];
  while (raw.length > 0 && /[.,;:!?]$/.test(raw)) {
    raw = raw.slice(0, -1);
  }
  return raw ? { url: raw, end: start + raw.length } : null;
}

function parseInlineWithCounter(
  text: string,
  nextId: () => string,
): readonly MarkdownInline[] {
  const out: MarkdownInline[] = [];
  let i = 0;

  const pushText = (value: string) => {
    if (!value) return;
    const last = out[out.length - 1];
    if (last?.kind === "text") {
      out[out.length - 1] = {
        id: last.id,
        kind: "text",
        value: last.value + value,
      };
    } else {
      out.push({ id: nextId(), kind: "text", value });
    }
  };

  while (i < text.length) {
    const ch = text[i] ?? "";

    if (ch === "\\" && i + 1 < text.length) {
      const next = text[i + 1] ?? "";
      if (ESCAPABLE.has(next)) {
        pushText(next);
        i += 2;
        continue;
      }
    }

    if (ch === "`") {
      let ticks = 1;
      while (text[i + ticks] === "`") ticks += 1;
      const needle = "`".repeat(ticks);
      const end = text.indexOf(needle, i + ticks);
      if (end !== -1) {
        let code = text.slice(i + ticks, end);
        if (
          code.length >= 2 &&
          code.startsWith(" ") &&
          code.endsWith(" ") &&
          code.trim().length > 0
        ) {
          code = code.slice(1, -1);
        }
        out.push({ id: nextId(), kind: "code", value: code });
        i = end + ticks;
        continue;
      }
      pushText(needle);
      i += ticks;
      continue;
    }

    if (ch === "[") {
      const matched = matchLink(text, i);
      if (matched) {
        const safe = safeMarkdownHref(matched.url);
        if (safe) {
          out.push({
            id: nextId(),
            kind: "link",
            href: safe,
            children: parseInlineWithCounter(matched.label, nextId),
          });
          i = matched.end;
          continue;
        }
      }
    }

    if (
      (ch === "h" || ch === "H") &&
      (i === 0 || !WORD_CHAR.test(text[i - 1] ?? "")) &&
      (text.startsWith("https://", i) || text.startsWith("http://", i))
    ) {
      const auto = matchAutoUrl(text, i);
      if (auto) {
        const safe = safeMarkdownHref(auto.url);
        if (safe) {
          out.push({
            id: nextId(),
            kind: "link",
            href: safe,
            children: [{ id: nextId(), kind: "text", value: auto.url }],
          });
          i = auto.end;
          continue;
        }
      }
    }

    if (
      (ch === "*" || ch === "_" || ch === "~") &&
      text[i + 1] === ch &&
      text[i + 2] !== ch
    ) {
      const wordBound = ch === "_";
      const prev = i > 0 ? (text[i - 1] ?? "") : "";
      const next = text[i + 2] ?? "";
      if (
        (!wordBound || !WORD_CHAR.test(prev)) &&
        next !== "" &&
        !/\s/.test(next)
      ) {
        const delim = ch + ch;
        const end = findClosingDelimiter(text, i + 2, delim, wordBound);
        if (end !== -1) {
          const inner = text.slice(i + 2, end);
          out.push({
            id: nextId(),
            kind: ch === "~" ? "del" : "strong",
            children: parseInlineWithCounter(inner, nextId),
          });
          i = end + 2;
          continue;
        }
      }
    }

    if (
      (ch === "*" || ch === "_") &&
      text[i + 1] === ch &&
      text[i + 2] === ch
    ) {
      const wordBound = ch === "_";
      const prev = i > 0 ? (text[i - 1] ?? "") : "";
      const next = text[i + 3] ?? "";
      if (
        (!wordBound || !WORD_CHAR.test(prev)) &&
        next !== "" &&
        !/\s/.test(next)
      ) {
        const delim = ch + ch + ch;
        const end = findClosingDelimiter(text, i + 3, delim, wordBound);
        if (end !== -1) {
          const inner = text.slice(i + 3, end);
          out.push({
            id: nextId(),
            kind: "strong",
            children: [
              {
                id: nextId(),
                kind: "em",
                children: parseInlineWithCounter(inner, nextId),
              },
            ],
          });
          i = end + 3;
          continue;
        }
      }
    }

    if (ch === "*" || ch === "_") {
      const wordBound = ch === "_";
      const prev = i > 0 ? (text[i - 1] ?? "") : "";
      const next = text[i + 1] ?? "";
      if (
        (!wordBound || !WORD_CHAR.test(prev)) &&
        next !== "" &&
        !/\s/.test(next)
      ) {
        const end = findClosingDelimiter(text, i + 1, ch, wordBound);
        if (end !== -1) {
          const inner = text.slice(i + 1, end);
          out.push({
            id: nextId(),
            kind: "em",
            children: parseInlineWithCounter(inner, nextId),
          });
          i = end + 1;
          continue;
        }
      }
    }

    pushText(ch);
    i += 1;
  }

  return out;
}

export function parseMarkdownInline(text: string): readonly MarkdownInline[] {
  let seq = 0;
  return parseInlineWithCounter(text, () => `i${seq++}`);
}

const HEADING_RE = /^(#{1,6})\s+(.+?)\s*#*\s*$/;
const FENCE_RE = /^\s*(`{3,}|~{3,})\s*([A-Za-z0-9_.+-]*)\s*$/;
const HR_RE = /^\s*(?:(?:\*\s*){3,}|(?:-\s*){3,}|(?:_\s*){3,})$/;
const UL_RE = /^\s*[-*+]\s+(.*)$/;
const OL_RE = /^\s*(\d+)\.\s+(.*)$/;
const TASK_PREFIX_RE = /^\[([ xX])\]\s+(.*)$/;
const QUOTE_RE = /^\s*>\s?(.*)$/;

function splitTableRow(line: string): string[] | null {
  if (!line.includes("|")) return null;
  let trimmed = line.trim();
  if (trimmed.startsWith("|")) trimmed = trimmed.slice(1);
  if (trimmed.endsWith("|")) trimmed = trimmed.slice(0, -1);
  const cells: string[] = [];
  let current = "";
  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed[i] ?? "";
    if (ch === "\\" && trimmed[i + 1] === "|") {
      current += "|";
      i += 1;
    } else if (ch === "|") {
      cells.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells.length >= 2 ? cells : null;
}

function parseTableSeparator(line: string): TableAlignment[] | null {
  const cells = splitTableRow(line);
  if (!cells) return null;
  const alignments: TableAlignment[] = [];
  for (const cell of cells) {
    if (!/^:?-{3,}:?$/.test(cell)) return null;
    const left = cell.startsWith(":");
    const right = cell.endsWith(":");
    alignments.push(
      left && right ? "center" : right ? "right" : left ? "left" : null,
    );
  }
  return alignments;
}

function isBlockStart(lines: readonly string[], index: number): boolean {
  const line = lines[index] ?? "";
  if (line.trim() === "") return true;
  if (HEADING_RE.test(line)) return true;
  if (FENCE_RE.test(line)) return true;
  if (HR_RE.test(line)) return true;
  if (QUOTE_RE.test(line)) return true;
  if (UL_RE.test(line) || OL_RE.test(line)) return true;
  if (
    index + 1 < lines.length &&
    splitTableRow(line) !== null &&
    parseTableSeparator(lines[index + 1] ?? "") !== null
  ) {
    return true;
  }
  return false;
}

function parseBlocks(
  lines: readonly string[],
  baseLineIndex: number,
  nextId: () => string,
): readonly MarkdownBlock[] {
  const blocks: MarkdownBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i] ?? "";
    if (line.trim() === "") {
      i += 1;
      continue;
    }

    const fence = FENCE_RE.exec(line);
    if (fence) {
      const marker = fence[1] ?? "```";
      const language = fence[2] ?? "";
      const startIndex = baseLineIndex + i;
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length) {
        const candidate = lines[i] ?? "";
        if (
          new RegExp(`^\\s*${marker[0]}{${marker.length},}\\s*$`).test(
            candidate,
          )
        ) {
          i += 1;
          break;
        }
        codeLines.push(candidate);
        i += 1;
      }
      blocks.push({
        id: nextId(),
        kind: "code",
        lineIndex: startIndex,
        language,
        code: codeLines.join("\n"),
      });
      continue;
    }

    const heading = HEADING_RE.exec(line);
    if (heading) {
      const hashes = heading[1] ?? "#";
      const level = Math.min(6, Math.max(1, hashes.length)) as
        | 1
        | 2
        | 3
        | 4
        | 5
        | 6;
      blocks.push({
        id: nextId(),
        kind: "heading",
        level,
        lineIndex: baseLineIndex + i,
        inline: parseInlineWithCounter(heading[2] ?? "", nextId),
      });
      i += 1;
      continue;
    }

    if (HR_RE.test(line)) {
      blocks.push({ id: nextId(), kind: "hr", lineIndex: baseLineIndex + i });
      i += 1;
      continue;
    }

    if (QUOTE_RE.test(line)) {
      const startIndex = baseLineIndex + i;
      const quoteLines: string[] = [];
      while (i < lines.length) {
        const qm = QUOTE_RE.exec(lines[i] ?? "");
        if (!qm) break;
        quoteLines.push(qm[1] ?? "");
        i += 1;
      }
      blocks.push({
        id: nextId(),
        kind: "blockquote",
        lineIndex: startIndex,
        blocks: parseBlocks(quoteLines, startIndex, nextId),
      });
      continue;
    }

    const headerCells = splitTableRow(line);
    const alignments =
      headerCells && i + 1 < lines.length
        ? parseTableSeparator(lines[i + 1] ?? "")
        : null;
    if (headerCells && alignments && headerCells.length === alignments.length) {
      const startIndex = baseLineIndex + i;
      const headers: MarkdownTableCell[] = headerCells.map((cell, col) => ({
        id: nextId(),
        align: alignments[col] ?? null,
        inline: parseInlineWithCounter(cell, nextId),
      }));
      i += 2;
      const rows: MarkdownTableRow[] = [];
      while (i < lines.length) {
        const rowLine = lines[i] ?? "";
        if (rowLine.trim() === "") break;
        const cells = splitTableRow(rowLine);
        if (!cells) break;
        rows.push({
          lineIndex: baseLineIndex + i,
          cells: headerCells.map((_, col) => ({
            id: nextId(),
            align: alignments[col] ?? null,
            inline: parseInlineWithCounter(cells[col] ?? "", nextId),
          })),
        });
        i += 1;
      }
      blocks.push({
        id: nextId(),
        kind: "table",
        lineIndex: startIndex,
        headers,
        rows,
      });
      continue;
    }

    const ulMatch = UL_RE.exec(line);
    const olMatch = !ulMatch ? OL_RE.exec(line) : null;
    if (ulMatch || olMatch) {
      const ordered = Boolean(olMatch);
      const start = olMatch ? Number(olMatch[1] ?? 1) : 1;
      const startIndex = baseLineIndex + i;
      const items: MarkdownListItem[] = [];
      while (i < lines.length) {
        const raw = lines[i] ?? "";
        const match = ordered ? OL_RE.exec(raw) : UL_RE.exec(raw);
        if (!match) break;
        const content = ordered ? (match[2] ?? "") : (match[1] ?? "");
        const itemLine = baseLineIndex + i;
        const taskMatch = !ordered ? TASK_PREFIX_RE.exec(content) : null;
        if (taskMatch) {
          items.push({
            lineIndex: itemLine,
            checked: (taskMatch[1] ?? " ").toLowerCase() === "x",
            inline: parseInlineWithCounter(taskMatch[2] ?? "", nextId),
          });
        } else {
          items.push({
            lineIndex: itemLine,
            inline: parseInlineWithCounter(content, nextId),
          });
        }
        i += 1;
      }
      blocks.push({
        id: nextId(),
        kind: "list",
        lineIndex: startIndex,
        ordered,
        start,
        items,
      });
      continue;
    }

    const startIndex = baseLineIndex + i;
    const paragraphLines: MarkdownParagraphLine[] = [];
    while (i < lines.length) {
      if (paragraphLines.length > 0 && isBlockStart(lines, i)) break;
      paragraphLines.push({
        lineIndex: baseLineIndex + i,
        inline: parseInlineWithCounter((lines[i] ?? "").trimEnd(), nextId),
      });
      i += 1;
    }
    blocks.push({
      id: nextId(),
      kind: "paragraph",
      lineIndex: startIndex,
      lines: paragraphLines,
    });
  }

  return blocks;
}

export function parseMarkdownBlocks(source: string): readonly MarkdownBlock[] {
  if (!source.trim()) return [];
  let seq = 0;
  const normalized = source.replace(/\r\n?/g, "\n");
  return parseBlocks(normalized.split("\n"), 0, () => `n${seq++}`);
}

export function toggleMarkdownCheckbox(
  source: string,
  lineIndex: number,
): string {
  const eol = source.includes("\r\n") ? "\r\n" : "\n";
  const lines = source.split(/\r?\n/);
  const target = lines[lineIndex];
  if (target === undefined) return source;
  const updated = target.replace(
    /^(\s*(?:>\s?)*[-*+]\s+\[)([ xX])(\]\s+)/,
    (_full, prefix: string, mark: string, suffix: string) =>
      `${prefix}${mark.toLowerCase() === "x" ? " " : "x"}${suffix}`,
  );
  if (updated === target) return source;
  lines[lineIndex] = updated;
  return lines.join(eol);
}
