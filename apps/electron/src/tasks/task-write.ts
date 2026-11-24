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
) {
  const [state, setState] = useState<WriteState>({ kind: "idle" });
  const inFlight = useRef<{ interaction?: ShellInteraction } | null>(null);
  const layout = useTaskReceipt<Element>();
  const { receipt } = layout;

  useLayoutEffect(
    () => () => {
      inFlight.current?.interaction?.end("superseded");
      inFlight.current = null;
    },
    [],
  );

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
      inFlight.current ||
      state.kind === "unknown" ||
      state.kind === "stale_scope"
    )
      return false;
    const interaction = taskInteraction(profiler, category, event);
    const intent = session.submitTaskIntent(profile, call, {
      ...interaction?.request(),
      ...(task === undefined ? {} : { task }),
    });
    if (!intent) {
      if (interaction) receipt.current = { interaction, outcome: "failed" };
      setState({ kind: "stale_scope" });
      finished?.({ kind: "stale_scope" });
      return false;
    }
    const write = { interaction };
    inFlight.current = write;
    setState({ kind: "pending" });
    void intent.result.then((outcome) => {
      if (inFlight.current !== write) return;
      inFlight.current = null;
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

  return { state, submit, reset: () => setState({ kind: "idle" }), ...layout };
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
  const inFlight = useRef(
    new Map<Task["id"], { interaction?: ShellInteraction }>(),
  );
  const receipts = useRef<
    Array<{
      interaction: ShellInteraction;
      outcome: "completed" | "failed";
      surface: HTMLElement | null;
    }>
  >([]);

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
    const current = statesRef.current.get(task.id) ?? idleWriteState;
    if (
      inFlight.current.has(task.id) ||
      current.kind === "unknown" ||
      current.kind === "stale_scope"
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
    stateFor: (id: Task["id"]): WriteState => states.get(id) ?? idleWriteState,
  };
}
