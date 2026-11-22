import type { Database } from "bun:sqlite";
import type { Instant } from "@todo/domain";
import { DatabaseRestored } from "@todo/domain/history";
import { Schema } from "effect";
import { restoreActor } from "../authority/actor.ts";
import { SnapshotRefusal } from "../snapshots/refusal.ts";
import type { StorageMeasurements } from "./measurements.ts";
import { inTransaction } from "./transactions.ts";

// Credentials, the owner passphrase and the generation counters are not
// point-in-time data: a Restore keeps the live rows.
const kept = new Set(["store_state", "owner", "credentials"]);
const quote = (name: string) => `"${name.replaceAll('"', '""')}"`;
const encodeRestored = Schema.encodeSync(DatabaseRestored);

export interface ContentReplacement {
  /** A private, closed, current-schema copy of the Snapshot to restore. */
  readonly stage: string;
  readonly snapshot: string;
  /** The identity the public generation takes. */
  readonly generation: string;
  readonly occurred_at: Instant;
}

type Row = Record<string, unknown>;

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
  writer.prepare("ATTACH DATABASE ? AS restore_source").run(input.stage);
  try {
    return inTransaction(writer, measurements, {
      mode: "write",
      body: () => replace(writer, input),
    });
  } finally {
    writer.exec("DETACH DATABASE restore_source");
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
  for (const table of replaced) writer.exec(`DELETE FROM ${quote(table)}`);
  for (const table of replaced) {
    const columns = writer
      .query<{ name: string; hidden: number }, []>(
        `PRAGMA table_xinfo(${quote(table)})`,
      )
      .all()
      .filter((column) => column.hidden === 0)
      .map((column) => quote(column.name))
      .join(",");
    writer.exec(
      `INSERT INTO ${quote(table)} (${columns}) SELECT ${columns} FROM restore_source.${quote(table)}`,
    );
  }
  writer.exec(
    "DELETE FROM sqlite_sequence; INSERT INTO sqlite_sequence SELECT * FROM restore_source.sqlite_sequence;",
  );
  // A Token for a Profile the Snapshot lacks cannot be used.
  writer.exec(
    "DELETE FROM credentials WHERE profile IS NOT NULL AND profile NOT IN (SELECT id FROM profiles)",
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
