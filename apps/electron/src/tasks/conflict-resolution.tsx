import { type Ref, useState } from "react";
import type { ShellProfiler } from "../shell/interaction.ts";
import {
  allChosen,
  type MergeValues,
  mergeChoices,
  type TextContext,
} from "./conflict-merge.ts";
import { ConflictView } from "./conflict-view.tsx";
import {
  choicesAt,
  conflictRows,
  type MadeChoices,
  overlapping,
  type Resolution,
  resolutionKind,
  resultRows,
} from "./conflict-view-model.ts";

// What a host gives the Conflict resolution view: the draft, the Version it started from and the latest
// accepted one, as the values conflict can touch, and what to do with the result. The choices are kept here,
// for the Version they were made against: a second refusal that names a newer Version starts them over.
export type ConflictResolutionProps = {
  mode: "edit" | "retry";
  host: "pane" | "dialog";
  compact: boolean;
  baseVersion: number;
  latestVersion: number;
  draft: MergeValues;
  base: MergeValues;
  latest: MergeValues;
  context: TextContext;
  pending: boolean;
  readOnly: boolean;
  error?: string | undefined;
  hold?: string | undefined;
  newer?: boolean;
  headingRef: Ref<HTMLHeadingElement>;
  backLabel?: string;
  onBack: (event: Event) => void;
  // The values Save resolution writes: the draft with every choice applied. Retry sends no values.
  onSave: (merged: MergeValues, event: Event, resolution: Resolution) => void;
  profiler?: ShellProfiler | undefined;
};

export function ConflictResolution({
  draft,
  base,
  latest,
  context,
  latestVersion,
  onSave,
  ...view
}: ConflictResolutionProps) {
  const [made, setMade] = useState<MadeChoices>({
    version: latestVersion,
    choices: {},
  });
  const choices = choicesAt(made, latestVersion);
  const sides = { draft, base, latest, context };
  const rows = view.mode === "retry" ? [] : conflictRows(sides);
  const owed = overlapping(rows);
  return (
    <ConflictView
      {...view}
      latestVersion={latestVersion}
      rows={rows}
      result={view.mode === "retry" ? [] : resultRows(sides, choices)}
      choices={choices}
      onChoose={(next) => setMade({ version: latestVersion, choices: next })}
      onSave={(event) => {
        if (view.hold !== undefined || !allChosen(owed, choices)) return;
        onSave(
          mergeChoices(draft, base, latest, choices),
          event,
          resolutionKind(
            view.mode === "retry" ? [] : resultRows(sides, choices),
          ),
        );
      }}
    />
  );
}
