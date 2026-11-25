import type { Database } from "bun:sqlite";
import { lstatSync, readFileSync } from "node:fs";
import { Profile, type ProfileId, TaskId } from "@todo/domain";
import { Schema } from "effect";
import { hexKey } from "../attachments/purge-cleanup.ts";
import { MigrationRefusal } from "./types.ts";

const decodeProfile = Schema.decodeUnknownSync(Profile);
const decodeTaskIds = Schema.decodeUnknownSync(Schema.Array(TaskId));
const hexHash64 = /^[0-9a-f]{64}$/u;

export interface SourceOpRow {
  readonly seq: number;
  readonly actor: string;
  readonly profile: ProfileId | null;
  readonly entity_version: number;
  readonly event: string;
  readonly from_version: number | null;
  readonly to_version: number | null;
  readonly outcome: "committed" | "rejected";
  readonly reason: string | null;
}

export interface SourceOwnerRow {
  readonly singleton: number;
  readonly passphrase_hash: string;
}

export interface SourceCredentialRow {
  readonly id: string;
  readonly kind: string;
  readonly secret_hash: string;
  readonly name: string | null;
  readonly profile: string | null;
  readonly scope: string;
  readonly created_at: string;
  readonly expires_at: string;
  readonly revoked_at: string | null;
}

export function registerGuards(
  db: Database,
  allowDomain: () => boolean,
  allowPurge: () => boolean,
) {
  if (!("function" in db) || typeof db.function !== "function") {
    throw new Error("Bun SQLite cannot register SQLite write guards");
  }
  db.function("domain_write_allowed", () => Number(allowDomain()));
  db.function("purge_history_allowed", () => Number(allowPurge()));
}

export function parseSourcePurgedJson(path: string): readonly TaskId[] {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat) return [];
  if (stat.isSymbolicLink() || !stat.isFile()) {
    throw new MigrationRefusal(
      "source_invalid",
      `Source purged.json must be a regular non-symlink file: ${path}`,
      2,
    );
  }
  try {
    const raw = readFileSync(path, "utf8");
    return decodeTaskIds(JSON.parse(raw));
  } catch (error) {
    throw new MigrationRefusal(
      "source_invalid",
      `Source purged.json is damaged or invalid: ${path}`,
      2,
      { cause: error },
    );
  }
}

export function validateAndReadSourceData(sourceDb: Database) {
  const profiles = sourceDb
    .query("SELECT id, name, created_at, updated_at FROM profiles ORDER BY id")
    .all()
    .map((row) => decodeProfile(row));
  const profileSet = new Set<string>(profiles.map((p) => p.id));

  const deletions = sourceDb
    .query<{ profile: string; deleted_at: string }, []>(
      "SELECT profile, deleted_at FROM profile_deletions ORDER BY profile",
    )
    .all();

  const owners = sourceDb
    .query<SourceOwnerRow, []>(
      "SELECT singleton, passphrase_hash FROM owner ORDER BY singleton",
    )
    .all();
  if (owners.length > 1) {
    throw new MigrationRefusal(
      "source_invalid",
      `Expected at most 1 owner row, found ${owners.length}`,
      2,
    );
  }
  for (const owner of owners) {
    if (
      owner.singleton !== 1 ||
      typeof owner.passphrase_hash !== "string" ||
      !owner.passphrase_hash.startsWith("$argon2id$")
    ) {
      throw new MigrationRefusal(
        "source_invalid",
        "Source owner passphrase_hash does not match $argon2id$ requirement",
        2,
      );
    }
  }

  const credentials = sourceDb
    .query<SourceCredentialRow, []>(
      `SELECT id, kind, secret_hash, name, profile, scope, created_at, expires_at, revoked_at
       FROM credentials ORDER BY id`,
    )
    .all();
  const tokens: SourceCredentialRow[] = [];
  let sessionsOmitted = 0;
  const deletedSet = new Set(deletions.map((d) => d.profile));
  for (const row of credentials) {
    if (!hexHash64.test(row.secret_hash)) {
      throw new MigrationRefusal(
        "source_invalid",
        `Source credential ${row.id} secret_hash is not 64 lowercase hex chars`,
        2,
      );
    }
    if (row.profile !== null && !profileSet.has(row.profile)) {
      throw new MigrationRefusal(
        "source_invalid",
        `Source credential ${row.id} references unknown profile ${row.profile}`,
        2,
      );
    }
    if (row.kind === "session") {
      sessionsOmitted++;
      continue;
    }
    if (row.kind !== "token" || !row.name || row.name.length === 0) {
      throw new MigrationRefusal(
        "source_invalid",
        `Source token ${row.id} has invalid kind or empty name`,
        2,
      );
    }
    if (
      row.profile !== null &&
      deletedSet.has(row.profile) &&
      row.revoked_at === null
    ) {
      throw new MigrationRefusal(
        "source_invalid",
        `Source token ${row.id} for deleted profile ${row.profile} is unrevoked`,
        2,
      );
    }
    tokens.push(row);
  }

  const opRows = sourceDb
    .query<SourceOpRow, []>(
      `SELECT seq, actor, profile, entity_version, event, from_version, to_version, outcome, reason
       FROM op_log ORDER BY seq`,
    )
    .all();

  const committedDeleted = new Map<string, string>();
  const opPurgedIds = new Set<TaskId>();
  for (let i = 0; i < opRows.length; i++) {
    const row = opRows[i];
    if (!row) continue;
    if (row.outcome === "committed" && row.reason !== null) {
      throw new MigrationRefusal(
        "source_invalid",
        `Committed op_log seq=${row.seq} has non-null reason`,
        2,
      );
    }
    if (
      row.outcome === "rejected" &&
      (row.reason === null || row.reason.length === 0)
    ) {
      throw new MigrationRefusal(
        "source_invalid",
        `Rejected op_log seq=${row.seq} has missing/empty reason (violates rewrite STRICT check)`,
        2,
      );
    }
    const parsed = JSON.parse(row.event) as Record<string, unknown>;
    if (parsed.entity_version !== row.entity_version) {
      throw new MigrationRefusal(
        "source_invalid",
        `Source op_log seq=${row.seq} entity_version column mismatch`,
        2,
      );
    }
    if (row.outcome === "committed") {
      if (parsed.kind === "ProfileDeleted" && row.profile !== null) {
        committedDeleted.set(row.profile, String(parsed.occurred_at));
      } else if (
        parsed.kind === "TaskPurged" &&
        typeof parsed.task_id === "string"
      ) {
        opPurgedIds.add(parsed.task_id as TaskId);
      } else if (
        parsed.kind === "TaskHistoryRedacted" &&
        parsed.original_kind === "TaskPurged" &&
        Array.isArray(parsed.task_ids)
      ) {
        for (const tid of parsed.task_ids) {
          if (typeof tid === "string") opPurgedIds.add(tid as TaskId);
        }
      } else if (parsed.kind === "TaskMovedOut") {
        const next = opRows[i + 1];
        const nextParsed = next
          ? (JSON.parse(next.event) as Record<string, unknown>)
          : null;
        const depTask = parsed.task as Record<string, unknown> | undefined;
        const arrTask = nextParsed?.task as Record<string, unknown> | undefined;
        if (
          !next ||
          next.seq !== row.seq + 1 ||
          next.outcome !== "committed" ||
          next.actor !== row.actor ||
          next.profile === row.profile ||
          !nextParsed ||
          nextParsed.kind !== "TaskMovedIn" ||
          nextParsed.move_id !== parsed.move_id ||
          nextParsed.original_seq !== parsed.original_seq ||
          nextParsed.occurred_at !== parsed.occurred_at ||
          arrTask?.id !== depTask?.id
        ) {
          throw new MigrationRefusal(
            "source_invalid",
            `Committed TaskMovedOut at seq=${row.seq} lacks matching contiguous TaskMovedIn at seq=${row.seq + 1}`,
            2,
          );
        }
      }
    }
  }

  // Verify profile_deletions equals committed ProfileDeleted set
  if (deletions.length !== committedDeleted.size) {
    throw new MigrationRefusal(
      "source_invalid",
      `Source profile_deletions (${deletions.length}) mismatches ProfileDeleted rows (${committedDeleted.size})`,
      2,
    );
  }
  for (const d of deletions) {
    if (committedDeleted.get(d.profile) !== d.deleted_at) {
      throw new MigrationRefusal(
        "source_invalid",
        `Source profile_deletions mismatch for profile ${d.profile}`,
        2,
      );
    }
  }

  const sqliteSeq =
    sourceDb
      .query<{ seq: number }, []>(
        "SELECT seq FROM sqlite_sequence WHERE name = 'op_log'",
      )
      .get()?.seq ?? 0;

  const restoredRow = sourceDb
    .query<{ generation: string }, []>(
      `SELECT json_extract(event, '$.generation') AS generation
       FROM op_log
       WHERE profile IS NULL AND actor = 'snapshot-restore'
         AND outcome = 'committed'
         AND json_extract(event, '$.kind') = 'DatabaseRestored'
       ORDER BY seq DESC LIMIT 1`,
    )
    .get();
  const publicGeneration = restoredRow?.generation ?? "initial";

  const cleanupRows = sourceDb
    .query<{ profile_id: string; task_id: string }, []>(
      "SELECT profile_id, task_id FROM attachment_cleanup",
    )
    .all();
  const c15CleanupPairs = new Set(
    cleanupRows.map((r) => `${hexKey(r.profile_id)}/${hexKey(r.task_id)}`),
  );

  return {
    profiles,
    owners,
    tokens,
    sessionsOmitted,
    opRows,
    opPurgedIds,
    sqliteSeq,
    publicGeneration,
    c15CleanupPairs,
  };
}

export type SourceData = ReturnType<typeof validateAndReadSourceData>;
