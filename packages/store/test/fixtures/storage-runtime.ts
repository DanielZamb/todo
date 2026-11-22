import { Database } from "bun:sqlite";
import { existsSync, statSync } from "node:fs";
import { Effect } from "effect";
import {
  loadPackagedEngine,
  openStore,
  type StorageObservation,
  type Store,
  type StoreOptions,
} from "../../src/index.ts";
import { connect } from "../../src/sqlite/connections.ts";
import { createPrivateFile } from "../../src/sqlite/paths.ts";
import { withWriter } from "../../src/sqlite/store.ts";
import type { WriteLease } from "../../src/sqlite/transactions.ts";

const [command, filename, destination] = process.argv.slice(2);
const path = filename ?? "";
if (!path) throw new Error("Fixture requires a database path");

function using<A>(
  body: (store: Store) => Effect.Effect<A>,
  options: Partial<StoreOptions> = {},
) {
  return Effect.scoped(
    Effect.flatMap(
      openStore({ path, walByteLimit: 1024 * 1024, ...options }),
      body,
    ),
  );
}

const rejection = (run: () => unknown) => {
  try {
    run();
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
};
const rows = "SELECT seq, outcome, reason FROM op_log ORDER BY seq";
const count = "SELECT count(*) AS count FROM op_log";
const addOperation = `INSERT INTO op_log
  (actor, profile, entity_version, event, from_version, to_version, outcome, reason)
  VALUES ('fixture', ?, 1, ?, NULL, NULL, ?, ?)`;
function insert(
  lease: WriteLease,
  event = "{}",
  outcome = "committed",
  reason: string | null = null,
  profile: string | null = null,
) {
  return lease.run(addOperation, profile, event, outcome, reason);
}

async function execute() {
  switch (command) {
    case "open":
      return Effect.runSync(
        using((store) =>
          Effect.sync(() => ({
            engine: store.engine,
            cut: store.readCut((lease) => lease.all(count)),
          })),
        ),
      );
    case "already-verified": {
      const first = loadPackagedEngine();
      const storeEngine = Effect.runSync(
        using((store) => Effect.succeed(store.engine)),
      );
      return {
        first,
        same: first === storeEngine,
        frozen: Object.isFrozen(first),
      };
    }
    case "engine-opened-early": {
      new Database(":memory:").close();
      return {
        message: rejection(() => Effect.runSync(using(() => Effect.void))),
        lockCreated: existsSync(`${path}.owner`),
        dbCreated: existsSync(path),
      };
    }
    case "hold": {
      await Effect.runPromise(
        using((store) =>
          Effect.gen(function* () {
            withWriter(store, (lease) => insert(lease));
            console.log("held");
            yield* Effect.promise(async () => {
              for await (const _chunk of process.stdin) {
                // EOF from the test releases this scope.
              }
            });
          }),
        ),
      );
      return "released";
    }
    case "layout": {
      const dbs = connect(path, () => false);
      try {
        const flags = (db: Database) =>
          [
            "journal_mode",
            "synchronous",
            "foreign_keys",
            "busy_timeout",
            "wal_autocheckpoint",
            "mmap_size",
            "query_only",
          ].map(
            (name) => Object.values(db.query(`PRAGMA ${name}`).get() ?? {})[0],
          );
        const mode = (file: string) => statSync(file).mode & 0o777;
        const writerFlags = flags(dbs.writer);
        const readerFlags = flags(dbs.reader);
        dbs.reader.exec("PRAGMA query_only = OFF");
        return {
          writerFlags,
          readerFlags,
          readonly: rejection(() =>
            dbs.reader.exec("UPDATE store_state SET generation = 2"),
          ),
          files: [path, `${path}-wal`, `${path}-shm`, `${path}.owner`].map(
            mode,
          ),
        };
      } finally {
        dbs.close();
      }
    }
    case "log":
      return Effect.runSync(
        using((store) =>
          Effect.sync(() => {
            const failed = rejection(() =>
              withWriter(store, (lease) => {
                insert(lease);
                throw new Error("fixture rolled back");
              }),
            );
            const afterFailure = store.readCut((lease) => lease.all(count));
            withWriter(store, (lease) => {
              lease.run(
                `INSERT INTO profiles VALUES ('p', 'Scratch', 'fixture', 'fixture')`,
              );
              insert(lease, '{"kind":"resolved"}', "committed", null, "p");
              insert(lease, '{"kind":"refused"}', "rejected", "conflict");
            });
            const refused = (sql: string) =>
              rejection(() => withWriter(store, (lease) => lease.run(sql)));
            return {
              failed,
              afterFailure,
              cut: store.readCut((lease) => lease.all(rows)),
              invalidJson: rejection(() =>
                withWriter(store, (lease) => insert(lease, "{")),
              ),
              invalidReason: rejection(() =>
                withWriter(store, (lease) => insert(lease, "{}", "rejected")),
              ),
              invalidProfile: rejection(() =>
                withWriter(store, (lease) =>
                  insert(lease, "{}", "committed", null, "missing"),
                ),
              ),
              update: refused(
                "UPDATE op_log SET actor = 'changed' WHERE seq = 1",
              ),
              delete: refused("DELETE FROM op_log WHERE seq = 1"),
              replace: refused(
                "INSERT OR REPLACE INTO op_log (seq, actor, entity_version, event, outcome) VALUES (1, 'changed', 1, '{}', 'committed')",
              ),
            };
          }),
        ),
      );
    case "guard": {
      const dbs = connect(path, () => false);
      try {
        return [
          rejection(() =>
            dbs.writer.exec(
              "INSERT INTO profiles VALUES ('p', 'Scratch', 'fixture', 'fixture')",
            ),
          ),
          rejection(() =>
            dbs.writer.exec(
              "INSERT INTO op_log (actor, entity_version, event, outcome) VALUES ('fixture', 1, '{}', 'committed')",
            ),
          ),
        ];
      } finally {
        dbs.close();
      }
    }
    case "busy": {
      const samples: StorageObservation[] = [];
      const result = Effect.runSync(
        using(
          (store) =>
            Effect.sync(() => {
              const contender = new Database(path, { readwrite: true });
              let denied: string | null;
              try {
                contender.exec("BEGIN IMMEDIATE");
                denied = rejection(() =>
                  withWriter(store, (lease) => insert(lease)),
                );
              } finally {
                contender.close();
              }
              withWriter(store, (lease) => insert(lease));
              return {
                denied,
                cut: store.readCut((lease) => lease.all(count)),
                firstPhases: samples
                  .filter((sample) => sample.operation === "write")
                  .slice(0, 3),
              };
            }),
          { observe: (sample) => samples.push(sample) },
        ),
      );
      return result;
    }
    case "open-phases": {
      const samples: StorageObservation[] = [];
      return Effect.runSync(
        using(() => Effect.sync(() => samples.slice()), {
          observe: (sample) => samples.push(sample),
        }),
      );
    }
    case "lease": {
      const samples: StorageObservation[] = [];
      const result = Effect.runSync(
        using(
          (store) =>
            Effect.sync(() => {
              const escapedReader = store.readCut((lease) => lease.all).value;
              const escapedWriter = withWriter(store, (lease) => lease.run);
              const promises = [
                rejection(() =>
                  store.readCut<unknown>(() => Promise.resolve(true)),
                ),
                rejection(() =>
                  withWriter<unknown>(store, (lease) => {
                    insert(lease);
                    return Promise.resolve(true);
                  }),
                ),
                rejection(() =>
                  withWriter<unknown>(store, () => ({
                    // biome-ignore lint/suspicious/noThenProperty: exercise the guard for custom thenables.
                    then: () => undefined,
                  })),
                ),
              ];
              return {
                store,
                escaped: [
                  rejection(() => escapedReader(count)),
                  rejection(() =>
                    escapedWriter(addOperation, null, "{}", "committed", null),
                  ),
                ],
                escapedDuringNextLease: [
                  store.readCut(() => rejection(() => escapedReader(count)))
                    .value,
                  withWriter(store, () =>
                    rejection(() =>
                      escapedWriter(
                        addOperation,
                        null,
                        "{}",
                        "committed",
                        null,
                      ),
                    ),
                  ),
                ],
                promises,
                secondReader: store.readCut(() =>
                  rejection(() => store.readCut(() => 0)),
                ).value,
                nestedWrite: withWriter(store, () =>
                  rejection(() => withWriter(store, () => 0)),
                ),
                controlSql: rejection(() =>
                  withWriter(store, (lease) => lease.run("COMMIT")),
                ),
                trailingSql: rejection(() =>
                  withWriter(store, (lease) => {
                    lease.run(
                      `${addOperation}; COMMIT`,
                      null,
                      "{}",
                      "committed",
                      null,
                    );
                    throw new Error("fixture stopped after one statement");
                  }),
                ),
                afterFailure: store.readCut((lease) => lease.all(count)),
              };
            }),
          {
            observe: (sample) => {
              samples.push(sample);
              throw new Error("observer unavailable");
            },
          },
        ),
      );
      const { store, ...details } = result;
      return {
        ...details,
        closed: [
          rejection(() => store.readCut(() => 0)),
          rejection(() => withWriter(store, () => 0)),
        ],
        samples,
      };
    }
    case "read-and-copy": {
      if (!destination) throw new Error("Fixture requires a Snapshot path");
      const samples: StorageObservation[] = [];
      let readerHeld = false;
      let deliveredWhileReaderHeld = 0;
      const result = Effect.runSync(
        using(
          (store) =>
            Effect.sync(() => {
              withWriter(store, (lease) => insert(lease));
              store.checkpoint();
              const pinned = store.readCut((lease) => {
                readerHeld = true;
                const before = lease.all(count);
                withWriter(store, (write) => insert(write));
                const checkpoint = store.checkpoint();
                store.copySnapshot(destination);
                const after = lease.all(count);
                readerHeld = false;
                return { before, after, checkpoint };
              });
              const next = store.readCut((lease) => lease.all(count));
              const restart = store.checkpoint("RESTART");
              const truncate = store.checkpoint("TRUNCATE");
              return { pinned, next, restart, truncate };
            }),
          {
            observe: (sample) => {
              if (readerHeld) deliveredWhileReaderHeld++;
              samples.push(sample);
            },
          },
        ),
      );
      const snapshot = new Database(destination, { readonly: true });
      try {
        return {
          ...result,
          samples,
          deliveredWhileReaderHeld,
          snapshot: snapshot.query(count).all(),
          snapshotMode: statSync(destination).mode & 0o777,
        };
      } finally {
        snapshot.close();
      }
    }
    case "pressure": {
      if (!destination) throw new Error("Fixture requires a Snapshot path");
      const samples: StorageObservation[] = [];
      const result = Effect.runSync(
        using(
          (store) =>
            Effect.sync(() => {
              withWriter(store, (lease) => insert(lease));
              store.checkpoint("TRUNCATE");
              const cut = store.readCut(() => {
                withWriter(store, (lease) =>
                  insert(lease, JSON.stringify("x".repeat(65536))),
                );
                const checkpoint = store.checkpoint();
                const write = rejection(() =>
                  withWriter(store, (lease) => insert(lease)),
                );
                const copy = rejection(() => store.copySnapshot(destination));
                return {
                  checkpoint,
                  write,
                  copy,
                  created: existsSync(destination),
                };
              });
              withWriter(store, (lease) => insert(lease));
              const recovered = `${destination}.recovered`;
              store.copySnapshot(recovered);
              return {
                cut,
                rows: store.readCut((lease) => lease.all(count)),
                recoveredSnapshot: existsSync(recovered),
              };
            }),
          { walByteLimit: 32768, observe: (sample) => samples.push(sample) },
        ),
      );
      return { ...result, samples };
    }
    case "same-process": {
      const held = Effect.runSync(
        using((store) =>
          Effect.sync(() => ({
            second: rejection(() => Effect.runSync(using(() => Effect.void))),
            active: store.readCut((lease) => lease.all(count)),
          })),
        ),
      );
      const reopened = Effect.runSync(
        using((store) =>
          Effect.sync(() => store.readCut((lease) => lease.all(count))),
        ),
      );
      return { ...held, reopened };
    }
    case "foreign-schema":
    case "foreign-current-version":
    case "newer-schema": {
      loadPackagedEngine();
      createPrivateFile(path);
      const initial = new Database(path, { create: true, readwrite: true });
      initial.exec(
        "CREATE TABLE foreign_data (value TEXT); INSERT INTO foreign_data VALUES ('kept')",
      );
      if (command === "newer-schema") initial.exec("PRAGMA user_version = 99");
      if (command === "foreign-current-version")
        initial.exec("PRAGMA user_version = 1");
      initial.close();
      const rejected = rejection(() =>
        Effect.runSync(using(() => Effect.void)),
      );
      const current = new Database(path, { readonly: true });
      try {
        return {
          rejected,
          data: current.query("SELECT value FROM foreign_data").all(),
          version: current.query("PRAGMA user_version").get(),
          mode: current.query("PRAGMA journal_mode").get(),
        };
      } finally {
        current.close();
      }
    }
    default:
      throw new Error(`Unknown fixture command: ${command}`);
  }
}

try {
  console.log(JSON.stringify(await execute()));
} catch (error) {
  console.error(error);
  process.exitCode = 1;
}
