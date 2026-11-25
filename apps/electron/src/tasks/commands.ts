import type {
  ProfileSnapshot,
  SyncedProfileScope,
  TodoHttpApi,
} from "@todo/client-core";
import type { OpLogEntry, QuickAddDraft } from "@todo/contract";
import { sameTaskTime } from "./task-editor-dates-state.ts";
import {
  isValidTaskSource,
  sameTagIds,
  type TaskSourceInput,
} from "./task-editor-metadata-state.ts";

export type { TaskSourceInput };
export type Task = NonNullable<ReturnType<ProfileSnapshot["tasks"]["get"]>>;
export type Transition = Parameters<
  TodoHttpApi["tasks"]["transition"]
>[0]["payload"]["action"];
export type TaskDraft = Pick<
  Task,
  "title" | "description" | "priority" | "energy"
> & {
  readonly project_id?: Task["project_id"] | undefined;
  readonly project_name?: string | undefined;
  readonly tags?: Task["tags"] | undefined;
  readonly tag_names?: readonly string[] | undefined;
  readonly due_at?: Task["due_at"] | undefined;
  readonly scheduled_at?: Task["scheduled_at"] | undefined;
  readonly estimate_min?: Task["estimate_min"] | undefined;
  readonly source?: Task["source"] | undefined;
  readonly external_id?: string | null | undefined;
};
export type TaskCall = Parameters<SyncedProfileScope["submitIntent"]>[0];

export function createTask(
  title: string,
  dependsOn: readonly Task["id"][] = [],
): TaskCall {
  if (dependsOn.length === 0) {
    return (api, profile) =>
      api.tasks.create({ params: { profile }, payload: { title } });
  }
  return (api, profile) =>
    api.tasks.create({
      params: { profile },
      payload: { title, depends_on: [...dependsOn] },
    });
}

export function createQuickAddTask(
  draft: QuickAddDraft,
  dependsOn: readonly Task["id"][] = [],
): TaskCall {
  return (api, profile) =>
    api.tasks.create({
      params: { profile },
      payload: {
        title: draft.title,
        priority: draft.priority,
        ...(draft.due_at ? { due_at: draft.due_at } : {}),
        ...(draft.scheduled_at ? { scheduled_at: draft.scheduled_at } : {}),
        ...(draft.tags.length > 0 ? { tag_names: [...draft.tags] } : {}),
        ...(draft.project ? { project_name: draft.project } : {}),
        ...(dependsOn.length > 0 ? { depends_on: [...dependsOn] } : {}),
      },
    });
}

function dateChanges(base: Task, draft: TaskDraft) {
  return {
    ...(draft.due_at !== undefined && !sameTaskTime(draft.due_at, base.due_at)
      ? { due_at: draft.due_at }
      : {}),
    ...(draft.scheduled_at !== undefined &&
    !sameTaskTime(draft.scheduled_at, base.scheduled_at)
      ? { scheduled_at: draft.scheduled_at }
      : {}),
  };
}

function projectChanges(base: Task, draft: TaskDraft) {
  const newName = draft.project_name?.trim();
  if (newName) return { project_id: null, project_name: newName };
  if (draft.project_id !== undefined && draft.project_id !== base.project_id) {
    return { project_id: draft.project_id };
  }
  return {};
}

function tagChanges(base: Task, draft: TaskDraft) {
  if (draft.tag_names && draft.tag_names.length > 0) {
    return {
      tags: [...(draft.tags ?? base.tags)],
      tag_names: [...draft.tag_names],
    };
  }
  if (draft.tags !== undefined && !sameTagIds(draft.tags, base.tags)) {
    return { tags: [...draft.tags] };
  }
  return {};
}

function changedFields(base: Task, draft: TaskDraft) {
  return {
    ...(base.title === draft.title ? {} : { title: draft.title }),
    ...(base.description === draft.description
      ? {}
      : { description: draft.description }),
    ...(base.priority === draft.priority ? {} : { priority: draft.priority }),
    ...(base.energy === draft.energy ? {} : { energy: draft.energy }),
    ...projectChanges(base, draft),
    ...tagChanges(base, draft),
    ...dateChanges(base, draft),
    ...(draft.estimate_min !== undefined &&
    draft.estimate_min !== base.estimate_min
      ? { estimate_min: draft.estimate_min }
      : {}),
    ...(draft.source !== undefined &&
    draft.source !== base.source &&
    isValidTaskSource(draft.source)
      ? { source: draft.source }
      : {}),
    ...(draft.external_id !== undefined &&
    draft.external_id !== (base.external_id ?? null)
      ? { external_id: draft.external_id }
      : {}),
  };
}

export function editTask(
  base: Task,
  draft: TaskDraft,
  version: Task["version"],
): TaskCall {
  const changes = changedFields(base, draft);
  return (api, profile) =>
    api.tasks.edit({
      params: { profile, task: base.id },
      payload: { from_version: version, changes },
    });
}

export function editTaskDates(
  base: Task,
  draft: TaskDraft,
  version: Task["version"],
): TaskCall {
  const changes = dateChanges(base, draft);
  return (api, profile) =>
    api.tasks.edit({
      params: { profile, task: base.id },
      payload: { from_version: version, changes },
    });
}

export type SeriesRecurrence = Parameters<
  TodoHttpApi["tasks"]["createSeries"]
>[0]["payload"]["recurrence"];

// Create Series makes a NEW Task from the editor's current details and the
// recurrence; the Task being edited stays where it is (candidate 15,
// renderer.tsx:1359-1374; candidate 16, renderer.tsx:1395-1435). It carries no
// id, no Version, no External id and no Dependencies.
export function createSeries(
  base: Task,
  draft: TaskDraft,
  recurrence: SeriesRecurrence,
  dependsOn: readonly Task["id"][] = [],
): TaskCall {
  const newProject = draft.project_name?.trim();
  const task = {
    title: draft.title,
    description: draft.description || null,
    priority: draft.priority,
    energy: draft.energy,
    project_id: newProject
      ? null
      : draft.project_id !== undefined
        ? draft.project_id
        : base.project_id,
    ...(newProject ? { project_name: newProject } : {}),
    estimate_min:
      draft.estimate_min !== undefined ? draft.estimate_min : base.estimate_min,
    tags: draft.tags ?? base.tags,
    ...(draft.tag_names && draft.tag_names.length > 0
      ? { tag_names: [...draft.tag_names] }
      : {}),
    scheduled_at:
      draft.scheduled_at !== undefined ? draft.scheduled_at : base.scheduled_at,
    due_at: draft.due_at !== undefined ? draft.due_at : base.due_at,
    ...(dependsOn.length > 0 ? { depends_on: [...dependsOn] } : {}),
    source:
      draft.source && isValidTaskSource(draft.source)
        ? draft.source
        : ("manual" as const),
  };
  return (api, profile) =>
    api.tasks.createSeries({
      params: { profile },
      payload: { task, recurrence },
    });
}

// Save Series carries the editor's changed fields with the recurrence, at the
// Version the editor is on (candidate 16, renderer.tsx:1259-1268).
export function editSeries(
  base: Task,
  draft: TaskDraft,
  version: Task["version"],
  recurrence: SeriesRecurrence,
): TaskCall {
  const changes = changedFields(base, draft);
  return (api, profile) =>
    api.tasks.editSeries({
      params: { profile, task: base.id },
      payload: { from_version: version, changes, recurrence },
    });
}

export function setRecurrence(
  base: Task,
  draft: TaskDraft,
  version: Task["version"],
  recurrence: SeriesRecurrence | null,
): TaskCall {
  const changes = changedFields(base, draft);
  return (api, profile) =>
    api.tasks.setRecurrence({
      params: { profile, task: base.id },
      payload: { from_version: version, changes, recurrence },
    });
}

export function skipOccurrence(task: Task, version: Task["version"]): TaskCall {
  return (api, profile) =>
    api.tasks.skipOccurrence({
      params: { profile, task: task.id },
      payload: { from_version: version },
    });
}

export function transitionTask(task: Task, action: Transition): TaskCall {
  return (api, profile) =>
    api.tasks.transition({
      params: { profile, task: task.id },
      payload: { from_version: task.version, action },
    });
}

// A Dependency write is about the DEPENDENT, the Task that waits: `depend` and `undepend` are `POST /tasks/:task/dependencies`
// on it, with the blocker in the payload, and `from_version` is the dependent's Version. The Version is the one the
// person's view showed when the choice was made (the Dependency dialog's drawn rows, dependency-choices.ts), never the live
// Version at the click: a stale one is refused as a Conflict, not written over a change nobody saw.
export function addDependency(
  dependent: Task["id"],
  blocker: Task["id"],
  version: Task["version"],
): TaskCall {
  return (api, profile) =>
    api.tasks.depend({
      params: { profile, task: dependent },
      payload: { blocker_id: blocker, from_version: version },
    });
}

export function removeDependency(
  dependent: Task["id"],
  blocker: Task["id"],
  version: Task["version"],
): TaskCall {
  return (api, profile) =>
    api.tasks.undepend({
      params: { profile, task: dependent },
      payload: { blocker_id: blocker, from_version: version },
    });
}

export type ProfileId = ProfileSnapshot["profile_id"];
export type DeleteTaskQuery = Parameters<
  TodoHttpApi["tasks"]["delete"]
>[0]["query"];
export type MoveTaskPayload = Parameters<
  TodoHttpApi["tasks"]["move"]
>[0]["payload"];
export type CopyTaskPayload = Parameters<
  TodoHttpApi["tasks"]["copy"]
>[0]["payload"];
export type PurgeTaskPayload = Parameters<
  TodoHttpApi["tasks"]["purge"]
>[0]["payload"];
export type RevertTaskPayload = Parameters<
  TodoHttpApi["tasks"]["revert"]
>[0]["payload"];

export function deleteTaskPreview(
  task: Task["id"],
  fromVersion: Task["version"],
) {
  return (api: TodoHttpApi, profile: ProfileId) =>
    api.tasks.delete({
      params: { profile, task },
      query: { from_version: fromVersion, dry_run: true },
    });
}

export function deleteTaskCommit(
  task: Task["id"],
  fromVersion: Task["version"],
  options?: {
    readonly withDependencies?: boolean;
    readonly dependencyFingerprint?: string;
  },
): TaskCall {
  const query: DeleteTaskQuery = {
    from_version: fromVersion,
    dry_run: false,
    ...(options?.withDependencies ? { with_dependencies: true } : {}),
    ...(options?.dependencyFingerprint === undefined
      ? {}
      : { dependency_fingerprint: options.dependencyFingerprint }),
  };
  return (api, profile) =>
    api.tasks.delete({ params: { profile, task }, query });
}

export function purgeTaskPreview(
  task: Task["id"],
  fromVersion: Task["version"],
) {
  return (api: TodoHttpApi, profile: ProfileId) =>
    api.tasks.purge({
      params: { profile, task },
      payload: { from_version: fromVersion, dry_run: true },
    });
}

export function purgeTaskCommit(
  task: Task["id"],
  fromVersion: Task["version"],
): TaskCall {
  return (api, profile) =>
    api.tasks.purge({
      params: { profile, task },
      payload: { from_version: fromVersion, dry_run: false },
    });
}

export function moveTaskPreview(
  task: Task["id"],
  fromVersion: Task["version"],
  destination: ProfileId,
) {
  return (api: TodoHttpApi, profile: ProfileId) =>
    api.tasks.move({
      params: { profile, task },
      payload: {
        from_version: fromVersion,
        destination_profile: destination,
        dry_run: true,
      },
    });
}

export function moveTaskCommit(
  task: Task["id"],
  fromVersion: Task["version"],
  destination: ProfileId,
): TaskCall {
  return (api, profile) =>
    api.tasks.move({
      params: { profile, task },
      payload: {
        from_version: fromVersion,
        destination_profile: destination,
        dry_run: false,
      },
    });
}

export function copyTaskPreview(
  task: Task["id"],
  fromVersion: Task["version"],
  destination: ProfileId,
) {
  return (api: TodoHttpApi, profile: ProfileId) =>
    api.tasks.copy({
      params: { profile, task },
      payload: {
        from_version: fromVersion,
        destination_profile: destination,
        dry_run: true,
      },
    });
}

export function copyTaskCommit(
  task: Task["id"],
  fromVersion: Task["version"],
  destination: ProfileId,
) {
  return (api: TodoHttpApi, profile: ProfileId) =>
    api.tasks.copy({
      params: { profile, task },
      payload: {
        from_version: fromVersion,
        destination_profile: destination,
        dry_run: false,
      },
    });
}

export function revertTask(
  task: Task["id"],
  fromVersion: Task["version"],
  seq: OpLogEntry["seq"],
): TaskCall {
  return (api, profile) =>
    api.tasks.revert({
      params: { profile, task },
      payload: {
        from_version: fromVersion,
        seq: seq as RevertTaskPayload["seq"],
      },
    });
}
