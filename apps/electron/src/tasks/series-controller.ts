import type { InteractionCategory } from "@todo/profiler";
import {
  createSeries,
  editSeries,
  type SeriesRecurrence,
  setRecurrence,
  skipOccurrence,
  type Task,
  type TaskCall,
  type TaskDraft,
} from "./commands.ts";
import type { TextContext } from "./conflict-merge.ts";
import type { Resolution } from "./conflict-view-model.ts";
import { seriesStartFor } from "./series-dialog-state.ts";
import type { InitialDependencyCandidate } from "./series-extra-controls.tsx";
import type { SeriesConflict, SeriesController } from "./series-recurrence.tsx";
import { seriesInteraction } from "./task-editor-interactions.ts";
import type { EditorDraft, ParkedRule } from "./task-editor-state.ts";
import type { Settled } from "./task-write.ts";

type Submit = (
  call: TaskCall,
  task: Task["id"],
  category: InteractionCategory,
  event: Event,
  complete?: (outcome: Settled) => void,
) => void;

// The Version a Save Series or a Skip Occurrence carries: the one the dialog opened on, or an older one a field draft
// started from, never the live Version at the moment of the click (candidate 15 sends the editor's base, renderer.tsx:1203).
// A rule edited, or an Occurrence skipped, against Version N is a change to Version N: when another client has moved on to
// N+1 meanwhile, the write must be refused, not accepted over their rule or on a different Occurrence unseen.
export const dialogVersion = (
  openedAt: Task["version"],
  draftBase: Task["version"] | undefined,
): Task["version"] =>
  draftBase !== undefined && draftBase < openedAt ? draftBase : openedAt;

// The two writes that act on the dialog's own Version, bound to the Version the dialog opened on (read when the person
// presses, so a dialog that opens again carries the new one).
export const atOpened = (
  controller: Pick<SeriesController, "save" | "skip"> &
    Partial<Pick<SeriesController, "attach" | "detach">>,
  opened: { readonly current: Pick<Task, "version"> },
) => ({
  save: (recurrence: SeriesRecurrence, event: Event, done: () => void) =>
    controller.save(recurrence, event, done, opened.current.version),
  skip: (event: Event, done: () => void) =>
    controller.skip(event, done, opened.current.version),
  ...(controller.attach && {
    attach: (recurrence: SeriesRecurrence, event: Event, done: () => void) =>
      controller.attach?.(recurrence, event, done, opened.current.version),
  }),
  ...(controller.detach && {
    detach: (event: Event, done: () => void) =>
      controller.detach?.(event, done, opened.current.version),
  }),
});

// The Series dialog writes through the editor's own write, so a refusal, an
// unknown outcome or a stale scope leaves the dialog open and every draft where
// it was: `done` and `saved` run only when the write settled.
export function seriesController({
  task,
  draft,
  rule,
  values,
  conflict,
  compact,
  names,
  candidates,
  today,
  locked,
  busy,
  alert,
  submit,
  saved,
  dialog,
  park,
  request,
  resolved,
  openCreated,
}: {
  task: Task;
  // The field part of the editor's draft, when it holds one; a rule parked alone is `rule`.
  draft: EditorDraft | undefined;
  rule: ParkedRule | undefined;
  values: TaskDraft;
  // The latest accepted Version when a refusal named one. While it stands the dialog sends
  // nothing but the resolution, at that Version.
  conflict: SeriesConflict | undefined;
  compact: boolean;
  names: Pick<TextContext, "projects" | "tags">;
  candidates?: readonly InitialDependencyCandidate[];
  today: string;
  locked: boolean;
  busy: boolean;
  alert?: string;
  submit: Submit;
  saved: () => void;
  // Open the Task Create Series made, once the snapshot holds it.
  openCreated: (created: Task["id"]) => void;
  // Told when the dialog opens and closes (series-recurrence.tsx).
  dialog?: (open: boolean) => void;
  // Park the dialog's rule draft with the Task (or take it away); it carries the Task the dialog opened on.
  park: (rule: ParkedRule | undefined) => void;
  // Counts the editor's requests to open the dialog on its parked draft (Save and Review conflict).
  request: number;
  // What a settled resolution kept, said in the Task details.
  resolved: (resolution: Resolution) => void;
}): SeriesController {
  const base = draft?.base ?? task;
  return {
    // What the dialog opens on: the base of the rule parked, else of the fields parked, else the Task as it is.
    opened: rule?.base ?? base,
    parked: rule,
    park,
    request,
    conflict,
    compact,
    names,
    candidates,
    dialog,
    start: seriesStartFor(task, today),
    today,
    locked,
    busy,
    alert,
    taskStatus: task.status,
    create: (recurrence, event, done, dependsOn) =>
      submit(
        createSeries(base, values, recurrence, dependsOn),
        task.id,
        seriesInteraction.create,
        event,
        ({ created }) => {
          done();
          if (created !== undefined) openCreated(created);
        },
      ),
    save: (recurrence, event, done, openedAt = task.version) =>
      submit(
        editSeries(
          base,
          values,
          dialogVersion(openedAt, draft?.base.version),
          recurrence,
        ),
        task.id,
        seriesInteraction.save,
        event,
        () => {
          saved();
          done();
        },
      ),
    attach: (recurrence, event, done, openedAt = task.version) =>
      submit(
        setRecurrence(
          base,
          values,
          dialogVersion(openedAt, draft?.base.version),
          recurrence,
        ),
        task.id,
        seriesInteraction.save,
        event,
        () => {
          saved();
          done();
        },
      ),
    detach: (event, done, openedAt = task.version) =>
      submit(
        setRecurrence(
          base,
          values,
          dialogVersion(openedAt, draft?.base.version),
          null,
        ),
        task.id,
        seriesInteraction.save,
        event,
        () => {
          saved();
          done();
        },
      ),
    // Skip carries no draft, but it skips the Occurrence the dialog opened on: at that Version, as Save Series.
    skip: (event, done, openedAt = task.version) =>
      submit(
        skipOccurrence(task, dialogVersion(openedAt, draft?.base.version)),
        task.id,
        seriesInteraction.skip,
        event,
        done,
      ),
    // The merged values against the latest accepted Version, so only what differs from it is sent.
    resolve: (recurrence, merged, event, done, resolution, action) => {
      if (!conflict) return;
      const { latest } = conflict;
      const effectiveAction = action ?? conflict.action;
      if (effectiveAction === "skip") {
        submit(
          skipOccurrence(latest, latest.version),
          task.id,
          seriesInteraction.skip,
          event,
          () => {
            if (resolution) resolved(resolution);
            done();
          },
        );
        return;
      }
      const nextRule = merged.rule === undefined ? recurrence : merged.rule;
      const useSetRecurrence =
        nextRule === null ||
        effectiveAction === "attach" ||
        effectiveAction === "detach";
      if (!useSetRecurrence && nextRule === null) return;
      submit(
        useSetRecurrence
          ? setRecurrence(latest, merged, latest.version, nextRule)
          : editSeries(
              latest,
              merged,
              latest.version,
              nextRule as SeriesRecurrence,
            ),
        task.id,
        seriesInteraction.save,
        event,
        () => {
          saved();
          if (resolution) resolved(resolution);
          done();
        },
      );
    },
  };
}

export function dependencyCandidates<I extends string, S extends string>(
  tasks: Iterable<{ id: I; title: string; status: S }> | undefined,
  excludeId: I,
) {
  if (!tasks) return [];
  return [...tasks]
    .filter((candidate) => candidate.id !== excludeId)
    .map((candidate) => ({
      id: candidate.id,
      title: candidate.title,
      status: candidate.status,
    }))
    .toSorted(
      (left, right) =>
        left.title.localeCompare(right.title) ||
        left.id.localeCompare(right.id),
    );
}

export function editorRecurrenceMenu({
  task,
  base = task,
  values,
  hasSeriesRule,
  disabled,
  submit,
  onStartDetach,
  onDetached,
  onStartAttach,
}: {
  task: Parameters<typeof seriesController>[0]["task"];
  base?: Parameters<typeof seriesController>[0]["task"];
  values: Parameters<typeof seriesController>[0]["values"];
  hasSeriesRule: boolean;
  disabled: boolean;
  submit: Parameters<typeof seriesController>[0]["submit"];
  onStartDetach: () => void;
  onDetached: () => void;
  onStartAttach: () => void;
}):
  | { kind: "detach"; disabled: boolean; onSelect: (event: Event) => void }
  | { kind: "attach"; disabled: boolean; onSelect: () => void }
  | undefined {
  if (hasSeriesRule) {
    return {
      kind: "detach",
      disabled,
      onSelect: (event) => {
        onStartDetach();
        submit(
          setRecurrence(base, values, base.version, null),
          task.id,
          seriesInteraction.save,
          event,
          onDetached,
        );
      },
    };
  }
  if (
    !task.occurrence &&
    (task.status === "open" || task.status === "snoozed")
  ) {
    return {
      kind: "attach",
      disabled,
      onSelect: onStartAttach,
    };
  }
  return undefined;
}

export function editorSeriesConflict<
  T extends Parameters<typeof seriesController>[0]["task"],
  V extends Parameters<typeof seriesController>[0]["values"],
>(
  standing: T | undefined,
  base: T,
  values: V,
  newer: NonNullable<
    Parameters<typeof seriesController>[0]["conflict"]
  >["newer"],
  action: NonNullable<
    Parameters<typeof seriesController>[0]["conflict"]
  >["action"],
): Parameters<typeof seriesController>[0]["conflict"] {
  return standing
    ? { latest: standing, base, values, newer, action }
    : undefined;
}

export function editorProjectName(
  fallbackId: string | null,
  draftId: string | null | undefined,
  draftName: string | undefined,
  projects: readonly { id: string; name: string }[],
): string {
  if (draftName?.trim()) return draftName.trim();
  const id = draftId !== undefined ? draftId : fallbackId;
  if (id === null) return "No Project";
  return projects.find((project) => project.id === id)?.name ?? id;
}
