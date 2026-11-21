import { Effect } from "effect";
import { connect } from "./connections.ts";
import { type StorageObserver, storageMeasurements } from "./measurements.ts";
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

/** Access for store/append. The package entry point does not export this grant. */
export function withWriter<A>(store: Store, write: SyncBody<WriteLease, A>): A {
  const grant = writers.get(store);
  if (!grant) throw new Error("SQLite store scope has ended");
  return grant(write);
}

function acquire(options: StoreOptions) {
  const { path, walByteLimit, observe } = options;
  if (!Number.isSafeInteger(walByteLimit) || walByteLimit <= 0) {
    throw new Error("Expected a positive SQLite WAL byte limit");
  }
  let domainWriteAllowed = false;
  const connection = connect(path, () => domainWriteAllowed);
  const { engine, writer, reader } = connection;
  try {
    const measurements = storageMeasurements(engine, observe);
    let closed = false;
    let writerLeased = false;
    let readerStarted: number | null = null;
    const wal = walPolicy(
      writer,
      connection.path,
      walByteLimit,
      () => (readerStarted === null ? null : performance.now() - readerStarted),
      measurements,
    );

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
        serialize("checkpoint", () => wal.checkpoint(mode, "checkpoint")),
      copySnapshot: (destination: string) =>
        serialize("snapshot", () => {
          wal.admit("snapshot");
          measurements.phase("snapshot", "wal.body", () =>
            copyStagedSnapshot(connection.path, destination),
          );
        }),
    });

    writers.set(store, (body) =>
      serialize("write", () => {
        wal.admit("write");
        domainWriteAllowed = true;
        try {
          return inTransaction(writer, measurements, { mode: "write", body });
        } finally {
          domainWriteAllowed = false;
        }
      }),
    );

    return {
      store,
      close() {
        closed = true;
        writers.delete(store);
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
