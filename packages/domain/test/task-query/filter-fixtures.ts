import {
  CalendarDate,
  filterTaskCandidates,
  type Project,
  ProjectId,
  parseTaskFilter,
  type Tag,
  TagId,
  type Task,
  type TaskFilterRead,
  TaskTime,
} from "@todo/domain";
import { Schema } from "effect";
import { at, graph, profile, task } from "../graph/fixtures.ts";

export const day = Schema.decodeUnknownSync(CalendarDate);
export const time = Schema.decodeUnknownSync(TaskTime);
export const projectId = Schema.decodeUnknownSync(ProjectId);
export const tagId = Schema.decodeUnknownSync(TagId);
export const clock = { day: day("2030-11-01") };

export function project(name: string, id: string): Project {
  return {
    id: projectId(id),
    name,
    profile_id: profile,
    created_at: at,
    updated_at: at,
  };
}

export function tag(name: string, id: string): Tag {
  return { id: tagId(id), name, profile_id: profile };
}

export function read(
  tasks: readonly Task[],
  projects: readonly Project[] = [],
  tags: readonly Tag[] = [],
): TaskFilterRead {
  return { graph: graph(tasks), projects, tags };
}

export function filter(source: string) {
  const parsed = parseTaskFilter(source);
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.errors));
  return parsed.filter;
}

export function ids(
  cut: TaskFilterRead,
  source: string,
  planningDay = clock.day,
  orderedTaskIds = cut.graph.tasks().map(({ id }) => id),
) {
  return filterTaskCandidates({
    read: cut,
    clock: { day: planningDay },
    filter: filter(source),
    orderedTaskIds,
  }).map(({ id }) => id);
}

export const dates = {
  past: time({ kind: "date", date: "2030-10-31" }),
  today: time({ kind: "date", date: "2030-11-01" }),
  tomorrow: time({ kind: "date", date: "2030-11-02" }),
  bogota: time({
    kind: "instant",
    utc: "2030-11-02T01:00:00Z",
    time_zone: "America/Bogota",
  }),
  utc: time({ kind: "instant", utc: "2030-11-02T01:00:00Z", time_zone: "UTC" }),
};

export function renewCut() {
  const launch = project("Client Launch", "launch");
  const ops = tag(" Ops ", "ops-a");
  const renew = {
    project_id: launch.id,
    tags: [ops.id],
    priority: "P1",
    energy: 3,
    estimate_min: 29,
    due_at: dates.bogota,
  } as const;
  return read(
    [
      task("renew", { ...renew, title: "Renew contract" }),
      task("thirty", {
        ...renew,
        title: "Renew contract at 30",
        estimate_min: 30,
      }),
      task("later", { ...renew, due_at: dates.utc }),
      task("only-scheduled", {
        ...renew,
        due_at: null,
        scheduled_at: dates.bogota,
      }),
      task("energy-two", { ...renew, energy: 2 }),
    ],
    [launch],
    [ops],
  );
}

export function planningTasks(expensiveDescription: string) {
  return [
    task("overdue", {
      title: "Rent late",
      due_at: dates.past,
      scheduled_at: dates.today,
    }),
    task("closed", { title: "Rent done", status: "done", due_at: dates.today }),
    task("cancelled", {
      title: "Rent cancelled",
      status: "cancelled",
      scheduled_at: dates.today,
    }),
    task("due", {
      title: "Rent due",
      due_at: dates.today,
      scheduled_at: dates.today,
    }),
    task("scheduled", { title: "Rent scheduled", scheduled_at: dates.today }),
    task("snoozed", {
      title: "Rent snoozed",
      status: "snoozed",
      due_at: dates.today,
    }),
    task("expensive", {
      title: "Rent future",
      due_at: dates.tomorrow,
      description: expensiveDescription,
    }),
    task("inbox", { title: "Rent inbox" }),
  ];
}
