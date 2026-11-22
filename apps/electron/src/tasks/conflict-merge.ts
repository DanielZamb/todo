import type { SeriesRecurrence, Task } from "./commands.ts";

// The overlap and merge rules of the Conflict resolution view, as pure functions. They hold no
// domain rule and touch no network: given the draft, the base the draft started from and the
// latest accepted Task, they say which fields overlap and what the result of a set of choices is.
//
// Candidate 15's `conflicts(editor, latest)` and `merge(editor, latest, choices)`
// (d9a9ef9a apps/electron/src/model.ts:127 and :136), field for field:
//   - nine fields: title, description, priority, project_id, tags, due_at, scheduled_at, energy,
//     estimate_min;
//   - a field OVERLAPS when the draft changed it, the latest accepted Task changed it, and the two
//     values differ;
//   - the result takes the latest value when the person chose "latest" or when the draft did not
//     change the field, and the draft's value otherwise.
// The Series rule is a tenth key. Candidate 15's `conflicts` has no rule (an approved difference,
// L3 decisions.md 07:42): it overlaps by the same three-way test and takes a choice like a field.
// It exists only when the draft carries a rule (`rule` is not undefined).
//
// Two differences from candidate 15 that do not change which fields overlap: values are compared
// by structure, not by `JSON.stringify` (a time written with its keys in another order is the same
// time), and the draft holds ids only (candidate 15's draft could also hold a Project or Tags
// typed by name, which the rewrite's editor does not).

export const mergeFields = [
  "title",
  "description",
  "priority",
  "project_id",
  "tags",
  "due_at",
  "scheduled_at",
  "energy",
  "estimate_min",
] as const;
export type MergeField = (typeof mergeFields)[number];
export type MergeKey = MergeField | "rule";

export type MergeValues = Pick<Task, MergeField> & {
  // The Series rule, when the draft is a Series'. `null` is a Task with no rule.
  readonly rule?: SeriesRecurrence | null;
};
export type Choice = "mine" | "latest";
export type Choices = Partial<Record<MergeKey, Choice>>;

// The values of a Task that conflict can touch.
export function valuesOf(
  task: Pick<Task, MergeField>,
  rule?: SeriesRecurrence | null,
): MergeValues {
  return {
    title: task.title,
    description: task.description,
    priority: task.priority,
    project_id: task.project_id,
    tags: task.tags,
    due_at: task.due_at,
    scheduled_at: task.scheduled_at,
    energy: task.energy,
    estimate_min: task.estimate_min,
    ...(rule === undefined ? {} : { rule }),
  };
}

export const keysOf = (values: MergeValues): readonly MergeKey[] =>
  values.rule === undefined ? mergeFields : [...mergeFields, "rule"];

// An unset description is "" for candidate 15's editor and null for the Task: the same value.
const comparable = (key: MergeKey, values: MergeValues): unknown =>
  key === "description"
    ? (values.description ?? "")
    : key === "rule"
      ? (values.rule ?? null)
      : values[key];

function equal(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (
    typeof left !== "object" ||
    typeof right !== "object" ||
    left === null ||
    right === null
  )
    return false;
  if (Array.isArray(left) || Array.isArray(right))
    return (
      Array.isArray(left) &&
      Array.isArray(right) &&
      left.length === right.length &&
      left.every((item, index) => equal(item, right[index]))
    );
  const keys = Object.keys(left);
  return (
    keys.length === Object.keys(right).length &&
    keys.every(
      (key) =>
        key in right &&
        equal(
          (left as Record<string, unknown>)[key],
          (right as Record<string, unknown>)[key],
        ),
    )
  );
}

export const sameValue = (
  key: MergeKey,
  left: MergeValues,
  right: MergeValues,
) => equal(comparable(key, left), comparable(key, right));

// The fields where both sides changed the value away from the base and now differ. Each needs a choice.
export function overlaps(
  draft: MergeValues,
  base: MergeValues,
  latest: MergeValues,
): MergeKey[] {
  return keysOf(draft).filter(
    (key) =>
      !sameValue(key, draft, base) &&
      !sameValue(key, latest, base) &&
      !sameValue(key, draft, latest),
  );
}

// What changed, one row for each field a side changed that is not already the same on both.
export type RowStatus = "conflict" | "yours" | "theirs";
export function fieldRows(
  draft: MergeValues,
  base: MergeValues,
  latest: MergeValues,
): { key: MergeKey; status: RowStatus }[] {
  const overlapping = new Set(overlaps(draft, base, latest));
  return keysOf(draft).flatMap((key) => {
    const mine = !sameValue(key, draft, base);
    const theirs = !sameValue(key, latest, base);
    const status: RowStatus | undefined = overlapping.has(key)
      ? "conflict"
      : mine && !theirs
        ? "yours"
        : theirs && !mine
          ? "theirs"
          : undefined;
    return status ? [{ key, status }] : [];
  });
}

// The values Save resolution writes. A field takes the latest accepted value when the person chose
// it or when the draft never changed it; otherwise the draft's. A changed field with no choice
// keeps the draft's, as candidate 15's merge does (the view never saves before every overlap is chosen).
export function mergeChoices(
  draft: MergeValues,
  base: MergeValues,
  latest: MergeValues,
  choices: Choices,
): MergeValues {
  const from = (key: MergeKey) =>
    choices[key] === "latest" || sameValue(key, draft, base) ? latest : draft;
  return {
    title: from("title").title,
    description: from("description").description,
    priority: from("priority").priority,
    project_id: from("project_id").project_id,
    tags: from("tags").tags,
    due_at: from("due_at").due_at,
    scheduled_at: from("scheduled_at").scheduled_at,
    energy: from("energy").energy,
    estimate_min: from("estimate_min").estimate_min,
    ...(draft.rule === undefined ? {} : { rule: from("rule").rule }),
  };
}

// The keys whose merged value differs from the latest accepted Task: what the save must send, at the
// latest Version.
export function changedAgainst(
  latest: MergeValues,
  merged: MergeValues,
): MergeKey[] {
  return keysOf(merged).filter((key) => !sameValue(key, merged, latest));
}

// Every overlap has a choice. Nothing is chosen for a field that does not overlap.
export const allChosen = (overlapping: readonly MergeKey[], choices: Choices) =>
  overlapping.every((key) => choices[key] !== undefined);

export function chooseAll(
  overlapping: readonly MergeKey[],
  choice: Choice,
): Choices {
  return Object.fromEntries(overlapping.map((key) => [key, choice]));
}

// Where a field of the result comes from, for the result list.
export type ResultSource = "yours" | "theirs" | "choose";
export function resultSource(
  status: RowStatus,
  choice: Choice | undefined,
): ResultSource {
  if (status === "conflict")
    return choice === "mine"
      ? "yours"
      : choice === "latest"
        ? "theirs"
        : "choose";
  return status;
}

// The word-level difference of one side against the other, as data: the common words before, the
// differing middle (the part to mark) and the common words after. Candidate 15's `Difference`
// (renderer.tsx:254), unchanged: it compares words and the whitespace between them, from both ends.
export function wordDiff(value: string, other: string) {
  const words = value.split(/(\s+)/);
  const compared = other.split(/(\s+)/);
  let start = 0;
  while (start < words.length && words[start] === compared[start]) start++;
  let end = words.length;
  let comparedEnd = compared.length;
  while (
    end > start &&
    comparedEnd > start &&
    words[end - 1] === compared[comparedEnd - 1]
  ) {
    end--;
    comparedEnd--;
  }
  return {
    before: words.slice(0, start).join(""),
    changed: words.slice(start, end).join(""),
    after: words.slice(end).join(""),
  };
}

// A value as the words the cards show. Candidate 15's `conflictText` (model.ts), with an empty
// description read as "None" like any other unset value, so a card is never blank. The time and
// the rule are written by the caller, which owns their formats.
export type TextContext = {
  readonly projects: readonly { id: string; name: string }[];
  readonly tags: readonly { id: string; name: string }[];
  readonly time: (value: NonNullable<Task["due_at"]>) => string;
  readonly rule: (value: SeriesRecurrence) => string;
};
export function valueText(
  key: MergeKey,
  values: MergeValues,
  context: TextContext,
): string {
  switch (key) {
    case "due_at":
    case "scheduled_at": {
      const value = values[key];
      return value ? context.time(value) : "None";
    }
    case "project_id":
      return values.project_id === null
        ? "No Project"
        : (context.projects.find(({ id }) => id === values.project_id)?.name ??
            values.project_id);
    case "tags":
      return (
        values.tags
          .map(
            (id) => context.tags.find((entry) => entry.id === id)?.name ?? id,
          )
          .join(", ") || "No Tags"
      );
    case "rule":
      return values.rule ? context.rule(values.rule) : "No rule";
    case "description":
      return values.description || "None";
    default:
      return String(values[key] ?? "None");
  }
}
