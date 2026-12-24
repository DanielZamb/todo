import { Database, type SQLQueryBindings } from "bun:sqlite";
import type { ReadLease } from "../src/sqlite/transactions.ts";

/**
 * A small database for the free tests of the Diagnostics reads: plain SQLite in
 * memory, with only the tables and columns those reads touch, shaped like the
 * migrations (`packages/store/src/migrations`). It is not the Store: the
 * packaged `store-diagnostic-reads-runtime` fixture runs the same reads against
 * the real schema, and is the authority if the two ever differ.
 */
export function diagnosticDatabase() {
  const db = new Database(":memory:");
  db.exec(`
    CREATE TABLE profiles (id TEXT PRIMARY KEY NOT NULL, name TEXT NOT NULL);
    CREATE TABLE tasks (
      id TEXT PRIMARY KEY NOT NULL,
      profile_id TEXT NOT NULL,
      payload TEXT NOT NULL,
      version INTEGER GENERATED ALWAYS AS (json_extract(payload, '$.version')) VIRTUAL
    );
    CREATE TABLE projects (id TEXT PRIMARY KEY NOT NULL, profile_id TEXT NOT NULL, name TEXT NOT NULL);
    CREATE TABLE tags (id TEXT PRIMARY KEY NOT NULL, profile_id TEXT NOT NULL, name TEXT NOT NULL);
    CREATE TABLE series (id TEXT PRIMARY KEY NOT NULL, profile_id TEXT NOT NULL, payload TEXT NOT NULL);
    CREATE TABLE op_log (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      actor TEXT NOT NULL,
      profile TEXT,
      entity_version INTEGER NOT NULL,
      event TEXT NOT NULL,
      outcome TEXT NOT NULL,
      reason TEXT
    );
    CREATE TABLE task_history (
      profile TEXT NOT NULL,
      task_id TEXT NOT NULL,
      seq INTEGER NOT NULL,
      PRIMARY KEY (profile, task_id, seq)
    ) WITHOUT ROWID;
  `);
  const lease: ReadLease = Object.freeze({
    all(sql: string, ...bindings: SQLQueryBindings[]) {
      if (!/^\s*SELECT\b/i.test(sql))
        throw new Error("Statement is outside the SQLite lease contract");
      return db.query(sql).all(...bindings);
    },
    measureRead: <A>(_phase: unknown, run: () => A) => run(),
    recordRead: () => undefined,
  }) as ReadLease;
  return {
    db,
    lease,
    profile(id: string, name = id) {
      db.query("INSERT INTO profiles (id, name) VALUES (?, ?)").run(id, name);
    },
    task(id: string, profile: string, fields: Record<string, unknown> = {}) {
      const payload = {
        id,
        profile_id: profile,
        version: 1,
        title: `Task ${id}`,
        status: "open",
        deleted_at: null,
        due_at: null,
        scheduled_at: null,
        attachments: [],
        ...fields,
      };
      db.query(
        "INSERT INTO tasks (id, profile_id, payload) VALUES (?, ?, ?)",
      ).run(id, profile, JSON.stringify(payload));
    },
    project(id: string, profile: string) {
      db.query(
        "INSERT INTO projects (id, profile_id, name) VALUES (?, ?, ?)",
      ).run(id, profile, id);
    },
    tag(id: string, profile: string) {
      db.query("INSERT INTO tags (id, profile_id, name) VALUES (?, ?, ?)").run(
        id,
        profile,
        id,
      );
    },
    series(id: string, profile: string) {
      db.query(
        "INSERT INTO series (id, profile_id, payload) VALUES (?, ?, ?)",
      ).run(id, profile, JSON.stringify({ id, profile_id: profile }));
    },
    /** One Operation log row, with the Task keys that History finds it by. */
    operation(
      event: Record<string, unknown>,
      options: {
        outcome?: "committed" | "rejected";
        profile?: string | null;
        taskIds?: readonly string[];
      } = {},
    ) {
      const outcome = options.outcome ?? "committed";
      const profile = options.profile === undefined ? null : options.profile;
      const { lastInsertRowid } = db
        .query(
          "INSERT INTO op_log (actor, profile, entity_version, event, outcome, reason) VALUES ('scheduler', ?, 1, ?, ?, ?)",
        )
        .run(
          profile,
          JSON.stringify(event),
          outcome,
          outcome === "rejected" ? "rejected" : null,
        );
      const seq = Number(lastInsertRowid);
      if (profile !== null)
        for (const taskId of options.taskIds ?? [])
          db.query(
            "INSERT INTO task_history (profile, task_id, seq) VALUES (?, ?, ?)",
          ).run(profile, taskId, seq);
      return seq;
    },
  };
}
