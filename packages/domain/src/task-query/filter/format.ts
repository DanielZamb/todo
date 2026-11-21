import type {
  FilterDay,
  FilterNumber,
  TaskFilter,
  TaskPredicate,
} from "./ast.ts";

function label(value: string): string {
  return value === "" || /[\s"\\]/u.test(value)
    ? `"${value.replace(/[\\"]/gu, "\\$&")}"`
    : value;
}

function dayWord(day: FilterDay): string {
  switch (day.kind) {
    case "missing":
      return "none";
    case "date":
      return day.day;
    case "weekday":
      return day.weekday.slice(0, 3);
    case "today":
    case "tomorrow":
      return day.kind;
  }
}

function numberWord(
  field: "e" | "est",
  number: FilterNumber<string | number>,
): string {
  switch (number.kind) {
    case "missing":
      return `${field}:none`;
    case "equal":
      return field === "e" ? `e${number.value}` : `est=${number.value}`;
    case "comparison":
      return field + number.operator + number.value;
  }
}

export function formatTaskPredicate(predicate: TaskPredicate): string {
  switch (predicate.kind) {
    case "ProjectName":
      return `@${label(predicate.name)}`;
    case "ProjectId":
      return `project-id:${label(predicate.id)}`;
    case "TagName":
      return `#${label(predicate.name)}`;
    case "TagId":
      return `tag-id:${label(predicate.id)}`;
    case "Status":
      return `s:${predicate.status}`;
    case "Priority":
      return predicate.priority.toLowerCase();
    case "Energy":
      return numberWord("e", predicate.number);
    case "Estimate":
      return numberWord("est", predicate.number);
    case "Due":
      return `due:${dayWord(predicate.day)}`;
    case "Scheduled":
      return `sch:${dayWord(predicate.day)}`;
    case "Ready":
      return "ready";
    case "Blocked":
      return "blocked";
    case "Attachment":
      return `attachment:${label(predicate.substring)}`;
    case "IdPrefix":
      return `id:${predicate.prefix}`;
  }
}

export function formatTaskFilter(filter: TaskFilter): string {
  return filter.predicates.map(formatTaskPredicate).join(" ");
}
