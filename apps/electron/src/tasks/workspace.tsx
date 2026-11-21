import { Button } from "@ui-sdk/react/button";
import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { type DesktopBridge, wideWindowWidth } from "../../desktop/bridge.ts";
import type { DesktopSession } from "../App.tsx";
import { TaskSearch } from "../search/task-search.tsx";
import { Icon } from "../shell/icons.tsx";
import {
  inputKind,
  type ShellInteraction,
  type ShellProfiler,
} from "../shell/interaction.ts";
import { Shell } from "../shell/shell.tsx";
import { AddTask } from "./add-task.tsx";
import type { Task } from "./commands.ts";
import { useTaskReceipt } from "./receipt.ts";
import { type EditorDraft, TaskEditor } from "./task-editor.tsx";
import { TaskList } from "./task-list.tsx";
import { taskInteraction } from "./task-write.ts";

type ProfileView = Extract<
  ReturnType<DesktopSession["getView"]>,
  { kind: "profile" }
>;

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
  const history = useRef<{
    task: Task["id"];
    life: AbortController;
    observation?: ShellInteraction;
  }>(null);
  const returnTo = useRef<HTMLElement | null>(null);
  const focusBack = useRef(false);
  const { receipt, surface } = useTaskReceipt<HTMLDivElement>();
  const task = selected && snapshot.tasks.get(selected);
  const historyTask =
    task?.id ?? (selected ? undefined : state.recovery?.recovery.task);
  const historyState =
    !state.signingOut && state.history?.task === historyTask
      ? state.history
      : undefined;
  const pending = new Set(state.pending.map(({ task }) => task));
  const canWrite = state.canWrite && !state.reconnecting && !state.signingOut;
  const keyboard = (event: Event | undefined, compact: boolean) => ({
    input: inputKind(event),
    compact,
  });
  const compactNow = () => matchMedia(`(width < ${wideWindowWidth}px)`).matches;
  const cancelHistory = useCallback(() => {
    const active = history.current;
    history.current = null;
    active?.observation?.end("superseded");
    active?.life.abort();
  }, []);

  useLayoutEffect(() => {
    if (selected && !task) {
      focusBack.current = true;
      setSelected(undefined);
      setDeleted(true);
    }
    if (!selected && !quickOpen && focusBack.current) {
      focusBack.current = false;
      const trigger = returnTo.current;
      (trigger?.isConnected && !trigger.matches(":disabled")
        ? trigger
        : addButton.current
      )?.focus();
    }
  }, [selected, task, quickOpen]);

  useLayoutEffect(() => {
    const active = history.current;
    if (active && (state.signingOut || active.task !== historyTask))
      cancelHistory();
    if (state.history && !historyState)
      session.clearHistory(state.history.task);
    if (
      !active ||
      active.task !== historyState?.task ||
      historyState.kind === "loading"
    )
      return;
    history.current = null;
    if (active.observation) {
      surface.current?.getBoundingClientRect();
      const outcome = historyState.kind === "loaded" ? "completed" : "failed";
      active.observation.resultCommitted({
        correct: true,
        render_stage: "layout_complete",
        outcome,
      });
      active.observation.end(outcome);
    }
  }, [
    cancelHistory,
    historyState,
    historyTask,
    session,
    state.history,
    state.signingOut,
    surface,
  ]);
  useLayoutEffect(() => cancelHistory, [cancelHistory]);

  function openHistory(event: Event, id: Task["id"]) {
    if (history.current) return;
    const life = new AbortController();
    const observation = taskInteraction(
      profiler,
      { inventory_id: "I15", subtype: "openHistory" },
      event,
    );
    history.current = { task: id, life, observation };
    void session.openHistory(id, {
      ...observation?.request(life.signal),
      signal: life.signal,
    });
  }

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
    cancelHistory();
    if (selected) {
      session.clearHistory(selected);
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
    returnTo.current = trigger;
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
        <Button
          className="shell-control task-history"
          disabled={!canWrite}
          onClick={(event) => openHistory(event.nativeEvent, historyTask)}
        >
          Open History
        </Button>
      )}
      {historyState?.kind === "loading" && (
        <p role="status">Loading History…</p>
      )}
      {historyState?.kind === "failed" && (
        <p role="alert">Could not load History.</p>
      )}
      {historyState?.kind === "loaded" && (
        <section aria-label="History" className="task-history-result">
          <ul>
            {historyState.entries.map(({ seq, event, outcome }) => (
              <li key={seq}>
                {seq} · {event.kind} · {outcome}
              </li>
            ))}
          </ul>
          {historyState.entries.length === 0 && <p>No History entries.</p>}
        </section>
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
  );
}
