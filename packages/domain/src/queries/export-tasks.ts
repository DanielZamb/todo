import type { Project } from "../entities/project.ts";
import type { Task } from "../entities/task.ts";
import type { CalendarDate } from "../entities/time.ts";
import { filterListView } from "../task-query/filter/evaluate.ts";
import { compareTaskDay, taskDay } from "../time/task-day.ts";
import { endOfPlanningWeek } from "./planning-week.ts";

export type ExportScope =
  | { readonly kind: "all" | "today" | "weekly" }
  | { readonly kind: "project"; readonly name: string }
  | { readonly kind: "id"; readonly id: string };

export function selectExportTasks<Row extends Task>(
  rows: readonly Row[],
  scope: ExportScope,
  clock: { readonly day: CalendarDate },
  projects: readonly Pick<Project, "id" | "name">[],
): readonly Row[] {
  switch (scope.kind) {
    case "all":
      return rows;
    case "today":
      return filterListView(rows, { today: true }, clock);
    case "weekly": {
      const end = endOfPlanningWeek(clock.day);
      return rows.filter((task) => {
        const due = compareTaskDay(taskDay(task.due_at), end);
        return due === -1 || due === 0;
      });
    }
    case "project": {
      if (!scope.name) return rows;
      const matching = new Set(
        projects.filter(({ name }) => name === scope.name).map(({ id }) => id),
      );
      return rows.filter(
        ({ project_id }) => project_id !== null && matching.has(project_id),
      );
    }
    case "id":
      return rows.filter(({ id }) => id === scope.id);
  }
}
