import type { ProfileSnapshot } from "@todo/client-core";
import type { DesktopSession } from "../App.tsx";
import type { ShellInteraction } from "../shell/interaction.ts";
import type { Task } from "../tasks/commands.ts";
import {
  type PendingGraphReceipt,
  supersedeGraphReceipts,
} from "./graph-interactions.ts";
import type { GraphLoadState } from "./graph-stage-state.ts";

type Id = Task["id"];

export type FetchHandle = {
  readonly id: number;
  readonly life: AbortController;
  readonly observation?: ShellInteraction;
};

export type GraphStageRefs = {
  readonly mounted: { current: boolean };
  readonly fetchRef: { current: FetchHandle | null };
  readonly fetchId: { current: number };
  readonly pendingReceipts: { current: PendingGraphReceipt[] };
  readonly latestSnapshot: { current: ProfileSnapshot };
  readonly latestOnline: { current: boolean };
};

function cancelPendingFetch(refs: GraphStageRefs): void {
  if (!refs.fetchRef.current) return;
  refs.fetchRef.current.life.abort();
  refs.fetchRef.current.observation?.end("superseded");
  refs.fetchRef.current = null;
}

/**
 * Initiates a fenced `tasks.graph` HTTP read for `targetRoot`, aborting any
 * prior in-flight read and routing the resolved state plus `I23` receipt.
 */
export function loadGraphReport({
  session,
  refs,
  targetRoot,
  observation,
  setLoad,
  queueReceipt,
}: {
  readonly session?: Pick<DesktopSession, "readTaskGraph">;
  readonly refs: GraphStageRefs;
  readonly targetRoot: Id;
  readonly observation?: ShellInteraction;
  readonly setLoad: (next: GraphLoadState) => void;
  readonly queueReceipt: (
    interaction: ShellInteraction | undefined,
    outcome?: "completed" | "failed",
    bump?: boolean,
  ) => void;
}): Promise<void> {
  cancelPendingFetch(refs);
  const snap = refs.latestSnapshot.current;
  if (!refs.latestOnline.current || !session) {
    setLoad({ kind: "idle", root: targetRoot });
    queueReceipt(observation, "completed", true);
    return Promise.resolve();
  }

  refs.fetchId.current += 1;
  const id = refs.fetchId.current;
  const life = new AbortController();
  const tasksRef = snap.tasks;
  const dependenciesRef = snap.dependencies;
  refs.fetchRef.current = {
    id,
    life,
    ...(observation ? { observation } : {}),
  };
  setLoad({ kind: "loading", root: targetRoot });

  return session
    .readTaskGraph(snap.profile_id, targetRoot, {
      ...observation?.request(life.signal),
      signal: life.signal,
    })
    .then((result) => {
      if (!refs.mounted.current || refs.fetchId.current !== id) {
        observation?.end("superseded");
        return;
      }
      refs.fetchRef.current = null;
      if (result.kind === "aborted" || result.kind === "stale_scope") {
        observation?.end("superseded");
        setLoad({ kind: "idle", root: targetRoot });
        return;
      }
      if (result.kind === "ok") {
        setLoad({
          kind: "ready",
          root: targetRoot,
          report: result.report,
          tasksRef,
          dependenciesRef,
        });
        queueReceipt(observation, "completed", true);
        return;
      }
      if (result.kind === "not_found") {
        setLoad({
          kind: "not_found",
          root: targetRoot,
          message: result.message,
        });
        queueReceipt(observation, "failed", true);
        return;
      }
      setLoad({
        kind: "error",
        root: targetRoot,
        message: result.message,
      });
      queueReceipt(observation, "failed", true);
    });
}

/** Aborts in-flight HTTP graph reads and supersedes pending `I23` receipts on stage unmount. */
export function cleanupGraphStage(refs: GraphStageRefs): void {
  refs.mounted.current = false;
  refs.fetchId.current += 1;
  cancelPendingFetch(refs);
  supersedeGraphReceipts(refs.pendingReceipts.current);
}
