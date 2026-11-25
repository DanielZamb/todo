import {
  type AttachmentId,
  listTasks,
  type Profile,
  type ProfileId,
  showTask,
  type TaskDay,
  type TaskFilterClock,
  type TaskId,
  type TaskListRequest,
  taskHistory,
} from "@todo/domain";
import type { ManagedAttachments } from "../attachments/managed-files.ts";
import { readVisibleTaskRows } from "../projection/tasks.ts";
import { selectAttachmentImage } from "../queries/attachment-image.ts";
import { type CatalogKnown, readCatalog } from "../queries/catalog.ts";
import {
  readProjectSummaries,
  readTagSummaries,
} from "../queries/definition-counts.ts";
import { readTaskList } from "../queries/list-tasks.ts";
import { snapshotCacheForLease } from "../queries/profile-snapshot-cache.ts";
import { readProfileSnapshot } from "../queries/profile-snapshot-read.ts";
import { readTaskShow } from "../queries/show-task.ts";
import { readTaskGraph } from "../queries/task-graph.ts";
import { readTaskHistory } from "../queries/task-history.ts";
import type { StorageObserver } from "../sqlite/measurements.ts";
import type { Store } from "../sqlite/store.ts";
import type { ReadLease } from "../sqlite/transactions.ts";
import { credentialActor } from "./actor.ts";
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
  files: Pick<ManagedAttachments, "read">,
  observe?: (sample: AuthObservation) => void,
) {
  function read<A>(
    access: ProfileAccess,
    action: "authenticate" | "read",
    select: (
      reader: ReadLease,
      profile: ProfileId,
      selected: {
        readonly profile: Profile;
        readonly credential: {
          readonly id: string;
          readonly profile: ProfileId | null;
        };
      },
    ) => A,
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
          return {
            kind: "profile_deleted",
            actor: credentialActor(authority.credential),
          } as const;
        if (authority.profile?.kind !== "present")
          return { kind: "profile_absent" } as const;
        const verified = authority.profile.profile;
        return {
          kind: "read",
          profile: verified,
          value: select(reader, verified.id, {
            profile: verified,
            credential: authority.credential,
          }),
        } as const;
      }, observeRead);
      if (cut.value.kind === "denied") {
        const { actor, refusal } = cut.value;
        auditReadRefusal(store, { action, actor, profile, time }, refusal);
        return refusal;
      }
      if (cut.value.kind === "profile_deleted") {
        // Candidate 15 audits a read of an already deleted Profile for any
        // credential (auth.ts:792-793 inside perform): the route's own action,
        // detail profile_deleted, the credential, the deleted Profile.
        const { actor } = cut.value;
        auditReadRefusal(
          store,
          { action, actor, profile, time },
          refused("profile_deleted"),
        );
        return { kind: "profile_deleted", marker: cut.marker } as const;
      }
      return { ...cut.value, marker: cut.marker };
    } finally {
      spans.deliver();
    }
  }

  return {
    projects(access: ProfileAccess) {
      return read(access, "read", readProjectSummaries);
    },
    tags(access: ProfileAccess) {
      return read(access, "read", readTagSummaries);
    },
    catalog(
      access: ProfileAccess,
      day: Exclude<TaskDay, null>,
      known: CatalogKnown | undefined,
    ) {
      return read(access, "read", (lease, _id, { profile, credential }) =>
        day === "before_min" || day === "after_max"
          ? ({ kind: "outside_calendar" } as const)
          : ({
              kind: "catalog",
              value: readCatalog(
                lease,
                profile,
                credential.profile,
                day,
                known,
              ),
            } as const),
      );
    },
    planningView(access: ProfileAccess) {
      return read(access, "read", (lease, profile) =>
        lease.measureRead(
          {
            stage: "database",
            metadata: { operation: "reads.view", statement: "store.read" },
          },
          () =>
            snapshotCacheForLease(lease) !== undefined
              ? readProfileSnapshot(lease, profile).tasks
              : readVisibleTaskRows(lease, profile),
        ),
      );
    },
    listTasks(
      access: ProfileAccess,
      query: TaskListRequest,
      clock: TaskFilterClock,
      observeRead?: StorageObserver,
    ) {
      return read(
        access,
        "read",
        (reader, profile) =>
          listTasks(query, clock, (request, time) =>
            readTaskList(reader, profile, request, time),
          ),
        observeRead,
      );
    },
    showTask(
      access: ProfileAccess,
      task: TaskId,
      observeRead?: StorageObserver,
    ) {
      return read(
        access,
        "read",
        (reader, profile) =>
          showTask(task, (id) => readTaskShow(reader, profile, id)),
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
        (reader, profile) =>
          taskHistory(task, (id) => readTaskHistory(reader, profile, id)),
        observeRead,
      );
    },
    taskGraph(access: ProfileAccess, observeRead?: StorageObserver) {
      return read(access, "read", readTaskGraph, observeRead);
    },
    attachmentImage(
      access: ProfileAccess,
      task: TaskId,
      attachment: AttachmentId,
    ) {
      const result = read(access, "read", (reader, profile) =>
        selectAttachmentImage(reader, profile, task, attachment),
      );
      if (result.kind !== "read") return result;
      const { value: selection, ...cut } = result;
      if (selection.kind !== "selected") return { ...cut, value: selection };
      const image = files.read(selection.attachment, selection.task);
      return {
        ...cut,
        value:
          image === null
            ? ({ kind: "missing_image" } as const)
            : ({ kind: "image", image } as const),
      };
    },
    authenticateProfile(access: ProfileAccess) {
      return read(access, "authenticate", () => undefined);
    },
    authorizeProfile(access: ProfileAccess) {
      return read(access, "authenticate", (_reader, profile, { credential }) =>
        grants.issue(profile, credential.id),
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
