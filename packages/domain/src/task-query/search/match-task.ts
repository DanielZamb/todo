import { prefixMatcher } from "./damerau-prefix.ts";
import type { SearchClause } from "./parse-search.ts";
import { fieldWords, type PreparedField, type Word } from "./prepare-field.ts";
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
};
export const taskSearchExecution = (): TaskSearchExecution => ({
  work: new TaskSearchWork(),
  prepare: fieldWords,
});

const searchChunkWords = 512;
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
    const matchedWords = new Set<Word>();
    for (let start = 0; start < field.length; start++) {
      work.clauseVisits++;
      const candidate = field.slice(start, start + phrase.words.length);
      if (
        candidate.length === phrase.words.length &&
        phrase.words.every((word, index) => {
          const target = candidate[index]?.text;
          return (
            target !== undefined &&
            (phrase.kind === "open-phrase" && index === phrase.words.length - 1
              ? target.startsWith(word)
              : target === word)
          );
        })
      )
        for (const word of candidate) matchedWords.add(word);
      if ((start + 1) % searchChunkWords === 0) yield;
    }
    return Array.from(matchedWords);
  }
  return matches;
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
  matches.sort((a, b) =>
    a.field === b.field
      ? a.start - b.start || a.end - b.end
      : a.field === "title"
        ? -1
        : 1,
  );
  const merged: SearchMatch[] = [];
  for (const match of matches) {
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
) {
  const steps = matchTaskSearchSteps(task, clauses, execution);
  let step = steps.next();
  while (!step.done) step = steps.next();
  return step.value;
}
