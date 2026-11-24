import type { IntentOutcome, ProfileSnapshot } from "@todo/client-core";
import type { InteractionCategory } from "@todo/profiler";
import { useLayoutEffect, useRef, useState } from "react";
import { wideWindowWidth } from "../../desktop/bridge.ts";
import type { DesktopSession } from "../App.tsx";
import {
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
