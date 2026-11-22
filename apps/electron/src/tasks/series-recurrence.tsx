import { presetNames, ruleDraft } from "@todo/client-core";
import type { SeriesRule } from "@todo/contract";
import { Dialog, DialogTrigger } from "@ui-sdk/react/dialog";
import { type ReactNode, useEffect, useRef, useState } from "react";
import type { ShellProfiler } from "../shell/interaction.ts";
import type {
  SeriesRecurrence as Recurrence,
  Task,
  TaskDraft,
} from "./commands.ts";
import type { MergeValues, TextContext } from "./conflict-merge.ts";
import { useTaskReceipt } from "./receipt.ts";
import { atOpened } from "./series-controller.ts";
import { SeriesDialogBody } from "./series-dialog.tsx";
import { escapeGoesBack, type SeriesStart } from "./series-dialog-state.ts";
import { seriesInteraction } from "./task-editor-interactions.ts";
import { taskInteraction } from "./task-write.ts";
import "./series-recurrence.css";

// What the editor lets the Series dialog do. Each write goes through the
// editor's own write, so Version, pending, Conflict and recovery behave as they
// do for every other edit; `done` closes the dialog once the write settled.
// A refusal named a newer accepted Version: the dialog keeps its draft, sends nothing
// and offers Review conflict, which opens the Conflict resolution view in the dialog.
// `latest` is the newest accepted Version, `base` the one the field draft started from and
// `values` the field draft; `action` is what was refused, and a Skip has no draft to merge.
export type SeriesConflict = {
  latest: Task;
  base: Task;
  values: TaskDraft;
  // A newer Version reached the snapshot after the refusal named `latest` (conflict-guard.ts).
  newer: boolean;
  action: "save" | "skip";
};

export type SeriesController = {
  // The Task's live Version: what the dialog opened on, when it opens.
  version: Task["version"];
  start: SeriesStart;
  today: string;
  locked: boolean;
  busy: boolean;
  compact: boolean;
  alert?: string;
  conflict?: SeriesConflict | undefined;
  // The names a Project or Tag card shows in the Conflict resolution view.
  names: Pick<TextContext, "projects" | "tags">;
  // Told when the dialog opens and closes, so the editor behind it does not say the conflict a second time.
  dialog?: (open: boolean) => void;
  create: (recurrence: Recurrence, event: Event, done: () => void) => void;
  // `openedAt`: the Version the dialog opened on, which Save Series and Skip Occurrence carry (series-controller.ts).
  save: (
    recurrence: Recurrence,
    event: Event,
    done: () => void,
    openedAt?: Task["version"],
  ) => void;
  skip: (event: Event, done: () => void, openedAt?: Task["version"]) => void;
  // Save resolution (or Retry action for a Skip): written at the latest accepted Version.
  resolve: (
    recurrence: Recurrence,
    merged: MergeValues,
    event: Event,
    done: () => void,
  ) => void;
};

const localToday = () => new Date().toLocaleDateString("en-CA");

// The dialog renders where it is put, and the Recurrence row sits inside the Task
// details, whose own rules for lists, headings and sections would reach it. It is
// mounted on the page instead; a server render keeps it in place.
export const dialogContainer = () =>
  typeof document === "undefined" ? undefined : document.body;

// Without an editor (nothing to write through) the dialog opens read only.
const readOnlySeries = (): SeriesController => ({
  version: 0 as Task["version"],
  start: { kind: "date", date: localToday() } as SeriesStart,
  today: localToday(),
  locked: true,
  busy: false,
  compact: false,
  names: { projects: [], tags: [] },
  create: () => {},
  save: () => {},
  skip: () => {},
  resolve: () => {},
});

// The Recurrence row. A Series shows its preset or "Custom rule" with the
// Occurrence date and an Edit Series… action; a Task without one reads Once with
// Create Series… (candidate 16, renderer.tsx:4202-4221). The raw RFC 5545 rule
// lives in the dialog (decisions.md, 2026-11-21 19:43).
export function SeriesRecurrence({
  date,
  rule,
  series,
  returnFocus,
  profiler,
}: {
  date: ReactNode;
  rule?: SeriesRule;
  series?: SeriesController;
  returnFocus: () => HTMLElement | null;
  profiler?: ShellProfiler;
}) {
  const controller = series ?? readOnlySeries();
  const key = rule?.id ?? "new";
  const [open, setOpen] = useState<string | null>(null);
  // The Conflict resolution view stands in place of the controls; Escape goes back to them.
  const [resolving, setResolving] = useState(false);
  // The Version the dialog opened on: a Save Series or a Skip Occurrence is a change to that Version, whatever the Task has become since.
  const openedAt = useRef(controller.version);
  const opened = atOpened(controller, openedAt);
  const [announcement, setAnnouncement] = useState("");
  const trigger = useRef<HTMLButtonElement>(null);
  const { surface, receipt } = useTaskReceipt<HTMLDivElement>();
  if (open !== null && open !== key) setOpen(null);
  const { dialog } = controller;
  const showing = open === key;
  useEffect(() => {
    dialog?.(showing);
    return () => dialog?.(false);
  }, [dialog, showing]);

  const label = rule && presetNames[ruleDraft(rule.recurrence.rrule).preset];
  const finish = (message: string) => {
    setOpen(null);
    setResolving(false);
    setAnnouncement(message);
  };
  // An Occurrence with no rule in the snapshot has nothing to edit or create.
  const actionable = rule !== undefined || !date;
  return (
    <Dialog
      container={dialogContainer()}
      open={showing}
      onOpenChange={(next, details) => {
        if (!next && escapeGoesBack(resolving, details.reason)) {
          details.cancel();
          setResolving(false);
          return;
        }
        if (!next) setResolving(false);
        if (next) openedAt.current = controller.version;
        const interaction = taskInteraction(
          profiler,
          next ? seriesInteraction.open : seriesInteraction.close,
          details.event,
        );
        if (interaction)
          receipt.current = { interaction, outcome: "completed" };
        setOpen(next ? key : null);
      }}
    >
      <div className="series-recurrence-value" ref={surface}>
        <div className="series-recurrence-summary">
          {rule ? (
            <>
              {date}
              <span>{label}</span>
            </>
          ) : (
            (date ?? "Once")
          )}
        </div>
        {actionable && (
          <DialogTrigger
            ref={trigger}
            type="button"
            className="series-recurrence-action"
            aria-label="Recurrence"
          >
            {rule ? "Edit Series…" : "Create Series…"}
          </DialogTrigger>
        )}
        <span className="sr-only" role="status">
          {announcement}
        </span>
      </div>
      {open === key && (
        <SeriesDialogBody
          stored={rule}
          start={controller.start}
          today={controller.today}
          locked={controller.locked}
          busy={controller.busy}
          compact={controller.compact}
          alert={controller.alert}
          conflict={controller.conflict}
          names={controller.names}
          resolving={resolving}
          onResolving={setResolving}
          profiler={profiler}
          finalFocus={() => trigger.current ?? returnFocus()}
          onCreate={(recurrence, event) =>
            controller.create(recurrence, event, () => finish("Series created"))
          }
          onSave={(recurrence, event) =>
            opened.save(recurrence, event, () => finish("Series saved"))
          }
          onSkip={(event) =>
            opened.skip(event, () => finish("Occurrence skipped"))
          }
          onResolve={(recurrence, merged, event) =>
            controller.resolve(recurrence, merged, event, () =>
              finish(
                controller.conflict?.action === "skip"
                  ? "Occurrence skipped"
                  : "Series saved",
              ),
            )
          }
        />
      )}
    </Dialog>
  );
}
