import { seriesRuleForTask } from "@todo/client-core";
import { Button } from "@ui-sdk/react/button";
import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { DesktopBridge } from "../../desktop/bridge.ts";
import type { DesktopSession } from "../App.tsx";
import { useGraphStage } from "../graph/use-graph-stage.tsx";
import { TaskSearch } from "../search/task-search.tsx";
import { Icon } from "../shell/icons.tsx";
import { inputKind, type ShellProfiler } from "../shell/interaction.ts";
import type { ShellAction } from "../shell/navigation.tsx";
import { Shell } from "../shell/shell.tsx";
import { WorkspaceSettings } from "../shell/workspace-settings.tsx";
import type { Task } from "./commands.ts";
import { dependencyLists, type RelationRow } from "./dependency-lists.ts";
import { HistoryView, historyPlacement } from "./history-view.tsx";
import { viewDate } from "./list-signals.ts";
import { useInspectorOpenReceipt } from "./quick-add-interactions.ts";
import { useTaskReceipt } from "./receipt.ts";
import { type EditorDraft, TaskEditor } from "./task-editor.tsx";
import { parkedAfterClose } from "./task-editor-state.ts";
import { TaskList } from "./task-list.tsx";
import { taskInteraction } from "./task-write.ts";
import { useDraftProtection } from "./use-draft-protection.ts";
import {
  resolveHistoryRevertVersion,
  useHistoryRevert,
} from "./use-history-revert.ts";
import { useTaskHistory } from "./use-task-history.ts";
import { useTaskLifecycle } from "./use-task-lifecycle.ts";
import {
  buildWorkspaceBulkActions,
  buildWorkspaceProfile,
  compactNow,
  findTaskOpener,
  keyboard,
  subscribeToLayout,
  type TaskOpener,
  WorkspaceConnectionStatus,
  WorkspaceDialogs,
  WorkspaceMoreMenu,
} from "./workspace-dialogs.tsx";

type ProfileView = Extract<
  ReturnType<DesktopSession["getView"]>,
  { kind: "profile" }
>;

export function TaskWorkspace({
  bridge,
  session,
  profiler,
  state,
  initialSelected,
  onConsumeInitialSelected,
  onOpenTransferredTask,
  onOpenDiscoveredTask,
}: {
  bridge: DesktopBridge;
  session: DesktopSession;
  profiler?: ShellProfiler;
  state: ProfileView;
  initialSelected?: Task["id"];
  onConsumeInitialSelected?: () => void;
  onOpenTransferredTask?: (
    destinationId: Task["profile_id"],
    taskId: Task["id"],
    event: Event | undefined,
  ) => void;
  onOpenDiscoveredTask?: (
    profileId: Task["profile_id"],
    taskId: Task["id"],
    event: Event | undefined,
  ) => void;
}) {
  const { snapshot, profiles } = state;
  const [selected, setSelected] = useState<Task["id"]>();
  const [discoveryOpen, setDiscoveryOpen] = useState(false);
  const [createProfileOpen, setCreateProfileOpen] = useState(false);
  const [deleteProfileTarget, setDeleteProfileTarget] = useState<{
    readonly id: Task["profile_id"];
    readonly name: string;
  }>();
  const [quickOpen, setQuickOpen] = useState(false);
  const [batchOpen, setBatchOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  // The Conflict resolution view takes the Shell's work area (Wide keeps the sidebar). The editor draws it
  // through a portal into the element the Shell renders for it and keeps its own state while it is open.
  const [conflictHost, setConflictHost] = useState<HTMLElement | null>(null);
  const [conflictOpen, setConflictOpen] = useState(false);
  const [parked, setParked] = useState<ReadonlyMap<Task["id"], EditorDraft>>(
    () => new Map(),
  );
  const [deleted, setDeleted] = useState(false);
  const [deletedHistoryTask, setDeletedHistoryTask] = useState<Task["id"]>();
  const [announcement, setAnnouncement] = useState("");
  const addButton = useRef<HTMLButtonElement>(null);
  const moreButton = useRef<HTMLButtonElement>(null);
  const returnTo = useRef<TaskOpener | null>(null);
  const focusBack = useRef(false);
  const { receipt, surface } = useTaskReceipt<HTMLDivElement>();
  const task = selected && snapshot.tasks.get(selected);
  const recoveryTask = state.recovery?.recovery.task;
  const historyTask = selected
    ? task?.id
    : (deletedHistoryTask ?? recoveryTask);
  const history = useTaskHistory({
    session,
    profiler,
    state,
    target: historyTask,
  });
  const compact = useSyncExternalStore(subscribeToLayout, compactNow);
  // The selected Task's Dependencies come from the same snapshot as the list's rows, so a patch redraws both.
  // What History lines say about other Tasks: today's title from the same snapshot, the id when it holds none.
  const historyContext = useMemo(
    () => ({
      task: selected ?? "",
      title: (id: string) => snapshot.tasks.get(id as Task["id"])?.title ?? id,
    }),
    [snapshot, selected],
  );
  const relations = useMemo(
    () => (task ? dependencyLists(snapshot, task.id) : undefined),
    [snapshot, task],
  );
  const inspectorOpen = useInspectorOpenReceipt(
    profiler,
    Boolean(task && relations),
    surface,
  );
  const pending = useMemo(
    () => new Set(state.pending.map(({ task }) => task)),
    [state.pending],
  );
  const canWrite = state.canWrite && !state.reconnecting && !state.signingOut;
  const lifecycle = useTaskLifecycle({ profiler });
  const historyVersion = resolveHistoryRevertVersion(
    snapshot,
    historyTask,
    history.history,
    history.tab,
  );
  const revertControl = useHistoryRevert({
    session,
    snapshot,
    task: historyTask,
    drawnVersion: historyVersion,
    canWrite,
    profiler,
  });
  const draftGuard = useDraftProtection({
    session,
    profileId: snapshot.profile_id,
    canWrite,
    profiler,
    onClearParked: (taskId) =>
      setParked((previous) => parkedAfterClose(previous, taskId, undefined)),
  });

  useLayoutEffect(() => {
    if (!initialSelected) return;
    if (snapshot.tasks.has(initialSelected)) {
      setDeleted(false);
      setDeletedHistoryTask(undefined);
      setSelected(initialSelected);
    } else {
      setDeleted(true);
    }
    onConsumeInitialSelected?.();
  }, [initialSelected, snapshot, onConsumeInitialSelected]);

  useLayoutEffect(() => {
    if (selected && !task) {
      focusBack.current = true;
      setSelected(undefined);
      setDeleted(true);
    }
    if (!selected && !quickOpen && focusBack.current) {
      focusBack.current = false;
      const opener = returnTo.current;
      returnTo.current = null;
      (
        (opener && findTaskOpener(surface.current, opener)) ??
        addButton.current
      )?.focus();
    }
  }, [selected, task, quickOpen, surface]);

  function dismiss(event: Event | undefined) {
    const observation = taskInteraction(
      profiler,
      {
        inventory_id: "I09",
        subtype: "cancelDraft",
      },
      event,
    );
    if (observation)
      receipt.current = { interaction: observation, outcome: "completed" };
    closeEditor();
  }

  function closeEditor(draft?: EditorDraft) {
    if (selected)
      setParked((previous) => parkedAfterClose(previous, selected, draft));
    focusBack.current = true;
    setSelected(undefined);
  }

  // The editor opens the Task that Create Series made. The snapshot holds it
  // already (the write settled), and the Task being left keeps its draft.
  function openCreated(
    created: Task["id"],
    draft: EditorDraft | undefined,
    message: string,
  ) {
    if (selected)
      setParked((previous) => parkedAfterClose(previous, selected, draft));
    setAnnouncement(message);
    setDeleted(false);
    setDeletedHistoryTask(undefined);
    setSelected(created);
  }

  // A Dependency row opens the Task it names, from the Task's own editor: the draft is parked as for Create Series, and
  // the opening is a selection like any other (I07). Back later returns to that Task's row in the list.
  function openNeighbour(
    row: RelationRow,
    draft: EditorDraft | undefined,
    event: Event,
  ) {
    if (!row.task || quickOpen) return;
    const observation = taskInteraction(
      profiler,
      {
        inventory_id: "I07",
        subtype:
          inputKind(event) === "keyboard"
            ? "task.selection.keyboard"
            : "task.selection.pointer",
      },
      event,
    );
    if (observation)
      receipt.current = { interaction: observation, outcome: "completed" };
    returnTo.current = { id: row.id, group: undefined };
    openCreated(row.id, draft, `Opened ${row.title}`);
  }

  function back(event: Event, draft: EditorDraft | undefined) {
    const observation = taskInteraction(
      profiler,
      {
        inventory_id: "I07",
        subtype: compactNow() ? "compactBack" : "closeInspector",
      },
      event,
    );
    if (observation)
      receipt.current = { interaction: observation, outcome: "completed" };
    closeEditor(draft);
  }

  function openSelectedTask(target: Task, trigger: HTMLElement, event: Event) {
    const observation = taskInteraction(
      profiler,
      {
        inventory_id: "I07",
        subtype:
          inputKind(event) === "keyboard"
            ? "task.selection.keyboard"
            : "task.selection.pointer",
      },
      event,
    );
    if (observation)
      receipt.current = { interaction: observation, outcome: "completed" };
    if (!selected) inspectorOpen.begin(event);
    returnTo.current = {
      id: target.id,
      button: trigger,
      group: trigger.closest(".task-group")?.getAttribute("aria-label"),
    };
    setDeleted(false);
    setDeletedHistoryTask(undefined);
    setSelected(target.id);
  }

  function open(nextTask: Task, trigger: HTMLElement, event: Event) {
    if (quickOpen || batchOpen || importOpen) return;
    if (selected === nextTask.id) return;
    if (selected) {
      draftGuard.guardNavigation(
        { kind: "task", targetId: nextTask.id, label: nextTask.title },
        event,
        () => openSelectedTask(nextTask, trigger, event),
      );
      return;
    }
    openSelectedTask(nextTask, trigger, event);
  }

  const counts = {
    ...snapshot.catalog.counts,
    all: snapshot.catalog.views.all.reduce(
      (total, group) => total + group.task_ids.length,
      0,
    ),
  };
  const reconnect = (event: Event) =>
    session.reconnect(keyboard(event, compactNow()));
  const reconnecting = state.reconnecting || state.signingOut;
  const bulkDisabled = Boolean(
    selected || quickOpen || batchOpen || importOpen,
  );
  const bulkActions = buildWorkspaceBulkActions({
    profiler,
    disabled: bulkDisabled,
    recordReceipt: (observation) => {
      if (observation)
        receipt.current = { interaction: observation, outcome: "completed" };
    },
    onOpenBatch: () => {
      setDeleted(false);
      setBatchOpen(true);
    },
    onOpenImport: () => {
      setDeleted(false);
      setImportOpen(true);
    },
  });
  const reconnectAction: ShellAction = {
    id: "reconnect",
    name: "Reconnect",
    disabled: reconnecting,
    select: reconnect,
  };
  const connection = (
    <WorkspaceConnectionStatus
      hasTask={Boolean(task)}
      hasSelected={Boolean(selected)}
      canWrite={canWrite}
      reconnecting={state.reconnecting}
      signingOut={state.signingOut}
      connectionError={state.connectionError}
      signOutError={state.signOutError}
      deleted={deleted}
      recoveryReason={state.recovery?.reason}
      announcement={announcement}
      hasHistoryTarget={Boolean(deletedHistoryTask || recoveryTask)}
      historyAllowed={history.allowed}
      profiler={profiler}
      onReconnect={reconnect}
      onOpenHistory={history.open}
    />
  );
  const host = {
    bridge,
    session,
    profiler,
    canWrite,
    dismiss,
    openCreated,
    conflictHost,
    onConflictView: setConflictOpen,
  };
  const graph = useGraphStage(host, state, selected, quickOpen, compact);
  const quickAddButton = (compact: boolean) => (
    <Button
      ref={addButton}
      className="quick-add-trigger"
      data-variant="solid"
      aria-label={compact ? "Quick add" : undefined}
      title={compact ? "Quick add" : undefined}
      disabled={!canWrite || pending.has(undefined)}
      onClick={(event) => {
        const observation = taskInteraction(
          profiler,
          { inventory_id: "I11", subtype: "openQuickAdd" },
          event.nativeEvent,
        );
        if (observation)
          receipt.current = { interaction: observation, outcome: "completed" };
        setDeleted(false);
        setQuickOpen(true);
      }}
    >
      <Icon name="add" />
      {!compact && "Quick add"}
    </Button>
  );
  const panel = task && relations && (
    <TaskEditor
      key={task.id}
      task={task}
      seriesRule={seriesRuleForTask(task, snapshot)}
      catalog={snapshot.catalog}
      connection={connection}
      relations={relations}
      snapshot={snapshot}
      lifecycle={lifecycle.triggersFor(task)}
      history={{
        allowed: history.allowed,
        entries: history.tab,
        context: historyContext,
        result: history.tabResult,
        open: history.open,
        retry: history.retry,
        viewOpen: Boolean(history.history),
        watch: history.watch,
        release: history.release,
        revert: revertControl,
      }}
      openNeighbour={openNeighbour}
      openGraph={graph.open}
      initialDraft={parked.get(task.id)}
      back={back}
      pending={pending.has(task.id)}
      onDirtyDraftChange={draftGuard.setDirtyDraft}
      {...host}
    />
  );

  // The full History view: Wide puts it in the Shell's main pane beside the details, Compact gives it the window.
  const place = historyPlacement(compact, Boolean(history.history));
  const historyView = history.history && (
    <HistoryView
      history={history.history}
      task={task || snapshot.tasks.get(history.history.task)}
      context={{ ...historyContext, task: history.history.task }}
      compact={compact}
      intoEditor={Boolean(task)}
      result={history.result}
      recovery={
        historyTask === recoveryTask ? state.recovery?.reason : undefined
      }
      back={history.back}
      onRetry={history.retry}
      copyText={bridge.copyText}
      profiler={profiler}
      revert={revertControl}
    />
  );

  return (
    <div ref={surface}>
      <div hidden={place.overWindow || graph.openNow}>
        <Shell
          focusOnMount
          setCompact={bridge.setCompact}
          profiler={profiler}
          counts={counts}
          projects={snapshot.catalog.projects}
          compactActions={[...bulkActions, reconnectAction]}
          profile={buildWorkspaceProfile({
            snapshot,
            profiles,
            canWrite,
            hasProvisioning: Boolean(bridge.provisioning),
            profiler,
            signOutError: state.signOutError,
            signingOut: Boolean(state.signingOut),
            onSelectProfile: (id, profileName, event) =>
              draftGuard.guardNavigation(
                { kind: "profile", targetId: id, label: profileName },
                event,
                () => session.choose(id, keyboard(event, compactNow())),
              ),
            onOpenDiscovery: () => setDiscoveryOpen(true),
            onOpenCreateProfile: () => setCreateProfileOpen(true),
            onSignOut: (event) => {
              void session.signOut(keyboard(event, compactNow()));
            },
            onRequestDeleteProfile: setDeleteProfileTarget,
          })}
          detail={panel}
          record={place.inShell ? historyView : undefined}
          settings={
            <WorkspaceSettings
              session={session}
              bridge={bridge}
              profiler={profiler}
              profiles={profiles}
              snapshot={snapshot}
              canWrite={canWrite}
              compact={compact}
              reconnecting={state.reconnecting}
              signingOut={Boolean(state.signingOut)}
              connectionError={state.connectionError}
            />
          }
          takeover={
            conflictOpen ? (
              <div className="conflict-host" ref={setConflictHost} />
            ) : undefined
          }
          queryViewResult
          planning={(
            view,
            compact,
            observation,
            project,
            setVisibleCount,
            order,
          ) => ({
            eyebrow: viewDate(snapshot.view_clock.day),
            actions: (
              <>
                {!compact && (
                  <WorkspaceMoreMenu
                    moreButton={moreButton}
                    bulkActions={bulkActions}
                    reconnectAction={reconnectAction}
                  />
                )}
                {quickAddButton(compact)}
              </>
            ),
            status: !panel && connection,
            list: (
              <TaskSearch
                snapshot={snapshot}
                queryTasks={session.queryTasks}
                view={view}
                order={order}
                project={project}
                compact={compact}
                profiler={profiler}
                viewInteraction={observation}
                onVisibleCount={setVisibleCount}
                renderResults={(result, rowsSnapshot) => (
                  <TaskList
                    result={result}
                    snapshot={rowsSnapshot}
                    bridge={bridge}
                    session={session}
                    profiler={profiler}
                    selected={selected}
                    pending={pending}
                    canWrite={
                      canWrite && !quickOpen && !batchOpen && !importOpen
                    }
                    open={open}
                  />
                )}
              />
            ),
          })}
        />
        <WorkspaceDialogs
          bridge={bridge}
          session={session}
          profiler={profiler}
          snapshot={snapshot}
          profiles={profiles}
          canWrite={canWrite}
          pendingRoot={pending.has(undefined)}
          quickOpen={quickOpen}
          batchOpen={batchOpen}
          importOpen={importOpen}
          discoveryOpen={discoveryOpen}
          createProfileOpen={createProfileOpen}
          deleteProfileTarget={deleteProfileTarget}
          lifecycle={lifecycle}
          addButton={addButton}
          moreButton={moreButton}
          onCloseQuick={() => setQuickOpen(false)}
          onCloseBatch={() => setBatchOpen(false)}
          onCloseImport={() => setImportOpen(false)}
          onCloseDiscovery={() => setDiscoveryOpen(false)}
          onCloseCreateProfile={() => setCreateProfileOpen(false)}
          onCloseDeleteProfile={() => setDeleteProfileTarget(undefined)}
          onDeletedTask={setDeletedHistoryTask}
          onPurgedTask={() => setDeletedHistoryTask(undefined)}
          onOpenHistory={history.open}
          onOpenTransferredTask={onOpenTransferredTask}
          onSelectLocalTask={(taskId, event) => {
            if (!selected) inspectorOpen.begin(event);
            setDeleted(false);
            setSelected(taskId);
          }}
          onOpenDiscoveredTask={onOpenDiscoveredTask}
          onSwitchProfile={(profileId, event) =>
            session.choose(profileId, keyboard(event, compactNow()))
          }
          draftGuard={draftGuard}
        />
      </div>
      {graph.stage ?? (place.overWindow && historyView)}
    </div>
  );
}
