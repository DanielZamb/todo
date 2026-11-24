import {
  type EditTaskInput,
  type Instant,
  type ProfileId,
  Project,
  ProjectId,
  Tag,
  TagId,
  type Task,
  tagNames,
} from "@todo/domain";
import { Schema } from "effect";
import type { TaskDefinitions } from "../projection/task-definitions.ts";
import type { ReadLease } from "../sqlite/transactions.ts";

const decodeProject = Schema.decodeUnknownSync(Project);
const decodeTag = Schema.decodeUnknownSync(Tag);
const projectId = Schema.decodeUnknownSync(ProjectId);
const tagId = Schema.decodeUnknownSync(TagId);

type MetadataInput = Pick<
  EditTaskInput["changes"],
  "project_id" | "project_name" | "tags" | "tag_names"
>;

type MetadataDecision =
  | {
      readonly kind: "resolved";
      readonly task: Task;
      readonly definitions: TaskDefinitions;
      readonly added: TaskDefinitions;
    }
  | {
      readonly kind: "refused";
      readonly reason: "validation" | "conflict";
    };

export function knownTaskDefinitions(
  reader: ReadLease,
  task: Task,
): TaskDefinitions {
  const { profile_id, project_id } = task;
  const [row] =
    project_id === null
      ? []
      : reader.all(
          "SELECT * FROM projects WHERE profile_id = ? AND id = ?",
          profile_id,
          project_id,
        );
  const tags: Tag[] = [];
  for (const id of task.tags) {
    const [tag] = reader.all(
      "SELECT * FROM tags WHERE profile_id = ? AND id = ?",
      profile_id,
      id,
    );
    if (tag !== undefined) tags.push(decodeTag(tag));
  }
  return { project: row === undefined ? null : decodeProject(row), tags };
}

export function taskDefinitions(
  reader: ReadLease,
  task: Task,
): TaskDefinitions | null {
  const found = knownTaskDefinitions(reader, task);
  if (task.project_id !== null && found.project === null) return null;
  if (found.tags.length !== task.tags.length) return null;
  return found;
}

function resolveProject(
  reader: ReadLease,
  profile: ProfileId,
  name: string,
  time: Instant,
) {
  const [row] = reader.all(
    "SELECT * FROM projects WHERE profile_id = ? AND name = ?",
    profile,
    name,
  );
  if (row !== undefined) return { project: decodeProject(row), added: null };
  const id = projectId(crypto.randomUUID());
  if (reader.all("SELECT id FROM projects WHERE id = ?", id).length)
    return null;
  const project = {
    id,
    profile_id: profile,
    name,
    created_at: time,
    updated_at: time,
  };
  return { project, added: project };
}

function resolveTags(
  reader: ReadLease,
  profile: ProfileId,
  inputs: readonly string[],
) {
  const tags: Tag[] = [];
  const added: Tag[] = [];
  const ids = new Set<TagId>();
  for (const name of tagNames(inputs)) {
    const [row] = reader.all(
      "SELECT * FROM tags WHERE profile_id = ? AND name = ?",
      profile,
      name,
    );
    if (row !== undefined) {
      const tag = decodeTag(row);
      tags.push(tag);
      ids.add(tag.id);
      continue;
    }

    const id = tagId(crypto.randomUUID());
    if (
      ids.has(id) ||
      reader.all("SELECT id FROM tags WHERE id = ?", id).length
    )
      return null;
    const tag = { id, profile_id: profile, name };
    tags.push(tag);
    added.push(tag);
    ids.add(id);
  }
  return { tags, added };
}

export function resolveMetadata(
  reader: ReadLease,
  task: Task,
  input: MetadataInput,
  time: Instant,
): MetadataDecision {
  const invalid = { kind: "refused", reason: "validation" } as const;
  const conflict = { kind: "refused", reason: "conflict" } as const;
  const { profile_id } = task;
  const { project_name, tag_names, tags } = input;
  let project_id = task.project_id;
  let namedProject: Project | null = null;
  let newProject: Project | null = null;
  if (project_name !== undefined && input.project_id == null) {
    project_id = null;
    if (project_name !== "") {
      const resolved = resolveProject(reader, profile_id, project_name, time);
      if (!resolved) return conflict;
      ({ project: namedProject, added: newProject } = resolved);
      project_id = namedProject.id;
    }
  }

  const named =
    tag_names === undefined
      ? { tags: [], added: [] }
      : resolveTags(reader, profile_id, tag_names);
  if (!named) return conflict;
  const tagIds =
    tag_names === undefined
      ? task.tags
      : [...new Set([...(tags ?? []), ...named.tags.map((tag) => tag.id)])];
  const namedById = new Map(named.tags.map((tag) => [tag.id, tag]));
  const known = taskDefinitions(reader, {
    ...task,
    project_id: namedProject === null ? project_id : null,
    tags: tagIds.filter((id) => !namedById.has(id)),
  });
  if (!known) return invalid;
  const definitionsById = new Map(
    [...known.tags, ...named.tags].map((tag) => [tag.id, tag]),
  );
  const definitions: Tag[] = [];
  for (const id of tagIds) {
    const tag = definitionsById.get(id);
    if (!tag) throw new Error("Resolved Tag definition is missing");
    definitions.push(tag);
  }
  return {
    kind: "resolved",
    task: { ...task, project_id, tags: tagIds },
    definitions: { project: namedProject ?? known.project, tags: definitions },
    added: { project: newProject, tags: named.added },
  };
}
