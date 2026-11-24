import { seriesRuleForTask } from "@todo/client-core";
import { Button } from "@ui-sdk/react/button";
import {
  Menu,
  MenuContent,
  MenuSeparator,
  MenuTrigger,
} from "@ui-sdk/react/menu";
import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { type DesktopBridge, wideWindowWidth } from "../../desktop/bridge.ts";
import type { DesktopSession } from "../App.tsx";
import { TaskSearch } from "../search/task-search.tsx";
import { DiagnosticsSection } from "../shell/diagnostics-view.tsx";
import { Icon } from "../shell/icons.tsx";
import { inputKind, type ShellProfiler } from "../shell/interaction.ts";
import { type ShellAction, ShellActions } from "../shell/navigation.tsx";
import {
  ProfileLifecycleDialogs,
  profileNavigationActions,
} from "../shell/profile-lifecycle-dialogs.tsx";
import { Shell } from "../shell/shell.tsx";
import { SnapshotSettings } from "../shell/snapshot-settings.tsx";
import { TokenSettings } from "../shell/token-settings.tsx";
import { AddTask } from "./add-task.tsx";
import { BatchEditDialog } from "./batch-edit-dialog.tsx";
import { batchInteraction, importInteraction } from "./bulk-interactions.ts";
import type { Task } from "./commands.ts";
import { dependencyLists, type RelationRow } from "./dependency-lists.ts";
import {
  HistoryEntry,
  HistoryView,
  historyPlacement,
} from "./history-view.tsx";
import { ImportTasksDialog } from "./import-tasks-dialog.tsx";
import { viewDate } from "./list-signals.ts";
import { useTaskReceipt } from "./receipt.ts";
import { type EditorDraft, TaskEditor } from "./task-editor.tsx";
import { parkedAfterClose } from "./task-editor-state.ts";
import { TaskList } from "./task-list.tsx";
import { taskInteraction } from "./task-write.ts";
import {
  resolveHistoryRevertVersion,
  useHistoryRevert,
} from "./use-history-revert.ts";
import { useTaskHistory } from "./use-task-history.ts";
import { useTaskLifecycle } from "./use-task-lifecycle.ts";
import { WorkspaceLifecycleDialogs } from "./workspace-lifecycle.tsx";

type ProfileView = Extract<
  ReturnType<DesktopSession["getView"]>,
  { kind: "profile" }
>;

const compactQuery = `(width < ${wideWindowWidth}px)`;
const compactNow = () => matchMedia(compactQuery).matches;

function subscribeToLayout(listener: () => void) {
  const media = matchMedia(compactQuery);
  media.addEventListener("change", listener);
  return () => media.removeEventListener("change", listener);
}

type TaskOpener = {
  id: Task["id"];
  // The control that opened the Task; none when a Dependency row did, whose row is gone with the editor it was in.
  button?: HTMLElement;
  group: string | null | undefined;
};

function enabled(element: HTMLElement | undefined) {
  return (
    element?.isConnected && !element.matches(':disabled,[aria-disabled="true"]')
  );
}

function findTaskOpener(surface: HTMLElement | null, opener: TaskOpener) {
  if (enabled(opener.button)) return opener.button;
  if (!surface) return;
  let first: HTMLElement | undefined;
  for (const row of surface.querySelectorAll(".task-row")) {
    if (
      !row.getClientRects().length ||
      row.getAttribute("data-task-id") !== opener.id
    )
      continue;
    const button = row.querySelector<HTMLElement>(".task-open");
    if (!button || !enabled(button)) continue;
    if (row.closest(".task-group")?.getAttribute("aria-label") === opener.group)
      return button;
    first ??= button;
  }
  return first;
}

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
  const keyboard = (event: Event | undefined, compact: boolean) => ({
    input: inputKind(event),
    compact,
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
    if (quickOpen) setQuickOpen(false);
    else closeEditor();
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

  function open(task: Task, trigger: HTMLElement, event: Event) {
    if (selected || quickOpen || batchOpen || importOpen) return;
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
    returnTo.current = {
      id: task.id,
      button: trigger,
      group: trigger.closest(".task-group")?.getAttribute("aria-label"),
    };
    setDeleted(false);
    setDeletedHistoryTask(undefined);
    setSelected(task.id);
  }

  const name = snapshot.catalog.profile.name;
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
  const bulkActions: readonly ShellAction[] = [
    {
      id: "edit-tasks",
      name: "Edit Tasks…",
      disabled: bulkDisabled,
      select: (event) => {
        const observation = taskInteraction(
          profiler,
          batchInteraction.open,
          event,
        );
        if (observation)
          receipt.current = { interaction: observation, outcome: "completed" };
        setDeleted(false);
        setBatchOpen(true);
      },
    },
    {
      id: "import",
      name: "Import…",
      disabled: bulkDisabled,
      select: (event) => {
        const observation = taskInteraction(
          profiler,
          importInteraction.open,
          event,
        );
        if (observation)
          receipt.current = { interaction: observation, outcome: "completed" };
        setDeleted(false);
        setImportOpen(true);
      },
    },
  ];
  const reconnectAction: ShellAction = {
    id: "reconnect",
    name: "Reconnect",
    disabled: reconnecting,
    select: reconnect,
  };
  const connection = (
    <div className={task ? "task-scope-status" : "access-connection"}>
      {state.reconnecting && <p role="status">Reconnecting…</p>}
      {!canWrite && !reconnecting && (
        <div className="shell-offline">
          <p role="status">Offline (read only)</p>
          <Button
            className="shell-control"
            onClick={(event) => reconnect(event.nativeEvent)}
          >
            Reconnect
          </Button>
        </div>
      )}
      {state.signingOut && <p role="status">Signing out…</p>}
      {state.connectionError && <p role="alert">{state.connectionError}</p>}
      {state.signOutError && <p role="alert">{state.signOutError}</p>}
      {deleted && (
        <p role="status">The selected Task is no longer available.</p>
      )}
      {state.recovery && <p role="status">{state.recovery.reason}</p>}
      {announcement && (
        <p className="sr-only" role="status">
          {announcement}
        </p>
      )}
      {!selected && (deletedHistoryTask || recoveryTask) && (
        <HistoryEntry disabled={!history.allowed} open={history.open} />
      )}
    </div>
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
        viewOpen: Boolean(history.history),
        watch: history.watch,
        release: history.release,
        revert: revertControl,
      }}
      openNeighbour={openNeighbour}
      initialDraft={parked.get(task.id)}
      back={back}
      pending={pending.has(task.id)}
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
      copyText={bridge.copyText}
      profiler={profiler}
      revert={revertControl}
    />
  );

  return (
    <div ref={surface}>
      <div hidden={place.overWindow}>
        <Shell
          focusOnMount
          setCompact={bridge.setCompact}
          profiler={profiler}
          counts={counts}
          projects={snapshot.catalog.projects}
          compactActions={[...bulkActions, reconnectAction]}
          profile={{
            id: snapshot.profile_id,
            name,
            profiles: profiles.map(({ id, name }) => ({
              id,
              name:
                profiles.filter((profile) => profile.name === name).length > 1
                  ? `${name} (${id})`
                  : name,
              select: (event) =>
                session.choose(id, keyboard(event, compactNow())),
            })),
            actions: profileNavigationActions({
              profiler,
              canWrite,
              hasProvisioning: Boolean(bridge.provisioning),
              onOpenDiscovery: () => setDiscoveryOpen(true),
              onOpenCreateProfile: () => setCreateProfileOpen(true),
            }),
            signOut: {
              id: "session-sign-out",
              name: state.signOutError ? "Retry sign-out" : "Sign out",
              disabled: state.signingOut,
              select: (event) => {
                void session.signOut(keyboard(event, compactNow()));
              },
            },
            deleteProfile: {
              id: "delete-profile",
              name: "Delete Profile…",
              destructive: true,
              disabled: !canWrite,
              select: () =>
                setDeleteProfileTarget({ id: snapshot.profile_id, name }),
            },
          }}
          detail={panel}
          record={place.inShell ? historyView : undefined}
          settings={
            <>
              <SnapshotSettings
                session={session}
                profiler={profiler}
                canWrite={canWrite}
                compact={compact}
                generation={snapshot.through.generation}
              />
              <TokenSettings
                session={session}
                bridge={bridge}
                profiles={profiles}
                profileId={snapshot.profile_id}
                canWrite={canWrite}
                signingOut={Boolean(state.signingOut)}
              />
              <DiagnosticsSection
                readDiagnostics={session.readDiagnostics}
                offline={Boolean(state.connectionError)}
                reconnecting={state.reconnecting}
                signingOut={Boolean(state.signingOut)}
                profiler={profiler}
              />
            </>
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
                  <Menu>
                    <MenuTrigger
                      ref={moreButton}
                      className="shell-control shell-more-trigger"
                      aria-label="More actions"
                      title="More actions"
                    >
                      <Icon name="more" />
                    </MenuTrigger>
                    <MenuContent
                      className="shell-menu shell-more-menu"
                      align="end"
                      sideOffset={8}
                      collisionPadding={12}
                    >
                      <ShellActions actions={bulkActions} />
                      <MenuSeparator />
                      <ShellActions actions={[reconnectAction]} />
                    </MenuContent>
                  </Menu>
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
        <AddTask
          profile={snapshot.profile_id}
          profileName={name}
          pending={pending.has(undefined)}
          open={quickOpen}
          onAdded={() => setQuickOpen(false)}
          returnFocus={() => addButton.current}
          {...host}
        />
        <BatchEditDialog
          open={batchOpen}
          snapshot={snapshot}
          orderedTaskIds={snapshot.catalog.views.all.flatMap(
            (group) => group.task_ids,
          )}
          session={session}
          profiler={profiler}
          canWrite={canWrite}
          pending={pending.has(undefined)}
          onClose={() => setBatchOpen(false)}
          returnFocus={() => moreButton.current ?? addButton.current}
        />
        <ImportTasksDialog
          open={importOpen}
          snapshot={snapshot}
          session={session}
          profiler={profiler}
          canWrite={canWrite}
          pending={pending.has(undefined)}
          onClose={() => setImportOpen(false)}
          returnFocus={() => moreButton.current ?? addButton.current}
        />
        <WorkspaceLifecycleDialogs
          lifecycle={lifecycle}
          snapshot={snapshot}
          profiles={profiles}
          session={session}
          profiler={profiler}
          canWrite={canWrite}
          onDeletedTask={setDeletedHistoryTask}
          onPurgedTask={() => setDeletedHistoryTask(undefined)}
          onOpenHistory={history.open}
          onOpenTransferredTask={onOpenTransferredTask}
        />
        <ProfileLifecycleDialogs
          profileId={snapshot.profile_id}
          profiles={profiles}
          snapshotTasks={snapshot.tasks}
          session={session}
          bridge={bridge}
          profiler={profiler}
          canWrite={canWrite}
          discoveryOpen={discoveryOpen}
          createProfileOpen={createProfileOpen}
          deleteProfileTarget={deleteProfileTarget}
          onCloseDiscovery={() => setDiscoveryOpen(false)}
          onCloseCreateProfile={() => setCreateProfileOpen(false)}
          onCloseDeleteProfile={() => setDeleteProfileTarget(undefined)}
          onSelectLocalTask={(taskId) => {
            setDeleted(false);
            setSelected(taskId);
          }}
          onOpenDiscoveredTask={onOpenDiscoveredTask}
          onSwitchProfile={(profileId, event) =>
            session.choose(profileId, keyboard(event, compactNow()))
          }
        />
      </div>
      {place.overWindow && historyView}
    </div>
  );
}
