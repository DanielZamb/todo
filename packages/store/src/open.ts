import { Effect } from "effect";
import { reconcilePurgedIds } from "./snapshots/reconcile.ts";
import {
  openStore as openSqliteStore,
  type StoreOptions,
} from "./sqlite/store.ts";

/**
 * Opens the one Store. Before it is returned, the Purged ids kept beside the
 * database are applied to it, so no response can carry what a Purge erased.
 */
export const openStore = (options: StoreOptions) =>
  openSqliteStore(options).pipe(
    Effect.tap((store) =>
      Effect.try({
        try: () => reconcilePurgedIds(store),
        catch: (cause) => cause,
      }),
    ),
  );
