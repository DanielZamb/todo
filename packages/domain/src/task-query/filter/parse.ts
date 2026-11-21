import { Schema } from "effect";
import { ProjectId, TagId } from "../../entities/ids.ts";
import { TaskPriority, TaskStatus } from "../../entities/task.ts";
import { CalendarDate } from "../../entities/time.ts";
import { TaskIdPrefix } from "../../task-input/limits.ts";
import {
  EstimateFilterMinutes,
  type FilterComparison,
  type FilterDay,
  FilterEnergy,
  type FilterNumber,
  type TaskFilter,
  type TaskPredicate,
  weekdays,
} from "./ast.ts";

type WordRange = {
  readonly start: number;
  readonly end: number;
};

export type TypedFilterWord = WordRange & {
  readonly predicate: TaskPredicate;
};

export type TaskFilterError = WordRange & {
  readonly kind:
    | "unknown-word"
    | "incomplete-word"
    | "invalid-value"
    | "invalid-quote";
  readonly word: string;
};

type Invalid = {
  readonly ok: false;
  readonly errors: readonly TaskFilterError[];
};

export type TaskFilterParse =
  | Invalid
  | {
      readonly ok: true;
      readonly filter: TaskFilter;
    };

export type MixedTaskQueryParse =
  | Invalid
  | {
      readonly ok: true;
      readonly filter: TaskFilter;
      readonly typedWords: readonly TypedFilterWord[];
      readonly text?: string;
    };

type QuotedLabel =
  | { readonly kind: "label"; readonly value: string }
  | { readonly kind: "invalid-quote" };

type Token = WordRange & {
  readonly prefix: string;
  readonly value: string;
  readonly quoted: QuotedLabel | undefined;
};

const whitespace = /\s/u;
const explicit =
  /^(?:@|#|(?:attachment|project-id|tag-id|id|due|sch|s|est|e):|(?:est|e)(?:<=|>=|[=<>]))/i;
const labelPrefixes = new Set([
  "@",
  "#",
  "attachment:",
  "project-id:",
  "tag-id:",
]);

function quotedLabel(
  source: string,
  start: number,
): { readonly end: number; readonly quoted: QuotedLabel } {
  let index = start + 1;
  let value = "";
  let valid = true;
  while (index < source.length) {
    const char = source.charAt(index++);
    if (char === '"') {
      return {
        end: index,
        quoted: valid ? { kind: "label", value } : { kind: "invalid-quote" },
      };
    }
    if (char === "\\") {
      const escaped = source.charAt(index++);
      if (escaped !== '"' && escaped !== "\\") valid = false;
      value += escaped;
    } else value += char;
  }
  return { end: source.length, quoted: { kind: "invalid-quote" } };
}

function* lex(source: string): Generator<Token> {
  let index = 0;
  while (index < source.length) {
    if (whitespace.test(source.charAt(index))) {
      index++;
      continue;
    }
    const start = index;
    const prefix = explicit.exec(source.slice(start))?.[0].toLowerCase() ?? "";
    const valueStart = start + prefix.length;
    let quoted: QuotedLabel | undefined;
    if (labelPrefixes.has(prefix) && source.charAt(valueStart) === '"') {
      const label = quotedLabel(source, valueStart);
      index = label.end;
      quoted = label.quoted;
      if (index < source.length && !whitespace.test(source.charAt(index))) {
        quoted = { kind: "invalid-quote" };
      }
    }
    while (index < source.length && !whitespace.test(source.charAt(index))) {
      if (source.charAt(index) === '"') {
        // Search phrases use literal ASCII quotes, with no escape syntax.
        const end = source.indexOf('"', index + 1);
        index = end === -1 ? source.length : end + 1;
      } else index++;
    }
    yield {
      start,
      end: index,
      prefix,
      value: source.slice(valueStart, index),
      quoted,
    };
  }
}

function relativeDay(word: string): FilterDay | undefined {
  if (word === "today" || word === "tomorrow") return { kind: word };
  const weekday = weekdays.find(
    (day) => day === word || day.slice(0, 3) === word,
  );
  return weekday === undefined ? undefined : { kind: "weekday", weekday };
}

const isDate = Schema.is(CalendarDate);
const isPriority = Schema.is(TaskPriority);
const isStatus = Schema.is(TaskStatus);
const isProjectId = Schema.is(ProjectId);
const isTagId = Schema.is(TagId);
const isIdPrefix = Schema.is(TaskIdPrefix);
const isEnergy = Schema.is(FilterEnergy);
const isEstimate = Schema.is(EstimateFilterMinutes);

function barePredicate(value: string): TaskPredicate | undefined {
  // Lowercase ASCII syntax only. Values such as names keep their spelling.
  if (/[^a-z0-9]/i.test(value)) return undefined;
  const word = value.toLowerCase();
  const priority = word.toUpperCase();
  if (isPriority(priority)) return { kind: "Priority", priority };
  if (word === "ready") return { kind: "Ready" };
  if (word === "blocked") return { kind: "Blocked" };
  const energy =
    word === "light"
      ? 1
      : word === "heavy"
        ? 5
        : /^e[0-9]$/u.test(word)
          ? Number(word.charAt(1))
          : NaN;
  if (isEnergy(energy))
    return { kind: "Energy", number: { kind: "equal", value: energy } };
  const day = relativeDay(word);
  return day && { kind: "Due", day };
}

function isComparison(value: string): value is FilterComparison {
  return value === "<" || value === "<=" || value === ">" || value === ">=";
}

function numeric<Value>(
  operator: string,
  value: Value,
): FilterNumber<Value> | undefined {
  if (operator === "=") return { kind: "equal", value };
  if (isComparison(operator)) return { kind: "comparison", operator, value };
  return undefined;
}

type Decoded = TaskPredicate | TaskFilterError["kind"];

function decode({ prefix, value, quoted }: Token): Decoded {
  if (!prefix) return barePredicate(value) ?? "unknown-word";
  if (!value) return "incomplete-word";
  if (quoted?.kind === "invalid-quote" || (!quoted && value.includes('"')))
    return "invalid-quote";
  const label = quoted?.value ?? value;
  const word = value.toLowerCase();
  switch (prefix) {
    case "@":
      return label !== ""
        ? { kind: "ProjectName", name: label }
        : "invalid-value";
    case "#":
      return /\S/u.test(label)
        ? { kind: "TagName", name: label }
        : "invalid-value";
    case "project-id:":
      return isProjectId(label)
        ? { kind: "ProjectId", id: label }
        : "invalid-value";
    case "tag-id:":
      return isTagId(label) ? { kind: "TagId", id: label } : "invalid-value";
    case "attachment:":
      return { kind: "Attachment", substring: label };
    case "id:":
      return isIdPrefix(value)
        ? { kind: "IdPrefix", prefix: value }
        : "invalid-value";
    case "s:":
      return isStatus(word) || word === "closed"
        ? { kind: "Status", status: word }
        : "invalid-value";
    case "due:":
    case "sch:": {
      const day =
        word === "none"
          ? ({ kind: "missing" } as const)
          : isDate(value)
            ? ({ kind: "date", day: value } as const)
            : relativeDay(word);
      return day
        ? { kind: prefix === "due:" ? "Due" : "Scheduled", day }
        : "invalid-value";
    }
    case "e:":
      return word === "none"
        ? { kind: "Energy", number: { kind: "missing" } }
        : "invalid-value";
    case "est:":
      return word === "none"
        ? { kind: "Estimate", number: { kind: "missing" } }
        : "invalid-value";
    default: {
      if (prefix.startsWith("est")) {
        const number = isEstimate(value) && numeric(prefix.slice(3), value);
        return number ? { kind: "Estimate", number } : "invalid-value";
      }
      const energy = /^[0-9]$/u.test(value) ? Number(value) : NaN;
      const number = isEnergy(energy) && numeric(prefix.slice(1), energy);
      return number ? { kind: "Energy", number } : "invalid-value";
    }
  }
}

function parse(source: string, mixed: boolean): MixedTaskQueryParse {
  const typedWords: TypedFilterWord[] = [];
  const errors: TaskFilterError[] = [];
  const text: string[] = [];
  let previousTextEnd: number | undefined;
  for (const token of lex(source)) {
    const { start, end } = token;
    const predicate = decode(token);
    if (typeof predicate !== "string") {
      typedWords.push({ start, end, predicate });
    } else if (mixed && predicate === "unknown-word") {
      if (previousTextEnd !== undefined) {
        // Keep the separator that followed the previous search word.
        const next = source.slice(previousTextEnd, start).search(/\S/u);
        text.push(
          source.slice(
            previousTextEnd,
            next === -1 ? start : previousTextEnd + next,
          ),
        );
      }
      text.push(source.slice(start, end));
      previousTextEnd = end;
    } else
      errors.push({
        kind: predicate,
        start,
        end,
        word: source.slice(start, end),
      });
  }
  if (errors.length) return { ok: false, errors };
  return {
    ok: true,
    filter: {
      kind: "And",
      predicates: typedWords.map(({ predicate }) => predicate),
    },
    typedWords,
    ...(text.length
      ? { text: typedWords.length ? text.join("") : source }
      : {}),
  };
}

/** Parse a Filter entry. Every word must be a complete typed filter. */
export function parseTaskFilter(source: string): TaskFilterParse {
  const result = parse(source, false);
  return result.ok ? { ok: true, filter: result.filter } : result;
}

/** Separate typed filters from literal search text. Word ranges index the original UTF-16 input. */
export function parseMixedTaskQuery(source: string): MixedTaskQueryParse {
  return parse(source, true);
}
