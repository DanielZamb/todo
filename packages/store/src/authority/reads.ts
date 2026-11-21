import type { ProfileId, TaskId } from "@todo/domain";
import { readTaskShow } from "../queries/show-task.ts";
import { readTaskHistory } from "../queries/task-history.ts";
import type { StorageObserver } from "../sqlite/measurements.ts";
import type { Store } from "../sqlite/store.ts";
import type { ReadLease } from "../sqlite/transactions.ts";
import type { AuthObservation, ProfileAccess } from "./model.ts";
import { refused } from "./model.ts";
import {
  auditReadRefusal,
  authorizationSpans,
  resolveAuthority,
} from "./resolve.ts";

const credentialGrant = Symbol("verified credential grant");
export type ProfileGrant = { readonly [credentialGrant]: true };

export function profileReads(
  store: Store,
  now: () => number,
  observe?: (sample: AuthObservation) => void,
) {
  const grants = new WeakMap<
    ProfileGrant,
    { readonly id: string; readonly profile: ProfileId }
  >();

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
        if (authority.profile === null)
          return { kind: "profile_absent" } as const;
        return {
          kind: "read",
          profile: authority.profile,
          value: select(reader, authority.profile.id, authority.credential.id),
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
      return read(access, "authenticate", (_reader, profile, id) => {
        const grant: ProfileGrant = Object.freeze({ [credentialGrant]: true });
        grants.set(grant, { id, profile });
        return grant;
      });
    },
    revalidate(grant: ProfileGrant) {
      const access = grants.get(grant);
      if (!access) return refused("invalid_credential");
      const spans = authorizationSpans(observe);
      try {
        const { value, marker } = store.readCut((reader) =>
          resolveAuthority(
            reader,
            { kind: "verified_id", id: access.id },
            { kind: "read", profile: access.profile },
            now(),
            spans.collect,
          ),
        );
        if (value.kind === "denied") return value.refusal;
        return value.profile === null
          ? ({ kind: "profile_absent", marker } as const)
          : ({ kind: "active", marker } as const);
      } finally {
        spans.deliver();
      }
    },
  };
}
