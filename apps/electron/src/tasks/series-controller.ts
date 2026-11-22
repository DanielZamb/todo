import type { InteractionCategory } from "@todo/profiler";
import {
  createSeries,
  editSeries,
  skipOccurrence,
  type Task,
  type TaskCall,
  type TaskDraft,
} from "./commands.ts";
import type { ConflictReference } from "./conflict-guard.ts";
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

// The Series dialog writes through the editor's own write, so a refusal, an
// unknown outcome or a stale scope leaves the dialog open and every draft where
// it was: `done` and `saved` run only when the write settled.
export function seriesController({
  task,
  draft,
  values,
  conflict,
  reference,
  dirty,
  today,
  locked,
  busy,
  alert,
  submit,
  saved,
  openCreated,
}: {
  task: Task;
  draft: EditorDraft | undefined;
  values: TaskDraft;
  // The latest accepted Version when a refusal named one. While it stands no write of
  // this Series is sent (conflict-guard.ts).
  conflict: SeriesConflict | undefined;
  // After Start from Version N: the earlier draft, kept read only (conflict-guard.ts).
  reference?: ConflictReference | undefined;
  dirty: boolean;
  today: string;
  locked: boolean;
  busy: boolean;
  alert?: string;
  submit: Submit;
  saved: () => void;
  // Open the Task Create Series made, once the snapshot holds it.
  openCreated: (created: Task["id"]) => void;
}): SeriesController {
  const base = draft?.base ?? task;
  const version = draft?.base.version ?? task.version;
  // Skip carries no draft: it goes against the newest Version known, which after Start from
  // Version N is the base the form was restarted on.
  const latest = base.version > task.version ? base : task;
  return {
    conflict,
    reference,
    dirty,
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
    save: (recurrence, event, done) => {
      if (conflict) return;
      submit(
        editSeries(base, values, version, recurrence),
        task.id,
        seriesInteraction.save,
        event,
        () => {
          saved();
          done();
        },
      );
    },
    skip: (event, done) => {
      if (conflict) return;
      submit(
        skipOccurrence(latest, latest.version),
        task.id,
        seriesInteraction.skip,
        event,
        done,
      );
    },
  };
}
