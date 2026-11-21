import type { Database } from "bun:sqlite";
import type { WalCheckpointMetadata } from "@todo/profiler";
import type { StorageMeasurements, StorageOperation } from "./measurements.ts";
import { isSqliteBusy } from "./ownership.ts";
import { privateFile } from "./paths.ts";

export type CheckpointMode = WalCheckpointMetadata["mode"];
export type Checkpoint = WalCheckpointMetadata;
const modes: ReadonlySet<string> = new Set([
  "PASSIVE",
  "FULL",
  "RESTART",
  "TRUNCATE",
]);

type CheckpointRow = { busy: number; log: number; checkpointed: number };
export function walPolicy(
  writer: Database,
  path: string,
  limit: number,
  oldestReadLease: () => number | null,
  measurements: StorageMeasurements,
) {
  const walBytes = () => Number(privateFile(`${path}-wal`)?.size ?? 0n);
  const pageSize =
    writer.query<{ page_size: number }, []>("PRAGMA page_size").get()
      ?.page_size ?? null;

  function checkpoint(
    mode: CheckpointMode,
    operation: StorageOperation,
  ): Checkpoint {
    if (!modes.has(mode)) throw new Error("Unknown SQLite checkpoint mode");
    const start_ms = performance.now();
    const oldest_read_lease_ms = oldestReadLease();
    let row: CheckpointRow | null = null;
    let wal_bytes: number | null = null;
    const observe = (result: Checkpoint["result"], completed: boolean) => {
      const log_frames = row && row.log >= 0 ? row.log : null;
      const checkpointed_frames =
        row && row.checkpointed >= 0 ? row.checkpointed : null;
      const metadata = {
        mode,
        result,
        log_frames,
        checkpointed_frames,
        backlog_frames:
          log_frames === null || checkpointed_frames === null
            ? null
            : log_frames - checkpointed_frames,
        wal_bytes,
        oldest_read_lease_ms,
        ...(pageSize === null ? {} : { page_size: pageSize }),
      } satisfies Checkpoint;
      measurements.record(operation, {
        stage: "wal.checkpoint",
        outcome: completed ? "completed" : "failed",
        start_ms,
        duration_ms: performance.now() - start_ms,
        metadata: { ...metadata },
      });
      return metadata;
    };
    try {
      row = writer
        .query<CheckpointRow, []>(`PRAGMA wal_checkpoint(${mode})`)
        .get();
      if (!row) throw new Error("SQLite did not return a checkpoint result");
      wal_bytes = walBytes();
    } catch (error) {
      observe(isSqliteBusy(error) ? "busy" : "failed", false);
      throw error;
    }
    return observe(row.busy === 0 ? "ok" : "busy", true);
  }

  return {
    checkpoint,
    admit(operation: "write" | "snapshot") {
      if (walBytes() < limit) return;
      if (oldestReadLease() === null) {
        const recovered = checkpoint("TRUNCATE", operation);
        if (
          recovered.result === "ok" &&
          recovered.wal_bytes !== null &&
          recovered.wal_bytes < limit
        )
          return;
      }
      throw new Error(`SQLite WAL reached the ${limit}-byte admission limit`);
    },
  };
}
