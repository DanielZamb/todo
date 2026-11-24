import type { Task } from "@todo/contract";

export const TASK_SOURCES = ["manual", "agent", "import"] as const;
export type TaskSourceInput = (typeof TASK_SOURCES)[number];

const MAX_NAME_LENGTH = 200;
const MAX_TAGS_PER_TASK = 100;
const MAX_EXTERNAL_ID_LENGTH = 1000;

export function isValidTaskSource(value: string): value is TaskSourceInput {
  return value === "manual" || value === "agent" || value === "import";
}

export function sameTagIds(
  left: readonly Task["tags"][number][],
  right: readonly Task["tags"][number][],
): boolean {
  const a = [...new Set(left)].sort();
  const b = [...new Set(right)].sort();
  return a.length === b.length && a.every((id, index) => id === b[index]);
}

export function toggleTagSelection(
  current: readonly Task["tags"][number][],
  tagId: Task["tags"][number],
): readonly Task["tags"][number][] {
  return current.includes(tagId)
    ? current.filter((id) => id !== tagId)
    : [...current, tagId];
}

export function normalizeNewProjectName(
  raw: string,
):
  | { readonly ok: true; readonly name: string }
  | { readonly ok: false; readonly error: string } {
  const name = raw.trim();
  if (name === "") {
    return { ok: false, error: "Enter a project name." };
  }
  if (name.length > MAX_NAME_LENGTH) {
    return {
      ok: false,
      error: `Project name must be ${MAX_NAME_LENGTH} characters or fewer.`,
    };
  }
  return { ok: true, name };
}

export function normalizeNewTagNames(
  raw: string,
  existingCount: number,
):
  | { readonly ok: true; readonly names: readonly string[] }
  | { readonly ok: false; readonly error: string } {
  const parts = raw
    .split(",")
    .map((part) => part.trim().toLowerCase())
    .filter(Boolean);
  const names = [...new Set(parts)];
  if (names.length === 0) {
    return { ok: false, error: "Enter one or more tag names." };
  }
  if (names.some((name) => name.length > MAX_NAME_LENGTH)) {
    return {
      ok: false,
      error: `Tag names must be ${MAX_NAME_LENGTH} characters or fewer.`,
    };
  }
  if (existingCount + names.length > MAX_TAGS_PER_TASK) {
    return {
      ok: false,
      error: `A task can have at most ${MAX_TAGS_PER_TASK} tags.`,
    };
  }
  return { ok: true, names };
}

export function mergePendingTagNames(
  existing: readonly string[],
  added: readonly string[],
  selectedCatalogNames: ReadonlySet<string>,
): readonly string[] {
  const merged = [...existing, ...added]
    .map((name) => name.trim().toLowerCase())
    .filter((name) => name !== "" && !selectedCatalogNames.has(name));
  return [...new Set(merged)];
}

export function parseEstimateMinutes(
  raw: string,
):
  | { readonly ok: true; readonly value: number | null }
  | { readonly ok: false; readonly error: string } {
  const trimmed = raw.trim();
  if (trimmed === "") return { ok: true, value: null };
  if (!/^\d+$/u.test(trimmed)) {
    return {
      ok: false,
      error: "Estimate must be a whole number of minutes.",
    };
  }
  const value = Number(trimmed);
  if (!Number.isSafeInteger(value) || value < 1) {
    return { ok: false, error: "Estimate must be at least 1 minute." };
  }
  return { ok: true, value };
}

export function normalizeExternalId(
  raw: string,
):
  | { readonly ok: true; readonly value: string | null }
  | { readonly ok: false; readonly error: string } {
  const trimmed = raw.trim();
  if (trimmed === "") return { ok: true, value: null };
  if (trimmed.length > MAX_EXTERNAL_ID_LENGTH) {
    return {
      ok: false,
      error: `External ID must be ${MAX_EXTERNAL_ID_LENGTH} characters or fewer.`,
    };
  }
  return { ok: true, value: trimmed };
}
