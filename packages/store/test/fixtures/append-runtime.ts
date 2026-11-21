import { Database } from "bun:sqlite";
import { chmodSync } from "node:fs";
import { Instant, ProfileId, TaskId, TaskTime, Version } from "@todo/domain";
import { decodeSpanSample, type SpanSample } from "@todo/profiler";
import {
  type AppendInput,
  type AppendResult,
  append,
  initializeOwnerAndProfile,
  loadPackagedEngine,
  openStore,
  readTaskHistory,
  type StorageObserver,
  type Store,
} from "@todo/store";
import { Effect, Schema } from "effect";
import { initialSchema } from "../../src/migrations/0001.ts";
import { withWriter } from "../../src/sqlite/store.ts";

const [scenario, databasePath] = process.argv.slice(2);
if (!databasePath) throw new Error("Expected a scratch database path");
const path = databasePath;

const engine = loadPackagedEngine();
const profile = Schema.decodeUnknownSync(ProfileId)("work");
const other = Schema.decodeUnknownSync(ProfileId)("personal");
const id = Schema.decodeUnknownSync(TaskId)("task-1");
const missing = Schema.decodeUnknownSync(TaskId)("missing");
const occurredAt = Schema.decodeUnknownSync(Instant)("2026-11-21T09:04:18Z");
const editedAt = Schema.decodeUnknownSync(Instant)("2026-11-21T09:08:39Z");
const version = Schema.decodeUnknownSync(Version);
const initial = { actor: "first caller", profile, generation: 1, occurredAt };
const create = {
  ...initial,
  command: { kind: "CreateTask", id, title: "Write the store" },
} satisfies AppendInput;
function edit(title: string, expectedVersion = version(1)): AppendInput {
  return {
    ...initial,
    actor: title,
    occurredAt: editedAt,
    command: { kind: "EditTask", id, expectedVersion, changes: { title } },
  };
}
function withStore<A>(
  use: (store: Store) => A | Promise<A>,
  observe?: StorageObserver,
) {
  return Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const store = yield* openStore({
          path,
          walByteLimit: 1024 * 1024,
          ...(observe ? { observe } : {}),
        });
        return yield* Effect.promise(() => Promise.resolve(use(store)));
      }),
    ),
  );
}

function read(store: Store) {
  return store.readCut((lease) => ({
    tasks: lease.all(
      "SELECT id, profile_id, version, json_extract(payload, '$.title') AS title FROM tasks ORDER BY id",
    ),
    history: lease.all(
      "SELECT seq, actor, profile, entity_version, event, from_version, to_version, outcome, reason FROM op_log ORDER BY seq",
    ),
  }));
}

function summarize(result: AppendResult) {
  if (result.kind !== "Failed") return result;
  const { cause, ...failure } = result;
  return {
    ...failure,
    message: cause instanceof Error ? cause.message : String(cause),
  };
}

function raw<A>(use: (db: Database) => A) {
  const db = new Database(path, { create: true, strict: true });
  try {
    chmodSync(path, 0o600);
    return use(db);
  } finally {
    db.close(true);
  }
}

function setDomainWriteGuard(db: Database, value: 0 | 1) {
  if (!("function" in db) || typeof db.function !== "function")
    throw new Error("Missing SQLite function support");
  db.function("domain_write_allowed", () => value);
}

function seedV1(generation: number, existingLog: boolean) {
  raw((db) => {
    setDomainWriteGuard(db, 1);
    db.exec(initialSchema);
    db.exec("PRAGMA application_id = 1414480975; PRAGMA user_version = 1");
    db.prepare("UPDATE store_state SET generation = ?").run(generation);
    for (const id of [profile, other])
      db.prepare("INSERT INTO profiles VALUES (?, ?, ?, ?)").run(
        id,
        id,
        occurredAt,
        occurredAt,
      );
    if (existingLog)
      db.prepare(`INSERT INTO op_log(actor, profile, entity_version, event, outcome)
                   VALUES ('old caller', 'personal', 1, '{"kind":"OldFact","value":"kept"}', 'committed')`).run();
  });
}

function installCommitFault(event: "projection" | "refusal") {
  const trigger =
    event === "projection"
      ? "AFTER UPDATE ON tasks"
      : "AFTER INSERT ON op_log WHEN NEW.outcome = 'rejected'";
  raw((db) => {
    db.exec(`
      CREATE TABLE proof_parent (id INTEGER PRIMARY KEY);
      CREATE TABLE proof_child (
        parent INTEGER REFERENCES proof_parent(id) DEFERRABLE INITIALLY DEFERRED
      );
      CREATE TRIGGER proof_fail ${trigger}
      BEGIN INSERT INTO proof_child VALUES (92); END;
    `);
  });
}

async function main() {
  if (scenario === "foreign-v2" || scenario === "foreign-v3") {
    const schemaVersion = scenario === "foreign-v2" ? 2 : 3;
    raw((db) =>
      db.exec(`
      CREATE TABLE foreign_data (value TEXT);
      INSERT INTO foreign_data VALUES ('kept');
      PRAGMA user_version = ${schemaVersion};
    `),
    );
    let rejected: string | null = null;
    try {
      await withStore(() => undefined);
    } catch (cause) {
      rejected = cause instanceof Error ? cause.message : String(cause);
    }
    return raw((db) => ({
      rejected,
      data: db.query("SELECT value FROM foreign_data").all(),
      version: db.query("PRAGMA user_version").get(),
      mode: db.query("PRAGMA journal_mode").get(),
    }));
  }
  if (scenario === "fresh") {
    return withStore((store) =>
      store.readCut((lease) =>
        lease.all(
          "SELECT name FROM sqlite_schema WHERE type = 'table' ORDER BY name",
        ),
      ),
    );
  }
  if (scenario === "stale-edit-history") {
    const attempts = await withStore(async (store) => {
      const initialized = await initializeOwnerAndProfile(store, { profile });
      if (initialized.kind !== "initialized")
        throw new Error("Scratch Profile initialization failed");
      await append(store, create);
      await append(store, edit("Ship the store"));
      const small = edit("  First stale Edit  ");
      const large = edit("Second stale Edit");
      const refused = [
        await append(store, {
          ...small,
          command: {
            kind: "EditTask",
            id,
            expectedVersion: version(1),
            changes: { title: "  First stale Edit  ", description: null },
          },
        }),
        await append(store, {
          ...large,
          command: {
            kind: "EditTask",
            id,
            expectedVersion: version(1),
            changes: { description: "x".repeat(32_768) },
          },
        }),
      ];
      return refused.map((result) => ({
        kind: result.kind,
        latest: result.kind === "Conflict" ? result.latest : null,
      }));
    });
    const history = await withStore(
      (store) =>
        store.readCut((lease) => readTaskHistory(lease, profile, id)).value,
    );
    return {
      attempts,
      history: history.filter(({ outcome }) => outcome === "rejected"),
    };
  }
  const migration = scenario === "migration";
  seedV1(migration ? 7 : 1, migration);
  if (migration) {
    const result = await withStore((store) =>
      append(store, { ...create, generation: 7 }),
    );
    const reopened = await withStore((store) => read(store));
    const schema = raw((db) => ({
      identity: db.query("PRAGMA application_id").get(),
      version: db.query("PRAGMA user_version").get(),
      profiles: db.query("SELECT * FROM profiles ORDER BY id").all(),
    }));
    return { result, reopened, schema };
  }
  if (scenario === "proposals") {
    const spans: SpanSample[] = [];
    const cuts: ReturnType<typeof read>[] = [];
    const observe = (sample: SpanSample) => {
      spans.push(sample);
    };
    const result = await withStore(
      async (store) => {
        const created = await append(store, { ...create, observe }, () => {
          cuts.push(read(store));
        });
        const first = store.readCut((lease) =>
          lease.all("SELECT version FROM tasks"),
        ).marker;
        const second = store.readCut((lease) =>
          lease.all("SELECT version FROM tasks"),
        ).marker;
        const propose = (title: string, generation: number) =>
          Promise.resolve().then(() =>
            append(store, { ...edit(title), generation, observe }, () => {
              cuts.push(read(store));
            }),
          );
        const proposals = await Promise.all([
          propose("Ship the store", first.generation),
          propose("Rewrite the store", second.generation),
        ]);
        return { created, first, second, proposals };
      },
      (sample) => {
        const { engine: _engine, operation: _operation, ...span } = sample;
        if (_operation === "write") observe(span);
      },
    );
    const reopened = await withStore((store) => read(store));
    return {
      engine,
      ...result,
      cuts,
      reopened,
      spans: spans.map((span) => ({
        ...span,
        decoded: decodeSpanSample(span)._tag === "Some",
      })),
    };
  }

  await withStore((store) => append(store, create));
  if (scenario === "stale-generation") {
    await withStore((store) =>
      withWriter(store, (lease) => {
        lease.run("UPDATE store_state SET generation = 2");
      }),
    );
  }
  if (scenario === "refusal-failure" || scenario === "generation-race")
    await withStore((store) => append(store, edit("Winner")));
  if (scenario === "projection-failure" || scenario === "refusal-failure") {
    installCommitFault(
      scenario === "projection-failure" ? "projection" : "refusal",
    );
  }
  if (scenario === "projection-cas") {
    raw((db) =>
      db.exec(
        "CREATE TRIGGER proof_ignore BEFORE UPDATE ON tasks BEGIN SELECT RAISE(IGNORE); END",
      ),
    );
  }
  if (scenario === "guards") {
    return raw((db) => {
      setDomainWriteGuard(db, 0);
      return [
        "UPDATE tasks SET payload = payload",
        "DELETE FROM tasks",
        `INSERT INTO tasks SELECT 'other-id', profile_id, json_set(payload, '$.id', 'other-id') FROM tasks`,
      ].map((sql) => {
        try {
          db.exec(sql);
          return "allowed";
        } catch (error) {
          return error instanceof Error ? error.message : String(error);
        }
      });
    });
  }

  let wakes = 0;
  let generationChanged = false;
  let observedStore: Store | undefined;
  const bumpAfterRollback: StorageObserver = (span) => {
    if (
      span.operation === "write" &&
      span.stage === "wal.rollback" &&
      observedStore &&
      !generationChanged
    ) {
      generationChanged = true;
      withWriter(observedStore, (lease) => {
        lease.run("UPDATE store_state SET generation = 2");
      });
    }
  };
  const attempted = async (store: Store) => {
    observedStore = store;
    const wake = () => {
      wakes++;
    };
    switch (scenario) {
      case "stale-generation":
        return [
          await append(
            store,
            {
              ...edit("Previous generation content"),
              actor: "stale caller",
            },
            wake,
          ),
        ];
      case "generation-race":
        return [
          await append(store, edit("Previous generation conflict"), wake),
        ];
      case "projection-failure":
      case "projection-cas":
      case "refusal-failure":
        return [await append(store, edit("Unpublished"), wake)];
      case "scope":
        return [
          await append(
            store,
            { ...edit("Wrong scope", version(2)), profile: other },
            wake,
          ),
          await append(
            store,
            {
              ...initial,
              command: {
                kind: "EditTask",
                id: missing,
                expectedVersion: version(2),
                changes: {},
              },
            },
            wake,
          ),
          await append(store, { ...create, profile: other }, wake),
        ];
      case "unknown-profile":
        return [
          await append(
            store,
            {
              ...create,
              profile: Schema.decodeUnknownSync(ProfileId)("unknown"),
            },
            wake,
          ),
        ];
      case "validation": {
        const graph: unknown = {
          ...initial,
          command: { kind: "ReplaceDependencies", id, blocker: missing },
        };
        const unsupported: AppendResult = await Reflect.apply(
          append,
          undefined,
          [store, graph, wake],
        );
        const command = {
          kind: "EditTask",
          id,
          expectedVersion: version(1),
          changes: { description: "x".repeat(32_768), depends_on: [missing] },
        } as const;
        return [
          await append(store, { ...initial, command }, wake),
          await append(
            store,
            {
              ...create,
              command: {
                ...create.command,
                id: Schema.decodeUnknownSync(TaskId)("x".repeat(201)),
              },
            },
            wake,
          ),
          await append(
            store,
            { ...create, command: { kind: "CreateTask", id, title: " " } },
            wake,
          ),
          unsupported,
        ];
      }
      case "duplicate":
        return [await append(store, create, wake)];
      case "wake-failure":
        return [
          await append(store, edit("Saved"), async () => {
            wake();
            throw new Error("Wake unavailable");
          }),
        ];
      case "fields": {
        const parseTime = Schema.decodeUnknownSync(TaskTime);
        const due_at = parseTime({
          kind: "instant",
          utc: occurredAt,
          time_zone: "America/Bogota",
        });
        const scheduled_at = parseTime({
          kind: "date",
          date: "2026-11-21",
        });
        return [
          await append(
            store,
            {
              ...initial,
              command: {
                kind: "EditTask",
                id,
                expectedVersion: version(1),
                changes: {
                  scheduled_at,
                  due_at,
                  title: "Edited",
                  description: "Summary",
                  energy: 4,
                  estimate_min: 25,
                  priority: "P1",
                  source: "agent",
                },
              },
            },
            wake,
          ),
          await append(
            store,
            {
              ...initial,
              command: {
                kind: "EditTask",
                id,
                expectedVersion: version(2),
                changes: { description: null, scheduled_at: null },
              },
            },
            wake,
          ),
        ];
      }
      default:
        throw new Error(`Unknown scenario: ${scenario}`);
    }
  };

  const result = await withStore(
    attempted,
    scenario === "generation-race" ? bumpAfterRollback : undefined,
  );
  return {
    result: result.map(summarize),
    wakes,
    reopened: await withStore((store) => read(store)),
  };
}

console.log(JSON.stringify(await main()));
