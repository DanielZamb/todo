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
  readonly takeObservation: () => ShellInteraction | undefined;
};

export type PrefetchedGraphFetch = {
  readonly profileId: ProfileSnapshot["profile_id"];
  readonly root: Id;
  readonly tasksRef: ProfileSnapshot["tasks"];
  readonly dependenciesRef: ProfileSnapshot["dependencies"];
  readonly life: AbortController;
  readonly promise: ReturnType<
    Pick<DesktopSession, "readTaskGraph">["readTaskGraph"]
  >;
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
  const active = refs.fetchRef.current;
  if (!active) return;
  refs.fetchRef.current = null;
  active.life.abort();
  active.takeObservation()?.end("superseded");
}

/**
 * Initiates a fenced `tasks.graph` HTTP read for `targetRoot`, aborting any
 * prior in-flight read and routing the resolved state plus single-settlement `I23` receipt.
 */
export function loadGraphReport({
  session,
  refs,
  targetRoot,
  observation,
  prefetched,
  setLoad,
  queueReceipt,
}: {
  readonly session?: Pick<DesktopSession, "readTaskGraph">;
  readonly refs: GraphStageRefs;
  readonly targetRoot: Id;
  readonly observation?: ShellInteraction;
  readonly prefetched?: PrefetchedGraphFetch;
  readonly setLoad: (next: GraphLoadState) => void;
  readonly queueReceipt: (
    interaction: ShellInteraction | undefined,
    outcome?: "completed" | "failed",
    bump?: boolean,
  ) => void;
}): Promise<void> {
  cancelPendingFetch(refs);
  const matchedPrefetch =
    prefetched &&
    prefetched.root === targetRoot &&
    prefetched.profileId === refs.latestSnapshot.current.profile_id
      ? prefetched
      : undefined;
  if (prefetched && !matchedPrefetch) {
    prefetched.life.abort();
    prefetched.observation?.end("superseded");
  }
  let ownedObservation = matchedPrefetch?.observation ?? observation;
  if (
    matchedPrefetch?.observation &&
    observation &&
    observation !== matchedPrefetch.observation
  ) {
    observation.end("superseded");
  }
  const takeObservation = (): ShellInteraction | undefined => {
    const current = ownedObservation;
    ownedObservation = undefined;
    return current;
  };

  const snap = refs.latestSnapshot.current;
  if (!refs.latestOnline.current || !session) {
    if (matchedPrefetch) matchedPrefetch.life.abort();
    setLoad({ kind: "idle", root: targetRoot });
    queueReceipt(takeObservation(), "completed", true);
    return Promise.resolve();
  }

  refs.fetchId.current += 1;
  const id = refs.fetchId.current;
  const life = matchedPrefetch?.life ?? new AbortController();
  const tasksRef = matchedPrefetch?.tasksRef ?? snap.tasks;
  const dependenciesRef = matchedPrefetch?.dependenciesRef ?? snap.dependencies;
  refs.fetchRef.current = {
    id,
    life,
    takeObservation,
  };
  setLoad({ kind: "loading", root: targetRoot });

  const pending = matchedPrefetch
    ? matchedPrefetch.promise
    : session.readTaskGraph(snap.profile_id, targetRoot, {
        ...ownedObservation?.request(life.signal),
        signal: life.signal,
      });

  return pending.then((result) => {
    if (!refs.mounted.current || refs.fetchId.current !== id) {
      takeObservation()?.end("superseded");
      return;
    }
    if (refs.fetchRef.current?.id === id) {
      refs.fetchRef.current = null;
    }
    if (result.kind === "aborted" || result.kind === "stale_scope") {
      takeObservation()?.end("superseded");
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
      queueReceipt(takeObservation(), "completed", true);
      return;
    }
    if (result.kind === "not_found") {
      setLoad({
        kind: "not_found",
        root: targetRoot,
        message: result.message,
      });
      queueReceipt(takeObservation(), "failed", true);
      return;
    }
    setLoad({
      kind: "error",
      root: targetRoot,
      message: result.message,
    });
    queueReceipt(takeObservation(), "failed", true);
  });
}

/** Aborts in-flight HTTP graph reads and supersedes pending `I23` receipts on stage unmount. */
export function cleanupGraphStage(refs: GraphStageRefs): void {
  refs.mounted.current = false;
  refs.fetchId.current += 1;
  cancelPendingFetch(refs);
  supersedeGraphReceipts(refs.pendingReceipts.current);
}
