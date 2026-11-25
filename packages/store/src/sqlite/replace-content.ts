import type { Database } from "bun:sqlite";
import type { Instant } from "@todo/domain";
import { DatabaseRestored } from "@todo/domain/history";
import { Schema } from "effect";
import { restoreActor } from "../authority/actor.ts";
import { liveProfile } from "../authority/profiles.ts";
import { SnapshotRefusal } from "../snapshots/refusal.ts";
import type { StorageMeasurements } from "./measurements.ts";
import { inTransaction } from "./transactions.ts";

// Credentials, the owner passphrase and the generation counters are not
// point-in-time data: a Restore keeps the live rows.
const kept = new Set(["store_state", "owner", "credentials"]);
const explicitlyHandled = new Set([
  "task_dependencies",
  "task_history",
  "tasks",
  "projects",
  "tags",
  "op_log",
  "profiles",
]);
const quote = (name: string) => `"${name.replaceAll('"', '""')}"`;
const encodeRestored = Schema.encodeSync(DatabaseRestored);

export interface ContentReplacement {
  /** A private, closed, current-schema Snapshot or stage copy to restore. */
  readonly stage: string;
  readonly snapshot: string;
  /** The identity the public generation takes. */
  readonly generation: string;
  readonly occurred_at: Instant;
}

type Row = Record<string, unknown>;

function nonHiddenColumns(writer: Database, table: string): readonly string[] {
  return writer
    .query<{ name: string; hidden: number }, []>(
      `PRAGMA table_xinfo(${quote(table)})`,
    )
    .all()
    .filter((column) => column.hidden === 0)
    .map((column) => column.name);
}

function copyTableRows(writer: Database, table: string) {
  const columns = nonHiddenColumns(writer, table).map(quote).join(",");
  writer.exec(
    `INSERT INTO ${quote(table)} (${columns}) SELECT ${columns} FROM restore_source.${quote(table)}`,
  );
}

/**
 * Swap-safe two-step differential sync for tables carrying secondary UNIQUE
 * constraints (`tasks.external_id`, `projects(profile_id, name)`,
 * `tags(profile_id, name)`, `profiles`). Deleting every removed or changed
 * row BEFORE inserting missing or changed rows prevents transient UNIQUE
 * collisions when two rows swap values (which `ON CONFLICT DO UPDATE` hits).
 */
function diffSwapSafeById(writer: Database, table: string) {
  const columns = nonHiddenColumns(writer, table);
  const t = quote(table);
  const nonId = columns.filter((col) => col !== "id");
  const diffClause =
    nonId.length === 0
      ? "0"
      : nonId
          .map((col) => `${t}.${quote(col)} IS NOT s.${quote(col)}`)
          .join(" OR ");
  writer.exec(
    `DELETE FROM ${t}
     WHERE NOT EXISTS (SELECT 1 FROM restore_source.${t} s WHERE s."id" = ${t}."id")
        OR EXISTS (SELECT 1 FROM restore_source.${t} s WHERE s."id" = ${t}."id" AND (${diffClause}))`,
  );
  const cols = columns.map(quote).join(",");
  const selectCols = columns.map((col) => `s.${quote(col)}`).join(",");
  writer.exec(
    `INSERT INTO ${t} (${cols})
     SELECT ${selectCols} FROM restore_source.${t} s
     WHERE NOT EXISTS (SELECT 1 FROM ${t} m WHERE m."id" = s."id")`,
  );
}

function diffExactOpLog(writer: Database) {
  const columns = nonHiddenColumns(writer, "op_log");
  const cols = columns.map(quote).join(",");
  const nonSeq = columns.filter((col) => col !== "seq");
  const setClause = nonSeq
    .map((col) => `${quote(col)} = excluded.${quote(col)}`)
    .join(", ");
  const whereClause = nonSeq
    .map((col) => `"op_log".${quote(col)} IS NOT excluded.${quote(col)}`)
    .join(" OR ");
  writer.exec(
    `DELETE FROM "op_log" WHERE NOT EXISTS (SELECT 1 FROM restore_source."op_log" s WHERE s."seq" = "op_log"."seq")`,
  );
  writer.exec(
    `INSERT INTO "op_log" (${cols}) SELECT ${cols} FROM restore_source."op_log"
     WHERE true ON CONFLICT("seq") DO UPDATE SET ${setClause}
     WHERE ${whereClause}`,
  );
}

/**
 * Replaces every table's content with the stage's, in the live Writer
 * connection and one transaction, so a refusal or a fault rolls back all of
 * it, triggers included. The file keeps its identity: no connection can write
 * a discarded database. ATTACH cannot run inside a transaction, so it brackets
 * the transaction. The caller holds the Writer and the domain write guard.
 */
export function replaceContent(
  writer: Database,
  measurements: StorageMeasurements,
  input: ContentReplacement,
) {
  const rawCache = writer
    .query<unknown[], []>("PRAGMA cache_size")
    .values()[0]?.[0];
  const rawTemp = writer
    .query<unknown[], []>("PRAGMA temp_store")
    .values()[0]?.[0];
  const priorCache =
    typeof rawCache === "number" && Number.isSafeInteger(rawCache)
      ? rawCache
      : -2000;
  const priorTemp =
    typeof rawTemp === "number" && Number.isSafeInteger(rawTemp) ? rawTemp : 0;
  let attached = false;
  writer.exec("PRAGMA cache_size = -65536; PRAGMA temp_store = MEMORY;");
  try {
    writer.prepare("ATTACH DATABASE ? AS restore_source").run(input.stage);
    attached = true;
    return inTransaction(writer, measurements, {
      mode: "write",
      body: () => replace(writer, input),
    });
  } finally {
    try {
      if (attached) writer.exec("DETACH DATABASE restore_source");
    } finally {
      writer.exec(
        `PRAGMA cache_size = ${priorCache}; PRAGMA temp_store = ${priorTemp};`,
      );
    }
  }
}

function replace(writer: Database, input: ContentReplacement) {
  const names = (source: string) =>
    writer
      .query<Row, []>(
        `SELECT name FROM ${source}.sqlite_schema
         WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name`,
      )
      .all()
      .map((row) => String(row.name));
  const tables = names("main");
  if (JSON.stringify(tables) !== JSON.stringify(names("restore_source")))
    throw new SnapshotRefusal(
      "invalid_snapshot",
      "Snapshot does not match the current schema",
    );
  const triggers = writer
    .query<{ name: string; sql: string }, []>(
      "SELECT name, sql FROM sqlite_schema WHERE type = 'trigger' ORDER BY rowid",
    )
    .all();
  const live = writer
    .query<{ generation: number }, []>(
      "SELECT generation FROM store_state WHERE singleton = 1",
    )
    .get();
  if (!live) throw new Error("Missing store state");

  writer.exec("PRAGMA defer_foreign_keys = ON");
  for (const trigger of triggers)
    writer.exec(`DROP TRIGGER ${quote(trigger.name)}`);
  const replaced = tables.filter((table) => !kept.has(table));
  const remaining = replaced.filter((table) => !explicitlyHandled.has(table));
  const tableSet = new Set(replaced);

  if (tableSet.has("task_dependencies"))
    writer.exec(`DELETE FROM "task_dependencies"`);
  if (tableSet.has("task_history"))
    writer.exec(
      `DELETE FROM "task_history" WHERE NOT EXISTS (SELECT 1 FROM restore_source."task_history" s WHERE s."profile" = "task_history"."profile" AND s."task_id" = "task_history"."task_id" AND s."seq" = "task_history"."seq")`,
    );
  for (const table of ["tasks", "projects", "tags"] as const) {
    if (tableSet.has(table)) diffSwapSafeById(writer, table);
  }
  if (tableSet.has("task_dependencies"))
    copyTableRows(writer, "task_dependencies");
  if (tableSet.has("op_log")) diffExactOpLog(writer);
  if (tableSet.has("task_history")) {
    const cols = nonHiddenColumns(writer, "task_history").map(quote).join(",");
    writer.exec(
      `INSERT OR IGNORE INTO "task_history" (${cols}) SELECT ${cols} FROM restore_source."task_history"`,
    );
  }
  for (const table of remaining) {
    writer.exec(`DELETE FROM ${quote(table)}`);
    copyTableRows(writer, table);
  }
  if (tableSet.has("profiles")) diffSwapSafeById(writer, "profiles");
  writer.exec(
    "DELETE FROM sqlite_sequence; INSERT INTO sqlite_sequence SELECT * FROM restore_source.sqlite_sequence;",
  );
  // A Token for a Profile the Snapshot lacks or has deleted cannot be used.
  writer.exec(
    `DELETE FROM credentials WHERE profile IS NOT NULL AND profile NOT IN (SELECT id FROM profiles WHERE ${liveProfile})`,
  );
  const generation = live.generation + 1;
  writer
    .prepare(
      "UPDATE store_state SET generation = ?, public_generation = ? WHERE singleton = 1",
    )
    .run(generation, input.generation);
  for (const trigger of triggers) writer.exec(trigger.sql);
  const seq = Number(
    writer
      .prepare(
        `INSERT INTO op_log(actor, actor_kind, actor_label, profile, entity_version, event, outcome)
         VALUES (?, ?, NULL, NULL, 1, ?, 'committed')`,
      )
      .run(
        restoreActor.id,
        restoreActor.kind,
        JSON.stringify(
          encodeRestored({
            kind: "DatabaseRestored",
            entity_version: 1,
            occurred_at: input.occurred_at,
            generation: input.generation,
            snapshot_id: input.snapshot,
          }),
        ),
      ).lastInsertRowid,
  );
  if (writer.query("PRAGMA foreign_key_check").all().length)
    throw new SnapshotRefusal(
      "invalid_snapshot",
      "Restored Snapshot violates foreign keys",
    );
  return { seq, generation };
}
