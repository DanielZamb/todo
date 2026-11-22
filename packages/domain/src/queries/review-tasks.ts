import type { Project } from "../entities/project.ts";
import type { Task } from "../entities/task.ts";
import type { CalendarDate, Instant } from "../entities/time.ts";
import { filterListView } from "../task-query/filter/evaluate.ts";
import { compareTaskDay, taskDay } from "../time/task-day.ts";
import { endOfPlanningWeek } from "./planning-week.ts";

export type ReviewPeriod = "daily" | "weekly";
type ReviewGroupName =
  | "Overdue"
  | "Scheduled"
  | "Inbox"
  | "Stale Inbox"
  | "Missing Metadata";

export function reviewTaskGroups<Row extends Task>(
  rows: readonly Row[],
  period: ReviewPeriod,
  clock: { readonly day: CalendarDate; readonly now: Instant },
  projects: readonly Pick<Project, "id" | "name">[],
): readonly {
  readonly name: ReviewGroupName;
  readonly tasks: readonly Row[];
}[] {
  const open = rows
    .filter(({ status }) => status === "open")
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const overdue = filterListView(open, { overdue: true }, clock);
  const inbox = filterListView(open, { inbox: true }, clock);
  const overdueIds = new Set(overdue.map(({ id }) => id));
  const eligible = open.filter(({ id }) => !overdueIds.has(id));
  const end = endOfPlanningWeek(clock.day);
  const scheduled =
    period === "daily"
      ? filterListView(eligible, { today: true }, clock)
      : eligible.filter((task) => {
          const due = compareTaskDay(taskDay(task.due_at), end);
          return due === -1 || due === 0;
        });
  const groups: readonly { name: ReviewGroupName; tasks: readonly Row[] }[] = [
    { name: "Overdue", tasks: overdue },
    { name: "Scheduled", tasks: scheduled },
  ];
  if (period === "daily") return [...groups, { name: "Inbox", tasks: inbox }];

  const staleBefore = Date.parse(clock.now) - 7 * 86_400_000;
  const namedProjects = new Set(
    projects.filter(({ name }) => name).map(({ id }) => id),
  );
  return [
    ...groups,
    {
      name: "Stale Inbox",
      tasks: inbox.filter(
        ({ created_at }) => Date.parse(created_at) < staleBefore,
      ),
    },
    {
      name: "Missing Metadata",
      tasks: open.filter(
        ({ project_id, due_at, scheduled_at }) =>
          project_id === null ||
          !namedProjects.has(project_id) ||
          (due_at === null && scheduled_at === null),
      ),
    },
  ];
}
