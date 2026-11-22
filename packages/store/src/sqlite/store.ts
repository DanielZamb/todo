import { Effect } from "effect";
import {
  type ManagedAttachments,
  managedAttachments,
} from "../attachments/managed-files.ts";
import {
  eraseQueuedAttachments,
  pendingCleanup,
} from "../attachments/purge-cleanup.ts";
import { connect, connectStorePreview } from "./connections.ts";
import { type StorageObserver, storageMeasurements } from "./measurements.ts";
import { publishOwnerSnapshot } from "./owner-snapshot.ts";
import { privateFile } from "./paths.ts";
import { type ContentReplacement, replaceContent } from "./replace-content.ts";
import { copyStagedSnapshot } from "./snapshot.ts";
import {
  inTransaction,
  type ReadLease,
  requireSynchronous,
  type SyncBody,
  type WriteLease,
} from "./transactions.ts";
import { type Checkpoint, type CheckpointMode, walPolicy } from "./wal.ts";

export interface StoreOptions {
  readonly path: string;
  readonly walByteLimit: number;
  readonly observe?: StorageObserver;
}

export interface ReadCut<A> {
  readonly value: A;
  readonly marker: { readonly generation: number; readonly seq: number };
}

export interface Store {
  readonly databasePath: string;
  readonly engine: ReturnType<typeof connect>["engine"];
  /** A cut observer receives this cut's samples after the lease ends. */
  readonly readCut: <A>(
    read: SyncBody<ReadLease, A>,
    observe?: StorageObserver,
  ) => ReadCut<A>;
  readonly checkpoint: (mode?: CheckpointMode) => Checkpoint;
  /** Copies into a new private file in an existing private staging directory. */
  readonly copySnapshot: (destination: string) => void;
}

type WithWriter = <A>(write: SyncBody<WriteLease, A>) => A;
const writers = new WeakMap<Store, WithWriter>();
type PurgeLease = {
  readonly writer: WriteLease;
  readonly copySnapshot: (destination: string) => void;
  readonly redact: <A>(run: () => A) => A;
};
const purgeWriters = new WeakMap<
  Store,
  <A>(run: SyncBody<PurgeLease, A>) => A
>();
type SnapshotLease = {
  readonly writer: WriteLease;
  /** Copies the committed database while this Writer lease is held. */
  readonly copySnapshot: (destination: string) => void;
};
const snapshotWriters = new WeakMap<
  Store,
  <A>(run: SyncBody<SnapshotLease, A>) => A
>();
export type RestoreLease = {
  readonly copySnapshot: (destination: string) => void;
  /**
   * Truncates the WAL, admits the write, replaces all content in one
   * transaction and truncates again. `wal_peak_bytes` is the WAL's size at
   * COMMIT, before the last truncate.
   */
  readonly replace: (input: ContentReplacement) => {
    readonly seq: number;
    readonly generation: number;
    readonly wal_peak_bytes: number;
  };
};
const restoreWriters = new WeakMap<
  Store,
  <A>(run: SyncBody<RestoreLease, A>) => A
>();
const migrations = new WeakSet<Store>();
const attachments = new WeakMap<Store, ManagedAttachments>();
type PreviewCut = <A>(
  check: (reader: ReadLease) => A,
  allowed: (result: A) => boolean,
) => ReadCut<{ readonly access: A; readonly image?: Uint8Array }>;
const previewImages = new WeakMap<Store, PreviewCut>();

export function attachmentFilesOf(store: Store): ManagedAttachments {
  const files = attachments.get(store);
  if (!files) throw new Error("Managed Attachments need an open live Store");
  return files;
}

export function readStorePreviewImage<A>(
  store: Store,
  check: (reader: ReadLease) => A,
  allowed: (result: A) => boolean,
) {
  const read = previewImages.get(store);
  if (!read) throw new Error("Preview needs an open live Store");
  return read(check, allowed);
}

export async function withStorePreview<A>(
  image: Uint8Array,
  run: (store: Store) => Promise<A>,
) {
  const preview = acquire({ path: ":memory:", walByteLimit: 1 }, image);
  try {
    return await run(preview.store);
  } finally {
    preview.close();
  }
}

/** Access for store/append. The package entry point does not export this grant. */
export function withWriter<A>(store: Store, write: SyncBody<WriteLease, A>): A {
  const grant = writers.get(store);
  if (!grant) throw new Error("SQLite store scope has ended");
  return grant(write);
}

/**
 * Access for a write that must be preceded by a Snapshot of exactly the
 * committed state it will change: the Writer lease stays held across the copy.
 */
export function withSnapshotWriter<A>(
  store: Store,
  run: SyncBody<SnapshotLease, A>,
): A {
  const grant = snapshotWriters.get(store);
  if (!grant) throw new Error("A Snapshot write needs an open live Store");
  return grant(run);
}

export function withPurgeWriter<A>(
  store: Store,
  run: SyncBody<PurgeLease, A>,
): A {
  const grant = purgeWriters.get(store);
  if (!grant) throw new Error("Purge needs an open live Store");
  return grant(run);
}

/** True when opening this Store migrated an existing database forward. */
export function openedByMigration(store: Store) {
  return migrations.has(store);
}

/** Access for Restore: the Writer reservation without an open transaction. */
export function withRestoreWriter<A>(
  store: Store,
  run: SyncBody<RestoreLease, A>,
): A {
  const grant = restoreWriters.get(store);
  if (!grant) throw new Error("Restore needs an open live Store");
  return grant(run);
}

export function completePurgeCleanup(store: Store) {
  if (!store.readCut(pendingCleanup).value) return;
  const checkpoint = store.checkpoint("TRUNCATE");
  if (checkpoint.result !== "ok" || checkpoint.wal_bytes !== 0)
    throw new Error("Purge checkpoint could not truncate WAL");
  const files = attachmentFilesOf(store);
  withWriter(store, (writer) => eraseQueuedAttachments(writer, files));
}

function acquire(options: StoreOptions, preview?: Uint8Array) {
  const { path, walByteLimit, observe } = options;
  if (!Number.isSafeInteger(walByteLimit) || walByteLimit <= 0) {
    throw new Error("Expected a positive SQLite WAL byte limit");
  }
  let domainWriteAllowed = false;
  let purgeHistoryAllowed = false;
  const allowed = () => domainWriteAllowed;
  const connection = preview
    ? connectStorePreview(preview, allowed)
    : connect(
        path,
        allowed,
        () => purgeHistoryAllowed,
        (database) =>
          publishOwnerSnapshot({
            databasePath: database,
            reason: "pre-migration",
            now: Date.now,
            copy: (destination) => copyStagedSnapshot(database, destination),
          }),
      );
  const { engine, writer, reader } = connection;
  try {
    const measurements = storageMeasurements(engine, observe);
    let closed = false;
    let writerLeased = false;
    let readerStarted: number | null = null;
    const wal =
      preview === undefined
        ? walPolicy(
            writer,
            connection.path,
            walByteLimit,
            () =>
              readerStarted === null ? null : performance.now() - readerStarted,
            measurements,
          )
        : undefined;

    function checkOpen() {
      if (closed) throw new Error("SQLite store scope has ended");
      connection.check();
    }

    function serialize<A>(
      operation: "write" | "checkpoint" | "snapshot",
      run: () => A,
    ): A {
      return measurements.operation(() => {
        measurements.phase(operation, "wal.queue", () => {
          checkOpen();
          if (writerLeased) throw new Error("SQLite Writer is already leased");
          if (writer.inTransaction)
            throw new Error("SQLite Writer transaction is still open");
          writerLeased = true;
        });
        try {
          return run();
        } finally {
          writerLeased = false;
        }
      });
    }

    const store: Store = Object.freeze({
      databasePath: connection.path,
      engine,
      readCut<A>(
        read: SyncBody<ReadLease, A>,
        observe?: StorageObserver,
      ): ReadCut<A> {
        return measurements.operation(() => {
          measurements.phase("read", "wal.queue", () => {
            checkOpen();
            if (readerStarted !== null)
              throw new Error("SQLite reader is already leased");
            readerStarted = performance.now();
          });
          try {
            return inTransaction(reader, measurements, {
              mode: "read",
              body(lease) {
                const marker = reader
                  .query<ReadCut<A>["marker"], []>(
                    "SELECT generation, coalesce((SELECT max(seq) FROM op_log), 0) AS seq FROM store_state WHERE singleton = 1",
                  )
                  .get();
                if (
                  !marker ||
                  !Number.isSafeInteger(marker.generation) ||
                  !Number.isSafeInteger(marker.seq)
                ) {
                  throw new Error("Invalid SQLite Read cut marker");
                }
                return { marker, value: requireSynchronous(read(lease)) };
              },
            });
          } finally {
            readerStarted = null;
          }
        }, observe);
      },
      checkpoint: (mode: CheckpointMode = "PASSIVE") =>
        serialize("checkpoint", () => {
          if (!wal) throw new Error("Cannot checkpoint a Store preview");
          return wal.checkpoint(mode, "checkpoint");
        }),
      copySnapshot: (destination: string) =>
        serialize("snapshot", () => {
          if (!wal) throw new Error("Cannot copy a Dependency preview");
          wal.admit("snapshot");
          measurements.phase("snapshot", "wal.body", () =>
            copyStagedSnapshot(connection.path, destination),
          );
        }),
    });
    if (!preview) {
      if (connection.migrated) migrations.add(store);
      attachments.set(
        store,
        managedAttachments(path, process.env.TODO_ATTACHMENT_ROOT),
      );
      previewImages.set(store, (check, allowed) =>
        store.readCut((lease) => {
          const access = check(lease);
          return allowed(access)
            ? { access, image: reader.serialize() }
            : { access };
        }),
      );
    }

    writers.set(store, (body) =>
      serialize("write", () => {
        wal?.admit("write");
        domainWriteAllowed = true;
        try {
          return inTransaction(writer, measurements, { mode: "write", body });
        } finally {
          domainWriteAllowed = false;
        }
      }),
    );
    if (wal) {
      snapshotWriters.set(store, (run) =>
        withWriter(store, (lease) =>
          run({
            writer: lease,
            copySnapshot(destination) {
              lease.all("SELECT 1");
              measurements.phase("snapshot", "wal.body", () =>
                copyStagedSnapshot(connection.path, destination),
              );
            },
          }),
        ),
      );
      purgeWriters.set(store, (run) =>
        withWriter(store, (lease) =>
          run({
            writer: lease,
            copySnapshot(destination) {
              lease.all("SELECT 1");
              measurements.phase("snapshot", "wal.body", () =>
                copyStagedSnapshot(connection.path, destination),
              );
            },
            redact<A>(redact: () => A): A {
              lease.all("SELECT 1");
              purgeHistoryAllowed = true;
              try {
                return requireSynchronous(redact());
              } finally {
                purgeHistoryAllowed = false;
              }
            },
          }),
        ),
      );
      restoreWriters.set(store, (run) =>
        serialize("write", () =>
          run({
            copySnapshot(destination) {
              measurements.phase("snapshot", "wal.body", () =>
                copyStagedSnapshot(connection.path, destination),
              );
            },
            replace(input) {
              const emptied = wal.checkpoint("TRUNCATE", "write");
              if (emptied.result !== "ok" || emptied.wal_bytes !== 0)
                throw new Error(
                  "SQLite could not truncate the WAL for Restore",
                );
              wal.admit("write");
              domainWriteAllowed = true;
              let replaced: ReturnType<typeof replaceContent>;
              try {
                replaced = replaceContent(writer, measurements, input);
              } finally {
                domainWriteAllowed = false;
              }
              const wal_peak_bytes = Number(
                privateFile(`${connection.path}-wal`)?.size ?? 0n,
              );
              try {
                wal.checkpoint("TRUNCATE", "write");
              } catch {
                // The content is committed; a later checkpoint truncates it.
              }
              return { ...replaced, wal_peak_bytes };
            },
          }),
        ),
      );
      completePurgeCleanup(store);
    }

    return {
      store,
      close() {
        closed = true;
        writers.delete(store);
        purgeWriters.delete(store);
        snapshotWriters.delete(store);
        restoreWriters.delete(store);
        migrations.delete(store);
        attachments.delete(store);
        previewImages.delete(store);
        connection.close();
      },
    };
  } catch (error) {
    connection.close();
    throw error;
  }
}

export const openStore = (options: StoreOptions) =>
  Effect.acquireRelease(
    Effect.try({ try: () => acquire(options), catch: (cause) => cause }),
    (resource) => Effect.sync(resource.close),
  ).pipe(Effect.map(({ store }) => store));
