import { Instant } from "@todo/domain";
import {
  boundDiagnostics,
  type DiagnosticObservations,
  DiagnosticOperationType,
  type DiagnosticsSnapshot,
} from "@todo/profiler";
import type {
  DiagnosticFacts,
  RecentOperation,
  SnapshotFacts,
} from "@todo/store";
import { Schema } from "effect";
import type { ClientRow } from "./clients.ts";
import type { ErrorRow } from "./rings.ts";

const isOperationType = Schema.is(DiagnosticOperationType);

const instant = (time: number) => Instant.make(new Date(time).toISOString());

/**
 * Everything one `GET /diagnostics` reads from the store, taken in one cut: the
 * shape the store's `readDiagnosticFacts` returns.
 */
export type StoreFacts = DiagnosticFacts;
export type { SnapshotFacts };

/** What the server itself knows: its clock, its rings and its streams. */
export interface ServerFacts {
  /** Wall-clock milliseconds. */
  readonly now: number;
  readonly runtime: {
    readonly version: string;
    readonly started_at: number;
    readonly uptime_seconds: number;
    readonly memory_bytes: number;
  };
  readonly clients: readonly ClientRow[];
  readonly errors: readonly ErrorRow[];
  readonly latency: DiagnosticsSnapshot["latency"];
  readonly observations: DiagnosticObservations;
  readonly throughput: readonly number[];
  readonly nextWakeAt: number | null;
  readonly lastUsed: (id: string) => number | null;
  readonly profiler?: DiagnosticsSnapshot["profiler"] | undefined;
}

/**
 * The Diagnostics snapshot from what was read, before it is cut to its byte
 * budget. What a list left out at the store's own limits (128 Profiles,
 * Entities and credentials) is already counted in `omitted`; the byte bound
 * adds to the counts. A kind of operation this snapshot does not name is
 * `Unknown`, so one odd row cannot fail the whole read.
 */
export function assembleDiagnostics(
  store: StoreFacts,
  server: ServerFacts,
): DiagnosticsSnapshot {
  const operation = (row: RecentOperation) => ({
    seq: row.seq,
    type: isOperationType(row.type) ? row.type : ("Unknown" as const),
    profile: row.profile,
    outcome: row.outcome,
    time: row.time,
  });
  const reminder = store.lastReminderFired;
  return {
    ...(server.profiler ? { profiler: server.profiler } : {}),
    generated_at: instant(server.now),
    poll_interval_ms: 1000,
    runtime: {
      version: server.runtime.version,
      started_at: instant(server.runtime.started_at),
      uptime_seconds: server.runtime.uptime_seconds,
      memory_bytes: server.runtime.memory_bytes,
    },
    profiles: store.profiles.active.map(({ id, name }) => ({ id, name })),
    deleted_profiles: store.profiles.deleted.map(({ id, name }) => ({
      id,
      name,
    })),
    storage: {
      database_bytes: store.bytes.database_bytes,
      wal_bytes: store.bytes.wal_bytes,
      snapshot_bytes: store.snapshots.reduce((sum, { size }) => sum + size, 0),
      external_id_tasks: store.attachments.external_id_tasks,
      attachments: store.attachments.attachments,
      attachment_store_bytes: store.bytes.attachment_store_bytes,
      last_snapshot: store.snapshots[0]
        ? {
            id: store.snapshots[0].id,
            created_at: store.snapshots[0].created_at,
            seq: store.snapshots[0].seq,
            size: store.snapshots[0].size,
            schema_version: store.snapshots[0].schema_version,
          }
        : null,
      restore_generation: store.generation,
      journal_pending: store.journalPending,
      tables: store.tables.map(({ name, count }) => ({ name, count })),
      entities: store.entities.profiles.map((row) => ({ ...row })),
    },
    operations: {
      total: store.counts.total,
      committed: store.counts.committed,
      rejected: store.counts.rejected,
      window_seconds: 60,
      per_second: store.lastMinute / 60,
      samples: [...server.throughput],
      recent: store.recent.map(operation),
    },
    clients: server.clients.map((client) => ({
      id: client.id,
      profile: client.profile,
      kind: client.kind,
      connected_since: instant(client.connected_since),
      last_event_id: client.last_event_id,
    })),
    credentials: store.credentials.credentials.map((credential) => {
      const used = server.lastUsed(credential.id);
      return {
        ...credential,
        last_used_at: used === null ? null : instant(used),
      };
    }),
    errors: server.errors.map(({ id, at, code, route }) => ({
      id,
      time: instant(at),
      code,
      route,
    })),
    latency: server.latency,
    scheduler: {
      next_wake_at:
        server.nextWakeAt === null ? null : instant(server.nextWakeAt),
      pending_reminders: store.pendingReminders,
      last_reminder_fired: reminder
        ? {
            seq: reminder.seq,
            type: "ReminderFired",
            profile: reminder.profile,
            outcome: "committed",
            time: reminder.time,
          }
        : null,
    },
    omitted: {
      profiles: store.profiles.omittedActive,
      deleted_profiles: store.profiles.omittedDeleted,
      entities: store.entities.omitted,
      credentials: Math.max(
        0,
        store.credentials.total - store.credentials.credentials.length,
      ),
    },
  };
}

/** The snapshot as `GET /diagnostics` answers: assembled, then cut to its byte budget. */
export function buildDiagnostics(
  store: StoreFacts,
  server: ServerFacts,
): DiagnosticsSnapshot {
  return boundDiagnostics(
    assembleDiagnostics(store, server),
    server.observations,
  );
}
