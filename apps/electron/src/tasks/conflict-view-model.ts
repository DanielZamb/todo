import {
  type Choices,
  fieldRows,
  type MergeKey,
  type MergeValues,
  mergeChoices,
  type ResultSource,
  type RowStatus,
  resultSource,
  type TextContext,
  valueText,
} from "./conflict-merge.ts";

// What the Conflict resolution view shows, as data: one row for each field that changed, the words
// of each side, and the result of the choices so far. The view draws it and holds none of it.

export const keyLabels: Readonly<Record<MergeKey, string>> = {
  title: "Title",
  description: "Description",
  priority: "Priority",
  project_id: "Project",
  tags: "Tags",
  due_at: "Due",
  scheduled_at: "Scheduled",
  energy: "Energy",
  estimate_min: "Estimate",
  rule: "Rule",
};

export type ConflictRow = {
  key: MergeKey;
  label: string;
  status: RowStatus;
  before: string;
  mine: string;
  latest: string;
};

type Sides = {
  draft: MergeValues;
  base: MergeValues;
  latest: MergeValues;
  context: TextContext;
};

export function conflictRows({
  draft,
  base,
  latest,
  context,
}: Sides): ConflictRow[] {
  return fieldRows(draft, base, latest).map(({ key, status }) => ({
    key,
    label: keyLabels[key],
    status,
    before: valueText(key, base, context),
    mine: valueText(key, draft, context),
    latest: valueText(key, latest, context),
  }));
}

export type ResultRow = {
  key: MergeKey;
  label: string;
  status: RowStatus;
  // The words the saved Task will hold, or null while an overlap waits for its choice.
  text: string | null;
  source: ResultSource;
};

export function resultRows(sides: Sides, choices: Choices): ResultRow[] {
  const merged = mergeChoices(sides.draft, sides.base, sides.latest, choices);
  return conflictRows(sides).map(({ key, label, status }) => ({
    key,
    label,
    status,
    text:
      status === "conflict" && choices[key] === undefined
        ? null
        : valueText(key, merged, sides.context),
    source: resultSource(status, choices[key]),
  }));
}

export const overlapping = (rows: readonly ConflictRow[]) =>
  rows.filter(({ status }) => status === "conflict").map(({ key }) => key);

export const chooseHeading = (keys: readonly MergeKey[]) =>
  keys.length === 1 && keys[0] === "title"
    ? "Choose the title to keep"
    : "Choose each field to keep";

export const progressText = (chosen: number, total: number) =>
  `${chosen} of ${total} chosen`;

export const footerText = (left: number) =>
  left === 0 ? "Ready to save" : `${left} choice${left === 1 ? "" : "s"} left`;

export const sourceText: Readonly<Record<ResultSource, string>> = {
  yours: "Yours",
  theirs: "Theirs",
  choose: "Choose",
};

export const statusText: Readonly<Record<RowStatus, string>> = {
  conflict: "Both changed",
  yours: "Only you · merges",
  theirs: "Only them · merges",
};

// The choices made, kept with the Version they were made against. A second refusal that names a
// newer Version starts them over: a choice about one Version says nothing about the next.
export type MadeChoices = { version: number; choices: Choices };
export const choicesAt = (made: MadeChoices, version: number): Choices =>
  made.version === version ? made.choices : {};
