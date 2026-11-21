import { ViewClock } from "@todo/contract";
import {
  DependencyEdge,
  Profile,
  Project,
  Tag,
  Task,
  TaskTime,
} from "@todo/domain";
import { Schema } from "effect";
import type { ProfileCut } from "../src/index.ts";

export const at = "2026-11-13T15:00:00Z";
export const profile = Schema.decodeUnknownSync(Profile)({
  id: "work",
  name: "Work",
  created_at: at,
  updated_at: at,
});
export const clock = (day = "2026-11-13", time_zone = "UTC", now = at) =>
  Schema.decodeUnknownSync(ViewClock)({ now, day, time_zone });

export function task(id: string, fields: Record<string, unknown> = {}) {
  return Schema.decodeUnknownSync(Task)({
    id,
    profile_id: profile.id,
    title: `Task ${id}`,
    status: "open",
    version: 1,
    description: null,
    project_id: null,
    priority: "P2",
    scheduled_at: null,
    due_at: null,
    energy: null,
    estimate_min: null,
    source: "fixture",
    tags: [],
    occurrence: null,
    created_at: at,
    updated_at: at,
    completed_at: null,
    deleted_at: null,
    ...fields,
  });
}

export const edge = (
  dependent_id: string,
  blocker_id: string,
  profile_id: string = profile.id,
) =>
  Schema.decodeUnknownSync(DependencyEdge)({
    profile_id,
    dependent_id,
    blocker_id,
  });

export const project = (
  id: string,
  name: string,
  profile_id: string = profile.id,
) =>
  Schema.decodeUnknownSync(Project)({
    id,
    name,
    profile_id,
    created_at: at,
    updated_at: at,
  });
export const tag = (
  id: string,
  name: string,
  profile_id: string = profile.id,
) => Schema.decodeUnknownSync(Tag)({ id, name, profile_id });
export const date = (day: string) =>
  Schema.decodeUnknownSync(TaskTime)({ kind: "date", date: day });
export const instant = (utc: string, time_zone: string) =>
  Schema.decodeUnknownSync(TaskTime)({ kind: "instant", utc, time_zone });

export const cut = (fields: Partial<ProfileCut> = {}): ProfileCut => ({
  profile,
  tasks: [],
  projects: [],
  tags: [],
  dependencies: [],
  series: [],
  view_clock: clock(),
  ...fields,
});

export const diamond = cut({
  tasks: [
    task("D", { energy: 4, priority: "P1" }),
    task("C", { status: "snoozed", energy: 3 }),
    task("B", { energy: 2 }),
    task("A", { energy: 1 }),
  ],
  dependencies: [
    edge("D", "C"),
    edge("B", "A"),
    edge("D", "B"),
    edge("C", "A"),
  ],
});

export const catalogFixture = cut({
  tasks: [
    task("T7"),
    task("T6", { status: "cancelled", due_at: date("2026-11-01") }),
    task("T5", {
      priority: "P1",
      status: "done",
      project_id: "empty",
      tags: ["empty"],
    }),
    task("T4", { priority: "P4", tags: ["home"] }),
    task("T3", {
      priority: "P3",
      scheduled_at: date("2026-11-20"),
      project_id: "travel",
      tags: ["travel"],
    }),
    task("T2", { due_at: date("2026-11-13") }),
    task("T1", {
      priority: "P1",
      due_at: date("2026-11-12"),
      scheduled_at: date("2026-11-13"),
      project_id: "home",
      tags: ["home"],
    }),
  ],
  projects: [
    project("travel", "Travel"),
    project("home", "Home"),
    project("empty", "Empty"),
  ],
  tags: [tag("travel", "travel"), tag("home", "home"), tag("empty", "empty")],
  dependencies: [edge("T7", "T2")],
});
