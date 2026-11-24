import type { ProfileId, Version } from "@todo/domain";
import type { Event, TaskAttemptRejected } from "@todo/domain/history";
import type { Actor } from "../authority/actor.ts";
import type { WriteLease } from "../sqlite/transactions.ts";

export function record(
  writer: WriteLease,
  actor: Actor,
  entry:
    | {
        readonly outcome: "committed";
        readonly profile: ProfileId;
        readonly event: typeof Event.Type;
        readonly fromVersion: Version | null;
        readonly toVersion: Version | null;
      }
    | {
        readonly outcome: "rejected";
        readonly refusal: {
          readonly profile: ProfileId | null;
          readonly fromVersion: Version | null;
          readonly reason: string;
          readonly event: TaskAttemptRejected;
        };
      },
) {
  const { profile, event, fromVersion } =
    entry.outcome === "committed" ? entry : entry.refusal;
  const { lastInsertRowid } = writer.run(
    `INSERT INTO op_log(actor, actor_kind, actor_label, profile, entity_version, event, from_version, to_version, outcome, reason)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    actor.id,
    actor.kind,
    actor.label ?? null,
    profile,
    event.entity_version,
    JSON.stringify(event),
    fromVersion,
    entry.outcome === "committed" ? entry.toVersion : null,
    entry.outcome,
    entry.outcome === "rejected" ? entry.refusal.reason : null,
  );
  const seq = Number(lastInsertRowid);
  if (!Number.isSafeInteger(seq) || seq <= 0)
    throw new Error("Invalid Operation log sequence");
  return seq;
}
