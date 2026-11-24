import { ClientFailure } from "@todo/client-core";
import type { InteractionCategory } from "@todo/profiler";
import { type RefObject, useEffect, useLayoutEffect, useRef } from "react";
import { wideWindowWidth } from "../../desktop/bridge.ts";
import {
  commitLayout,
  inputKind,
  type ShellInteraction,
  type ShellProfiler,
} from "../shell/interaction.ts";
import { sessionError } from "./connection.ts";
import type { View } from "./session-types.ts";

export const recoveryInteraction = {
  retryLoad: { inventory_id: "I30", subtype: "retryLoad" },
  serverMismatch: { inventory_id: "I30", subtype: "serverMismatch" },
  offlineView: { inventory_id: "I30", subtype: "offlineView" },
  disabledWriteIntent: {
    inventory_id: "I30",
    subtype: "disabledWriteIntent",
  },
} as const satisfies Record<string, InteractionCategory>;

export function isServerMismatch(error: unknown): boolean {
  return (
    error instanceof ClientFailure && error.code === "incompatible_contract"
  );
}

export function mismatchFlag(error: unknown): { readonly mismatch?: true } {
  return isServerMismatch(error) ? { mismatch: true } : {};
}

export function unavailableView(error: unknown, canSignOut: boolean): View {
  return {
    kind: "unavailable",
    error: sessionError(error),
    canSignOut,
    ...mismatchFlag(error),
  };
}

export function choosingErrorView(
  profiles: Extract<View, { kind: "choosing" }>["profiles"],
  error: unknown,
): View {
  return {
    kind: "choosing",
    profiles,
    error: sessionError(error),
    ...mismatchFlag(error),
  };
}

export function canRetryLoad(view: View): boolean {
  return (
    view.kind === "choosing" &&
    Boolean(view.error) &&
    !view.loading &&
    !view.signingOut
  );
}

export function useRecoveryEdgeInteraction(
  profiler: ShellProfiler | undefined,
  active: boolean,
  category: InteractionCategory,
  surfaceRef: RefObject<HTMLElement | null>,
) {
  const previous = useRef(false);
  const pending = useRef<ShellInteraction>(undefined);

  useLayoutEffect(() => {
    if (active && !previous.current) {
      pending.current?.end("superseded");
      const mode =
        typeof matchMedia === "function" &&
        matchMedia(`(width < ${wideWindowWidth}px)`).matches
          ? "compact"
          : "full";
      const interaction = profiler?.startInteraction(category, {
        mode,
        input_kind: "unknown",
      });
      if (interaction) {
        if (surfaceRef.current) {
          surfaceRef.current.getBoundingClientRect();
          commitLayout(interaction, "completed");
        } else {
          pending.current = interaction;
        }
      }
    } else if (active && pending.current && surfaceRef.current) {
      const current = pending.current;
      pending.current = undefined;
      surfaceRef.current.getBoundingClientRect();
      commitLayout(current, "completed");
    } else if (!active && pending.current) {
      pending.current.end("superseded");
      pending.current = undefined;
    }
    previous.current = active;
  });

  useEffect(
    () => () => {
      pending.current?.end("superseded");
      pending.current = undefined;
    },
    [],
  );
}

export function recordDisabledWriteIntent(
  profiler: ShellProfiler | undefined,
  event: Event | undefined,
  surface: HTMLElement | null,
) {
  if (!profiler) return;
  const mode =
    typeof matchMedia === "function" &&
    matchMedia(`(width < ${wideWindowWidth}px)`).matches
      ? "compact"
      : "full";
  const interaction = profiler.startInteraction(
    recoveryInteraction.disabledWriteIntent,
    { mode, input_kind: inputKind(event) },
  );
  surface?.getBoundingClientRect();
  commitLayout(interaction, "completed");
}
