import { ClientFailure, HttpRefusal } from "@todo/client-core";
import type { QuickAddDraft, QuickAddInput, Task } from "@todo/contract";
import { type QuickAddSpanKind, quickAddSpans } from "./quick-add-spans.ts";
import { timeLabel } from "./task-time.ts";

export const QUICK_ADD_PRIORITIES = ["P1", "P2", "P3", "P4"] as const;
export const MAX_QUICK_ADD_DEPENDENCIES = 13;
export type QuickAddHintIcon = "calendarDays" | "priority" | "tags" | "folder";

const dateWords = [
  "today",
  "tomorrow",
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
  "sunday",
] as const;

export const QUICK_ADD_HINTS: readonly {
  readonly kind: Exclude<QuickAddSpanKind, "title" | "scheduled">;
  readonly icon: QuickAddHintIcon;
  readonly label: string;
  readonly insert: string;
}[] = [
  { kind: "due", icon: "calendarDays", label: "tomorrow", insert: "tomorrow" },
  { kind: "priority", icon: "priority", label: "p1", insert: "p1" },
  { kind: "tag", icon: "tags", label: "tag", insert: "#" },
  { kind: "project", icon: "folder", label: "project", insert: "@" },
];

export function quickAddTokenName(text: string): string {
  return text.slice(1).replace(/^["']|["']$/g, "");
}

function quoteQuickAddToken(sigil: string, name: string): string {
  return /\s/.test(name) ? `${sigil}"${name}"` : `${sigil}${name}`;
}

export function caretWord(
  text: string,
  caret: number,
): { readonly word: string; readonly start: number } {
  const before = text.slice(0, Math.min(caret, text.length));
  const quotedToken = /([#@])"([^"]*)$/.exec(before);
  const word = quotedToken
    ? quotedToken[0]
    : (/(\S*)$/.exec(before)?.[1] ?? "");
  return { word, start: before.length - word.length };
}

export function suggestionsFor(
  word: string,
  tags: readonly string[],
  projects: readonly string[],
): readonly string[] {
  const lower = word.toLowerCase();
  if (word.startsWith("#") || word.startsWith("@")) {
    const query = quickAddTokenName(word).toLowerCase();
    const names = word.startsWith("#") ? tags : projects;
    return names
      .filter(
        (name) =>
          name.toLowerCase().startsWith(query) && name.toLowerCase() !== query,
      )
      .slice(0, 5)
      .map((name) => quoteQuickAddToken(word[0] ?? "#", name));
  }
  if (/^p[1-4]?$/.test(lower))
    return ["p1", "p2", "p3", "p4"].filter(
      (value) => value.startsWith(lower) && value !== lower,
    );
  if (lower.length >= 2)
    return dateWords
      .filter((value) => value.startsWith(lower) && value !== lower)
      .slice(0, 3);
  return [];
}

export function toggleQuickAddDependency(
  current: readonly Task["id"][],
  taskId: Task["id"],
): readonly Task["id"][] {
  if (current.includes(taskId)) return current.filter((id) => id !== taskId);
  if (current.length >= MAX_QUICK_ADD_DEPENDENCIES) return current;
  return [...current, taskId];
}

export function adjustQuickAddPriority(
  draft: QuickAddDraft,
  priority: QuickAddDraft["priority"],
): QuickAddDraft {
  return { ...draft, priority };
}

export type QuickAddChip = {
  id: string;
  kind: "priority" | "project" | "tag" | "due" | "scheduled";
  label: string;
  value: string;
};

export function quickAddTimeZone(): QuickAddInput["time_zone"] {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return (zone && zone.length > 0 ? zone : "UTC") as QuickAddInput["time_zone"];
}

export function quickAddInput(
  rawText: string,
  now = new Date().toISOString(),
  timeZone: string = quickAddTimeZone(),
): QuickAddInput | undefined {
  const trimmed = rawText.trim();
  if (!trimmed) return undefined;
  const resolvedZone =
    timeZone.trim().length > 0 ? timeZone.trim() : quickAddTimeZone();
  return {
    text: trimmed as QuickAddInput["text"],
    now: now as QuickAddInput["now"],
    time_zone: resolvedZone as QuickAddInput["time_zone"],
  };
}

export function hasQuickAddTokens(rawText: string): boolean {
  return quickAddSpans(rawText).some((span) => span.kind !== "title");
}

export function quickAddChips(
  draft: QuickAddDraft,
  options?: { zone?: string; now?: Date },
): QuickAddChip[] {
  const chips: QuickAddChip[] = [];
  if (draft.priority && draft.priority !== "P3")
    chips.push({
      id: "priority",
      kind: "priority",
      label: "Priority",
      value: draft.priority,
    });
  if (draft.project)
    chips.push({
      id: "project",
      kind: "project",
      label: "Project",
      value: draft.project,
    });
  for (const tag of draft.tags)
    chips.push({
      id: `tag:${tag}`,
      kind: "tag",
      label: "Tag",
      value: `#${tag}`,
    });
  if (draft.due_at)
    chips.push({
      id: "due",
      kind: "due",
      label: "Due",
      value: timeLabel(draft.due_at as NonNullable<Task["due_at"]>, options),
    });
  if (draft.scheduled_at)
    chips.push({
      id: "scheduled",
      kind: "scheduled",
      label: "Scheduled",
      value: timeLabel(
        draft.scheduled_at as NonNullable<Task["scheduled_at"]>,
        options,
      ),
    });
  return chips;
}

export function removeQuickAddChip(
  draft: QuickAddDraft,
  chipId: string,
): QuickAddDraft {
  if (chipId === "priority")
    return { ...draft, priority: "P3" as QuickAddDraft["priority"] };
  if (chipId === "project") return { ...draft, project: null };
  if (chipId.startsWith("tag:")) {
    const target = chipId.slice("tag:".length);
    return { ...draft, tags: draft.tags.filter((tag) => tag !== target) };
  }
  if (chipId === "due") return { ...draft, due_at: null };
  if (chipId === "scheduled") return { ...draft, scheduled_at: null };
  return draft;
}

export function applyQuickAddIgnored(
  draft: QuickAddDraft,
  ignored: readonly string[],
): QuickAddDraft {
  return ignored.reduce(
    (current, chipId) => removeQuickAddChip(current, chipId),
    draft,
  );
}

export function quickAddErrorMessage(error: unknown): string {
  if (error instanceof HttpRefusal) {
    const message =
      typeof error.body === "object" &&
      error.body !== null &&
      "message" in error.body &&
      typeof error.body.message === "string"
        ? error.body.message
        : undefined;
    if (error.status === 422 || error.status === 400)
      return message ?? "Check the quick-add syntax and try again.";
    if (error.status === 401 || error.status === 403)
      return "Your session is not authorized to parse quick-add tokens.";
    return (
      message ?? `Could not parse quick-add tokens (HTTP ${error.status}).`
    );
  }
  if (error instanceof ClientFailure) {
    if (error.code === "cancelled" || error.code === "stale_scope") return "";
    return error.message || "Could not parse quick-add tokens.";
  }
  if (error instanceof Error && error.message) return error.message;
  return "Could not parse quick-add tokens.";
}

export function quickAddSubmitPlan({
  rawText,
  draft,
  draftSource,
}: {
  rawText: string;
  draft: QuickAddDraft | undefined;
  draftSource: string | undefined;
}):
  | { kind: "parsed"; draft: QuickAddDraft }
  | { kind: "plain"; title: string }
  | undefined {
  const trimmed = rawText.trim();
  if (!trimmed) return undefined;
  if (draft && draftSource !== undefined && draftSource.trim() === trimmed)
    return { kind: "parsed", draft };
  return { kind: "plain", title: rawText };
}
