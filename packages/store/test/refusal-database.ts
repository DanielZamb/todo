import { Database } from "bun:sqlite";
import { createHash } from "node:crypto";
import {
  Instant,
  ProfileId,
  type TaskId,
  type TaskWriteCommand,
  Version,
} from "@todo/domain";
import { Schema } from "effect";
import {
  type AppendInput,
  type AppendResult,
  type AuthorizedAppendResult,
  applyTaskCommand,
} from "../src/append/append.ts";
import type { DependencyCommand } from "../src/append/command.ts";
import { record } from "../src/append/log.ts";
import { appendObservations } from "../src/append/observations.ts";
import { Refusal } from "../src/append/rejection.ts";
import { type Actor, namedActor } from "../src/authority/actor.ts";
import { hasProfileId } from "../src/authority/profiles.ts";
import { authorizationSpans } from "../src/authority/resolve.ts";
import { authorizeTaskWriter } from "../src/authority/task-write.ts";
import { scanCommitted } from "../src/feed/scan.ts";
import { migrate } from "../src/migrations/migrate.ts";
import { readTask, readVisibleTask } from "../src/projection/tasks.ts";
import { allHistory, readTaskHistory } from "../src/queries/task-history.ts";
import {
  Generation,
  generationOf,
  readPublicPosition,
} from "../src/sqlite/generation.ts";
import { storageMeasurements } from "../src/sqlite/measurements.ts";
import {
  inTransaction,
  type ReadLease,
  type WriteLease,
} from "../src/sqlite/transactions.ts";

const engine = {
  version: "3.54.1",
  sourceId:
    "2026-10-16 14:45:20 555e07ef33f69a0957d24d8e555b702464a131d6f1607f4c3c1e4551e8e6ca76",
};

const readActor = Schema.decodeUnknownSync(Schema.NonEmptyString);
const readEnvelope = Schema.decodeUnknownSync(
  Schema.Struct({
    profile: ProfileId,
    generation: Generation,
    occurredAt: Instant,
  }),
);

export const testCredential = `ses_${"a".repeat(64)}`;
export const testCredentialId = "cred-owner-1";
export const defaultInstant = Instant.make("2026-11-21T16:20:53.560Z");

export function createRefusalDatabase(
  profiles: readonly string[] = ["work", "personal", "refusals"],
) {
  const db = new Database(":memory:", { strict: true });
  db.exec("PRAGMA foreign_keys = ON; PRAGMA recursive_triggers = ON;");
  let migrating = true;
  let domainWriteAllowed = false;
  const purgeHistoryAllowed = false;
  if (!("function" in db) || typeof db.function !== "function") {
    throw new Error("Bun SQLite cannot register the domain write guard");
  }
  db.function("domain_write_allowed", () =>
    Number(migrating || domainWriteAllowed),
  );
  db.function("purge_history_allowed", () => Number(purgeHistoryAllowed));
  migrate(db, 0);
  migrating = false;

  const measurements = storageMeasurements(engine);

  function withWrite<A>(body: (lease: WriteLease) => A): A {
    domainWriteAllowed = true;
    try {
      return inTransaction(db, measurements, { mode: "write", body });
    } finally {
      domainWriteAllowed = false;
    }
  }

  function withRead<A>(body: (lease: ReadLease) => A): A {
    return inTransaction(db, measurements, { mode: "read", body });
  }

  const secretHash = createHash("sha256").update(testCredential).digest("hex");
  withWrite((writer) => {
    for (const id of profiles) {
      writer.run(
        "INSERT INTO profiles(id, name, created_at, updated_at) VALUES (?, ?, ?, ?)",
        id,
        id,
        defaultInstant,
        defaultInstant,
      );
    }
    writer.run(
      `INSERT INTO credentials(id, kind, secret_hash, name, profile, scope, created_at, expires_at, revoked_at)
       VALUES (?, 'session', ?, NULL, NULL, 'read-write', ?, '2026-12-31T00:00:00.000Z', NULL)`,
      testCredentialId,
      secretHash,
      defaultInstant,
    );
  });

  function executeCommand(
    input: Omit<AppendInput, "actor"> & {
      readonly command: TaskWriteCommand | DependencyCommand;
    },
    authority:
      | { readonly actor: Actor }
      | { readonly credential: string; readonly now?: () => number },
  ): AppendResult | AuthorizedAppendResult {
    const { command, observe } = input;
    let envelope: ReturnType<typeof readEnvelope>;
    try {
      envelope = readEnvelope(input);
      if ("actor" in authority) readActor(authority.actor.id);
    } catch (cause) {
      return { kind: "Failed", stage: "command", cause };
    }
    const { profile, generation, occurredAt } = envelope;
    const spans = appendObservations(observe);
    const authSpans = authorizationSpans(undefined);
    const authorize = (writer: WriteLease) =>
      "actor" in authority
        ? ({
            kind: "allowed",
            actor: authority.actor,
            profile: hasProfileId(writer, profile) ? profile : null,
          } as const)
        : authorizeTaskWriter(
            writer,
            authority.credential,
            profile,
            (authority.now ?? Date.now)(),
            authSpans.collect,
          );
    try {
      const written = withWrite((writer) => {
        const access = authorize(writer);
        if (access.kind !== "allowed") return access;
        return applyTaskCommand(writer, {
          actor: access.actor,
          activeProfile: access.profile,
          profile,
          generation,
          occurredAt,
          command,
          spans,
          includePosition:
            "credential" in authority ||
            input.includeOperationPosition === true,
        });
      });
      if (written.kind !== "applied") return written;
      return { ...written, kind: "Committed", wake: "not_requested" };
    } catch (cause) {
      if (!(cause instanceof Refusal))
        return { kind: "Failed", stage: "write", cause };
      try {
        return withWrite((writer): AuthorizedAppendResult => {
          const access = authorize(writer);
          if (access.kind !== "allowed") return access;
          if (generationOf(writer) !== cause.generation)
            throw new Error("Generation changed before refusal persistence");
          const seq = record(writer, access.actor, {
            outcome: "rejected",
            refusal: cause,
          });
          if (cause.reason !== "conflict")
            return {
              kind: "Refused",
              seq,
              reason: cause.reason,
              ...(cause.witness ? { dependency_error: cause.witness } : {}),
              ...(cause.responseMessage === undefined
                ? {}
                : { message: cause.responseMessage }),
            };
          const id =
            command.kind === "CreateTask" || command.kind === "CreateSeries"
              ? null
              : cause.event.task_id;
          const latest =
            id === null
              ? null
              : (command.kind === "EditSeries" ||
                  command.kind === "SkipOccurrence"
                  ? readTask
                  : readVisibleTask)(writer, profile, id);
          return {
            kind: "Conflict",
            seq,
            latest,
          };
        });
      } catch (refusalCause) {
        return { kind: "Failed", stage: "refusal", cause: refusalCause };
      }
    } finally {
      spans.deliver();
      authSpans.deliver();
    }
  }

  return {
    db,
    profile: ProfileId.make(profiles[0] ?? "work"),
    bumpGeneration(generation = 2) {
      withWrite((writer) => {
        writer.run(
          "UPDATE store_state SET generation = ? WHERE singleton = 1",
          generation,
        );
      });
    },
    inWriteLease<A>(body: (lease: WriteLease) => A): A {
      return withWrite(body);
    },
    inReadLease<A>(body: (lease: ReadLease) => A): A {
      return withRead(body);
    },
    runTaskCommand(input: AppendInput) {
      return executeCommand(input, { actor: namedActor(input.actor) });
    },
    runAuthorizedCommand(
      input: Omit<AppendInput, "actor"> & {
        readonly credential?: string;
        readonly now?: () => number;
      },
    ) {
      return executeCommand(input, {
        credential: input.credential ?? testCredential,
        now: input.now ?? (() => Date.parse(input.occurredAt)),
      });
    },
    readHistory(profile: ProfileId, id: TaskId) {
      return withRead((lease) => readTaskHistory(lease, profile, id));
    },
    readAllOpLog() {
      return withRead((lease) => allHistory(lease));
    },
    readCommittedFeed(profile: ProfileId, after = 0, through = 10_000) {
      return withRead((lease) => scanCommitted(lease, profile, after, through));
    },
    snapshotState() {
      return withRead((lease) => ({
        tasks: lease.all(
          "SELECT id, profile_id, version, payload FROM tasks ORDER BY profile_id, id",
        ),
        edges: lease.all(
          "SELECT profile_id, dependent_id, blocker_id FROM task_dependencies ORDER BY profile_id, dependent_id, blocker_id",
        ),
        series: lease.all(
          "SELECT id, profile_id, version, payload FROM series ORDER BY profile_id, id",
        ),
        generation: generationOf(lease),
        position: readPublicPosition(lease, 1),
      }));
    },
    close() {
      db.close(true);
    },
  };
}

export const v = (n: number) => Version.make(n);
