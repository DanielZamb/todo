import {
  inputLimits,
  parseMixedTaskQuery,
  parseTaskFilter,
  type TaskFilter,
  type TaskFilterError,
  type TypedFilterWord,
} from "@todo/domain";
import { invalidArgs } from "../failures.ts";
import type { TaskQuery } from "./types.ts";

type Input =
  | {
      readonly kind: "parsed";
      readonly text: string | undefined;
      readonly filter: TaskFilter;
      readonly typedWords: readonly TypedFilterWord[];
    }
  | {
      readonly kind: "invalid_filter";
      readonly errors: readonly TaskFilterError[];
    };

export function parseQueryInput({ filter, input }: TaskQuery): Input {
  let text = input && "text" in input ? input.text : undefined;
  let typedWords: readonly TypedFilterWord[] = [];
  let predicates = filter?.predicates ?? [];
  if (input?.kind === "mixed") {
    const parsed = parseMixedTaskQuery(input.source);
    if (!parsed.ok) return { kind: "invalid_filter", errors: parsed.errors };
    text = parsed.text;
    typedWords = parsed.typedWords;
    predicates = [...predicates, ...parsed.filter.predicates];
  } else if (input?.kind === "filter") {
    const parsed = parseTaskFilter(input.source);
    if (!parsed.ok) return { kind: "invalid_filter", errors: parsed.errors };
    predicates = [...predicates, ...parsed.filter.predicates];
  }
  if (text !== undefined && text.length > inputLimits.searchText)
    throw invalidArgs(
      `Task search accepts at most ${inputLimits.searchText} UTF-16 code units.`,
    );
  return {
    kind: "parsed",
    text,
    typedWords,
    filter: { kind: "And", predicates },
  };
}
