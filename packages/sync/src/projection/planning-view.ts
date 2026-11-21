import type { PlanningView } from "@todo/contract";
import type { Task, TaskDay } from "@todo/domain";
import { planningMembership } from "./planning.ts";

type Membership = NonNullable<ReturnType<typeof planningMembership>>;
type Group = PlanningView["groups"][number];
type PlanningGroup = readonly [
  Group["name"],
  Exclude<keyof Membership, "today">,
];
const groupsByView = {
  today: [
    ["Overdue", "overdue"],
    ["Due today", "dueToday"],
    ["Scheduled today", "scheduledToday"],
  ],
  overdue: [["Overdue", "overdue"]],
  scheduled: [["Scheduled", "scheduled"]],
  inbox: [["Inbox", "inbox"]],
} as const satisfies Record<PlanningView["name"], readonly PlanningGroup[]>;

export function derivePlanningView(
  name: PlanningView["name"],
  now: PlanningView["now"],
  day: Exclude<TaskDay, null>,
  tasks: readonly Task[],
): PlanningView {
  const members = tasks.map((task) => ({
    task,
    membership: planningMembership(task, day),
  }));
  const groups = groupsByView[name].map(([group, key]) => ({
    name: group,
    tasks: members
      .filter(({ membership }) => membership?.[key])
      .map(({ task }) => task),
  }));
  return { name, now, groups };
}
