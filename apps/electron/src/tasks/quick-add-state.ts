import { ClientFailure, HttpRefusal } from "@todo/client-core";
import type { QuickAddDraft, QuickAddInput, Task } from "@todo/contract";
import { timeLabel } from "./task-time.ts";

export const QUICK_ADD_PRIORITIES = ["P1", "P2", "P3", "P4"] as const;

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
  return /(?:^|\s)(?:[#@]\S+|(?:due|scheduled):\S+|p[1-4](?=\s|$))/iu.test(
    rawText,
  );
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
