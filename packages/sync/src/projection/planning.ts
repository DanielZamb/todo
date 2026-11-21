import {
  type CalendarDate,
  compareTaskDay,
  type Task,
  taskDay,
} from "@todo/domain";

type TodayGroup = "Overdue" | "Due today" | "Scheduled today";

function todayGroup(
  due: ReturnType<typeof compareTaskDay>,
  scheduled: ReturnType<typeof compareTaskDay>,
): TodayGroup | null {
  if (due === -1) return "Overdue";
  if (due === 0) return "Due today";
  if (scheduled === 0) return "Scheduled today";
  return null;
}

/** Membership for the open-only planning views, at the supplied Planning day. */
export function planningMembership(task: Task, day: CalendarDate) {
  if (task.status !== "open") return null;
  const due = compareTaskDay(taskDay(task.due_at), day);
  const scheduled = compareTaskDay(taskDay(task.scheduled_at), day);
  return {
    today: todayGroup(due, scheduled),
    scheduled: scheduled !== null,
    inbox: due === null && scheduled === null,
  };
}
