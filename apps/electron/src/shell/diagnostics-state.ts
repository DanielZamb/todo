import type { RequestOptions } from "@todo/client-core";
import type { DiagnosticsSnapshot } from "@todo/profiler";
import type { DiagnosticsReadResult } from "../session/session-diagnostics.ts";
import type { DiagnosticsPaneId } from "./diagnostics-format.ts";
import {
  finishDiagnosticsInteraction,
  startDiagnosticsInteraction,
} from "./diagnostics-interactions.ts";
import type { ShellInteraction, ShellProfiler } from "./interaction.ts";

export type DiagnosticsStatus =
  | { readonly kind: "idle" }
  | { readonly kind: "loading" }
  | {
      readonly kind: "ready";
      readonly snapshot: DiagnosticsSnapshot;
      readonly refreshing: boolean;
      readonly error?: string;
    }
  | { readonly kind: "forbidden"; readonly message: string }
  | { readonly kind: "error"; readonly message: string }
  | {
      readonly kind: "offline";
      readonly message: string;
      readonly snapshot?: DiagnosticsSnapshot;
    };

export type DiagnosticsViewState = {
  readonly open: boolean;
  readonly pane: DiagnosticsPaneId;
  readonly selectedRow: string | null;
  readonly paused: boolean;
  readonly following: boolean;
  readonly detail: boolean;
  readonly status: DiagnosticsStatus;
  readonly blockedReason?: string;
};

type TimerHandle = ReturnType<typeof setTimeout>;

export type DiagnosticsControllerDeps = {
  readonly readDiagnostics: (
    detail?: boolean,
    options?: RequestOptions,
  ) => Promise<DiagnosticsReadResult>;
  readonly profiler?: ShellProfiler;
  readonly setTimer?: (callback: () => void, ms: number) => TimerHandle;
  readonly clearTimer?: (handle: TimerHandle) => void;
};

function snapshotFrom(status: DiagnosticsStatus) {
  if (status.kind === "ready") return status.snapshot;
  if (status.kind === "offline") return status.snapshot;
  return undefined;
}

export function createDiagnosticsController({
  readDiagnostics,
  profiler,
  setTimer = (callback, ms) => globalThis.setTimeout(callback, ms),
  clearTimer = (handle) => globalThis.clearTimeout(handle),
}: DiagnosticsControllerDeps) {
  let state: DiagnosticsViewState = {
    open: false,
    pane: "overview",
    selectedRow: null,
    paused: false,
    following: true,
    detail: false,
    status: { kind: "idle" },
  };

  const listeners = new Set<() => void>();
  let pollTimer: TimerHandle | undefined;
  let inFlight: AbortController | undefined;
  let requestSeq = 0;

  function emit() {
    for (const listener of listeners) listener();
  }

  function update(next: DiagnosticsViewState) {
    state = next;
    emit();
  }

  function clearScheduledPoll() {
    if (pollTimer === undefined) return;
    clearTimer(pollTimer);
    pollTimer = undefined;
  }

  function cancelInFlight() {
    const current = inFlight;
    inFlight = undefined;
    current?.abort();
  }

  function scheduleNextPoll(delayMs: number) {
    clearScheduledPoll();
    if (!state.open || state.paused || state.blockedReason !== undefined)
      return;
    pollTimer = setTimer(() => {
      pollTimer = undefined;
      void runFetch(false);
    }, delayMs);
  }

  async function runFetch(
    manual: boolean,
    pendingInteraction?: ShellInteraction,
  ) {
    clearScheduledPoll();
    cancelInFlight();

    if (state.blockedReason !== undefined) {
      const preserved = snapshotFrom(state.status);
      update({
        ...state,
        status: {
          kind: "offline",
          message: state.blockedReason,
          ...(preserved ? { snapshot: preserved } : {}),
        },
      });
      finishDiagnosticsInteraction(pendingInteraction, "completed");
      return;
    }

    const seq = ++requestSeq;
    const controller = new AbortController();
    inFlight = controller;
    const prevSnapshot = snapshotFrom(state.status);
    update({
      ...state,
      status: prevSnapshot
        ? { kind: "ready", snapshot: prevSnapshot, refreshing: true }
        : { kind: "loading" },
    });

    let result: DiagnosticsReadResult;
    try {
      result = await readDiagnostics(state.detail, {
        ...pendingInteraction?.request(controller.signal),
        signal: controller.signal,
      });
    } catch {
      result = {
        kind: "error",
        message: "Diagnostics request failed unexpectedly.",
      };
    }

    if (seq !== requestSeq || controller.signal.aborted || !state.open) {
      finishDiagnosticsInteraction(pendingInteraction, "superseded");
      return;
    }
    inFlight = undefined;

    if (state.blockedReason !== undefined) {
      const preserved = snapshotFrom(state.status);
      update({
        ...state,
        status: {
          kind: "offline",
          message: state.blockedReason,
          ...(preserved ? { snapshot: preserved } : {}),
        },
      });
      finishDiagnosticsInteraction(pendingInteraction, "completed");
      return;
    }

    switch (result.kind) {
      case "ok": {
        update({
          ...state,
          selectedRow: !manual && state.following ? null : state.selectedRow,
          status: {
            kind: "ready",
            snapshot: result.snapshot,
            refreshing: false,
          },
        });
        finishDiagnosticsInteraction(pendingInteraction, "completed");
        scheduleNextPoll(result.snapshot.poll_interval_ms);
        return;
      }
      case "forbidden": {
        clearScheduledPoll();
        update({
          ...state,
          status: { kind: "forbidden", message: result.message },
        });
        finishDiagnosticsInteraction(pendingInteraction, "failed");
        return;
      }
      case "unauthorized": {
        clearScheduledPoll();
        update({
          ...state,
          status: { kind: "error", message: result.message },
        });
        finishDiagnosticsInteraction(pendingInteraction, "failed");
        return;
      }
      case "unavailable": {
        clearScheduledPoll();
        const preserved = snapshotFrom(state.status);
        update({
          ...state,
          status: {
            kind: "offline",
            message: result.message,
            ...(preserved ? { snapshot: preserved } : {}),
          },
        });
        finishDiagnosticsInteraction(pendingInteraction, "failed");
        return;
      }
      case "error": {
        clearScheduledPoll();
        const preserved = snapshotFrom(state.status);
        update({
          ...state,
          status: preserved
            ? {
                kind: "ready",
                snapshot: preserved,
                refreshing: false,
                error: result.message,
              }
            : { kind: "error", message: result.message },
        });
        finishDiagnosticsInteraction(pendingInteraction, "failed");
        return;
      }
      case "stale": {
        const preserved = snapshotFrom(state.status);
        if (
          state.status.kind === "loading" ||
          (preserved &&
            state.status.kind === "ready" &&
            state.status.refreshing)
        ) {
          update({
            ...state,
            status: preserved
              ? { kind: "ready", snapshot: preserved, refreshing: false }
              : { kind: "idle" },
          });
        }
        finishDiagnosticsInteraction(pendingInteraction, "superseded");
        return;
      }
    }
  }

  return {
    getState: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    open(event?: Event) {
      if (state.open) return;
      const interaction = startDiagnosticsInteraction(profiler, "open", event);
      update({ ...state, open: true });
      if (state.blockedReason !== undefined) {
        const preserved = snapshotFrom(state.status);
        update({
          ...state,
          open: true,
          status: {
            kind: "offline",
            message: state.blockedReason,
            ...(preserved ? { snapshot: preserved } : {}),
          },
        });
        finishDiagnosticsInteraction(interaction, "completed");
        return;
      }
      void runFetch(true, interaction);
    },
    close(event?: Event) {
      if (!state.open) return;
      const interaction = startDiagnosticsInteraction(profiler, "close", event);
      clearScheduledPoll();
      cancelInFlight();
      requestSeq++;
      const preserved = snapshotFrom(state.status);
      update({
        ...state,
        open: false,
        status: preserved
          ? { kind: "ready", snapshot: preserved, refreshing: false }
          : { kind: "idle" },
      });
      finishDiagnosticsInteraction(interaction, "completed");
    },
    selectPane(pane: DiagnosticsPaneId, event?: Event) {
      if (state.pane === pane) return;
      const interaction = startDiagnosticsInteraction(profiler, "pane", event);
      update({ ...state, pane, selectedRow: null });
      finishDiagnosticsInteraction(interaction, "completed");
    },
    toggleRow(rowId: string, event?: Event) {
      const interaction = startDiagnosticsInteraction(profiler, "row", event);
      update({
        ...state,
        selectedRow: state.selectedRow === rowId ? null : rowId,
      });
      finishDiagnosticsInteraction(interaction, "completed");
    },
    pause(event?: Event) {
      if (state.paused) return;
      const interaction = startDiagnosticsInteraction(profiler, "pause", event);
      clearScheduledPoll();
      cancelInFlight();
      requestSeq++;
      const preserved = snapshotFrom(state.status);
      update({
        ...state,
        paused: true,
        status:
          state.status.kind === "loading" ||
          (state.status.kind === "ready" && state.status.refreshing)
            ? preserved
              ? { kind: "ready", snapshot: preserved, refreshing: false }
              : { kind: "idle" }
            : state.status,
      });
      finishDiagnosticsInteraction(interaction, "completed");
    },
    resume(event?: Event) {
      if (!state.paused) return;
      const interaction = startDiagnosticsInteraction(
        profiler,
        "resume",
        event,
      );
      update({ ...state, paused: false });
      if (state.open && state.blockedReason === undefined) {
        void runFetch(true, interaction);
        return;
      }
      finishDiagnosticsInteraction(interaction, "completed");
    },
    setFollow(next: boolean, event?: Event) {
      const interaction = startDiagnosticsInteraction(
        profiler,
        "follow",
        event,
      );
      update({
        ...state,
        following: next,
        selectedRow: next ? null : state.selectedRow,
      });
      finishDiagnosticsInteraction(interaction, "completed");
    },
    setDetail(next: boolean) {
      if (state.detail === next) return;
      update({ ...state, detail: next });
      if (
        state.open &&
        state.blockedReason === undefined &&
        state.status.kind !== "forbidden"
      ) {
        void runFetch(true);
      }
    },
    refresh() {
      if (!state.open || state.blockedReason !== undefined) return;
      void runFetch(true);
    },
    setBlocked(blockedReason: string | undefined) {
      if (state.blockedReason === blockedReason) return;
      const preserved = snapshotFrom(state.status);
      if (blockedReason !== undefined) {
        clearScheduledPoll();
        cancelInFlight();
        requestSeq++;
        update({
          ...state,
          blockedReason,
          status:
            state.open ||
            preserved !== undefined ||
            state.status.kind === "loading"
              ? {
                  kind: "offline",
                  message: blockedReason,
                  ...(preserved ? { snapshot: preserved } : {}),
                }
              : state.status,
        });
        return;
      }
      update({
        ...state,
        blockedReason: undefined,
        status: preserved
          ? { kind: "ready", snapshot: preserved, refreshing: false }
          : { kind: "idle" },
      });
      if (state.open && !state.paused) {
        void runFetch(true);
      }
    },
    dispose() {
      clearScheduledPoll();
      cancelInFlight();
      requestSeq++;
      listeners.clear();
    },
  };
}

export type DiagnosticsController = ReturnType<
  typeof createDiagnosticsController
>;
