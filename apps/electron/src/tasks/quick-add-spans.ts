export type QuickAddSpanKind =
  | "title"
  | "priority"
  | "tag"
  | "project"
  | "due"
  | "scheduled";

export type QuickAddSpan = {
  readonly start: number;
  readonly end: number;
  readonly kind: QuickAddSpanKind;
};

const tokenPattern = () =>
  /([#@])(?:"([^"]*)"|'([^']*)')|"([^"]*)"|'([^']*)'|(\S+)/g;
const clockPattern = /^(\d+)(?::(\d+))?(am|pm)$/i;
const datePattern =
  /^(today|tomorrow|mon(?:day)?|tue(?:sday)?|wed(?:nesday)?|thu(?:rsday)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?|\d{4}-\d{2}-\d{2})$/i;

function scanTokens(text: string) {
  return Array.from(text.matchAll(tokenPattern()), (match) => ({
    text:
      match[1] !== undefined
        ? `${match[1]}${match[2] ?? match[3] ?? ""}`
        : (match[4] ?? match[5] ?? match[6] ?? ""),
    literal: match[4] !== undefined || match[5] !== undefined,
    start: match.index,
    end: match.index + match[0].length,
  }));
}

export function quickAddSpans(text: string): readonly QuickAddSpan[] {
  const tokens = scanTokens(text);
  const spans: QuickAddSpan[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (!token) continue;
    const word = token.text;
    const span = (kind: QuickAddSpanKind, end = token.end) =>
      spans.push({ start: token.start, end, kind });
    if (token.literal) span("title");
    else if (/^p[1-4]$/i.test(word)) span("priority");
    else if (word.startsWith("#") && word.length > 1) span("tag");
    else if (word.startsWith("@") && word.length > 1) span("project");
    else {
      const prefix = /^(due|scheduled):(.+)$/i.exec(word);
      const separatePrefix =
        /^(due|scheduled):?$/i.test(word) &&
        !tokens[i + 1]?.literal &&
        datePattern.test(tokens[i + 1]?.text ?? "");
      const dateWord =
        prefix?.[2] ?? (separatePrefix ? (tokens[i + 1]?.text ?? "") : word);
      if (!datePattern.test(dateWord)) {
        span("title");
        continue;
      }
      const kind =
        (
          prefix?.[1] ?? (separatePrefix ? word.replace(/:$/, "") : "due")
        ).toLowerCase() === "scheduled"
          ? "scheduled"
          : "due";
      if (separatePrefix) i++;
      const next = tokens[i + 1];
      if (next && !next.literal && clockPattern.test(next.text)) i++;
      span(kind, tokens[i]?.end ?? token.end);
    }
  }
  return spans;
}
