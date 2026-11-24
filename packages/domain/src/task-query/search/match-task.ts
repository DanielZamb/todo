import { prefixMatcher } from "./damerau-prefix.ts";
import type { SearchClause } from "./parse-search.ts";
import {
  fieldWords,
  type PreparedField,
  prepareField,
  type Word,
} from "./prepare-field.ts";
import { TaskSearchWork } from "./work.ts";

export type SearchMatch = {
  readonly field: "title" | "description";
  readonly start: number;
  readonly end: number;
};

export type TaskSearchInput = {
  readonly title: string | PreparedField;
  readonly description: string | PreparedField | null;
};

export type TaskSearchResult =
  | { readonly accepted: true; readonly matches: readonly SearchMatch[] }
  | { readonly accepted: false; readonly matches: readonly [] };

export type TaskSearchExecution = {
  readonly work: TaskSearchWork;
  readonly prepare: (value: string) => Generator<void, PreparedField>;
  readonly prepareSync?: (value: string) => PreparedField;
};
export const taskSearchExecution = (): TaskSearchExecution => ({
  work: new TaskSearchWork(),
  prepare: fieldWords,
  prepareSync: prepareField,
});

const searchChunkWords = 512;

function phraseMatchAt(
  field: readonly Word[],
  start: number,
  phraseWords: readonly string[],
  isOpen: boolean,
): boolean {
  const phraseLen = phraseWords.length;
  if (start + phraseLen > field.length) return false;
  for (let index = 0; index < phraseLen; index++) {
    const target = field[start + index]?.text;
    const expected = phraseWords[index]!;
    if (
      target === undefined ||
      !(isOpen && index === phraseLen - 1
        ? target.startsWith(expected)
        : target === expected)
    ) {
      return false;
    }
  }
  return true;
}

function collectPhraseMatches(
  field: readonly Word[],
  start: number,
  phraseLen: number,
  matchedWords: Set<Word>,
) {
  for (let index = 0; index < phraseLen; index++) {
    const word = field[start + index];
    if (word) matchedWords.add(word);
  }
}

function* clauseMatches(
  clause: SearchClause,
  field: readonly Word[],
  work: TaskSearchWork,
): Generator<void, readonly Word[]> {
  const matches: Word[] = [];
  if (clause.kind === "word" || clause.kind === "exclude-word") {
    const length = Array.from(clause.word).length;
    const accepts = prefixMatcher(
      clause.word,
      clause.kind === "exclude-word"
        ? 0
        : length >= 9
          ? 2
          : length >= 5
            ? 1
            : 0,
      work,
    );
    const evaluated = new Map<string, boolean>();
    for (const [index, word] of field.entries()) {
      work.clauseVisits++;
      let accepted = evaluated.get(word.text);
      if (accepted === undefined) {
        accepted = accepts(word.text);
        evaluated.set(word.text, accepted);
      }
      if (accepted) matches.push(word);
      if ((index + 1) % searchChunkWords === 0) yield;
    }
  } else {
    const phrase = clause.kind === "exclude-phrase" ? clause.phrase : clause;
    const phraseLen = phrase.words.length;
    const isOpen = phrase.kind === "open-phrase";
    const matchedWords = new Set<Word>();
    for (let start = 0; start < field.length; start++) {
      work.clauseVisits++;
      if (phraseMatchAt(field, start, phrase.words, isOpen)) {
        collectPhraseMatches(field, start, phraseLen, matchedWords);
      }
      if ((start + 1) % searchChunkWords === 0) yield;
    }
    return Array.from(matchedWords);
  }
  return matches;
}

function clauseMatchesSync(
  clause: SearchClause,
  field: readonly Word[],
  work: TaskSearchWork,
): readonly Word[] {
  const matches: Word[] = [];
  if (clause.kind === "word" || clause.kind === "exclude-word") {
    const sourceLen = Array.from(clause.word).length;
    const budget =
      clause.kind === "exclude-word"
        ? 0
        : sourceLen >= 9
          ? 2
          : sourceLen >= 5
            ? 1
            : 0;
    if (budget === 0) {
      for (let index = 0; index < field.length; index++) {
        const word = field[index]!;
        work.clauseVisits++;
        if (word.text.startsWith(clause.word)) matches.push(word);
        if ((index + 1) % searchChunkWords === 0) work.check();
      }
    } else {
      const accepts = prefixMatcher(clause.word, budget, work);
      const minLen = sourceLen - budget;
      const evaluated = new Map<string, boolean>();
      for (let index = 0; index < field.length; index++) {
        const word = field[index]!;
        work.clauseVisits++;
        if (word.text.startsWith(clause.word)) {
          matches.push(word);
        } else if (word.text.length >= minLen) {
          let accepted = evaluated.get(word.text);
          if (accepted === undefined) {
            accepted = accepts(word.text);
            evaluated.set(word.text, accepted);
          }
          if (accepted) matches.push(word);
        }
        if ((index + 1) % searchChunkWords === 0) work.check();
      }
    }
  } else {
    const phrase = clause.kind === "exclude-phrase" ? clause.phrase : clause;
    const phraseLen = phrase.words.length;
    const isOpen = phrase.kind === "open-phrase";
    const matchedWords = new Set<Word>();
    for (let start = 0; start < field.length; start++) {
      work.clauseVisits++;
      if (phraseMatchAt(field, start, phrase.words, isOpen)) {
        collectPhraseMatches(field, start, phraseLen, matchedWords);
      }
      if ((start + 1) % searchChunkWords === 0) work.check();
    }
    return Array.from(matchedWords);
  }
  return matches;
}

function finalizeMatches(matches: SearchMatch[]): TaskSearchResult {
  let sorted = true;
  for (let i = 1; i < matches.length; i++) {
    const prev = matches[i - 1]!;
    const curr = matches[i]!;
    if (prev.field === curr.field) {
      if (
        prev.start > curr.start ||
        (prev.start === curr.start && prev.end > curr.end)
      ) {
        sorted = false;
        break;
      }
    } else if (prev.field === "description") {
      sorted = false;
      break;
    }
  }
  if (!sorted) {
    matches.sort((a, b) =>
      a.field === b.field
        ? a.start - b.start || a.end - b.end
        : a.field === "title"
          ? -1
          : 1,
    );
  }
  const merged: SearchMatch[] = [];
  for (let i = 0; i < matches.length; i++) {
    const match = matches[i]!;
    const previous = merged.at(-1);
    if (
      previous &&
      previous.field === match.field &&
      match.start < previous.end
    )
      merged[merged.length - 1] = {
        ...previous,
        end: Math.max(previous.end, match.end),
      };
    else merged.push(match);
  }
  return { accepted: true, matches: merged };
}

function* evaluateTaskSearchSteps(
  task: TaskSearchInput,
  clauses: readonly SearchClause[],
  execution: TaskSearchExecution,
): Generator<void, TaskSearchResult> {
  if (clauses.length === 0) return { accepted: true, matches: [] };
  const fields: (PreparedField & { field: SearchMatch["field"] })[] = [];
  for (const [field, value] of [
    ["title", task.title],
    ["description", task.description ?? ""],
  ] as const) {
    const prepared =
      typeof value === "string" ? yield* execution.prepare(value) : value;
    execution.work.preparedUnits += prepared.preparedUnits;
    execution.work.check();
    fields.push({ field, ...prepared });
  }
  const matches: SearchMatch[] = [];
  for (const clause of clauses) {
    const occurrences: SearchMatch[] = [];
    for (const { field, words } of fields) {
      const matched = yield* clauseMatches(clause, words, execution.work);
      for (const { start, end } of matched)
        occurrences.push({ field, start, end });
    }
    if (clause.kind === "exclude-word" || clause.kind === "exclude-phrase") {
      if (occurrences.length) return { accepted: false, matches: [] };
    } else {
      if (!occurrences.length) return { accepted: false, matches: [] };
      for (const occurrence of occurrences) matches.push(occurrence);
    }
  }
  return finalizeMatches(matches);
}

function prepareFieldSync(
  value: string,
  execution: TaskSearchExecution,
): PreparedField {
  if (execution.prepareSync !== undefined) return execution.prepareSync(value);
  if (execution.prepare === fieldWords) return prepareField(value);
  const steps = execution.prepare(value);
  let completed = false;
  try {
    while (true) {
      let step: IteratorResult<void, PreparedField>;
      try {
        step = steps.next();
        completed = step.done === true;
      } catch (error) {
        completed = true;
        throw error;
      }
      execution.work.check();
      if (step.done) return step.value;
    }
  } finally {
    if (!completed) steps.return({ words: [], preparedUnits: 0 });
  }
}

function evaluateTaskSearchSync(
  task: TaskSearchInput,
  clauses: readonly SearchClause[],
  execution: TaskSearchExecution,
): TaskSearchResult {
  if (clauses.length === 0) {
    execution.work.check();
    return { accepted: true, matches: [] };
  }
  const titlePrepared =
    typeof task.title === "string"
      ? prepareFieldSync(task.title, execution)
      : task.title;
  execution.work.preparedUnits += titlePrepared.preparedUnits;
  execution.work.check();

  const descriptionRaw = task.description ?? "";
  const descriptionPrepared =
    typeof descriptionRaw === "string"
      ? prepareFieldSync(descriptionRaw, execution)
      : descriptionRaw;
  execution.work.preparedUnits += descriptionPrepared.preparedUnits;
  execution.work.check();

  const matches: SearchMatch[] = [];
  for (let ci = 0; ci < clauses.length; ci++) {
    const clause = clauses[ci]!;
    const titleMatched = clauseMatchesSync(
      clause,
      titlePrepared.words,
      execution.work,
    );
    const descMatched = clauseMatchesSync(
      clause,
      descriptionPrepared.words,
      execution.work,
    );
    const total = titleMatched.length + descMatched.length;
    if (clause.kind === "exclude-word" || clause.kind === "exclude-phrase") {
      if (total > 0) {
        execution.work.check();
        return { accepted: false, matches: [] };
      }
    } else {
      if (total === 0) {
        execution.work.check();
        return { accepted: false, matches: [] };
      }
      for (let wi = 0; wi < titleMatched.length; wi++) {
        const w = titleMatched[wi]!;
        matches.push({ field: "title", start: w.start, end: w.end });
      }
      for (let wi = 0; wi < descMatched.length; wi++) {
        const w = descMatched[wi]!;
        matches.push({ field: "description", start: w.start, end: w.end });
      }
    }
  }
  execution.work.check();
  return finalizeMatches(matches);
}

export function* matchTaskSearchSteps(
  task: TaskSearchInput,
  clauses: readonly SearchClause[],
  execution: TaskSearchExecution = taskSearchExecution(),
): Generator<void, TaskSearchResult> {
  const steps = evaluateTaskSearchSteps(task, clauses, execution);
  let completed = false;
  try {
    while (true) {
      let step: ReturnType<typeof steps.next>;
      try {
        step = steps.next();
        completed = step.done === true;
      } catch (error) {
        completed = true;
        throw error;
      }
      execution.work.check();
      if (step.done) return step.value;
      yield;
    }
  } finally {
    if (!completed) steps.return({ accepted: false, matches: [] });
  }
}

export function matchTaskSearch(
  task: TaskSearchInput,
  clauses: readonly SearchClause[],
  execution: TaskSearchExecution = taskSearchExecution(),
): TaskSearchResult {
  return evaluateTaskSearchSync(task, clauses, execution);
}
