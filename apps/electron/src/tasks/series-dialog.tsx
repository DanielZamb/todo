import { rhythmOf, ruleText } from "@todo/client-core";
import type { SeriesRule } from "@todo/contract";
import { Button } from "@ui-sdk/react/button";
import {
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@ui-sdk/react/dialog";
import {
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useReducer,
  useRef,
  useState,
} from "react";
import { Icon } from "../shell/icons.tsx";
import {
  commitLayout,
  type ShellInteraction,
  type ShellProfiler,
} from "../shell/interaction.ts";
import type { SeriesRecurrence, Task } from "./commands.ts";
import { conflictInteraction } from "./conflict-interactions.ts";
import type { MergeValues, TextContext } from "./conflict-merge.ts";
import { ConflictResolution } from "./conflict-resolution.tsx";
import type { Resolution } from "./conflict-view-model.ts";
import { useTaskReceipt } from "./receipt.ts";
import { press, SeriesConflictNotice } from "./series-conflict.tsx";
import {
  PatternDetails,
  PresetCards,
  type SeriesDialogEdit,
  StartPicker,
} from "./series-dialog-controls.tsx";
import {
  frozenRule,
  initialSeriesDraft,
  isCustomRule,
  recurrenceControls,
  resolutionHold,
  type SeriesDraft,
  type SeriesStart,
  seriesControls,
  seriesRecurrence,
  seriesReducer,
  seriesSides,
} from "./series-dialog-state.ts";
import {
  type InitialDependencyCandidate,
  SeriesExclusionsControl,
  SeriesInitialDependencies,
  SeriesTimeZoneControl,
} from "./series-extra-controls.tsx";
import type { SeriesConflict } from "./series-recurrence.tsx";
import { RhythmPanel } from "./series-rhythm-view.tsx";
import { seriesInteraction } from "./task-editor-interactions.ts";
import type { ParkedRule } from "./task-editor-state.ts";
import { timeLabel } from "./task-time.ts";
import { taskInteraction } from "./task-write.ts";
import "./series-dialog.css";

export type { SeriesDialogEdit };

export type SeriesDialogProps = {
  stored: SeriesRule | undefined;
  // Where a new Series starts: the Task's scheduled or due time, else today.
  start: SeriesStart;
  today: string;
  // The editor's own lock: no write access, a write in flight, or an outcome to
  // check first.
  locked: boolean;
  busy: boolean;
  compact: boolean;
  taskStatus?: Task["status"];
  alert?: string;
  conflict?: SeriesConflict | undefined;
  // The names a Project or Tag card shows.
  names: Pick<TextContext, "projects" | "tags">;
  // The Conflict resolution view stands in place of the controls.
  resolving: boolean;
  onResolving: (resolving: boolean) => void;
  // A draft parked with the Task and the rule it started from: the dialog opens on them, not on the stored rule.
  parked?: ParkedRule | undefined;
  // The draft as it stands, so the wrapper can park it if the dialog closes on a conflict.
  onDraft?: (draft: SeriesDraft) => void;
  candidates?: readonly InitialDependencyCandidate[];
  profiler?: ShellProfiler;
  onCreate: (
    recurrence: SeriesRecurrence,
    event: Event,
    dependsOn?: readonly Task["id"][],
  ) => void;
  onSave: (recurrence: SeriesRecurrence, event: Event) => void;
  onAttach?: (recurrence: SeriesRecurrence, event: Event) => void;
  onDetach?: (event: Event) => void;
  onSkip: (event: Event) => void;
  // Save resolution, or Retry action for a Skip: the rule to write and the merged values.
  onResolve: (
    recurrence: SeriesRecurrence | null,
    merged: MergeValues,
    event: Event,
    resolution: Resolution,
  ) => void;
  finalFocus: () => HTMLElement | null;
};

// Skip Occurrence on a stored Series, and Create or Save Series. A button that
// is not available stays focusable and refuses the press.
export function SeriesFooter({
  controls,
  recurrence,
  stored,
  conflict,
  onCreate,
  onSave,
  onSkip,
  onReview,
}: {
  controls: ReturnType<typeof seriesControls>;
  recurrence: SeriesRecurrence | null;
  stored: boolean;
  conflict?: SeriesConflict | undefined;
  onCreate: (recurrence: SeriesRecurrence, event: Event) => void;
  onSave: SeriesDialogProps["onSave"];
  onSkip: SeriesDialogProps["onSkip"];
  // While a conflict stands Save Series and Skip Occurrence send nothing: a press opens the review.
  onReview: (event: Event) => void;
}) {
  return (
    <footer className="series-footer">
      {controls.skip !== "hidden" && (
        <Button
          type="button"
          aria-disabled={
            controls.skip === "disabled" || controls.held ? true : undefined
          }
          aria-describedby={conflict ? "series-conflict-reason" : undefined}
          onClick={press(
            controls.skip === "enabled",
            conflict ? onReview : onSkip,
          )}
        >
          Skip Occurrence
        </Button>
      )}
      <Button
        type="button"
        data-variant="solid"
        aria-disabled={controls.save && !controls.held ? undefined : true}
        aria-describedby={conflict ? "series-conflict-reason" : undefined}
        onClick={press(controls.save, (event) => {
          if (!recurrence) return;
          if (conflict) onReview(event);
          else if (stored) onSave(recurrence, event);
          else onCreate(recurrence, event);
        })}
      >
        {controls.saveLabel}
      </Button>
    </footer>
  );
}

// The locked Series design (reference/series): Create Series and Series
// recurrence in one dialog. The draft is local to the open dialog and survives
// a refused write, because the dialog stays open.
export function SeriesDialogBody({
  stored,
  start,
  today,
  locked,
  busy,
  compact,
  taskStatus = "open",
  alert,
  conflict,
  names,
  resolving,
  onResolving,
  parked,
  onDraft,
  candidates = [],
  profiler,
  onCreate,
  onSave,
  onAttach,
  onDetach,
  onSkip,
  onResolve,
  finalFocus,
}: SeriesDialogProps): ReactNode {
  const [draft, dispatch] = useReducer(
    seriesReducer,
    undefined,
    () => parked?.draft ?? initialSeriesDraft(stored, start),
  );
  useEffect(() => {
    onDraft?.(draft);
  }, [draft, onDraft]);
  const { surface, receipt } = useTaskReceipt<HTMLDivElement>();
  // Each rule edit is one Interaction, ended when the draft has rendered.
  const onEdit = (kind: SeriesDialogEdit, event: Event | undefined) => {
    const interaction = taskInteraction(
      profiler,
      seriesInteraction[kind],
      event,
    );
    if (interaction) {
      receipt.current?.interaction.end("superseded");
      receipt.current = { interaction, outcome: "completed" };
    }
  };
  const custom = isCustomRule(stored);
  const recurrence = seriesRecurrence(draft, stored);
  const controls = seriesControls({
    stored: stored !== undefined,
    custom,
    valid: recurrence !== null,
    locked,
    conflict: conflict !== undefined,
  });
  const actionControls = recurrenceControls({
    status: taskStatus,
    stored: stored !== undefined,
    locked,
    busy,
    valid: recurrence !== null,
  });
  const attachConflict =
    conflict?.action === "attach" || (!stored && conflict?.action === "save");
  const detachConflict = conflict?.action === "detach";
  const rhythm = rhythmOf(
    recurrence as unknown as Parameters<typeof rhythmOf>[0],
    draft.rule,
    today,
  );
  const rule = custom ? (stored?.recurrence.rrule ?? "") : ruleText(draft.rule);
  // The rule the dialog opened on is the one the draft started from; the stored rule is the latest.
  const [openedOn] = useState(parked ? parked.openedOn : stored?.recurrence);
  const showing = conflict !== undefined && resolving;
  // Review opens from Review conflict and from a Save or Skip that a standing conflict turned
  // into a review. Back returns focus to the control that opened it.
  const opener = useRef<HTMLElement | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const conflictNav = useRef<
    | {
        readonly kind: "open" | "cancel";
        readonly interaction: ShellInteraction;
      }
    | undefined
  >(undefined);
  const review = (event: Event) => {
    opener.current = event.target instanceof HTMLElement ? event.target : null;
    conflictNav.current?.interaction.end("superseded");
    const interaction = taskInteraction(
      profiler,
      conflictInteraction.openLatest,
      event,
    );
    conflictNav.current = interaction
      ? { kind: "open", interaction }
      : undefined;
    onResolving(true);
  };
  const cancelResolving = (event: Event) => {
    conflictNav.current?.interaction.end("superseded");
    const interaction = taskInteraction(
      profiler,
      conflictInteraction.cancelConflict,
      event,
    );
    conflictNav.current = interaction
      ? { kind: "cancel", interaction }
      : undefined;
    onResolving(false);
  };
  useLayoutEffect(() => {
    if (showing) {
      heading.current?.focus();
      if (conflictNav.current?.kind === "open") {
        heading.current?.getBoundingClientRect();
        commitLayout(conflictNav.current.interaction, "completed");
        conflictNav.current = undefined;
      }
    }
  }, [showing]);
  useEffect(() => {
    if (showing) return;
    if (opener.current?.isConnected) opener.current.focus();
    opener.current = null;
    if (conflictNav.current?.kind === "cancel") {
      surface.current?.getBoundingClientRect();
      commitLayout(conflictNav.current.interaction, "completed");
      conflictNav.current = undefined;
    }
  }, [showing, surface]);
  useEffect(
    () => () => {
      conflictNav.current?.interaction.end("superseded");
      conflictNav.current = undefined;
    },
    [],
  );
  // The latest rule stays as the refusal found it while a newer Version has only arrived since (frozenRule).
  const latestRule = useRef(stored?.recurrence);
  latestRule.current = frozenRule(
    latestRule.current,
    stored?.recurrence,
    conflict?.newer ?? false,
  );
  const sides =
    conflict && (stored || attachConflict)
      ? seriesSides({
          conflict,
          openedOn,
          latestRule: latestRule.current,
          recurrence,
          detach: detachConflict,
        })
      : undefined;
  return (
    <>
      <DialogBackdrop className="series-backdrop" />
      <DialogContent
        className="series-dialog"
        initialFocus="content"
        finalFocus={finalFocus}
      >
        <header>
          <DialogTitle>
            {stored ? "Series recurrence" : "Create Series"}
          </DialogTitle>
          <DialogDescription>
            {stored
              ? "Changes apply to this Occurrence and future Occurrences."
              : "Create a new Series using these task details. The current task stays in this Profile."}
          </DialogDescription>
          <DialogClose aria-label="Close">
            <Icon name="close" />
          </DialogClose>
        </header>
        {showing && conflict && sides ? (
          <ConflictResolution
            mode={conflict.action === "skip" ? "retry" : "edit"}
            host="dialog"
            compact={compact}
            baseVersion={conflict.base.version}
            latestVersion={conflict.latest.version}
            newer={conflict.newer}
            draft={sides.draft}
            base={sides.base}
            latest={sides.latest}
            context={{
              ...names,
              time: (value) => timeLabel(value),
              rule: (value) => value.rrule,
            }}
            pending={busy}
            readOnly={locked && !busy}
            error={alert}
            hold={resolutionHold(conflict.action, recurrence, detachConflict)}
            headingRef={heading}
            backLabel="Back to the Series"
            onBack={cancelResolving}
            onSave={(merged, event, resolution) =>
              onResolve(
                merged.rule !== undefined
                  ? merged.rule
                  : detachConflict
                    ? null
                    : (stored?.recurrence ?? recurrence),
                merged,
                event,
                resolution,
              )
            }
            profiler={profiler}
          />
        ) : (
          <>
            <div className="series-scroll">
              {conflict && (
                <SeriesConflictNotice conflict={conflict} onReview={review} />
              )}
              <div className="series-body">
                <div className="series-controls" ref={surface}>
                  <PresetCards
                    draft={draft}
                    custom={custom}
                    disabled={!controls.patterns}
                    dispatch={dispatch}
                    onEdit={onEdit}
                  />
                  <PatternDetails
                    draft={draft}
                    disabled={!controls.details}
                    dispatch={dispatch}
                    onEdit={onEdit}
                  />
                  <StartPicker
                    start={draft.start}
                    disabled={!controls.start}
                    onPick={(next) => {
                      onEdit("editRule", undefined);
                      dispatch({ type: "start", start: next });
                    }}
                  />
                  <SeriesTimeZoneControl
                    start={draft.start}
                    disabled={!controls.start}
                    onChange={(timeZone, event) => {
                      onEdit("editTimeZone", event);
                      dispatch({ type: "timeZone", timeZone });
                    }}
                  />
                  <SeriesExclusionsControl
                    exdates={draft.exdates ?? []}
                    disabled={!controls.start}
                    dispatch={dispatch}
                    onEdit={onEdit}
                  />
                  {!stored && (
                    <SeriesInitialDependencies
                      dependsOn={draft.dependsOn ?? []}
                      candidates={candidates}
                      disabled={locked}
                      dispatch={dispatch}
                      onEdit={onEdit}
                    />
                  )}
                </div>
                <div className="series-side">
                  <RhythmPanel rhythm={rhythm} />
                  <div className="rule-preview">
                    <span className="quiet">{controls.ruleLabel}</span>
                    <code>{rule}</code>
                    {(recurrence?.exdate.length ??
                      stored?.recurrence.exdate.length ??
                      0) > 0 && (
                      <p className="quiet">
                        Excluded:{" "}
                        {(recurrence?.exdate ?? stored?.recurrence.exdate ?? [])
                          .map((value) => timeLabel(value))
                          .join(", ")}
                      </p>
                    )}
                    {controls.note && <p className="quiet">{controls.note}</p>}
                  </div>
                  {(onAttach || onDetach) && (
                    <div className="series-task-recurrence">
                      <div className="series-task-recurrence-actions">
                        {!stored && onAttach && (
                          <Button
                            type="button"
                            aria-disabled={
                              actionControls.canAttach && !controls.held
                                ? undefined
                                : true
                            }
                            aria-describedby={
                              conflict ? "series-conflict-reason" : undefined
                            }
                            onClick={press(
                              actionControls.canAttach,
                              (event) => {
                                if (conflict) review(event);
                                else if (recurrence)
                                  onAttach(recurrence, event);
                              },
                            )}
                          >
                            {actionControls.attachLabel}
                          </Button>
                        )}
                        {stored && onDetach && (
                          <Button
                            type="button"
                            data-destructive=""
                            aria-disabled={
                              actionControls.canDetach && !controls.held
                                ? undefined
                                : true
                            }
                            aria-describedby={
                              conflict ? "series-conflict-reason" : undefined
                            }
                            onClick={press(
                              actionControls.canDetach,
                              (event) => {
                                if (conflict) review(event);
                                else onDetach(event);
                              },
                            )}
                          >
                            {actionControls.detachLabel}
                          </Button>
                        )}
                      </div>
                      {actionControls.note && (
                        <p className="series-task-recurrence-hint">
                          {actionControls.note}
                        </p>
                      )}
                    </div>
                  )}
                  {busy && <p role="status">Pending…</p>}
                  {!conflict && alert && (
                    <p className="series-alert" role="alert">
                      {alert}
                    </p>
                  )}
                </div>
              </div>
            </div>
            <SeriesFooter
              controls={controls}
              recurrence={recurrence}
              stored={stored !== undefined}
              conflict={conflict}
              onCreate={(nextRecurrence, event) =>
                onCreate(nextRecurrence, event, draft.dependsOn)
              }
              onSave={onSave}
              onSkip={onSkip}
              onReview={review}
            />
          </>
        )}
      </DialogContent>
    </>
  );
}
