import { useShortcut } from "@ui-sdk/react/shortcuts";
import type { Dispatch, RefObject } from "react";
import { recordDisabledWriteIntent } from "../session/recovery-interactions.ts";
import type { ShellProfiler } from "../shell/interaction.ts";
import {
  editTask,
  editTaskDates,
  type Task,
  type TaskDraft,
  type Transition,
  transitionTask,
} from "./commands.ts";
import { resolutionCall, savePlan } from "./conflict-guard.ts";
import {
  conflictInteraction,
  type useConflictResolutionPane,
} from "./conflict-interactions.ts";
import type { MergeValues } from "./conflict-merge.ts";
import type { Resolution } from "./conflict-view-model.ts";
import {
  editorRecurrenceMenu,
  editorSeriesConflict,
  seriesController,
} from "./series-controller.ts";
import {
  type SeriesDialogMode,
  seriesAction,
  seriesAlert,
} from "./series-dialog-state.ts";
import type { InitialDependencyCandidate } from "./series-extra-controls.tsx";
import {
  type DetailTab,
  type HistoryTab,
  tabSwitch,
} from "./task-detail-tabs.tsx";
import type { TaskDetails } from "./task-details.tsx";
import { hasDirtyDates } from "./task-editor-dates-state.ts";
import {
  editCategoryForKey,
  saveDatesInteraction,
} from "./task-editor-field-interactions.ts";
import { opensHistoryView } from "./task-editor-fields.ts";
import {
  drillInteraction,
  primaryTransitionFor,
  tabInteraction,
  transitionInteraction,
} from "./task-editor-interactions.ts";
import {
  type CloseTrigger,
  type CompactField,
  closeRequest,
  type EditorAction,
  type EditorDraft,
  type editorView,
  escapeAction,
  type fieldPart,
  focusWithin,
  hasNonDateFieldChanges,
  type taskActionsState,
} from "./task-editor-state.ts";
import { taskInteraction, type useTaskWrite } from "./task-write.ts";

/**
 * Coordinates keyboard shortcuts, field edits, save/transition/conflict actions,
 * and Series controller wiring for `TaskEditor`. Must not call `useMemo` so
 * `task-editor-controls.test.tsx`'s hook harness continues to match hook order.
 */
export function useTaskEditorActions({
  task,
  draft,
  fields,
  values,
  dirty,
  ruleOnly,
  conflict,
  standing,
  newer,
  compact,
  locked,
  busy,
  unknown,
  pending,
  canWrite,
  retrying,
  attemptedTransition,
  attemptedDetach,
  seriesAttempt,
  seriesWriting,
  seriesMode,
  seriesRequest,
  seriesCandidates,
  today,
  hasSeriesRule,
  dialogOwnsConflict,
  rule,
  menuOpen,
  menu,
  detailTab,
  view,
  form,
  entering,
  write,
  conflictPane,
  history,
  catalog,
  profiler,
  dismiss,
  back,
  openCreated,
  startDependencyOpen,
  dispatch,
  setMenuOpen,
  setDetailTab,
  setAttemptedTransition,
  setAttemptedDetach,
  setSeriesWriting,
  setSeriesAttempt,
  setSeriesMode,
  setSeriesRequest,
  setSeriesOpen,
  setResolved,
  currentFieldIsNull,
}: {
  readonly task: Task;
  readonly draft: EditorDraft | undefined;
  readonly fields: ReturnType<typeof fieldPart>;
  readonly values: Task | TaskDraft;
  readonly dirty: boolean;
  readonly ruleOnly: boolean;
  readonly conflict: Task | undefined;
  readonly standing: Task | undefined;
  readonly newer: boolean;
  readonly compact: boolean;
  readonly locked: boolean;
  readonly busy: boolean;
  readonly unknown: boolean;
  readonly pending: boolean;
  readonly canWrite: boolean;
  readonly retrying: boolean;
  readonly attemptedTransition: Transition | undefined;
  readonly attemptedDetach: boolean;
  readonly seriesAttempt: string | undefined;
  readonly seriesWriting: boolean;
  readonly seriesMode: SeriesDialogMode;
  readonly seriesRequest: number;
  readonly seriesCandidates: readonly InitialDependencyCandidate[];
  readonly today: string;
  readonly hasSeriesRule: boolean;
  readonly dialogOwnsConflict: boolean;
  readonly rule: EditorDraft["rule"];
  readonly menuOpen: boolean;
  readonly menu: ReturnType<typeof taskActionsState>;
  readonly detailTab: DetailTab;
  readonly view: ReturnType<typeof editorView>;
  readonly form: RefObject<HTMLFormElement | null>;
  readonly entering: RefObject<CompactField | null>;
  readonly write: ReturnType<typeof useTaskWrite>;
  readonly conflictPane: ReturnType<typeof useConflictResolutionPane>;
  readonly history: HistoryTab & {
    watch: (event: Event | undefined) => void;
    release: () => void;
  };
  readonly catalog: Parameters<typeof TaskDetails>[0]["catalog"] & {
    profile: { name: string };
  };
  readonly profiler?: ShellProfiler | undefined;
  readonly dismiss: (event: Event | undefined) => void;
  readonly back: (event: Event, draft: EditorDraft | undefined) => void;
  readonly openCreated: (
    created: Task["id"],
    draft: EditorDraft | undefined,
    announcement: string,
  ) => void;
  readonly startDependencyOpen: (event: Event | undefined) => void;
  readonly dispatch: Dispatch<EditorAction>;
  readonly setMenuOpen: (open: boolean) => void;
  readonly setDetailTab: (tab: DetailTab) => void;
  readonly setAttemptedTransition: (t: Transition | undefined) => void;
  readonly setAttemptedDetach: (detach: boolean) => void;
  readonly setSeriesWriting: (writing: boolean) => void;
  readonly setSeriesAttempt: (attempt: string | undefined) => void;
  readonly setSeriesMode: (mode: SeriesDialogMode) => void;
  readonly setSeriesRequest: (updater: (count: number) => number) => void;
  readonly setSeriesOpen: (open: boolean) => void;
  readonly setResolved: (resolved: Resolution | undefined) => void;
  readonly currentFieldIsNull: boolean;
}) {
  function commit(interaction: ReturnType<typeof taskInteraction>) {
    if (interaction)
      write.receipt.current = { interaction, outcome: "completed" };
  }

  function change<Key extends keyof TaskDraft>(
    key: Key,
    value: TaskDraft[Key],
    event: Event | undefined,
  ) {
    setAttemptedTransition(undefined);
    setAttemptedDetach(false);
    commit(taskInteraction(profiler, editCategoryForKey(key), event));
    dispatch({ type: "change", task, key, value } as EditorAction);
  }

  function close(trigger: CloseTrigger, event: Event) {
    const request = closeRequest(trigger, draft, dirty);
    if (request.via === "back") back(event, request.draft);
    else dismiss(event);
  }

  function openField(field: CompactField, event: Event, trigger: HTMLElement) {
    // History is not a view of the editor: its row opens the full History view and Back returns to this row.
    if (opensHistoryView(field)) {
      history.open(event, trigger);
      return;
    }
    commit(taskInteraction(profiler, drillInteraction.open, event));
    if (field === "dependencies") startDependencyOpen(event);
    entering.current = field;
    dispatch({ type: currentFieldIsNull ? "open" : "next", field });
  }

  function selectTab(next: DetailTab, event: Event | undefined) {
    const delta = tabSwitch(detailTab, next);
    if (!delta.changed) return;
    commit(taskInteraction(profiler, tabInteraction, event));
    if (next === "dependencies") startDependencyOpen(event);
    if (delta.release) history.release();
    setDetailTab(next);
    if (delta.watch) history.watch(event);
  }

  function leaveField(event: Event) {
    commit(taskInteraction(profiler, drillInteraction.back, event));
    dispatch({ type: "back" });
  }

  function save(event: Event) {
    const plan = savePlan({
      canWrite,
      busy,
      unknown,
      dirty,
      conflict: Boolean(conflict),
      attemptedTransition: retrying,
      ruleOnly,
    });
    if (plan === "none") {
      if (!canWrite)
        recordDisabledWriteIntent(profiler, event, write.surface.current);
      return;
    }
    if (plan === "series") {
      setSeriesMode("create");
      setSeriesRequest((count) => count + 1);
      return;
    }
    if (plan === "review") {
      if (!dialogOwnsConflict) setSeriesWriting(false);
      conflictPane.reviewConflict(
        document.activeElement as HTMLElement | null,
        event,
      );
      return;
    }
    setSeriesWriting(false);
    setAttemptedDetach(false);
    if (plan === "edit" && fields) {
      const datesOnly =
        hasDirtyDates(fields) && !hasNonDateFieldChanges(fields);
      const category = datesOnly
        ? saveDatesInteraction
        : ({ inventory_id: "I12", subtype: "save" } as const);
      const call = datesOnly
        ? editTaskDates(fields.base, fields.values, fields.base.version)
        : editTask(fields.base, fields.values, fields.base.version);
      write.submit(call, task.id, category, event, () =>
        dispatch({ type: "savedFields" }),
      );
    }
  }

  function resolve(merged: MergeValues, event: Event, resolution: Resolution) {
    if (!conflict) return;
    write.submit(
      resolutionCall(conflict, merged, attemptedTransition, attemptedDetach),
      task.id,
      retrying
        ? { inventory_id: "I16", subtype: "retryAction" }
        : conflictInteraction.saveResolution,
      event,
      () => {
        if (attemptedTransition) setAttemptedTransition(undefined);
        else if (attemptedDetach) {
          setAttemptedDetach(false);
          dispatch({ type: "saved" });
        } else dispatch({ type: "savedFields" });
        setResolved(resolution);
        conflictPane.closeView();
      },
    );
  }

  function submitQuickTransition(event: Event) {
    if (menu.transitionsDisabled) return;
    const nextAction = primaryTransitionFor(task.status);
    setSeriesWriting(false);
    setAttemptedDetach(false);
    setAttemptedTransition(nextAction);
    write.submit(
      transitionTask(task, nextAction),
      task.id,
      transitionInteraction,
      event,
      () => setAttemptedTransition(undefined),
    );
  }

  function transition(action: Transition, event: Event) {
    setSeriesWriting(false);
    setAttemptedTransition(action);
    write.submit(
      transitionTask(task, action),
      task.id,
      { inventory_id: "I12", subtype: action },
      event,
      () => setAttemptedTransition(undefined),
    );
    setAttemptedDetach(false);
  }

  useShortcut(
    "mod+s",
    (event) => {
      if (form.current?.reportValidity()) save(event);
    },
    {
      allowInInput: true,
      when: () => focusWithin(write.surface.current, document.activeElement),
    },
  );
  useShortcut("mod+enter", (event) => submitQuickTransition(event), {
    allowInInput: true,
    when: () => focusWithin(write.surface.current, document.activeElement),
  });
  useShortcut(
    "escape",
    (event) => {
      const action = escapeAction({ menuOpen, view });
      if (action === "close-menu") setMenuOpen(false);
      else if (action === "leave-field") leaveField(event);
      else close("escape", event);
    },
    {
      allowInInput: true,
      when: () =>
        !pending && focusWithin(write.surface.current, document.activeElement),
    },
  );

  const recurrenceMenu = editorRecurrenceMenu({
    task,
    base: fields?.base ?? task,
    values,
    hasSeriesRule,
    disabled: menu.transitionsDisabled,
    submit: write.submit,
    onStartDetach: () => {
      setAttemptedTransition(undefined);
      setAttemptedDetach(true);
      setSeriesWriting(false);
    },
    onDetached: () => {
      setAttemptedDetach(false);
      dispatch({ type: "saved" });
    },
    onStartAttach: () => {
      setAttemptedDetach(false);
      setSeriesMode("attach");
      setSeriesRequest((count) => count + 1);
    },
  });

  const series = {
    ...seriesController({
      task,
      draft: fields,
      rule,
      values,
      conflict: editorSeriesConflict(
        standing,
        fields?.base ?? task,
        values,
        newer,
        seriesAction(seriesAttempt),
      ),
      compact,
      names: { projects: catalog.projects, tags: catalog.tags },
      candidates: seriesCandidates,
      today,
      dialog: setSeriesOpen,
      park: (nextRule) => dispatch({ type: "park", rule: nextRule }),
      request: seriesRequest,
      resolved: setResolved,
      locked,
      busy,
      alert: seriesWriting ? seriesAlert(write.state) : undefined,
      submit: (call, id, category, event, complete) => {
        setSeriesWriting(true);
        setSeriesAttempt(category.subtype);
        write.submit(call, id, category, event, complete);
      },
      saved: () => dispatch({ type: "saved" }),
      openCreated: (created) => openCreated(created, draft, "Series created"),
    }),
    requestedMode: seriesMode,
    onTriggerOpen: () => setSeriesMode("create"),
  };

  return {
    commit,
    change,
    close,
    openField,
    selectTab,
    leaveField,
    save,
    resolve,
    transition,
    recurrenceMenu,
    series,
  };
}
