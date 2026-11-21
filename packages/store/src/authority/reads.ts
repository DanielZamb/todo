import type { ProfileId, TaskId } from "@todo/domain";
import { readTaskShow } from "../queries/show-task.ts";
import { readTaskHistory } from "../queries/task-history.ts";
import type { StorageObserver } from "../sqlite/measurements.ts";
import type { Store } from "../sqlite/store.ts";
import type { ReadLease } from "../sqlite/transactions.ts";
import type { AuthObservation, ProfileAccess } from "./model.ts";
import { refused } from "./model.ts";
import type { ProfileGrant, ProfileGrants } from "./profile-grants.ts";
import {
  auditReadRefusal,
  authorizationSpans,
  resolveAuthority,
} from "./resolve.ts";

export type { ProfileGrant } from "./profile-grants.ts";

export function profileReads(
  store: Store,
  now: () => number,
  grants: ProfileGrants,
  observe?: (sample: AuthObservation) => void,
) {
  function read<A>(
    access: ProfileAccess,
    action: "authenticate" | "read",
    select: (reader: ReadLease, profile: ProfileId, credentialId: string) => A,
    observeRead?: StorageObserver,
  ) {
    const time = now();
    const spans = authorizationSpans(observe);
    const profile = access.profile;
    try {
      const cut = store.readCut((reader) => {
        const authority = resolveAuthority(
          reader,
          { kind: "secret", secret: access.credential },
          { kind: "read", profile },
          time,
          spans.collect,
        );
        if (authority.kind === "denied") return authority;
        if (authority.profile?.kind === "deleted")
          return { kind: "profile_deleted" } as const;
        if (authority.profile?.kind !== "present")
          return { kind: "profile_absent" } as const;
        const verified = authority.profile.profile;
        return {
          kind: "read",
          profile: verified,
          value: select(reader, verified.id, authority.credential.id),
        } as const;
      }, observeRead);
      if (cut.value.kind === "denied") {
        const { actor, refusal } = cut.value;
        auditReadRefusal(store, { action, actor, profile, time }, refusal);
        return refusal;
      }
      return { ...cut.value, marker: cut.marker };
    } finally {
      spans.deliver();
    }
  }

  return {
    showTask(
      access: ProfileAccess,
      task: TaskId,
      observeRead?: StorageObserver,
    ) {
      return read(
        access,
        "authenticate",
        (reader, profile) => readTaskShow(reader, profile, task),
        observeRead,
      );
    },
    taskHistory(
      access: ProfileAccess,
      task: TaskId,
      observeRead?: StorageObserver,
    ) {
      return read(
        access,
        "read",
        (reader, profile) => readTaskHistory(reader, profile, task),
        observeRead,
      );
    },
    authorizeProfile(access: ProfileAccess) {
      return read(access, "authenticate", (_reader, profile, id) =>
        grants.issue(profile, id),
      );
    },
    revalidate(grant: ProfileGrant) {
      const spans = authorizationSpans(observe);
      try {
        const { value, marker } = store.readCut((reader) =>
          grants.resolve(reader, grant, now(), spans.collect),
        );
        if (value === null) return refused("invalid_credential");
        if (value.authority.kind === "denied") return value.authority.refusal;
        if (value.authority.profile?.kind === "deleted")
          return { kind: "profile_deleted", marker } as const;
        return value.authority.profile?.kind === "present"
          ? ({ kind: "active", marker } as const)
          : ({ kind: "profile_absent", marker } as const);
      } finally {
        spans.deliver();
      }
    },
  };
}
