import { unlinkSync } from "node:fs";
import {
  type DeleteTaskCommand,
  decideProfileDeletion,
  type Instant,
  type Profile,
  type ProfileDeletionRefusalCode,
  type ProfileId,
  profileDeletionSnapshotReason,
} from "@todo/domain";
import { credentialActor } from "../authority/actor.ts";
import { authRejected } from "../authority/audit.ts";
import {
  type AuthorityOptions,
  type AuthRefusal,
  instant,
} from "../authority/model.ts";
import { hasProfileId } from "../authority/profiles.ts";
import {
  auditReadRefusal,
  authorizationSpans,
  resolveAuthority,
} from "../authority/resolve.ts";
import { readVisibleTask } from "../projection/tasks.ts";
import { clearStoreSnapshotCache } from "../queries/profile-snapshot-cache.ts";
import { generationOf, readPublicPosition } from "../sqlite/generation.ts";
import { createOwnerSnapshot } from "../sqlite/owner-snapshot.ts";
import { type Store, withSnapshotWriter } from "../sqlite/store.ts";
import type { ReadLease, WriteLease } from "../sqlite/transactions.ts";
import { applyTaskCommand } from "./append.ts";
import { type AppendObserver, appendObservations } from "./observations.ts";
import { readProfileDeletionFacts } from "./profile-deletion-facts.ts";
import {
  recordProfileDeleted,
  recordProfileDeletionRejected,
} from "./profile-deletion-log.ts";

export interface ProfileDeletionOptions {
  readonly with_tasks: boolean;
  readonly dry_run: boolean;
}

interface Report {
  readonly generated_at: Instant;
  readonly profile: Profile;
  readonly dry_run: boolean;
  readonly tasks_affected: number;
  readonly sessions_revoked: 0;
  readonly access_tokens_revoked: number;
}

export type ProfileDeletionResult =
  | AuthRefusal
  | {
      readonly kind: "refused";
      readonly code: ProfileDeletionRefusalCode;
      readonly message: string;
      readonly generated_at: Instant;
      readonly visible_task_count: number;
    }
  | { readonly kind: "preview"; readonly report: Report }
  | {
      readonly kind: "deleted";
      readonly report: Report & {
        readonly operation_position: ReturnType<typeof readPublicPosition>;
      };
    };

const access = { kind: "owner" } as const;

function decide(
  reader: ReadLease,
  profile: ProfileId,
  { with_tasks }: ProfileDeletionOptions,
) {
  const read = readProfileDeletionFacts(reader, profile, with_tasks);
  return { ...read, decision: decideProfileDeletion(read.facts) };
}

/**
 * Deletes a Profile for the Owner. A dry run reads and reports. Otherwise one
 * Writer transaction authorizes, decides, takes the Snapshot "before Profile
 * delete <name>" while holding the Writer (so the Snapshot is exactly the state
 * the deletion changes), deletes each visible Task through the ordinary Task
 * Delete path in ascending id, records the tombstone with the Tokens it
 * revokes, and revokes them at the same instant. Any failure rolls the whole
 * transaction back and removes the Snapshot this attempt published.
 */
export async function appendProfileDeletion(
  store: Store,
  request: { readonly credential: string; readonly profile: ProfileId },
  input: ProfileDeletionOptions,
  options: AuthorityOptions,
  observe?: AppendObserver,
  wake?: () => void | Promise<void>,
): Promise<ProfileDeletionResult> {
  const now = options.now ?? Date.now;
  const { credential, profile } = request;
  const authSpans = authorizationSpans(options.observe);
  const spans = appendObservations(observe);

  const authorize = (lease: ReadLease | WriteLease, time: number) =>
    resolveAuthority(
      lease,
      { kind: "secret", secret: credential },
      access,
      time,
      authSpans.collect,
    );

  if (input.dry_run) {
    try {
      const time = now();
      const { value } = store.readCut((reader) => {
        const authority = authorize(reader, time);
        if (authority.kind === "denied") return authority;
        return {
          kind: "decided",
          ...spans.phase(
            "domain",
            () => decide(reader, profile, input),
            ({ decision }) =>
              decision.kind === "delete" ? "completed" : "refused",
          ),
        } as const;
      });
      if (value.kind === "denied") {
        auditReadRefusal(
          store,
          { action: "deleteProfile", actor: value.actor, profile, time },
          value.refusal,
        );
        return value.refusal;
      }
      const { decision, target, taskIds, tokenIds } = value;
      const generated_at = instant(time);
      if (decision.kind === "refused" || target === null)
        return refused(decision, generated_at);
      return {
        kind: "preview",
        report: {
          generated_at,
          profile: target,
          dry_run: true,
          tasks_affected: taskIds.length,
          sessions_revoked: 0,
          access_tokens_revoked: tokenIds.length,
        },
      };
    } finally {
      authSpans.deliver();
      spans.deliver();
    }
  }

  let snapshot: ReturnType<typeof createOwnerSnapshot> | undefined;
  let written: ProfileDeletionResult;
  try {
    written = withSnapshotWriter(store, ({ writer, copySnapshot }) => {
      const time = now();
      const authority = authorize(writer, time);
      if (authority.kind === "denied") {
        authRejected(
          writer,
          {
            action: "deleteProfile",
            actor: authority.actor,
            profile: hasProfileId(writer, profile) ? profile : null,
            time,
          },
          authority.refusal.detail,
        );
        return authority.refusal;
      }
      const actor = credentialActor(authority.credential);
      const decided = spans.phase(
        "domain",
        () => decide(writer, profile, input),
        ({ decision }) =>
          decision.kind === "delete" ? "completed" : "refused",
      );
      const { decision, target, taskIds } = decided;
      if (decision.kind === "refused" || target === null) {
        const generated_at = instant(time);
        if (decided.facts.live && decision.kind === "refused")
          recordProfileDeletionRejected(
            writer,
            actor,
            profile,
            generated_at,
            decision.code,
            decision.visible_task_count,
          );
        return refused(decision, generated_at);
      }
      snapshot = createOwnerSnapshot(
        store,
        profileDeletionSnapshotReason(target.name),
        now,
        copySnapshot,
      );
      return spans.phase(
        "projection",
        () => {
          const occurred_at = instant(now());
          const generation = generationOf(writer);
          for (const id of taskIds) {
            const task = readVisibleTask(writer, profile, id);
            if (task === null) throw new Error("Profile Task disappeared");
            const result = applyTaskCommand(writer, {
              actor,
              activeProfile: profile,
              profile,
              generation,
              occurredAt: occurred_at,
              command: {
                kind: "DeleteTask",
                id,
                expectedVersion: task.version,
                with_dependencies: true,
              } satisfies DeleteTaskCommand,
              spans,
              includePosition: false,
            });
            if (result.kind !== "applied")
              throw new Error("Profile Task Delete was not applied");
          }
          const revoked = readProfileDeletionFacts(
            writer,
            profile,
            true,
          ).tokenIds;
          const seq = recordProfileDeleted(
            writer,
            actor,
            occurred_at,
            target,
            revoked,
          );
          const { changes } = writer.run(
            "UPDATE credentials SET revoked_at = ? WHERE profile = ? AND revoked_at IS NULL",
            occurred_at,
            profile,
          );
          if (changes !== revoked.length)
            throw new Error("Profile Tokens changed during their revocation");
          return {
            kind: "deleted",
            report: {
              generated_at: occurred_at,
              profile: target,
              dry_run: false,
              tasks_affected: taskIds.length,
              sessions_revoked: 0,
              access_tokens_revoked: revoked.length,
              operation_position: readPublicPosition(writer, seq),
            },
          } as const;
        },
        () => "completed",
      );
    });
  } catch (cause) {
    if (snapshot) {
      try {
        unlinkSync(snapshot.path.replace(/\.sqlite$/u, ".json"));
        unlinkSync(snapshot.path);
      } catch (cleanup) {
        throw new AggregateError(
          [cause, cleanup],
          "Profile deletion and its Snapshot cleanup failed",
        );
      }
    }
    throw cause;
  } finally {
    authSpans.deliver();
    spans.deliver();
  }
  if (written.kind === "deleted") {
    clearStoreSnapshotCache(store);
    try {
      await wake?.();
    } catch {
      // The committed ProfileDeleted row is found by the feed's next scan.
    }
  }
  return written;
}

function refused(
  decision: ReturnType<typeof decideProfileDeletion>,
  generated_at: Instant,
): Extract<ProfileDeletionResult, { kind: "refused" }> {
  if (decision.kind !== "refused")
    throw new Error("A refusal was expected for this Profile deletion");
  return { ...decision, generated_at };
}
