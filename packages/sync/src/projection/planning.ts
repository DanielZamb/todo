import { compareTaskDay, type Task, type TaskDay, taskDay } from "@todo/domain";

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
export function planningMembership(task: Task, day: Exclude<TaskDay, null>) {
  if (task.status !== "open") return null;
  const due = compareTaskDay(taskDay(task.due_at), day);
  const scheduled = compareTaskDay(taskDay(task.scheduled_at), day);
  return {
    today: todayGroup(due, scheduled),
    overdue: due === -1,
    dueToday: due === 0,
    scheduledToday: scheduled === 0,
    scheduled: scheduled !== null,
    inbox: due === null && scheduled === null,
  };
}
