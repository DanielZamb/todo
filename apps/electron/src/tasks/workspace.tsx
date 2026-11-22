import { seriesRuleForTask } from "@todo/client-core";
import { Button } from "@ui-sdk/react/button";
import { useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { type DesktopBridge, wideWindowWidth } from "../../desktop/bridge.ts";
import type { DesktopSession } from "../App.tsx";
import { TaskSearch } from "../search/task-search.tsx";
import { Icon } from "../shell/icons.tsx";
import { inputKind, type ShellProfiler } from "../shell/interaction.ts";
import { Shell } from "../shell/shell.tsx";
import { AddTask } from "./add-task.tsx";
import type { Task } from "./commands.ts";
import { HistoryEntry, HistoryView } from "./history-view.tsx";
import { useTaskReceipt } from "./receipt.ts";
import { type EditorDraft, TaskEditor } from "./task-editor.tsx";
import { TaskList } from "./task-list.tsx";
import { taskInteraction } from "./task-write.ts";
import { useTaskHistory } from "./use-task-history.ts";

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
  button: HTMLElement;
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
      row.querySelector(".task-id-copy")?.getAttribute("aria-label") !==
        `Copy Task id ${opener.id}`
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
}: {
  bridge: DesktopBridge;
  session: DesktopSession;
  profiler?: ShellProfiler;
  state: ProfileView;
}) {
  const { snapshot, profiles } = state;
  const [selected, setSelected] = useState<Task["id"]>();
  const [quickOpen, setQuickOpen] = useState(false);
  const [parked, setParked] = useState<ReadonlyMap<Task["id"], EditorDraft>>(
    () => new Map(),
  );
  const [deleted, setDeleted] = useState(false);
  const addButton = useRef<HTMLButtonElement>(null);
  const returnTo = useRef<TaskOpener | null>(null);
  const focusBack = useRef(false);
  const { receipt, surface } = useTaskReceipt<HTMLDivElement>();
  const task = selected && snapshot.tasks.get(selected);
  const recoveryTask = state.recovery?.recovery.task;
  const historyTask = selected ? task?.id : recoveryTask;
  const history = useTaskHistory({
    session,
    profiler,
    state,
    target: historyTask,
  });
  const compact = useSyncExternalStore(subscribeToLayout, compactNow);
  const pending = new Set(state.pending.map(({ task }) => task));
  const canWrite = state.canWrite && !state.reconnecting && !state.signingOut;
  const keyboard = (event: Event | undefined, compact: boolean) => ({
    input: inputKind(event),
    compact,
  });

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
    if (selected) {
      if (draft || parked.has(selected)) {
        setParked((previous) => {
          const next = new Map(previous);
          if (draft) next.set(selected, draft);
          else next.delete(selected);
          return next;
        });
      }
    }
    focusBack.current = true;
    setSelected(undefined);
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
    if (selected || quickOpen) return;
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
    setSelected(task.id);
  }

  const name = snapshot.catalog.profile.name;
  const connection = (
    <div className={task ? "task-scope-status" : "access-connection"}>
      {state.reconnecting && <p role="status">Reconnecting…</p>}
      {state.signingOut && <p role="status">Signing out…</p>}
      {state.connectionError && <p role="alert">{state.connectionError}</p>}
      {state.signOutError && <p role="alert">{state.signOutError}</p>}
      {deleted && (
        <p role="status">The selected Task is no longer available.</p>
      )}
      {state.recovery && <p role="status">{state.recovery.reason}</p>}
      {historyTask && (
        <HistoryEntry
          disabled={!history.allowed}
          drill={compact && Boolean(selected)}
          open={history.open}
        />
      )}
    </div>
  );
  const host = { bridge, session, profiler, canWrite, dismiss };
  const quickAddButton = (compact: boolean) => (
    <Button
      ref={addButton}
      className="quick-add-trigger"
      data-variant="solid"
      aria-label={compact ? "Add task" : undefined}
      title={compact ? "Add task" : undefined}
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
      {compact ? <Icon name="add" /> : "Add task"}
    </Button>
  );
  const panel = task && (
    <TaskEditor
      key={task.id}
      task={task}
      seriesRule={seriesRuleForTask(task, snapshot)}
      catalog={snapshot.catalog}
      connection={connection}
      initialDraft={parked.get(task.id)}
      back={back}
      pending={pending.has(task.id)}
      {...host}
    />
  );

  return (
    <div ref={surface}>
      <div hidden={Boolean(history.history)}>
        <Shell
          focusOnMount
          setCompact={bridge.setCompact}
          profiler={profiler}
          counts={snapshot.catalog.counts}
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
            actions: [],
            signOut: {
              id: "session-sign-out",
              name: state.signOutError ? "Retry sign-out" : "Sign out",
              disabled: state.signingOut,
              select: (event) => {
                void session.signOut(keyboard(event, compactNow()));
              },
            },
          }}
          detail={panel}
          queryViewResult
          planning={(view, compact, observation) => ({
            actions: (
              <>
                <Button
                  className="shell-control"
                  disabled={state.reconnecting || state.signingOut}
                  onClick={(event) =>
                    session.reconnect(keyboard(event.nativeEvent, compact))
                  }
                >
                  Reconnect
                </Button>
                {quickAddButton(compact)}
              </>
            ),
            status: !panel && connection,
            list: (
              <TaskSearch
                snapshot={snapshot}
                queryTasks={session.queryTasks}
                view={view}
                compact={compact}
                profiler={profiler}
                viewInteraction={observation}
                renderResults={(result) => (
                  <TaskList
                    result={result}
                    bridge={bridge}
                    profiler={profiler}
                    selected={selected}
                    pending={pending}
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
      </div>
      {history.history && (
        <HistoryView
          history={history.history}
          task={task || snapshot.tasks.get(history.history.task)}
          compact={compact}
          intoEditor={Boolean(task)}
          result={history.result}
          recovery={
            historyTask === recoveryTask ? state.recovery?.reason : undefined
          }
          back={history.back}
          copyText={bridge.copyText}
          profiler={profiler}
        />
      )}
    </div>
  );
}
