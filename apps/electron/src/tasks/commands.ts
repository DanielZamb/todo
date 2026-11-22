import type {
  ProfileSnapshot,
  SyncedProfileScope,
  TodoHttpApi,
} from "@todo/client-core";

export type Task = NonNullable<ReturnType<ProfileSnapshot["tasks"]["get"]>>;
export type Transition = Parameters<
  TodoHttpApi["tasks"]["transition"]
>[0]["payload"]["action"];
export type TaskDraft = Pick<
  Task,
  "title" | "description" | "priority" | "energy"
>;
export type TaskCall = Parameters<SyncedProfileScope["submitIntent"]>[0];

export function createTask(title: string): TaskCall {
  return (api, profile) =>
    api.tasks.create({ params: { profile }, payload: { title } });
}

export function editTask(
  base: Task,
  draft: TaskDraft,
  version: Task["version"],
): TaskCall {
  const changes = {
    ...(base.title === draft.title ? {} : { title: draft.title }),
    ...(base.description === draft.description
      ? {}
      : { description: draft.description }),
    ...(base.priority === draft.priority ? {} : { priority: draft.priority }),
    ...(base.energy === draft.energy ? {} : { energy: draft.energy }),
  };
  return (api, profile) =>
    api.tasks.edit({
      params: { profile, task: base.id },
      payload: { from_version: version, changes },
    });
}

export function transitionTask(task: Task, action: Transition): TaskCall {
  return (api, profile) =>
    api.tasks.transition({
      params: { profile, task: task.id },
      payload: { from_version: task.version, action },
    });
}
