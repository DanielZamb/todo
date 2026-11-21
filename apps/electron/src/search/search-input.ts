import {
  formatTaskPredicate,
  type ProfileSnapshot,
  parseMixedTaskQuery,
  parseTaskFilter,
  type TaskPredicate,
  type TaskQuery,
} from "@todo/client-core";
import type {
  Token,
  TokenCodec,
  TokenInputValue,
} from "@ui-sdk/react/token-input";
import type { TriggerDefinition } from "@ui-sdk/react/trigger-menu";

export const filterCodec: TokenCodec = {
  format: (token) => token.value,
  parse: (text) => [text],
};

export function filterChip(value: string, label = value): Token {
  return { id: crypto.randomUUID(), type: "filter", value, label };
}

export function searchInput(value: TokenInputValue) {
  const chips = value.filter((part): part is Token => typeof part !== "string");
  const source = value.filter((part) => typeof part === "string").join(" ");
  const draft = parseMixedTaskQuery(source);
  const predicates = chips.flatMap(({ value }) => {
    const parsed = parseTaskFilter(value);
    return parsed.ok ? parsed.filter.predicates : [];
  });
  const input: TaskQuery["input"] = !draft.ok
    ? { kind: "mixed", source }
    : draft.text === undefined
      ? undefined
      : { kind: "text", text: draft.text };
  return { chips, source, draft, predicates, input };
}

export function commitChips(value: TokenInputValue) {
  const { chips, draft, source } = searchInput(value);
  if (!draft.ok || draft.typedWords.length === 0) return undefined;
  return [
    ...chips,
    ...draft.typedWords.map(({ start, end }) =>
      filterChip(source.slice(start, end)),
    ),
    ...(draft.text === undefined ? [] : [draft.text]),
  ];
}

export function replaceChip(
  value: TokenInputValue,
  id: string | undefined,
  word: string,
) {
  if (id === undefined) return undefined;
  const result = parseTaskFilter(word);
  if (!result.ok || result.filter.predicates.length !== 1) return undefined;
  return value.map((part) =>
    typeof part === "string" || part.id !== id
      ? part
      : { ...part, value: word, label: word },
  );
}

export function profileSuggestions({
  projects,
  tags,
}: {
  projects: readonly Pick<
    ProfileSnapshot["catalog"]["projects"][number],
    "id" | "name"
  >[];
  tags: readonly Pick<
    ProfileSnapshot["catalog"]["tags"][number],
    "id" | "name"
  >[];
}): TriggerDefinition<string>[] {
  const definition = (
    char: "@" | "#",
    choices: readonly {
      readonly name: string;
      readonly predicate: TaskPredicate;
    }[],
  ): TriggerDefinition<string> => ({
    char,
    type: "filter",
    items: choices.map(({ name, predicate }) => ({
      value: formatTaskPredicate(predicate),
      label: name,
    })),
    insert: ({ value, label }) => filterChip(value, `${char}${label}`),
  });
  return [
    definition(
      "@",
      projects.map(({ id, name }) => ({
        name,
        predicate: { kind: "ProjectId", id },
      })),
    ),
    definition(
      "#",
      tags.map(({ id, name }) => ({
        name,
        predicate: { kind: "TagId", id },
      })),
    ),
  ];
}
