import { Profile, Project, Tag, TaskId } from "@todo/domain";
import { Schema } from "effect";
import { NonnegativeInteger } from "./view.ts";

export const ProjectSummary = Project.pipe(
  Schema.fieldsAssign({ open_task_count: NonnegativeInteger }),
);
export type ProjectSummary = typeof ProjectSummary.Type;

export const TagSummary = Tag.pipe(
  Schema.fieldsAssign({ open_task_count: NonnegativeInteger }),
);
export type TagSummary = typeof TagSummary.Type;

const group = <const Name extends string>(name: Name) =>
  Schema.Struct({
    name: Schema.Literal(name),
    task_ids: Schema.Array(TaskId),
  });

export const ProfileCatalog = Schema.Struct({
  profile: Profile,
  projects: Schema.Array(ProjectSummary),
  tags: Schema.Array(TagSummary),
  counts: Schema.Struct({
    all: NonnegativeInteger,
    today: NonnegativeInteger,
    overdue: NonnegativeInteger,
    scheduled: NonnegativeInteger,
    inbox: NonnegativeInteger,
  }),
  views: Schema.Struct({
    all: Schema.Tuple([group("P1"), group("P2"), group("P3"), group("P4")]),
    today: Schema.Tuple([
      group("Overdue"),
      group("Due today"),
      group("Scheduled today"),
    ]),
    overdue: Schema.Tuple([group("Overdue")]),
    scheduled: Schema.Tuple([group("Scheduled")]),
    inbox: Schema.Tuple([group("Inbox")]),
  }),
  dependency_order: Schema.Array(TaskId),
  lightest_first: Schema.Array(TaskId),
});
export type ProfileCatalog = typeof ProfileCatalog.Type;
