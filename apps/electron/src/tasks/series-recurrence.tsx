import { presetNames, ruleDraft } from "@todo/client-core";
import type { SeriesRule } from "@todo/contract";
import { Dialog, DialogTrigger } from "@ui-sdk/react/dialog";
import {
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import type { ShellProfiler } from "../shell/interaction.ts";
import type {
  SeriesRecurrence as Recurrence,
  Task,
  TaskDraft,
} from "./commands.ts";
import type { MergeValues, TextContext } from "./conflict-merge.ts";
import type { Resolution } from "./conflict-view-model.ts";
import { useTaskReceipt } from "./receipt.ts";
import { atOpened } from "./series-controller.ts";
import { SeriesDialogBody } from "./series-dialog.tsx";
import {
  closeDecision,
  conflictBase,
  escapeGoesBack,
  type SeriesDialogMode,
  type SeriesDraft,
  type SeriesStart,
} from "./series-dialog-state.ts";
import type { InitialDependencyCandidate } from "./series-extra-controls.tsx";
import { seriesInteraction } from "./task-editor-interactions.ts";
import type { ParkedRule } from "./task-editor-state.ts";
import { localToday } from "./task-time.ts";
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
  action: "save" | "skip" | "attach" | "detach";
};

export type SeriesController = {
  // What the dialog opens on: the Task as a parked field draft started from it, else the Task as it is.
  opened: Task;
  // A rule draft parked with the Task, which the dialog opens on, and how to park or take one away.
  parked?: ParkedRule | undefined;
  park: (rule: ParkedRule | undefined) => void;
  // Counts the editor's requests to open the dialog on that draft (Save, Review conflict, or Repeat this task).
  request: number;
  requestedMode?: SeriesDialogMode;
  onTriggerOpen?: () => void;
  start: SeriesStart;
  today: string;
  locked: boolean;
  busy: boolean;
  compact: boolean;
  alert?: string;
  taskStatus?: Task["status"];
  conflict?: SeriesConflict | undefined;
  // The names a Project or Tag card shows in the Conflict resolution view.
  names: Pick<TextContext, "projects" | "tags">;
  candidates?: readonly InitialDependencyCandidate[];
  // Told when the dialog opens and closes, so the editor behind it does not say the conflict a second time.
  dialog?: (open: boolean) => void;
  create: (
    recurrence: Recurrence,
    event: Event,
    done: () => void,
    dependsOn?: readonly Task["id"][],
  ) => void;
  // `openedAt`: the Version the dialog opened on, which Save Series and Skip Occurrence carry (series-controller.ts).
  save: (
    recurrence: Recurrence,
    event: Event,
    done: () => void,
    openedAt?: Task["version"],
  ) => void;
  attach?: (
    recurrence: Recurrence,
    event: Event,
    done: () => void,
    openedAt?: Task["version"],
  ) => void;
  detach?: (event: Event, done: () => void, openedAt?: Task["version"]) => void;
  skip: (event: Event, done: () => void, openedAt?: Task["version"]) => void;
  // Save resolution (or Retry action for a Skip): written at the latest accepted Version.
  resolve: (
    recurrence: Recurrence | null,
    merged: MergeValues,
    event: Event,
    done: () => void,
    resolution?: Resolution,
    action?: SeriesConflict["action"],
  ) => void;
};

// The dialog renders where it is put, and the Recurrence row sits inside the Task
// details, whose own rules for lists, headings and sections would reach it. It is
// mounted on the page instead; a server render keeps it in place.
export const dialogContainer = () =>
  typeof document === "undefined" ? undefined : document.body;

/**
 * Lets go of the focus inside the dialog before a settled write closes it (M9 9995e1ae). Taking an element with the focus out of the
 * page makes the browser style the whole page at once, in the middle of the commit, and again after it. The dialog gives the focus
 * back to the Recurrence button in the same commit, so nobody meets a page without one.
 */
export function leaveDialog(
  focused = typeof document === "undefined" ? null : document.activeElement,
) {
  if (focused?.closest(".series-dialog") && "blur" in focused)
    (focused as HTMLElement).blur();
}

// Without an editor (nothing to write through) the dialog opens read only.
const readOnlySeries = (): SeriesController => ({
  opened: { version: 0 } as Task,
  park: () => {},
  request: 0,
  start: { kind: "date", date: localToday() } as SeriesStart,
  today: localToday(),
  locked: true,
  busy: false,
  compact: false,
  taskStatus: "open",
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
export type PendingRecurrenceAction = {
  taskId: Task["id"];
  action: "attach" | "detach";
};

export function pendingActionOnTransition(
  current: PendingRecurrenceAction | undefined,
  hasConflict: boolean,
): PendingRecurrenceAction | undefined {
  return hasConflict ? current : undefined;
}

export function effectiveSeriesConflict({
  conflict,
  opened,
  taskId,
  pending,
  hasRule,
}: {
  conflict: SeriesConflict | undefined;
  opened: Task;
  taskId: Task["id"];
  pending: PendingRecurrenceAction | undefined;
  hasRule: boolean;
}): SeriesConflict | undefined {
  if (!conflict) return undefined;
  if (conflict.action !== "save") return conflictBase(opened, conflict);
  if (pending && pending.taskId === taskId) {
    return conflictBase(opened, { ...conflict, action: pending.action });
  }
  if (!hasRule) return conflictBase(opened, { ...conflict, action: "attach" });
  return conflictBase(opened, conflict);
}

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
  const [pendingAction, setPendingAction] = useState<
    PendingRecurrenceAction | undefined
  >(undefined);
  // The Task the dialog opened on: a Save Series or a Skip Occurrence is a change to that Version, whatever the Task has become
  // since. The rule it started from and the draft as it stands go with it, so a close on a conflict can park them.
  const openedTask = useRef(controller.opened);
  const openedOn = useRef(rule?.recurrence);
  const fromParked = useRef(false);
  const draftNow = useRef<SeriesDraft | undefined>(undefined);
  const track = useCallback((draft: SeriesDraft) => {
    draftNow.current = draft;
  }, []);
  const opened = atOpened(controller, openedTask);
  function begin() {
    setPendingAction((current) =>
      pendingActionOnTransition(current, controller.conflict !== undefined),
    );
    openedTask.current = controller.opened;
    fromParked.current = controller.parked !== undefined;
    openedOn.current = controller.parked
      ? controller.parked.openedOn
      : rule?.recurrence;
    draftNow.current = undefined;
  }
  // The dialog closes without a settled write: a draft the conflict refused is parked with the Task, not lost.
  function leave() {
    setPendingAction((current) =>
      pendingActionOnTransition(current, controller.conflict !== undefined),
    );
    const decision = closeDecision({
      draft: draftNow.current,
      openedOn: openedOn.current,
      base: openedTask.current,
      start: controller.start,
      conflict: controller.conflict !== undefined,
      fromParked: fromParked.current,
    });
    if (decision.kind === "park") controller.park(decision.rule);
    else if (decision.kind === "clear") controller.park(undefined);
  }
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
  // The editor asks for the dialog on its parked draft (its Save, or Review conflict): straight into the view when a
  // conflict stands.
  const handled = useRef(controller.request);
  // biome-ignore lint/correctness/useExhaustiveDependencies: only a new request opens the dialog
  useEffect(() => {
    if (controller.request === handled.current) return;
    handled.current = controller.request;
    if (!showing) begin();
    setOpen(key);
    setResolving(controller.conflict !== undefined);
  }, [controller.request]);

  const label = rule && presetNames[ruleDraft(rule.recurrence.rrule).preset];
  const finish = (message: string) => {
    leaveDialog();
    setPendingAction(undefined);
    setOpen(null);
    setResolving(false);
    setAnnouncement(message);
  };
  const effectiveConflict = effectiveSeriesConflict({
    conflict: controller.conflict,
    opened: openedTask.current,
    taskId: controller.opened.id,
    pending: pendingAction,
    hasRule: rule !== undefined,
  });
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
        if (!next) {
          leave();
          setResolving(false);
        } else {
          if (details.reason) controller.onTriggerOpen?.();
          begin();
        }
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
        {(rule || date) && (
          <div className="series-recurrence-summary">
            {rule ? (
              <>
                {date}
                <span>{label}</span>
              </>
            ) : (
              date
            )}
          </div>
        )}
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
          mode={rule ? "edit" : controller.requestedMode}
          start={controller.start}
          today={controller.today}
          locked={controller.locked}
          busy={controller.busy}
          compact={controller.compact}
          taskStatus={controller.taskStatus ?? "open"}
          alert={controller.alert}
          conflict={effectiveConflict}
          names={controller.names}
          candidates={controller.candidates}
          resolving={resolving}
          onResolving={setResolving}
          parked={controller.parked}
          onDraft={track}
          profiler={profiler}
          finalFocus={() => trigger.current ?? returnFocus()}
          onCreate={(recurrence, event, dependsOn) => {
            setPendingAction(undefined);
            controller.create(
              recurrence,
              event,
              () => finish("Series created"),
              dependsOn,
            );
          }}
          onSave={(recurrence, event) => {
            setPendingAction(undefined);
            opened.save(recurrence, event, () => finish("Series saved"));
          }}
          onAttach={
            opened.attach
              ? (recurrence, event) => {
                  setPendingAction({
                    taskId: controller.opened.id,
                    action: "attach",
                  });
                  opened.attach?.(recurrence, event, () =>
                    finish("Recurrence saved"),
                  );
                }
              : undefined
          }
          onDetach={
            opened.detach
              ? (event) => {
                  setPendingAction({
                    taskId: controller.opened.id,
                    action: "detach",
                  });
                  opened.detach?.(event, () => finish("Recurrence removed"));
                }
              : undefined
          }
          onSkip={(event) => {
            setPendingAction(undefined);
            opened.skip(event, () => finish("Occurrence skipped"));
          }}
          onResolve={(recurrence, merged, event, resolution) => {
            const resolvedRule =
              merged.rule === undefined ? recurrence : merged.rule;
            controller.resolve(
              recurrence,
              merged,
              event,
              () =>
                finish(
                  effectiveConflict?.action === "skip"
                    ? "Occurrence skipped"
                    : resolvedRule === null
                      ? "Recurrence removed"
                      : "Series saved",
                ),
              resolution,
              effectiveConflict?.action,
            );
          }}
        />
      )}
    </Dialog>
  );
}
