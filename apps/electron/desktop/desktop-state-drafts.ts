import type {
  DesktopEditorDraft,
  DesktopProfileDraftSummary,
} from "./bridge.ts";

export const MAX_EDITOR_DRAFT_TITLE_BYTES = 1024;
export const MAX_EDITOR_DRAFT_TASK_ID_LEN = 200;
export const MAX_EDITOR_DRAFTS_PER_PROFILE = 64;
export const MAX_QUICK_ADD_PREVIEW_CHARS = 80;

export const FORBIDDEN_STATE_KEYS = new Set([
  "__proto__",
  "constructor",
  "prototype",
]);

export type PersistedEditorDraft = DesktopEditorDraft;

export type DraftAwareProfileState<TCursor> = {
  readonly cursorState?: TCursor;
  readonly quickAddDraft?: string;
  readonly editorDrafts?: Readonly<Record<string, PersistedEditorDraft>>;
};

export type DraftAwareStateData<TCursor> = {
  readonly lastProfileId?: string;
  readonly profiles: Readonly<Record<string, DraftAwareProfileState<TCursor>>>;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Checks that a profile or task key is non-empty, bounded, NUL-free, and safe for plain records. */
export function isSafeStateKey(
  value: unknown,
  maxLen = MAX_EDITOR_DRAFT_TASK_ID_LEN,
): value is string {
  return (
    typeof value === "string" &&
    value.trim().length > 0 &&
    value.length <= maxLen &&
    !value.includes("\0") &&
    !FORBIDDEN_STATE_KEYS.has(value)
  );
}

/** Parses an optional persisted last-active Profile id, dropping invalid values cleanly. */
export function parseLastProfileId(raw: unknown): string | undefined {
  return isSafeStateKey(raw) ? raw : undefined;
}

/** Parses a single persisted Task-editor draft entry, returning undefined if malformed. */
export function parseEditorDraft(
  raw: unknown,
): PersistedEditorDraft | undefined {
  if (!isRecord(raw)) return undefined;
  const { taskId, title, updatedAt } = raw;
  if (!isSafeStateKey(taskId)) return undefined;
  if (
    typeof title !== "string" ||
    title.includes("\0") ||
    Buffer.byteLength(title, "utf8") > MAX_EDITOR_DRAFT_TITLE_BYTES
  ) {
    return undefined;
  }
  if (
    typeof updatedAt !== "string" ||
    updatedAt.length === 0 ||
    updatedAt.length > 64 ||
    updatedAt.includes("\0") ||
    !Number.isFinite(Date.parse(updatedAt))
  ) {
    return undefined;
  }
  return { taskId, title, updatedAt };
}

/** Parses a bounded per-Profile map of persisted Task-editor drafts. */
export function parseEditorDrafts(
  raw: unknown,
): Readonly<Record<string, PersistedEditorDraft>> | undefined {
  if (!isRecord(raw)) return undefined;
  const entries: Array<[string, PersistedEditorDraft]> = [];
  for (const [taskId, value] of Object.entries(raw)) {
    if (!isSafeStateKey(taskId)) continue;
    const draft = parseEditorDraft(value);
    if (!draft || draft.taskId !== taskId) continue;
    entries.push([taskId, draft]);
    if (entries.length >= MAX_EDITOR_DRAFTS_PER_PROFILE) break;
  }
  return entries.length > 0 ? Object.fromEntries(entries) : undefined;
}

/** Validates a Task id passed across the native editor-draft IPC boundary. */
export function validateEditorDraftTaskId(value: unknown): string {
  if (!isSafeStateKey(value)) {
    throw new Error("Todo bridge received an invalid Task id.");
  }
  return value;
}

/** Validates a Task-editor draft summary before persisting it across IPC. */
export function validateEditorDraftInput(value: unknown): PersistedEditorDraft {
  const parsed = parseEditorDraft(value);
  if (!parsed) {
    throw new Error("Todo bridge received an invalid editor draft.");
  }
  return parsed;
}

/** Merges optional per-Profile persisted fields, returning undefined when all are empty. */
export function mergeProfileState<TCursor>(
  existing: DraftAwareProfileState<TCursor> | undefined,
  patch: Partial<{
    readonly cursorState: TCursor | undefined;
    readonly quickAddDraft: string | undefined;
    readonly editorDrafts:
      | Readonly<Record<string, PersistedEditorDraft>>
      | undefined;
  }>,
): DraftAwareProfileState<TCursor> | undefined {
  const cursorState =
    "cursorState" in patch ? patch.cursorState : existing?.cursorState;
  const quickAddDraft =
    "quickAddDraft" in patch ? patch.quickAddDraft : existing?.quickAddDraft;
  const editorDrafts =
    "editorDrafts" in patch ? patch.editorDrafts : existing?.editorDrafts;

  if (
    cursorState === undefined &&
    quickAddDraft === undefined &&
    editorDrafts === undefined
  ) {
    return undefined;
  }
  return {
    ...(cursorState === undefined ? {} : { cursorState }),
    ...(quickAddDraft === undefined ? {} : { quickAddDraft }),
    ...(editorDrafts === undefined ? {} : { editorDrafts }),
  };
}

/** Inserts or updates an editor draft, evicting the oldest entry if the per-Profile cap is hit. */
export function upsertEditorDraft(
  existing: Readonly<Record<string, PersistedEditorDraft>> | undefined,
  draft: PersistedEditorDraft,
): Readonly<Record<string, PersistedEditorDraft>> {
  const next = new Map<string, PersistedEditorDraft>(
    existing ? Object.entries(existing) : [],
  );
  if (!next.has(draft.taskId) && next.size >= MAX_EDITOR_DRAFTS_PER_PROFILE) {
    let oldestKey: string | undefined;
    let oldestTime = Number.POSITIVE_INFINITY;
    for (const [key, item] of next) {
      const parsed = Date.parse(item.updatedAt);
      const time = Number.isFinite(parsed) ? parsed : 0;
      if (time < oldestTime) {
        oldestTime = time;
        oldestKey = key;
      }
    }
    if (oldestKey !== undefined) next.delete(oldestKey);
  }
  next.set(draft.taskId, draft);
  return Object.fromEntries(next);
}

/** Removes an editor draft by Task id and returns undefined when none remain. */
export function removeEditorDraft(
  existing: Readonly<Record<string, PersistedEditorDraft>> | undefined,
  taskId: string,
): Readonly<Record<string, PersistedEditorDraft>> | undefined {
  if (!existing || !Object.hasOwn(existing, taskId)) return existing;
  const entries = Object.entries(existing).filter(([key]) => key !== taskId);
  return entries.length > 0 ? Object.fromEntries(entries) : undefined;
}

function quickAddPreviewText(raw: string | undefined): string | undefined {
  const collapsed = raw?.replace(/\s+/gu, " ").trim();
  if (!collapsed) return undefined;
  return collapsed.length <= MAX_QUICK_ADD_PREVIEW_CHARS
    ? collapsed
    : `${collapsed.slice(0, MAX_QUICK_ADD_PREVIEW_CHARS - 1)}…`;
}

/** Summarizes persisted unsaved drafts across Profiles without leaking full materialized views. */
export function summarizeDesktopDrafts<TCursor>(
  profiles: Readonly<Record<string, DraftAwareProfileState<TCursor>>>,
  excludeProfileId?: string,
): readonly DesktopProfileDraftSummary[] {
  const summaries: DesktopProfileDraftSummary[] = [];
  for (const [profileId, entry] of Object.entries(profiles)) {
    if (!isSafeStateKey(profileId) || profileId === excludeProfileId) continue;
    const quickAddPreview = quickAddPreviewText(entry.quickAddDraft);
    const hasQuickAddDraft = quickAddPreview !== undefined;
    const editorDrafts = entry.editorDrafts
      ? Object.values(entry.editorDrafts).toSorted(
          (left, right) =>
            right.updatedAt.localeCompare(left.updatedAt) ||
            left.taskId.localeCompare(right.taskId),
        )
      : [];
    if (!hasQuickAddDraft && editorDrafts.length === 0) continue;
    summaries.push({
      profileId,
      hasQuickAddDraft,
      ...(quickAddPreview === undefined ? {} : { quickAddPreview }),
      editorDraftCount: editorDrafts.length,
      editorDrafts,
    });
  }
  return summaries.toSorted((left, right) =>
    left.profileId.localeCompare(right.profileId),
  );
}

/** Builds draft, last-active Profile, and clear operations for `DesktopStateStore`. */
export function createDraftStoreMethods<TCursor>(ctx: {
  readonly maxQuickAddDraftBytes: number;
  readonly getState: () => DraftAwareStateData<TCursor>;
  readonly requireValidProfileId: (profileId: string) => void;
  readonly readOwnProfile: (
    profileId: string,
  ) => DraftAwareProfileState<TCursor> | undefined;
  readonly withoutProfile: (
    profiles: Readonly<Record<string, DraftAwareProfileState<TCursor>>>,
    profileId: string,
  ) => Record<string, DraftAwareProfileState<TCursor>>;
  readonly updateState: (
    nextProfiles: Readonly<Record<string, DraftAwareProfileState<TCursor>>>,
    nextLastProfileId: string | undefined,
  ) => void;
  readonly writeProfileEntry: (
    profileId: string,
    merged: DraftAwareProfileState<TCursor> | undefined,
    nextLastProfileId?: string | undefined,
  ) => void;
}) {
  return {
    getQuickAddDraft(profileId: string): string {
      return ctx.readOwnProfile(profileId)?.quickAddDraft ?? "";
    },
    setQuickAddDraft(profileId: string, draft: string): void {
      ctx.requireValidProfileId(profileId);
      if (Buffer.byteLength(draft, "utf8") > ctx.maxQuickAddDraftBytes) {
        throw new Error("Todo quick add draft exceeds maximum size.");
      }
      const existing = ctx.readOwnProfile(profileId);
      if (draft.length === 0) {
        if (!existing?.quickAddDraft) return;
        ctx.writeProfileEntry(
          profileId,
          mergeProfileState(existing, { quickAddDraft: undefined }),
        );
        return;
      }
      ctx.writeProfileEntry(
        profileId,
        mergeProfileState(existing, { quickAddDraft: draft }),
        draft.trim().length > 0 ? profileId : ctx.getState().lastProfileId,
      );
    },
    getLastProfileId: (): string | undefined => ctx.getState().lastProfileId,
    setLastProfileId(profileId: string | null): void {
      const state = ctx.getState();
      if (profileId === null) {
        if (state.lastProfileId !== undefined) {
          ctx.updateState(state.profiles, undefined);
        }
        return;
      }
      ctx.requireValidProfileId(profileId);
      if (state.lastProfileId !== profileId) {
        ctx.updateState(state.profiles, profileId);
      }
    },
    getEditorDrafts: (
      profileId: string,
    ): Readonly<Record<string, PersistedEditorDraft>> =>
      ctx.readOwnProfile(profileId)?.editorDrafts ?? {},
    setEditorDraft(profileId: string, draft: PersistedEditorDraft): void {
      ctx.requireValidProfileId(profileId);
      const validDraft = parseEditorDraft(draft);
      if (!validDraft) {
        throw new Error("Todo desktop state received an invalid editor draft.");
      }
      const existing = ctx.readOwnProfile(profileId);
      ctx.writeProfileEntry(
        profileId,
        mergeProfileState(existing, {
          editorDrafts: upsertEditorDraft(existing?.editorDrafts, validDraft),
        }),
        profileId,
      );
    },
    clearEditorDraft(profileId: string, taskId: string): void {
      ctx.requireValidProfileId(profileId);
      const existing = ctx.readOwnProfile(profileId);
      const nextDrafts = removeEditorDraft(existing?.editorDrafts, taskId);
      if (nextDrafts === existing?.editorDrafts) return;
      ctx.writeProfileEntry(
        profileId,
        mergeProfileState(existing, { editorDrafts: nextDrafts }),
      );
    },
    getDraftSummaries: (
      excludeProfileId?: string,
    ): readonly DesktopProfileDraftSummary[] =>
      summarizeDesktopDrafts(ctx.getState().profiles, excludeProfileId),
    clearProfile(profileId: string): void {
      const state = ctx.getState();
      const hasEntry = Boolean(ctx.readOwnProfile(profileId));
      const matchesLast = state.lastProfileId === profileId;
      if (!hasEntry && !matchesLast) return;
      ctx.updateState(
        hasEntry
          ? ctx.withoutProfile(state.profiles, profileId)
          : state.profiles,
        matchesLast ? undefined : state.lastProfileId,
      );
    },
    clearSnapshots(): void {
      const { profiles, lastProfileId } = ctx.getState();
      const kept = Object.entries(profiles).flatMap(([profileId, entry]) => {
        const drafts = mergeProfileState(entry, { cursorState: undefined });
        return drafts ? [[profileId, drafts] as const] : [];
      });
      ctx.updateState(Object.fromEntries(kept), lastProfileId);
    },
    clearAll(): void {
      const state = ctx.getState();
      if (
        Object.keys(state.profiles).length === 0 &&
        state.lastProfileId === undefined
      ) {
        return;
      }
      ctx.updateState({}, undefined);
    },
  };
}
