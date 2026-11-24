import type { ProfileSnapshot } from "@todo/client-core";
import { Button } from "@ui-sdk/react/button";
import { useShortcut } from "@ui-sdk/react/shortcuts";
import {
  type FormEvent,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useReducer,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { createPortal } from "react-dom";
import { type DesktopBridge, wideWindowWidth } from "../../desktop/bridge.ts";
import type { DesktopSession } from "../App.tsx";
import { recordDisabledWriteIntent } from "../session/recovery-interactions.ts";
import { Icon } from "../shell/icons.tsx";
import type { ShellProfiler } from "../shell/interaction.ts";
import { TaskIdRecord, useCopyTaskId } from "../shell/task-id.tsx";
import {
  editTask,
  editTaskDates,
  type Task,
  type TaskDraft,
  type Transition,
  transitionTask,
} from "./commands.ts";
import {
  conflictLatest,
  conflictPanelShown,
  resolutionCall,
  saveGate,
  savePlan,
  standingConflict,
} from "./conflict-guard.ts";
import {
  conflictInteraction,
  useConflictResolutionPane,
} from "./conflict-interactions.ts";
import { type MergeValues, valuesOf } from "./conflict-merge.ts";
import { ConflictResolution } from "./conflict-resolution.tsx";
import { type Resolution, resolvedShown } from "./conflict-view-model.ts";
import type { DependencyEditing } from "./dependency-dialog.tsx";
import {
  type DependencyLists,
  type RelationRow,
  relationCount,
} from "./dependency-lists.ts";
import { useDependencyOpenReceipt } from "./dependency-search.ts";
import { DependencySummary } from "./dependency-summary.tsx";
import type { OpenGraphWithDraft } from "./graph-opening.ts";
import { seriesController } from "./series-controller.ts";
import { seriesAction, seriesAlert } from "./series-dialog-state.ts";
import { ResolvedNotice, TaskConflict } from "./task-conflict.tsx";
import {
  type DetailTab,
  type HistoryTab,
  TaskDetailTabs,
  tabForView,
  tabSwitch,
} from "./task-detail-tabs.tsx";
import { TaskDetails } from "./task-details.tsx";
import { CompactNav, CompactOverview } from "./task-editor-compact.tsx";
import { hasDirtyDates } from "./task-editor-dates-state.ts";
import { TaskExtraMetadata } from "./task-editor-extra-meta.tsx";
import {
  editCategoryForKey,
  extendedEditInteraction,
  saveDatesInteraction,
} from "./task-editor-field-interactions.ts";
import {
  opensHistoryView,
  sectionFields,
  sectionHeading,
  writableFields,
} from "./task-editor-fields.ts";
import {
  EditorFooter,
  WriteAlerts,
  writeErrorText,
} from "./task-editor-footer.tsx";
import {
  drillInteraction,
  primaryTransitionFor,
  tabInteraction,
  transitionInteraction,
} from "./task-editor-interactions.ts";
import { EditorContext, LeadFields } from "./task-editor-lead.tsx";
import {
  TaskEditorMenu,
  type TaskLifecycleTriggers,
} from "./task-editor-menu.tsx";
import {
  type CloseTrigger,
  type CompactField,
  closeRequest,
  drillReturnField,
  type EditorAction,
  type EditorDraft,
  editorDirty,
  editorReducer,
  editorView,
  escapeAction,
  fieldPart,
  focusWithin,
  footerState,
  hasNonDateFieldChanges,
  initialEditorState,
  taskActionsState,
} from "./task-editor-state.ts";
import { copyFeedbackPlacement } from "./task-row-actions.tsx";
import { timeLabel } from "./task-time.ts";
import { taskInteraction, useTaskWrite } from "./task-write.ts";
import "./task-editor.css";

export type TaskEditorHost = {
  session: DesktopSession;
  bridge: DesktopBridge;
  profiler?: ShellProfiler;
  canWrite: boolean;
  pending: boolean;
  dismiss: (event: Event | undefined) => void;
  // Create Series makes a new Task and the editor opens it, as candidates 15
  // and 16 do; the Task being left keeps its draft parked.
  openCreated: (
    created: Task["id"],
    draft: EditorDraft | undefined,
    announcement: string,
  ) => void;
  // The Conflict resolution view replaces the list and the detail panel (DESIGN.md): the editor renders
  // it into this element, beside the History view, and says when it is open so the shell can step aside.
  conflictHost: HTMLElement | null;
  onConflictView: (open: boolean) => void;
};
export { WriteFeedback } from "./task-editor-footer.tsx";
export type { EditorDraft };

const formId = "task-editor-form";
const compactQuery = `(width < ${wideWindowWidth}px)`;

const compactNow = () => matchMedia(compactQuery).matches;

function subscribeToLayout(listener: () => void) {
  const media = matchMedia(compactQuery);
  media.addEventListener("change", listener);
  return () => media.removeEventListener("change", listener);
}

export function TaskEditor({
  task,
  session,
  bridge,
  profiler,
  pending,
  canWrite,
  dismiss,
  openCreated,
  openNeighbour,
  openGraph,
  conflictHost,
  onConflictView,
  catalog,
  seriesRule,
  connection,
  relations,
  history,
  snapshot,
  lifecycle,
  initialDraft,
  back,
  onDirtyDraftChange,
}: TaskEditorHost & {
  task: Task;
  // A Dependency row opens the Task it names; the Task being left keeps its draft parked, as with Create Series.
  openNeighbour: (
    row: RelationRow,
    draft: EditorDraft | undefined,
    event: Event,
  ) => void;
  openGraph?: OpenGraphWithDraft<EditorDraft | undefined>;
  // The Task's direct Dependencies, read from the snapshot, and what the History tab and the full view need.
  relations: DependencyLists;
  // The Profile as the list draws it: the Dependency dialog lists its Tasks and edges. Without it there is no dialog.
  snapshot?: ProfileSnapshot;
  lifecycle?: TaskLifecycleTriggers;
  history: HistoryTab & {
    watch: (event: Event | undefined) => void;
    release: () => void;
  };
  seriesRule?: Parameters<typeof TaskDetails>[0]["seriesRule"];
  catalog: Parameters<typeof TaskDetails>[0]["catalog"] & {
    profile: { name: string };
  };
  connection: ReactNode;
  initialDraft: EditorDraft | undefined;
  back: (event: Event, draft: EditorDraft | undefined) => void;
  onDirtyDraftChange?: (draft: EditorDraft | undefined) => void;
}) {
  const [state, dispatch] = useReducer(
    editorReducer,
    initialDraft,
    initialEditorState,
  );
  const [attemptedTransition, setAttemptedTransition] = useState<Transition>();
  const [seriesAttempt, setSeriesAttempt] = useState<string>();
  // What the last settled resolution kept, said in the Task details until dismissed or the next edit.
  const [resolved, setResolved] = useState<Resolution>();
  const body = useRef<HTMLDivElement>(null);
  const write = useTaskWrite(session, task.profile_id, profiler);
  const startDependencyOpen = useDependencyOpenReceipt(profiler, write.surface);
  const form = useRef<HTMLFormElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [seriesWriting, setSeriesWriting] = useState(false);
  const [seriesOpen, setSeriesOpen] = useState(false);
  // Counts the requests to open the Series dialog on its parked draft: the editor's Save, and Review conflict.
  const [seriesRequest, setSeriesRequest] = useState(0);
  const [detailTab, setDetailTab] = useState<DetailTab>("attachments");
  const copyId = useCopyTaskId({
    id: task.id,
    copyText: bridge.copyText,
    profiler,
  });
  const entering = useRef<CompactField | null>(null);
  // The editor going away takes its History tab with it: the entries it asked for are released.
  const { release: releaseHistory } = history;
  useEffect(() => releaseHistory, [releaseHistory]);
  const compact = useSyncExternalStore(
    subscribeToLayout,
    compactNow,
    compactNow,
  );
  const view = editorView(state, compact);
  const activeField = view.kind === "field" ? view.field : null;
  // A drilled section (Dependencies) has candidate 16's own header: the Task's title as the way back, the section's name on
  // the right, then the menu; the field chips are for fields.
  const heading = sectionHeading(compact, activeField, task.title);
  const sectionView = heading?.section ?? null;

  useLayoutEffect(() => {
    write.surface.current?.focus();
  }, [write.surface]);

  useLayoutEffect(() => {
    const field = entering.current;
    entering.current = null;
    if (field && form.current) focusField(form.current);
    const opener = drillReturnField(state, compact);
    if (!opener) return;
    form.current
      ?.querySelector<HTMLElement>(`[data-option="${opener}"]`)
      ?.focus();
    dispatch({ type: "focusReturned" });
  });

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

  const busy = pending || write.state.kind === "pending";
  const unknown =
    write.state.kind === "unknown" || write.state.kind === "stale_scope";
  const refusal = write.state.kind === "refused" ? write.state : undefined;
  const { latest: conflict } = conflictLatest(
    refusal?.current ?? undefined,
    task,
  );
  // The view keeps the last conflict while the write that answers it is in flight or did not settle.
  const kept = useRef<Task | undefined>(undefined);
  if (conflict) kept.current = conflict;
  const standing = standingConflict(conflict, kept.current, write.state.kind);
  if (!standing) kept.current = undefined;
  const { newer } = conflictLatest(standing, task);
  const locked =
    !canWrite || busy || unknown || Boolean(attemptedTransition && conflict);
  const draft = state.draft;
  // The editor shows and writes the field part of the draft only while it holds one; a rule parked alone is not a
  // field part, and what the editor shows is the Task as it is (each parked part keeps the Version it was based on).
  const fields = fieldPart(draft);
  const values = fields?.values ?? task;
  const dirty = editorDirty(draft);
  const ruleOnly = Boolean(draft?.rule) && !fields;
  const dialogOwnsConflict =
    seriesWriting &&
    (Boolean(draft?.rule) || seriesAction(seriesAttempt) === "skip");
  const actions: readonly Transition[] =
    task.status === "done" || task.status === "cancelled"
      ? ["reopen"]
      : ["complete", "cancel"];
  const menu = taskActionsState({
    busy,
    unknown,
    conflict: Boolean(conflict),
    canWrite,
    dirty,
  });
  // The Dependency dialog writes on this Task at the Version it drew, so it opens only on a Task with no unsaved change, no
  // standing Conflict and no write in flight: the Task the dialog starts from is the Task the person sees. `busy` goes to the dialog
  // apart from `canWrite`: its own write makes the Task busy, which holds its rows but does not make the Task read-only.
  const dependencyEditing: DependencyEditing | undefined = snapshot && {
    session,
    snapshot,
    task,
    canWrite: canWrite && !dirty && !conflict && !unknown,
    busy,
    reason: !canWrite
      ? "Dependencies are read-only while offline or writes are unavailable."
      : busy
        ? "A change is still being saved."
        : "Save or discard your changes first.",
    profiler,
    desktop: bridge.desktop,
  };
  const graphOpener =
    openGraph && snapshot
      ? (e: Event, el: HTMLElement) => openGraph(e, el, draft)
      : undefined;
  const feedback = copyFeedbackPlacement(copyId.message, menuOpen);
  const footer = footerState({
    busy,
    canWrite,
    dirty,
    version: task.version,
  });
  const gate = saveGate({
    canWrite,
    busy,
    unknown,
    dirty,
    conflict: Boolean(conflict),
    attemptedTransition: Boolean(attemptedTransition),
    ruleOnly,
  });
  // A draft is never resent against a Task that moved on (conflict-guard.ts): while a conflict
  // stands Save opens the Conflict resolution view.
  const conflictPane = useConflictResolutionPane({
    profiler,
    standing,
    conflictHost,
    surface: write.surface,
    dialogOwnsConflict,
    pending,
    onConflictView,
    openSeries: () => setSeriesRequest((count) => count + 1),
  });
  // After a resolution the details open at their top, under the confirmation: the note that brought the person
  // here had scrolled them down, and the breadcrumb and the headline must not stay above the fold.
  useEffect(() => {
    if (resolved !== undefined) body.current?.scrollTo({ top: 0 });
  }, [resolved]);
  // The next edit ends the confirmation of the last resolution.
  useEffect(() => {
    if (dirty) setResolved(undefined);
  }, [dirty]);
  const dirtyDraftCallback = useRef(onDirtyDraftChange);
  dirtyDraftCallback.current = onDirtyDraftChange;
  useEffect(() => {
    dirtyDraftCallback.current?.(dirty ? draft : undefined);
    return () => dirtyDraftCallback.current?.(undefined);
  }, [dirty, draft]);
  const shownTab = tabForView(history.viewOpen, compact, detailTab);
  // biome-ignore lint/correctness/useExhaustiveDependencies: selectTab reads the tab it is leaving, which is shownTab's input
  useLayoutEffect(() => {
    if (shownTab) selectTab(shownTab, undefined);
  }, [shownTab]);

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
    dispatch({ type: state.field === null ? "open" : "next", field });
  }

  function selectTab(next: DetailTab, event: Event | undefined) {
    const change = tabSwitch(detailTab, next);
    if (!change.changed) return;
    commit(taskInteraction(profiler, tabInteraction, event));
    if (next === "dependencies") startDependencyOpen(event);
    if (change.release) history.release();
    setDetailTab(next);
    if (change.watch) history.watch(event);
  }

  function leaveField(event: Event) {
    commit(taskInteraction(profiler, drillInteraction.back, event));
    dispatch({ type: "back" });
  }

  function submitFields(
    category: {
      readonly inventory_id: "I12";
      readonly subtype: "save" | "saveDates";
    },
    event: Event,
    datesOnly: boolean,
  ) {
    const plan = savePlan({
      canWrite,
      busy,
      unknown,
      dirty,
      conflict: Boolean(conflict),
      attemptedTransition: Boolean(attemptedTransition),
      ruleOnly,
    });
    if (plan === "none") {
      if (!canWrite)
        recordDisabledWriteIntent(profiler, event, write.surface.current);
      return;
    }
    if (plan === "series") {
      // A parked rule has no field to send: the dialog opens on it, and Save Series sends it at its base Version.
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
    const canSaveDates =
      hasDirtyDates(fields) && !hasNonDateFieldChanges(fields);
    if (plan === "edit" && fields && (!datesOnly || canSaveDates)) {
      const call = datesOnly
        ? editTaskDates(fields.base, fields.values, fields.base.version)
        : editTask(fields.base, fields.values, fields.base.version);
      write.submit(call, task.id, category, event, () =>
        dispatch({ type: "savedFields" }),
      );
    }
  }

  function save(event: Event) {
    submitFields({ inventory_id: "I12", subtype: "save" }, event, false);
  }

  function saveDates(event: Event) {
    submitFields(saveDatesInteraction, event, true);
  }

  // Save resolution: the draft with every choice applied, written at the latest Version. A second
  // refusal names a newer one and the view shows it; a settled write clears the draft and the view.
  // Retry action is the same call for a refused transition, which carries no draft.
  function resolve(merged: MergeValues, event: Event, resolution: Resolution) {
    if (!conflict) return;
    write.submit(
      resolutionCall(conflict, merged, attemptedTransition),
      task.id,
      attemptedTransition
        ? { inventory_id: "I16", subtype: "retryAction" }
        : conflictInteraction.saveResolution,
      event,
      () => {
        if (attemptedTransition) setAttemptedTransition(undefined);
        else dispatch({ type: "savedFields" });
        setResolved(resolution);
        conflictPane.closeView();
      },
    );
  }

  function submitQuickTransition(event: Event) {
    if (menu.transitionsDisabled) return;
    const nextAction = primaryTransitionFor(task.status);
    setSeriesWriting(false);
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
  }

  const activeProjectId =
    fields?.values.project_id !== undefined
      ? fields.values.project_id
      : task.project_id;
  const projectName = fields?.values.project_name?.trim()
    ? fields.values.project_name.trim()
    : activeProjectId === null
      ? "No Project"
      : (catalog.projects.find(({ id }) => id === activeProjectId)?.name ??
        activeProjectId);
  const today = new Date().toLocaleDateString("en-CA");

  // Where the conflict is said: under the Task details in Wide, and first in Compact, where
  // the details are a drill-down and a panel at the end would sit below the fold.
  const conflictPanel =
    conflict && conflictPanelShown(conflict, seriesOpen) ? (
      <TaskConflict
        latest={conflict}
        reviewRef={conflictPane.reviewButton}
        onReview={(event) =>
          conflictPane.reviewConflict(conflictPane.reviewButton.current, event)
        }
      />
    ) : null;
  const draftTask = { ...(fields?.base ?? task), ...values };
  const writeError = writeErrorText(write.state);
  const resolution =
    conflictPane.viewOpen && standing && conflictHost
      ? createPortal(
          <ConflictResolution
            mode={attemptedTransition ? "retry" : "edit"}
            host="pane"
            compact={compact}
            baseVersion={(fields?.base ?? task).version}
            latestVersion={standing.version}
            newer={newer}
            draft={valuesOf(draftTask)}
            base={valuesOf(fields?.base ?? task)}
            latest={valuesOf(standing)}
            context={{
              projects: catalog.projects,
              tags: catalog.tags,
              time: (value) => timeLabel(value),
              rule: (value) => value.rrule,
            }}
            pending={busy}
            readOnly={!canWrite}
            error={writeError}
            headingRef={conflictPane.viewHeading}
            onBack={conflictPane.cancelView}
            onSave={resolve}
            profiler={profiler}
          />,
          conflictHost,
        )
      : null;

  return (
    <>
      <section
        className="task-editor"
        ref={write.surface}
        aria-labelledby="task-editor-title"
        data-view={view.kind}
        tabIndex={-1}
      >
        <header
          className="task-editor-heading"
          data-section={sectionView ?? undefined}
        >
          <Button
            className="shell-control"
            aria-label={heading?.backLabel ?? "Back to tasks"}
            disabled={busy || unknown}
            onClick={(event) =>
              sectionView
                ? leaveField(event.nativeEvent)
                : close("back", event.nativeEvent)
            }
          >
            <Icon name={compact ? "back" : "close"} />
            {heading && (
              <span className="task-editor-back-title">
                {heading.backTitle}
              </span>
            )}
          </Button>
          <h2 id="task-editor-title" className="sr-only">
            Edit task
          </h2>
          {heading && (
            <p className="task-editor-section-name">{heading.name}</p>
          )}
          <p className="task-version">
            <span className="sr-only">{task.status} · </span>Version{" "}
            {task.version}
          </p>
          <TaskEditorMenu
            task={task}
            compact={compact}
            open={menuOpen}
            onOpenChange={setMenuOpen}
            menu={menu}
            actions={actions}
            onTransition={transition}
            copyFeedback={feedback.menu}
            onCopyId={(event) => {
              void copyId.copy(event);
            }}
            onDiscard={(event) => close("discard", event)}
            lifecycle={lifecycle}
          />
        </header>
        <ResolvedNotice
          version={task.version}
          kind={resolvedShown(resolved, dirty) ? resolved : undefined}
          onDismiss={() => setResolved(undefined)}
        />
        <div className="task-editor-body" ref={body}>
          <form
            id={formId}
            ref={form}
            onSubmit={(event: FormEvent<HTMLFormElement>) => {
              event.preventDefault();
              save(event.nativeEvent);
            }}
            aria-busy={busy}
          >
            <div className="task-editor-lead">
              <EditorContext
                profile={catalog.profile.name}
                project={projectName}
                status={task.status}
              />
              {compact && conflictPanel}
              {view.kind === "overview" && (
                <CompactOverview
                  task={task}
                  values={values}
                  catalog={catalog}
                  relations={relationCount(relations)}
                  onOpen={openField}
                />
              )}
              {view.kind === "field" && !sectionView && (
                <CompactNav
                  task={task}
                  field={view.field}
                  onField={openField}
                  onBack={leaveField}
                />
              )}
              <LeadFields
                values={values}
                locked={locked}
                active={activeField}
                onChange={change}
              />
            </div>
            <TaskDetails
              task={task}
              values={values}
              seriesRule={seriesRule}
              series={seriesController({
                task,
                draft: fields,
                rule: draft?.rule,
                values,
                conflict: standing
                  ? {
                      latest: standing,
                      base: fields?.base ?? task,
                      values,
                      newer,
                      action: seriesAction(seriesAttempt),
                    }
                  : undefined,
                compact,
                names: { projects: catalog.projects, tags: catalog.tags },
                candidates: snapshot
                  ? [...snapshot.tasks.values()]
                      .filter((candidate) => candidate.id !== task.id)
                      .map((candidate) => ({
                        id: candidate.id,
                        title: candidate.title,
                        status: candidate.status,
                      }))
                      .toSorted(
                        (left, right) =>
                          left.title.localeCompare(right.title) ||
                          left.id.localeCompare(right.id),
                      )
                  : [],
                today,
                dialog: setSeriesOpen,
                park: (rule) => dispatch({ type: "park", rule }),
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
                openCreated: (created) =>
                  openCreated(created, draft, "Series created"),
              })}
              catalog={catalog}
              profiler={profiler}
              onEdit={change}
              locked={locked}
              datesDirty={
                hasDirtyDates(fields) && !hasNonDateFieldChanges(fields)
              }
              onSaveDates={saveDates}
              onDateChooser={(event) =>
                commit(
                  taskInteraction(
                    profiler,
                    extendedEditInteraction.dateChooser,
                    event,
                  ),
                )
              }
              today={today}
              activeField={activeField}
              omit={compact ? [] : ["Attachments"]}
              attachments={dependencyEditing}
            />
            {view.kind === "wide" && (
              <TaskExtraMetadata
                task={task}
                values={values}
                locked={locked}
                profiler={profiler}
                onEdit={change}
              />
            )}
            {view.kind === "field" &&
              !writableFields.has(view.field) &&
              !sectionFields.has(view.field) && (
                <p className="task-editor-readonly">Read only here</p>
              )}
            {dirty && !conflict && draft?.base.version !== task.version && (
              <p role="status">
                The Task changed while you were editing Version{" "}
                {draft?.base.version}.
              </p>
            )}
            {!compact && conflictPanel}
            <WriteAlerts state={write.state} />
          </form>
          {!compact && (
            <TaskDetailTabs
              task={task}
              catalog={catalog}
              tab={detailTab}
              onTab={selectTab}
              relations={relations}
              history={history}
              openNeighbour={(row, _trigger, event) =>
                openNeighbour(row, draft, event)
              }
              openGraph={graphOpener}
              copyText={bridge.copyText}
              profiler={profiler}
              dependencyEditing={dependencyEditing}
            />
          )}
          {compact && activeField === "dependencies" && (
            <section className="task-editor-section" aria-label="Dependencies">
              <DependencySummary
                lists={relations}
                open={(row, _trigger, event) =>
                  openNeighbour(row, draft, event)
                }
                copyText={bridge.copyText}
                profiler={profiler}
                editing={dependencyEditing}
                openGraph={graphOpener}
              />
            </section>
          )}
          {connection}
          <div className="task-editor-record">
            <TaskIdRecord
              id={task.id}
              copy={copyId.copy}
              message={feedback.announce}
              status={copyId.status}
              covered={feedback.menu !== undefined}
            />
          </div>
        </div>
        <EditorFooter
          state={footer}
          form={formId}
          canSave={gate.canSave}
          unavailable={!canWrite || busy || unknown}
          held={Boolean(conflict)}
          reasonId={
            conflictPanelShown(conflict, seriesOpen)
              ? "task-conflict-reason"
              : undefined
          }
          label="Save changes"
          onSave={(event) => {
            if (form.current?.reportValidity()) save(event);
          }}
          onDisabledIntent={(event) =>
            recordDisabledWriteIntent(profiler, event, write.surface.current)
          }
        />
      </section>
      {resolution}
    </>
  );
}

function focusField(form: HTMLFormElement) {
  const target =
    form.querySelector<HTMLElement>(
      '[data-active] :is(textarea, [role="radio"][aria-checked="true"], [role="radio"]:not([aria-disabled="true"]), button:not(:disabled))',
    ) ?? form.querySelector<HTMLElement>("[data-active]");
  target?.focus();
}
