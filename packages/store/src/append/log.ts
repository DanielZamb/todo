import type { ProfileId, Version } from "@todo/domain";
import type { WriteLease } from "../sqlite/transactions.ts";
import type { TaskEvent } from "./facts.ts";
import type { Refusal } from "./rejection.ts";

export function record(
  writer: WriteLease,
  actor: string,
  entry:
    | {
        readonly outcome: "committed";
        readonly profile: ProfileId;
        readonly event: TaskEvent;
        readonly fromVersion: Version | null;
        readonly toVersion: Version;
      }
    | {
        readonly outcome: "rejected";
        readonly refusal: Pick<
          Refusal,
          "profile" | "event" | "fromVersion" | "reason"
        >;
      },
) {
  const { profile, event, fromVersion } =
    entry.outcome === "committed" ? entry : entry.refusal;
  const { lastInsertRowid } = writer.run(
    `INSERT INTO op_log(actor, profile, entity_version, event, from_version, to_version, outcome, reason)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    actor,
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
