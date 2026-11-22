import {
  calendarDateOf,
  editablePresets,
  glyphSlots,
  type Position,
  presetNames,
  rhythmOf,
  ruleText,
  startOnDate,
  type Weekday,
  weekdayNames,
  weekdays,
} from "@todo/client-core";
import type { SeriesRule } from "@todo/contract";
import { Button } from "@ui-sdk/react/button";
import {
  Calendar,
  CalendarDay,
  CalendarGrid,
  CalendarHeading,
  CalendarNext,
  CalendarPrevious,
  CalendarWeekday,
  CalendarWeekdays,
  CalendarWeeks,
} from "@ui-sdk/react/calendar";
import {
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@ui-sdk/react/dialog";
import { Popover, PopoverContent, PopoverTrigger } from "@ui-sdk/react/popover";
import { Radio, RadioGroup } from "@ui-sdk/react/radio";
import { Toggle, ToggleGroup } from "@ui-sdk/react/toggle";
import {
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useReducer,
  useRef,
  useState,
} from "react";
import { Icon } from "../shell/icons.tsx";
import type { ShellProfiler } from "../shell/interaction.ts";
import type { SeriesRecurrence } from "./commands.ts";
import type { MergeValues, TextContext } from "./conflict-merge.ts";
import { ConflictResolution } from "./conflict-resolution.tsx";
import type { Resolution } from "./conflict-view-model.ts";
import { useTaskReceipt } from "./receipt.ts";
import { press, SeriesConflictNotice } from "./series-conflict.tsx";
import {
  frozenRule,
  initialSeriesDraft,
  isCustomRule,
  resolutionHold,
  type SeriesDraft,
  type SeriesStart,
  seriesControls,
  seriesRecurrence,
  seriesReducer,
  seriesSides,
} from "./series-dialog-state.ts";
import type { SeriesConflict } from "./series-recurrence.tsx";
import { RhythmPanel } from "./series-rhythm-view.tsx";
import { seriesInteraction } from "./task-editor-interactions.ts";
import type { ParkedRule } from "./task-editor-state.ts";
import { timeLabel } from "./task-time.ts";
import { taskInteraction } from "./task-write.ts";
import "./series-dialog.css";

const positionNames: readonly (readonly [Position, string])[] = [
  [1, "First"],
  [2, "Second"],
  [3, "Third"],
  [4, "Fourth"],
  [-1, "Last"],
];
const weekdayName = (day: Weekday) => weekdayNames[day];

export type SeriesDialogEdit = "editRule" | "editWeekdays";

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
  profiler?: ShellProfiler;
  onCreate: (recurrence: SeriesRecurrence, event: Event) => void;
  onSave: (recurrence: SeriesRecurrence, event: Event) => void;
  onSkip: (event: Event) => void;
  // Save resolution, or Retry action for a Skip: the rule to write and the merged values.
  onResolve: (
    recurrence: SeriesRecurrence,
    merged: MergeValues,
    event: Event,
    resolution: Resolution,
  ) => void;
  finalFocus: () => HTMLElement | null;
};

function PresetCards({
  draft,
  custom,
  disabled,
  dispatch,
  onEdit,
}: {
  draft: ReturnType<typeof initialSeriesDraft>;
  custom: boolean;
  disabled: boolean;
  dispatch: (action: Parameters<typeof seriesReducer>[1]) => void;
  onEdit: (kind: SeriesDialogEdit, event: Event | undefined) => void;
}) {
  const presets = custom
    ? [...editablePresets, "custom" as const]
    : editablePresets;
  return (
    <section>
      <h3 id="series-repeat">Repeat</h3>
      <RadioGroup
        className="preset-cards"
        aria-labelledby="series-repeat"
        value={draft.rule.preset}
        disabled={disabled}
        onValueChange={(value, details) => {
          const preset = presets.find((name) => name === value);
          if (!preset) return;
          onEdit("editRule", details.event);
          dispatch({ type: "preset", preset });
        }}
      >
        {presets.map((preset) => (
          <Radio key={preset} value={preset}>
            <span
              className="preset-glyph"
              data-preset={preset}
              aria-hidden="true"
            >
              {glyphSlots(preset, draft.rule).map((on, slot) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: fixed calendar slots
                <i key={slot} data-on={on || undefined} />
              ))}
            </span>
            <span className="preset-name">{presetNames[preset]}</span>
          </Radio>
        ))}
      </RadioGroup>
    </section>
  );
}

function PatternDetails({
  draft,
  disabled,
  dispatch,
  onEdit,
}: {
  draft: ReturnType<typeof initialSeriesDraft>;
  disabled: boolean;
  dispatch: (action: Parameters<typeof seriesReducer>[1]) => void;
  onEdit: (kind: SeriesDialogEdit, event: Event | undefined) => void;
}) {
  const { rule } = draft;
  if (rule.preset === "weekly")
    return (
      <fieldset>
        <legend id="series-days">Days</legend>
        <ToggleGroup
          className="weekdays"
          multiple
          aria-labelledby="series-days"
          value={[...rule.days]}
          disabled={disabled}
          onValueChange={(next, details) => {
            onEdit("editWeekdays", details.event);
            for (const day of weekdays)
              if (next.includes(day) !== rule.days.includes(day))
                dispatch({ type: "day", day, on: next.includes(day) });
          }}
        >
          {weekdays.map((day) => (
            <Toggle key={day} value={day} aria-label={weekdayName(day)}>
              {weekdayName(day).slice(0, 2)}
            </Toggle>
          ))}
        </ToggleGroup>
      </fieldset>
    );
  if (rule.preset === "monthly-date")
    return (
      <section className="series-day-of-month">
        <h3 id="series-day-of-month">Day of month</h3>
        <input
          type="number"
          min={1}
          max={31}
          aria-labelledby="series-day-of-month"
          value={rule.day}
          disabled={disabled}
          onChange={(event) => {
            onEdit("editRule", event.nativeEvent);
            dispatch({ type: "dayOfMonth", day: Number(event.target.value) });
          }}
        />
      </section>
    );
  if (rule.preset === "monthly-position")
    return (
      <div className="recurrence-position">
        <span className="recurrence-position-label">On the</span>
        <span className="series-select">
          <select
            aria-label="Position in month"
            value={rule.position}
            disabled={disabled}
            onChange={(event) => {
              onEdit("editRule", event.nativeEvent);
              dispatch({
                type: "position",
                position: Number(event.target.value) as Position,
              });
            }}
          >
            {positionNames.map(([value, name]) => (
              <option key={value} value={value}>
                {name}
              </option>
            ))}
          </select>
          <Icon name="chevronDown" />
        </span>
        <span className="series-select">
          <select
            aria-label="Day of week"
            value={rule.weekday}
            disabled={disabled}
            onChange={(event) => {
              const weekday = weekdays.find(
                (day) => day === event.target.value,
              );
              if (!weekday) return;
              onEdit("editRule", event.nativeEvent);
              dispatch({ type: "weekday", weekday });
            }}
          >
            {weekdays.map((day) => (
              <option key={day} value={day}>
                {weekdayName(day)}
              </option>
            ))}
          </select>
          <Icon name="chevronDown" />
        </span>
      </div>
    );
  return null;
}

function StartPicker({
  start,
  disabled,
  onPick,
}: {
  start: SeriesStart | null;
  disabled: boolean;
  onPick: (start: SeriesStart) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <section>
      <h3>Starts</h3>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger
          className="series-start"
          aria-label="Series start"
          disabled={disabled}
        >
          <Icon name="calendarDays" />
          <span>{start ? timeLabel(start) : "Choose a start"}</span>
        </PopoverTrigger>
        <PopoverContent className="series-start-calendar">
          <Calendar
            value={start ? calendarDateOf(start) : undefined}
            onValueChange={(next) => {
              if (typeof next !== "string" || !start) return;
              onPick(startOnDate(start, next) as SeriesStart);
              setOpen(false);
            }}
          >
            <CalendarPrevious aria-label="Previous month">
              <Icon name="chevronLeft" />
            </CalendarPrevious>
            <CalendarHeading />
            <CalendarNext aria-label="Next month">
              <Icon name="chevronRight" />
            </CalendarNext>
            <CalendarGrid>
              <CalendarWeekdays>
                {(index) => <CalendarWeekday index={index} />}
              </CalendarWeekdays>
              <CalendarWeeks>
                {(cell) => <CalendarDay value={cell.date} />}
              </CalendarWeeks>
            </CalendarGrid>
          </Calendar>
        </PopoverContent>
      </Popover>
    </section>
  );
}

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
  onCreate: SeriesDialogProps["onCreate"];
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
  alert,
  conflict,
  names,
  resolving,
  onResolving,
  parked,
  onDraft,
  profiler,
  onCreate,
  onSave,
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
    if (interaction) receipt.current = { interaction, outcome: "completed" };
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
  const review = (event: Event) => {
    opener.current = event.target instanceof HTMLElement ? event.target : null;
    onResolving(true);
  };
  useLayoutEffect(() => {
    if (showing) heading.current?.focus();
  }, [showing]);
  useEffect(() => {
    if (showing || !opener.current) return;
    if (opener.current.isConnected) opener.current.focus();
    opener.current = null;
  }, [showing]);
  // The latest rule stays as the refusal found it while a newer Version has only arrived since (frozenRule).
  const latestRule = useRef(stored?.recurrence);
  latestRule.current = frozenRule(
    latestRule.current,
    stored?.recurrence,
    conflict?.newer ?? false,
  );
  const sides =
    conflict && stored
      ? seriesSides({
          conflict,
          openedOn,
          latestRule: latestRule.current,
          recurrence,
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
        {showing && conflict && stored && sides ? (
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
            hold={resolutionHold(conflict.action, recurrence)}
            headingRef={heading}
            backLabel="Back to the Series"
            onBack={() => onResolving(false)}
            onSave={(merged, event, resolution) =>
              onResolve(
                merged.rule ?? stored.recurrence,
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
                  {!stored && (
                    <div className="series-depends">
                      <span>Depends on</span>
                      <Button
                        type="button"
                        aria-disabled="true"
                        title="Not available yet"
                        onClick={(event) => event.preventDefault()}
                      >
                        Add…
                      </Button>
                      <small>Not available yet</small>
                    </div>
                  )}
                </div>
                <div className="series-side">
                  <RhythmPanel rhythm={rhythm} />
                  <div className="rule-preview">
                    <span className="quiet">{controls.ruleLabel}</span>
                    <code>{rule}</code>
                    {stored && stored.recurrence.exdate.length > 0 && (
                      <p className="quiet">
                        Excluded:{" "}
                        {stored.recurrence.exdate
                          .map((value) => timeLabel(value))
                          .join(", ")}
                      </p>
                    )}
                    {controls.note && <p className="quiet">{controls.note}</p>}
                  </div>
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
              onCreate={onCreate}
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
