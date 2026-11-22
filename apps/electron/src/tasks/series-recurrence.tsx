import { presetNames, ruleDraft } from "@todo/client-core";
import type { SeriesRule } from "@todo/contract";
import { Dialog, DialogTrigger } from "@ui-sdk/react/dialog";
import { type ReactNode, useRef, useState } from "react";
import type { ShellProfiler } from "../shell/interaction.ts";
import type { SeriesRecurrence as Recurrence } from "./commands.ts";
import type {
  ConflictField,
  ConflictReference,
  ConflictRule,
} from "./conflict-guard.ts";
import { useTaskReceipt } from "./receipt.ts";
import { SeriesDialogBody } from "./series-dialog.tsx";
import type { SeriesStart } from "./series-dialog-state.ts";
import { seriesInteraction } from "./task-editor-interactions.ts";
import { taskInteraction } from "./task-write.ts";
import "./series-recurrence.css";

// What the editor lets the Series dialog do. Each write goes through the
// editor's own write, so Version, pending, Conflict and recovery behave as they
// do for every other edit; `done` closes the dialog once the write settled.
// A refusal named a newer accepted Version: the dialog keeps its draft, sends nothing
// and offers Review conflict, which shows the latest accepted rule and the fields Save
// would carry beside the draft. Once reviewed, Start from Version N makes that Version
// the base of the form (the rule is the dialog's own, so it hands over the earlier one).
export type SeriesConflict = {
  version: number;
  reviewed: boolean;
  review: () => void;
  startFrom: (rule?: ConflictRule) => void;
  fields: readonly ConflictField[];
};

export type SeriesController = {
  start: SeriesStart;
  today: string;
  locked: boolean;
  busy: boolean;
  alert?: string;
  conflict?: SeriesConflict | undefined;
  // After Start from Version N: the earlier draft, read only, until the next Save.
  reference?: ConflictReference | undefined;
  // The editor's field draft differs from its base.
  dirty: boolean;
  create: (recurrence: Recurrence, event: Event, done: () => void) => void;
  save: (recurrence: Recurrence, event: Event, done: () => void) => void;
  skip: (event: Event, done: () => void) => void;
};

const localToday = () => new Date().toLocaleDateString("en-CA");

// The dialog renders where it is put, and the Recurrence row sits inside the Task
// details, whose own rules for lists, headings and sections would reach it. It is
// mounted on the page instead; a server render keeps it in place.
export const dialogContainer = () =>
  typeof document === "undefined" ? undefined : document.body;

// Without an editor (nothing to write through) the dialog opens read only.
const readOnlySeries = (): SeriesController => ({
  start: { kind: "date", date: localToday() } as SeriesStart,
  today: localToday(),
  locked: true,
  busy: false,
  dirty: false,
  create: () => {},
  save: () => {},
  skip: () => {},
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
  const [announcement, setAnnouncement] = useState("");
  const trigger = useRef<HTMLButtonElement>(null);
  const { surface, receipt } = useTaskReceipt<HTMLDivElement>();
  if (open !== null && open !== key) setOpen(null);

  const label = rule && presetNames[ruleDraft(rule.recurrence.rrule).preset];
  const finish = (message: string) => {
    setOpen(null);
    setAnnouncement(message);
  };
  // An Occurrence with no rule in the snapshot has nothing to edit or create.
  const actionable = rule !== undefined || !date;
  return (
    <Dialog
      container={dialogContainer()}
      open={open === key}
      onOpenChange={(next, details) => {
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
          alert={controller.alert}
          conflict={controller.conflict}
          reference={controller.reference}
          dirty={controller.dirty}
          profiler={profiler}
          finalFocus={() => trigger.current ?? returnFocus()}
          onCreate={(recurrence, event) =>
            controller.create(recurrence, event, () => finish("Series created"))
          }
          onSave={(recurrence, event) =>
            controller.save(recurrence, event, () => finish("Series saved"))
          }
          onSkip={(event) =>
            controller.skip(event, () => finish("Occurrence skipped"))
          }
        />
      )}
    </Dialog>
  );
}
