import {
  type Attachment,
  type AttachTask,
  type DetachTask,
  inputLimits,
  type LabelAttachment,
  type TaskId,
  type UploadAttachment,
  validAttachmentLocation,
  withAttachmentLabel,
} from "@todo/domain";
import { decodeImage } from "../attachments/image-format.ts";
import type { ManagedAttachments } from "../attachments/managed-files.ts";
import {
  type AuthorityOptions,
  instant,
  type ProfileAccess,
} from "../authority/model.ts";
import { classifyProfile } from "../authority/profiles.ts";
import { authorizationSpans } from "../authority/resolve.ts";
import { authorizeTaskWriter } from "../authority/task-write.ts";
import { readVisibleTask } from "../projection/tasks.ts";
import { generationOf, readPublicPosition } from "../sqlite/generation.ts";
import { type Store, withWriter } from "../sqlite/store.ts";
import type { WriteLease } from "../sqlite/transactions.ts";
import {
  changedAttachments,
  commitAttachments,
  rejectAttachment,
} from "./attachment-facts.ts";
import { attachmentChanged } from "./facts.ts";
import { newAttachment, newAttachmentId } from "./initial-attachments.ts";
import { type AppendObserver, appendObservations } from "./observations.ts";
import { publishTaskCommit } from "./publication.ts";

type AttachmentCommand =
  | { readonly kind: "attach"; readonly input: typeof AttachTask.Type }
  | { readonly kind: "detach"; readonly input: typeof DetachTask.Type }
  | { readonly kind: "label"; readonly input: typeof LabelAttachment.Type }
  | { readonly kind: "upload"; readonly input: typeof UploadAttachment.Type };
type AttachmentTarget = ProfileAccess & {
  readonly task: TaskId;
  readonly generation: number;
};

const eventKind = {
  attach: "AttachmentAdded",
  detach: "AttachmentRemoved",
  label: "TaskEdited",
  upload: "AttachmentAdded",
} as const;

export function applyAttachmentInWriter(
  writer: WriteLease,
  files: ManagedAttachments,
  target: AttachmentTarget,
  command: AttachmentCommand,
  time: number,
  authSpans: ReturnType<typeof authorizationSpans>,
  spans: ReturnType<typeof appendObservations>,
  onCreated?: (remove: () => void) => void,
) {
  const access = authorizeTaskWriter(
    writer,
    target.credential,
    target.profile,
    time,
    authSpans.collect,
  );
  if (access.kind !== "allowed") return access;
  const kind = eventKind[command.kind];
  const occurred_at = instant(time);
  if (generationOf(writer) !== target.generation) {
    rejectAttachment(
      writer,
      access,
      { kind, occurred_at, task_id: null, from_version: null },
      "stale_generation",
      null,
    );
    return { kind: "rejected", reason: "stale_generation" } as const;
  }
  const attempt = { kind, occurred_at, task_id: target.task };
  const from = { ...attempt, from_version: command.input.from_version };
  const before = readVisibleTask(writer, access.profile, target.task);
  if (!before) {
    if (command.kind !== "upload")
      rejectAttachment(writer, access, from, "profile_mismatch", attempt);
    const profile = classifyProfile(writer, access.profile);
    if (profile.kind !== "present")
      throw new Error("Missing authorized Profile");
    return { kind: "missing_task", profile: profile.profile } as const;
  }
  const decision = spans.phase(
    "domain",
    () => {
      const image =
        command.kind === "upload"
          ? decodeImage(command.input.data, command.input.mime_type)
          : undefined;
      if (command.kind === "upload" && image === null) {
        rejectAttachment(writer, access, from, "validation", {
          ...attempt,
          input: {
            mime_type: command.input.mime_type,
            encoded_length: command.input.data.length,
          },
        });
        return { kind: "rejected", reason: "validation" } as const;
      }
      if (before.version !== command.input.from_version) {
        rejectAttachment(writer, access, from, "conflict", attempt);
        return { kind: "conflict", latest: before } as const;
      }
      const previous = before.attachments ?? [];
      switch (command.kind) {
        case "attach": {
          const { location, name, label } = command.input;
          const attachment = newAttachment(
            {
              ...location,
              ...(name === undefined ? {} : { name }),
              ...(label === undefined ? {} : { label }),
            },
            occurred_at,
          );
          const task = changedAttachments(before, occurred_at, [
            ...previous,
            attachment,
          ]);
          if (
            !validAttachmentLocation(location) ||
            (task.attachments?.length ?? 0) > inputLimits.attachmentsPerTask
          ) {
            rejectAttachment(
              writer,
              access,
              from,
              "validation",
              attachmentChanged("AttachmentAdded", before, task),
            );
            return { kind: "rejected", reason: "validation" } as const;
          }
          return { kind: "changed", task } as const;
        }
        case "detach":
        case "label": {
          const { attachment_id } = command.input;
          if (!previous.some(({ id }) => id === attachment_id)) {
            rejectAttachment(
              writer,
              access,
              from,
              "attachment_not_found",
              attempt,
            );
            return { kind: "missing_attachment" } as const;
          }
          const attachments =
            command.kind === "detach"
              ? previous.filter(({ id }) => id !== attachment_id)
              : previous.map((entry) =>
                  entry.id === attachment_id
                    ? withAttachmentLabel(entry, command.input.label)
                    : entry,
                );
          return {
            kind: "changed",
            task: changedAttachments(before, occurred_at, attachments),
          } as const;
        }
        case "upload": {
          if (!image) throw new Error("Missing decoded Attachment image");
          const { name, label, mime_type } = command.input;
          const id = newAttachmentId();
          const file = files.write({
            id,
            profile: access.profile,
            task: target.task,
            bytes: image,
            mime: mime_type,
          });
          onCreated?.(file.remove);
          // One instant per operation: added_at, updated_at and the
          // event all carry occurred_at, as attach, detach and label do.
          const attachment: Attachment = {
            id,
            kind: "image",
            path: file.path,
            byte_size: image.length,
            added_at: occurred_at,
            ...(name === undefined ? {} : { name }),
            ...(label === undefined ? {} : { label }),
          };
          const task = changedAttachments(before, occurred_at, [
            ...previous,
            attachment,
          ]);
          if (
            (task.attachments?.length ?? 0) > inputLimits.attachmentsPerTask
          ) {
            rejectAttachment(
              writer,
              access,
              from,
              "validation",
              attachmentChanged("AttachmentAdded", before, task),
            );
            file.remove();
            onCreated?.(() => undefined);
            return { kind: "rejected", reason: "validation" } as const;
          }
          return { kind: "changed", task } as const;
        }
      }
    },
    (decision) =>
      decision.kind === "changed"
        ? "completed"
        : decision.kind === "conflict"
          ? "conflicted"
          : "refused",
  );
  if (decision.kind !== "changed") return decision;
  const task = decision.task;
  const position = spans.phase(
    "projection",
    () =>
      readPublicPosition(
        writer,
        commitAttachments(writer, access, kind, before, task),
      ),
    () => "completed",
  );
  return { kind: "committed", task, position } as const;
}

export async function appendAttachment(
  store: Store,
  files: ManagedAttachments,
  target: AttachmentTarget,
  command: AttachmentCommand,
  options: AuthorityOptions,
  observe?: AppendObserver,
  wake?: () => void | Promise<void>,
) {
  const now = options.now ?? Date.now;
  const time = now();
  const authSpans = authorizationSpans(options.observe);
  const spans = appendObservations(observe);
  let remove: (() => void) | undefined;
  const result = (() => {
    try {
      return withWriter(store, (writer) =>
        applyAttachmentInWriter(
          writer,
          files,
          target,
          command,
          time,
          authSpans,
          spans,
          (fn) => {
            remove = fn;
          },
        ),
      );
    } catch (cause) {
      remove?.();
      throw cause;
    } finally {
      authSpans.deliver();
      spans.deliver();
    }
  })();
  if (result.kind !== "committed" || !wake) return result;
  const publication = await publishTaskCommit(
    store,
    target.profile,
    target.generation,
    { credential: target.credential, now, observe: options.observe },
    wake,
  );
  return publication.kind === "publish" ? result : publication;
}
