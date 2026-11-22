import {
  type BatchEditRequest,
  editTask,
  type Profile,
  type Version,
} from "@todo/domain";
import {
  type AuthorityOptions,
  instant,
  type ProfileAccess,
} from "../authority/model.ts";
import { classifyProfile } from "../authority/profiles.ts";
import { readVisibleTask } from "../projection/tasks.ts";
import type { PublicPosition } from "../sqlite/generation.ts";
import { type Store, withStorePreview } from "../sqlite/store.ts";
import { appendAuthorized } from "./append.ts";
import { admitBulkWrite } from "./bulk-admission.ts";
import type { AppendObserver } from "./observations.ts";

type Item = BatchEditRequest["items"][number];
type BatchResult = Item &
  (
    | { readonly kind: "updated"; readonly current_version: Version }
    | { readonly kind: "conflict"; readonly current_version: Version | null }
    | { readonly kind: "missing"; readonly profile: Profile }
    | {
        readonly kind: "rejected";
        readonly current_version: Version | null;
        readonly code: string;
      }
  );

export async function appendBatchEdit(
  store: Store,
  request: ProfileAccess,
  input: BatchEditRequest,
  options: AuthorityOptions,
  observe?: AppendObserver,
  wake?: () => void | Promise<void>,
) {
  const now = options.now ?? Date.now;
  const dry_run = input.dry_run === true;
  const admission = admitBulkWrite(store, request, dry_run, options);
  if (admission.kind !== "allowed") return admission;
  const { generation, image } = admission;
  const generated_at = instant(now());

  async function execute(target: Store) {
    const items: BatchResult[] = [];
    let position: PublicPosition | undefined;
    let updated = 0;
    for (const item of input.items) {
      const result = await editTask(
        item.task_id,
        { from_version: item.from_version, changes: input.changes },
        (command) =>
          appendAuthorized(
            target,
            {
              ...request,
              generation,
              occurredAt: instant(now()),
              command,
              ...(observe && { observe }),
            },
            options,
            dry_run ? undefined : wake,
          ),
      );
      switch (result.kind) {
        case "Committed":
          items.push({
            ...item,
            kind: "updated",
            current_version: dry_run ? item.from_version : result.task.version,
          });
          updated++;
          if (!dry_run) position = result.position;
          break;
        case "Conflict":
          items.push({
            ...item,
            kind: "conflict",
            current_version: result.latest?.version ?? null,
          });
          break;
        case "Refused": {
          if (result.reason === "stale_generation") return result;
          if (result.reason === "profile_mismatch") {
            const profile = target.readCut((reader) =>
              classifyProfile(reader, request.profile),
            ).value;
            if (profile.kind !== "present")
              return {
                kind:
                  profile.kind === "deleted"
                    ? "profile_deleted"
                    : "profile_absent",
              } as const;
            items.push({ ...item, kind: "missing", profile: profile.profile });
            break;
          }
          const task = target.readCut((reader) =>
            readVisibleTask(reader, request.profile, item.task_id),
          ).value;
          items.push({
            ...item,
            kind: "rejected",
            current_version: task?.version ?? null,
            code: result.reason,
          });
          break;
        }
        case "Failed":
        case "auth_refused":
        case "profile_absent":
        case "profile_deleted":
          return result;
        default:
          throw new Error("Batch edit received an unexpected Append result");
      }
    }
    if (store.readCut(() => undefined).marker.generation !== generation)
      position = undefined;
    return {
      kind: "batch",
      generated_at,
      dry_run,
      items,
      totals: { updated, rejected: items.length - updated },
      position,
    } as const;
  }
  if (!dry_run) return execute(store);
  if (!image)
    throw new Error("Authorized batch edit preview has no Store image");
  return withStorePreview(image, execute);
}
