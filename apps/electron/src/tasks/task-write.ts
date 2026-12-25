import type { IntentOutcome, ProfileSnapshot } from "@todo/client-core";
import type { InteractionCategory } from "@todo/profiler";
import { type RefObject, useLayoutEffect, useRef, useState } from "react";
import { wideWindowWidth } from "../../desktop/bridge.ts";
import type { DesktopSession } from "../App.tsx";
import {
  commitLayout,
  inputKind,
  type ShellInteraction,
  type ShellProfiler,
} from "../shell/interaction.ts";
import type { Task, TaskCall } from "./commands.ts";
import { useTaskReceipt } from "./receipt.ts";

export type Settled = Extract<IntentOutcome, { kind: "settled" }>;
/** How a write counts in the profiler: a write that changed nothing (an edge already there) still completed. */
export const receiptOutcome = (outcome: IntentOutcome) =>
  outcome.kind === "settled" || outcome.kind === "unchanged"
    ? ("completed" as const)
    : ("failed" as const);

export type WriteState = { kind: "idle" } | { kind: "pending" } | IntentOutcome;
export const idleWriteState: WriteState = { kind: "idle" };

/** Whether nobody knows if the write arrived. Sending it again could do it twice, so nothing else is sent meanwhile. */
export const isUncertain = ({ kind }: WriteState) =>
  kind === "unknown" || kind === "stale_scope";

/**
 * The state of a write to a Task that is at Version `now`. A lost answer stops mattering when a higher Version than the
 * one that was sent arrives: what the Task holds now is what the server has.
 */
export const settledByVersion = (
  state: WriteState,
  sent: number | undefined,
  now: number | undefined,
) =>
  isUncertain(state) && sent !== undefined && now !== undefined && now > sent
    ? idleWriteState
    : state;

export type RowWriteSubmit = (
  task: Task,
  call: TaskCall,
  category: InteractionCategory,
  event: Event,
  surface: HTMLLIElement | null,
) => boolean;

export function taskInteraction(
  profiler: ShellProfiler | undefined,
  category: InteractionCategory,
  event: Event | undefined,
) {
  return profiler?.startInteraction(category, {
    input_kind: inputKind(event),
    mode: matchMedia(`(width < ${wideWindowWidth}px)`).matches
      ? "compact"
      : "full",
  });
}

export function useTaskWrite<Element extends HTMLElement = HTMLElement>(
  session: Pick<DesktopSession, "submitTaskIntent">,
  profile: ProfileSnapshot["profile_id"],
  profiler: ShellProfiler | undefined,
  {
    version,
    initial = idleWriteState,
    onOutcome,
  }: {
    /** The Version of the Task as it is now, for a surface that edits one Task. */
    readonly version?: number;
    readonly initial?: WriteState;
    /** Told every outcome, also after the surface is gone. */
    readonly onOutcome?: (outcome: IntentOutcome) => void;
  } = {},
) {
  const [drawn, setDrawn] = useState<WriteState>(initial);
  // Read by a second press before React draws the first one's result.
  const latest = useRef<WriteState>(initial);
  const sentVersion = useRef<number | undefined>(undefined);
  const state = settledByVersion(drawn, sentVersion.current, version);
  // An answer to an older write than this one changes nothing any more.
  const newest = useRef<{
    interaction: ShellInteraction | undefined;
    waiting: boolean;
    abort: () => void;
  }>(undefined);
  const drawing = useRef(true);
  const layout = useTaskReceipt<Element>();
  const { receipt } = layout;

  useLayoutEffect(() => {
    drawing.current = true;
    return () => {
      drawing.current = false;
      if (newest.current?.waiting)
        newest.current.interaction?.end("superseded");
    };
  }, []);

  function setState(next: WriteState) {
    latest.current = next;
    setDrawn(next);
  }

  function submit(
    call: TaskCall,
    task: Task["id"] | undefined,
    category: InteractionCategory,
    event: Event | undefined,
    complete?: (outcome: Settled) => void,
    // Told every outcome, settled or not (the Dependency dialog answers each in its own rows, not in the editor's alerts).
    finished?: (outcome: IntentOutcome) => void,
  ): boolean {
    if (
      newest.current?.waiting ||
      isUncertain(
        settledByVersion(latest.current, sentVersion.current, version),
      )
    )
      return false;
    const interaction = taskInteraction(profiler, category, event);
    const leaving = new AbortController();
    const intent = session.submitTaskIntent(profile, call, {
      ...(interaction?.request(leaving.signal) ?? { signal: leaving.signal }),
      ...(task === undefined ? {} : { task }),
    });
    if (!intent) {
      if (interaction) receipt.current = { interaction, outcome: "failed" };
      setState({ kind: "stale_scope" });
      finished?.({ kind: "stale_scope" });
      return false;
    }
    const write = {
      interaction,
      waiting: true,
      abort: () => leaving.abort(),
    };
    newest.current = write;
    sentVersion.current = version;
    setState({ kind: "pending" });
    void intent.result.then((outcome) => {
      if (newest.current !== write) return;
      newest.current = undefined;
      onOutcome?.(outcome);
      if (!drawing.current) return;
      if (interaction)
        receipt.current = {
          interaction,
          outcome: receiptOutcome(outcome),
        };
      if (outcome.kind === "settled") complete?.(outcome);
      finished?.(outcome);
      setState(outcome);
    });
    return true;
  }

  return {
    state,
    submit,
    reset() {
      if (!newest.current?.waiting) newest.current = undefined;
      setState(idleWriteState);
    },
    /**
     * Gives up waiting for the answer. The write may have arrived, so the state says that nobody knows, until its answer
     * does come or somebody goes on without it.
     */
    stopWaiting() {
      if (!newest.current?.waiting) return;
      newest.current.waiting = false;
      newest.current.abort();
      setState({ kind: "stale_scope" });
      onOutcome?.({ kind: "stale_scope" });
    },
    ...layout,
  };
}

export function useTaskListWrites(
  session: DesktopSession,
  profiler: ShellProfiler | undefined,
  fallbackSurface: RefObject<HTMLElement | null>,
) {
  const [states, setStates] = useState<ReadonlyMap<Task["id"], WriteState>>(
    () => new Map(),
  );
  const statesRef = useRef<Map<Task["id"], WriteState>>(new Map());
  const sentVersions = useRef(new Map<Task["id"], number>());
  const inFlight = useRef(
    new Map<Task["id"], { interaction: ShellInteraction | undefined }>(),
  );
  const receipts = useRef<
    Array<{
      interaction: ShellInteraction;
      outcome: "completed" | "failed";
      surface: HTMLElement | null;
    }>
  >([]);

  const stateIn = (
    from: ReadonlyMap<Task["id"], WriteState>,
    id: Task["id"],
    version: number | undefined,
  ) =>
    settledByVersion(
      from.get(id) ?? idleWriteState,
      sentVersions.current.get(id),
      version,
    );

  function setRowState(id: Task["id"], next: WriteState) {
    const map = new Map(statesRef.current);
    map.set(id, next);
    statesRef.current = map;
    setStates(map);
  }

  useLayoutEffect(() => {
    const ready = receipts.current.splice(0);
    for (const item of ready) {
      const target = item.surface?.isConnected
        ? item.surface
        : fallbackSurface.current;
      if (!target?.isConnected) continue;
      target.getBoundingClientRect();
      commitLayout(item.interaction, item.outcome);
    }
  });

  useLayoutEffect(
    () => () => {
      for (const write of inFlight.current.values()) {
        write.interaction?.end("superseded");
      }
      inFlight.current.clear();
    },
    [],
  );

  function submit(
    task: Task,
    call: TaskCall,
    category: InteractionCategory,
    event: Event,
    surface: HTMLLIElement | null,
  ): boolean {
    if (
      inFlight.current.has(task.id) ||
      isUncertain(stateIn(statesRef.current, task.id, task.version))
    )
      return false;
    const interaction = taskInteraction(profiler, category, event);
    const intent = session.submitTaskIntent(task.profile_id, call, {
      ...interaction?.request(),
      task: task.id,
    });
    if (!intent) {
      if (interaction)
        receipts.current.push({ interaction, outcome: "failed", surface });
      setRowState(task.id, { kind: "stale_scope" });
      return false;
    }
    const write = { interaction };
    inFlight.current.set(task.id, write);
    sentVersions.current.set(task.id, task.version);
    setRowState(task.id, { kind: "pending" });
    void intent.result.then((outcome) => {
      if (inFlight.current.get(task.id) !== write) return;
      inFlight.current.delete(task.id);
      if (interaction)
        receipts.current.push({
          interaction,
          outcome: receiptOutcome(outcome),
          surface,
        });
      setRowState(task.id, outcome);
    });
    return true;
  }

  return {
    submit,
    /** `version` is the Version of the Task as it is drawn now. */
    stateFor: (id: Task["id"], version?: number) =>
      stateIn(states, id, version),
  };
}
