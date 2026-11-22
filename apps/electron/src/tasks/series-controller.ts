import type { InteractionCategory } from "@todo/profiler";
import {
  createSeries,
  editSeries,
  type SeriesRecurrence,
  skipOccurrence,
  type Task,
  type TaskCall,
  type TaskDraft,
} from "./commands.ts";
import type { TextContext } from "./conflict-merge.ts";
import { seriesStartFor } from "./series-dialog-state.ts";
import type { SeriesConflict, SeriesController } from "./series-recurrence.tsx";
import { seriesInteraction } from "./task-editor-interactions.ts";
import type { EditorDraft } from "./task-editor-state.ts";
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
  controller: Pick<SeriesController, "save" | "skip">,
  opened: { readonly current: Task["version"] },
) => ({
  save: (recurrence: SeriesRecurrence, event: Event, done: () => void) =>
    controller.save(recurrence, event, done, opened.current),
  skip: (event: Event, done: () => void) =>
    controller.skip(event, done, opened.current),
});

// The Series dialog writes through the editor's own write, so a refusal, an
// unknown outcome or a stale scope leaves the dialog open and every draft where
// it was: `done` and `saved` run only when the write settled.
export function seriesController({
  task,
  draft,
  values,
  conflict,
  compact,
  names,
  today,
  locked,
  busy,
  alert,
  submit,
  saved,
  dialog,
  openCreated,
}: {
  task: Task;
  draft: EditorDraft | undefined;
  values: TaskDraft;
  // The latest accepted Version when a refusal named one. While it stands the dialog sends
  // nothing but the resolution, at that Version.
  conflict: SeriesConflict | undefined;
  compact: boolean;
  names: Pick<TextContext, "projects" | "tags">;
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
}): SeriesController {
  const base = draft?.base ?? task;
  return {
    version: task.version,
    conflict,
    compact,
    names,
    dialog,
    start: seriesStartFor(task, today),
    today,
    locked,
    busy,
    alert,
    create: (recurrence, event, done) =>
      submit(
        createSeries(base, values, recurrence),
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
    resolve: (recurrence, merged, event, done) => {
      if (!conflict) return;
      const { latest } = conflict;
      if (conflict.action === "skip")
        submit(
          skipOccurrence(latest, latest.version),
          task.id,
          seriesInteraction.skip,
          event,
          done,
        );
      else
        submit(
          editSeries(latest, merged, latest.version, recurrence),
          task.id,
          seriesInteraction.save,
          event,
          () => {
            saved();
            done();
          },
        );
    },
  };
}
