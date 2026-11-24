import type { ProfileSnapshot } from "@todo/client-core";
import type { OpLogEntry } from "@todo/contract";
import { useEffect, useRef, useState } from "react";
import type { DesktopSession } from "../App.tsx";
import { commitLayout, type ShellProfiler } from "../shell/interaction.ts";
import { revertTask, type Task } from "./commands.ts";
import {
  formatRevertRefusal,
  type RevertFailureView,
} from "./history-revert-state.ts";
import { revertInteraction } from "./lifecycle-interactions.ts";
import { taskInteraction } from "./task-write.ts";

export function latestHistoryVersion(
  entries: readonly OpLogEntry[] | undefined,
): Task["version"] | undefined {
  if (!entries) return undefined;
  for (let i = entries.length - 1; i >= 0; i -= 1) {
    const entry = entries[i];
    if (entry?.outcome === "committed" && entry.to_version !== null) {
      return entry.to_version as Task["version"];
    }
  }
  return undefined;
}

export function resolveHistoryRevertVersion(
  snapshot: ProfileSnapshot,
  task: Task["id"] | undefined,
  history:
    | { readonly kind: string; readonly entries?: readonly OpLogEntry[] }
    | undefined,
  tab:
    | { readonly kind: string; readonly entries?: readonly OpLogEntry[] }
    | undefined,
): Task["version"] | undefined {
  const entries =
    history?.kind === "loaded"
      ? history.entries
      : tab?.kind === "loaded"
        ? tab.entries
        : undefined;
  return (
    (task ? snapshot.tasks.get(task)?.version : undefined) ??
    latestHistoryVersion(entries)
  );
}

export type HistoryRevertRefusalState = RevertFailureView & {
  readonly seq: number;
};

export type HistoryRevertControl = {
  readonly canWrite: boolean;
  readonly hasVersion: boolean;
  readonly busySeq?: number;
  readonly refusal?: HistoryRevertRefusalState;
  readonly onRevert: (entry: OpLogEntry, event: Event) => void;
  readonly onReload: () => void;
  readonly onDismissRefusal: () => void;
};

export function useHistoryRevert({
  session,
  snapshot,
  task,
  drawnVersion,
  canWrite,
  profiler,
}: {
  readonly session: DesktopSession;
  readonly snapshot: ProfileSnapshot;
  readonly task: Task["id"] | undefined;
  readonly drawnVersion: Task["version"] | undefined;
  readonly canWrite: boolean;
  readonly profiler?: ShellProfiler;
}): HistoryRevertControl | undefined {
  const [busySeq, setBusySeq] = useState<number>();
  const [refusal, setRefusal] = useState<HistoryRevertRefusalState>();
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (task === undefined) {
      setBusySeq(undefined);
      setRefusal(undefined);
      return;
    }
    setBusySeq(undefined);
    setRefusal(undefined);
  }, [task]);

  if (!task) return undefined;

  async function runRevert(entry: OpLogEntry, event: Event) {
    if (
      !task ||
      drawnVersion === undefined ||
      !canWrite ||
      busySeq !== undefined
    ) {
      return;
    }
    setBusySeq(entry.seq);
    setRefusal(undefined);
    const interaction = taskInteraction(
      profiler,
      revertInteraction.revert,
      event,
    );
    const submit = snapshot.tasks.has(task)
      ? session.submitTaskIntent
      : session.submitProfileIntent;
    const intent = submit(
      snapshot.profile_id,
      revertTask(task, drawnVersion, entry.seq),
      { task, ...interaction?.request() },
    );
    if (!intent) {
      setBusySeq(undefined);
      commitLayout(interaction, "failed");
      const refusalView = formatRevertRefusal({ kind: "stale_scope" }, [
        ...snapshot.tasks.values(),
      ]);
      setRefusal({ ...refusalView, seq: entry.seq });
      commitLayout(
        taskInteraction(profiler, revertInteraction.revertRefusal, event),
        "failed",
      );
      return;
    }

    const outcome = await intent.result;
    if (!mountedRef.current) return;
    setBusySeq(undefined);
    if (outcome.kind === "settled") {
      commitLayout(interaction, "completed");
      void session.openHistory(task);
      return;
    }
    commitLayout(interaction, "failed");
    if (outcome.kind === "unchanged") return;
    const view = formatRevertRefusal(outcome, [...snapshot.tasks.values()]);
    setRefusal({ ...view, seq: entry.seq });
    commitLayout(
      taskInteraction(profiler, revertInteraction.revertRefusal, event),
      "failed",
    );
  }

  return {
    canWrite,
    hasVersion: drawnVersion !== undefined,
    ...(busySeq === undefined ? {} : { busySeq }),
    ...(refusal === undefined ? {} : { refusal }),
    onRevert: (entry, event) => {
      void runRevert(entry, event);
    },
    onReload: () => {
      setRefusal(undefined);
      void session.openHistory(task);
    },
    onDismissRefusal: () => setRefusal(undefined),
  };
}
