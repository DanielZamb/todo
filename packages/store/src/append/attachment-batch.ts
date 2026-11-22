import {
  AttachManyItem,
  type AttachManyRequest,
  inputLimits,
  sameAttachment,
  TaskId,
  Version,
} from "@todo/domain";
import { Schema } from "effect";
import {
  type AuthorityOptions,
  instant,
  type ProfileAccess,
} from "../authority/model.ts";
import { classifyProfile } from "../authority/profiles.ts";
import { auditReadRefusal, authorizationSpans } from "../authority/resolve.ts";
import {
  authorizeTaskWriter,
  taskWriteAuthority,
} from "../authority/task-write.ts";
import { readVisibleTask } from "../projection/tasks.ts";
import {
  generationOf,
  type PublicPosition,
  readPublicPosition,
} from "../sqlite/generation.ts";
import {
  readStorePreviewImage,
  type Store,
  withStorePreview,
  withWriter,
} from "../sqlite/store.ts";
import type { ReadLease } from "../sqlite/transactions.ts";
import {
  changedAttachments,
  commitAttachments,
  rejectAttachment,
} from "./attachment-facts.ts";
import {
  newAttachment,
  validAttachmentReference,
} from "./initial-attachments.ts";
import { type AppendObserver, appendObservations } from "./observations.ts";
import { publishTaskCommit } from "./publication.ts";

const decodeItem = Schema.decodeUnknownOption(AttachManyItem, {
  onExcessProperty: "error",
});
const readTask = Schema.decodeUnknownOption(Schema.Struct({ task_id: TaskId }));
const readVersion = Schema.decodeUnknownOption(
  Schema.Struct({ from_version: Version }),
);

function appendGroup(
  target: Store,
  request: ProfileAccess,
  generation: number,
  raw: typeof Schema.Json.Type,
  now: () => number,
  options: AuthorityOptions,
  observe: AppendObserver | undefined,
) {
  const authSpans = authorizationSpans(options.observe);
  const spans = appendObservations(observe);
  try {
    return withWriter(target, (writer) => {
      const time = now();
      const access = authorizeTaskWriter(
        writer,
        request.credential,
        request.profile,
        time,
        authSpans.collect,
      );
      if (access.kind !== "allowed") return access;
      if (generationOf(writer) !== generation)
        return { kind: "stale_generation" } as const;
      const decoded = decodeItem(raw);
      const item = decoded._tag === "Some" ? decoded.value : null;
      const named = readTask(raw);
      const version = readVersion(raw);
      const task_id = named._tag === "Some" ? named.value.task_id : null;
      const from_version =
        version._tag === "Some" ? version.value.from_version : null;
      const before =
        task_id === null
          ? null
          : readVisibleTask(writer, access.profile, task_id);
      const base = {
        task_id,
        from_version,
        current_version: before?.version ?? null,
      };
      const kind = "AttachmentAdded";
      const occurred_at = instant(time);
      const factId =
        task_id !== null && task_id.length <= inputLimits.id ? { task_id } : {};
      const reject = (reason: "validation" | "conflict" | "not_found") =>
        rejectAttachment(
          writer,
          access,
          { kind, occurred_at, task_id: factId.task_id ?? null, from_version },
          reason,
          { kind, occurred_at, input: raw, ...factId },
        );
      const decision = spans.phase(
        "domain",
        () => {
          if (item === null) {
            reject("validation");
            return { kind: "malformed", ...base } as const;
          }
          if (!before) {
            reject("not_found");
            const profile = classifyProfile(writer, access.profile);
            if (profile.kind !== "present")
              throw new Error("Missing authorized Profile");
            return {
              kind: "missing_task",
              ...base,
              task_id: item.task_id,
              from_version: item.from_version,
              profile: profile.profile,
            } as const;
          }
          if (before.version !== item.from_version) {
            reject("conflict");
            return { kind: "conflict", ...base } as const;
          }
          if (!item.attachments.every(validAttachmentReference)) {
            reject("validation");
            return { kind: "invalid_reference", ...base } as const;
          }
          return {
            kind: "validated",
            before,
            attachments: item.attachments,
          } as const;
        },
        (decision) =>
          decision.kind === "validated"
            ? "completed"
            : decision.kind === "conflict"
              ? "conflicted"
              : "refused",
      );
      if (decision.kind !== "validated") return decision;
      return spans.phase(
        "projection",
        () => {
          let task = decision.before;
          let seq: number | undefined;
          let attached = 0;
          for (const reference of decision.attachments) {
            const previous = task.attachments ?? [];
            if (previous.some((entry) => sameAttachment(entry, reference)))
              continue;
            const at = instant(now());
            const after = changedAttachments(task, at, [
              ...previous,
              newAttachment(reference, at),
            ]);
            seq = commitAttachments(writer, access, kind, task, after);
            task = after;
            attached++;
          }
          return seq === undefined
            ? ({ kind: "unchanged", ...base, attached } as const)
            : ({
                kind: "attached",
                ...base,
                current_version: task.version,
                attached,
                position: readPublicPosition(writer, seq),
              } as const);
        },
        () => "completed",
      );
    });
  } finally {
    authSpans.deliver();
    spans.deliver();
  }
}

type Group = ReturnType<typeof appendGroup>;
type BatchRow = Extract<Group, { readonly task_id: TaskId | null }>;

export async function appendAttachmentBatch(
  store: Store,
  request: ProfileAccess,
  input: typeof AttachManyRequest.Type,
  options: AuthorityOptions,
  observe?: AppendObserver,
  wake?: () => void | Promise<void>,
) {
  const now = options.now ?? Date.now;
  const time = now();
  const spans = authorizationSpans(options.observe);
  const dry_run = input.dry_run === true;
  const check = (reader: ReadLease) =>
    taskWriteAuthority(
      reader,
      request.credential,
      request.profile,
      time,
      spans.collect,
    );
  const cut = (() => {
    try {
      return dry_run && input.items.length > 0
        ? readStorePreviewImage(
            store,
            check,
            (access) => access.kind === "allowed",
          )
        : store.readCut((reader) => ({
            access: check(reader),
            image: undefined,
          }));
    } finally {
      spans.deliver();
    }
  })();
  const { access, image } = cut.value;
  if (access.kind === "denied") {
    auditReadRefusal(
      store,
      {
        actor: access.actor,
        profile: request.profile,
        time,
        action: "authenticate",
      },
      access.refusal,
    );
    return access.refusal;
  }
  if (access.kind === "profile_deleted") return access;
  if (input.items.length === 0)
    return {
      kind: "batch",
      generated_at: instant(now()),
      dry_run,
      rows: [],
      position: undefined,
    } as const;
  if (access.kind !== "allowed") return access;
  const generation = cut.marker.generation;
  async function execute(target: Store) {
    const rows: BatchRow[] = [];
    let position: PublicPosition | undefined;
    for (const raw of input.items) {
      const row = appendGroup(
        target,
        request,
        generation,
        raw,
        now,
        options,
        observe,
      );
      if (!("task_id" in row)) return row;
      rows.push(row);
      if (!dry_run && row.kind === "attached") {
        position = row.position;
        if (wake) {
          const publication = await publishTaskCommit(
            store,
            request.profile,
            generation,
            { credential: request.credential, now, observe: options.observe },
            wake,
          );
          if (publication.kind !== "publish") return publication;
        }
      }
    }
    if (
      !dry_run &&
      store.readCut(() => undefined).marker.generation !== generation
    )
      position = undefined;
    return {
      kind: "batch",
      generated_at: instant(now()),
      dry_run,
      rows,
      position,
    } as const;
  }
  if (!dry_run) return execute(store);
  if (!image)
    throw new Error("Authorized Attachment preview has no Store image");
  return withStorePreview(image, execute);
}
