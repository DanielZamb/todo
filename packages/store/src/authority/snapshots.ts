import { createSnapshot } from "../snapshots/create.ts";
import { listSnapshots, showSnapshot } from "../snapshots/list.ts";
import { pruneSnapshots } from "../snapshots/prune.ts";
import {
  SnapshotRefusal,
  type SnapshotRefusalCode,
} from "../snapshots/refusal.ts";
import { restoreSnapshot } from "../snapshots/restore.ts";
import type { Store } from "../sqlite/store.ts";
import type { AuthAttempt } from "./audit.ts";
import type { AuthObservation, AuthRefusal } from "./model.ts";
import {
  auditReadRefusal,
  authorizationSpans,
  resolveAuthority,
} from "./resolve.ts";

export type SnapshotRefused = {
  readonly kind: "snapshot_refused";
  readonly code: SnapshotRefusalCode;
  readonly message: string;
};

/** Owner Snapshots. Every operation needs the Owner's Session. */
export function snapshotOperations(
  store: Store,
  now: () => number,
  observe?: (sample: AuthObservation) => void,
) {
  function owner<A extends { readonly kind: string }>(
    secret: string,
    run: (time: number) => A,
  ): A | AuthRefusal | SnapshotRefused {
    const time = now();
    const spans = authorizationSpans(observe);
    try {
      const { value } = store.readCut((reader) =>
        resolveAuthority(
          reader,
          { kind: "secret", secret },
          { kind: "owner" },
          time,
          spans.collect,
        ),
      );
      if (value.kind === "denied") {
        const attempt: AuthAttempt = {
          action: "authenticate",
          actor: value.actor,
          profile: null,
          time,
        };
        auditReadRefusal(store, attempt, value.refusal);
        return value.refusal;
      }
      try {
        return run(time);
      } catch (error) {
        if (error instanceof SnapshotRefusal)
          return {
            kind: "snapshot_refused",
            code: error.code,
            message: error.message,
          };
        throw error;
      }
    } finally {
      spans.deliver();
    }
  }

  return {
    listSnapshots: (secret: string) =>
      owner(secret, () => ({
        kind: "listed" as const,
        ...listSnapshots(store.databasePath),
      })),
    showSnapshot: (secret: string, id: string) =>
      owner(secret, () => ({
        kind: "shown" as const,
        manifest: showSnapshot(store.databasePath, id),
      })),
    createSnapshot: (secret: string, reason: string) =>
      owner(secret, () => ({
        kind: "created" as const,
        manifest: createSnapshot(store, reason, now),
      })),
    restoreSnapshot: (
      secret: string,
      id: string,
      dryRun: boolean,
      wake?: () => void,
    ) =>
      owner(secret, () => ({
        kind: "restored" as const,
        report: restoreSnapshot(store, id, { dryRun, now, wake }),
      })),
    pruneSnapshots: (secret: string, dryRun: boolean) =>
      owner(secret, (time) => ({
        kind: "pruned" as const,
        ...pruneSnapshots(store.databasePath, dryRun, time),
      })),
  };
}
