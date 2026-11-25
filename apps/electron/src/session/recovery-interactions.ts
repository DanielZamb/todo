import {
  ClientFailure,
  type ProfileSnapshot,
  type ProfileSync,
} from "@todo/client-core";
import type { InteractionCategory } from "@todo/profiler";
import { type RefObject, useEffect, useLayoutEffect, useRef } from "react";
import { wideWindowWidth } from "../../desktop/bridge.ts";
import {
  commitLayout,
  inputKind,
  type ShellInteraction,
  type ShellProfiler,
} from "../shell/interaction.ts";
import { rejectedCredential, sessionError } from "./connection.ts";
import {
  canSettleHistory,
  type History,
  type HistoryStatus,
  type HistoryTask,
  type Profile,
  type ProfileId,
  type RetainedRecovery,
  type View,
  visibleRecovery,
} from "./session-types.ts";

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

/** Builds the view update after a live profile sync promise rejects cleanly. */
export function syncFailureView(
  view: View,
  profiles: Extract<View, { kind: "choosing" }>["profiles"],
  error: unknown,
): View {
  return view.kind === "profile"
    ? {
        ...view,
        reconnecting: false,
        canWrite: false,
        connectionError: sessionError(error),
        ...mismatchFlag(error),
      }
    : choosingErrorView(profiles, error);
}

/** Updates retained recovery and returns an updated view if visible recovery changed. */
export function resolveUnknownRecoveryUpdate(
  view: View,
  recovery: RetainedRecovery,
  databaseIdentity: string | undefined,
): View | undefined {
  if (view.kind !== "profile" || view.reconnecting) return undefined;
  const unknown = visibleRecovery(view.snapshot, recovery, databaseIdentity);
  return unknown ? { ...view, recovery: unknown } : undefined;
}

/** Strips write capability and history cleanly while starting a sign-out request. */
export function signingOutView(before: View): View {
  if (before.kind !== "profile") return before;
  const next = {
    ...before,
    canWrite: false,
    pending: [] as View extends { kind: "profile" } ? never : never,
    reconnecting: false,
  };
  delete next.history;
  return next;
}

/** Computes carried recovery, history, error, and layout outcome for a live profile snapshot. */
export function carryProfileState(
  view: View,
  snapshot: ProfileSnapshot,
  recovery: RetainedRecovery | undefined,
  databaseIdentity: string | undefined,
  conn: string,
) {
  const previous =
    view.kind === "profile" && view.snapshot.profile_id === snapshot.profile_id
      ? view
      : undefined;
  const unknown = visibleRecovery(snapshot, recovery, databaseIdentity);
  return {
    changedProfile: previous === undefined,
    outcome:
      conn === "connected" && !previous?.reconnecting
        ? ("completed" as const)
        : undefined,
    fields: {
      ...(unknown && { recovery: unknown }),
      ...(previous?.history && { history: previous.history }),
      ...(previous?.signOutError && { signOutError: previous.signOutError }),
      ...(conn !== "connected" && previous?.connectionError
        ? { connectionError: previous.connectionError }
        : {}),
    },
  };
}

/** Reads any saved credential on initial restore and clears suppressed observation on signedOut. */
export async function readInitialStoredSession(
  readCredential: () => Promise<string | null>,
  signal: AbortSignal,
): Promise<{ readonly value: string; readonly stored: true } | null> {
  const saved = await readCredential();
  signal.throwIfAborted();
  return saved === null ? null : { value: saved, stored: true };
}

/** Builds the signed-out failure view when removing a stored credential fails. */
export function clearLocalFailureView(): View {
  return {
    kind: "signedOut",
    error: "Could not remove the saved credential. Retry sign-out.",
    clearRequired: true,
  };
}

/** Returns true when an external sign-out notice finds no active session state. */
export function isExternalSignOutNoop(
  view: View,
  hasActiveState: boolean,
): boolean {
  return view.kind === "signedOut" && !hasActiveState;
}

/** Subscribes a ProfileSync instance and forwards terminal rejections or failures while active. */
export function attachSyncLifecycle(
  sync: ProfileSync,
  update: () => void,
  isActive: () => boolean,
  onRejected: () => Promise<void>,
  onFailure: (error: unknown) => void,
): () => void {
  const offStore = sync.subscribe(update);
  const offConn = sync.subscribeConnection?.(update);
  if (sync.getSnapshot()) update();
  void sync.done.catch(async (error: unknown) => {
    if (!isActive()) return;
    if (rejectedCredential(error)) await onRejected();
    else onFailure(error);
  });
  return () => {
    offStore();
    offConn?.();
  };
}

/** Returns the active selection ID if connected with a session and matching profile entry. */
export function findRestorableProfile(
  connected: boolean,
  selection: ProfileId | undefined,
  profiles: readonly Profile[],
): ProfileId | undefined {
  return connected && selection
    ? profiles.find((profile) => profile.id === selection)?.id
    : undefined;
}

/** Commits a settled history lookup result into view if the request is still current. */
export function commitHistoryResult(
  scope: { commit(fn: () => void): void },
  getView: () => View,
  publish: (next: View) => void,
  request: History,
  aborted: boolean | undefined,
  task: HistoryTask,
  result: HistoryStatus,
) {
  scope.commit(() => {
    const view = getView();
    if (canSettleHistory(view, request, aborted)) {
      publish({ ...view, history: { task, ...result } });
    }
  });
}
