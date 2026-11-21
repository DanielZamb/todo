import type { TaskId, Version } from "@todo/domain";
import type { AuthorityOptions, ProfileAccess } from "../authority/model.ts";
import { instant } from "../authority/model.ts";
import { auditReadRefusal, authorizationSpans } from "../authority/resolve.ts";
import { taskWriteAuthority } from "../authority/task-write.ts";
import type { PublicPosition } from "../sqlite/generation.ts";
import {
  readDependencyPreviewImage,
  type Store,
  withDependencyPreview,
} from "../sqlite/store.ts";
import type { ReadLease } from "../sqlite/transactions.ts";
import { type AuthorizedAppendResult, appendAuthorized } from "./append.ts";
import type { AppendObserver } from "./observations.ts";

export type DependencyBatch = {
  readonly items: readonly {
    readonly action: "depend" | "undepend";
    readonly dependent_id: TaskId;
    readonly blocker_id: TaskId;
    readonly from_version: Version;
  }[];
  readonly dry_run?: boolean;
};

export async function appendDependencyBatch(
  store: Store,
  access: ProfileAccess,
  input: DependencyBatch,
  options: AuthorityOptions,
  observe?: AppendObserver,
  wake?: () => void,
) {
  const now = options.now ?? Date.now;
  const time = now();
  const spans = authorizationSpans(options.observe);
  const check = (lease: ReadLease) =>
    taskWriteAuthority(
      lease,
      access.credential,
      access.profile,
      time,
      spans.collect,
    );
  const dry_run = input.dry_run === true;
  const cut = (() => {
    try {
      return dry_run
        ? readDependencyPreviewImage(
            store,
            check,
            (access) => access.kind === "allowed",
          )
        : store.readCut((lease) => ({
            access: check(lease),
            image: undefined,
          }));
    } finally {
      spans.deliver();
    }
  })();

  const checked = cut.value.access;
  if (checked.kind === "denied") {
    auditReadRefusal(
      store,
      {
        actor: checked.actor,
        profile: access.profile,
        time,
        action: "authenticate",
      },
      checked.refusal,
    );
    return checked.refusal;
  }
  if (checked.kind !== "allowed") return checked;

  const generation = cut.marker.generation;
  const generated_at = instant(now());
  async function execute(target: Store) {
    const results: AuthorizedAppendResult[] = [];
    let position: PublicPosition | undefined;
    for (const item of input.items) {
      const result = await appendAuthorized(
        target,
        {
          ...access,
          generation,
          occurredAt: instant(now()),
          command: {
            kind:
              item.action === "depend" ? "AddDependency" : "RemoveDependency",
            dependent_id: item.dependent_id,
            blocker_id: item.blocker_id,
            expectedVersion: item.from_version,
          },
          ...(observe ? { observe } : {}),
        },
        options,
        dry_run ? undefined : wake,
      );
      results.push(result);
      if (result.kind === "Committed") position = result.position;
    }
    if (
      dry_run ||
      store.readCut(() => undefined).marker.generation !== generation
    )
      position = undefined;
    return { kind: "batch", generated_at, dry_run, results, position } as const;
  }
  if (!dry_run) return execute(store);
  if (!cut.value.image)
    throw new Error("Authorized Dependency preview has no image");
  return withDependencyPreview(cut.value.image, execute);
}
