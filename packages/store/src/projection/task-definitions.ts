import { type ProfileId, Project, Tag } from "@todo/domain";
import { Schema } from "effect";
import type { ReadLease, WriteLease } from "../sqlite/transactions.ts";

const decodeProject = Schema.decodeUnknownSync(Project);
const decodeTag = Schema.decodeUnknownSync(Tag);

export type TaskDefinitions = {
  readonly project: Project | null;
  readonly tags: readonly Tag[];
};

export function readProjects(reader: ReadLease, profile: ProfileId) {
  return materializeProjects(readProjectRows(reader, profile));
}

export function readTags(reader: ReadLease, profile: ProfileId) {
  return materializeTags(readTagRows(reader, profile));
}

export function readProjectRows(reader: ReadLease, profile: ProfileId) {
  return reader.all(
    "SELECT * FROM projects WHERE profile_id = ? ORDER BY id",
    profile,
  );
}

export function readTagRows(reader: ReadLease, profile: ProfileId) {
  return reader.all(
    "SELECT * FROM tags WHERE profile_id = ? ORDER BY id",
    profile,
  );
}

export function materializeProjects(rows: readonly unknown[]) {
  return rows.map((row) => decodeProject(row));
}

export function materializeTags(rows: readonly unknown[]) {
  return rows.map((row) => decodeTag(row));
}

export function projectDefinitions(
  writer: WriteLease,
  { project, tags }: TaskDefinitions,
) {
  if (
    project &&
    writer.run(
      "INSERT INTO projects(id, profile_id, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
      project.id,
      project.profile_id,
      project.name,
      project.created_at,
      project.updated_at,
    ).changes !== 1
  )
    throw new Error("Project projection did not insert one row");
  for (const tag of tags)
    if (
      writer.run(
        "INSERT INTO tags(id, profile_id, name) VALUES (?, ?, ?)",
        tag.id,
        tag.profile_id,
        tag.name,
      ).changes !== 1
    )
      throw new Error("Tag projection did not insert one row");
}
