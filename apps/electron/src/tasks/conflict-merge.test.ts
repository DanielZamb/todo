import { expect, it } from "@effect/vitest";
import type { SeriesRecurrence } from "./commands.ts";
import {
  allChosen,
  type Choices,
  changedAgainst,
  chooseAll,
  fieldRows,
  type MergeKey,
  type MergeValues,
  mergeChoices,
  mergeFields,
  overlaps,
  resultSource,
  sameValue,
  valuesOf,
  valueText,
  wordDiff,
} from "./conflict-merge.ts";
import { fixtureTask } from "./task-fixture.ts";

// Candidate 15's `conflicts(editor, latest)` and `merge(editor, latest, choices)`, field for field
// (d9a9ef9a apps/electron/src/model.ts:127, :136): the nine fields it knows, and the Series rule that
// this view adds as a tenth. Every case below is a literal value, not a value computed from the code.

// Literal ids and dates, branded the way the Task's own types brand them.
const project = (id: string) => id as NonNullable<MergeValues["project_id"]>;
const tagIds = (ids: readonly string[]) =>
  ids as unknown as MergeValues["tags"];
const calendar = (date: string) =>
  date as Extract<NonNullable<MergeValues["due_at"]>, { kind: "date" }>["date"];
const day = (date: string): NonNullable<MergeValues["due_at"]> => ({
  kind: "date",
  date: calendar(date),
});

const rule = (rrule: string): SeriesRecurrence => ({
  dtstart: { kind: "date", date: calendar("2026-12-07") },
  rrule,
  exdate: [],
});

const base = valuesOf(
  fixtureTask({
    title: "Prepare launch notes",
    description: "Summarize the three headline changes.",
    priority: "P1",
    project_id: null,
    tags: tagIds(["tag-ops"]),
    due_at: null,
    scheduled_at: day("2026-11-23"),
    energy: 4,
    estimate_min: 90,
  }),
  rule("FREQ=WEEKLY;BYDAY=MO"),
);

// For each key: what the draft changed it to (mine) and what the latest accepted Task changed it to
// (theirs); the two differ.
const edits = {
  title: ["Prepare launch notes for the pilot group", "Prepare release notes"],
  description: [
    "Summarize the headline changes.",
    "List the headline changes.",
  ],
  priority: ["P2", "P3"],
  project_id: ["project-launch", "project-website"],
  tags: [
    ["tag-ops", "tag-launch"],
    ["tag-ops", "tag-web"],
  ],
  due_at: [
    { kind: "date", date: "2026-11-24" },
    {
      kind: "instant",
      utc: "2026-11-24T14:00:00Z",
      time_zone: "America/Bogota",
    },
  ],
  scheduled_at: [null, { kind: "date", date: "2026-11-25" }],
  energy: [2, 5],
  estimate_min: [30, null],
  rule: [rule("FREQ=WEEKLY;BYDAY=MO,WE"), rule("FREQ=DAILY")],
} satisfies Record<MergeKey, readonly [unknown, unknown]>;
const keys = Object.keys(edits) as MergeKey[];

const set = (values: MergeValues, key: MergeKey, value: unknown): MergeValues =>
  ({ ...values, [key]: value }) as MergeValues;
const mine = (key: MergeKey) => set(base, key, edits[key][0]);
const theirs = (key: MergeKey) => set(base, key, edits[key][1]);

it("knows the nine fields of candidate 15, in its order", () => {
  expect([...mergeFields]).toEqual([
    "title",
    "description",
    "priority",
    "project_id",
    "tags",
    "due_at",
    "scheduled_at",
    "energy",
    "estimate_min",
  ]);
});

for (const key of keys) {
  it(`${key}: overlaps when both sides changed it, to different values`, () => {
    const draft = mine(key);
    const latest = theirs(key);
    expect(overlaps(draft, base, latest)).toEqual([key]);
  });

  it(`${key}: does not overlap when only the draft changed it, and keeps the draft's value`, () => {
    expect(overlaps(mine(key), base, base)).toEqual([]);
    expect(
      sameValue(key, mergeChoices(mine(key), base, base, {}), mine(key)),
    ).toBe(true);
  });

  it(`${key}: does not overlap when only the latest changed it, and takes the latest value`, () => {
    expect(overlaps(base, base, theirs(key))).toEqual([]);
    expect(
      sameValue(key, mergeChoices(base, base, theirs(key), {}), theirs(key)),
    ).toBe(true);
  });

  it(`${key}: does not overlap when both made the same change`, () => {
    expect(overlaps(mine(key), base, mine(key))).toEqual([]);
  });

  it(`${key}: takes the draft's value for choice "mine" and the latest value for "latest"`, () => {
    const draft = mine(key);
    const latest = theirs(key);
    const kept = mergeChoices(draft, base, latest, { [key]: "mine" });
    const taken = mergeChoices(draft, base, latest, { [key]: "latest" });
    expect(sameValue(key, kept, draft)).toBe(true);
    expect(sameValue(key, taken, latest)).toBe(true);
  });

  it(`${key}: with no choice, a field the draft changed keeps the draft's value, as candidate 15's merge does`, () => {
    const merged = mergeChoices(mine(key), base, theirs(key), {});
    expect(sameValue(key, merged, mine(key))).toBe(true);
  });
}

it("finds nothing when neither side changed anything", () => {
  expect(overlaps(base, base, base)).toEqual([]);
});

it("finds every overlap at once, in the order of the fields, the rule last", () => {
  let draft = base;
  let latest = base;
  for (const key of ["rule", "title", "estimate_min", "tags"] as const) {
    draft = set(draft, key, edits[key][0]);
    latest = set(latest, key, edits[key][1]);
  }
  expect(overlaps(draft, base, latest)).toEqual([
    "title",
    "tags",
    "estimate_min",
    "rule",
  ]);
});

it("has no rule key when the draft carries no rule", () => {
  const { rule: _, ...withoutRule } = mine("title");
  expect(overlaps(withoutRule, base, theirs("title"))).toEqual(["title"]);
  expect("rule" in mergeChoices(withoutRule, base, theirs("title"), {})).toBe(
    false,
  );
  expect(
    fieldRows(
      withoutRule,
      base,
      set(theirs("title"), "rule", rule("FREQ=DAILY")),
    ).map(({ key }) => key),
  ).toEqual(["title"]);
});

it("reads an unset description and an empty one as the same value", () => {
  const unset = { ...base, description: null };
  const empty = { ...base, description: "" };
  expect(sameValue("description", unset, empty)).toBe(true);
  expect(
    overlaps(empty, unset, set(unset, "description", "A new line.")),
  ).toEqual([]);
});

it("reads the same time as the same value whatever the order of its keys", () => {
  const written = set(base, "due_at", {
    kind: "instant",
    utc: "2026-11-24T14:00:00Z",
    time_zone: "America/Bogota",
  });
  const reordered = set(base, "due_at", {
    time_zone: "America/Bogota",
    utc: "2026-11-24T14:00:00Z",
    kind: "instant",
  });
  expect(sameValue("due_at", written, reordered)).toBe(true);
  expect(overlaps(written, base, reordered)).toEqual([]);
});

it("reads the same Tags in another order as a change, as candidate 15 does", () => {
  const ab = set(base, "tags", ["tag-a", "tag-b"]);
  const ba = set(base, "tags", ["tag-b", "tag-a"]);
  expect(sameValue("tags", ab, ba)).toBe(false);
  expect(overlaps(ab, base, ba)).toEqual(["tags"]);
});

it("reads a date and an instant as different times, and a time and none as different", () => {
  const date = set(base, "due_at", { kind: "date", date: "2026-11-24" });
  const instant = set(base, "due_at", {
    kind: "instant",
    utc: "2026-11-24T00:00:00Z",
    time_zone: "UTC",
  });
  expect(sameValue("due_at", date, instant)).toBe(false);
  expect(sameValue("due_at", date, base)).toBe(false);
});

it("lists what changed: a conflict, yours, theirs, and nothing for a field both set alike", () => {
  const draft: MergeValues = {
    ...base,
    title: "Prepare launch notes for the pilot group",
    description: "Summarize the headline changes.",
    priority: "P2",
    energy: 2,
  };
  const latest: MergeValues = {
    ...base,
    title: "Prepare release notes",
    priority: "P3",
    project_id: project("project-website"),
    energy: 2,
  };
  expect(fieldRows(draft, base, latest)).toEqual([
    { key: "title", status: "conflict" },
    { key: "description", status: "yours" },
    { key: "priority", status: "conflict" },
    { key: "project_id", status: "theirs" },
  ]);
});

it("changes nothing against the latest when every field already holds the latest value", () => {
  const latest = theirs("title");
  expect(changedAgainst(latest, mergeChoices(base, base, latest, {}))).toEqual(
    [],
  );
});

it("names the fields a resolved save must send against the latest Version", () => {
  const draft: MergeValues = {
    ...base,
    title: "Prepare launch notes for the pilot group",
    description: "Summarize the headline changes.",
  };
  const latest: MergeValues = { ...base, title: "Prepare release notes" };
  expect(
    changedAgainst(
      latest,
      mergeChoices(draft, base, latest, { title: "mine" }),
    ),
  ).toEqual(["title", "description"]);
  expect(
    changedAgainst(
      latest,
      mergeChoices(draft, base, latest, { title: "latest" }),
    ),
  ).toEqual(["description"]);
});

it("needs a choice for every overlap, and for no other field", () => {
  const overlapping: MergeKey[] = ["title", "priority"];
  expect(allChosen(overlapping, {})).toBe(false);
  expect(allChosen(overlapping, { title: "mine" })).toBe(false);
  expect(allChosen(overlapping, { title: "mine", priority: "latest" })).toBe(
    true,
  );
  expect(allChosen([], {})).toBe(true);
  expect(allChosen(overlapping, { description: "mine" } as Choices)).toBe(
    false,
  );
});

it("keeps all mine and keeps all theirs choose every overlap at once", () => {
  expect(chooseAll(["title", "priority"], "mine")).toEqual({
    title: "mine",
    priority: "mine",
  });
  expect(chooseAll(["title", "priority"], "latest")).toEqual({
    title: "latest",
    priority: "latest",
  });
  expect(chooseAll([], "mine")).toEqual({});
});

it("says where each field of the result comes from", () => {
  expect(resultSource("conflict", undefined)).toBe("choose");
  expect(resultSource("conflict", "mine")).toBe("yours");
  expect(resultSource("conflict", "latest")).toBe("theirs");
  expect(resultSource("yours", undefined)).toBe("yours");
  expect(resultSource("theirs", undefined)).toBe("theirs");
});

it("marks the words that differ on both sides, as candidate 15's Difference does", () => {
  expect(
    wordDiff(
      "Prepare launch notes for the pilot group",
      "Prepare release notes",
    ),
  ).toEqual({
    before: "Prepare ",
    changed: "launch notes for the pilot group",
    after: "",
  });
  expect(
    wordDiff(
      "Prepare release notes",
      "Prepare launch notes for the pilot group",
    ),
  ).toEqual({ before: "Prepare ", changed: "release notes", after: "" });
});

it("keeps the common words after the difference", () => {
  expect(
    wordDiff("Fix the login bug today", "Fix the signup bug today"),
  ).toEqual({
    before: "Fix the ",
    changed: "login",
    after: " bug today",
  });
});

it("marks nothing for identical text, and everything for text with no common word", () => {
  expect(wordDiff("Same words", "Same words")).toEqual({
    before: "Same words",
    changed: "",
    after: "",
  });
  expect(wordDiff("alpha beta", "gamma")).toEqual({
    before: "",
    changed: "alpha beta",
    after: "",
  });
  expect(wordDiff("", "something")).toEqual({
    before: "",
    changed: "",
    after: "",
  });
});

it("reads whitespace as part of the words, so a changed gap is marked", () => {
  expect(wordDiff("a  b", "a b")).toEqual({
    before: "a",
    changed: "  ",
    after: "b",
  });
});

const context = {
  projects: [{ id: "project-launch", name: "Launch" }],
  tags: [
    { id: "tag-ops", name: "ops" },
    { id: "tag-launch", name: "launch" },
  ],
  time: (value: { kind: string; date?: string; utc?: string }) =>
    value.kind === "date" ? `date ${value.date}` : `instant ${value.utc}`,
  rule: (value: SeriesRecurrence) => `rule ${value.rrule}`,
};

it("writes each field as the words a card shows", () => {
  const values: MergeValues = {
    ...base,
    project_id: project("project-launch"),
    tags: tagIds(["tag-ops", "tag-launch", "tag-new"]),
    due_at: day("2026-11-24"),
    scheduled_at: null,
    energy: null,
    estimate_min: 45,
  };
  const text = (key: MergeKey) => valueText(key, values, context);
  expect(text("title")).toBe("Prepare launch notes");
  expect(text("description")).toBe("Summarize the three headline changes.");
  expect(text("priority")).toBe("P1");
  expect(text("project_id")).toBe("Launch");
  expect(text("tags")).toBe("ops, launch, tag-new");
  expect(text("due_at")).toBe("date 2026-11-24");
  expect(text("scheduled_at")).toBe("None");
  expect(text("energy")).toBe("None");
  expect(text("estimate_min")).toBe("45");
  expect(text("rule")).toBe("rule FREQ=WEEKLY;BYDAY=MO");
});

it("writes an unset value as words, never as a blank card", () => {
  const unset: MergeValues = {
    ...base,
    description: null,
    project_id: null,
    tags: [],
    rule: null,
  };
  const text = (key: MergeKey) => valueText(key, unset, context);
  expect(text("description")).toBe("None");
  expect(text("project_id")).toBe("No Project");
  expect(text("tags")).toBe("No Tags");
  expect(text("rule")).toBe("No rule");
  expect(
    valueText(
      "project_id",
      { ...base, project_id: project("project-gone") },
      context,
    ),
  ).toBe("project-gone");
});
