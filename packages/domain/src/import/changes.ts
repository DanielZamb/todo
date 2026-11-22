import { Schema } from "effect";
import type { TagId } from "../entities/ids.ts";
import type { Task } from "../entities/task.ts";
import type { ImportItem } from "../task-input/import.ts";
import { tagNames } from "../task-input/tag-name.ts";
import { TaskPatch } from "../task-input/task.ts";

const decodeChanges = Schema.decodeUnknownSync(TaskPatch);
const same = (a: unknown, b: unknown) =>
  JSON.stringify(a) === JSON.stringify(b);

export function importChanges(
  item: ImportItem,
  before: Task | null,
  projectName: string,
  tagId: (name: string) => TagId | undefined,
) {
  const { project_name, ...fields } = item;
  const changes = decodeChanges({
    ...fields,
    ...(item.tags === undefined ? {} : { tags: item.tags ?? [] }),
    ...(project_name === undefined || item.project_id !== undefined
      ? {}
      : { project_name: project_name ?? "" }),
    ...(item.tag_names === undefined
      ? {}
      : { tag_names: item.tag_names ?? [] }),
  });
  const tags = new Set([
    ...(changes.tags ?? []).map((id) => JSON.stringify(["id", id])),
    ...tagNames(changes.tag_names ?? []).map((name) => {
      const id = tagId(name);
      return JSON.stringify(id === undefined ? ["name", name] : ["id", id]);
    }),
  ]);
  const tagsChanged = !same(
    [...tags].sort(),
    (before?.tags ?? []).map((id) => JSON.stringify(["id", id])).sort(),
  );
  const changedFields = Object.entries(changes).flatMap(([field, value]) => {
    if (field === "tags" || field === "tag_names")
      return tagsChanged ? [field] : [];
    const old =
      field === "project_name"
        ? projectName
        : before
          ? Reflect.get(before, field)
          : undefined;
    return same(old, value) ? [] : [field];
  });
  return { changes, changedFields };
}
