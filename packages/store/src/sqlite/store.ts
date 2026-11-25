import type { TaskId } from "@todo/domain";
import { Effect } from "effect";
import {
  type ManagedAttachments,
  managedAttachments,
} from "../attachments/managed-files.ts";
import {
  eraseQueuedAttachments,
  pendingCleanup,
} from "../attachments/purge-cleanup.ts";
import { readPurgedTaskIds } from "../projection/purged-tasks.ts";
import {
  bindLeaseSnapshotCache,
  bindStoreSnapshotCache,
  createProfileSnapshotCache,
  disposeStoreSnapshotCache,
  unbindLeaseSnapshotCache,
} from "../queries/profile-snapshot-cache.ts";
import { catchUpJournal } from "../snapshots/journal.ts";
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
  /**
   * Called with a credential's id and the time of the request each time that
   * credential authenticates (an `allowed` answer, never a refusal), from inside
   * the lease. The server keeps its last use in memory for Diagnostics. It must
   * be synchronous and cheap; a throw is contained and changes no answer.
   */
  readonly credentialUsed?: (id: string, time: number) => void;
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
  /**
   * True from a Purge that committed but could not write its Purged-id journal
   * until the journal is rewritten: before the next write is admitted, or at
   * the next open. Held in memory, so a new open of the same database starts
   * with false (its open rewrites the journal first). Diagnostics shows it.
   */
  readonly journalPending: () => boolean;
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
  <A>(run: SyncBody<PurgeLease, A>, afterCommit?: (result: A) => void) => A
>();
const cleanupWriters = new WeakMap<Store, WithWriter>();
const openedPurgedIds = new WeakMap<Store, readonly TaskId[]>();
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

/**
 * `afterCommit` runs once the transaction has committed, still under the same
 * Writer reservation, and never after a rollback. If it throws, the write
 * stays committed and the Store marks its Purged-id journal pending: the
 * error is logged, the next write is preceded by a rewrite of the journal, and
 * is refused until that rewrite succeeds.
 */
export function withPurgeWriter<A>(
  store: Store,
  run: SyncBody<PurgeLease, A>,
  afterCommit?: (result: A) => void,
): A {
  const grant = purgeWriters.get(store);
  if (!grant) throw new Error("Purge needs an open live Store");
  return grant(run, afterCommit);
}

/** The Purged ids that the open cut read, before anything was served. */
export function purgedIdsAtOpen(store: Store) {
  const ids = openedPurgedIds.get(store);
  if (!ids) throw new Error("Purged ids are read when a live Store opens");
  return ids;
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
  finishPurgeCleanup(store, (body) => withWriter(store, body));
}

/**
 * Erases the queued Attachment files of the Purge that has just committed.
 * It is the rest of that Purge, not a later write, so a pending Purged-id
 * journal does not refuse it: erasing files outranks the journal. The only
 * caller is `appendPurge`; every other cleanup uses `completePurgeCleanup`.
 */
export function completeOwnPurgeCleanup(store: Store) {
  if (!store.readCut(pendingCleanup).value) return;
  finishPurgeCleanup(store, (body) => {
    const grant = cleanupWriters.get(store);
    if (!grant) throw new Error("Purge cleanup needs an open live Store");
    return grant(body);
  });
}

function finishPurgeCleanup(store: Store, writer: WithWriter) {
  const checkpoint = store.checkpoint("TRUNCATE");
  if (checkpoint.result !== "ok" || checkpoint.wal_bytes !== 0)
    throw new Error("Purge checkpoint could not truncate WAL");
  const files = attachmentFilesOf(store);
  writer((lease) => eraseQueuedAttachments(lease, files));
}

function acquire(options: StoreOptions, preview?: Uint8Array) {
  const { path, walByteLimit, observe, credentialUsed } = options;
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
    function readWriterDataVersion(): number {
      const row = writer
        .query<{ data_version: number }, []>(
          "SELECT data_version FROM pragma_data_version()",
        )
        .get();
      if (!row || !Number.isSafeInteger(row.data_version)) {
        throw new Error("Invalid SQLite writer data_version");
      }
      return row.data_version;
    }
    const snapshotCache = createProfileSnapshotCache();
    let lastWriterDataVersion = readWriterDataVersion();
    let closed = false;
    let writerLeased = false;
    // Set when a Purge committed but its Purged-id journal write failed.
    let journalPending = false;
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

    /**
     * Before any write is admitted, a journal that a Purge could not write is
     * rewritten from the Purged Tasks. While that fails, the write is refused
     * the way a WAL that reached its limit refuses it (`walPolicy.admit`).
     */
    function healPendingJournal() {
      if (!journalPending) return;
      try {
        catchUpJournal(
          connection.path,
          writer
            .query<{ id: string }, []>("SELECT id FROM purged_tasks")
            .all()
            .map(({ id }) => id),
        );
      } catch (cause) {
        throw new Error(
          "The Purged-id journal is not durable; writes are refused until it is",
          { cause },
        );
      }
      journalPending = false;
    }

    function serialize<A>(
      operation: "write" | "checkpoint" | "snapshot",
      run: () => A,
      gate = true,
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
          if (gate && operation === "write") healPendingJournal();
          return run();
        } finally {
          writerLeased = false;
        }
      });
    }

    function commit<A>(body: SyncBody<WriteLease, A>): A {
      wal?.admit("write");
      domainWriteAllowed = true;
      try {
        const result = inTransaction(writer, measurements, {
          mode: "write",
          body(lease) {
            // Check writer data_version after BEGIN IMMEDIATE holds the write
            // lock so external writes/Purges evict stale cache entries even
            // when a local write happens with zero intervening read.
            const writerDataVersion = readWriterDataVersion();
            if (writerDataVersion !== lastWriterDataVersion) {
              lastWriterDataVersion = writerDataVersion;
              snapshotCache.clear();
            }
            return body(lease);
          },
          ...(credentialUsed && { credentialUsed }),
        });
        snapshotCache.noteLocalWrite();
        return result;
      } finally {
        domainWriteAllowed = false;
      }
    }

    const store: Store = Object.freeze({
      databasePath: connection.path,
      engine,
      journalPending: () => journalPending,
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
              ...(credentialUsed && { credentialUsed }),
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
                bindLeaseSnapshotCache(lease, snapshotCache);
                try {
                  return { marker, value: requireSynchronous(read(lease)) };
                } finally {
                  unbindLeaseSnapshotCache(lease);
                }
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
        managedAttachments(connection.path, process.env.TODO_ATTACHMENT_ROOT),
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

    bindStoreSnapshotCache(store, snapshotCache);
    writers.set(store, (body) => serialize("write", () => commit(body)));
    if (wal) {
      cleanupWriters.set(store, (body) =>
        serialize("write", () => commit(body), false),
      );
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
      purgeWriters.set(store, (run, afterCommit) =>
        serialize("write", () => {
          const result = commit((lease) =>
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
          );
          // Clear Store-internal caches synchronously on Purge commit (ADR-0018).
          snapshotCache.clear();
          lastWriterDataVersion = readWriterDataVersion();
          // The transaction has committed: only a fault here is not a rollback.
          try {
            afterCommit?.(result);
          } catch (cause) {
            journalPending = true;
            process.stderr.write(
              `todo-store: error: Purge committed, purged-id journal pending (the journal write failed: ${cause instanceof Error ? cause.message : String(cause)}); it is rewritten before the next write and at the next open\n`,
            );
          }
          return result;
        }),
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
                snapshotCache.clear();
                lastWriterDataVersion = readWriterDataVersion();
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
      // One cut reads what the open needs of the Purge state: the queued
      // cleanup, and the Purged ids that the open-time reconcile compares with
      // the journal. It is the one measured read an open already made.
      const opened = store.readCut((lease) => ({
        cleanup: pendingCleanup(lease),
        purged: readPurgedTaskIds(lease),
      }));
      openedPurgedIds.set(store, opened.value.purged);
      if (opened.value.cleanup)
        finishPurgeCleanup(store, (body) => withWriter(store, body));
    }

    return {
      store,
      close() {
        closed = true;
        disposeStoreSnapshotCache(store);
        writers.delete(store);
        cleanupWriters.delete(store);
        openedPurgedIds.delete(store);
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
