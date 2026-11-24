import { Effect } from "effect";
import {
  snapshotDirectory,
  sweepJsonTemporaries,
  sweepStagedCopies,
} from "./snapshots/files.ts";
import { reconcilePurgedIds } from "./snapshots/reconcile.ts";
import {
  openStore as openSqliteStore,
  type StoreOptions,
} from "./sqlite/store.ts";

/**
 * Opens the one Store. Before it is returned, the staged JSON files and the
 * staged Snapshot copies that a killed process left beside the database are
 * swept (a stray that cannot be removed is recorded, and the open goes on), and
 * the Purged ids kept beside the database are applied to it, so no response can
 * carry what a Purge erased.
 */
export const openStore = (options: StoreOptions) =>
  openSqliteStore(options).pipe(
    // After the claim that openSqliteStore holds, and before the first write
    // of this process: it must not run earlier (see sweepJsonTemporaries).
    Effect.tap((store) =>
      Effect.try({
        try: () => {
          const directory = snapshotDirectory(store.databasePath);
          sweepJsonTemporaries(directory);
          sweepStagedCopies(directory);
        },
        catch: (cause) => cause,
      }),
    ),
    Effect.tap((store) =>
      Effect.try({
        try: () => reconcilePurgedIds(store),
        catch: (cause) => cause,
      }),
    ),
  );
