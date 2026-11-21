import { expect, it } from "@effect/vitest";
import { parseTaskFilter } from "@todo/client-core";
import {
  commitChips,
  filterChip,
  profileSuggestions,
  replaceChip,
  searchInput,
} from "../src/search/search-input.ts";

it("commits the original UTF-16 slices and keeps quoted search text", () => {
  const input = ['  😀 P1 @"Work space" "p1 today" -late'];
  const draft = searchInput(input);
  expect(draft.input).toEqual({ kind: "text", text: '😀 "p1 today" -late' });
  expect(draft.predicates).toEqual([]);
  expect(
    draft.draft.ok &&
      draft.draft.typedWords.map(({ start, end }) => [start, end]),
  ).toEqual([
    [5, 7],
    [8, 21],
  ]);
  const committed = commitChips(input);
  expect(
    committed?.map((part) => (typeof part === "string" ? part : part.value)),
  ).toEqual(["P1", '@"Work space"', '😀 "p1 today" -late']);
  expect(searchInput(committed ?? []).predicates).toEqual([
    { kind: "Priority", priority: "P1" },
    { kind: "ProjectName", name: "Work space" },
  ]);
});

it("leaves applied chips intact on an invalid draft and on invalid replacement", () => {
  const p1 = filterChip("p1");
  const tag = filterChip("#ops");
  expect(commitChips([p1, tag, '😀 @"unfinished'])).toBeUndefined();
  expect(searchInput([p1, tag, '😀 @"unfinished']).input).toEqual({
    kind: "mixed",
    source: '😀 @"unfinished',
  });
  expect(replaceChip([p1, tag, "rent"], p1.id, "p4 s:open")).toBeUndefined();
  const result = replaceChip([p1, tag, "rent"], p1.id, "p4");
  expect(result).toEqual([{ ...p1, value: "p4", label: "p4" }, tag, "rent"]);
});

it("builds id-backed suggestions from the supplied Profile's definitions", () => {
  const parsed = parseTaskFilter("project-id:first tag-id:ops-tag");
  if (!parsed.ok) throw new Error("Fixture ids must parse.");
  const [project, tag] = parsed.filter.predicates;
  if (project?.kind !== "ProjectId" || tag?.kind !== "TagId")
    throw new Error("Fixture must have two id filters.");
  const suggestions = profileSuggestions({
    projects: [{ id: project.id, name: "Work space" }],
    tags: [{ id: tag.id, name: "Ops" }],
  });
  expect(suggestions.map(({ char, items }) => [char, items])).toEqual([
    ["@", [{ label: "Work space", value: "project-id:first" }]],
    ["#", [{ label: "Ops", value: "tag-id:ops-tag" }]],
  ]);
  expect(
    profileSuggestions({ projects: [], tags: [] }).map(({ items }) => items),
  ).toEqual([[], []]);
});
