import { Button } from "@ui-sdk/react/button";
import { useLayoutEffect, useRef, useState } from "react";
import { type DesktopBridge, wideWindowWidth } from "../../desktop/bridge.ts";
import type { DesktopSession } from "../App.tsx";
import {
  inputKind,
  type ShellInteraction,
  type ShellProfiler,
} from "../shell/interaction.ts";
import { Shell } from "../shell/shell.tsx";
import { AddTask } from "./add-task.tsx";
import type { Task } from "./commands.ts";
import { useTaskReceipt } from "./receipt.ts";
import { TaskEditor } from "./task-editor.tsx";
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
  const [selection, setSelection] = useState<
    { kind: "edit"; id: Task["id"] } | { kind: "add" }
  >();
  const [deleted, setDeleted] = useState(false);
  const addButton = useRef<HTMLButtonElement>(null);
  const history = useRef<{
    life: AbortController;
    observation?: ShellInteraction;
  }>(null);
  const returnTo = useRef<HTMLElement | null>(null);
  const focusBack = useRef(false);
  const { receipt, surface } = useTaskReceipt<HTMLDivElement>();
  const selected = selection?.kind === "edit" ? selection.id : undefined;
  const task = selected && snapshot.tasks.get(selected);
  const pending = new Set(state.pending.map(({ task }) => task));
  const canWrite = state.canWrite && !state.reconnecting && !state.signingOut;
  const keyboard = (event: Event | undefined, compact: boolean) => ({
    input: inputKind(event),
    compact,
  });
  const compactNow = () => matchMedia(`(width < ${wideWindowWidth}px)`).matches;

  useLayoutEffect(() => {
    if (selected && !task) {
      focusBack.current = true;
      setSelection(undefined);
      setDeleted(true);
    }
    if (!selection && focusBack.current) {
      focusBack.current = false;
      const trigger = returnTo.current;
      (trigger?.isConnected && !trigger.matches(":disabled")
        ? trigger
        : addButton.current
      )?.focus();
    }
  }, [selection, selected, task]);

  useLayoutEffect(() => {
    const active = history.current;
    if (!active || !state.history || state.history.kind === "loading") return;
    history.current = null;
    if (active.observation) {
      surface.current?.getBoundingClientRect();
      active.observation.resultCommitted({
        correct: true,
        render_stage: "layout_complete",
        outcome: state.history.kind === "loaded" ? "completed" : "failed",
      });
      active.observation.end(
        state.history.kind === "loaded" ? "completed" : "failed",
      );
    }
  }, [state.history, surface]);

  useLayoutEffect(() => {
    if (!state.signingOut || !history.current) return;
    history.current.observation?.end("superseded");
    history.current.life.abort();
    history.current = null;
  }, [state.signingOut]);

  useLayoutEffect(
    () => () => {
      history.current?.observation?.end("superseded");
      history.current?.life.abort();
    },
    [],
  );

  function openHistory(event: Event, id?: Task["id"]) {
    if (history.current) return;
    const life = new AbortController();
    const observation = taskInteraction(
      profiler,
      { inventory_id: "I15", subtype: "openHistory" },
      event,
    );
    history.current = { life, observation };
    void session.openHistory(id, {
      ...observation?.request(life.signal),
      signal: life.signal,
    });
  }

  function dismiss(event: Event) {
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
    focusBack.current = true;
    setSelection(undefined);
  }

  function open(task: Task, trigger: HTMLElement, event: Event) {
    if (selection) return;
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
    setSelection({ kind: "edit", id: task.id });
  }

  const name = snapshot.catalog.profile.name;
  const connection = (
    <div className={selection ? "task-scope-status" : "access-connection"}>
      {state.reconnecting && <p role="status">Reconnecting…</p>}
      {state.signingOut && <p role="status">Signing out…</p>}
      {state.connectionError && <p role="alert">{state.connectionError}</p>}
      {state.signOutError && <p role="alert">{state.signOutError}</p>}
      {deleted && (
        <p role="status">The selected Task is no longer available.</p>
      )}
      {state.recovery && (
        <>
          <p role="status">{state.recovery.reason}</p>
          {state.recovery.recovery.task && (
            <Button
              disabled={
                state.signingOut || state.reconnecting || !state.canWrite
              }
              onClick={(event) => openHistory(event.nativeEvent)}
            >
              Open History
            </Button>
          )}
        </>
      )}
      {task && !state.recovery && (
        <Button
          className="shell-control"
          disabled={!canWrite}
          onClick={(event) => openHistory(event.nativeEvent, task.id)}
        >
          Open History
        </Button>
      )}
      {state.history?.kind === "loading" && (
        <p role="status">Loading History…</p>
      )}
      {state.history?.kind === "failed" && (
        <p role="alert">Could not load History.</p>
      )}
      {state.history?.kind === "loaded" && (
        <section aria-label="History">
          <ul>
            {state.history.entries.map(({ seq, event, outcome }) => (
              <li key={seq}>
                {seq} · {event.kind} · {outcome}
              </li>
            ))}
          </ul>
          {state.history.entries.length === 0 && <p>No History entries.</p>}
        </section>
      )}
    </div>
  );
  const host = { bridge, session, profiler, canWrite, dismiss };
  const panel = task ? (
    <TaskEditor
      key={task.id}
      task={task}
      pending={pending.has(task.id)}
      {...host}
    />
  ) : selection?.kind === "add" ? (
    <AddTask
      profile={snapshot.profile_id}
      pending={pending.has(undefined)}
      {...host}
    />
  ) : null;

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
        detail={
          panel && (
            <>
              {panel}
              {connection}
            </>
          )
        }
        planning={(view, compact) => ({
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
              <Button
                ref={addButton}
                data-variant="solid"
                disabled={!canWrite || Boolean(selection)}
                onClick={(event) => {
                  const observation = taskInteraction(
                    profiler,
                    { inventory_id: "I11", subtype: "openQuickAdd" },
                    event.nativeEvent,
                  );
                  if (observation)
                    receipt.current = {
                      interaction: observation,
                      outcome: "completed",
                    };
                  returnTo.current = event.currentTarget;
                  setDeleted(false);
                  setSelection({ kind: "add" });
                }}
              >
                Add task
              </Button>
            </>
          ),
          status: !panel && connection,
          list: (
            <TaskList
              snapshot={snapshot}
              session={session}
              bridge={bridge}
              profiler={profiler}
              view={view}
              selected={selected}
              pending={pending}
              open={open}
            />
          ),
        })}
      />
    </div>
  );
}
