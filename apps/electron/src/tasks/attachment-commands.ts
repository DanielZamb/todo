import type { TodoHttpApi } from "@todo/client-core";
import type { Task, TaskCall } from "./commands.ts";

export type AttachPayload = Parameters<
  TodoHttpApi["tasks"]["attach"]
>[0]["payload"];
export type AttachLocation = AttachPayload["location"];
export type DetachPayload = Parameters<
  TodoHttpApi["tasks"]["detach"]
>[0]["payload"];
export type LabelAttachmentPayload = Parameters<
  TodoHttpApi["tasks"]["labelAttachment"]
>[0]["payload"];
export type UploadAttachmentPayload = Parameters<
  TodoHttpApi["tasks"]["uploadAttachment"]
>[0]["payload"];
export type AttachManyPayload = Parameters<
  TodoHttpApi["tasks"]["attachMany"]
>[0]["payload"];

export function attachToTask(
  task: Task["id"],
  fromVersion: Task["version"],
  location: AttachLocation,
  options?: { readonly name?: string; readonly label?: string },
): TaskCall {
  return (api, profile) =>
    api.tasks.attach({
      params: { profile, task },
      payload: {
        from_version: fromVersion,
        location,
        ...(options?.name === undefined ? {} : { name: options.name }),
        ...(options?.label === undefined ? {} : { label: options.label }),
      },
    });
}

export function detachFromTask(
  task: Task["id"],
  fromVersion: Task["version"],
  attachmentId: DetachPayload["attachment_id"],
): TaskCall {
  return (api, profile) =>
    api.tasks.detach({
      params: { profile, task },
      payload: { from_version: fromVersion, attachment_id: attachmentId },
    });
}

export function labelTaskAttachment(
  task: Task["id"],
  fromVersion: Task["version"],
  attachmentId: LabelAttachmentPayload["attachment_id"],
  label: string | null,
): TaskCall {
  return (api, profile) =>
    api.tasks.labelAttachment({
      params: { profile, task },
      payload: {
        from_version: fromVersion,
        attachment_id: attachmentId,
        label,
      },
    });
}

export function uploadTaskImage(
  task: Task["id"],
  fromVersion: Task["version"],
  payload: Omit<UploadAttachmentPayload, "from_version">,
): TaskCall {
  return (api, profile) =>
    api.tasks.uploadAttachment({
      params: { profile, task },
      payload: { from_version: fromVersion, ...payload },
    });
}

export function attachManyTasks(payload: AttachManyPayload): TaskCall {
  return (api, profile) =>
    api.tasks.attachMany({ params: { profile }, payload });
}
