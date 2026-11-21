import type { Task } from "@todo/domain";

const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function dueKey(task: Task) {
  const due = task.due_at;
  if (due === null) return null;
  return due.kind === "date" ? due.date : due.utc;
}

function compareDue(a: string | null, b: string | null): number {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return compareText(a, b);
}

export function compareCatalogTasks(a: Task, b: Task): number {
  return (
    compareText(a.priority, b.priority) ||
    compareDue(dueKey(a), dueKey(b)) ||
    compareText(a.created_at, b.created_at) ||
    compareText(a.id, b.id)
  );
}

const names = new Intl.Collator("und", {
  usage: "sort",
  sensitivity: "accent",
  numeric: true,
});

type Named = { readonly name: string; readonly id: string };

export function compareNames(a: Named, b: Named): number {
  return (
    names.compare(a.name, b.name) ||
    compareText(a.name, b.name) ||
    compareText(a.id, b.id)
  );
}
