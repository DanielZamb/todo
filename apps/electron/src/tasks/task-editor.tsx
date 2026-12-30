import {
  type FormEvent,
  useEffect,
  useLayoutEffect,
  useReducer,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { recordDisabledWriteIntent } from "../session/recovery-interactions.ts";
import { TaskIdRecord, useCopyTaskId } from "../shell/task-id.tsx";
import type { Transition } from "./commands.ts";
import { compactNow, subscribeToLayout } from "./compact-layout.ts";
import {
  conflictLatest,
  conflictPanelShown,
  saveGate,
  standingConflict,
} from "./conflict-guard.ts";
import { useConflictResolutionPane } from "./conflict-interactions.ts";
import type { Resolution } from "./conflict-view-model.ts";
import { relationCount } from "./dependency-lists.ts";
import { useDependencyOpenReceipt } from "./dependency-search.ts";
import { DependencySummary } from "./dependency-summary.tsx";
import {
  dependencyCandidates,
  editorProjectName,
} from "./series-controller.ts";
import { type SeriesDialogMode, seriesAction } from "./series-dialog-state.ts";
import type { InitialDependencyCandidate } from "./series-extra-controls.tsx";
import { TaskConflict } from "./task-conflict.tsx";
import {
  type DetailTab,
  TaskDetailTabs,
  tabForView,
} from "./task-detail-tabs.tsx";
import { TaskDetails } from "./task-details.tsx";
import { CompactNav, CompactOverview } from "./task-editor-compact.tsx";
import { TaskExtraMetadata } from "./task-editor-extra-meta.tsx";
import { extendedEditInteraction } from "./task-editor-field-interactions.ts";
import {
  sectionFields,
  sectionHeading,
  writableFields,
} from "./task-editor-fields.ts";
import {
  EditorFooter,
  WriteAlerts,
  writeErrorText,
} from "./task-editor-footer.tsx";
import { TaskEditorHeader } from "./task-editor-header.tsx";
import { EditorContext, focusField, LeadFields } from "./task-editor-lead.tsx";
import {
  buildAttachmentEditing,
  buildDependencyEditing,
  TaskEditorConflictPortal,
  type TaskEditorHost,
  type TaskEditorProps,
} from "./task-editor-sections.tsx";
import {
  type CompactField,
  drillReturnField,
  type EditorDraft,
  editorDirty,
  editorReducer,
  editorView,
  fieldPart,
  footerState,
  initialEditorState,
  taskActionsState,
} from "./task-editor-state.ts";
import { copyFeedbackPlacement } from "./task-row-actions.tsx";
import { localToday } from "./task-time.ts";
import { isUncertain, taskInteraction, useTaskWrite } from "./task-write.ts";
import { useTaskEditorActions } from "./use-task-editor-actions.ts";
import { useVersionSettles } from "./use-version-settles.ts";
import "./task-editor.css";

export { WriteFeedback } from "./task-editor-footer.tsx";
export type { EditorDraft, TaskEditorHost };

const formId = "task-editor-form";
const noDependencyCandidates: readonly InitialDependencyCandidate[] = [];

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
  searchSlot,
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
}: TaskEditorProps) {
  const [state, dispatch] = useReducer(
    editorReducer,
    initialDraft,
    initialEditorState,
  );
  const [attemptedTransition, setAttemptedTransition] = useState<Transition>();
  const [attemptedDetach, setAttemptedDetach] = useState(false);
  const [seriesAttempt, setSeriesAttempt] = useState<string>();
  const [seriesMode, setSeriesMode] = useState<SeriesDialogMode>("create");
  // What the last settled resolution kept, said in the Task details until dismissed or the next edit.
  const [resolved, setResolved] = useState<Resolution>();
  const body = useRef<HTMLDivElement>(null);
  const write = useTaskWrite(session, task.profile_id, profiler, {
    version: task.version,
  });
  const startDependencyOpen = useDependencyOpenReceipt(profiler, write.surface);
  const form = useRef<HTMLFormElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [seriesWriting, setSeriesWriting] = useState(false);
  const [seriesOpen, setSeriesOpen] = useState(false);
  const [dependencyOpen, setDependencyOpen] = useState(false);
  // Counts the requests to open the Series dialog on its parked draft: the editor's Save, and Review conflict.
  const [seriesRequest, setSeriesRequest] = useState(0);
  const [detailTab, setDetailTab] = useState<DetailTab>("attachments");
  const copyId = useCopyTaskId({
    id: task.id,
    copyText: bridge.clipboard?.copyTaskId ?? bridge.copyText,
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

  const busy = pending || write.state.kind === "pending";
  const unknown = isUncertain(write.state);
  const refusal = write.state.kind === "refused" ? write.state : undefined;
  const { latest: conflict } = conflictLatest(
    refusal?.current ?? undefined,
    task,
  );
  // The view keeps the last conflict while the write that answers it is in flight or did not settle.
  const kept = useRef<typeof task | undefined>(undefined);
  if (conflict) kept.current = conflict;
  const standing = standingConflict(conflict, kept.current, write.state.kind);
  if (!standing) kept.current = undefined;
  const { newer } = conflictLatest(standing, task);
  const retrying = Boolean(attemptedTransition) || attemptedDetach;
  const locked = !canWrite || busy || unknown || Boolean(retrying && conflict);
  const draft = state.draft;
  // The editor shows and writes the field part of the draft only while it holds one; a rule parked alone is not a
  // field part, and what the editor shows is the Task as it is (each parked part keeps the Version it was based on).
  const fields = fieldPart(draft);
  const values = fields?.values ?? task;
  const dirty = editorDirty(draft);
  const ruleOnly = Boolean(draft?.rule) && !fields;
  const actionsList: readonly Transition[] =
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
  const dependencyEditing = buildDependencyEditing({
    snapshot,
    session,
    task,
    canWrite,
    dirty,
    hasConflict: Boolean(conflict),
    unknown,
    busy,
    profiler,
    bridge,
    onDialogOpen: setDependencyOpen,
  });
  const graphOpener =
    openGraph && snapshot
      ? (e: Event, el: HTMLElement) => openGraph(e, el, draft)
      : undefined;
  const feedback = copyFeedbackPlacement(copyId.message, menuOpen);
  const modalOpen = seriesOpen || dependencyOpen;
  const backgroundBusy = modalOpen ? false : busy;
  const headerMenu = modalOpen
    ? taskActionsState({
        busy: false,
        unknown,
        conflict: Boolean(conflict),
        canWrite,
        dirty,
      })
    : menu;
  const footer = footerState({
    busy: backgroundBusy,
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
    attemptedTransition: retrying,
    ruleOnly,
  });
  const backgroundLocked = modalOpen
    ? !canWrite || unknown || Boolean(retrying && conflict)
    : locked;
  const backgroundAttachments = buildAttachmentEditing({
    snapshot,
    session,
    task,
    canWrite,
    dirty,
    hasConflict: Boolean(conflict),
    unknown,
    busy: backgroundBusy,
    profiler,
    bridge,
  });
  const today = localToday();
  const seriesCandidates =
    seriesOpen && !seriesRule && seriesMode === "create"
      ? dependencyCandidates(snapshot?.tasks.values(), task.id)
      : noDependencyCandidates;
  const projectName = editorProjectName(
    task.project_id,
    fields?.values.project_id,
    fields?.values.project_name,
    catalog.projects,
  );
  const baseTask = fields?.base ?? task;
  const draftTask = { ...baseTask, ...values };
  const writeError = writeErrorText(write.state);
  const dialogOwnsConflict =
    seriesWriting &&
    (Boolean(draft?.rule) || seriesAction(seriesAttempt) === "skip");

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

  useVersionSettles({
    state: write.state,
    task,
    fields,
    dispatch,
    forgetAttempt() {
      setAttemptedTransition(undefined);
      setAttemptedDetach(false);
      setSeriesWriting(false);
    },
  });
  const editorActions = useTaskEditorActions({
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
    hasSeriesRule: seriesRule !== undefined,
    dialogOwnsConflict,
    rule: draft?.rule,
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
    currentFieldIsNull: state.field === null,
  });

  const shownTab = tabForView(history.viewOpen, compact, detailTab);
  // biome-ignore lint/correctness/useExhaustiveDependencies: selectTab reads the tab it is leaving, which is shownTab's input
  useLayoutEffect(() => {
    if (shownTab) editorActions.selectTab(shownTab, undefined);
  }, [shownTab]);

  // Where the conflict is said: first in the lead (above context and headline) in both Wide and Compact,
  // so bringing it into view never pushes the headline under the sticky panel header.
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

  return (
    <>
      <section
        className="task-editor"
        ref={write.surface}
        aria-labelledby="task-editor-title"
        data-view={view.kind}
        tabIndex={-1}
      >
        <TaskEditorHeader
          task={task}
          compact={compact}
          busy={backgroundBusy}
          unknown={unknown}
          heading={heading}
          sectionView={sectionView}
          menuOpen={menuOpen}
          onMenuOpenChange={setMenuOpen}
          menu={headerMenu}
          actions={actionsList}
          onTransition={editorActions.transition}
          recurrenceMenu={editorActions.recurrenceMenu}
          copyFeedback={feedback.menu}
          onCopyId={(event) => {
            void copyId.copy(event);
          }}
          onDiscard={(event) => editorActions.close("discard", event)}
          onLeaveField={editorActions.leaveField}
          onCloseBack={(event) => editorActions.close("back", event)}
          lifecycle={lifecycle}
          resolved={resolved}
          dirty={dirty}
          onDismissResolved={() => setResolved(undefined)}
          searchSlot={searchSlot}
        />
        <div className="task-editor-body" ref={body}>
          <form
            id={formId}
            ref={form}
            onSubmit={(event: FormEvent<HTMLFormElement>) => {
              event.preventDefault();
              editorActions.save(event.nativeEvent);
            }}
            aria-busy={backgroundBusy}
          >
            <div className="task-editor-lead">
              {conflictPanel}
              <EditorContext
                profile={catalog.profile.name}
                project={projectName}
                status={task.status}
              />
              {view.kind === "overview" && (
                <CompactOverview
                  task={task}
                  values={values}
                  catalog={catalog}
                  relations={relationCount(relations)}
                  onOpen={editorActions.openField}
                />
              )}
              {view.kind === "field" && !sectionView && (
                <CompactNav
                  task={task}
                  field={view.field}
                  onField={editorActions.openField}
                  onBack={editorActions.leaveField}
                />
              )}
              <LeadFields
                values={values}
                locked={backgroundLocked}
                active={activeField}
                onChange={editorActions.change}
                onOpenLink={
                  bridge.desktop
                    ? (url) => {
                        void bridge.desktop?.openAttachment({
                          kind: "link",
                          url,
                        });
                      }
                    : undefined
                }
              />
            </div>
            <TaskDetails
              task={task}
              values={values}
              seriesRule={seriesRule}
              series={editorActions.series}
              catalog={catalog}
              profiler={profiler}
              onEdit={editorActions.change}
              locked={backgroundLocked}
              onDateChooser={(event) =>
                editorActions.commit(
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
              attachments={backgroundAttachments}
            />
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
            <WriteAlerts state={write.state} />
          </form>
          {!compact && (
            <TaskDetailTabs
              task={task}
              catalog={catalog}
              tab={detailTab}
              onTab={editorActions.selectTab}
              relations={relations}
              history={history}
              openNeighbour={(row, _trigger, event) =>
                openNeighbour(row, draft, event)
              }
              openGraph={graphOpener}
              copyText={bridge.clipboard?.copyTaskId ?? bridge.copyText}
              profiler={profiler}
              dependencyEditing={dependencyEditing}
              attachmentsEditing={backgroundAttachments}
            />
          )}
          {compact && activeField === "dependencies" && (
            <section className="task-editor-section" aria-label="Dependencies">
              <DependencySummary
                lists={relations}
                open={(row, _trigger, event) =>
                  openNeighbour(row, draft, event)
                }
                copyText={bridge.clipboard?.copyTaskId ?? bridge.copyText}
                profiler={profiler}
                editing={dependencyEditing}
                openGraph={graphOpener}
              />
            </section>
          )}
          {view.kind === "wide" && (
            <TaskExtraMetadata
              task={task}
              values={values}
              locked={backgroundLocked}
              profiler={profiler}
              onEdit={editorActions.change}
            />
          )}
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
        {connection}
        <EditorFooter
          state={footer}
          form={formId}
          canSave={gate.canSave}
          unavailable={!canWrite || backgroundBusy || unknown}
          held={Boolean(conflict)}
          reasonId={
            conflictPanelShown(conflict, seriesOpen)
              ? "task-conflict-reason"
              : undefined
          }
          label="Save changes"
          onSave={(event) => {
            if (form.current?.reportValidity()) editorActions.save(event);
          }}
          onDisabledIntent={(event) =>
            recordDisabledWriteIntent(profiler, event, write.surface.current)
          }
        />
      </section>
      <TaskEditorConflictPortal
        open={conflictPane.viewOpen}
        standing={standing}
        conflictHost={conflictHost}
        retrying={retrying}
        compact={compact}
        baseTask={baseTask}
        draftTask={draftTask}
        newer={newer}
        catalog={catalog}
        busy={busy}
        canWrite={canWrite}
        writeError={writeError}
        conflictPane={conflictPane}
        onResolve={editorActions.resolve}
        profiler={profiler}
      />
    </>
  );
}
